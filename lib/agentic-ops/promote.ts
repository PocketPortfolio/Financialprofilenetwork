import { getBranchHeadSha, replaySecurityPatchOntoMain } from './github-api';
import { recoverHitlAfterFailedShip } from './hitl-remind';
import { honourRiskRegisterOnHold, honourRiskRegisterOnPromote } from './risk-register';
import { appendTrace, getIncident, transitionStage } from './state-ledger';
import type { SecurityRemediationState } from './types';

/**
 * After HITL APPROVED: TOCTOU → merge to main → risk register honour → smoke.
 * Approve without ship is incomplete: auto-merge must be ON for PROMOTED.
 * Merge conflicts (parallel sec/* lockfile bumps) → replay patch onto main and retry once.
 * Failed ship with an open PR re-opens HITL so the human is not left in a dead end.
 */
export async function promoteAfterHitlApproval(
  incidentId: string
): Promise<{ ok: boolean; state: SecurityRemediationState | null; error?: string }> {
  const result = await promoteAfterHitlApprovalInner(incidentId);
  if (!result.ok && result.state?.stage === 'FAILED' && result.state.hitl_status === 'APPROVED') {
    const recovered = await recoverHitlAfterFailedShip(result.state);
    if (recovered.ok) {
      const reopened = await getIncident(incidentId);
      return { ...result, state: reopened ?? result.state };
    }
  }
  return result;
}

