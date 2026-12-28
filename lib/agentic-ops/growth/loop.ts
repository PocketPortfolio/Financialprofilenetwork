/**
 * Growth harness maintenance loop: repair false promotes, 72h/7d readouts,
 * expire stale HITL, re-issue expired approval links, retry IndexNow.
 */
import { collectTelemetrySnapshot } from './connectors';
import {
  appendGrowthTrace,
  isRealPromotedShip,
  listAllGrowthExperiments,
  listGrowthByStage,
  listGrowthExperiments,
  requireGrowthTransition,
  saveGrowthStepGates,
  transitionGrowthStage,
} from './ledger';
import { remindStaleGrowthHitl, watchOpenGrowthPrs } from './hitl-remind';
import { writeGrowthReadout } from './promote';
import { closeHarnessPr, compareGrowthCommits, findOpenSecurityPr, getBranchHeadSha } from '../github-api';
import { verifyCommittedGrowthPatch } from './patch';
import { findGrowthConflict } from './reservation';
import { requirePreviousGrowthGates, verifyPreapprovalGates } from './step-gates';
import { reconcileGrowthProduction } from './production';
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
    return { ok: res.ok || res.status === 202, detail: `indexnow_${res.status}` };
  } catch (e) {
    return { ok: false, detail: e instanceof Error ? e.message : 'indexnow_error' };
  }
}

export async function repairInvalidPromotes(): Promise<string[]> {
  const repaired: string[] = [];
  const all = await listGrowthExperiments(160);
  for (const state of all) {
    const dry =
      state.source === 'synthetic_dry_run' ||
      String(state.patch_commit_sha || '').startsWith('dry');
    if (!dry) continue;
    if (state.stage !== 'PROMOTED' && state.stage !== 'APPROVED_PENDING_MERGE') continue;
    const next = await transitionGrowthStage(
      state.experiment_id,
      ['PROMOTED', 'APPROVED_PENDING_MERGE'],
      {
        stage: 'FAILED',
        cooldown_until: null,
        error: 'repaired_dry_or_synthetic_promote',
      }
    );
    if (next?.stage === 'FAILED') {
      repaired.push(state.experiment_id);
      await appendGrowthTrace(state.trace_id, {
        event: 'growth_repaired_false_promote',
        from: state.stage,
      });
    }
  }
  return repaired;
}

export async function runGrowthReadouts(): Promise<
  Array<{ experiment_id: string; which: '72h' | '7d'; ok: boolean; detail?: string }>
> {
  const promoted = (await listAllGrowthExperiments()).filter(
    (s) => s.stage === 'PROMOTED' && isRealPromotedShip(s),
  );
  const out: Array<{ experiment_id: string; which: '72h' | '7d'; ok: boolean; detail?: string }> = [];
  const now = Date.now();

  const due = promoted.filter((state) => {
    if (state.error === 'released_mismatched_legacy_lock') return false;
    if (state.attribution?.readout_7d) return false;
    const started = Date.parse(state.attribution?.clock_started_at || '');
    if (!Number.isFinite(started)) {
      if (state.gate_version === 2) {
        out.push({
          experiment_id: state.experiment_id,
          which: state.attribution?.readout_72h ? '7d' : '72h',
          ok: false,
          detail: 'readout_clock_missing',
        });
        return false;
      }
      const legacy = Date.parse(state.updated_at || '');
      if (!Number.isFinite(legacy)) return false;
      return (now - legacy) / 3_600_000 >= 72;
    }
    const ageH = (now - started) / 3_600_000;
    return (
      (ageH >= 72 && !state.attribution?.readout_72h) ||
      (ageH >= 168 && !state.attribution?.readout_7d)
    );
  });

  if (!due.length) return out;
  const snapshot = await collectTelemetrySnapshot();

  for (const state of due) {
    const started = Date.parse(state.attribution?.clock_started_at || state.updated_at || '');
    const ageH = (now - started) / 3_600_000;
    const path = snapshot.paths.find(
      (p) => p.path === state.target_path && (p.surface ? p.surface === state.surface : true),
    );
    const paid = snapshot.founders?.stripe_paid_keys ?? 0;

    for (const which of ['72h', '7d'] as const) {
      const existing = which === '72h' ? state.attribution?.readout_72h : state.attribution?.readout_7d;
      if (existing) continue;
      if (ageH < (which === '72h' ? 72 : 168)) continue;

      if (snapshot.sources.gsc !== 'OK' || snapshot.sources.firestore_leads !== 'OK' || !path) {
        out.push({
          experiment_id: state.experiment_id,
          which,
          ok: false,
          detail: !path
            ? 'readout_path_metrics_missing'
            : `readout_telemetry:gsc=${snapshot.sources.gsc},leads=${snapshot.sources.firestore_leads}`,
        });
        break;
      }

      try {
        const written = await writeGrowthReadout(state.experiment_id, which, {
          leads: which === '72h'
            ? snapshot.open_leads_72h ?? path.leads_7d
            : snapshot.open_leads_7d ?? path.leads_7d,
          clicks: which === '72h' ? path.clicks_72h ?? 0 : path.clicks_7d ?? 0,
          paid_keys: paid,
          window: which === '72h'
            ? '72h'
            : snapshot.gsc_freshness === 'final' ? '7d_final' : '7d_rolling',
        });
        out.push({
          experiment_id: state.experiment_id,
          which,
          ok: Boolean(written),
          ...(written ? {} : { detail: 'readout_not_written' }),
        });
        if (!written) break;
      } catch (e) {
        out.push({
          experiment_id: state.experiment_id,
          which,
          ok: false,
          detail: e instanceof Error ? e.message : String(e),
        });
        break;
      }
    }
  }
  return out;
}

