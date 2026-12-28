import { getFirestore, FieldValue, Timestamp } from 'firebase-admin/firestore';
import { initializeApp, getApps, cert } from 'firebase-admin/app';
import {
  GROWTH_EXPERIMENTS_COLLECTION,
  GROWTH_TRACE_COLLECTION,
  type GrowthExperimentState,
  type GrowthStage,
  type GrowthStepGate,
  type GrowthStepGates,
} from './types';
import { countGrowthApprovalsToday, findGrowthConflict } from './reservation';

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

function expRef(experimentId: string) {
  return getDb().collection(GROWTH_EXPERIMENTS_COLLECTION).doc(experimentId);
}

export async function getGrowthByBranch(
  branch: string
): Promise<GrowthExperimentState | null> {
  if (!branch) return null;
  const snap = await getDb()
    .collection(GROWTH_EXPERIMENTS_COLLECTION)
    .where('branch', '==', branch)
    .limit(5)
    .get();
  const live = snap.docs
    .map((d) => d.data() as GrowthExperimentState)
    .filter((s) => s.source !== 'synthetic_dry_run');
  return live[0] ?? (snap.docs[0]?.data() as GrowthExperimentState | undefined) ?? null;
}

export async function getGrowthExperiment(
  experimentId: string
): Promise<GrowthExperimentState | null> {
  const snap = await expRef(experimentId).get();
  if (!snap.exists) return null;
  return snap.data() as GrowthExperimentState;
}

export async function createGrowthExperiment(
  state: GrowthExperimentState
): Promise<{ state: GrowthExperimentState; created: boolean }> {
  const db = getDb();
  const ref = expRef(state.experiment_id);
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (snap.exists) {
      return { state: snap.data() as GrowthExperimentState, created: false };
    }
    tx.set(ref, state);
    tx.set(db.collection(GROWTH_TRACE_COLLECTION).doc(state.trace_id), {
      experiment_id: state.experiment_id,
      events: [{ event: 'created', stage: state.stage, at: new Date().toISOString() }],
      created_at: FieldValue.serverTimestamp(),
    });
    return { state, created: true };
  });
}

export async function listAllGrowthExperiments(): Promise<GrowthExperimentState[]> {
  const snap = await getDb().collection(GROWTH_EXPERIMENTS_COLLECTION).get();
  return snap.docs.map((d) => d.data() as GrowthExperimentState);
}

/** Atomically reserve the target page, shared files, and daily approval capacity. */
export async function reserveGrowthExperiment(
  state: GrowthExperimentState,
): Promise<{ ok: boolean; detail: string; state?: GrowthExperimentState }> {
  const db = getDb();
  const ref = expRef(state.experiment_id);
  const lock = db.collection('growth_harness_meta').doc('reservation');
  return db.runTransaction(async (tx) => {
    const existing = await tx.get(ref);
    await tx.get(lock);
    const all = await tx.get(db.collection(GROWTH_EXPERIMENTS_COLLECTION));
    if (existing.exists) return { ok: false, detail: 'experiment_already_exists' };
    const experiments = all.docs.map((d) => d.data() as GrowthExperimentState);

    if (state.source !== 'synthetic_dry_run') {
      const conflict = findGrowthConflict(state, experiments);
      if (conflict) {
        return {
          ok: false,
          detail: `target_reserved:${conflict.experiment_id}:${conflict.stage}`,
        };
      }
      if (countGrowthApprovalsToday(experiments) >= 2) {
        return { ok: false, detail: 'daily_hitl_cap_reached' };
      }
    }

    tx.set(ref, state);
    tx.set(lock, { updated_at: new Date().toISOString(), experiment_id: state.experiment_id });
    tx.set(db.collection(GROWTH_TRACE_COLLECTION).doc(state.trace_id), {
      experiment_id: state.experiment_id,
      events: [{ event: 'created', stage: state.stage, at: new Date().toISOString() }],
      created_at: FieldValue.serverTimestamp(),
    });
    return { ok: true, detail: 'reserved', state };
  });
}

export async function saveGrowthStepGates(
  experimentId: string,
  gates: GrowthStepGates,
  gate: GrowthStepGate,
): Promise<void> {
  const db = getDb();
  await db.runTransaction(async (tx) => {
    const ref = expRef(experimentId);
    const snap = await tx.get(ref);
    if (!snap.exists) throw new Error(`experiment_missing:${experimentId}`);
    const current = snap.data() as GrowthExperimentState;
    tx.update(ref, {
      [`step_gates.${gate.step}`]: gate,
      updated_at: new Date().toISOString(),
    });
    if (current.trace_id) {
      tx.set(
        db.collection(GROWTH_TRACE_COLLECTION).doc(current.trace_id),
        {
          events: FieldValue.arrayUnion({
            event: 'growth_step_gate',
            step: gate.step,
            status: gate.status,
            detail: gate.detail,
            at: gate.at || new Date().toISOString(),
          }),
          updated_at: Timestamp.now(),
        },
        { merge: true },
      );
    }
  });
}

export async function requireGrowthTransition(
  experimentId: string,
  fromStages: GrowthStage[],
  patch: Partial<GrowthExperimentState> & { stage: GrowthStage },
): Promise<GrowthExperimentState> {
  const next = await transitionGrowthStage(experimentId, fromStages, {
    ...patch,
  }, true);
  if (!next) {
    throw new Error(`transition_failed:${experimentId}:${fromStages.join(',')}->${patch.stage}`);
  }
  return next;
}

