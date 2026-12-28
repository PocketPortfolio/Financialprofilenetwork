import { NextResponse } from 'next/server';
import { verifyHitlToken } from '@/lib/agentic-ops/hitl-token';
import { consumeGrowthHitlJti, getGrowthExperiment } from '@/lib/agentic-ops/growth/ledger';
import {
  preflightGrowthApproval,
  promoteGrowthAfterApproval,
  rejectGrowthAfterHitl,
} from '@/lib/agentic-ops/growth/promote';
import { growthChangeLines } from '@/lib/agentic-ops/growth/email-growth-hitl';
import { alertGrowthFailure } from '@/lib/agentic-ops/growth/production';

export const runtime = 'nodejs';
export const maxDuration = 60;

/**
 * Growth HITL — H1 twin of CISO HITL.
 * GET = view only. POST = consume jti + promote/reject.
 * Mailbox: ceo@ (briefs). Ops digests stay on ai@.
 */
export async function GET(request: Request) {
  const url = new URL(request.url);
  const token = url.searchParams.get('token') || '';
  const payload = verifyHitlToken(token);
  if (!payload) {
    return htmlResponse(400, 'Invalid or expired Growth HITL token.', null);
  }

  const exp = await getGrowthExperiment(payload.incident_id);
  const lines = exp?.brief_lines?.length
    ? exp.brief_lines
    : [
        `Experiment: ${payload.incident_id}`,
        `Action intent: ${payload.action}`,
        `Patch SHA: ${payload.patch_commit_sha}`,
        `Preview: ${payload.preview_deployment_id}`,
      ];

  const details = exp
    ? [...lines, '', 'PROPOSED CHANGES — BEFORE AND AFTER', ...growthChangeLines(exp)]
    : lines;
  let blocked: string | null = null;
  if (payload.action === 'approve' && exp && exp.source !== 'synthetic_dry_run') {
    try {
      const check = await preflightGrowthApproval(exp);
      if (!check.ok) blocked = check.detail;
    } catch (e) {
      blocked = e instanceof Error ? e.message : 'approval_preflight_failed';
    }
  }
  if (exp && payload.patch_commit_sha !== exp.patch_commit_sha) {
    blocked = 'approval_token_sha_mismatch';
  }

  const actionLabel = payload.action === 'approve' ? 'APPROVE & PROMOTE' : 'REJECT / HOLD';
  const body = `
<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8"/>
  <meta name="viewport" content="width=device-width, initial-scale=1"/>
  <title>Growth HITL · ${escapeHtml(payload.incident_id)}</title>
  <style>
    body{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;background:#0b0b0c;color:#e8e6e3;margin:0;padding:24px}
    .card{max-width:42rem;margin:0 auto;border:1px solid #333;padding:20px;background:#121214}
    h1{font-size:1rem;color:#f59e0b;letter-spacing:.04em;text-transform:uppercase}
    pre{white-space:pre-wrap;line-height:1.45;font-size:13px}
    button{background:#f59e0b;color:#111;border:0;padding:12px 16px;font-weight:700;cursor:pointer;width:100%;margin-top:16px}
    .muted{color:#8a8680;font-size:12px;margin-top:12px}
  </style>
</head>
<body>
  <div class="card">
    <h1>Growth HITL · view only until you confirm</h1>
    <pre>${escapeHtml(details.join('\n'))}</pre>
    ${
      blocked
        ? `<p style="color:#f59e0b">Approval blocked: ${escapeHtml(blocked)}</p>`
        : `<form method="POST" action="/api/agentic-ops/growth-hitl">
      <input type="hidden" name="token" value="${escapeAttr(token)}"/>
      <button type="submit">${escapeHtml(actionLabel)}</button>
    </form>`
    }
    <p class="muted">GET is side-effect-free (H1). Only this POST consumes the single-use nonce. SHA-bound to ${escapeHtml(payload.patch_commit_sha.slice(0, 12))}…</p>
  </div>
</body>
</html>`;

  return new NextResponse(body, {
    status: 200,
    headers: {
      'content-type': 'text/html; charset=utf-8',
      'cache-control': 'no-store',
    },
  });
}

