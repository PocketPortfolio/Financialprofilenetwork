import { getFirestore, Timestamp } from 'firebase-admin/firestore';
import { initializeApp, getApps, cert } from 'firebase-admin/app';
import {
  GROWTH_MEMORY_COLLECTION,
  type GrowthParameterMemory,
  type GrowthExperimentState,
} from './types';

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

function memoryRef(parameterClass: string) {
  const id = parameterClass.replace(/[^\w.-]+/g, '_').slice(0, 120);
  return getDb().collection(GROWTH_MEMORY_COLLECTION).doc(id);
}

export async function getParameterMemory(
  parameterClass: string
): Promise<GrowthParameterMemory | null> {
  const snap = await memoryRef(parameterClass).get();
  if (!snap.exists) return null;
  return snap.data() as GrowthParameterMemory;
}

export async function listParameterMemories(
  limit = 50
): Promise<GrowthParameterMemory[]> {
  const snap = await getDb()
    .collection(GROWTH_MEMORY_COLLECTION)
    .orderBy('weight', 'desc')
    .limit(limit)
    .get();
  return snap.docs.map((d) => d.data() as GrowthParameterMemory);
}

/** Pure ranking helper — higher weight first; open B2B bias applied by caller. */
export function rankByMemoryWeight<T extends { parameter_class: string; commercial_ev?: number }>(
  items: T[],
  weights: Map<string, number>
): T[] {
  return [...items].sort((a, b) => {
    const wa = weights.get(a.parameter_class) ?? 0;
    const wb = weights.get(b.parameter_class) ?? 0;
    const ea = a.commercial_ev ?? 0;
    const eb = b.commercial_ev ?? 0;
    return wb + eb * 10 - (wa + ea * 10) || a.parameter_class.localeCompare(b.parameter_class);
  });
}

export function isHypothesisSuppressed(
  memory: GrowthParameterMemory | null | undefined,
  hypothesis: string
): boolean {
  if (!memory?.suppressed_hypotheses?.length) return false;
  const needle = normalizeHypothesis(hypothesis);
  return memory.suppressed_hypotheses.some((h) => normalizeHypothesis(h) === needle);
}

function normalizeHypothesis(h: string): string {
  return h.trim().toLowerCase().replace(/\s+/g, ' ');
}

/**
 * Score a readout into class weight delta.
 * Positive lift → +weight; flat → 0; negative/reject → suppress hypothesis.
 */
export function scoreCommercialLift(opts: {
  baselineLeads: number;
  readoutLeads: number;
  baselineClicks: number;
  readoutClicks: number;
  baselinePaidKeys?: number;
  readoutPaidKeys?: number;
}): { polarity: 'positive' | 'negative' | 'flat'; delta: number; lift: number } {
  const leadDelta = opts.readoutLeads - opts.baselineLeads;
  const clickDelta = opts.readoutClicks - opts.baselineClicks;
  const paidDelta = (opts.readoutPaidKeys ?? 0) - (opts.baselinePaidKeys ?? 0);
  const lift = leadDelta * 10 + paidDelta * 20 + clickDelta;
  if (lift > 0) return { polarity: 'positive', delta: Math.min(5, 1 + lift / 10), lift };
  if (lift < 0) return { polarity: 'negative', delta: -1, lift };
  return { polarity: 'flat', delta: 0, lift: 0 };
}

export async function applyReadoutToMemory(
  state: GrowthExperimentState,
  polarity: 'positive' | 'negative' | 'flat',
  delta: number
): Promise<GrowthParameterMemory> {
  const existing = await getParameterMemory(state.parameter_class);
  const now = new Date().toISOString();
  const next: GrowthParameterMemory = {
    parameter_class: state.parameter_class,
    weight: (existing?.weight ?? 0) + delta,
    wins: (existing?.wins ?? 0) + (polarity === 'positive' ? 1 : 0),
    losses: (existing?.losses ?? 0) + (polarity === 'negative' ? 1 : 0),
    flats: (existing?.flats ?? 0) + (polarity === 'flat' ? 1 : 0),
    last_polarity: polarity,
    suppressed_hypotheses: [...(existing?.suppressed_hypotheses ?? [])],
    updated_at: now,
  };
  if (polarity === 'negative' || state.hitl_status === 'REJECTED') {
    const hyp = normalizeHypothesis(state.hypothesis);
    if (!next.suppressed_hypotheses.includes(hyp)) {
      next.suppressed_hypotheses.push(hyp);
      // Cap list
      if (next.suppressed_hypotheses.length > 40) {
        next.suppressed_hypotheses = next.suppressed_hypotheses.slice(-40);
      }
    }
  }
  await memoryRef(state.parameter_class).set(
    { ...next, firestore_updated_at: Timestamp.now() },
    { merge: true }
  );
  return next;
}

export async function suppressHypothesis(
  parameterClass: string,
  hypothesis: string
): Promise<void> {
  const existing = await getParameterMemory(parameterClass);
  const now = new Date().toISOString();
  const suppressed = [...(existing?.suppressed_hypotheses ?? [])];
  const hyp = normalizeHypothesis(hypothesis);
  if (!suppressed.includes(hyp)) suppressed.push(hyp);
  await memoryRef(parameterClass).set(
    {
      parameter_class: parameterClass,
      weight: existing?.weight ?? 0,
      wins: existing?.wins ?? 0,
      losses: (existing?.losses ?? 0) + 1,
      flats: existing?.flats ?? 0,
      last_polarity: 'negative',
      suppressed_hypotheses: suppressed.slice(-40),
      updated_at: now,
      firestore_updated_at: Timestamp.now(),
    },
    { merge: true }
  );
}
