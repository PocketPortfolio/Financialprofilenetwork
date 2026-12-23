import { Resend } from 'resend';
import type { SecurityRemediationState } from './types';

/** Ops inbox — keep ceo@ clean; HITL lands on ai@ (Operations). Read at send-time so env flips apply on warm lambdas. */
function hitlTo(): string {
  return process.env.CISO_HITL_EMAIL?.trim() || 'ai@pocketportfolio.app';
}
function hitlFrom(): string {
  return (
    process.env.CISO_HITL_FROM?.trim() ||
    process.env.MAIL_FROM ||
    'Open Portfolio CISO HITL <ai@pocketportfolio.app>'
  );
}

function getResend(): Resend {
  const apiKey = process.env.RESEND_API_KEY;
  if (!apiKey) throw new Error('RESEND_API_KEY is not set');
  return new Resend(apiKey);
}

export function hitlEmailSubject(
  state: SecurityRemediationState,
  opts?: { reminder?: boolean }
): string {
  const tag =
    state.ciso_triage_verdict === 'P0_CONTAINMENT'
      ? 'P0'
      : state.severity.toUpperCase();
  const pkg = state.package ? ` ${state.package}` : '';
  const remind = opts?.reminder ? ' · REMINDER' : '';
  return `[CISO HITL${remind} · ${tag}] Ready to Deploy:${pkg} (${state.incident_id})`;
}

export async function sendHitlEmail(opts: {
  state: SecurityRemediationState;
  approveUrl: string;
  rejectUrl: string;
  priorityPhone?: boolean;
  reminder?: boolean;
  failedShip?: boolean;
}): Promise<{ id?: string; error?: string; to?: string; from?: string }> {
  const lines = opts.state.brief_lines.length
    ? opts.state.brief_lines
    : ['(brief not yet generated)'];
  const to = hitlTo();
  const from = hitlFrom();

  const remindNote = opts.failedShip
    ? 'Prior Approve did not ship. Fresh links below — PR still open until you Approve a successful ship or close/Hold.'
    : opts.reminder
      ? 'Reminder: PR still open. Fresh overlapping links below — prior card stays valid until its own 12h expiry.'
      : null;

  // Plain text: never put raw URLs on adjacent lines Gmail may glue into one broken link.
  const text = [
    ...(remindNote ? [remindNote, ''] : []),
    ...lines,
    '',
    'GET is view-only. Only the on-page POST button mutates.',
    `Trace: ${opts.state.trace_id}`,
    '',
    'Approve card:',
    opts.approveUrl,
    '',
    'Hold / Reject card:',
    opts.rejectUrl,
  ].join('\n');

  const html = `
    <div style="font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:14px;line-height:1.45;color:#111">
      ${remindNote ? `<p style="color:#b45309;font-weight:700">${escapeHtml(remindNote)}</p>` : ''}
      <pre style="white-space:pre-wrap">${escapeHtml(lines.join('\n'))}</pre>
      <p style="margin:20px 0 8px"><a href="${escapeAttr(opts.approveUrl)}" style="display:inline-block;background:#f59e0b;color:#111;padding:12px 16px;font-weight:700;text-decoration:none">Open Approve card</a></p>
      <p style="margin:8px 0"><a href="${escapeAttr(opts.rejectUrl)}" style="color:#555">Open Hold / Reject card</a></p>
      <p style="color:#666;font-size:12px">GET is view-only. Only the on-page POST button consumes the single-use nonce. Links expire in 12h; reminders keep firing while the PR is open.</p>
    </div>
  `;

  try {
    const { data, error } = await getResend().emails.send({
      from,
      to,
      subject: hitlEmailSubject(opts.state, { reminder: opts.reminder }),
      text,
      html,
      headers: {
        Importance: opts.priorityPhone || opts.reminder ? 'high' : 'normal',
        'X-Priority': opts.priorityPhone || opts.reminder ? '1' : '3',
        'X-CISO-HITL': '1',
        'X-CISO-HITL-Reminder': opts.reminder ? '1' : '0',
        'X-Incident-Id': opts.state.incident_id,
      },
      tags: [
        { name: 'campaign', value: opts.reminder ? 'ciso_hitl_reminder' : 'ciso_hitl' },
        { name: 'severity', value: opts.state.severity },
      ],
    });
    if (error) return { error: error.message, to, from };
    return { id: data?.id, to, from };
  } catch (e) {
    return { error: e instanceof Error ? e.message : 'send_failed', to, from };
  }
}

/** Optional P0 webhook (SMS gateway / Slack / Discord) — never required for HITL email. */
export async function sendP0PhoneWebhook(state: SecurityRemediationState): Promise<void> {
  const url = process.env.CISO_HITL_P0_WEBHOOK_URL?.trim();
  if (!url) return;
  try {
    await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        text: `P0 CISO CONTAINMENT: ${state.incident_id} · ${state.severity} · ${state.package ?? ''} · check email HITL`,
        incident_id: state.incident_id,
        severity: state.severity,
      }),
    });
  } catch (e) {
    console.error('[agentic-ops] P0 webhook failed', e);
  }
}

function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}
function escapeAttr(s: string): string {
  return escapeHtml(s).replace(/"/g, '&quot;');
}
