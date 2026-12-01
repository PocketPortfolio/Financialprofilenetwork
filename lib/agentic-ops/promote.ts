import { getBranchHeadSha } from './github-api';
import { appendTrace, getIncident, transitionStage } from './state-ledger';
import type { SecurityRemediationState } from './types';

/**
 * After HITL APPROVED: verify sec/<id> HEAD still matches patch_commit_sha (H3 TOCTOU),
 * then best-effort merge/promote. Never called from GET.
 */
export async function promoteAfterHitlApproval(
  incidentId: string
): Promise<{ ok: boolean; state: SecurityRemediationState | null; error?: string }> {
  const state = await getIncident(incidentId);
  if (!state) return { ok: false, state: null, error: 'incident_not_found' };
  if (state.hitl_status !== 'APPROVED') {
    return { ok: false, state, error: 'hitl_not_approved' };
  }
  if (!state.patch_branch || !state.patch_commit_sha) {
    if (state.ciso_triage_verdict === 'P0_CONTAINMENT') {
      const held = await transitionStage(incidentId, ['HITL_AWAITING', 'P0_CONTAINMENT'], {
        stage: 'HELD',
        error: 'p0_manual_containment_required',
      });
      return { ok: false, state: held, error: 'p0_manual_containment_required' };
    }
    return { ok: false, state, error: 'missing_patch_ref' };
  }

  const head = await getBranchHeadSha(state.patch_branch);
  if (!head) {
    return { ok: false, state, error: 'cannot_read_branch_head' };
  }
  if (head !== state.patch_commit_sha) {
    await appendTrace(state.trace_id, {
      event: 'toctou_blocked',
      expected: state.patch_commit_sha,
      actual: head,
    });
    const held = await transitionStage(incidentId, ['HITL_AWAITING'], {
      stage: 'HELD',
      error: 'toctou_commit_drift',
      hitl_status: 'REJECTED',
    });
    return { ok: false, state: held, error: 'toctou_commit_drift' };
  }

  const merge = await maybeMergeSecurityBranch(state);
  if (!merge.ok) {
    const failed = await transitionStage(incidentId, ['HITL_AWAITING'], {
      stage: 'FAILED',
      error: merge.detail,
    });
    return { ok: false, state: failed, error: merge.detail };
  }

  const promoted = await transitionStage(incidentId, ['HITL_AWAITING'], {
    stage: 'PROMOTED',
    hitl_status: 'APPROVED',
    error: null,
    ci_gates: {
      ...state.ci_gates,
      rollback_sha: state.patch_commit_sha,
    },
  });

  await appendTrace(state.trace_id, {
    event: 'promoted',
    merge_sha: merge.mergeSha,
    merge_mode: merge.detail,
    preview: state.ci_gates.preview_url || null,
    auto_merge:
      process.env.AGENTIC_OPS_ALLOW_AUTO_MERGE === '1' ? 'enabled' : 'off_recorded_only',
  });

  // Optional smoke against production origin (skip for synthetic drills)
  if (state.source_event !== 'synthetic_dry_run') {
    await maybeSmokeProduction(state);
  }

  return { ok: true, state: promoted };
}

async function maybeMergeSecurityBranch(
  state: SecurityRemediationState
): Promise<{ ok: boolean; detail: string; mergeSha?: string }> {
  const token =
    process.env.AGENTIC_OPS_GITHUB_TOKEN?.trim() || process.env.GITHUB_TOKEN?.trim();
  const owner = process.env.AGENTIC_OPS_GITHUB_OWNER?.trim() || 'PocketPortfolio';
  const repo =
    process.env.AGENTIC_OPS_GITHUB_REPO?.trim() || 'Financialprofilenetwork';

  if (!token || !state.patch_branch) {
    return { ok: false, detail: 'merge_token_missing' };
  }

  // Prefer creating a PR merge only when AGENTIC_OPS_ALLOW_AUTO_MERGE=1
  if (process.env.AGENTIC_OPS_ALLOW_AUTO_MERGE !== '1') {
    await appendTrace(state.trace_id, {
      event: 'promote_recorded_without_auto_merge',
      note: 'Set AGENTIC_OPS_ALLOW_AUTO_MERGE=1 to enable GitHub merge from harness',
    });
    return {
      ok: true,
      detail: 'recorded_without_auto_merge',
      mergeSha: state.patch_commit_sha ?? undefined,
    };
  }

  try {
    const res = await fetch(`https://api.github.com/repos/${owner}/${repo}/merges`, {
      method: 'POST',
      headers: {
        accept: 'application/vnd.github+json',
        authorization: `Bearer ${token}`,
        'x-github-api-version': '2022-11-28',
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        base: 'main',
        head: state.patch_branch,
        commit_message: `sec(hitl): ${state.incident_id} approved by CEO HITL`,
      }),
    });
    if (!res.ok && res.status !== 201 && res.status !== 204) {
      return { ok: false, detail: `merge_${res.status}` };
    }
    const json = (await res.json().catch(() => ({}))) as { sha?: string };
    return {
      ok: true,
      detail: 'merged',
      mergeSha: json.sha || state.patch_commit_sha || undefined,
    };
  } catch (e) {
    return { ok: false, detail: e instanceof Error ? e.message : 'merge_exception' };
  }
}

async function maybeSmokeProduction(state: SecurityRemediationState): Promise<void> {
  const origin =
    process.env.NEXT_PUBLIC_APP_URL?.replace(/\/$/, '') ||
    'https://www.pocketportfolio.app';
  try {
    const res = await fetch(`${origin}/api/health`, { method: 'GET' }).catch(() => null);
    await appendTrace(state.trace_id, {
      event: 'post_promote_smoke',
      status: res?.status ?? 'unreachable',
    });
  } catch {
    /* ignore */
  }
}

export async function holdAfterHitlReject(
  incidentId: string
): Promise<SecurityRemediationState | null> {
  return transitionStage(incidentId, ['HITL_AWAITING'], {
    stage: 'HELD',
    hitl_status: 'REJECTED',
    error: 'ceo_hitl_reject',
  });
}
