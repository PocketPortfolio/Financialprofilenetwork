import { after, NextResponse } from 'next/server';
import { randomUUID } from 'crypto';
import {
  normalizeGitHubSecurityPayload,
  verifyGitHubWebhookSignature,
} from '@/lib/agentic-ops/github-webhook';
import { runTriageStage } from '@/lib/agentic-ops/pipeline';
import { ingestIncidentIdempotent } from '@/lib/agentic-ops/state-ledger';
import { createInitialState } from '@/lib/agentic-ops/types';

export const runtime = 'nodejs';
export const maxDuration = 60;

/**
 * GitHub security webhook ingest (H2): verify + write INGESTED + 202 fast.
 * Eng patch / npm MUST NOT run in-request — Vercel sandbox + flood = 500s.
 * Triage continues via after().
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

  if (eventName === 'ping') {
    return NextResponse.json(
      { ok: true, ignored: eventName, ms: Date.now() - started },
      { status: 202 }
    );
  }

  // Preview Ready must wake HITL — do not drop deployment_status on the security webhook URL.
  // (Dedicated /deployment-status route remains; many repos only wire one webhook endpoint.)
  if (eventName === 'deployment_status') {
    const { onPreviewDeploymentStatus } = await import('@/lib/agentic-ops/pipeline');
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
      return NextResponse.json({ ok: true, ignored: state, ms: Date.now() - started }, { status: 202 });
    }
    const ref = String(deployment.ref ?? payload.ref ?? '');
    const branch = ref.replace(/^refs\/heads\//, '');
    if (!branch.startsWith('sec/')) {
      return NextResponse.json(
        { ok: true, ignored: 'non_sec_branch', ms: Date.now() - started },
        { status: 202 }
      );
    }
    const sha = String(deployment.sha ?? payload.sha ?? '');
    const deploymentPayload = (deployment.payload ?? {}) as Record<string, unknown>;
    const url = String(
      deploymentStatus.environment_url ?? deploymentPayload.url ?? payload.url ?? ''
    );
    const deploymentId = String(deployment.id ?? deploymentStatus.id ?? sha);
    after(async () => {
      try {
        await onPreviewDeploymentStatus({
          branch,
          sha,
          deploymentId,
          url: url || `https://www.pocketportfolio.app/api/health`,
          state: state as 'success' | 'error' | 'failure',
          evidence: state === 'success' ? 'vercel_preview' : undefined,
        });
      } catch (e) {
        console.error('[agentic-ops/github-webhook] deployment_status_wake_failed', e);
      }
    });
    return NextResponse.json(
      { ok: true, wake: 'deployment_status', branch, ms: Date.now() - started },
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

  const trace_id = randomUUID();
  const initial = createInitialState({
    incident_id: normalized.incident_id,
    source_event: normalized.source_event,
    severity: normalized.severity,
    package: normalized.package,
    advisory_url: normalized.advisory_url,
    github_delivery_id: deliveryId,
    trace_id,
  });

  const { state, duplicate } = await ingestIncidentIdempotent({
    deliveryId,
    state: initial,
  });

  if (!duplicate && state.stage === 'INGESTED') {
    after(async () => {
      try {
        await runTriageStage(state.incident_id);
      } catch (e) {
        console.error('[agentic-ops/github-webhook] triage_after_failed', e);
      }
    });
  }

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
