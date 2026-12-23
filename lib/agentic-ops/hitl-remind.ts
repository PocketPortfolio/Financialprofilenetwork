import { freezeBlocksSeverity, isChangeFreezeActive } from './business-ops-calendar';
import { sendHitlEmail } from './email-hitl';
import { closeHarnessPr, findOpenSecurityPr, listOpenHarnessPrs } from './github-api';
import { createHitlTokenPairForJti, createHitlTokenPair } from './hitl-token';
import {
  appendTrace,
  getIncident,
  getIncidentByPatchBranch,
  listIncidentsByStage,
  transitionStage,
} from './state-ledger';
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

function lastNotifiedSec(state: Pick<SecurityRemediationState, 'hitl_last_notified_at'>): number {
  return state.hitl_last_notified_at
    ? Math.floor(new Date(state.hitl_last_notified_at).getTime() / 1000)
    : 0;
}

function failedShipNeedsRepage(
  state: Pick<SecurityRemediationState, 'stage' | 'hitl_status'>
): boolean {
  return state.stage === 'FAILED' && state.hitl_status === 'APPROVED';
}

/**
 * Pure eligibility: expired unused token, or Approve recorded but ship failed.
 * PR-open and freeze are checked by the caller (I/O).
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
    | 'updated_at'
  >,
  nowSec = Math.floor(Date.now() / 1000),
  minIntervalSec = hitlRemindIntervalSec()
): { remind: boolean; reason: string } {
  if (state.source_event === 'synthetic_dry_run') {
    return { remind: false, reason: 'synthetic_dry_run' };
  }
  if (!state.patch_commit_sha) {
    return { remind: false, reason: 'missing_patch_sha' };
  }

  const last = lastNotifiedSec(state);

  if (failedShipNeedsRepage(state)) {
    const failedAt = state.updated_at
      ? Math.floor(new Date(state.updated_at).getTime() / 1000)
      : 0;
    // Re-page immediately after a new failed ship; otherwise honour the 6h gap.
    if (last > 0 && failedAt > 0 && last >= failedAt && nowSec - last < minIntervalSec) {
      return { remind: false, reason: 'remind_interval' };
    }
    return { remind: true, reason: 'failed_ship_pr_open' };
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

  // Overlap rule: re-issue every interval while the PR is open, even if the
  // current 12h card is still live. That keeps a successor in inbox before expiry.
  if (last > 0 && nowSec - last < minIntervalSec) {
    return { remind: false, reason: 'remind_interval' };
  }

  const exp = state.hitl_token_exp;
  const tokenDead = exp == null || !Number.isFinite(exp) || exp < nowSec;
  if (tokenDead) {
    return { remind: true, reason: exp == null ? 'missing_token_exp' : 'token_expired' };
  }
  return { remind: true, reason: 'overlap_refresh' };
}

export async function reissueHitlAndNotify(
  state: SecurityRemediationState,
  opts?: { reminder?: boolean; force?: boolean; failedShip?: boolean }
): Promise<{ ok: boolean; detail: string; incident_id: string }> {
  if (!state.patch_commit_sha && !opts?.force) {
    return { ok: false, detail: 'missing_patch_sha', incident_id: state.incident_id };
  }

  // Consumed nonce cannot be revived. Failed ship must mint a fresh jti.
  const mintFresh = Boolean(state.hitl_jti_consumed) || !state.hitl_jti;
  const tokens = mintFresh
    ? createHitlTokenPair({
        incident_id: state.incident_id,
        patch_commit_sha: state.patch_commit_sha || 'p0-no-patch',
        preview_deployment_id: state.ci_gates.preview_deployment_id || 'none',
        ttlSec: HITL_TOKEN_TTL_SEC,
      })
    : createHitlTokenPairForJti({
        incident_id: state.incident_id,
        patch_commit_sha: state.patch_commit_sha || 'p0-no-patch',
        preview_deployment_id: state.ci_gates.preview_deployment_id || 'none',
        jti: state.hitl_jti as string,
        ttlSec: HITL_TOKEN_TTL_SEC,
      });

  const origin = appOrigin();
  const approveUrl = `${origin}/api/agentic-ops/hitl?token=${encodeURIComponent(tokens.approveToken)}`;
  const rejectUrl = `${origin}/api/agentic-ops/hitl?token=${encodeURIComponent(tokens.rejectToken)}`;
  const notifiedAt = new Date().toISOString();
  const remindCount = (state.hitl_remind_count || 0) + (opts?.reminder ? 1 : 0);

  const next = await transitionStage(state.incident_id, ['HITL_AWAITING', 'FAILED'], {
    stage: 'HITL_AWAITING',
    hitl_status: 'AWAITING_ABBA_DECISION',
    hitl_jti: tokens.jti,
    hitl_jti_consumed: false,
    hitl_token_exp: tokens.exp,
    hitl_last_notified_at: notifiedAt,
    hitl_remind_count: remindCount,
    error: null,
  });

  if (!next || next.stage !== 'HITL_AWAITING' || next.hitl_jti_consumed) {
    return { ok: false, detail: 'transition_failed', incident_id: state.incident_id };
  }

  const send = await sendHitlEmail({
    state: next,
    approveUrl,
    rejectUrl,
    reminder: Boolean(opts?.reminder),
    failedShip: Boolean(opts?.failedShip),
  });

  await appendTrace(next.trace_id, {
    event: opts?.reminder ? 'hitl_reminder_dispatched' : 'hitl_reissued',
    hitl_token_exp: tokens.exp,
    hitl_remind_count: remindCount,
    minted_fresh_jti: mintFresh,
    failed_ship_repage: Boolean(opts?.failedShip),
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
 * Approve recorded, ship failed, PR still open → new HITL card.
 * Freeze holds the re-page until the window lifts so Approve can ship.
 */
