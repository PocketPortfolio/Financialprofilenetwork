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

/**
 * Eng patch must never run npm inside the GitHub webhook path on Vercel.
 * Cron sets AGENTIC_OPS_FORCE_INLINE_PATCH=1; local/operator may set ALLOW_SERVERLESS_NPM.
 */
export function shouldDeferEngPatchToCron(env: NodeJS.ProcessEnv = process.env): boolean {
  return (
    env.VERCEL === '1' &&
    env.AGENTIC_OPS_ALLOW_SERVERLESS_NPM !== '1' &&
    env.AGENTIC_OPS_FORCE_INLINE_PATCH !== '1'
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
  let next = await transitionStage(incidentId, ['INGESTED'], {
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
    // Patch loop: commit real lockfile bump; NEVER stamp tech gates PASS here.
    // HARD RULE: never run npm Eng patch inside the GitHub webhook request path on Vercel.
    // Serverless $HOME is unwritable; floods caused 500s and silent ENG_PATCH stalls.
    // Cron (/api/cron/agentic-ops-backup-poll) owns Eng patch + pre-prod evidence.
    const deferPatch = shouldDeferEngPatchToCron();

    await appendTrace(next.trace_id, {
      event: deferPatch ? 'eng_patch_deferred_to_cron' : 'eng_patch_requested',
      branch: next.patch_branch,
      attempts: next.patch_attempts,
    });

    if (deferPatch) {
      next =
        (await transitionStage(next.incident_id, ['ENG_PATCH'], {
          stage: 'ENG_PATCH',
          error: 'awaiting_cron_eng_patch',
        })) ?? next;
      return next;
    }

    const { maybeOpenSecurityBranch, ensureSecurityPullRequest } = await import(
      './github-api'
    );
    const patch = await maybeOpenSecurityBranch(next);
    if (patch.commitSha) {
      next =
        (await transitionStage(next.incident_id, ['ENG_PATCH'], {
          stage: 'ENG_PATCH',
          patch_commit_sha: patch.commitSha,
          patch_attempts: (next.patch_attempts || 0) + 1,
          error: null,
          ci_gates: {
            ...next.ci_gates,
            unit_and_importer_tests: 'PENDING',
            security_scan: 'PENDING',
            gate_evidence: null,
          },
        })) ?? next;

      await ensureSecurityPullRequest(next);
      next = (await advanceEngPatchWithPreprodEvidence(next)) ?? next;
    } else if (!patch.ok) {
      next =
        (await transitionStage(next.incident_id, ['ENG_PATCH'], {
          stage: 'ENG_PATCH',
          patch_attempts: (next.patch_attempts || 0) + 1,
          error: `eng_patch:${patch.detail}`,
        })) ?? next;
    }
  }

  return next;
}

/**
 * Collect real pre-prod evidence for an ENG_PATCH incident:
 * Vercel Preview READY and/or verify:security-gate against the patch SHA.
 * Does not page HITL on synthetic stamps.
 */
export async function advanceEngPatchWithPreprodEvidence(
  state: SecurityRemediationState
): Promise<SecurityRemediationState | null> {
  if (state.stage !== 'ENG_PATCH' || !state.patch_branch || !state.patch_commit_sha) {
    return state;
  }

  const {
    ensureSecurityPullRequest,
    getBranchChangedPaths,
    getGithubRepoConfig,
  } = await import('./github-api');
  const { pollVercelPreviewForBranch, requestVercelPreviewDeployment } = await import(
    './vercel-preview'
  );
  const { runVerifySecurityGateAtSha } = await import('./preprod-gates');

  await ensureSecurityPullRequest(state);

  let preview = await pollVercelPreviewForBranch({
    branch: state.patch_branch,
    sha: state.patch_commit_sha,
  });

  if (preview.status === 'NOT_FOUND' || preview.status === 'NO_TOKEN') {
    const requested = await requestVercelPreviewDeployment({
      branch: state.patch_branch,
      sha: state.patch_commit_sha,
    });
    await appendTrace(state.trace_id, {
      event: 'preview_request',
      detail: requested.detail,
      deploymentId: requested.deploymentId,
    });
    if (requested.status === 'BUILDING' || requested.status === 'QUEUED') {
      preview = requested;
    } else if (requested.status !== 'NO_TOKEN') {
      preview = requested;
    }
  }

  if (preview.status === 'READY' && preview.deploymentId && preview.url) {
    const changedPaths = await getBranchChangedPaths(state.patch_branch);
    return onPreviewDeploymentStatus({
      branch: state.patch_branch,
      sha: state.patch_commit_sha,
      deploymentId: preview.deploymentId,
      url: preview.url,
      state: 'success',
      changedPaths: changedPaths.length
        ? changedPaths
        : ['package.json', 'package-lock.json'],
      evidence: 'vercel_preview',
    });
  }

  if (preview.status === 'ERROR') {
    const attempts = (state.patch_attempts || 0) + 1;
    await appendTrace(state.trace_id, {
      event: 'preview_failed',
      detail: preview.detail,
      attempts,
    });
    // API create misconfig / transient 4xx — keep ENG_PATCH so next cron / deployment_status can wake.
    // Do not FAILED on create_deployment_400 (invalid target) or similar client errors.
    const soft =
      /create_deployment_4\d\d|bad_request|vercel_token_missing|no_deployment_for_branch/i.test(
        preview.detail
      );
    if (!soft && attempts >= 2) {
      return transitionStage(state.incident_id, ['ENG_PATCH'], {
        stage: 'FAILED',
        patch_attempts: attempts,
        error: `preview_failed:${preview.detail}`,
        ci_gates: {
          ...state.ci_gates,
          unit_and_importer_tests: 'FAIL',
          security_scan: 'FAIL',
          preview_url: preview.url || null,
          preview_deployment_id: preview.deploymentId || null,
          gate_evidence: null,
        },
      });
    }
    return transitionStage(state.incident_id, ['ENG_PATCH'], {
      stage: 'ENG_PATCH',
      patch_attempts: attempts,
      error: soft
        ? `preview_wait_git:${preview.detail.slice(0, 120)}`
        : `preview_building_or_failed:${preview.detail}`,
    });
  }

  // Fallback: run verify:security-gate against the patch SHA (cron / long workers).
  // Skip on short webhook invocations unless explicitly enabled.
  const inlineGate =
    process.env.AGENTIC_OPS_INLINE_GATE === '1' ||
    process.env.AGENTIC_OPS_INLINE_GATE === 'true' ||
    !process.env.VERCEL;

  if (inlineGate) {
    const cfg = getGithubRepoConfig();
    if (cfg) {
      await appendTrace(state.trace_id, { event: 'security_gate_started', sha: state.patch_commit_sha });
      const gate = await runVerifySecurityGateAtSha({
        owner: cfg.owner,
        repo: cfg.repo,
        token: cfg.token,
        sha: state.patch_commit_sha,
        timeoutMs: 240_000,
      });
      await appendTrace(state.trace_id, {
        event: gate.ok ? 'security_gate_pass' : 'security_gate_fail',
        detail: gate.detail,
      });
      if (gate.ok) {
        const changedPaths = await getBranchChangedPaths(state.patch_branch);
        return onPreviewDeploymentStatus({
          branch: state.patch_branch,
          sha: state.patch_commit_sha,
          deploymentId: `gate-${state.patch_commit_sha.slice(0, 12)}`,
          url: `${appOrigin()}/api/health`,
          state: 'success',
          changedPaths: changedPaths.length
            ? changedPaths
            : ['package.json', 'package-lock.json'],
          evidence: 'verify_security_gate',
        });
      }
      return transitionStage(state.incident_id, ['ENG_PATCH'], {
        stage: 'ENG_PATCH',
        error: `security_gate:${gate.detail}`,
        ci_gates: {
          ...state.ci_gates,
          unit_and_importer_tests: 'FAIL',
          security_scan: 'FAIL',
          gate_evidence: null,
        },
      });
    }
  }

  await appendTrace(state.trace_id, {
    event: 'preprod_waiting_evidence',
    preview_status: preview.status,
    detail: preview.detail,
  });
  return transitionStage(state.incident_id, ['ENG_PATCH'], {
    stage: 'ENG_PATCH',
    error: `awaiting_preprod_evidence:${preview.status}`,
    ci_gates: {
      ...state.ci_gates,
      preview_url: preview.url || state.ci_gates.preview_url,
      preview_deployment_id: preview.deploymentId || state.ci_gates.preview_deployment_id,
      unit_and_importer_tests: 'PENDING',
      security_scan: 'PENDING',
      gate_evidence: null,
    },
  });
}

/** Called when Vercel Preview for sec/* reports success/failure (or trusted gate evidence). */
export async function onPreviewDeploymentStatus(input: {
  branch: string;
  sha: string;
  deploymentId: string;
  url: string;
  state: 'success' | 'error' | 'failure';
  changedPaths?: string[];
  /** Required for success path — synthetic eng-commit stamps are rejected. */
  evidence?: 'vercel_preview' | 'verify_security_gate' | 'dry_run';
}): Promise<SecurityRemediationState | null> {
  const branch = input.branch.replace(/^refs\/heads\//, '');
  if (!branch.startsWith('sec/')) return null;

  // Success without explicit evidence is forbidden (closes stamp-PASS gap).
  if (input.state === 'success' && !input.evidence) {
    return null;
  }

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

  const evidence = input.evidence || (input.deploymentId.startsWith('dry-preview-') ? 'dry_run' : null);
  if (!evidence) {
    await appendTrace(incident.trace_id, {
      event: 'preview_success_rejected_no_evidence',
      deploymentId: input.deploymentId,
    });
    return incident;
  }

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
      gate_evidence: evidence,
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
        gate_evidence: evidence,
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

  // Non-P0: refuse HITL email until tech + business pre-prod gates are green
  if (!p0 && !opts?.force) {
    const { assertPreprodReadyToPageHitl } = await import('./preprod-gates');
    const ready = assertPreprodReadyToPageHitl(state);
    if (!ready.ok) {
      await appendTrace(state.trace_id, {
        event: 'hitl_blocked_preprod_gates',
        detail: ready.detail,
      });
      return state;
    }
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
  const notifiedAt = new Date().toISOString();
  const awaiting = await transitionStage(
    state.incident_id,
    ['OPS_PREPROD', 'P0_CONTAINMENT', 'HITL_AWAITING'],
    {
      stage: 'HITL_AWAITING',
      hitl_status: 'AWAITING_ABBA_DECISION',
      hitl_jti: tokens.jti,
      hitl_jti_consumed: false,
      hitl_token_exp: tokens.exp,
      hitl_last_notified_at: notifiedAt,
      hitl_remind_count: 0,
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
    hitl_token_exp: tokens.exp,
    ...(send.id ? { email_id: send.id } : {}),
    ...(send.to ? { email_to: send.to } : {}),
    ...(send.from ? { email_from: send.from } : {}),
    ...(send.error ? { email_error: send.error } : { email_ok: true }),
  });

  return awaiting;
}