async function closeExperimentPr(state: GrowthExperimentState, reason: string): Promise<void> {
  if (!state.branch) return;
  const pr = await findOpenSecurityPr(state.branch);
  if (!pr) return;
  const closed = await closeHarnessPr(pr.prNumber, `Growth harness: ${reason}`);
  if (!closed.ok) throw new Error(`close_pr_failed:${state.experiment_id}:${closed.detail}`);
}

/** Retire approvals that cannot pass the current gates, and release abandoned reservations. */
export async function expireStaleGrowthHitl(): Promise<string[]> {
  const expired: string[] = [];
  const all = await listAllGrowthExperiments();
  const now = Date.now();

  for (const state of all) {
    if (state.source === 'synthetic_dry_run') continue;

    if (
      state.stage === 'PROMOTED' &&
      state.gate_version !== 2 &&
      state.surface === 'open' &&
      state.target_path === '/' &&
      state.parameter_class === 'buyer_noun_h2' &&
      state.files_touched?.length === 1 &&
      state.files_touched[0] === 'app/open/page.tsx' &&
      state.cooldown_until &&
      Date.parse(state.cooldown_until) > now
    ) {
      await requireGrowthTransition(state.experiment_id, ['PROMOTED'], {
        stage: 'PROMOTED',
        cooldown_until: null,
        error: 'released_mismatched_legacy_lock',
      });
      await appendGrowthTrace(state.trace_id, {
        event: 'growth_legacy_lock_released',
        detail: 'Legacy Open home experiment changed search metadata instead of the promised heading and contact button. Live content retained.',
      });
      expired.push(state.experiment_id);
      continue;
    }

    const building = ['DETECTED', 'ANALYZED', 'PATCHING', 'GATED'].includes(state.stage);
    if (building && now - Date.parse(state.updated_at || state.created_at) > 60 * 60 * 1000) {
      await requireGrowthTransition(state.experiment_id, [state.stage], {
        stage: 'FAILED',
        error: `abandoned_step:${state.stage}`,
      });
      await closeExperimentPr(state, `Experiment ${state.experiment_id} stopped before completing its gates.`);
      expired.push(state.experiment_id);
      throw new Error(`abandoned_experiment:${state.experiment_id}:${state.stage}`);
    }

    // An approval that stopped mid-flight may or may not have merged.
    // Reconcile against main before deciding whether to verify or fail it.
    if (
      state.stage === 'APPROVED' &&
      state.gate_version === 2 &&
      now - Date.parse(state.updated_at || state.created_at) > 60 * 60 * 1000
    ) {
      const main = await getBranchHeadSha('main');
      if (!main || !state.patch_commit_sha) {
        throw new Error(`approval_reconciliation_unavailable:${state.experiment_id}`);
      }
      const comparison = await compareGrowthCommits(state.patch_commit_sha, main);
      if (comparison.status === 'ahead' || comparison.status === 'identical') {
        const previous = requirePreviousGrowthGates(state.step_gates, 'merge', { live: true });
        if (!previous.ok) {
          throw new Error(`merged_experiment_missing_gate:${state.experiment_id}:${previous.detail}`);
        }
        await requireGrowthTransition(state.experiment_id, ['APPROVED'], {
          stage: 'MERGED_PENDING_VERIFY',
          deploy_sha: main,
          merged_at: state.updated_at || new Date().toISOString(),
          cooldown_until: null,
          error: null,
        });
        if (state.step_gates?.merge?.status !== 'PASS') {
          const gate = {
            step: 'merge' as const,
            status: 'PASS' as const,
            detail: 'recovered_merge_confirmed_on_main',
            at: new Date().toISOString(),
          };
          await saveGrowthStepGates(state.experiment_id, { ...state.step_gates, merge: gate }, gate);
        }
      } else {
        await closeExperimentPr(state, `Experiment ${state.experiment_id} stopped during approval before merging.`);
        await requireGrowthTransition(state.experiment_id, ['APPROVED'], {
          stage: 'FAILED',
          error: 'abandoned_step:APPROVED',
        });
      }
      throw new Error(`interrupted_approval_reconciled:${state.experiment_id}`);
    }

    if (state.stage !== 'HITL_AWAITING') continue;

    let invalid: string | null = null;
    const gates = verifyPreapprovalGates(state);
    if (!gates.ok) {
      invalid = gates.detail;
    } else {
      const others = all.filter(
        (other) =>
          !(
            other.stage === 'HITL_AWAITING' &&
            other.gate_version === 2 &&
            (other.created_at > state.created_at ||
              (other.created_at === state.created_at && other.experiment_id > state.experiment_id))
          ),
      );
      const conflict = findGrowthConflict(state, others);
      if (conflict) {
        invalid = `target_reserved:${conflict.experiment_id}:${conflict.stage}`;
      } else {
        const committed = await verifyCommittedGrowthPatch(state, { requireCurrentMain: true });
        if (!committed.ok) {
          if (
            committed.detail === 'branch_head_missing' ||
            committed.detail === 'main_sha_missing' ||
            committed.detail.startsWith('file_missing:')
          ) {
            throw new Error(`approval_verification_unavailable:${state.experiment_id}:${committed.detail}`);
          }
          invalid = committed.detail;
        }
      }
    }

    if (invalid) {
      // Close first so a GitHub failure leaves the ledger entry available for retry.
      await closeExperimentPr(state, `Experiment ${state.experiment_id} expired: ${invalid}.`);
      await requireGrowthTransition(state.experiment_id, ['HITL_AWAITING'], {
        stage: 'EXPIRED',
        hitl_status: 'EXPIRED',
        error: `approval_expired:${invalid}`,
      });
      expired.push(state.experiment_id);
    }
  }
  return expired;
}