export async function recoverHitlAfterFailedShip(
  state: SecurityRemediationState
): Promise<{ ok: boolean; detail: string; incident_id: string }> {
  if (state.source_event === 'synthetic_dry_run') {
    return { ok: false, detail: 'synthetic_dry_run', incident_id: state.incident_id };
  }
  if (!failedShipNeedsRepage(state) && state.stage !== 'FAILED') {
    return { ok: false, detail: `stage:${state.stage}`, incident_id: state.incident_id };
  }
  if (state.hitl_status !== 'APPROVED') {
    return { ok: false, detail: `hitl_status:${state.hitl_status}`, incident_id: state.incident_id };
  }
  if (!state.patch_branch) {
    return { ok: false, detail: 'missing_branch', incident_id: state.incident_id };
  }

  const pr = await findOpenSecurityPr(state.patch_branch);
  if (!pr) {
    return { ok: false, detail: 'pr_not_open', incident_id: state.incident_id };
  }

  const freeze = isChangeFreezeActive();
  if (freezeBlocksSeverity(state.severity, freeze)) {
    await appendTrace(state.trace_id, {
      event: 'hitl_repage_deferred_freeze',
      window: freeze.windowId,
      pr: pr.prNumber,
    });
    return { ok: false, detail: `freeze:${freeze.windowId}`, incident_id: state.incident_id };
  }

  return reissueHitlAndNotify(state, { reminder: true, failedShip: true });
}

/**
 * While the sec/* PR stays open, keep a live Approve card in the human inbox.
 * Covers expired unused tokens and Approve-without-ship. Stops on Reject or PR close.
 */
export async function remindStaleHitlIncidents(opts?: {
  forceIncidentId?: string;
  limit?: number;
}): Promise<{
  checked: number;
  reminded: Array<{ incident_id: string; detail: string; pr?: string }>;
  skipped: Array<{ incident_id: string; reason: string }>;
}> {
  const limit = opts?.limit ?? 120;
  const awaiting = (await listIncidentsByStage('HITL_AWAITING', limit)).filter(
    (s) => s.source_event !== 'synthetic_dry_run'
  );
  const failed = (await listIncidentsByStage('FAILED', limit)).filter(
    (s) => s.source_event !== 'synthetic_dry_run'
  );
  const candidates = [...awaiting, ...failed];
  const reminded: Array<{ incident_id: string; detail: string; pr?: string }> = [];
  const skipped: Array<{ incident_id: string; reason: string }> = [];

  for (const state of candidates) {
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
      const forceOk =
        state.source_event !== 'synthetic_dry_run' &&
        ((state.stage === 'HITL_AWAITING' &&
          state.hitl_status === 'AWAITING_ABBA_DECISION' &&
          !state.hitl_jti_consumed) ||
          failedShipNeedsRepage(state));
      if (!forceOk) {
        skipped.push({ incident_id: state.incident_id, reason: eligibility.reason });
        continue;
      }
    }

    if (!state.patch_branch) {
      skipped.push({ incident_id: state.incident_id, reason: 'missing_branch' });
      continue;
    }

    const freeze = isChangeFreezeActive();
    if (failedShipNeedsRepage(state) && freezeBlocksSeverity(state.severity, freeze)) {
      skipped.push({
        incident_id: state.incident_id,
        reason: `freeze:${freeze.windowId}`,
      });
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
      failedShip: failedShipNeedsRepage(state),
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

  return { checked: candidates.length, reminded, skipped };
}

/**
 * Open sec/* PRs must not sit unattended.
 * PROMOTED/HELD leftovers close. HITL_AWAITING stays on the reminder loop.
 */
export async function watchOpenSecurityPrs(): Promise<{
  checked: number;
  closed: Array<{ pr: number; branch: string; reason: string }>;
  unattended: Array<{ pr: number; branch: string; reason: string }>;
}> {
  const prs = await listOpenHarnessPrs('sec/');
  const closed: Array<{ pr: number; branch: string; reason: string }> = [];
  const unattended: Array<{ pr: number; branch: string; reason: string }> = [];

  for (const pr of prs) {
    const incident =
      (await getIncidentByPatchBranch(pr.branch)) ||
      (await getIncident(`GHSA-${pr.branch.replace(/^sec\/ghsa-/i, '')}`));
    if (!incident) {
      unattended.push({ pr: pr.prNumber, branch: pr.branch, reason: 'no_ledger_incident' });
      continue;
    }
    if (incident.stage === 'PROMOTED' || incident.stage === 'HELD') {
      const closedPr = await closeHarnessPr(
        pr.prNumber,
        `Agentic Ops integrity: incident ${incident.incident_id} is ${incident.stage}. Closing leftover ${pr.branch}.`
      );
      if (closedPr.ok) {
        closed.push({
          pr: pr.prNumber,
          branch: pr.branch,
          reason: `closed_after_${incident.stage.toLowerCase()}`,
        });
      } else {
        unattended.push({
          pr: pr.prNumber,
          branch: pr.branch,
          reason: closedPr.detail,
        });
      }
      continue;
    }
    if (incident.stage === 'HITL_AWAITING' || incident.stage === 'FAILED' || incident.stage === 'ENG_PATCH') {
      continue;
    }
    unattended.push({
      pr: pr.prNumber,
      branch: pr.branch,
      reason: `stage:${incident.stage}`,
    });
  }

  return { checked: prs.length, closed, unattended };
}
