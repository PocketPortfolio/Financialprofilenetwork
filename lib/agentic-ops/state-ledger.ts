import { getFirestore, FieldValue, Timestamp } from 'firebase-admin/firestore';
import { initializeApp, getApps, cert } from 'firebase-admin/app';
import {
  SECURITY_DELIVERY_COLLECTION,
  SECURITY_REMEDIATION_COLLECTION,
  SECURITY_TRACE_COLLECTION,
  type PipelineStage,
  type SecurityRemediationState,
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

function incidentRef(incidentId: string) {
  return getDb().collection(SECURITY_REMEDIATION_COLLECTION).doc(incidentId);
}

export async function getIncident(incidentId: string): Promise<SecurityRemediationState | null> {
  const snap = await incidentRef(incidentId).get();
  if (!snap.exists) return null;
  return snap.data() as SecurityRemediationState;
}

/**
 * Idempotent ingest: if X-GitHub-Delivery already seen, return existing incident.
 * Otherwise create/merge INGESTED state under incident_id.
 */
export async function ingestIncidentIdempotent(opts: {
  deliveryId: string | null;
  state: SecurityRemediationState;
}): Promise<{ state: SecurityRemediationState; duplicate: boolean }> {
  const db = getDb();

  if (opts.deliveryId) {
    const deliveryRef = db.collection(SECURITY_DELIVERY_COLLECTION).doc(opts.deliveryId);
    const existingDelivery = await deliveryRef.get();
    if (existingDelivery.exists) {
      const linked = String(existingDelivery.data()?.incident_id ?? '');
      const prior = linked ? await getIncident(linked) : null;
      if (prior) return { state: prior, duplicate: true };
    }
  }

  const ref = incidentRef(opts.state.incident_id);
  const result = await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (snap.exists) {
      const prior = snap.data() as SecurityRemediationState;
      // Do not rewind stages on duplicate incident_id
      if (opts.deliveryId) {
        tx.set(
          db.collection(SECURITY_DELIVERY_COLLECTION).doc(opts.deliveryId),
          { incident_id: prior.incident_id, at: FieldValue.serverTimestamp() },
          { merge: true }
        );
      }
      return { state: prior, duplicate: true };
    }
    tx.set(ref, opts.state);
    if (opts.deliveryId) {
      tx.set(db.collection(SECURITY_DELIVERY_COLLECTION).doc(opts.deliveryId), {
        incident_id: opts.state.incident_id,
        at: FieldValue.serverTimestamp(),
      });
    }
    tx.set(db.collection(SECURITY_TRACE_COLLECTION).doc(opts.state.trace_id), {
      incident_id: opts.state.incident_id,
      events: [{ stage: 'INGESTED', at: new Date().toISOString() }],
      created_at: FieldValue.serverTimestamp(),
    });
    return { state: opts.state, duplicate: false };
  });

  return result;
}

export async function transitionStage(
  incidentId: string,
  fromStages: PipelineStage[],
  patch: Partial<SecurityRemediationState> & { stage: PipelineStage }
): Promise<SecurityRemediationState | null> {
  const db = getDb();
  const ref = incidentRef(incidentId);

  return db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) return null;
    const current = snap.data() as SecurityRemediationState;
    if (!fromStages.includes(current.stage)) {
      return current; // idempotent no-op if already past
    }
    const next: SecurityRemediationState = {
      ...current,
      ...patch,
      updated_at: new Date().toISOString(),
    };
    tx.set(ref, next);
    const traceRef = db.collection(SECURITY_TRACE_COLLECTION).doc(current.trace_id);
    tx.set(
      traceRef,
      {
        events: FieldValue.arrayUnion({
          stage: patch.stage,
          at: new Date().toISOString(),
        }),
        updated_at: FieldValue.serverTimestamp(),
      },
      { merge: true }
    );
    return next;
  });
}

/** Consume HITL jti exactly once under transactional lock. */
export async function consumeHitlJti(
  incidentId: string,
  jti: string,
  decision: 'APPROVED' | 'REJECTED'
): Promise<{ ok: true; state: SecurityRemediationState } | { ok: false; error: string }> {
  const db = getDb();
  const ref = incidentRef(incidentId);

  return db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) return { ok: false as const, error: 'incident_not_found' };
    const current = snap.data() as SecurityRemediationState;
    if (current.stage !== 'HITL_AWAITING') {
      return { ok: false as const, error: `invalid_stage:${current.stage}` };
    }
    if (current.hitl_jti !== jti) {
      return { ok: false as const, error: 'jti_mismatch' };
    }
    if (current.hitl_jti_consumed) {
      return { ok: false as const, error: 'jti_already_consumed' };
    }
    // APPROVED keeps stage HITL_AWAITING until promote.ts confirms SHA + merge.
    // REJECTED moves to HELD immediately.
    const next: SecurityRemediationState = {
      ...current,
      hitl_jti_consumed: true,
      hitl_status: decision,
      stage: decision === 'APPROVED' ? 'HITL_AWAITING' : 'HELD',
      updated_at: new Date().toISOString(),
      error: decision === 'REJECTED' ? 'ceo_hitl_reject' : current.error,
    };
    tx.set(ref, next);
    return { ok: true as const, state: next };
  });
}

export async function listDigestQueued(
  limit = 50
): Promise<SecurityRemediationState[]> {
  const snap = await getDb()
    .collection(SECURITY_REMEDIATION_COLLECTION)
    .where('hitl_status', '==', 'DIGEST_QUEUED')
    .limit(limit)
    .get();
  return snap.docs.map((d) => d.data() as SecurityRemediationState);
}

export async function listIncidentsByStage(
  stage: PipelineStage,
  limit = 20
): Promise<SecurityRemediationState[]> {
  const snap = await getDb()
    .collection(SECURITY_REMEDIATION_COLLECTION)
    .where('stage', '==', stage)
    .limit(limit)
    .get();
  return snap.docs.map((d) => d.data() as SecurityRemediationState);
}

export async function getIncidentByPatchBranch(
  patchBranch: string
): Promise<SecurityRemediationState | null> {
  if (!patchBranch) return null;
  const snap = await getDb()
    .collection(SECURITY_REMEDIATION_COLLECTION)
    .where('patch_branch', '==', patchBranch)
    .limit(5)
    .get();
  const live = snap.docs
    .map((d) => d.data() as SecurityRemediationState)
    .filter((s) => s.source_event !== 'synthetic_dry_run');
  return live[0] ?? (snap.docs[0]?.data() as SecurityRemediationState | undefined) ?? null;
}

export async function appendTrace(
  traceId: string,
  event: Record<string, unknown>
): Promise<void> {
  // Firestore rejects `undefined` in arrayUnion payloads
  const cleaned: Record<string, unknown> = { at: new Date().toISOString() };
  for (const [k, v] of Object.entries(event)) {
    if (v !== undefined) cleaned[k] = v;
  }
  await getDb()
    .collection(SECURITY_TRACE_COLLECTION)
    .doc(traceId)
    .set(
      {
        events: FieldValue.arrayUnion(cleaned),
        updated_at: Timestamp.now(),
      },
      { merge: true }
    );
}
