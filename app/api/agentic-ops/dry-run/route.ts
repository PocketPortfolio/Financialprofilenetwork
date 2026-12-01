import { randomUUID } from 'crypto';
import { NextResponse } from 'next/server';
import { verifyVercelCron } from '@/lib/cron/verify-vercel-cron';
import { ingestAndStartPipeline } from '@/lib/agentic-ops/pipeline';
import { onPreviewDeploymentStatus } from '@/lib/agentic-ops/pipeline';
import { transitionStage, getIncident } from '@/lib/agentic-ops/state-ledger';

export const runtime = 'nodejs';
export const maxDuration = 60;

/**
 * Wave D — synthetic Moderate dry-run (auth: CRON_SECRET).
 * Does not touch production merge (AGENTIC_OPS_ALLOW_AUTO_MERGE still required).
 *
 * POST /api/agentic-ops/dry-run
 * Authorization: Bearer $CRON_SECRET
 */
export async function POST(request: Request) {
  const auth = verifyVercelCron(request);
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  try {
    const body = (await request.json().catch(() => ({}))) as {
      package?: string;
      skip_preview_simulate?: boolean;
    };

    const incident_id = `GHSA-dry-run-${randomUUID().slice(0, 8)}`;
    const { state, duplicate } = await ingestAndStartPipeline({
      incident_id,
      source_event: 'synthetic_dry_run',
      severity: 'moderate',
      package: body.package || 'example-prod-runtime-lib',
      advisory_url: 'https://github.com/advisories/GHSA-dry-run',
      github_delivery_id: `dry-run-${incident_id}`,
    });

    let afterPreview = state;
    if (!body.skip_preview_simulate && state.patch_branch) {
      // Simulate Eng patch commit + successful Vercel Preview (Wave D)
      const fakeSha = randomUUID().replace(/-/g, '').slice(0, 40);
      await transitionStage(state.incident_id, ['ENG_PATCH', 'INGESTED', 'CISO_TRIAGE'], {
        stage: 'ENG_PATCH',
        patch_attempts: 1,
        patch_commit_sha: fakeSha,
      });

      const woken = await onPreviewDeploymentStatus({
        branch: state.patch_branch,
        sha: fakeSha,
        deploymentId: `dry-preview-${incident_id}`,
        url: `https://sec-dry-run.vercel.app`,
        state: 'success',
        changedPaths: ['package.json', 'package-lock.json'],
      });
      afterPreview = woken ?? (await getIncident(incident_id)) ?? state;
    }

    return NextResponse.json({
      ok: true,
      duplicate,
      incident_id,
      stage: afterPreview.stage,
      hitl_status: afterPreview.hitl_status,
      brief_lines: afterPreview.brief_lines,
      patch_branch: afterPreview.patch_branch,
      note: 'Open HITL links from email if RESEND_API_KEY + HITL_SIGNING_SECRET configured; GET is view-only.',
    });
  } catch (e) {
    const message = e instanceof Error ? e.message : 'dry_run_failed';
    const stack = e instanceof Error ? e.stack?.split('\n').slice(0, 6) : undefined;
    console.error('[agentic-ops/dry-run]', message, stack);
    return NextResponse.json({ ok: false, error: message, stack }, { status: 500 });
  }
}
