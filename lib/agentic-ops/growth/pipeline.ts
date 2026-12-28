import { randomUUID } from 'crypto';
import { createHitlTokenPair } from '../hitl-token';
import { closeHarnessPr, findOpenSecurityPr, getBranchHeadSha, getGithubRepoConfig } from '../github-api';
import { proposeHypotheses, type GrowthHypothesis } from './analyst';
import { collectTelemetrySnapshot, type TelemetrySnapshot } from './connectors';
import { getGrowthContract, prepareGrowthPatch, verifyGrowthFiles } from './contract';
import { runGrowthIntegrity, type GrowthIntegrityResult } from './integrity';
import {
  buildBriefLines,
  runAeoSsotGate,
  runFreezeGate,
  runScopeGate,
  runSection6bGate,
} from './gates';
import {
  acquireGrowthTickLease,
  appendGrowthTrace,
  countHitlDispatchedToday,
  getGrowthExperiment,
  listAllGrowthExperiments,
  releaseGrowthTickLease,
  requireGrowthTransition,
  reserveGrowthExperiment,
  saveGrowthStepGates,
} from './ledger';
import { runGrowthMaintenance, type GrowthMaintenanceResult } from './loop';
import {
  applyGrowthPatch,
  previewSmokePath,
  readGrowthFiles,
  verifyCommittedGrowthPatch,
  type GrowthPatchResult,
} from './patch';
import { smokeGrowthPreview } from './preview-smoke';
import { alertGrowthFailure } from './production';
import { findGrowthConflict, isGrowthExperimentBlocking } from './reservation';
import { detectSignals } from './signals';
import { GrowthGateChain, GrowthStepError } from './step-gates';
import { createInitialGrowthState } from './types';
import type { GrowthExperimentState, GrowthGates, GrowthStepGates } from './types';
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

export function checkGrowthTelemetry(
  snapshot: TelemetrySnapshot,
  fixture: boolean,
): { ok: boolean; detail: string } {
  const required = ['gsc', 'ga4', 'firestore_leads', 'bing', 'stripe'] as const;
  const expected = fixture ? 'FIXTURE' : 'OK';
  const bad = required.filter((key) => {
    const value = snapshot.sources[key];
    if (fixture) return key === 'stripe' ? value !== 'FIXTURE' && value !== 'OK' : value !== expected;
    return value !== expected;
  });
  if (bad.length) {
    return {
      ok: false,
      detail: `telemetry_not_green:${bad.map((k) => `${k}=${snapshot.sources[k]}`).join(',')}`,
    };
  }
  if (snapshot.gsc_freshness === 'incomplete') {
    return { ok: false, detail: 'telemetry_gsc_incomplete' };
  }
  return { ok: true, detail: fixture ? 'fixture_telemetry' : 'live_telemetry_ok' };
}

export interface GrowthEvalResult {
  ok: boolean;
  detail: string;
  experiment?: GrowthExperimentState | null;
  step_gates: GrowthStepGates;
  maintenance?: GrowthMaintenanceResult;
  integrity?: GrowthIntegrityResult;
}

type GrowthEvalOptions = {
  dryRun?: boolean;
  forceSeed?: boolean;
  fixtureTelemetry?: boolean;
};

export async function runGrowthEvalTick(opts?: GrowthEvalOptions): Promise<GrowthEvalResult> {
  if (opts?.dryRun) return runGrowthEvalTickInner(opts);

  const owner = randomUUID();
  try {
    const acquired = await acquireGrowthTickLease(owner);
    if (!acquired) {
      const chain = new GrowthGateChain();
      try {
        await chain.run('maintenance', () => ({
          ok: false,
          detail: 'another_growth_tick_running',
          stop: 'WAITING',
        }));
      } catch {
        // The recorded waiting gate explains why this tick stopped.
      }
      return {
        ok: true,
        detail: 'waiting:maintenance:another_growth_tick_running',
        experiment: null,
        step_gates: chain.gates,
      };
    }
  } catch (e) {
    const detail = `tick_lease_failed:${e instanceof Error ? e.message : String(e)}`;
    await alertGrowthFailure('maintenance', detail);
    return { ok: false, detail, experiment: null, step_gates: new GrowthGateChain().gates };
  }

  try {
    return await runGrowthEvalTickInner(opts);
  } finally {
    await releaseGrowthTickLease(owner);
  }
}

