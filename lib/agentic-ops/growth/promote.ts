import { getBranchHeadSha, mergeBranchToMain } from '../github-api';
import {
  appendGrowthTrace,
  getGrowthExperiment,
  listAllGrowthExperiments,
  requireGrowthTransition,
} from './ledger';
import { suppressHypothesis, applyReadoutToMemory, scoreCommercialLift } from './memory';
import type { GrowthExperimentState } from './types';
import { verifyCommittedGrowthPatch } from './patch';
import { verifyGrowthAlignment } from './contract';
import { findGrowthConflict } from './reservation';
import { runFreezeGate, runScopeGate, runSection6bGate, runAeoSsotGate } from './gates';
import {
  GrowthStepError,
  requirePreviousGrowthGates,
  verifyPreapprovalGates,
} from './step-gates';
import {
  alertGrowthFailure,
  checkGrowthProduction,
  growthChainFor,
  verifyMergedGrowthExperiment,
} from './production';

function isDryPatchSha(sha: string | null | undefined): boolean {
  return Boolean(sha && sha.startsWith('dry'));
}

/** Checks performed before consuming an approval token and again before merging. */
export async function preflightGrowthApproval(
  state: GrowthExperimentState,
): Promise<{ ok: boolean; detail: string }> {
  if (state.source === 'synthetic_dry_run' || isDryPatchSha(state.patch_commit_sha)) {
    return { ok: false, detail: 'dry_patch_cannot_ship' };
  }
  const gates = verifyPreapprovalGates(state);
  if (!gates.ok) return gates;
  const aligned = verifyGrowthAlignment(state);
  if (!aligned.ok) return aligned;

  const scope = runScopeGate(state.files_touched);
  if (!scope.ok) return scope;
  const claims = runSection6bGate(
    [state.hypothesis, ...(state.changes || []).map((c) => c.after)].join('\n'),
  );
  if (!claims.ok) return claims;
  const aeo = await runAeoSsotGate();
  if (!aeo.ok) return aeo;
  const freeze = runFreezeGate();
  if (!freeze.ok) return freeze;

  if (process.env.AGENTIC_OPS_GROWTH_WRITE !== '1') {
    return { ok: false, detail: 'growth_write_disabled' };
  }
  const allowMerge =
    process.env.AGENTIC_OPS_ALLOW_AUTO_MERGE === '1' ||
    process.env.AGENTIC_OPS_ALLOW_AUTO_MERGE === 'true';
  if (!allowMerge) return { ok: false, detail: 'auto_merge_off' };

  const conflict = findGrowthConflict(state, await listAllGrowthExperiments());
  if (conflict) {
    return { ok: false, detail: `target_reserved:${conflict.experiment_id}:${conflict.stage}` };
  }
  return verifyCommittedGrowthPatch(state, { requireCurrentMain: true });
}

export async function promoteGrowthAfterApproval(
  experimentId: string
): Promise<{ ok: boolean; detail: string; state?: GrowthExperimentState }> {
  try {
    return await promoteGrowthAfterApprovalInner(experimentId);
  } catch (e) {
    const detail = e instanceof Error ? e.message : String(e);
    let state = await getGrowthExperiment(experimentId).catch(() => null);
    // Once merged, keep the recorded merge so verification can retry without merging again.
    if (state && state.stage === 'APPROVED') {
      try {
        state = await requireGrowthTransition(experimentId, ['APPROVED'], {
          stage: 'FAILED',
          error: detail,
        });
      } catch (transitionError) {
        console.error('[growth] failed to record promotion failure', transitionError);
      }
    }
    await alertGrowthFailure(
      e instanceof GrowthStepError ? e.step : 'promotion',
      detail,
      experimentId,
    );
    return { ok: false, detail, state: state || undefined };
  }
}

