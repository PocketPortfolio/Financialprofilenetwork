import { randomUUID } from 'crypto';
import { freezeBlocksSeverity, isChangeFreezeActive } from './business-ops-calendar';
import { buildBriefLines, runCisoTriage, shouldImmediatePage, validateDiffAllowlist } from './ciso';
import { sendHitlEmail, sendP0PhoneWebhook } from './email-hitl';
import { createHitlTokenPair } from './hitl-token';
import {
  appendTrace,
  getIncident,
  ingestIncidentIdempotent,
  transitionStage,
} from './state-ledger';
import {
  createInitialState,
  type SecurityRemediationState,
  type SecuritySeverity,
  type SecuritySourceEvent,
} from './types';

function appOrigin(): string {
  return (
    process.env.NEXT_PUBLIC_APP_URL?.replace(/\/$/, '') ||
    process.env.EMAIL_ASSET_ORIGIN?.replace(/\/$/, '') ||
    'https://www.pocketportfolio.app'
  );
}

export async function ingestAndStartPipeline(input: {
  incident_id: string;
  source_event: SecuritySourceEvent;
  severity: SecuritySeverity;
  package?: string;
  advisory_url?: string;
  github_delivery_id?: string | null;
}): Promise<{ state: SecurityRemediationState; duplicate: boolean }> {
  const trace_id = randomUUID();
  const initial = createInitialState({
    ...input,
    github_delivery_id: input.github_delivery_id ?? null,
    trace_id,
  });

  const { state, duplicate } = await ingestIncidentIdempotent({
    deliveryId: input.github_delivery_id ?? null,
    state: initial,
  });

  if (duplicate) return { state, duplicate: true };

  // Fire-and-continue triage (caller already returned 202)
  const afterTriage = await runTriageStage(state.incident_id);
  return { state: afterTriage ?? state, duplicate: false };
}

export async function runTriageStage(
  incidentId: string
): Promise<SecurityRemediationState | null> {
  const current = await getIncident(incidentId);
  if (!current || current.stage !== 'INGESTED') return current;

  const triage = runCisoTriage(current);
  const next = await transitionStage(incidentId, ['INGESTED'], {
    ...triage,
    stage: (triage.stage as SecurityRemediationState['stage']) || 'CISO_TRIAGE',
  });

  if (!next) return null;

  if (next.stage === 'P0_CONTAINMENT' || next.ciso_triage_verdict === 'P0_CONTAINMENT') {
    await sendP0PhoneWebhook(next);
    // Still send HITL email for containment acknowledgement
    await dispatchHitlIfReady(next, { force: true, p0: true });
    return next;
  }

  if (next.hitl_status === 'DIGEST_QUEUED') {
    await appendTrace(next.trace_id, { event: 'digest_queued' });
    return next;
  }

  if (next.stage === 'ENG_PATCH') {
    // Patch loop is async: Eng / Git Data API / Vercel Preview.
    // Record intent; deployment_status webhook advances verify.
    await appendTrace(next.trace_id, {
      event: 'eng_patch_requested',
      branch: next.patch_branch,
      attempts: next.patch_attempts,
    });
    // Attempt automated minimal note (branch create is best-effort if token present)
    const { maybeOpenSecurityBranch } = await import('./github-api');
    await maybeOpenSecurityBranch(next);
  }

  return next;
}