export async function transitionGrowthStage(
  experimentId: string,
  fromStages: GrowthStage[],
  patch: Partial<GrowthExperimentState> & { stage: GrowthStage },
  strict = false,
): Promise<GrowthExperimentState | null> {
  const db = getDb();
  const ref = expRef(experimentId);
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) return null;
    const current = snap.data() as GrowthExperimentState;
    if (!fromStages.includes(current.stage)) {
      return strict ? null : current;
    }
    const next: GrowthExperimentState = {
      ...current,
      ...patch,
      updated_at: new Date().toISOString(),
    };
    tx.set(ref, next);
    if (current.trace_id) {
      tx.set(
        db.collection(GROWTH_TRACE_COLLECTION).doc(current.trace_id),
        {
          events: FieldValue.arrayUnion({
            event: 'stage_transition',
            from: current.stage,
            to: patch.stage,
            at: new Date().toISOString(),
          }),
          updated_at: Timestamp.now(),
        },
        { merge: true }
      );
    }
    return next;
  });
}

export async function appendGrowthTrace(
  traceId: string,
  event: Record<string, unknown>
): Promise<void> {
  const cleaned: Record<string, unknown> = { at: new Date().toISOString() };
  for (const [k, v] of Object.entries(event)) {
    if (v !== undefined) cleaned[k] = v;
  }
  await getDb()
    .collection(GROWTH_TRACE_COLLECTION)
    .doc(traceId)
    .set(
      {
        events: FieldValue.arrayUnion(cleaned),
        updated_at: Timestamp.now(),
      },
      { merge: true }
    );
}

export async function listGrowthByStage(
  stage: GrowthStage,
  limit = 40
): Promise<GrowthExperimentState[]> {
  const snap = await getDb()
    .collection(GROWTH_EXPERIMENTS_COLLECTION)
    .where('stage', '==', stage)
    .limit(limit)
    .get();
  return snap.docs.map((d) => d.data() as GrowthExperimentState);
}

export async function countHitlDispatchedToday(): Promise<number> {
  return countGrowthApprovalsToday(await listAllGrowthExperiments());
}

export function isRealPromotedShip(state: GrowthExperimentState): boolean {
  const sha = String(state.patch_commit_sha || '');
  if (!sha || sha.startsWith('dry')) return false;
  if (state.source === 'synthetic_dry_run') return false;
  return Boolean(state.deploy_sha || sha);
}

export async function listActiveObservationLocks(): Promise<GrowthExperimentState[]> {
  const snap = await getDb()
    .collection(GROWTH_EXPERIMENTS_COLLECTION)
    .where('stage', '==', 'PROMOTED')
    .limit(80)
    .get();
  const now = Date.now();
  return snap.docs
    .map((d) => d.data() as GrowthExperimentState)
    .filter(
      (s) =>
        isRealPromotedShip(s) &&
        Boolean(s.cooldown_until && Date.parse(s.cooldown_until) > now)
    );
}

export async function listGrowthExperiments(limit = 120): Promise<GrowthExperimentState[]> {
  const snap = await getDb()
    .collection(GROWTH_EXPERIMENTS_COLLECTION)
    .limit(limit)
    .get();
  return snap.docs.map((d) => d.data() as GrowthExperimentState);
}

export async function consumeGrowthHitlJti(
  experimentId: string,
  jti: string,
  decision: 'APPROVED' | 'REJECTED'
): Promise<{ ok: boolean; error?: string; state?: GrowthExperimentState }> {
  const db = getDb();
  const ref = expRef(experimentId);
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) return { ok: false, error: 'not_found' };
    const current = snap.data() as GrowthExperimentState;
    if (current.stage !== 'HITL_AWAITING') {
      return { ok: false, error: `wrong_stage:${current.stage}` };
    }
    if (current.hitl_jti_consumed) {
      return { ok: false, error: 'jti_already_consumed' };
    }
    if (!current.hitl_jti || current.hitl_jti !== jti) {
      return { ok: false, error: 'jti_mismatch' };
    }
    const next: GrowthExperimentState = {
      ...current,
      hitl_jti_consumed: true,
      hitl_status: decision,
      stage: decision === 'APPROVED' ? 'APPROVED' : 'REJECTED',
      updated_at: new Date().toISOString(),
    };
    tx.set(ref, next);
    return { ok: true, state: next };
  });
}

export async function acquireGrowthTickLease(owner: string): Promise<boolean> {
  const db = getDb();
  const ref = db.collection('growth_harness_meta').doc('tick_lease');
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const data = snap.exists ? snap.data() : null;
    if (data && typeof data.expires_at === 'number' && data.expires_at > Date.now()) {
      return false;
    }
    tx.set(ref, { owner, expires_at: Date.now() + 10 * 60 * 1000 });
    return true;
  });
}

export async function releaseGrowthTickLease(owner: string): Promise<void> {
  const db = getDb();
  const ref = db.collection('growth_harness_meta').doc('tick_lease');
  await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (snap.exists && snap.data()?.owner === owner) {
      tx.set(ref, { owner, expires_at: 0 });
    }
  });
}

export function isUrlUnderObservation(
  targetUrl: string,
  locks: GrowthExperimentState[]
): boolean {
  const now = Date.now();
  return locks.some(
    (l) =>
      l.target_url === targetUrl &&
      l.cooldown_until &&
      Date.parse(l.cooldown_until) > now
  );
}
