import { sendHitlEmail } from './email-hitl';
import { findOpenSecurityPr } from './github-api';
import { createHitlTokenPairForJti, createHitlTokenPair } from './hitl-token';
import { appendTrace, listIncidentsByStage, transitionStage } from './state-ledger';
import type { SecurityRemediationState } from './types';

/** Default HITL token TTL (matches hitl-token.ts). */
export const HITL_TOKEN_TTL_SEC = 60 * 60 * 12;

/** Min gap between reminder emails while PR stays open (override via env). */
export function hitlRemindIntervalSec(): number {
  const raw = Number(process.env.CISO_HITL_REMIND_INTERVAL_SEC || '');
  if (Number.isFinite(raw) && raw >= 3600) return Math.floor(raw);
  return 60 * 60 * 6; // 6h — well inside 12h token life so human gets a live link
}

function appOrigin(): string {
  return (
    process.env.NEXT_PUBLIC_APP_URL?.replace(/\/$/, '') ||
    process.env.EMAIL_ASSET_ORIGIN?.replace(/\/$/, '') ||
    'https://www.pocketportfolio.app'
  );
}

/**
 * Pure eligibility: token dead (or never stamped) + enough time since last mail.
 * PR-open is checked by the caller (I/O).
 */
export function shouldRemindHitl(
  state: Pick<
    SecurityRemediationState,
    | 'stage'
    | 'hitl_status'
    | 'hitl_jti_consumed'
    | 'hitl_token_exp'
    | 'hitl_last_notified_at'
    | 'source_event'
    | 'patch_commit_sha'
  >,
  nowSec = Math.floor(Date.now() / 1000),
  minIntervalSec = hitlRemindIntervalSec()
): { remind: boolean; reason: string } {
  if (state.source_event === 'synthetic_dry_run') {
    return { remind: false, reason: 'synthetic_dry_run' };
  }
  if (state.stage !== 'HITL_AWAITING') {
    return { remind: false, reason: `stage:${state.stage}` };
  }
  if (state.hitl_status !== 'AWAITING_ABBA_DECISION') {
    return { remind: false, reason: `hitl_status:${state.hitl_status}` };
  }
  if (state.hitl_jti_consumed) {
    return { remind: false, reason: 'jti_consumed' };
  }
  if (!state.patch_commit_sha) {
    return { remind: false, reason: 'missing_patch_sha' };
  }

  const exp = state.hitl_token_exp;
  const tokenDead = exp == null || !Number.isFinite(exp) || exp < nowSec;
  if (!tokenDead) {
    return { remind: false, reason: 'token_still_valid' };
  }

  const last = state.hitl_last_notified_at
    ? Math.floor(new Date(state.hitl_last_notified_at).getTime() / 1000)
    : 0;
  if (last > 0 && nowSec - last < minIntervalSec) {
    return { remind: false, reason: 'remind_interval' };
  }

  return { remind: true, reason: exp == null ? 'missing_token_exp' : 'token_expired' };
}

