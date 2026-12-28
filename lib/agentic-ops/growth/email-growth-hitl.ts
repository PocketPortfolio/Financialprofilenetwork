import { Resend } from 'resend';
import { verifyGrowthAlignment } from './contract';
import { requirePreviousGrowthGates } from './step-gates';
import { GROWTH_PREAPPROVAL_STEPS, type GrowthExperimentState } from './types';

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

export function growthChangeLines(state: GrowthExperimentState): string[] {
  const changes = state.changes || [];
  if (!changes.length) return ['No before-and-after changes were recorded for this experiment.'];
  return changes.flatMap((c, i) => [
    `${i + 1}. ${c.label} — ${c.file}`,
    `   BEFORE: ${c.before}`,
    `   AFTER:  ${c.after}`,
  ]);
}

function safeUrl(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    const u = new URL(url);
    return u.protocol === 'https:' || u.protocol === 'http:' ? u.toString() : null;
  } catch {
    return null;
  }
}

export function renderGrowthHitlEmail(opts: {
  state: GrowthExperimentState;
  approveUrl: string;
  rejectUrl: string;
  reminder?: boolean;
}): { subject: string; text: string; html: string } {
  const s = opts.state;
  const owner = process.env.AGENTIC_OPS_GITHUB_OWNER?.trim() || 'PocketPortfolio';
  const repo = process.env.AGENTIC_OPS_GITHUB_REPO?.trim() || 'Financialprofilenetwork';
  const diffUrl =
    s.rollback_sha &&
    s.patch_commit_sha &&
    /^[a-f0-9]{40}$/i.test(s.rollback_sha) &&
    /^[a-f0-9]{40}$/i.test(s.patch_commit_sha)
      ? `https://github.com/${owner}/${repo}/compare/${s.rollback_sha}...${s.patch_commit_sha}`
      : null;

  const b = s.baseline_metric;
  const ctr = b.impressions_7d > 0 ? `${((b.clicks_7d / b.impressions_7d) * 100).toFixed(2)}%` : 'n/a';
  const expires =
    s.hitl_token_exp && Number.isFinite(s.hitl_token_exp)
      ? new Date(s.hitl_token_exp * 1000).toISOString()
      : '12 hours after sending';

  const sections: Array<{ title: string; rows: Array<[string, string]> }> = [
    {
      title: 'Experiment',
      rows: [
        ['Experiment ID', s.experiment_id],
        ['Site', s.surface === 'open' ? 'Open Portfolio' : 'Pocket Portfolio'],
        ['Production page', s.target_url],
        ['Experiment type', `${s.category} · ${s.parameter_class}`],
        ['Hypothesis', s.hypothesis],
        [
          'Trigger',
          `${s.trigger_signal.signal_id ? `${s.trigger_signal.signal_id} · ` : ''}${s.trigger_signal.metric}: ${s.trigger_signal.summary} (${s.trigger_signal.window})`,
        ],
      ],
    },
    {
      title: 'Baseline metrics (7 days)',
      rows: [
        ['Search impressions', String(b.impressions_7d)],
        ['Search clicks', String(b.clicks_7d)],
        ['Click-through rate', ctr],
        ['Average search position', String(b.position_avg)],
        ['AI referral sessions', String(b.ai_sessions_7d)],
        ['Leads', String(b.leads_7d)],
        ['Pocket paid keys', String(b.pocket_pro_signups_7d)],
      ],
    },
    {
      title: 'Completed gates',
      rows: GROWTH_PREAPPROVAL_STEPS.filter((step) => step !== 'approval_email').map((step) => {
        const g = s.step_gates?.[step];
        return [step, g ? `${g.status}${g.simulated ? ' (simulated)' : ''} — ${g.detail}` : 'PENDING'];
      }),
    },
    {
      title: 'Release and measurement',
      rows: [
        ['Branch', s.branch || 'n/a'],
        ['Files changed', s.files_touched.join(', ') || 'n/a'],
        ['Patch commit', s.patch_commit_sha || 'n/a'],
        ['Rollback base commit', s.rollback_sha || 'n/a'],
        [
          'If approved',
          'The exact patch is checked again and merged to main. Production is then checked for every change listed above.',
        ],
        [
          'If rejected',
          'Nothing is merged, and this hypothesis is suppressed.',
        ],
        [
          'Measurement',
          `Observation starts only after production verification and lasts ${s.observation_lock_hours} hours. Readouts run at 72 hours and 7 days.`,
        ],
        ['Approval link expires', expires],
        ['Trace', s.trace_id],
      ],
    },
  ];

  const links: Array<[string, string]> = [];
  for (const [label, raw] of [
    ['Current production page', s.target_url],
    ['Preview', s.preview_url],
    ['Pull request', s.pr_url],
    ['Full code diff', diffUrl],
  ] as Array<[string, string | null]>) {
    const url = safeUrl(raw);
    if (url) links.push([label, url]);
  }

  const text = [
    opts.reminder ? 'Reminder: this Growth experiment is awaiting your approval.' : 'Growth experiment awaiting your approval.',
    '',
    ...sections[0].rows.map(([k, v]) => `${k}: ${v}`),
    '',
    'PROPOSED CHANGES — BEFORE AND AFTER',
    ...growthChangeLines(s),
    '',
    ...sections.slice(1).flatMap((section) => [
      section.title.toUpperCase(),
      ...section.rows.map(([k, v]) => `${k}: ${v}`),
      '',
    ]),
    'LINKS',
    ...links.map(([k, v]) => `${k}: ${v}`),
    '',
    'Approve card:',
    opts.approveUrl,
    '',
    'Hold / Reject card:',
    opts.rejectUrl,
    '',
    'GET is view-only. Only the on-page POST button mutates.',
  ].join('\n');

  const cell = 'border:1px solid #d6d3d1;padding:8px;text-align:left;vertical-align:top;overflow-wrap:anywhere';
  const renderSection = (section: (typeof sections)[number]) => `
    <h2 style="font-size:15px;margin:24px 0 8px;color:#111">${escapeHtml(section.title)}</h2>
    <table style="width:100%;border-collapse:collapse;font-size:13px">
      ${section.rows
        .map(
          ([k, v]) =>
            `<tr><th style="${cell};width:30%;background:#f5f5f4">${escapeHtml(k)}</th><td style="${cell}">${escapeHtml(v)}</td></tr>`,
        )
        .join('')}
    </table>`;

  const changes = s.changes || [];
  const html = `
    <div style="font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:14px;line-height:1.45;color:#111;max-width:760px">
      <h1 style="font-size:18px;color:#b45309">${opts.reminder ? 'Reminder: Growth approval required' : 'Growth approval required'}</h1>
      ${renderSection(sections[0])}
      <h2 style="font-size:15px;margin:24px 0 8px;color:#111">Proposed changes — before and after</h2>
      <table style="width:100%;border-collapse:collapse;font-size:13px">
        <thead><tr>
          <th style="${cell};background:#f5f5f4">Element / file</th>
          <th style="${cell};background:#f5f5f4">Before (current)</th>
          <th style="${cell};background:#fef3c7">After (proposed)</th>
        </tr></thead>
        <tbody>
          ${changes
            .map(
              (c) => `<tr>
                <td style="${cell}"><strong>${escapeHtml(c.label)}</strong><br><span style="font-size:12px;color:#57534e">${escapeHtml(c.file)}</span></td>
                <td style="${cell}">${escapeHtml(c.before)}</td>
                <td style="${cell};background:#fffbeb">${escapeHtml(c.after)}</td>
              </tr>`,
            )
            .join('')}
        </tbody>
      </table>
      ${sections.slice(1).map(renderSection).join('')}
      <h2 style="font-size:15px;margin:24px 0 8px;color:#111">Links</h2>
      <ul>${links
        .map(
          ([label, url]) =>
            `<li><a href="${escapeAttr(url)}" style="color:#92400e">${escapeHtml(label)}</a></li>`,
        )
        .join('')}</ul>
      <p style="margin:20px 0 8px"><a href="${escapeAttr(opts.approveUrl)}" style="display:inline-block;background:#f59e0b;color:#111;padding:12px 16px;font-weight:700;text-decoration:none">Open Approve card</a></p>
      <p style="margin:8px 0"><a href="${escapeAttr(opts.rejectUrl)}" style="color:#555">Open Hold / Reject card</a></p>
      <p style="color:#666;font-size:12px">GET is side-effect-free. Only POST consumes the single-use nonce.</p>
    </div>
  `;

  return { subject: growthHitlSubject(s, opts.reminder), text, html };
}

