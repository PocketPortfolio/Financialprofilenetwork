import { NextResponse } from 'next/server';
import { verifyVercelCron } from '@/lib/cron/verify-vercel-cron';
import { listDigestQueued } from '@/lib/agentic-ops/state-ledger';
import { sendHitlEmail } from '@/lib/agentic-ops/email-hitl';
import { createHitlTokenPair } from '@/lib/agentic-ops/hitl-token';
import { transitionStage } from '@/lib/agentic-ops/state-ledger';
import { buildBriefLines } from '@/lib/agentic-ops/ciso';

export const runtime = 'nodejs';
export const maxDuration = 60;

/**
 * Daily Dev-Only Moderate digest — single email batch to CEO (CMD1 alert fatigue).
 */
export async function GET(request: Request) {
  const auth = verifyVercelCron(request);
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  const queued = await listDigestQueued(30);
  if (!queued.length) {
    return NextResponse.json({ ok: true, sent: 0, message: 'no digest items' });
  }

  const origin =
    process.env.NEXT_PUBLIC_APP_URL?.replace(/\/$/, '') ||
    'https://www.pocketportfolio.app';

  // One digest email summarizing all; first item carries HITL for batch review note
  const summaryLines = queued.flatMap((s, i) => [
    `--- Item ${i + 1} ---`,
    ...buildBriefLines(s),
  ]);

  const primary = queued[0];
  const tokens = createHitlTokenPair({
    incident_id: primary.incident_id,
    patch_commit_sha: primary.patch_commit_sha || 'digest',
    preview_deployment_id: primary.ci_gates.preview_deployment_id || 'digest',
  });

  const send = await sendHitlEmail({
    state: {
      ...primary,
      severity: 'moderate',
      brief_lines: [
        `DEV-ONLY MODERATE DIGEST (${queued.length} items)`,
        ...summaryLines.slice(0, 40),
        '6. Review items in admin ledger; Approve link applies to first item only.',
      ],
    },
    approveUrl: `${origin}/api/agentic-ops/hitl?token=${encodeURIComponent(tokens.approveToken)}`,
    rejectUrl: `${origin}/api/agentic-ops/hitl?token=${encodeURIComponent(tokens.rejectToken)}`,
    priorityPhone: false,
  });

  for (const item of queued) {
    await transitionStage(item.incident_id, ['OPS_PREPROD', 'HELD', 'HITL_AWAITING', 'INGESTED'], {
      stage: item.stage === 'HELD' ? 'HELD' : 'HITL_AWAITING',
      hitl_status: 'AWAITING_ABBA_DECISION',
      hitl_jti: item.incident_id === primary.incident_id ? tokens.jti : item.hitl_jti,
    });
  }

  return NextResponse.json({
    ok: true,
    sent: 1,
    items: queued.length,
    email_id: send.id,
    email_error: send.error,
  });
}