/** Synthetic dry-runs must not sit on ceo@ as live HITL. */
export async function closeStaleSyntheticDryRuns(): Promise<string[]> {
  const closed: string[] = [];
  const all = await listGrowthExperiments(160);
  const cutoff = Date.now() - 48 * 3600_000;
  for (const state of all) {
    if (state.source !== 'synthetic_dry_run') continue;
    if (state.stage !== 'HITL_AWAITING') continue;
    const created = Date.parse(state.created_at || '');
    if (!Number.isFinite(created) || created > cutoff) continue;
    const next = await transitionGrowthStage(state.experiment_id, ['HITL_AWAITING'], {
      stage: 'FAILED',
      hitl_status: 'EXPIRED',
      error: 'synthetic_dry_run_closed',
    });
    if (next?.stage === 'FAILED') {
      closed.push(state.experiment_id);
      await appendGrowthTrace(state.trace_id, {
        event: 'growth_synthetic_dry_run_closed',
        from: 'HITL_AWAITING',
      });
    }
  }
  return closed;
}

export interface GrowthMaintenanceResult {
  ok: boolean;
  detail: string;
  waiting?: boolean;
  repaired: string[];
  readouts: Array<{ experiment_id: string; which: '72h' | '7d'; ok: boolean; detail?: string }>;
  expired: string[];
  reminders: Awaited<ReturnType<typeof remindStaleGrowthHitl>>;
  steps: Array<{ name: string; status: 'PASS' | 'FAIL' | 'WAITING' | 'PENDING'; detail: string }>;
}

