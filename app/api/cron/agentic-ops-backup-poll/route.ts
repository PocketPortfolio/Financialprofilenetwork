import { NextResponse } from 'next/server';
import { verifyVercelCron } from '@/lib/cron/verify-vercel-cron';
import { pollOpenDependabotAlerts, redriveEngPatch } from '@/lib/agentic-ops/github-api';
import {
  isServerlessNpmStallError as isStall,
  selectNextEngPatchForCronTick,
} from '@/lib/agentic-ops/eval-integrity';
import {
  advanceEngPatchWithPreprodEvidence,
  ingestAndStartPipeline,
} from '@/lib/agentic-ops/pipeline';
import { remindStaleHitlIncidents, watchOpenSecurityPrs } from '@/lib/agentic-ops/hitl-remind';
import { remindStaleGrowthHitl, watchOpenGrowthPrs } from '@/lib/agentic-ops/growth/hitl-remind';
import { watchGrowthTickOrPage } from '@/lib/agentic-ops/growth/heartbeat';
import { getIncident, listIncidentsByStage, transitionStage } from '@/lib/agentic-ops/state-ledger';

export const runtime = 'nodejs';
export const maxDuration = 300;

/**
 * Backup advisory poll — never sole trigger for secrets/unpatchable criticals.
 * Owns Eng patch + pre-prod evidence (webhook must not npm on Vercel).
 * Integrity rule: CEO monitors HITL inbox — never GitHub Security as a babysit loop.
 */
export async function GET(request: Request) {
  const auth = verifyVercelCron(request);
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  // Cron is the Eng-patch worker (webhook must not npm on Vercel).
  process.env.AGENTIC_OPS_FORCE_INLINE_PATCH = '1';
  // Prefer Vercel Preview wake when token is present — inline gate + multi-pkg npm
  // caused FUNCTION_INVOCATION_TIMEOUT (504) and blocked HITL.
  const hasVercelToken = Boolean(
    process.env.VERCEL_TOKEN?.trim() || process.env.AGENTIC_OPS_VERCEL_TOKEN?.trim()
  );
  if (hasVercelToken) {
    delete process.env.AGENTIC_OPS_INLINE_GATE;
  } else if (!process.env.AGENTIC_OPS_INLINE_GATE) {
    process.env.AGENTIC_OPS_INLINE_GATE = '1';
  }

  const alerts = await pollOpenDependabotAlerts();
  const results: Array<{ incident_id: string; status: string }> = [];

  // Ingest only — do not run full triage+patch for every new alert in this request.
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

  // HARD LIMIT: one package per cron tick (npm alone can burn most of 300s).
  const stuckAll = await listIncidentsByStage('ENG_PATCH', 120);
  const byPkg = new Map<string, (typeof stuckAll)[number]>();
  for (const incident of stuckAll) {
    if (incident.source_event === 'synthetic_dry_run') continue;
    if (String(incident.error || '').startsWith('superseded_by:')) continue;
    const pkg = (incident.package || incident.incident_id).toLowerCase();
    const prev = byPkg.get(pkg);
    if (!prev) {
      byPkg.set(pkg, incident);
      continue;
    }
    const prevStall = isStall(prev.error);
    const nextStall = isStall(incident.error);
    if (nextStall && !prevStall) {
      byPkg.set(pkg, incident);
      continue;
    }
    const rank = (s: string) =>
      s === 'critical' ? 3 : s === 'high' ? 2 : s === 'moderate' ? 1 : 0;
    if (rank(incident.severity) > rank(prev.severity)) {
      byPkg.set(pkg, incident);
      continue;
    }
    if (!prev.patch_commit_sha && incident.patch_commit_sha) {
      byPkg.set(pkg, incident);
    }
  }

  // Prefer packages already patched and waiting for Preview/HITL evidence before
  // starting a new npm bump (otherwise Ready previews never get re-polled).
  const next = selectNextEngPatchForCronTick([...byPkg.values()]);
  const stuck = next ? [next] : [];

  const redrives: Array<{ incident_id: string; detail: string; stage?: string }> = [];
  const superseded: Array<{ incident_id: string; by: string }> = [];

  for (const incident of stuck) {
    process.env.AGENTIC_OPS_FORCE_INLINE_PATCH = '1';
    let current = incident;
    const patched = await redriveEngPatch(current);
    redrives.push({
      incident_id: current.incident_id,
      detail: patched.detail,
    });
    if (!patched.ok) {
      await transitionStage(current.incident_id, ['ENG_PATCH'], {
        stage: 'ENG_PATCH',
        error: `eng_patch:${patched.detail}`,
      });
    }
    if (patched.commitSha) {
      await transitionStage(current.incident_id, ['ENG_PATCH'], {
        stage: 'ENG_PATCH',
        patch_commit_sha: patched.commitSha,
        error: null,
        patch_attempts: (current.patch_attempts || 0) + 1,
      });
    }
    const refreshed = await getIncident(current.incident_id);
    if (!refreshed?.patch_commit_sha) continue;
    current = refreshed;

    const advanced = await advanceEngPatchWithPreprodEvidence(current);
    redrives.push({
      incident_id: current.incident_id,
      detail: advanced?.error || advanced?.ci_gates?.gate_evidence || 'advanced',
      stage: advanced?.stage,
    });

    // When primary reaches HITL, park same-package siblings — one Approve covers the pin.
    if (advanced?.stage === 'HITL_AWAITING' && advanced.package) {
      const pkg = advanced.package.toLowerCase();
      for (const sibling of stuckAll) {
        if (sibling.incident_id === advanced.incident_id) continue;
        if ((sibling.package || '').toLowerCase() !== pkg) continue;
        if (sibling.stage !== 'ENG_PATCH') continue;
        await transitionStage(sibling.incident_id, ['ENG_PATCH'], {
          stage: 'ENG_PATCH',
          error: `superseded_by:${advanced.incident_id}:awaiting_hitl`,
          patch_commit_sha: advanced.patch_commit_sha,
          patch_branch: advanced.patch_branch,
        });
        superseded.push({ incident_id: sibling.incident_id, by: advanced.incident_id });
      }
    }
  }

  // Dead-end fix: expired unused links, or Approve-without-ship, while sec/* PR stays open.
  const hitlReminders = await remindStaleHitlIncidents();
  const growthHitlReminders = await remindStaleGrowthHitl();
  const securityPrWatch = await watchOpenSecurityPrs();
  const growthPrWatch = await watchOpenGrowthPrs();
  const growthTickWatch = await watchGrowthTickOrPage();

  return NextResponse.json({
    ok: true,
    polled: alerts.length,
    results,
    redrives,
    superseded,
    hitl_reminders: hitlReminders,
    growth_hitl_reminders: growthHitlReminders,
    security_pr_watch: securityPrWatch,
    growth_pr_watch: growthPrWatch,
    growth_tick_watch: growthTickWatch,
    tick_limit: 1,
    vercel_preview_path: hasVercelToken,
  });
}
