import { getBranchHeadSha, mergeBranchToMain } from '../github-api';
import { recoverGrowthHitlAfterFailedShip } from './hitl-remind';
import {
  appendGrowthTrace,
  getGrowthExperiment,
  transitionGrowthStage,
} from './ledger';
import { suppressHypothesis, applyReadoutToMemory, scoreCommercialLift } from './memory';
import type { GrowthExperimentState } from './types';

async function pingIndexNow(url: string): Promise<{ ok: boolean; detail: string }> {
  const key =
    process.env.INDEXNOW_KEY?.trim() ||
    process.env.NEXT_PUBLIC_INDEXNOW_KEY?.trim() ||
    '96bbab64144d89d74c13cf24be3d38f5';
  try {
    const res = await fetch('https://api.indexnow.org/indexnow', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        host: new URL(url).host,
        key,
        urlList: [url],
      }),
    });
    return {
      ok: res.ok || res.status === 202,
      detail: `indexnow_${res.status}`,
    };
  } catch (e) {
    return {
      ok: false,
      detail: e instanceof Error ? e.message : 'indexnow_error',
    };
  }
}

function isDryPatchSha(sha: string | null | undefined): boolean {
  return Boolean(sha && sha.startsWith('dry'));
}

export async function promoteGrowthAfterApproval(
  experimentId: string
): Promise<{ ok: boolean; detail: string; state?: GrowthExperimentState }> {
  const result = await promoteGrowthAfterApprovalInner(experimentId);
  if (!result.ok && result.state?.stage === 'FAILED' && result.state.hitl_status === 'APPROVED') {
    const recovered = await recoverGrowthHitlAfterFailedShip(result.state);
    if (recovered.ok) {
      const reopened = await getGrowthExperiment(experimentId);
      return { ...result, state: reopened || result.state };
    }
  }
  return result;
}

async function promoteGrowthAfterApprovalInner(
  experimentId: string
): Promise<{ ok: boolean; detail: string; state?: GrowthExperimentState }> {
  const state = await getGrowthExperiment(experimentId);
  if (!state) return { ok: false, detail: 'not_found' };
  if (state.stage !== 'APPROVED' && state.hitl_status !== 'APPROVED') {
    return { ok: false, detail: `wrong_stage:${state.stage}` };
  }

  if (state.source === 'synthetic_dry_run' || isDryPatchSha(state.patch_commit_sha)) {
    const pending = await transitionGrowthStage(
      experimentId,
      ['APPROVED', 'HITL_AWAITING'],
      {
        stage: 'APPROVED_PENDING_MERGE',
        hitl_status: 'APPROVED',
        error: 'dry_patch_cannot_ship',
      }
    );
    await appendGrowthTrace(state.trace_id, {
      event: 'growth_approved_pending_merge',
      reason: 'dry_or_synthetic_patch',
    });
    return {
      ok: true,
      detail: 'approved_pending_merge_dry_patch',
      state: pending || undefined,
    };
  }

  const allowMerge =
    process.env.AGENTIC_OPS_ALLOW_AUTO_MERGE === '1' ||
    process.env.AGENTIC_OPS_ALLOW_AUTO_MERGE === 'true';

  if (!allowMerge) {
    const pending = await transitionGrowthStage(
      experimentId,
      ['APPROVED', 'HITL_AWAITING'],
      {
        stage: 'APPROVED_PENDING_MERGE',
        hitl_status: 'APPROVED',
        error: null,
      }
    );
    await appendGrowthTrace(state.trace_id, {
      event: 'growth_approved_pending_merge',
      reason: 'auto_merge_off',
    });
    return {
      ok: true,
      detail: 'approved_pending_merge',
      state: pending || undefined,
    };
  }

  if (
    state.branch &&
    state.patch_commit_sha &&
    process.env.AGENTIC_OPS_GROWTH_WRITE === '1'
  ) {
    const head = await getBranchHeadSha(state.branch);
    if (head && head !== state.patch_commit_sha) {
      const failed = await transitionGrowthStage(experimentId, ['APPROVED'], {
        stage: 'FAILED',
        error: `toctou_sha_mismatch:${head.slice(0, 10)}`,
      });
      return { ok: false, detail: 'toctou_sha_mismatch', state: failed || undefined };
    }
  }

  if (!state.branch || !state.patch_commit_sha) {
    return { ok: false, detail: 'missing_branch_or_sha' };
  }

  const merged = await mergeBranchToMain({
    branch: state.branch,
    commitMessage: `growth(hitl): ${state.experiment_id} · ${state.parameter_class} · Abba approved`,
  });

  if (!merged.ok) {
    const failed = await transitionGrowthStage(experimentId, ['APPROVED', 'HITL_AWAITING'], {
      stage: 'FAILED',
      error: merged.detail,
    });
    await appendGrowthTrace(state.trace_id, {
      event: 'growth_merge_failed',
      detail: merged.detail,
    });
    return { ok: false, detail: merged.detail, state: failed || undefined };
  }

  const index = await pingIndexNow(state.target_url);
  const cooldown = new Date(
    Date.now() + (state.observation_lock_hours || 168) * 3600_000
  ).toISOString();

  const promoted = await transitionGrowthStage(experimentId, ['APPROVED', 'APPROVED_PENDING_MERGE'], {
    stage: 'PROMOTED',
    deploy_sha: merged.mergeSha || state.patch_commit_sha,
    cooldown_until: cooldown,
    attribution: {
      ...state.attribution,
      clock_started_at: new Date().toISOString(),
    },
    error: index.ok ? null : `indexnow_soft:${index.detail}`,
  });

  await appendGrowthTrace(state.trace_id, {
    event: 'growth_promoted',
    merge: merged.detail,
    merge_sha: merged.mergeSha,
    indexnow: index.detail,
    cooldown_until: cooldown,
  });

  return {
    ok: true,
    detail: merged.detail === 'already_on_main' ? 'promoted_already_on_main' : 'promoted_merged',
    state: promoted || undefined,
  };
}

