import { NextResponse } from 'next/server';
import { verifyVercelCron } from '@/lib/cron/verify-vercel-cron';
import { runGrowthEvalTick } from '@/lib/agentic-ops/growth/pipeline';
import { getGrowthExperiment } from '@/lib/agentic-ops/growth/ledger';
import { createHitlTokenPairForJti } from '@/lib/agentic-ops/hitl-token';

export const runtime = 'nodejs';
export const maxDuration = 120;

/**
 * Growth harness dry-run — CRON auth.
 * Synthetic signal → gates → HITL_AWAITING. No prod merge.
 */
export async function POST(request: Request) {
  const auth = verifyVercelCron(request);
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  try {
    const body = (await request.json().catch(() => ({}))) as {
      include_tokens?: boolean;
      surface?: 'open' | 'pocket';
    };

    const result = await runGrowthEvalTick({
      dryRun: true,
      forceSeed: true,
      fixtureTelemetry: true,
    });

    const exp = result.experiment;
    let tokens:
      | { approveUrl: string; rejectUrl: string; jti: string }
      | undefined;

    if (
      body.include_tokens &&
      exp?.hitl_jti &&
      exp.patch_commit_sha &&
      exp.stage === 'HITL_AWAITING'
    ) {
      const origin =
        process.env.NEXT_PUBLIC_APP_URL?.replace(/\/$/, '') ||
        'https://www.pocketportfolio.app';
      const pair = createHitlTokenPairForJti({
        incident_id: exp.experiment_id,
        patch_commit_sha: exp.patch_commit_sha,
        preview_deployment_id: exp.preview_url || 'growth-dry',
        jti: exp.hitl_jti,
      });
      tokens = {
        jti: pair.jti,
        approveUrl: `${origin}/api/agentic-ops/growth-hitl?token=${encodeURIComponent(pair.approveToken)}`,
        rejectUrl: `${origin}/api/agentic-ops/growth-hitl?token=${encodeURIComponent(pair.rejectToken)}`,
      };
    }

    const live = exp?.experiment_id
      ? await getGrowthExperiment(exp.experiment_id)
      : null;

    return NextResponse.json({
      ok: result.ok,
      detail: result.detail,
      experiment_id: live?.experiment_id ?? exp?.experiment_id ?? null,
      stage: live?.stage ?? exp?.stage ?? null,
      hitl_status: live?.hitl_status ?? null,
      surface: live?.surface ?? null,
      target_path: live?.target_path ?? null,
      parameter_class: live?.parameter_class ?? null,
      brief_lines: live?.brief_lines ?? [],
      gates: live?.gates ?? null,
      tokens,
      note: 'GET is view-only. POST Approve consumes nonce. Auto-merge OFF. No prod write on dry-run.',
      requested_surface: body.surface ?? null,
    });
  } catch (e) {
    const message = e instanceof Error ? e.message : 'growth_dry_run_failed';
    console.error('[growth-dry-run]', message);
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}