async function promoteGrowthAfterApprovalInner(
  experimentId: string
): Promise<{ ok: boolean; detail: string; state?: GrowthExperimentState }> {
  const state = await getGrowthExperiment(experimentId);
  if (!state) return { ok: false, detail: 'not_found' };

  if (state.source === 'synthetic_dry_run' || isDryPatchSha(state.patch_commit_sha)) {
    if (state.stage !== 'APPROVED') return { ok: false, detail: `wrong_stage:${state.stage}` };
    const pending = await requireGrowthTransition(experimentId, ['APPROVED'], {
      stage: 'APPROVED_PENDING_MERGE',
      hitl_status: 'APPROVED',
      error: 'dry_patch_cannot_ship',
    });
    await appendGrowthTrace(state.trace_id, {
      event: 'growth_approved_pending_merge',
      reason: 'dry_or_synthetic_patch',
    });
    return { ok: true, detail: 'approved_pending_merge_dry_patch', state: pending };
  }

  if (state.stage !== 'APPROVED' || state.hitl_status !== 'APPROVED') {
    return { ok: false, detail: `wrong_stage:${state.stage}`, state };
  }

  const chain = growthChainFor(state);
  try {
    await chain.run('approval', () => {
      const pre = verifyPreapprovalGates(state);
      if (!pre.ok) return pre;
      return state.hitl_jti_consumed
        ? { ok: true, detail: 'ceo_approval_recorded' }
        : { ok: false, detail: 'approval_token_not_consumed' };
    });

    await chain.run('pre_merge', () => preflightGrowthApproval(state));

    const mergeSha = await chain.run('merge', async () => {
      const head = await getBranchHeadSha(state.branch!);
      if (!head || head !== state.patch_commit_sha) {
        return { ok: false, detail: `toctou_sha_mismatch:${head?.slice(0, 10) || 'missing'}` };
      }
      const merged = await mergeBranchToMain({
        branch: state.branch!,
        expectedSha: state.patch_commit_sha!,
        commitMessage: `growth(hitl): ${state.experiment_id} · ${state.parameter_class} · Abba approved`,
      });
      if (!merged.ok) return { ok: false, detail: merged.detail };
      const sha = merged.mergeSha || (await getBranchHeadSha('main'));
      if (!sha) return { ok: false, detail: 'merge_sha_missing' };

      // Persist the merge immediately so a later failure cannot merge it again.
      await requireGrowthTransition(experimentId, ['APPROVED'], {
        stage: 'MERGED_PENDING_VERIFY',
        deploy_sha: sha,
        merged_at: new Date().toISOString(),
        cooldown_until: null,
        error: null,
      });
      return { ok: true, detail: merged.detail, value: sha };
    });

    await appendGrowthTrace(state.trace_id, {
      event: 'growth_merged_pending_verification',
      merge_sha: mergeSha,
    });
  } catch (e) {
    const detail = e instanceof Error ? e.message : String(e);
    const latest = await getGrowthExperiment(experimentId);
    let failed = latest;
    if (latest?.stage === 'APPROVED') {
      failed = await requireGrowthTransition(experimentId, ['APPROVED'], {
        stage: 'FAILED',
        error: detail,
      });
    }
    await alertGrowthFailure(
      e instanceof GrowthStepError ? e.step : 'promotion',
      detail,
      experimentId,
    );
    return { ok: false, detail, state: failed || undefined };
  }

  const verified = await verifyMergedGrowthExperiment(experimentId);
  if (verified.ok) {
    return { ok: true, detail: 'promoted_merged', state: verified.state };
  }
  if (verified.pending) {
    return { ok: true, detail: 'merged_pending_production_verification', state: verified.state };
  }
  return { ok: false, detail: verified.detail, state: verified.state };
}

export async function rejectGrowthAfterHitl(
  experimentId: string,
  reason?: string
): Promise<{ ok: boolean; detail: string; state?: GrowthExperimentState }> {
  const state = await getGrowthExperiment(experimentId);
  if (!state) return { ok: false, detail: 'not_found' };

  if (!['REJECTED', 'HITL_AWAITING', 'APPROVED'].includes(state.stage)) {
    return { ok: false, detail: `wrong_stage:${state.stage}`, state };
  }

  const rejected = await requireGrowthTransition(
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

  await suppressHypothesis(state.parameter_class, state.hypothesis);

  await applyReadoutToMemory(
    { ...state, hitl_status: 'REJECTED' },
    'negative',
    -1
  );

  await appendGrowthTrace(state.trace_id, {
    event: 'growth_rejected',
    reason: reason || 'abba_rejected',
  });

  return { ok: true, detail: 'rejected', state: rejected };
}

/** Attribution clock helper for cron follow-ups */
export async function writeGrowthReadout(
  experimentId: string,
  which: '72h' | '7d',
  metrics: { leads: number; clicks: number; paid_keys?: number; window?: string }
): Promise<GrowthExperimentState | null> {
  const state = await getGrowthExperiment(experimentId);
  if (!state || state.stage !== 'PROMOTED') return null;

  const step = which === '72h' ? 'readout_72h' : 'readout_7d';
  if (which === '7d' && !state.attribution?.readout_72h) {
    throw new Error(`readout_7d_blocked:${experimentId}:readout_72h_missing`);
  }
  if (state.gate_version === 2) {
    const previous = requirePreviousGrowthGates(state.step_gates, step, { live: true });
    if (!previous.ok) throw new Error(`${step}_blocked:${previous.detail}`);
    if (state.attribution?.[which === '72h' ? 'readout_72h' : 'readout_7d']) {
      throw new Error(`${step}_already_recorded:${experimentId}`);
    }
    const production = await checkGrowthProduction(state);
    if (!production.ok) {
      await growthChainFor(state).run(step, () => production);
    }
  }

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

  const write = async () => {
    await applyReadoutToMemory(state, scored.polarity, scored.delta);
    return requireGrowthTransition(experimentId, ['PROMOTED'], {
      stage: 'PROMOTED',
      attribution,
      memory: {
        polarity: scored.polarity,
        class_weight_delta: scored.delta,
        suppress_identical_hypothesis: scored.polarity === 'negative',
      },
    });
  };

  if (state.gate_version !== 2) return write();
  return growthChainFor(state).run(step, async () => ({
    ok: true,
    detail: `${which}_readout_recorded:${scored.polarity}`,
    value: await write(),
  }));
}