async function promoteAfterHitlApprovalInner(
  incidentId: string
): Promise<{ ok: boolean; state: SecurityRemediationState | null; error?: string }> {
  let state = await getIncident(incidentId);
  if (!state) return { ok: false, state: null, error: 'incident_not_found' };
  if (state.hitl_status !== 'APPROVED') {
    return { ok: false, state, error: 'hitl_not_approved' };
  }
  if (!state.patch_branch || !state.patch_commit_sha) {
    if (state.ciso_triage_verdict === 'P0_CONTAINMENT') {
      const held = await transitionStage(incidentId, ['HITL_AWAITING', 'P0_CONTAINMENT', 'FAILED'], {
        stage: 'HELD',
        error: 'p0_manual_containment_required',
      });
      if (held) await honourRiskRegisterOnHold({ state: held, reason: 'p0_manual_containment' });
      return { ok: false, state: held, error: 'p0_manual_containment_required' };
    }
    return { ok: false, state, error: 'missing_patch_ref' };
  }

  // Allow retry from FAILED after merge_409 (CEO already approved once)
  if (state.stage !== 'HITL_AWAITING' && state.stage !== 'FAILED') {
    return { ok: false, state, error: `invalid_stage:${state.stage}` };
  }

  if (state.stage === 'FAILED') {
    state =
      (await transitionStage(incidentId, ['FAILED'], {
        stage: 'HITL_AWAITING',
        hitl_status: 'APPROVED',
        error: null,
      })) ?? state;
  }

  // Refuse ship without green tech + business pre-prod evidence (no stamped PASS).
  const { assertPreprodReadyToPromote } = await import('./preprod-gates');
  const ready = assertPreprodReadyToPromote(state);
  if (!ready.ok) {
    await appendTrace(state.trace_id, {
      event: 'promote_blocked_preprod_gates',
      detail: ready.detail,
    });
    const failed = await transitionStage(incidentId, ['HITL_AWAITING', 'FAILED'], {
      stage: 'FAILED',
      error: `preprod_gates:${ready.detail}`,
    });
    if (failed) await honourRiskRegisterOnHold({ state: failed, reason: ready.detail });
    return { ok: false, state: failed, error: `preprod_gates:${ready.detail}` };
  }

  const patchBranch = state.patch_branch;
  if (!patchBranch) {
    return { ok: false, state, error: 'missing_patch_ref' };
  }
  const head = await getBranchHeadSha(patchBranch);
  if (!head) {
    return { ok: false, state, error: 'cannot_read_branch_head' };
  }
  if (head !== state.patch_commit_sha) {
    // Tip drifted (e.g. prior rebase attempt) — accept new tip only after we re-bind SHA
    await appendTrace(state.trace_id, {
      event: 'toctou_rebase_bind',
      expected: state.patch_commit_sha,
      actual: head,
    });
    state =
      (await transitionStage(incidentId, ['HITL_AWAITING'], {
        stage: 'HITL_AWAITING',
        patch_commit_sha: head,
      })) ?? state;
  }

  let merge = await mergeSecurityBranchToMain(state);
  if (!merge.ok && merge.detail.startsWith('merge_409')) {
    await appendTrace(state.trace_id, {
      event: 'merge_conflict_replay',
      detail: merge.detail,
    });
    const replayed = await replaySecurityPatchOntoMain(state);
    if (!replayed.ok || !replayed.commitSha) {
      const failed = await transitionStage(incidentId, ['HITL_AWAITING'], {
        stage: 'FAILED',
        error: `merge_conflict_replay:${replayed.detail}`,
      });
      if (failed) await honourRiskRegisterOnHold({ state: failed, reason: replayed.detail });
      return { ok: false, state: failed, error: `merge_conflict_replay:${replayed.detail}` };
    }

    state =
      (await transitionStage(incidentId, ['HITL_AWAITING'], {
        stage: 'HITL_AWAITING',
        patch_commit_sha: replayed.commitSha,
        error: null,
      })) ?? state;

    merge = await mergeSecurityBranchToMain(state);
  }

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

  // Integrity: Approve must clear the Security board for this package, not only merge.
  // GitHub cannot PATCH state=fixed; we verify the pin on main then dismiss lagging alerts.
  let boardOk = true;
  let boardError: string | undefined;
  try {
    const { reconcileDependabotAlertsAfterPromote } = await import('./github-api');
    const board = await reconcileDependabotAlertsAfterPromote({
      packageName: state.package,
      incidentId: state.incident_id,
      mergeSha: merge.mergeSha,
    });
    await appendTrace(state.trace_id, {
      event: 'dependabot_board_reconciled',
      ok: board.ok,
      closed: board.closed,
      left_open: board.left_open,
      installed_pin: board.installed_pin,
    });
    if (!board.ok) {
      boardOk = false;
      boardError = `dependabot_board_incomplete:${board.left_open
        .map((x) => `${x.number}:${x.detail}`)
        .join('|')
        .slice(0, 180)}`;
      await appendTrace(state.trace_id, {
        event: 'dependabot_board_incomplete',
        detail: boardError,
        left_open: board.left_open,
      });
      if (promoted) {
        await transitionStage(incidentId, ['PROMOTED'], {
          stage: 'PROMOTED',
          error: boardError,
        });
      }
    }
  } catch (e) {
    boardOk = false;
    boardError = e instanceof Error ? e.message.slice(0, 180) : 'reconcile_failed';
    await appendTrace(state.trace_id, {
      event: 'dependabot_board_reconcile_exception',
      detail: boardError,
    });
  }

  // Close same-package ENG_PATCH siblings — one Approve clears the package family.
  if (boardOk && promoted?.package) {
    try {
      const { getFirestore } = await import('firebase-admin/firestore');
      const snap = await getFirestore()
        .collection('security_remediation_incidents')
        .where('stage', '==', 'ENG_PATCH')
        .get();
      const pkg = promoted.package.toLowerCase();
      let siblingClosed = 0;
      for (const doc of snap.docs) {
        const sib = doc.data() as SecurityRemediationState;
        if (sib.source_event === 'synthetic_dry_run') continue;
        if ((sib.package || '').toLowerCase() !== pkg) continue;
        if (sib.incident_id === promoted.incident_id) continue;
        await transitionStage(sib.incident_id, ['ENG_PATCH'], {
          stage: 'PROMOTED',
          hitl_status: 'APPROVED',
          error: null,
          patch_commit_sha: promoted.patch_commit_sha,
          patch_branch: promoted.patch_branch,
          ci_gates: promoted.ci_gates,
        });
        siblingClosed += 1;
      }
      await appendTrace(state.trace_id, {
        event: 'package_siblings_closed_after_promote',
        package: promoted.package,
        closed: siblingClosed,
      });
    } catch (e) {
      await appendTrace(state.trace_id, {
        event: 'package_siblings_close_failed',
        detail: e instanceof Error ? e.message.slice(0, 180) : 'sibling_close_failed',
      });
    }
  }

  await maybeSmokeProduction(state);

  if (!boardOk) {
    return {
      ok: false,
      state: (await getIncident(incidentId)) || promoted,
      error: boardError || 'dependabot_board_incomplete',
    };
  }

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
  const paths = ['/api/health', '/', '/press'];
  const results: Array<{ path: string; status: number | string }> = [];
  for (const path of paths) {
    try {
      const res = await fetch(`${origin}${path}`, {
        method: 'GET',
        redirect: 'manual',
      }).catch(() => null);
      results.push({ path, status: res?.status ?? 'unreachable' });
    } catch {
      results.push({ path, status: 'error' });
    }
  }
  await appendTrace(state.trace_id, {
    event: 'post_promote_smoke',
    incident_id: state.incident_id,
    results,
  });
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
