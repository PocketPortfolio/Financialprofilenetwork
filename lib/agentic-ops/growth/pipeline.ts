import { randomUUID } from 'crypto';
import { createHitlTokenPair } from '../hitl-token';
import { verifyAeoSsot } from '../../aeo/verify-aeo-ssot';
import { pickNextHypothesis } from './analyst';
import { collectTelemetrySnapshot } from './connectors';
import { runGrowthIntegrity } from './integrity';
import { buildBriefLines, evaluateAllGates } from './gates';
import {
  appendGrowthTrace,
  countHitlDispatchedToday,
  createGrowthExperiment,
  getGrowthExperiment,
  isUrlUnderObservation,
  listActiveObservationLocks,
  transitionGrowthStage,
} from './ledger';
import { applyGrowthPatch, commercialNeedleFromPatch, previewSmokePath } from './patch';
import { smokeGrowthPreview } from './preview-smoke';
import { detectSignals } from './signals';
import { createInitialGrowthState } from './types';
import type { GrowthExperimentState } from './types';
import { sendGrowthHitlEmail } from './email-growth-hitl';

function appOrigin(): string {
  return (
    process.env.NEXT_PUBLIC_APP_URL?.replace(/\/$/, '') ||
    'https://www.pocketportfolio.app'
  );
}

function newExperimentId(): string {
  const d = new Date();
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `GRO-${y}-${m}-${day}-${randomUUID().slice(0, 8)}`;
}

