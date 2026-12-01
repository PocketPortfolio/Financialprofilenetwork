import { getBranchHeadSha } from './github-api';
import { honourRiskRegisterOnHold, honourRiskRegisterOnPromote } from './risk-register';
import { appendTrace, getIncident, transitionStage } from './state-ledger';
import type { SecurityRemediationState } from './types';

/**
 * After HITL APPROVED: TOCTOU → merge to main → risk register honour → smoke.
 * Approve without ship is incomplete: auto-merge must be ON for PROMOTED.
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
      if (held) await honourRiskRegisterOnHold({ state: held, reason: 'p0_manual_containment' });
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
    if (held) await honourRiskRegisterOnHold({ state: held, reason: 'toctou_commit_drift' });
    return { ok: false, state: held, error: 'toctou_commit_drift' };
  }

  const merge = await mergeSecurityBranchToMain(state);
  if (!merge.ok) {
    const failed = await transitionStage(incidentId, ['HITL_AWAITING'], {
      stage: 'FAILED',
      error: merge.detail,
    });
    if (failed) await honourRiskRegisterOnHold({ state: failed, reason: merge.detail });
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
    auto_merge: 'enabled',
  });

  if (promoted && merge.mergeSha) {
    await honourRiskRegisterOnPromote({
      state: promoted,
      mergeSha: merge.mergeSha,
      mergeMode: merge.detail,
    });
    await appendTrace(state.trace_id, {
      event: 'risk_register_honoured',
      disposition: 'ACCEPTED_AND_SHIPPED',
      merge_sha: merge.mergeSha,
    });
  }

  await maybeSmokeProduction(state);

  return { ok: true, state: promoted };
}

async function mergeSecurityBranchToMain(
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

  // Incomplete harness if Approve cannot ship
  if (process.env.AGENTIC_OPS_ALLOW_AUTO_MERGE !== '1') {
    await appendTrace(state.trace_id, {
      event: 'promote_blocked_auto_merge_off',
      note: 'CEO HITL Approve requires ship. Set AGENTIC_OPS_ALLOW_AUTO_MERGE=1.',
    });
    return { ok: false, detail: 'auto_merge_disabled' };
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
        commit_message: `sec(hitl): ${state.incident_id} — CISO cleared · Agentic Ops gates green · HITL approved`,
      }),
    });

    // 201 created merge commit; 204 already up to date (dry-run branch == main)
    if (res.status === 204) {
      return {
        ok: true,
        detail: 'already_on_main',
        mergeSha: state.patch_commit_sha ?? undefined,
      };
    }
    if (!res.ok && res.status !== 201) {
      const body = await res.text().catch(() => '');
      return { ok: false, detail: `merge_${res.status}:${body.slice(0, 180)}` };
    }
    const json = (await res.json().catch(() => ({}))) as { sha?: string };
    return {
      ok: true,
      detail: 'merged_to_main',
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
      incident_id: state.incident_id,
    });
  } catch {
    /* ignore */
  }
}

export async function holdAfterHitlReject(
  incidentId: string
): Promise<SecurityRemediationState | null> {
  const held = await transitionStage(incidentId, ['HITL_AWAITING'], {
    stage: 'HELD',
    hitl_status: 'REJECTED',
    error: 'ceo_hitl_reject',
  });
  if (held) await honourRiskRegisterOnHold({ state: held, reason: 'ceo_hitl_reject' });
  return held;
}
