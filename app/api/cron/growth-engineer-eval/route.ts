import { NextResponse } from 'next/server';
import { verifyVercelCron } from '@/lib/cron/verify-vercel-cron';
import { runGrowthEvalTick } from '@/lib/agentic-ops/growth/pipeline';

export const runtime = 'nodejs';
export const maxDuration = 120;

/**
 * Growth Engineer Harness — 6h telemetry evaluator.
 * One experiment per tick. HITL briefs → ceo@ (cap 2/day).
 */
export async function GET(request: Request) {
  const auth = verifyVercelCron(request);
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  try {
    const forceSeed = process.env.GROWTH_FORCE_SEED === '1';
    const result = await runGrowthEvalTick({
      dryRun: false,
      forceSeed,
      fixtureTelemetry: forceSeed,
    });

    return NextResponse.json({
      ok: result.ok,
      detail: result.detail,
      experiment_id: result.experiment?.experiment_id ?? null,
      stage: result.experiment?.stage ?? null,
      tick_limit: 1,
    });
  } catch (e) {
    const message = e instanceof Error ? e.message : 'growth_eval_failed';
    console.error('[cron/growth-engineer-eval]', message);
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}