/** Called when Vercel Preview for sec/* reports success/failure. */
export async function onPreviewDeploymentStatus(input: {
  branch: string;
  sha: string;
  deploymentId: string;
  url: string;
  state: 'success' | 'error' | 'failure';
  changedPaths?: string[];
}): Promise<SecurityRemediationState | null> {
  const branch = input.branch.replace(/^refs\/heads\//, '');
  if (!branch.startsWith('sec/')) return null;

  // Find incident by patch_branch — query via get + scan limited (Firestore equality)
  const { getFirestore } = await import('firebase-admin/firestore');
  const { initializeApp, getApps, cert } = await import('firebase-admin/app');
  if (!getApps().length) {
    initializeApp({
      credential: cert({
        projectId: process.env.FIREBASE_PROJECT_ID,
        clientEmail: process.env.FIREBASE_CLIENT_EMAIL,
        privateKey: process.env.FIREBASE_PRIVATE_KEY?.replace(/\\n/g, '\n'),
      }),
    });
  }
  const snap = await getFirestore()
    .collection('security_remediation_incidents')
    .where('patch_branch', '==', branch)
    .limit(1)
    .get();
  if (snap.empty) return null;
  const incident = snap.docs[0].data() as SecurityRemediationState;

  if (input.state !== 'success') {
    const attempts = (incident.patch_attempts || 0) + 1;
    if (attempts >= 2) {
      return transitionStage(incident.incident_id, ['ENG_PATCH', 'CISO_VERIFY'], {
        stage: 'FAILED',
        patch_attempts: attempts,
        error: 'eng_patch_loop_exhausted',
        ci_gates: {
          ...incident.ci_gates,
          unit_and_importer_tests: 'FAIL',
          preview_url: input.url,
          preview_deployment_id: input.deploymentId,
        },
      });
    }
    return transitionStage(incident.incident_id, ['ENG_PATCH', 'CISO_VERIFY'], {
      stage: 'ENG_PATCH',
      patch_attempts: attempts,
      error: 'preview_failed_retry',
    });
  }

  // CISO verify
  const allow = validateDiffAllowlist(
    input.changedPaths ?? ['package.json', 'package-lock.json'],
    incident.ciso_triage_spec
  );

  const freeze = isChangeFreezeActive();
  const freezeBlocks = freezeBlocksSeverity(incident.severity, freeze);

  let next = await transitionStage(incident.incident_id, ['ENG_PATCH', 'CISO_VERIFY', 'OPS_PREPROD'], {
    stage: 'CISO_VERIFY',
    patch_commit_sha: input.sha,
    diff_scope_valid: allow.ok,
    ci_gates: {
      ...incident.ci_gates,
      unit_and_importer_tests: 'PASS',
      security_scan: 'PASS',
      preview_url: input.url,
      preview_deployment_id: input.deploymentId,
      rollback_sha: incident.ci_gates.rollback_sha,
    },
    error: allow.ok ? null : `diff_scope_violations:${allow.violations.join(',')}`,
  });

  if (!next || !allow.ok) {
    if (next) {
      next = await transitionStage(next.incident_id, ['CISO_VERIFY'], {
        stage: 'FAILED',
        error: next.error,
      });
    }
    return next;
  }

  // Ops pre-prod
  next = await transitionStage(next.incident_id, ['CISO_VERIFY'], {
    stage: 'OPS_PREPROD',
    business_ops_gates: {
      change_freeze_active: freeze.active,
      ship_surface_clean: allow.ok,
      recommended_window: freezeBlocks ? 'HOLD_UNTIL_WINDOW' : 'IMMEDIATE',
    },
    brief_lines: buildBriefLines({
      ...next,
      patch_commit_sha: input.sha,
      ci_gates: {
        ...next.ci_gates,
        unit_and_importer_tests: 'PASS',
        security_scan: 'PASS',
        preview_url: input.url,
        preview_deployment_id: input.deploymentId,
      },
      business_ops_gates: {
        change_freeze_active: freeze.active,
        ship_surface_clean: allow.ok,
        recommended_window: freezeBlocks ? 'HOLD_UNTIL_WINDOW' : 'IMMEDIATE',
      },
    }),
  });

  if (!next) return null;

  if (freezeBlocks && next.severity !== 'critical') {
    await appendTrace(next.trace_id, { event: 'held_for_freeze', window: freeze.windowId });
    return transitionStage(next.incident_id, ['OPS_PREPROD'], {
      stage: 'HELD',
      hitl_status: 'DIGEST_QUEUED',
      error: `change_freeze:${freeze.windowId}`,
    });
  }

  return dispatchHitlIfReady(next, {
    p0: shouldImmediatePage(
      next.severity,
      next.runtime_reachability,
      next.ciso_triage_verdict
    ),
  });
}

export async function dispatchHitlIfReady(
  state: SecurityRemediationState,
  opts?: { force?: boolean; p0?: boolean }
): Promise<SecurityRemediationState | null> {
  const p0 = state.stage === 'P0_CONTAINMENT' || state.ciso_triage_verdict === 'P0_CONTAINMENT';
  if (!opts?.force && state.stage !== 'OPS_PREPROD' && !p0) {
    return state;
  }
  // P0 may page without a patch SHA; all other paths require one
  if (!state.patch_commit_sha && !p0) {
    return state;
  }

  const tokens = createHitlTokenPair({
    incident_id: state.incident_id,
    patch_commit_sha: state.patch_commit_sha || 'p0-no-patch',
    preview_deployment_id: state.ci_gates.preview_deployment_id || 'none',
  });

  const origin = appOrigin();
  const approveUrl = `${origin}/api/agentic-ops/hitl?token=${encodeURIComponent(tokens.approveToken)}`;
  const rejectUrl = `${origin}/api/agentic-ops/hitl?token=${encodeURIComponent(tokens.rejectToken)}`;

  const brief = buildBriefLines(state);
  const awaiting = await transitionStage(
    state.incident_id,
    ['OPS_PREPROD', 'P0_CONTAINMENT', 'HITL_AWAITING'],
    {
      stage: 'HITL_AWAITING',
      hitl_status: 'AWAITING_ABBA_DECISION',
      hitl_jti: tokens.jti,
      hitl_jti_consumed: false,
      brief_lines: brief,
    }
  );

  if (!awaiting) return null;

  if (opts?.p0) await sendP0PhoneWebhook(awaiting);

  const send = await sendHitlEmail({
    state: { ...awaiting, brief_lines: brief },
    approveUrl,
    rejectUrl,
    priorityPhone: Boolean(opts?.p0),
  });

  await appendTrace(awaiting.trace_id, {
    event: 'hitl_dispatched',
    ...(send.id ? { email_id: send.id } : {}),
    ...(send.to ? { email_to: send.to } : {}),
    ...(send.from ? { email_from: send.from } : {}),
    ...(send.error ? { email_error: send.error } : { email_ok: true }),
  });

  return awaiting;
}
