import { createHitlTokenPair, createHitlTokenPairForJti } from '../hitl-token';
import { findOpenSecurityPr } from '../github-api';
import { sendGrowthHitlEmail } from './email-growth-hitl';
import { appendGrowthTrace, listGrowthByStage, transitionGrowthStage } from './ledger';
import type { GrowthExperimentState } from './types';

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
  >,
  nowSec = Math.floor(Date.now() / 1000),
  minIntervalSec = growthHitlRemindIntervalSec()
): { remind: boolean; reason: string } {
  if (state.source === 'synthetic_dry_run') {
    return { remind: false, reason: 'synthetic_dry_run' };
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
  if (!state.patch_commit_sha || state.patch_commit_sha.startsWith('dry')) {
    return { remind: false, reason: 'missing_or_dry_patch_sha' };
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

export async function reissueGrowthHitlAndNotify(
  state: GrowthExperimentState,
  opts?: { reminder?: boolean }
): Promise<{ ok: boolean; detail: string }> {
  const tokens = state.hitl_jti
    ? createHitlTokenPairForJti({
        incident_id: state.experiment_id,
        patch_commit_sha: state.patch_commit_sha || 'growth-dry',
        preview_deployment_id: state.preview_url || 'growth-preview',
        jti: state.hitl_jti,
        ttlSec: GROWTH_HITL_TOKEN_TTL_SEC,
      })
    : createHitlTokenPair({
        incident_id: state.experiment_id,
        patch_commit_sha: state.patch_commit_sha || 'growth-dry',
        preview_deployment_id: state.preview_url || 'growth-preview',
        ttlSec: GROWTH_HITL_TOKEN_TTL_SEC,
      });

  const origin = appOrigin();
  const approveUrl = `${origin}/api/agentic-ops/growth-hitl?token=${encodeURIComponent(tokens.approveToken)}`;
  const rejectUrl = `${origin}/api/agentic-ops/growth-hitl?token=${encodeURIComponent(tokens.rejectToken)}`;
  const notifiedAt = new Date().toISOString();
  const remindCount = (state.hitl_remind_count || 0) + (opts?.reminder ? 1 : 0);

  const next = await transitionGrowthStage(state.experiment_id, ['HITL_AWAITING'], {
    stage: 'HITL_AWAITING',
    hitl_status: 'AWAITING_ABBA_POST_APPROVAL',
    hitl_jti: tokens.jti,
    hitl_jti_consumed: false,
    hitl_token_exp: tokens.exp,
    hitl_last_notified_at: notifiedAt,
    hitl_remind_count: remindCount,
  });
  if (!next) return { ok: false, detail: 'transition_failed' };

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
    ...(send.id ? { email_id: send.id } : {}),
    ...(send.to ? { email_to: send.to } : {}),
    ...(send.error ? { email_error: send.error } : { email_ok: true }),
  });

  if (send.error) return { ok: false, detail: `email:${send.error}` };
  return { ok: true, detail: opts?.reminder ? 'reminder_sent' : 'reissued' };
}

export async function remindStaleGrowthHitl(opts?: { limit?: number }): Promise<{
  checked: number;
  reminded: Array<{ experiment_id: string; detail: string }>;
  skipped: Array<{ experiment_id: string; reason: string }>;
}> {
  const awaiting = await listGrowthByStage('HITL_AWAITING', opts?.limit ?? 40);
  const reminded: Array<{ experiment_id: string; detail: string }> = [];
  const skipped: Array<{ experiment_id: string; reason: string }> = [];

  for (const state of awaiting) {
    const eligibility = shouldRemindGrowthHitl(state);
    if (!eligibility.remind) {
      skipped.push({ experiment_id: state.experiment_id, reason: eligibility.reason });
      continue;
    }
    if (!state.branch) {
      skipped.push({ experiment_id: state.experiment_id, reason: 'missing_branch' });
      continue;
    }
    const pr = await findOpenSecurityPr(state.branch);
    if (!pr) {
      skipped.push({ experiment_id: state.experiment_id, reason: 'pr_not_open' });
      continue;
    }
    const result = await reissueGrowthHitlAndNotify(state, { reminder: true });
    if (result.ok) {
      reminded.push({ experiment_id: state.experiment_id, detail: result.detail });
    } else {
      skipped.push({ experiment_id: state.experiment_id, reason: result.detail });
    }
  }

  return { checked: awaiting.length, reminded, skipped };
}
