import { NextResponse } from 'next/server';
import { verifyVercelCron } from '@/lib/cron/verify-vercel-cron';
import { runGrowthEvalTick } from '@/lib/agentic-ops/growth/pipeline';
import { writeGrowthTickHeartbeat } from '@/lib/agentic-ops/growth/heartbeat';
import { sendGrowthOpsAlert } from '@/lib/agentic-ops/growth/ops-alert';

export const runtime = 'nodejs';
export const maxDuration = 300;

/**
 * Growth Engineer Harness — 6h telemetry evaluator.
 * The pipeline runs maintenance, integrity, and every experiment step in order.
 * A failed step stops the chain. Failures page ai@, not ceo@.
 */
export async function GET(request: Request) {
  const auth = verifyVercelCron(request);
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  const started = new Date().toISOString();

  try {
    const result = await runGrowthEvalTick({
      dryRun: false,
      forceSeed: false,
      fixtureTelemetry: process.env.GROWTH_TELEMETRY_FIXTURE === '1',
    });

    const httpStatus = result.ok ? 200 : 503;
    const heartbeat = await writeGrowthTickHeartbeat({
      at: started,
      ok: result.ok,
      http_status: httpStatus,
      detail: result.detail,
      integrity_status: result.integrity?.status ?? null,
      experiment_id: result.experiment?.experiment_id ?? null,
      maintenance: result.maintenance ?? null,
      step_gates: result.step_gates,
    });

    if (!heartbeat.ok) {
      await sendGrowthOpsAlert({
        subject: '[Growth harness] heartbeat write failed',
        lines: [`Detail: ${heartbeat.detail}`, `Tick result: ${result.detail}`],
      });
      return NextResponse.json(
        { ok: false, detail: `heartbeat_write_failed:${heartbeat.detail}`, tick_detail: result.detail },
        { status: 503 },
      );
    }

    return NextResponse.json(
      {
        ok: result.ok,
        detail: result.detail,
        experiment_id: result.experiment?.experiment_id ?? null,
        stage: result.experiment?.stage ?? null,
        target_path: result.experiment?.target_path ?? null,
        preview_url: result.experiment?.preview_url ?? null,
        patch_commit_sha: result.experiment?.patch_commit_sha ?? null,
        maintenance: result.maintenance ?? null,
        step_gates: result.step_gates,
        integrity: result.integrity
          ? {
              status: result.integrity.status,
              failed: result.integrity.failed,
              degraded: result.integrity.degraded,
            }
          : null,
        tick_limit: 1,
      },
      { status: httpStatus },
    );
  } catch (e) {
    const message = e instanceof Error ? e.message : 'growth_eval_failed';
    console.error('[cron/growth-engineer-eval]', message);
    await writeGrowthTickHeartbeat({
      at: started,
      ok: false,
      http_status: 500,
      detail: message,
    });
    await sendGrowthOpsAlert({
      subject: '[Growth harness] eval cron 500',
      lines: [`Error: ${message}`, 'Eval tick crashed. CEO was not paged.'],
    });
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}