export async function runGrowthMaintenance(): Promise<GrowthMaintenanceResult> {
  const names = [
    'repair',
    'cleanup',
    'pull_requests',
    'production_verification',
    'legacy_indexnow',
    'reminders',
    'readouts',
  ];
  const result: GrowthMaintenanceResult = {
    ok: true,
    detail: 'maintenance_pass',
    repaired: [],
    readouts: [],
    expired: [],
    reminders: { checked: 0, reminded: [], skipped: [], failures: [] },
    steps: names.map((name) => ({ name, status: 'PENDING', detail: 'not_started' })),
  };

  const actions: Record<string, () => Promise<{ status?: 'WAITING'; detail: string; failed?: boolean }>> = {
    repair: async () => {
      result.repaired = await repairInvalidPromotes();
      return { detail: `${result.repaired.length}_repaired` };
    },
    cleanup: async () => {
      result.expired = await expireStaleGrowthHitl();
      result.expired.push(...(await closeStaleSyntheticDryRuns()));
      return { detail: `${result.expired.length}_closed` };
    },
    pull_requests: async () => {
      const watched = await watchOpenGrowthPrs();
      if (watched.unattended.length) {
        return {
          failed: true,
          detail: watched.unattended.map((p) => `PR#${p.pr}:${p.reason}`).join('|'),
        };
      }
      return { detail: `${watched.closed.length}_leftover_prs_closed` };
    },
    production_verification: async () => {
      const checked = await reconcileGrowthProduction({ alert: false });
      const failed = checked.filter((c) => !c.ok && !c.pending);
      if (failed.length) {
        return {
          failed: true,
          detail: failed.map((c) => `${c.experiment_id}:${c.detail}`).join('|'),
        };
      }
      const waiting = checked.filter((c) => c.pending);
      if (waiting.length) {
        return {
          status: 'WAITING',
          detail: waiting.map((c) => `${c.experiment_id}:${c.detail}`).join('|'),
        };
      }
      return { detail: `${checked.length}_production_checks_passed` };
    },
    legacy_indexnow: async () => {
      const legacy = (await listGrowthByStage('PROMOTED', 80)).filter(
        (s) => s.gate_version !== 2 && isRealPromotedShip(s) && s.error?.startsWith('indexnow_soft:'),
      );
      for (const state of legacy) {
        const ping = await pingIndexNow(state.target_url);
        if (!ping.ok) return { failed: true, detail: `${state.experiment_id}:${ping.detail}` };
        await requireGrowthTransition(state.experiment_id, ['PROMOTED'], {
          stage: 'PROMOTED',
          error: null,
        });
      }
      return { detail: `${legacy.length}_retried` };
    },
    reminders: async () => {
      result.reminders = await remindStaleGrowthHitl();
      if (result.reminders.failures.length) {
        return {
          failed: true,
          detail: result.reminders.failures.map((f) => `${f.experiment_id}:${f.detail}`).join('|'),
        };
      }
      return { detail: `${result.reminders.reminded.length}_reminders_sent` };
    },
    readouts: async () => {
      result.readouts = await runGrowthReadouts();
      const failed = result.readouts.filter((r) => !r.ok);
      if (failed.length) {
        return {
          failed: true,
          detail: failed.map((r) => `${r.experiment_id}:${r.which}:${r.detail || 'failed'}`).join('|'),
        };
      }
      return { detail: `${result.readouts.length}_readouts_written` };
    },
  };

  for (const step of result.steps) {
    try {
      const outcome = await actions[step.name]();
      step.detail = outcome.detail;
      step.status = outcome.failed ? 'FAIL' : outcome.status || 'PASS';
    } catch (e) {
      step.status = 'FAIL';
      step.detail = e instanceof Error ? e.message : String(e);
    }
    if (step.status !== 'PASS') {
      result.ok = false;
      result.waiting = step.status === 'WAITING';
      result.detail = `maintenance_${step.name}:${step.detail}`;
      break;
    }
  }
  return result;
}
