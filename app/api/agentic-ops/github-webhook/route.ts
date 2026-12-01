import { NextResponse } from 'next/server';
import {
  normalizeGitHubSecurityPayload,
  verifyGitHubWebhookSignature,
} from '@/lib/agentic-ops/github-webhook';
import { ingestAndStartPipeline } from '@/lib/agentic-ops/pipeline';

export const runtime = 'nodejs';
export const maxDuration = 30;

/**
 * GitHub security webhook ingest (H2: verify + write INGESTED + 202 in <500ms).
 * Configure in GitHub → Settings → Webhooks:
 *   Payload URL: https://www.pocketportfolio.app/api/agentic-ops/github-webhook
 *   Content type: application/json
 *   Secret: GITHUB_WEBHOOK_SECRET
 *   Events: Dependabot alerts, Code scanning alerts, Secret scanning alerts
 */
export async function POST(request: Request) {
  const started = Date.now();
  const secret = process.env.GITHUB_WEBHOOK_SECRET?.trim();
  if (!secret) {
    return NextResponse.json({ error: 'GITHUB_WEBHOOK_SECRET not configured' }, { status: 503 });
  }

  const rawBody = await request.text();
  const signature = request.headers.get('x-hub-signature-256');
  if (!verifyGitHubWebhookSignature(rawBody, signature, secret)) {
    return NextResponse.json({ error: 'invalid_signature' }, { status: 401 });
  }

  const eventName = request.headers.get('x-github-event');
  const deliveryId = request.headers.get('x-github-delivery');

  // deployment_status is handled by a dedicated route
  if (eventName === 'deployment_status' || eventName === 'ping') {
    return NextResponse.json(
      { ok: true, ignored: eventName, ms: Date.now() - started },
      { status: 202 }
    );
  }

  let payload: Record<string, unknown>;
  try {
    payload = JSON.parse(rawBody) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: 'invalid_json' }, { status: 400 });
  }

  const normalized = normalizeGitHubSecurityPayload(eventName, payload);
  if (!normalized.should_process) {
    return NextResponse.json(
      {
        ok: true,
        skipped: true,
        reason: normalized.reason,
        incident_id: normalized.incident_id,
        ms: Date.now() - started,
      },
      { status: 202 }
    );
  }

  // Kick pipeline without awaiting full triage/email when possible — still await ingest for idempotency
  const resultPromise = ingestAndStartPipeline({
    incident_id: normalized.incident_id,
    source_event: normalized.source_event,
    severity: normalized.severity,
    package: normalized.package,
    advisory_url: normalized.advisory_url,
    github_delivery_id: deliveryId,
  });

  // Prefer returning quickly; if Firestore is slow we still await ingest (correctness > theatre)
  const { state, duplicate } = await resultPromise;

  return NextResponse.json(
    {
      ok: true,
      duplicate,
      incident_id: state.incident_id,
      stage: state.stage,
      ms: Date.now() - started,
    },
    { status: 202 }
  );
}
