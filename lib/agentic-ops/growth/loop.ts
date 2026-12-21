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

const HITL_EXPIRE_MS = 48 * 60 * 60 * 1000;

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

  for (const state of promoted) {
    if (!isRealPromotedShip(state)) continue;
    const started = Date.parse(state.attribution?.clock_started_at || state.updated_at || '');
    if (!Number.isFinite(started)) continue;
    const ageH = (now - started) / 3_600_000;
    const path = snapshot.paths.find((p) => p.path === state.target_path);
    const metrics = {
      leads: path?.leads_7d ?? 0,
      clicks: path?.clicks_7d ?? 0,
    };

    if (ageH >= 72 && !state.attribution?.readout_72h) {
      const written = await writeGrowthReadout(state.experiment_id, '72h', metrics);
      out.push({ experiment_id: state.experiment_id, which: '72h', ok: Boolean(written) });
    }
    if (ageH >= 168 && !state.attribution?.readout_7d) {
      const written = await writeGrowthReadout(state.experiment_id, '7d', metrics);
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
  const awaiting = await listGrowthByStage('HITL_AWAITING', 40);
  const expired: string[] = [];
  const now = Date.now();
  for (const state of awaiting) {
    const created = Date.parse(state.created_at);
    if (!Number.isFinite(created) || now - created < HITL_EXPIRE_MS) continue;
    const next = await transitionGrowthStage(state.experiment_id, ['HITL_AWAITING'], {
      stage: 'EXPIRED',
      hitl_status: 'EXPIRED',
      error: 'hitl_expired_48h',
    });
    if (next?.stage === 'EXPIRED') expired.push(state.experiment_id);
  }
  return expired;
}

export async function runGrowthMaintenance(): Promise<{
  repaired: string[];
  readouts: Array<{ experiment_id: string; which: '72h' | '7d'; ok: boolean }>;
  expired: string[];
  reminders: Awaited<ReturnType<typeof remindStaleGrowthHitl>>;
}> {
  const repaired = await repairInvalidPromotes();
  const expired = await expireStaleGrowthHitl();
  const reminders = await remindStaleGrowthHitl();
  const readouts = await runGrowthReadouts();
  return { repaired, readouts, expired, reminders };
}