export async function sendGrowthHitlEmail(opts: {
  state: GrowthExperimentState;
  approveUrl: string;
  rejectUrl: string;
  reminder?: boolean;
}): Promise<{ id?: string; error?: string; to?: string; from?: string }> {
  const to = hitlTo();
  const from = hitlFrom();

  if (opts.state.source === 'synthetic_dry_run') {
    return { error: 'synthetic_dry_run_does_not_page_ceo', to, from };
  }
  const aligned = verifyGrowthAlignment(opts.state);
  if (!aligned.ok) return { error: `approval_email_blocked:${aligned.detail}`, to, from };
  if (opts.state.gate_version !== 2) {
    return { error: 'approval_email_blocked:legacy_experiment', to, from };
  }
  const gates = requirePreviousGrowthGates(opts.state.step_gates, 'approval_email', { live: true });
  if (!gates.ok) return { error: `approval_email_blocked:${gates.detail}`, to, from };

  try {
    const rendered = renderGrowthHitlEmail(opts);
    const { data, error } = await getResend().emails.send({
      from,
      to,
      subject: rendered.subject,
      text: rendered.text,
      html: rendered.html,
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
    if (!data?.id) return { error: 'email_provider_returned_no_id', to, from };
    return { id: data.id, to, from };
  } catch (e) {
    return {
      error: e instanceof Error ? e.message : 'send_failed',
      to,
      from,
    };
  }
}
