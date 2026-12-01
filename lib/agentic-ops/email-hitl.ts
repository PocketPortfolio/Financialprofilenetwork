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

export function hitlEmailSubject(state: SecurityRemediationState): string {
  const tag =
    state.ciso_triage_verdict === 'P0_CONTAINMENT'
      ? 'P0'
      : state.severity.toUpperCase();
  const pkg = state.package ? ` ${state.package}` : '';
  return `[CISO HITL · ${tag}] Ready to Deploy:${pkg} (${state.incident_id})`;
}

export async function sendHitlEmail(opts: {
  state: SecurityRemediationState;
  approveUrl: string;
  rejectUrl: string;
  priorityPhone?: boolean;
}): Promise<{ id?: string; error?: string; to?: string; from?: string }> {
  const lines = opts.state.brief_lines.length
    ? opts.state.brief_lines
    : ['(brief not yet generated)'];
  const to = hitlTo();
  const from = hitlFrom();

  const text = [
    ...lines,
    '',
    `Approve (opens view card — then POST): ${opts.approveUrl}`,
    `Hold/Reject (opens view card — then POST): ${opts.rejectUrl}`,
    '',
    'GET is view-only. Only the POST buttons mutate production.',
    `Trace: ${opts.state.trace_id}`,
  ].join('\n');

  const html = `
    <pre style="font-family:ui-monospace,monospace;font-size:14px;line-height:1.45;white-space:pre-wrap">${escapeHtml(text)}</pre>
    <p><a href="${escapeAttr(opts.approveUrl)}">Open Approve card</a> · <a href="${escapeAttr(opts.rejectUrl)}">Open Hold card</a></p>
  `;

  try {
    const { data, error } = await getResend().emails.send({
      from,
      to,
      subject: hitlEmailSubject(opts.state),
      text,
      html,
      headers: {
        Importance: opts.priorityPhone ? 'high' : 'normal',
        'X-Priority': opts.priorityPhone ? '1' : '3',
        'X-CISO-HITL': '1',
        'X-Incident-Id': opts.state.incident_id,
      },
      tags: [
        { name: 'campaign', value: 'ciso_hitl' },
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