export async function rejectGrowthAfterHitl(
  experimentId: string,
  reason?: string
): Promise<{ ok: boolean; detail: string; state?: GrowthExperimentState }> {
  const state = await getGrowthExperiment(experimentId);
  if (!state) return { ok: false, detail: 'not_found' };

  await suppressHypothesis(state.parameter_class, state.hypothesis);

  const rejected = await transitionGrowthStage(
    experimentId,
    ['REJECTED', 'HITL_AWAITING', 'APPROVED'],
    {
      stage: 'REJECTED',
      hitl_status: 'REJECTED',
      rejection_reason: reason || 'abba_rejected',
      memory: {
        polarity: 'negative',
        class_weight_delta: -1,
        suppress_identical_hypothesis: true,
      },
    }
  );

  await applyReadoutToMemory(
    { ...state, hitl_status: 'REJECTED' },
    'negative',
    -1
  );

  await appendGrowthTrace(state.trace_id, {
    event: 'growth_rejected',
    reason: reason || 'abba_rejected',
  });

  return { ok: true, detail: 'rejected', state: rejected || undefined };
}

/** Attribution clock helper for cron follow-ups */
export async function writeGrowthReadout(
  experimentId: string,
  which: '72h' | '7d',
  metrics: { leads: number; clicks: number; paid_keys?: number; window?: string }
): Promise<GrowthExperimentState | null> {
  const state = await getGrowthExperiment(experimentId);
  if (!state || state.stage !== 'PROMOTED') return null;

  const scored = scoreCommercialLift({
    baselineLeads: state.baseline_metric.leads_7d,
    readoutLeads: metrics.leads,
    baselineClicks: state.baseline_metric.clicks_7d,
    readoutClicks: metrics.clicks,
    baselinePaidKeys: state.baseline_metric.pocket_pro_signups_7d,
    readoutPaidKeys: metrics.paid_keys ?? 0,
  });

  const attribution = { ...state.attribution };
  const payload = {
    at: new Date().toISOString(),
    leads: metrics.leads,
    clicks: metrics.clicks,
    paid_keys: metrics.paid_keys ?? 0,
    window: metrics.window || which,
    lift: scored.lift,
    polarity: scored.polarity,
  };
  if (which === '72h') attribution.readout_72h = payload;
  else attribution.readout_7d = payload;
  attribution.parameter_class_score = scored.delta;
  attribution.commercial_lift = scored.lift;

  await applyReadoutToMemory(state, scored.polarity, scored.delta);

  return transitionGrowthStage(experimentId, ['PROMOTED'], {
    stage: 'PROMOTED',
    attribution,
    memory: {
      polarity: scored.polarity,
      class_weight_delta: scored.delta,
      suppress_identical_hypothesis: scored.polarity === 'negative',
    },
  });
}
