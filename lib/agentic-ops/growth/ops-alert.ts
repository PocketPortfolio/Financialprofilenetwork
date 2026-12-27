/**
 * Growth ops digests go to ai@ — never ceo@. CEO mailbox is HITL only.
 */
import { Resend } from 'resend';

function opsTo(): string {
  return process.env.CISO_HITL_EMAIL?.trim() || 'ai@pocketportfolio.app';
}

function opsFrom(): string {
  return (
    process.env.GROWTH_HITL_FROM?.trim() ||
    process.env.MAIL_FROM ||
    'Open Portfolio Growth Ops <ai@pocketportfolio.app>'
  );
}

export async function sendGrowthOpsAlert(opts: {
  subject: string;
  lines: string[];
}): Promise<{ id?: string; error?: string; to?: string; skipped?: string }> {
  if (process.env.GROWTH_OPS_ALERT_DISABLE === '1') {
    return { skipped: 'disabled', to: opsTo() };
  }
  const apiKey = process.env.RESEND_API_KEY?.trim();
  if (!apiKey) {
    return { error: 'RESEND_API_KEY_missing', to: opsTo() };
  }

  const to = opsTo();
  const from = opsFrom();
  const text = opts.lines.join('\n');
  const html = `
    <div style="font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:14px;line-height:1.45;color:#111">
      <p style="color:#b45309;font-weight:700">${opts.subject}</p>
      <pre style="white-space:pre-wrap">${text
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')}</pre>
    </div>
  `;

  try {
    const resend = new Resend(apiKey);
    const { data, error } = await resend.emails.send({
      from,
      to,
      subject: opts.subject,
      text,
      html,
      tags: [{ name: 'campaign', value: 'growth_ops_stall' }],
    });
    if (error) return { error: error.message, to };
    return { id: data?.id, to };
  } catch (e) {
    return { error: e instanceof Error ? e.message : 'send_failed', to };
  }
}
