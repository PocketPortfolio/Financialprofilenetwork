import { freezeBlocksSeverity, isChangeFreezeActive } from '../business-ops-calendar';
import { createHitlTokenPair, createHitlTokenPairForJti } from '../hitl-token';
import { closeHarnessPr, findOpenSecurityPr, listOpenHarnessPrs } from '../github-api';
import { sendGrowthHitlEmail } from './email-growth-hitl';
import {
  appendGrowthTrace,
  listAllGrowthExperiments,
  listGrowthByStage,
  requireGrowthTransition,
} from './ledger';
import type { GrowthExperimentState } from './types';
import { verifyCommittedGrowthPatch } from './patch';
import { verifyPreapprovalGates } from './step-gates';
import { findGrowthConflict } from './reservation';
import { buildBriefLines } from './gates';

export const GROWTH_HITL_TOKEN_TTL_SEC = 60 * 60 * 12;

export function growthHitlRemindIntervalSec(): number {
  const raw = Number(process.env.GROWTH_HITL_REMIND_INTERVAL_SEC || process.env.CISO_HITL_REMIND_INTERVAL_SEC || '');
  if (Number.isFinite(raw) && raw >= 3600) return Math.floor(raw);
  return 60 * 60 * 6;
}

function appOrigin(): string {
  return (
    process.env.NEXT_PUBLIC_APP_URL?.replace(/\/$/, '') ||
    process.env.EMAIL_ASSET_ORIGIN?.replace(/\/$/, '') ||
    'https://www.pocketportfolio.app'
  );
}

function failedShipNeedsRepage(
  state: Pick<GrowthExperimentState, 'stage' | 'hitl_status'>
): boolean {
  return state.stage === 'FAILED' && state.hitl_status === 'APPROVED';
}

