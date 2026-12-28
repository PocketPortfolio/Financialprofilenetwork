import { compareGrowthCommits, getBranchHeadSha } from '../github-api';
import { canonicalGrowthUrl, verifyGrowthAlignment, verifyRenderedGrowthChanges } from './contract';
import {
  appendGrowthTrace,
  getGrowthExperiment,
  listAllGrowthExperiments,
  requireGrowthTransition,
  saveGrowthStepGates,
} from './ledger';
import { sendGrowthOpsAlert } from './ops-alert';
import { GrowthGateChain } from './step-gates';
import type { GrowthExperimentState, GrowthStep } from './types';

export const GROWTH_PRODUCTION_GRACE_MS = 60 * 60 * 1000;

export function growthChainFor(state: GrowthExperimentState): GrowthGateChain {
  return new GrowthGateChain(state.step_gates, (gates, gate) =>
    saveGrowthStepGates(state.experiment_id, gates, gate),
  );
}

export async function alertGrowthFailure(
  step: GrowthStep | string,
  detail: string,
  experimentId?: string | null,
): Promise<void> {
  try {
    const sent = await sendGrowthOpsAlert({
      subject: `[Growth harness] ${step} gate failed`,
      lines: [
        `Step: ${step}`,
        `Experiment: ${experimentId || 'none'}`,
        `Detail: ${detail}`,
        'Subsequent Growth steps were stopped.',
      ],
    });
    if (sent.error) {
      console.error('[growth] ops alert failed', sent.error);
    }
  } catch (e) {
    console.error('[growth] ops alert failed', e instanceof Error ? e.message : String(e));
  }
}

export async function checkGrowthProduction(
  state: GrowthExperimentState,
): Promise<{ ok: boolean; detail: string }> {
  const aligned = verifyGrowthAlignment(state);
  if (!aligned.ok) return aligned;
  const url = canonicalGrowthUrl(state.surface, state.target_path);
  if (!url || url !== state.target_url) return { ok: false, detail: 'canonical_url_mismatch' };

  if (!state.deploy_sha) return { ok: false, detail: 'merge_sha_missing' };
  const main = await getBranchHeadSha('main');
  if (!main) return { ok: false, detail: 'main_sha_missing' };
  if (main !== state.deploy_sha) {
    const comparison = await compareGrowthCommits(state.deploy_sha, main);
    if (comparison.status !== 'ahead' && comparison.status !== 'identical') {
      return { ok: false, detail: `merge_not_on_main:${comparison.status}` };
    }
  }

  try {
    const res = await fetch(url, {
      method: 'GET',
      redirect: 'manual',
      cache: 'no-store',
      headers: { Accept: 'text/html', 'Cache-Control': 'no-cache' },
      signal: AbortSignal.timeout(15_000),
    });
    if (res.status !== 200) {
      return { ok: false, detail: `production_http_${res.status}` };
    }
    const rendered = verifyRenderedGrowthChanges(await res.text(), state.changes);
    return rendered.ok
      ? { ok: true, detail: `${url}:${rendered.detail}` }
      : { ok: false, detail: `production_${rendered.detail}` };
  } catch (e) {
    return { ok: false, detail: e instanceof Error ? e.message : 'production_fetch_failed' };
  }
}

