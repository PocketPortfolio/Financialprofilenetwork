/**
 * Growth harness tick heartbeat + stall detector.
 * Every 6h eval writes a heartbeat. Backup-poll pages ai@ if the tick goes silent.
 */
import { getFirestore } from 'firebase-admin/firestore';
import { initializeApp, getApps, cert } from 'firebase-admin/app';
import { sendGrowthOpsAlert } from './ops-alert';
import type { GrowthStepGates } from './types';

export const GROWTH_HARNESS_META_COLLECTION = 'growth_harness_meta';
export const GROWTH_HARNESS_LATEST_DOC = 'latest_tick';

/** 6h cadence + 1h grace. */
export const GROWTH_TICK_STALE_MS = 7 * 60 * 60 * 1000;
/** Do not re-page ai@ more than once per 6h while still stale. */
export const GROWTH_STALL_REPAGE_MS = 6 * 60 * 60 * 1000;

export interface GrowthTickHeartbeat {
  at: string;
  ok: boolean;
  http_status: number;
  detail: string;
  integrity_status?: string | null;
  experiment_id?: string | null;
  maintenance?: unknown;
  step_gates?: GrowthStepGates;
}

function getDb() {
  if (!getApps().length) {
    initializeApp({
      credential: cert({
        projectId: process.env.FIREBASE_PROJECT_ID,
        clientEmail: process.env.FIREBASE_CLIENT_EMAIL,
        privateKey: process.env.FIREBASE_PRIVATE_KEY?.replace(/\\n/g, '\n'),
      }),
    });
  }
  return getFirestore();
}

export function isGrowthTickStale(
  lastTickAt: string | null | undefined,
  nowMs = Date.now(),
  staleMs = GROWTH_TICK_STALE_MS,
): boolean {
  if (!lastTickAt) return true;
  const t = Date.parse(lastTickAt);
  if (!Number.isFinite(t)) return true;
  return nowMs - t > staleMs;
}

export function shouldPageGrowthStall(opts: {
  lastTickAt?: string | null;
  lastAlertAt?: string | null;
  nowMs?: number;
}): { page: boolean; reason: string } {
  const nowMs = opts.nowMs ?? Date.now();
  if (!isGrowthTickStale(opts.lastTickAt, nowMs)) {
    return { page: false, reason: 'tick_fresh' };
  }
  if (opts.lastAlertAt) {
    const alertAt = Date.parse(opts.lastAlertAt);
    if (Number.isFinite(alertAt) && nowMs - alertAt < GROWTH_STALL_REPAGE_MS) {
      return { page: false, reason: 'alert_interval' };
    }
  }
  return { page: true, reason: opts.lastTickAt ? 'tick_stale' : 'tick_missing' };
}

export async function writeGrowthTickHeartbeat(
  beat: GrowthTickHeartbeat,
): Promise<{ ok: boolean; detail: string }> {
  try {
    await getDb()
      .collection(GROWTH_HARNESS_META_COLLECTION)
      .doc(GROWTH_HARNESS_LATEST_DOC)
      .set(
        {
          ...beat,
          updated_at: new Date().toISOString(),
        },
        { merge: true },
      );
    return { ok: true, detail: 'heartbeat_written' };
  } catch (e) {
    return { ok: false, detail: e instanceof Error ? e.message : 'heartbeat_write_failed' };
  }
}

export async function readGrowthTickHeartbeat(): Promise<{
  lastTickAt: string | null;
  lastAlertAt: string | null;
  last: GrowthTickHeartbeat | null;
}> {
  const snap = await getDb()
    .collection(GROWTH_HARNESS_META_COLLECTION)
    .doc(GROWTH_HARNESS_LATEST_DOC)
    .get();
  if (!snap.exists) {
    return { lastTickAt: null, lastAlertAt: null, last: null };
  }
  const data = snap.data() || {};
  return {
    lastTickAt: typeof data.at === 'string' ? data.at : null,
    lastAlertAt: typeof data.last_alert_at === 'string' ? data.last_alert_at : null,
    last: {
      at: String(data.at || ''),
      ok: Boolean(data.ok),
      http_status: Number(data.http_status || 0),
      detail: String(data.detail || ''),
      integrity_status: data.integrity_status ?? null,
      experiment_id: data.experiment_id ?? null,
    },
  };
}

export async function watchGrowthTickOrPage(): Promise<{
  stale: boolean;
  paged: boolean;
  reason: string;
  last_tick_at: string | null;
}> {
  const current = await readGrowthTickHeartbeat();
  const decision = shouldPageGrowthStall({
    lastTickAt: current.lastTickAt,
    lastAlertAt: current.lastAlertAt,
  });
  if (!decision.page) {
    return {
      stale: isGrowthTickStale(current.lastTickAt),
      paged: false,
      reason: decision.reason,
      last_tick_at: current.lastTickAt,
    };
  }

  const send = await sendGrowthOpsAlert({
    subject: '[Growth harness stall] 6h eval tick silent',
    lines: [
      'Growth Engineer Harness missed its 6h cadence.',
      `Last tick: ${current.lastTickAt || 'none'}`,
      `Last detail: ${current.last?.detail || 'none'}`,
      `Last HTTP: ${current.last?.http_status ?? 'none'}`,
      'CEO inbox is not the detector. Repair the eval cron, then confirm a 200 heartbeat.',
    ],
  });

  await getDb()
    .collection(GROWTH_HARNESS_META_COLLECTION)
    .doc(GROWTH_HARNESS_LATEST_DOC)
    .set(
      {
        last_alert_at: new Date().toISOString(),
        last_alert_ok: !send.error,
        last_alert_error: send.error ?? null,
      },
      { merge: true },
    );

  return {
    stale: true,
    paged: !send.error,
    reason: send.error ? `page_failed:${send.error}` : decision.reason,
    last_tick_at: current.lastTickAt,
  };
}