async function runGrowthEvalTickInner(opts?: GrowthEvalOptions): Promise<GrowthEvalResult> {
  const dryRun = Boolean(opts?.dryRun);
  const fixture = Boolean(dryRun || opts?.fixtureTelemetry);
  const forceSeed = Boolean(opts?.forceSeed) || dryRun || process.env.GROWTH_FORCE_SEED === '1';

  const chain = new GrowthGateChain();
  let experimentId: string | null = null;
  let maintenance: GrowthMaintenanceResult | undefined;
  let integrity: GrowthIntegrityResult | undefined;
  let patched: GrowthPatchResult | undefined;

  const finish = async (ok: boolean, detail: string): Promise<GrowthEvalResult> => ({
    ok,
    detail,
    experiment: experimentId ? await getGrowthExperiment(experimentId) : null,
    step_gates: chain.gates,
    maintenance,
    integrity,
  });

  try {
    await chain.run('maintenance', async () => {
      if (dryRun) {
        return { ok: true, detail: 'dry_run_maintenance_not_executed', simulated: true };
      }
      maintenance = await runGrowthMaintenance();
      return {
        ok: maintenance.ok,
        detail: maintenance.detail,
        ...(maintenance.waiting ? { stop: 'WAITING' as const } : {}),
      };
    });

    await chain.run('integrity', async () => {
      if (!dryRun && opts?.fixtureTelemetry) {
        return { ok: false, detail: 'fixture_telemetry_forbidden_for_live_run' };
      }
      integrity = await runGrowthIntegrity({ liveTelemetry: !dryRun });
      return {
        ok: integrity.status === 'PASS',
        detail:
          integrity.status === 'PASS'
            ? 'integrity_pass'
            : `integrity_fail:${[...integrity.failed, ...integrity.degraded].join(',') || 'unknown'}`,
        simulated: dryRun,
      };
    });

    const snapshot = await chain.run('telemetry', async () => {
      const collected = await collectTelemetrySnapshot({ fixture });
      return { ...checkGrowthTelemetry(collected, fixture), value: collected, simulated: fixture };
    });

    const signals = await chain.run('signals', async () => {
      const experiments = await listAllGrowthExperiments();
      const lockedUrls = new Set<string>();
      for (const e of experiments) {
        if (isGrowthExperimentBlocking(e)) {
          lockedUrls.add(e.target_url);
        }
      }

      const aeo = await runAeoSsotGate({ skip: dryRun });
      if (!aeo.ok) return { ok: false, detail: aeo.detail, value: [] };

      const detected = detectSignals(snapshot, {
        lockedUrls,
        forceSeed,
        aeoSsotWouldFail: false,
        citationUncited: snapshot.citation_uncited_engines ?? undefined,
        aiWowDropPct: snapshot.ai_wow_drop_pct ?? undefined,
      });
      if (!detected.length) {
        return { ok: false, detail: 'no_signals', stop: 'IDLE' as const, value: [] };
      }
      return { ok: true, detail: `${detected.length}_signals`, value: detected };
    });

    const selected = await chain.run('hypothesis', async () => {
      if (!dryRun && (await countHitlDispatchedToday()) >= 2) {
        return {
          ok: false,
          detail: 'daily_hitl_cap_reached',
          stop: 'IDLE' as const,
          value: null as unknown as { hyp: GrowthHypothesis; baseSha: string },
        };
      }
      if (!dryRun && process.env.AGENTIC_OPS_GROWTH_WRITE !== '1') {
        throw new Error('growth_write_disabled');
      }
      if (!getGithubRepoConfig()) throw new Error('github_token_missing');

      const ranked = await proposeHypotheses(signals);
      const experiments = await listAllGrowthExperiments();
      const baseSha = await getBranchHeadSha('main');
      if (!baseSha) throw new Error('main_sha_missing');

      const cache: Record<string, string> = {};
      const skipped: string[] = [];
      const errors: string[] = [];

      for (const hyp of ranked) {
        const s = hyp.signal;
        const key = `${s.surface}${s.target_path}:${hyp.parameter_class}`;
        const contract = getGrowthContract(s.surface, s.target_path, hyp.parameter_class);
        if (!contract || contract.hypothesis !== hyp.hypothesis) {
          throw new Error(`hypothesis_contract_mismatch:${key}`);
        }
        if (!dryRun) {
          const conflict = findGrowthConflict(
            {
              experiment_id: '__candidate__',
              surface: s.surface,
              target_path: s.target_path,
              target_url: s.target_url,
              parameter_class: hyp.parameter_class,
              files_touched: contract.files,
            },
            experiments,
          );
          if (conflict) {
            skipped.push(`${key}:reserved_by_${conflict.experiment_id}`);
            continue;
          }
        }

        const missing = contract.files.filter((f) => cache[f] === undefined);
        if (missing.length) Object.assign(cache, await readGrowthFiles(missing, baseSha));
        const prepared = prepareGrowthPatch({
          contract,
          base: cache,
          experimentId: 'GRO-CANDIDATE',
        });
        if (!prepared.ok) {
          if (prepared.exhausted) skipped.push(`${key}:${prepared.detail}`);
          else errors.push(`${key}:${prepared.detail}`);
          continue;
        }
        if (errors.length) {
          // A higher-ranked candidate with unexpected source content is a failed gate.
          throw new Error(`candidate_source_invalid:${errors.join('|')}`);
        }
        return {
          ok: true,
          detail: `${key}${skipped.length ? `; skipped=${skipped.join(',')}` : ''}`,
          value: { hyp, baseSha },
        };
      }

      if (errors.length) {
        throw new Error(`candidate_source_invalid:${errors.join('|')}`);
      }
      return {
        ok: false,
        detail: ranked.length
          ? `no_available_hypothesis:${skipped.join(',')}`
          : 'all_hypotheses_suppressed_or_unsupported',
        stop: 'IDLE' as const,
        value: null as unknown as { hyp: GrowthHypothesis; baseSha: string },
      };
    });

    const { hyp, baseSha } = selected;

    let state = await chain.run('reservation', async () => {
      const initial = createInitialGrowthState({
        experiment_id: newExperimentId(),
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
      initial.gate_version = 2;
      initial.step_gates = chain.gates;
      initial.files_touched = getGrowthContract(
        hyp.signal.surface,
        hyp.signal.target_path,
        hyp.parameter_class,
      )!.files;
      initial.rollback_sha = baseSha;

      const reserved = await reserveGrowthExperiment(initial);
      if (!reserved.ok || !reserved.state) {
        return {
          ok: false,
          detail: reserved.detail,
          stop:
            reserved.detail.startsWith('target_reserved:') || reserved.detail === 'daily_hitl_cap_reached'
              ? ('IDLE' as const)
              : undefined,
          value: initial,
        };
      }
      experimentId = initial.experiment_id;
      chain.attach((gates, gate) => saveGrowthStepGates(initial.experiment_id, gates, gate));
      const analyzed = await requireGrowthTransition(initial.experiment_id, ['DETECTED'], {
        stage: 'ANALYZED',
      });
      return { ok: true, detail: 'target_reserved', value: analyzed };
    });

    const id = state.experiment_id;

    patched = await chain.run('patch', async () => {
      const result = await applyGrowthPatch({ state, hyp, dryRun, baseSha });
      if (!result.ok) {
        await requireGrowthTransition(id, ['ANALYZED'], {
          stage: 'PATCHING',
          branch: result.branch,
          files_touched: result.files,
          rollback_sha: result.rollback_sha || baseSha,
          error: result.detail,
          patch_attempts: 1,
        });
        return { ok: false, detail: result.detail, value: result };
      }
      state = await requireGrowthTransition(id, ['ANALYZED'], {
        stage: 'PATCHING',
        branch: result.branch,
        files_touched: result.files,
        patch_commit_sha: result.patch_commit_sha,
        rollback_sha: result.rollback_sha,
        pr_url: result.pr_url || null,
        changes: result.changes || [],
        patch_attempts: 1,
        error: null,
      });
      if (!dryRun && !result.pr_url) {
        return { ok: false, detail: 'growth_pull_request_missing', value: result };
      }
      return { ok: true, detail: result.detail, value: result };
    });

    const patch = patched;
    const legacyGates: GrowthGates = {
      allowed_parameter_scope: 'PENDING',
      section_6b_claim_gate: 'PENDING',
      verify_aeo_ssot: 'PENDING',
      preview_smoke_200: 'PENDING',
      freeze_calendar_clear: false,
      gate_evidence: null,
    };

    await chain.run('scope', () => {
      const result = runScopeGate(patch.files);
      Object.assign(legacyGates, result.gates);
      return result;
    });

    await chain.run('alignment', async () => {
      if (dryRun) {
        const base = await readGrowthFiles(patch.files, baseSha);
        return verifyGrowthFiles(
          state,
          base,
          Object.fromEntries((patch.mutated || []).map((f) => [f.path, f.content])),
        );
      }
      return verifyCommittedGrowthPatch(state, { requireCurrentMain: true });
    });

    await chain.run('claims', () => {
      const result = runSection6bGate(
        [hyp.hypothesis, ...(state.changes || []).map((c) => c.after)].join('\n'),
      );
      Object.assign(legacyGates, result.gates);
      return result;
    });

    await chain.run('aeo', async () => {
      const result = await runAeoSsotGate();
      Object.assign(legacyGates, result.gates);
      return result;
    });

    await chain.run('freeze', () => {
      const result = runFreezeGate();
      Object.assign(legacyGates, result.gates);
      return result;
    });

    const previewUrl = await chain.run('preview', async () => {
      if (dryRun) {
        legacyGates.preview_smoke_200 = 'PASS';
        legacyGates.gate_evidence = 'dry_run';
        return {
          ok: true,
          detail: 'dry_run_preview_not_deployed',
          simulated: true,
          value: null as string | null,
        };
      }
      const smoked = await smokeGrowthPreview({
        branch: patch.branch,
        sha: patch.patch_commit_sha!,
        smokePath: previewSmokePath(hyp.signal.target_path, hyp.signal.surface),
        changes: state.changes,
      });
      legacyGates.preview_smoke_200 = smoked.ok ? 'PASS' : 'FAIL';
      if (!smoked.ok || !smoked.preview_url) {
        return { ok: false, detail: smoked.detail || 'preview_missing', value: null as string | null };
      }
      legacyGates.gate_evidence = 'vercel_preview';
      return { ok: true, detail: smoked.detail, value: smoked.preview_url as string | null };
    });

    state = await requireGrowthTransition(id, ['PATCHING'], {
      stage: 'GATED',
      gates: legacyGates,
      preview_url: previewUrl,
      error: null,
    });

    await chain.run('approval_email', async () => {
      const tokens = createHitlTokenPair({
        incident_id: id,
        patch_commit_sha: state.patch_commit_sha!,
        preview_deployment_id: previewUrl || 'growth-preview',
      });
      const notifiedAt = new Date().toISOString();
      const brief = buildBriefLines(state);

      state = await requireGrowthTransition(id, ['GATED'], {
        stage: 'HITL_AWAITING',
        hitl_status: 'AWAITING_ABBA_POST_APPROVAL',
        hitl_jti: tokens.jti,
        hitl_jti_consumed: false,
        hitl_token_exp: tokens.exp,
        hitl_last_notified_at: notifiedAt,
        hitl_remind_count: 0,
        brief_lines: brief,
        preview_url: previewUrl,
        gates: legacyGates,
      });

      if (dryRun) {
        await appendGrowthTrace(state.trace_id, {
          event: 'growth_hitl_dry_run_held',
          detail: 'synthetic_dry_run_does_not_page_ceo',
        });
        return { ok: true, detail: 'dry_run_email_held', simulated: true };
      }

      const origin = appOrigin();
      const approveUrl = `${origin}/api/agentic-ops/growth-hitl?token=${encodeURIComponent(tokens.approveToken)}`;
      const rejectUrl = `${origin}/api/agentic-ops/growth-hitl?token=${encodeURIComponent(tokens.rejectToken)}`;
      const send = await sendGrowthHitlEmail({ state, approveUrl, rejectUrl });

      if (send.error || !send.id) {
        return { ok: false, detail: `hitl_email:${send.error || 'missing_email_id'}` };
      }
      await requireGrowthTransition(id, ['HITL_AWAITING'], {
        stage: 'HITL_AWAITING',
        hitl_dispatched_at: notifiedAt,
      });
      await appendGrowthTrace(state.trace_id, {
        event: 'growth_hitl_dispatched',
        email_id: send.id,
        ...(send.to ? { email_to: send.to } : {}),
        email_ok: true,
      });
      return { ok: true, detail: `approval_email_sent:${send.id}` };
    });

    return finish(true, dryRun ? 'hitl_awaiting_dry_run' : 'hitl_awaiting');
  } catch (e) {
    const step = e instanceof GrowthStepError ? e.step : 'pipeline';
    const status = e instanceof GrowthStepError ? e.status : 'FAIL';
    const detail = e instanceof GrowthStepError ? e.detail : e instanceof Error ? e.message : String(e);

    if (status === 'IDLE') return finish(true, detail);
    if (status === 'WAITING') return finish(true, `waiting:${step}:${detail}`);

    let failure = `gate_${step}:${detail}`;
    if (experimentId) {
      try {
        const current = await getGrowthExperiment(experimentId);
        if (
          current &&
          ['DETECTED', 'ANALYZED', 'PATCHING', 'GATED', 'HITL_AWAITING'].includes(current.stage)
        ) {
          await requireGrowthTransition(experimentId, [current.stage], {
            stage: 'FAILED',
            error: failure,
          });
          if (!dryRun && current.branch) {
            const pr = await findOpenSecurityPr(current.branch);
            if (pr) {
              const closed = await closeHarnessPr(
                pr.prNumber,
                `Growth harness stopped ${experimentId}: ${failure}`,
              );
              if (!closed.ok) failure += `|close_pr_failed:${closed.detail}`;
            }
          }
        }
      } catch (recordError) {
        failure += `|failure_recording_error:${recordError instanceof Error ? recordError.message : String(recordError)}`;
      }
    }

    if (!dryRun) await alertGrowthFailure(step, failure, experimentId);
    try {
      return await finish(false, failure);
    } catch {
      return {
        ok: false,
        detail: failure,
        experiment: null,
        step_gates: chain.gates,
        maintenance,
        integrity,
      };
    }
  }
}
