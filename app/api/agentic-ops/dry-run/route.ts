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
      /** Return one-time HITL tokens in JSON (CRON-auth only) for Platform E2E drills. */
      include_tokens?: boolean;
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
      // Use REAL sec/* branch HEAD (created in triage) — fake SHAs break TOCTOU on Approve.
      const { getBranchHeadSha } = await import('@/lib/agentic-ops/github-api');
      const realSha =
        (await getBranchHeadSha(state.patch_branch)) ||
        randomUUID().replace(/-/g, '').slice(0, 40);

      await transitionStage(state.incident_id, ['ENG_PATCH', 'INGESTED', 'CISO_TRIAGE'], {
        stage: 'ENG_PATCH',
        patch_attempts: 1,
        patch_commit_sha: realSha,
      });

      const woken = await onPreviewDeploymentStatus({
        branch: state.patch_branch,
        sha: realSha,
        deploymentId: `dry-preview-${incident_id}`,
        url: `https://sec-dry-run.vercel.app`,
        state: 'success',
        changedPaths: ['package.json', 'package-lock.json'],
        evidence: 'dry_run',
      });
      afterPreview = woken ?? (await getIncident(incident_id)) ?? state;
    }

    let tokens:
      | { approveUrl: string; rejectUrl: string; jti: string }
      | undefined;
    if (body.include_tokens && afterPreview.hitl_jti && afterPreview.patch_commit_sha) {
      // Re-sign using the SAME jti already stored on the incident (must match consumeHitlJti).
      const { createHitlTokenPairForJti } = await import('@/lib/agentic-ops/hitl-token');
      const origin =
        process.env.NEXT_PUBLIC_APP_URL?.replace(/\/$/, '') ||
        'https://www.pocketportfolio.app';
      const pair = createHitlTokenPairForJti({
        incident_id: afterPreview.incident_id,
        patch_commit_sha: afterPreview.patch_commit_sha,
        preview_deployment_id: afterPreview.ci_gates.preview_deployment_id || 'none',
        jti: afterPreview.hitl_jti,
      });
      tokens = {
        jti: pair.jti,
        approveUrl: `${origin}/api/agentic-ops/hitl?token=${encodeURIComponent(pair.approveToken)}`,
        rejectUrl: `${origin}/api/agentic-ops/hitl?token=${encodeURIComponent(pair.rejectToken)}`,
      };
    }

    return NextResponse.json({
      ok: true,
      duplicate,
      incident_id,
      stage: afterPreview.stage,
      hitl_status: afterPreview.hitl_status,
      brief_lines: afterPreview.brief_lines,
      patch_branch: afterPreview.patch_branch,
      patch_commit_sha: afterPreview.patch_commit_sha,
      tokens,
      note: 'GET is view-only. POST Approve consumes nonce. Auto-merge stays OFF until unlocked.',
    });
  } catch (e) {
    const message = e instanceof Error ? e.message : 'dry_run_failed';
    const stack = e instanceof Error ? e.stack?.split('\n').slice(0, 6) : undefined;
    console.error('[agentic-ops/dry-run]', message, stack);
    return NextResponse.json({ ok: false, error: message, stack }, { status: 500 });
  }
}