export async function POST(request: Request) {
  const contentType = request.headers.get('content-type') || '';
  let token = '';
  if (contentType.includes('application/json')) {
    const json = (await request.json().catch(() => ({}))) as { token?: string };
    token = String(json.token || '');
  } else {
    const form = await request.formData().catch(() => null);
    token = String(form?.get('token') || '');
  }
  if (!token) {
    token = new URL(request.url).searchParams.get('token') || '';
  }

  const payload = verifyHitlToken(token);
  if (!payload) {
    return htmlResponse(400, 'Invalid or expired Growth HITL token.', null);
  }

  if (payload.action !== 'approve' && payload.action !== 'reject') {
    return htmlResponse(400, 'Invalid Growth HITL action.', null);
  }
  const decision = payload.action === 'approve' ? 'APPROVED' : 'REJECTED';

  const current = await getGrowthExperiment(payload.incident_id);
  if (!current) return htmlResponse(404, 'Growth experiment not found.', null);
  if (current.patch_commit_sha !== payload.patch_commit_sha) {
    return htmlResponse(409, 'HITL not applied: approval token does not match the patch.', current.experiment_id);
  }
  if (decision === 'APPROVED' && current.source !== 'synthetic_dry_run') {
    let check: { ok: boolean; detail: string };
    try {
      check = await preflightGrowthApproval(current);
    } catch (e) {
      check = { ok: false, detail: e instanceof Error ? e.message : 'approval_preflight_failed' };
    }
    if (!check.ok) {
      await alertGrowthFailure('pre_merge', check.detail, current.experiment_id);
      return htmlResponse(
        409,
        `Approval blocked: ${check.detail}. Your approval link was not consumed.`,
        current.experiment_id,
      );
    }
  }

  const consumed = await consumeGrowthHitlJti(payload.incident_id, payload.jti, decision);
  if (!consumed.ok) {
    return htmlResponse(409, `HITL not applied: ${consumed.error}`, null);
  }

  if (decision === 'APPROVED') {
    const promoted = await promoteGrowthAfterApproval(payload.incident_id);
    const shipMsg =
      promoted.detail === 'promoted_merged' || promoted.detail === 'promoted_already_on_main'
        ? `Approved. ${promoted.detail}. Production verified · observation lock started.`
        : promoted.detail === 'merged_pending_production_verification'
          ? 'Approved and merged to main. Waiting for the production page to show the approved changes. The observation period will start after verification.'
          : promoted.detail === 'approved_pending_merge'
          ? `Approved. ${promoted.detail}. Auto-merge is OFF — Platform must set AGENTIC_OPS_ALLOW_AUTO_MERGE=1.`
          : promoted.detail === 'approved_pending_merge_dry_patch'
            ? `Approved. ${promoted.detail}. Dry patch cannot ship — enable AGENTIC_OPS_GROWTH_WRITE=1 for live growth/* branches.`
            : `Approved. ${promoted.detail}.`;
    return htmlResponse(
      promoted.ok ? 200 : 409,
      promoted.ok ? shipMsg : `Approve recorded but ship incomplete: ${promoted.detail}`,
      promoted.state?.experiment_id ?? payload.incident_id
    );
  }

  const rejected = await rejectGrowthAfterHitl(payload.incident_id);
  if (!rejected.ok) {
    await alertGrowthFailure('rejection', rejected.detail, payload.incident_id);
    return htmlResponse(409, `Rejection incomplete: ${rejected.detail}`, payload.incident_id);
  }
  return htmlResponse(
    200,
    `Rejected. Hypothesis suppressed in negative memory. (${rejected.detail})`,
    payload.incident_id
  );
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function escapeAttr(s: string): string {
  return escapeHtml(s).replace(/'/g, '&#39;');
}

function htmlResponse(status: number, message: string, experimentId: string | null) {
  const body = `<!DOCTYPE html><html><body style="font-family:ui-monospace,Menlo,monospace;background:#0b0b0c;color:#e8e6e3;padding:24px">
  <div style="max-width:42rem;margin:0 auto;border:1px solid #333;padding:20px;background:#121214">
    <h1 style="color:#f59e0b;font-size:1rem">Growth HITL</h1>
    <p>${escapeHtml(message)}</p>
    ${experimentId ? `<p class="muted" style="color:#8a8680;font-size:12px">${escapeHtml(experimentId)}</p>` : ''}
  </div></body></html>`;
  return new NextResponse(body, {
    status,
    headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' },
  });
}