export async function reissueHitlAndNotify(
  state: SecurityRemediationState,
  opts?: { reminder?: boolean; force?: boolean }
): Promise<{ ok: boolean; detail: string; incident_id: string }> {
  if (!state.patch_commit_sha && !opts?.force) {
    return { ok: false, detail: 'missing_patch_sha', incident_id: state.incident_id };
  }

  const tokens = state.hitl_jti
    ? createHitlTokenPairForJti({
        incident_id: state.incident_id,
        patch_commit_sha: state.patch_commit_sha || 'p0-no-patch',
        preview_deployment_id: state.ci_gates.preview_deployment_id || 'none',
        jti: state.hitl_jti,
        ttlSec: HITL_TOKEN_TTL_SEC,
      })
    : createHitlTokenPair({
        incident_id: state.incident_id,
        patch_commit_sha: state.patch_commit_sha || 'p0-no-patch',
        preview_deployment_id: state.ci_gates.preview_deployment_id || 'none',
        ttlSec: HITL_TOKEN_TTL_SEC,
      });

  const origin = appOrigin();
  const approveUrl = `${origin}/api/agentic-ops/hitl?token=${encodeURIComponent(tokens.approveToken)}`;
  const rejectUrl = `${origin}/api/agentic-ops/hitl?token=${encodeURIComponent(tokens.rejectToken)}`;
  const notifiedAt = new Date().toISOString();
  const remindCount = (state.hitl_remind_count || 0) + (opts?.reminder ? 1 : 0);

  const next = await transitionStage(state.incident_id, ['HITL_AWAITING'], {
    stage: 'HITL_AWAITING',
    hitl_status: 'AWAITING_ABBA_DECISION',
    hitl_jti: tokens.jti,
    hitl_jti_consumed: false,
    hitl_token_exp: tokens.exp,
    hitl_last_notified_at: notifiedAt,
    hitl_remind_count: remindCount,
  });

  if (!next) {
    return { ok: false, detail: 'transition_failed', incident_id: state.incident_id };
  }

  const send = await sendHitlEmail({
    state: next,
    approveUrl,
    rejectUrl,
    reminder: Boolean(opts?.reminder),
  });

  await appendTrace(next.trace_id, {
    event: opts?.reminder ? 'hitl_reminder_dispatched' : 'hitl_reissued',
    hitl_token_exp: tokens.exp,
    hitl_remind_count: remindCount,
    ...(send.id ? { email_id: send.id } : {}),
    ...(send.to ? { email_to: send.to } : {}),
    ...(send.error ? { email_error: send.error } : { email_ok: true }),
  });

  if (send.error) {
    return { ok: false, detail: `email:${send.error}`, incident_id: state.incident_id };
  }
  return { ok: true, detail: opts?.reminder ? 'reminder_sent' : 'reissued', incident_id: state.incident_id };
}

/**
 * While HITL_AWAITING + PR open + token expired → re-issue links and email again.
 * Stops when PR closes, decision consumed, or stage leaves HITL_AWAITING.
 */
export async function remindStaleHitlIncidents(opts?: {
  forceIncidentId?: string;
  limit?: number;
}): Promise<{
  checked: number;
  reminded: Array<{ incident_id: string; detail: string; pr?: string }>;
  skipped: Array<{ incident_id: string; reason: string }>;
}> {
  const awaiting = await listIncidentsByStage('HITL_AWAITING', opts?.limit ?? 40);
  const reminded: Array<{ incident_id: string; detail: string; pr?: string }> = [];
  const skipped: Array<{ incident_id: string; reason: string }> = [];

  for (const state of awaiting) {
    if (opts?.forceIncidentId && state.incident_id !== opts.forceIncidentId) {
      skipped.push({ incident_id: state.incident_id, reason: 'not_forced_target' });
      continue;
    }

    const eligibility = shouldRemindHitl(state);
    if (!eligibility.remind && !opts?.forceIncidentId) {
      skipped.push({ incident_id: state.incident_id, reason: eligibility.reason });
      continue;
    }
    if (!eligibility.remind && opts?.forceIncidentId) {
      // force path still requires awaiting decision + unconsumed
      if (
        state.hitl_status !== 'AWAITING_ABBA_DECISION' ||
        state.hitl_jti_consumed ||
        state.source_event === 'synthetic_dry_run'
      ) {
        skipped.push({ incident_id: state.incident_id, reason: eligibility.reason });
        continue;
      }
    }

    if (!state.patch_branch) {
      skipped.push({ incident_id: state.incident_id, reason: 'missing_branch' });
      continue;
    }

    const pr = await findOpenSecurityPr(state.patch_branch);
    if (!pr) {
      skipped.push({ incident_id: state.incident_id, reason: 'pr_not_open' });
      continue;
    }

    const result = await reissueHitlAndNotify(state, {
      reminder: true,
      force: Boolean(opts?.forceIncidentId),
    });
    if (result.ok) {
      reminded.push({
        incident_id: state.incident_id,
        detail: result.detail,
        pr: pr.prUrl,
      });
    } else {
      skipped.push({ incident_id: state.incident_id, reason: result.detail });
    }
  }

  return { checked: awaiting.length, reminded, skipped };
}
