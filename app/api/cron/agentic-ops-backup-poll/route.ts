import { NextResponse } from 'next/server';
import { verifyVercelCron } from '@/lib/cron/verify-vercel-cron';
import { pollOpenDependabotAlerts } from '@/lib/agentic-ops/github-api';
import { ingestAndStartPipeline } from '@/lib/agentic-ops/pipeline';
import { getIncident } from '@/lib/agentic-ops/state-ledger';

export const runtime = 'nodejs';
export const maxDuration = 60;

/**
 * Backup advisory poll — never sole trigger for secrets/unpatchable criticals.
 * Idempotent via incident_id ledger.
 */
export async function GET(request: Request) {
  const auth = verifyVercelCron(request);
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  const alerts = await pollOpenDependabotAlerts();
  const results: Array<{ incident_id: string; status: string }> = [];

  for (const alert of alerts) {
    const existing = await getIncident(alert.incident_id);
    if (existing && existing.stage !== 'FAILED') {
      results.push({ incident_id: alert.incident_id, status: `exists:${existing.stage}` });
      continue;
    }
    const { state, duplicate } = await ingestAndStartPipeline({
      incident_id: alert.incident_id,
      source_event: 'dependabot_alert',
      severity: alert.severity,
      package: alert.package,
      advisory_url: alert.advisory_url,
      github_delivery_id: `cron-poll-${alert.incident_id}`,
    });
    results.push({
      incident_id: state.incident_id,
      status: duplicate ? `duplicate:${state.stage}` : state.stage,
    });
  }

  return NextResponse.json({ ok: true, polled: alerts.length, results });
}
