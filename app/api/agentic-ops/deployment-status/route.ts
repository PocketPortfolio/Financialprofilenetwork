import { NextResponse } from 'next/server';
import { verifyGitHubWebhookSignature } from '@/lib/agentic-ops/github-webhook';
import { onPreviewDeploymentStatus } from '@/lib/agentic-ops/pipeline';

export const runtime = 'nodejs';
export const maxDuration = 60;

/**
 * GitHub deployment_status (or Vercel Git integration equivalent) → wake CISO Verify + Ops Pre-Prod.
 * Same GITHUB_WEBHOOK_SECRET as security ingest, or dedicated DEPLOYMENT_STATUS_WEBHOOK_SECRET.
 */
export async function POST(request: Request) {
  const secret =
    process.env.DEPLOYMENT_STATUS_WEBHOOK_SECRET?.trim() ||
    process.env.GITHUB_WEBHOOK_SECRET?.trim();
  if (!secret) {
    return NextResponse.json({ error: 'webhook secret not configured' }, { status: 503 });
  }

  const rawBody = await request.text();
  const signature = request.headers.get('x-hub-signature-256');
  if (!verifyGitHubWebhookSignature(rawBody, signature, secret)) {
    return NextResponse.json({ error: 'invalid_signature' }, { status: 401 });
  }

  let payload: Record<string, unknown>;
  try {
    payload = JSON.parse(rawBody) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: 'invalid_json' }, { status: 400 });
  }

  const deployment = (payload.deployment ?? payload) as Record<string, unknown>;
  const deploymentStatus = (payload.deployment_status ?? payload) as Record<string, unknown>;
  const state = String(deploymentStatus.state ?? payload.state ?? '').toLowerCase();
  if (!['success', 'error', 'failure'].includes(state)) {
    return NextResponse.json({ ok: true, ignored: state }, { status: 202 });
  }

  const env = String(deployment.environment ?? deploymentStatus.environment ?? '');
  const ref = String(deployment.ref ?? payload.ref ?? '');
  const sha = String(deployment.sha ?? payload.sha ?? '');
  const deploymentPayload = (deployment.payload ?? {}) as Record<string, unknown>;
  const url = String(
    deploymentStatus.environment_url ?? deploymentPayload.url ?? payload.url ?? ''
  );
  const deploymentId = String(deployment.id ?? deploymentStatus.id ?? sha);

  // Only sec/* preview branches
  const branch = ref.replace(/^refs\/heads\//, '');
  if (!branch.startsWith('sec/') && !env.toLowerCase().includes('preview')) {
    // still allow if branch is sec/*
    if (!branch.startsWith('sec/')) {
      return NextResponse.json({ ok: true, ignored: 'non_sec_branch' }, { status: 202 });
    }
  }

  const result = await onPreviewDeploymentStatus({
    branch: branch.startsWith('sec/') ? branch : `sec/${branch}`,
    sha,
    deploymentId,
    url: url || `https://${branch}--preview.vercel.app`,
    state: state as 'success' | 'error' | 'failure',
    evidence: state === 'success' ? 'vercel_preview' : undefined,
  });

  return NextResponse.json(
    {
      ok: true,
      incident_id: result?.incident_id ?? null,
      stage: result?.stage ?? null,
    },
    { status: 202 }
  );
}
