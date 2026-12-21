import { Resend } from 'resend';
import type { GrowthExperimentState } from './types';

function hitlTo(): string {
  // SPEC lock: Growth Briefs → ceo@ (max 2/day). Ops digests stay on ai@.
  // Do not fall back to CISO_HITL_EMAIL (ops inbox).
  return process.env.GROWTH_HITL_EMAIL?.trim() || 'ceo@pocketportfolio.app';
}

function hitlFrom(): string {
  return (
    process.env.GROWTH_HITL_FROM?.trim() ||
    process.env.MAIL_FROM ||
    'Open Portfolio Growth HITL <ai@pocketportfolio.app>'
  );
}

function getResend(): Resend {
  const apiKey = process.env.RESEND_API_KEY;
  if (!apiKey) throw new Error('RESEND_API_KEY is not set');
  return new Resend(apiKey);
}

export function growthHitlSubject(state: GrowthExperimentState, reminder?: boolean): string {
  const prefix = reminder ? 'Growth HITL reminder' : 'Growth HITL';
  return `[${prefix} · ${state.experiment_id} · ${state.surface}${state.target_path}]`;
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

export async function sendGrowthHitlEmail(opts: {
  state: GrowthExperimentState;
  approveUrl: string;
  rejectUrl: string;
  reminder?: boolean;
}): Promise<{ id?: string; error?: string; to?: string; from?: string }> {
  const lines = opts.state.brief_lines.length
    ? opts.state.brief_lines
    : ['(brief not yet generated)'];
  const to = hitlTo();
  const from = hitlFrom();

  const text = [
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
      <pre style="white-space:pre-wrap">${escapeHtml(lines.join('\n'))}</pre>
      <p style="margin:20px 0 8px"><a href="${escapeAttr(opts.approveUrl)}" style="display:inline-block;background:#f59e0b;color:#111;padding:12px 16px;font-weight:700;text-decoration:none">Open Approve card</a></p>
      <p style="margin:8px 0"><a href="${escapeAttr(opts.rejectUrl)}" style="color:#555">Open Hold / Reject card</a></p>
      <p style="color:#666;font-size:12px">GET is side-effect-free. Only POST consumes the single-use nonce.</p>
    </div>
  `;

  try {
    const { data, error } = await getResend().emails.send({
      from,
      to,
      subject: growthHitlSubject(opts.state, opts.reminder),
      text,
      html,
      headers: {
        'X-Growth-HITL': '1',
        'X-Experiment-Id': opts.state.experiment_id,
      },
      tags: [
        { name: 'campaign', value: 'growth_hitl' },
        { name: 'experiment', value: opts.state.experiment_id.slice(0, 64) },
      ],
    });
    if (error) return { error: String(error.message || error), to, from };
    return { id: data?.id, to, from };
  } catch (e) {
    return {
      error: e instanceof Error ? e.message : 'send_failed',
      to,
      from,
    };
  }
}