export function shouldRemindGrowthHitl(
  state: Pick<
    GrowthExperimentState,
    | 'stage'
    | 'hitl_status'
    | 'hitl_jti_consumed'
    | 'hitl_token_exp'
    | 'hitl_last_notified_at'
    | 'source'
    | 'patch_commit_sha'
    | 'updated_at'
  >,
  nowSec = Math.floor(Date.now() / 1000),
  minIntervalSec = growthHitlRemindIntervalSec()
): { remind: boolean; reason: string } {
  if (state.source === 'synthetic_dry_run') {
    return { remind: false, reason: 'synthetic_dry_run' };
  }
  if (!state.patch_commit_sha || state.patch_commit_sha.startsWith('dry')) {
    return { remind: false, reason: 'missing_or_dry_patch_sha' };
  }

  const last = state.hitl_last_notified_at
    ? Math.floor(new Date(state.hitl_last_notified_at).getTime() / 1000)
    : 0;

  if (failedShipNeedsRepage(state)) {
    const failedAt = state.updated_at
      ? Math.floor(new Date(state.updated_at).getTime() / 1000)
      : 0;
    if (last > 0 && failedAt > 0 && last >= failedAt && nowSec - last < minIntervalSec) {
      return { remind: false, reason: 'remind_interval' };
    }
    return { remind: true, reason: 'failed_ship_pr_open' };
  }

  if (state.stage !== 'HITL_AWAITING') {
    return { remind: false, reason: `stage:${state.stage}` };
  }
  if (state.hitl_status !== 'AWAITING_ABBA_POST_APPROVAL') {
    return { remind: false, reason: `hitl_status:${state.hitl_status}` };
  }
  if (state.hitl_jti_consumed) {
    return { remind: false, reason: 'jti_consumed' };
  }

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

export async function reissueGrowthHitlAndNotify(
  state: GrowthExperimentState,
  opts?: { reminder?: boolean }
): Promise<{ ok: boolean; detail: string }> {
  if (state.stage !== 'HITL_AWAITING') {
    return { ok: false, detail: `reminder_blocked:stage:${state.stage}` };
  }
  const gates = verifyPreapprovalGates(state);
  if (!gates.ok) return { ok: false, detail: `reminder_blocked:${gates.detail}` };
  const conflict = findGrowthConflict(state, await listAllGrowthExperiments());
  if (conflict) {
    return { ok: false, detail: `reminder_blocked:target_reserved:${conflict.experiment_id}` };
  }
  const committed = await verifyCommittedGrowthPatch(state, { requireCurrentMain: true });
  if (!committed.ok) {
    return { ok: false, detail: `reminder_blocked:${committed.detail}` };
  }

  const mintFresh = Boolean(state.hitl_jti_consumed) || !state.hitl_jti;
  const tokens = mintFresh
    ? createHitlTokenPair({
        incident_id: state.experiment_id,
        patch_commit_sha: state.patch_commit_sha || 'growth-dry',
        preview_deployment_id: state.preview_url || 'growth-preview',
        ttlSec: GROWTH_HITL_TOKEN_TTL_SEC,
      })
    : createHitlTokenPairForJti({
        incident_id: state.experiment_id,
        patch_commit_sha: state.patch_commit_sha || 'growth-dry',
        preview_deployment_id: state.preview_url || 'growth-preview',
        jti: state.hitl_jti as string,
        ttlSec: GROWTH_HITL_TOKEN_TTL_SEC,
      });

  const origin = appOrigin();
  const approveUrl = `${origin}/api/agentic-ops/growth-hitl?token=${encodeURIComponent(tokens.approveToken)}`;
  const rejectUrl = `${origin}/api/agentic-ops/growth-hitl?token=${encodeURIComponent(tokens.rejectToken)}`;
  const notifiedAt = new Date().toISOString();
  const remindCount = (state.hitl_remind_count || 0) + (opts?.reminder ? 1 : 0);

  const next = await requireGrowthTransition(state.experiment_id, ['HITL_AWAITING'], {
    stage: 'HITL_AWAITING',
    brief_lines: buildBriefLines(state),
    hitl_status: 'AWAITING_ABBA_POST_APPROVAL',
    hitl_jti: tokens.jti,
    hitl_jti_consumed: false,
    hitl_token_exp: tokens.exp,
    hitl_last_notified_at: notifiedAt,
    hitl_remind_count: remindCount,
    error: null,
  });
  if (!next || next.stage !== 'HITL_AWAITING' || next.hitl_jti_consumed) {
    return { ok: false, detail: 'transition_failed' };
  }

  const send = await sendGrowthHitlEmail({
    state: next,
    approveUrl,
    rejectUrl,
    reminder: Boolean(opts?.reminder),
  });

  await appendGrowthTrace(next.trace_id, {
    event: opts?.reminder ? 'growth_hitl_reminder_dispatched' : 'growth_hitl_reissued',
    hitl_token_exp: tokens.exp,
    hitl_remind_count: remindCount,
    minted_fresh_jti: mintFresh,
    ...(send.id ? { email_id: send.id } : {}),
    ...(send.to ? { email_to: send.to } : {}),
    ...(send.error ? { email_error: send.error } : { email_ok: true }),
  });

  if (send.error) return { ok: false, detail: `email:${send.error}` };
  return { ok: true, detail: opts?.reminder ? 'reminder_sent' : 'reissued' };
}

export async function recoverGrowthHitlAfterFailedShip(
  state: GrowthExperimentState
): Promise<{ ok: boolean; detail: string }> {
  // A failed ship is terminal. A new experiment must pass every gate again.
  if (state.stage === 'FAILED') {
    return { ok: false, detail: 'failed_ship_requires_new_experiment' };
  }
  if (state.source === 'synthetic_dry_run') {
    return { ok: false, detail: 'synthetic_dry_run' };
  }
  if (!failedShipNeedsRepage(state)) {
    return { ok: false, detail: `stage:${state.stage}` };
  }
  if (!state.branch) return { ok: false, detail: 'missing_branch' };

  const freeze = isChangeFreezeActive();
  if (freezeBlocksSeverity('high', freeze)) {
    await appendGrowthTrace(state.trace_id, {
      event: 'growth_hitl_repage_deferred_freeze',
      window: freeze.windowId,
    });
    return { ok: false, detail: `freeze:${freeze.windowId}` };
  }

  const pr = await findOpenSecurityPr(state.branch);
  if (!pr) return { ok: false, detail: 'pr_not_open' };
  return reissueGrowthHitlAndNotify(state, { reminder: true });
}

export async function remindStaleGrowthHitl(opts?: { limit?: number }): Promise<{
  checked: number;
  reminded: Array<{ experiment_id: string; detail: string }>;
  skipped: Array<{ experiment_id: string; reason: string }>;
  failures: Array<{ experiment_id: string; detail: string }>;
}> {
  const limit = opts?.limit ?? 120;
  const awaiting = (await listGrowthByStage('HITL_AWAITING', limit)).filter(
    (s) => s.source !== 'synthetic_dry_run'
  );
  const failed = (await listGrowthByStage('FAILED', limit)).filter(
    (s) => s.source !== 'synthetic_dry_run'
  );
  const candidates = [...awaiting, ...failed];
  const reminded: Array<{ experiment_id: string; detail: string }> = [];
  const skipped: Array<{ experiment_id: string; reason: string }> = [];
  const failures: Array<{ experiment_id: string; detail: string }> = [];

  for (const state of candidates) {
    if (state.stage === 'FAILED') {
      skipped.push({ experiment_id: state.experiment_id, reason: 'failed_ship_requires_new_experiment' });
      continue;
    }
    const eligibility = shouldRemindGrowthHitl(state);
    if (!eligibility.remind) {
      skipped.push({ experiment_id: state.experiment_id, reason: eligibility.reason });
      continue;
    }
    if (!state.branch) {
      skipped.push({ experiment_id: state.experiment_id, reason: 'missing_branch' });
      failures.push({ experiment_id: state.experiment_id, detail: 'missing_branch' });
      continue;
    }
    const freeze = isChangeFreezeActive();
    if (failedShipNeedsRepage(state) && freezeBlocksSeverity('high', freeze)) {
      skipped.push({
        experiment_id: state.experiment_id,
        reason: `freeze:${freeze.windowId}`,
      });
      continue;
    }
    const pr = await findOpenSecurityPr(state.branch);
    if (!pr) {
      skipped.push({ experiment_id: state.experiment_id, reason: 'pr_not_open' });
      failures.push({ experiment_id: state.experiment_id, detail: 'pr_not_open' });
      continue;
    }
    let result: { ok: boolean; detail: string };
    try {
      result = await reissueGrowthHitlAndNotify(state, { reminder: true });
    } catch (e) {
      result = { ok: false, detail: e instanceof Error ? e.message : String(e) };
    }
    if (result.ok) {
      reminded.push({ experiment_id: state.experiment_id, detail: result.detail });
    } else {
      skipped.push({ experiment_id: state.experiment_id, reason: result.detail });
      failures.push({ experiment_id: state.experiment_id, detail: result.detail });
    }
  }

  return { checked: candidates.length, reminded, skipped, failures };
}

export async function watchOpenGrowthPrs(): Promise<{
  checked: number;
  closed: Array<{ pr: number; branch: string; reason: string }>;
  unattended: Array<{ pr: number; branch: string; reason: string }>;
}> {
  const { getGrowthByBranch } = await import('./ledger');
  const prs = await listOpenHarnessPrs('growth/');
  const closed: Array<{ pr: number; branch: string; reason: string }> = [];
  const unattended: Array<{ pr: number; branch: string; reason: string }> = [];

  for (const pr of prs) {
    const exp = await getGrowthByBranch(pr.branch);
    if (!exp) {
      unattended.push({ pr: pr.prNumber, branch: pr.branch, reason: 'no_ledger_experiment' });
      continue;
    }
    if (exp.stage === 'PROMOTED' || exp.stage === 'REJECTED' || exp.stage === 'FAILED' || exp.stage === 'EXPIRED') {
      const closedPr = await closeHarnessPr(
        pr.prNumber,
        `Growth harness integrity: experiment ${exp.experiment_id} is ${exp.stage}. Closing leftover ${pr.branch}.`
      );
      if (closedPr.ok) {
        closed.push({
          pr: pr.prNumber,
          branch: pr.branch,
          reason: `closed_after_${String(exp.stage).toLowerCase()}`,
        });
      } else {
        unattended.push({ pr: pr.prNumber, branch: pr.branch, reason: closedPr.detail });
      }
      continue;
    }
    if (exp.stage === 'HITL_AWAITING') continue;
    unattended.push({ pr: pr.prNumber, branch: pr.branch, reason: `stage:${exp.stage}` });
  }

  return { checked: prs.length, closed, unattended };
}
