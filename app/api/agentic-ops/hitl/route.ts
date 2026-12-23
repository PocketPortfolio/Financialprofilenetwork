import { NextResponse } from 'next/server';
import { verifyHitlToken } from '@/lib/agentic-ops/hitl-token';
import { consumeHitlJti, getIncident } from '@/lib/agentic-ops/state-ledger';
import { holdAfterHitlReject, promoteAfterHitlApproval } from '@/lib/agentic-ops/promote';

export const runtime = 'nodejs';
export const maxDuration = 60;

/**
 * H1 — GET renders (side-effect free). POST mutates (consumes jti, promote/hold).
 * Mail scanners that prefetch GET cannot approve production.
 */
export async function GET(request: Request) {
  const url = new URL(request.url);
  const token = url.searchParams.get('token') || '';
  const payload = verifyHitlToken(token);
  if (!payload) {
    return htmlResponse(400, 'Invalid or expired HITL token.', null);
  }

  const incident = await getIncident(payload.incident_id);
  const lines = incident?.brief_lines?.length
    ? incident.brief_lines
    : [
        `Incident: ${payload.incident_id}`,
        `Action intent: ${payload.action}`,
        `Patch SHA: ${payload.patch_commit_sha}`,
        `Preview: ${payload.preview_deployment_id}`,
      ];

  const actionLabel = payload.action === 'approve' ? 'APPROVE DEPLOY' : 'REJECT / HOLD';
  const body = `
<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8"/>
  <meta name="viewport" content="width=device-width, initial-scale=1"/>
  <title>CISO HITL · ${escapeHtml(payload.incident_id)}</title>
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
    <h1>CISO HITL · view only until you confirm</h1>
    <pre>${escapeHtml(lines.join('\n'))}</pre>
    <form method="POST" action="/api/agentic-ops/hitl">
      <input type="hidden" name="token" value="${escapeAttr(token)}"/>
      <button type="submit">${escapeHtml(actionLabel)}</button>
    </form>
    <p class="muted">GET is side-effect-free (H1). Only this POST consumes the single-use nonce and may promote. SHA-bound to ${escapeHtml(payload.patch_commit_sha.slice(0, 12))}…</p>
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

  // Also allow ?token= on POST
  if (!token) {
    token = new URL(request.url).searchParams.get('token') || '';
  }

  const payload = verifyHitlToken(token);
  if (!payload) {
    return htmlResponse(400, 'Invalid or expired HITL token.', null);
  }

  const decision = payload.action === 'approve' ? 'APPROVED' : 'REJECTED';
  const consumed = await consumeHitlJti(payload.incident_id, payload.jti, decision);
  if (!consumed.ok) {
    return htmlResponse(409, `HITL not applied: ${consumed.error}`, null);
  }

  if (decision === 'APPROVED') {
    const promoted = await promoteAfterHitlApproval(payload.incident_id);
    return htmlResponse(
      promoted.ok ? 200 : 409,
      promoted.ok
        ? [
            'APPROVED — HITL nonce consumed.',
            `Stage: ${promoted.state?.stage}`,
            'Ship path: sec/* merged to main (or already current).',
            'Risk register: ACCEPTED_AND_SHIPPED.',
            'Agentic Ops tech + business gates were green before this page.',
            `Incident: ${payload.incident_id}`,
            `Trace: ${promoted.state?.trace_id}`,
          ].join('\n')
        : [
            'APPROVED but ship/risk-register honour blocked.',
            `Error: ${promoted.error}`,
            `Incident: ${payload.incident_id}`,
            promoted.state?.stage === 'HITL_AWAITING'
              ? 'Ship did not complete. A fresh Approve card is being sent while the PR stays open.'
              : 'Ship did not complete. Harness will re-issue HITL while the PR stays open, after any active freeze lifts.',
            'Harness is incomplete unless merge + risk register succeed after Approve.',
          ].join('\n'),
      promoted.state?.stage ?? null
    );
  }

  const held = await holdAfterHitlReject(payload.incident_id);
  return htmlResponse(
    200,
    `REJECTED / HELD.\nStage=${held?.stage ?? 'HELD'}\nIncident: ${payload.incident_id}`,
    held?.stage ?? 'HELD'
  );
}

function htmlResponse(status: number, message: string, stage: string | null) {
  const body = `<!DOCTYPE html><html><body style="font-family:ui-monospace,monospace;background:#0b0b0c;color:#e8e6e3;padding:24px">
  <h1 style="color:#f59e0b;font-size:1rem">CISO HITL result</h1>
  <pre style="white-space:pre-wrap;line-height:1.45">${escapeHtml(message)}</pre>
  ${stage ? `<p>stage=<strong>${escapeHtml(stage)}</strong></p>` : ''}
  </body></html>`;
  return new NextResponse(body, {
    status,
    headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' },
  });
}

function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}
function escapeAttr(s: string): string {
  return escapeHtml(s).replace(/"/g, '&quot;');
}
