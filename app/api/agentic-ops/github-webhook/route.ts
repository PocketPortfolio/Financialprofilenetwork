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

  // Preview Ready must wake HITL immediately (contract) — never wait for cron.
  // Vercel often sets deployment.ref to the commit SHA; resolve sec/* before wake.
  if (eventName === 'deployment_status') {
    let payload: Record<string, unknown>;
    try {
      payload = JSON.parse(rawBody) as Record<string, unknown>;
    } catch {
      return NextResponse.json({ error: 'invalid_json' }, { status: 400 });
    }
    after(async () => {
      try {
        const { wakeHitlFromDeploymentStatusPayload } = await import(
          '@/lib/agentic-ops/deployment-status-wake'
        );
        const woken = await wakeHitlFromDeploymentStatusPayload(payload);
        if (woken.ignored) {
          console.warn('[agentic-ops/github-webhook] deployment_status_ignored', woken);
        }
      } catch (e) {
        console.error('[agentic-ops/github-webhook] deployment_status_wake_failed', e);
      }
    });
    return NextResponse.json(
      { ok: true, wake: 'deployment_status', ms: Date.now() - started },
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
