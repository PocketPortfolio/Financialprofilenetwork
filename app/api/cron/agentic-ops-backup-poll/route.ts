import { NextResponse } from 'next/server';
import { verifyVercelCron } from '@/lib/cron/verify-vercel-cron';
import { pollOpenDependabotAlerts, redriveEngPatch } from '@/lib/agentic-ops/github-api';
import {
  advanceEngPatchWithPreprodEvidence,
  ingestAndStartPipeline,
} from '@/lib/agentic-ops/pipeline';
import { getIncident, listIncidentsByStage } from '@/lib/agentic-ops/state-ledger';

export const runtime = 'nodejs';
export const maxDuration = 300;

/**
 * Backup advisory poll — never sole trigger for secrets/unpatchable criticals.
 * Also redrives ENG_PATCH and advances pre-prod evidence (Preview / security-gate).
 */
export async function GET(request: Request) {
  const auth = verifyVercelCron(request);
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  // Prefer inline gate on cron when Preview API token is absent
  if (!process.env.AGENTIC_OPS_INLINE_GATE) {
    process.env.AGENTIC_OPS_INLINE_GATE = '1';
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

  const stuck = await listIncidentsByStage('ENG_PATCH', 20);
  const redrives: Array<{ incident_id: string; detail: string; stage?: string }> = [];

  for (const incident of stuck) {
    let current = incident;
    if (!current.patch_commit_sha) {
      const patched = await redriveEngPatch(current);
      redrives.push({
        incident_id: current.incident_id,
        detail: patched.detail,
      });
      if (!patched.commitSha) continue;
      const refreshed = await getIncident(current.incident_id);
      if (!refreshed) continue;
      current = refreshed;
    }

    const advanced = await advanceEngPatchWithPreprodEvidence(current);
    redrives.push({
      incident_id: current.incident_id,
      detail: advanced?.error || advanced?.ci_gates?.gate_evidence || 'advanced',
      stage: advanced?.stage,
    });
  }

  return NextResponse.json({
    ok: true,
    polled: alerts.length,
    results,
    redrives,
  });
}
