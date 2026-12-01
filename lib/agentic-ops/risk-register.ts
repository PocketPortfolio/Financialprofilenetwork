import { getFirestore, FieldValue } from 'firebase-admin/firestore';
import { initializeApp, getApps, cert } from 'firebase-admin/app';
import type { SecurityRemediationState } from './types';

export const SECURITY_RISK_REGISTER_COLLECTION = 'security_risk_register';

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

/**
 * Honour the risk register when HITL Approve ships.
 * CISO triaged · Agentic Ops gates green · CEO binary yes · merge/provenance recorded.
 */
export async function honourRiskRegisterOnPromote(opts: {
  state: SecurityRemediationState;
  mergeSha: string;
  mergeMode: string;
}): Promise<void> {
  const { state, mergeSha, mergeMode } = opts;
  await getDb()
    .collection(SECURITY_RISK_REGISTER_COLLECTION)
    .doc(state.incident_id)
    .set(
      {
        incident_id: state.incident_id,
        source_event: state.source_event,
        severity: state.severity,
        package: state.package || null,
        advisory_url: state.advisory_url || null,
        runtime_reachability: state.runtime_reachability,
        ciso_triage_verdict: state.ciso_triage_verdict,
        disposition: 'ACCEPTED_AND_SHIPPED',
        hitl: {
          status: 'APPROVED',
          jti_consumed: true,
          channel: 'signed_web_post',
          inbox: process.env.CISO_HITL_EMAIL || 'ai@pocketportfolio.app',
        },
        agentic_ops_gates: {
          ci: state.ci_gates,
          business: state.business_ops_gates,
          diff_scope_valid: state.diff_scope_valid,
        },
        provenance: {
          patch_branch: state.patch_branch,
          patch_commit_sha: state.patch_commit_sha,
          merge_sha: mergeSha,
          merge_mode: mergeMode,
          preview_url: state.ci_gates.preview_url,
          rollback_sha: state.patch_commit_sha,
        },
        trace_id: state.trace_id,
        promoted_at: FieldValue.serverTimestamp(),
        updated_at: FieldValue.serverTimestamp(),
      },
      { merge: true }
    );
}

export async function honourRiskRegisterOnHold(opts: {
  state: SecurityRemediationState;
  reason: string;
}): Promise<void> {
  await getDb()
    .collection(SECURITY_RISK_REGISTER_COLLECTION)
    .doc(opts.state.incident_id)
    .set(
      {
        incident_id: opts.state.incident_id,
        severity: opts.state.severity,
        package: opts.state.package || null,
        disposition: 'HELD',
        hold_reason: opts.reason,
        hitl: { status: opts.state.hitl_status },
        trace_id: opts.state.trace_id,
        updated_at: FieldValue.serverTimestamp(),
      },
      { merge: true }
    );
}
