import { NextResponse } from 'next/server';
import { verifyGitHubWebhookSignature } from '@/lib/agentic-ops/github-webhook';
import { wakeHitlFromDeploymentStatusPayload } from '@/lib/agentic-ops/deployment-status-wake';

export const runtime = 'nodejs';
export const maxDuration = 60;

/**
 * GitHub deployment_status → wake HITL on Preview Ready (design contract).
 * Vercel often sets deployment.ref to the commit SHA — we resolve sec/* from that SHA.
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

  const woken = await wakeHitlFromDeploymentStatusPayload(payload);
  return NextResponse.json(
    {
      ok: true,
      ignored: woken.ignored ?? null,
      branch: woken.branch ?? null,
      resolve: woken.resolve ?? null,
      incident_id: woken.result?.incident_id ?? null,
      stage: woken.result?.stage ?? null,
    },
    { status: 202 }
  );
}
