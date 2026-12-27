import { NextResponse } from 'next/server';
import { verifyVercelCron } from '@/lib/cron/verify-vercel-cron';
import { runGrowthIntegrity } from '@/lib/agentic-ops/growth/integrity';
import { runGrowthMaintenance } from '@/lib/agentic-ops/growth/loop';
import { runGrowthEvalTick } from '@/lib/agentic-ops/growth/pipeline';
import { writeGrowthTickHeartbeat } from '@/lib/agentic-ops/growth/heartbeat';
import { sendGrowthOpsAlert } from '@/lib/agentic-ops/growth/ops-alert';

export const runtime = 'nodejs';
export const maxDuration = 300;

/**
 * Growth Engineer Harness — 6h telemetry evaluator.
 * Maintenance first (repair false locks, 72h/7d readouts, HITL remind/expire),
 * then one live experiment. HITL briefs → ceo@ (cap 2/day).
 * Every tick writes a heartbeat. Failures page ai@, not ceo@.
 */
export async function GET(request: Request) {
  const auth = verifyVercelCron(request);
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  const started = new Date().toISOString();

  try {
    const maintenance = await runGrowthMaintenance();
    const integrity = await runGrowthIntegrity({ liveTelemetry: true });
    if (!integrity.ok) {
      await writeGrowthTickHeartbeat({
        at: started,
        ok: false,
        http_status: 503,
        detail: 'integrity_fail',
        integrity_status: integrity.status,
        experiment_id: null,
        maintenance,
      });
      await sendGrowthOpsAlert({
        subject: '[Growth harness] integrity FAIL — eval refused',
        lines: [
          `Integrity status: ${integrity.status}`,
          `Failed: ${integrity.failed.join(', ') || 'none'}`,
          'Eval tick refused. CEO was not paged.',
        ],
      });
      return NextResponse.json(
        {
          ok: false,
          detail: 'integrity_fail',
          integrity: {
            status: integrity.status,
            failed: integrity.failed,
            degraded: integrity.degraded,
          },
          experiment_id: null,
          maintenance,
          tick_limit: 0,
        },
        { status: 503 },
      );
    }

    const result = await runGrowthEvalTick({
      dryRun: false,
      forceSeed: false,
      fixtureTelemetry: process.env.GROWTH_TELEMETRY_FIXTURE === '1',
    });

    await writeGrowthTickHeartbeat({
      at: started,
      ok: result.ok,
      http_status: 200,
      detail: result.detail,
      integrity_status: integrity.status,
      experiment_id: result.experiment?.experiment_id ?? null,
      maintenance,
    });

    return NextResponse.json({
      ok: result.ok,
      detail: result.detail,
      experiment_id: result.experiment?.experiment_id ?? null,
      stage: result.experiment?.stage ?? null,
      target_path: result.experiment?.target_path ?? null,
      preview_url: result.experiment?.preview_url ?? null,
      patch_commit_sha: result.experiment?.patch_commit_sha ?? null,
      maintenance,
      integrity: {
        status: integrity.status,
        failed: integrity.failed,
        degraded: integrity.degraded,
      },
      tick_limit: 1,
    });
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
      lines: [
        `Error: ${message}`,
        'Eval tick crashed. CEO was not paged.',
      ],
    });
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}
