/**
 * Growth harness maintenance loop: repair false promotes, 72h/7d readouts,
 * expire stale HITL, re-issue expired approval links, retry IndexNow.
 */
import { collectTelemetrySnapshot } from './connectors';
import {
  appendGrowthTrace,
  isRealPromotedShip,
  listGrowthByStage,
  listGrowthExperiments,
  transitionGrowthStage,
} from './ledger';
import { remindStaleGrowthHitl } from './hitl-remind';
import { writeGrowthReadout } from './promote';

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
  Array<{ experiment_id: string; which: '72h' | '7d'; ok: boolean }>
> {
  const promoted = await listGrowthByStage('PROMOTED', 80);
  const snapshot = await collectTelemetrySnapshot();
  const out: Array<{ experiment_id: string; which: '72h' | '7d'; ok: boolean }> = [];
  const now = Date.now();
  if (snapshot.sources.gsc !== 'OK' || snapshot.sources.firestore_leads !== 'OK') {
    for (const state of promoted) {
      if (!isRealPromotedShip(state)) continue;
      if (!state.attribution?.readout_72h) {
        out.push({ experiment_id: state.experiment_id, which: '72h', ok: false });
      } else if (!state.attribution?.readout_7d) {
        out.push({ experiment_id: state.experiment_id, which: '7d', ok: false });
      }
    }
    return out;
  }

  for (const state of promoted) {
    if (!isRealPromotedShip(state)) continue;
    const started = Date.parse(state.attribution?.clock_started_at || state.updated_at || '');
    if (!Number.isFinite(started)) continue;
    const ageH = (now - started) / 3_600_000;
    const path = snapshot.paths.find(
      (p) => p.path === state.target_path && (p.surface ? p.surface === state.surface : true),
    );
    const paid = snapshot.founders?.stripe_paid_keys ?? 0;
    const metrics72 = {
      leads: snapshot.open_leads_72h ?? path?.leads_7d ?? 0,
      clicks: path?.clicks_72h ?? 0,
      paid_keys: paid,
      window: '72h',
    };
    const metrics7 = {
      leads: snapshot.open_leads_7d ?? path?.leads_7d ?? 0,
      clicks: path?.clicks_7d ?? 0,
      paid_keys: paid,
      window: snapshot.gsc_freshness === 'final' ? '7d_final' : '7d',
    };

    if (ageH >= 72 && !state.attribution?.readout_72h) {
      const written = await writeGrowthReadout(state.experiment_id, '72h', metrics72);
      out.push({ experiment_id: state.experiment_id, which: '72h', ok: Boolean(written) });
    }
    if (ageH >= 168 && !state.attribution?.readout_7d) {
      const written = await writeGrowthReadout(state.experiment_id, '7d', metrics7);
      out.push({ experiment_id: state.experiment_id, which: '7d', ok: Boolean(written) });
    }

    if (state.error?.startsWith('indexnow_soft:')) {
      const ping = await pingIndexNow(state.target_url);
      if (ping.ok) {
        await transitionGrowthStage(state.experiment_id, ['PROMOTED'], {
          stage: 'PROMOTED',
          error: null,
        });
      }
    }
  }
  return out;
}

export async function expireStaleGrowthHitl(): Promise<string[]> {
  // Open growth/* PRs stay on the reminder loop until Hold or PR close.
  // A 48h expire left the human with a dead card and no successor.
  return [];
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

export async function runGrowthMaintenance(): Promise<{
  repaired: string[];
  readouts: Array<{ experiment_id: string; which: '72h' | '7d'; ok: boolean }>;
  expired: string[];
  reminders: Awaited<ReturnType<typeof remindStaleGrowthHitl>>;
}> {
  const repaired = await repairInvalidPromotes();
  const syntheticClosed = await closeStaleSyntheticDryRuns();
  const expired = [...(await expireStaleGrowthHitl()), ...syntheticClosed];
  const reminders = await remindStaleGrowthHitl();
  const readouts = await runGrowthReadouts();
  return { repaired, readouts, expired, reminders };
}