export async function runGrowthEvalTick(opts?: {
  dryRun?: boolean;
  forceSeed?: boolean;
  fixtureTelemetry?: boolean;
}): Promise<{
  ok: boolean;
  detail: string;
  experiment?: GrowthExperimentState | null;
}> {
  const dryRun = Boolean(opts?.dryRun);
  const forceSeed =
    Boolean(opts?.forceSeed) ||
    dryRun ||
    process.env.GROWTH_FORCE_SEED === '1';

  if (!dryRun && !opts?.fixtureTelemetry) {
    const integrity = await runGrowthIntegrity({ liveTelemetry: true });
    if (!integrity.ok) {
      return {
        ok: false,
        detail: `integrity_fail:${integrity.failed.join(',') || 'integrity_threw'}`,
        experiment: null,
      };
    }
  }

  const locks = await listActiveObservationLocks();
  const lockedUrls = new Set(locks.map((l) => l.target_url));

  const snapshot = await collectTelemetrySnapshot({
    fixture: opts?.fixtureTelemetry || dryRun,
  });

  let aeoSsotWouldFail = false;
  if (!dryRun && !opts?.fixtureTelemetry) {
    const aeo = await verifyAeoSsot();
    aeoSsotWouldFail = !aeo.ok;
  }

  const signals = detectSignals(snapshot, {
    lockedUrls,
    forceSeed,
    aeoSsotWouldFail,
    citationUncited: snapshot.citation_uncited_engines ?? undefined,
    aiWowDropPct: snapshot.ai_wow_drop_pct ?? undefined,
  });

  if (!signals.length) {
    return { ok: true, detail: 'no_signals', experiment: null };
  }

  const hyp = await pickNextHypothesis(signals);
  if (!hyp) {
    return { ok: true, detail: 'all_hypotheses_suppressed', experiment: null };
  }

  if (isUrlUnderObservation(hyp.signal.target_url, locks)) {
    return { ok: true, detail: 'url_under_observation', experiment: null };
  }

  if (!dryRun) {
    const today = await countHitlDispatchedToday();
    if (today >= 2) {
      return { ok: true, detail: 'daily_hitl_cap_reached', experiment: null };
    }
  }

  const experiment_id = newExperimentId();
  const initial = createInitialGrowthState({
    experiment_id,
    surface: hyp.signal.surface,
    target_path: hyp.signal.target_path,
    target_url: hyp.signal.target_url,
    category: hyp.signal.category,
    parameter_class: hyp.parameter_class,
    trigger_signal: {
      metric: hyp.signal.metric,
      baseline_value: hyp.signal.baseline_value,
      window: hyp.signal.window,
      summary: hyp.signal.summary,
      signal_id: hyp.signal.signal_id,
    },
    hypothesis: hyp.hypothesis,
    baseline_metric: {
      impressions_7d: hyp.signal.path_metrics.impressions_7d,
      clicks_7d: hyp.signal.path_metrics.clicks_7d,
      position_avg: hyp.signal.path_metrics.position_avg,
      ai_sessions_7d: hyp.signal.path_metrics.ai_sessions_7d,
      leads_7d: hyp.signal.path_metrics.leads_7d,
      pocket_pro_signups_7d: hyp.signal.path_metrics.pocket_pro_signups_7d,
    },
    source: dryRun ? 'synthetic_dry_run' : forceSeed ? 'force_seed' : 'cron',
    trace_id: randomUUID(),
  });

  const { state: created } = await createGrowthExperiment(initial);

  let state =
    (await transitionGrowthStage(created.experiment_id, ['DETECTED'], {
      stage: 'ANALYZED',
    })) || created;

  const patched = await applyGrowthPatch({
    state,
    hyp,
    dryRun: dryRun || process.env.AGENTIC_OPS_GROWTH_WRITE !== '1',
  });

  let previewUrl = patched.preview_url;
  let previewOk = Boolean(dryRun && patched.preview_url);
  let previewDetail = dryRun ? 'dry_run' : 'preview_pending';

  if (!dryRun && patched.ok && patched.patch_commit_sha && !patched.patch_commit_sha.startsWith('dry')) {
    const smoked = await smokeGrowthPreview({
      branch: patched.branch,
      sha: patched.patch_commit_sha,
      smokePath: previewSmokePath(hyp.signal.target_path, hyp.signal.surface),
      needle: patched.mutated ? commercialNeedleFromPatch(patched.mutated) : null,
    });
    previewOk = smoked.ok;
    previewDetail = smoked.detail;
    if (smoked.preview_url) previewUrl = smoked.preview_url;
    if (!previewOk) {
      await appendGrowthTrace(state.trace_id, {
        event: 'growth_preview_smoke_failed',
        detail: previewDetail,
        preview_url: previewUrl,
      });
    }
  }

  state =
    (await transitionGrowthStage(state.experiment_id, ['ANALYZED', 'PATCHING'], {
      stage: 'PATCHING',
      branch: patched.branch,
      files_touched: patched.files,
      patch_commit_sha: patched.patch_commit_sha,
      preview_url: previewUrl,
      rollback_sha: patched.rollback_sha,
      patch_attempts: (state.patch_attempts || 0) + 1,
      error: patched.ok ? (previewOk || dryRun ? null : `preview_smoke:${previewDetail}`) : patched.detail,
    })) || state;

  if (!patched.ok) {
    await transitionGrowthStage(state.experiment_id, ['PATCHING'], {
      stage: 'FAILED',
      error: patched.detail,
    });
    return { ok: false, detail: patched.detail, experiment: await getGrowthExperiment(state.experiment_id) };
  }

  const gateResult = await evaluateAllGates({
    files: patched.files,
    claimText: `${hyp.hypothesis}\n${patched.files.join('\n')}`,
    skipAeoSsot: dryRun,
    previewOk,
  });

  state =
    (await transitionGrowthStage(state.experiment_id, ['PATCHING', 'GATED'], {
      stage: 'GATED',
      gates: gateResult.gates,
      error: gateResult.ok
        ? null
        : `${gateResult.details.join('|')}${previewOk ? '' : `|preview_smoke:${previewDetail}`}`,
    })) || state;

  if (!gateResult.ok) {
    const failDetail = `${gateResult.details.join('|')}${previewOk ? '' : `|preview_smoke:${previewDetail}`}`;
    await transitionGrowthStage(state.experiment_id, ['GATED'], {
      stage: 'FAILED',
      error: failDetail,
      gates: gateResult.gates,
    });
    return {
      ok: false,
      detail: `gates_failed:${failDetail}`,
      experiment: await getGrowthExperiment(state.experiment_id),
    };
  }

  const tokens = createHitlTokenPair({
    incident_id: state.experiment_id,
    patch_commit_sha: state.patch_commit_sha || 'growth-dry',
    preview_deployment_id: previewUrl || 'growth-preview',
  });

  const brief = buildBriefLines({
    ...state,
    gates: gateResult.gates,
    files_touched: patched.files,
    preview_url: previewUrl,
    patch_commit_sha: patched.patch_commit_sha,
    rollback_sha: patched.rollback_sha,
  });

  const notifiedAt = new Date().toISOString();
  state =
    (await transitionGrowthStage(state.experiment_id, ['GATED'], {
      stage: 'HITL_AWAITING',
      hitl_status: 'AWAITING_ABBA_POST_APPROVAL',
      hitl_jti: tokens.jti,
      hitl_jti_consumed: false,
      hitl_token_exp: tokens.exp,
      hitl_last_notified_at: notifiedAt,
      hitl_remind_count: 0,
      brief_lines: brief,
      preview_url: previewUrl,
      gates: {
        ...gateResult.gates,
        gate_evidence: dryRun ? 'dry_run' : 'vercel_preview',
      },
    })) || state;

  if (dryRun) {
    await appendGrowthTrace(state.trace_id, {
      event: 'growth_hitl_dry_run_held',
      detail: 'synthetic_dry_run_does_not_page_ceo',
    });
    return {
      ok: true,
      detail: 'hitl_awaiting_dry_run',
      experiment: await getGrowthExperiment(state.experiment_id),
    };
  }

  const origin = appOrigin();
  const approveUrl = `${origin}/api/agentic-ops/growth-hitl?token=${encodeURIComponent(tokens.approveToken)}`;
  const rejectUrl = `${origin}/api/agentic-ops/growth-hitl?token=${encodeURIComponent(tokens.rejectToken)}`;

  const send = await sendGrowthHitlEmail({
    state,
    approveUrl,
    rejectUrl,
  });

  await appendGrowthTrace(state.trace_id, {
    event: 'growth_hitl_dispatched',
    ...(send.id ? { email_id: send.id } : {}),
    ...(send.to ? { email_to: send.to } : {}),
    ...(send.error ? { email_error: send.error } : { email_ok: true }),
  });

  return {
    ok: !send.error,
    detail: send.error ? `hitl_email:${send.error}` : 'hitl_awaiting',
    experiment: await getGrowthExperiment(state.experiment_id),
  };
}