export async function pingGrowthIndexNow(url: string): Promise<{ ok: boolean; detail: string }> {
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
      signal: AbortSignal.timeout(15_000),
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

/** Verify a merged experiment, then notify search engines. Safe to retry. */
export async function verifyMergedGrowthExperiment(
  experimentId: string,
  opts?: { alert?: boolean },
): Promise<{ ok: boolean; pending?: boolean; detail: string; state?: GrowthExperimentState }> {
  let state = await getGrowthExperiment(experimentId);
  if (!state) return { ok: false, detail: 'not_found' };
  if (state.gate_version !== 2) return { ok: false, detail: 'legacy_experiment_without_step_gates' };

  if (state.stage === 'MERGED_PENDING_VERIFY') {
    const chain = growthChainFor(state);
    const current = state;
    try {
      await chain.run('production', async () => {
        const checked = await checkGrowthProduction(current);
        if (checked.ok) return checked;
        const mergedAt = Date.parse(current.merged_at || '');
        const withinGrace =
          Number.isFinite(mergedAt) && Date.now() - mergedAt < GROWTH_PRODUCTION_GRACE_MS;
        return {
          ...checked,
          stop: withinGrace ? ('WAITING' as const) : undefined,
        };
      });
    } catch (e) {
      const detail = e instanceof Error ? e.message : String(e);
      const latest = await getGrowthExperiment(experimentId);
      const waiting = latest?.step_gates?.production?.status === 'WAITING';
      await requireGrowthTransition(experimentId, ['MERGED_PENDING_VERIFY'], {
        stage: 'MERGED_PENDING_VERIFY',
        error: waiting ? null : detail,
      });
      if (!waiting && opts?.alert !== false) {
        await alertGrowthFailure('production', detail, experimentId);
      }
      return {
        ok: false,
        pending: waiting,
        detail,
        state: (await getGrowthExperiment(experimentId)) || undefined,
      };
    }

    const now = new Date();
    const cooldown = new Date(
      now.getTime() + (state.observation_lock_hours || 168) * 3600_000,
    ).toISOString();
    state = await requireGrowthTransition(experimentId, ['MERGED_PENDING_VERIFY'], {
      stage: 'PROMOTED',
      production_verified_at: now.toISOString(),
      cooldown_until: cooldown,
      attribution: {
        ...state.attribution,
        clock_started_at: now.toISOString(),
      },
      error: null,
    });
    await appendGrowthTrace(state.trace_id, {
      event: 'growth_production_verified',
      url: state.target_url,
      merge_sha: state.deploy_sha,
      cooldown_until: cooldown,
    });
  }

  if (state.stage !== 'PROMOTED') {
    return { ok: false, detail: `wrong_stage:${state.stage}`, state };
  }

  state = (await getGrowthExperiment(experimentId)) || state;
  if (state.step_gates?.production?.status !== 'PASS') {
    return { ok: false, detail: 'production_gate_not_passed', state };
  }

  if (state.step_gates?.indexnow?.status !== 'PASS') {
    const chain = growthChainFor(state);
    const current = state;
    try {
      await chain.run('indexnow', () => pingGrowthIndexNow(current.target_url));
      await requireGrowthTransition(experimentId, ['PROMOTED'], {
        stage: 'PROMOTED',
        error: null,
      });
    } catch (e) {
      const detail = e instanceof Error ? e.message : String(e);
      await requireGrowthTransition(experimentId, ['PROMOTED'], {
        stage: 'PROMOTED',
        error: detail,
      });
      if (opts?.alert !== false) await alertGrowthFailure('indexnow', detail, experimentId);
      return {
        ok: false,
        detail,
        state: (await getGrowthExperiment(experimentId)) || undefined,
      };
    }
  }

  return {
    ok: true,
    detail: 'production_verified',
    state: (await getGrowthExperiment(experimentId)) || undefined,
  };
}

/** Recover a crash between saving the production gate and changing the stage. */
export async function reconcileGrowthProduction(opts?: {
  alert?: boolean;
}): Promise<Array<{ experiment_id: string; ok: boolean; pending?: boolean; detail: string }>> {
  const all = await listAllGrowthExperiments();
  const out: Array<{ experiment_id: string; ok: boolean; pending?: boolean; detail: string }> = [];
  for (const state of all) {
    if (state.gate_version !== 2 || state.source === 'synthetic_dry_run') continue;

    if (
      state.stage === 'MERGED_PENDING_VERIFY' &&
      state.step_gates?.production?.status === 'PASS'
    ) {
      const checked = await checkGrowthProduction(state);
      if (checked.ok) {
        const now = new Date();
        await requireGrowthTransition(state.experiment_id, ['MERGED_PENDING_VERIFY'], {
          stage: 'PROMOTED',
          production_verified_at: now.toISOString(),
          cooldown_until: new Date(
            now.getTime() + (state.observation_lock_hours || 168) * 3600_000,
          ).toISOString(),
          attribution: { ...state.attribution, clock_started_at: now.toISOString() },
          error: null,
        });
      }
    }

    const needsCheck =
      state.stage === 'MERGED_PENDING_VERIFY' ||
      (state.stage === 'PROMOTED' &&
        (state.step_gates?.production?.status !== 'PASS' ||
          state.step_gates?.indexnow?.status !== 'PASS'));
    if (!needsCheck) continue;
    try {
      const result = await verifyMergedGrowthExperiment(state.experiment_id, opts);
      out.push({
        experiment_id: state.experiment_id,
        ok: result.ok,
        pending: result.pending,
        detail: result.detail,
      });
    } catch (e) {
      const detail = e instanceof Error ? e.message : String(e);
      if (opts?.alert !== false) await alertGrowthFailure('production', detail, state.experiment_id);
      out.push({ experiment_id: state.experiment_id, ok: false, detail });
    }
  }
  return out;
}
