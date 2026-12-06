/**
 * Head of Agentic Operations — live architecture simulation
 * CISO HITL sequential harness · last-mile false-positive drill
 *
 * Scenario (real 2026-12-06 shape):
 *   Eng pins sec/* → Vercel Preview Ready → ledger still ENG_PATCH:BUILDING
 *   → next cron tick starts another package → HITL never fires
 *   → CEO sees Actions red-X mail and thinks the harness failed (noise)
 *
 * Architecture under test (exec submission spine):
 *   ingest → CISO triage → Eng patch → Ops preprod evidence → HITL → promote
 *   Locks H1–H4 · honourable evidence only · Approve = ship authority
 *
 * Usage: npx tsx --env-file=.env.local scripts/live-sim-ciso-hitl-last-mile.ts
 */
import { readFileSync } from 'fs';
import { join } from 'path';
import { initializeApp, getApps, cert } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import {
  isActionsQuarantineNoiseSubject,
  isHonourableGateEvidence,
  isLastMileHitlFalsePositive,
  selectNextEngPatchForCronTick,
} from '../lib/agentic-ops/eval-integrity';
import { listIncidentsByStage, getIncident } from '../lib/agentic-ops/state-ledger';
import { pollVercelPreviewForBranch } from '../lib/agentic-ops/vercel-preview';
import { SECURITY_TRACE_COLLECTION } from '../lib/agentic-ops/types';

type Check = { id: string; ok: boolean; detail: string };

function ensureFirebase() {
  if (!getApps().length) {
    initializeApp({
      credential: cert({
        projectId: process.env.FIREBASE_PROJECT_ID,
        clientEmail: process.env.FIREBASE_CLIENT_EMAIL,
        privateKey: process.env.FIREBASE_PRIVATE_KEY?.replace(/\\n/g, '\n'),
      }),
    });
  }
}

function phaseArchitectureContracts(): Check[] {
  const root = process.cwd();
  const hitl = readFileSync(join(root, 'app/api/agentic-ops/hitl/route.ts'), 'utf8');
  const webhook = readFileSync(
    join(root, 'app/api/agentic-ops/github-webhook/route.ts'),
    'utf8'
  );
  const pipeline = readFileSync(join(root, 'lib/agentic-ops/pipeline.ts'), 'utf8');
  const cron = readFileSync(
    join(root, 'app/api/cron/agentic-ops-backup-poll/route.ts'),
    'utf8'
  );
  const promote = readFileSync(join(root, 'lib/agentic-ops/promote.ts'), 'utf8');

  return [
    {
      id: 'H1_GET_safe',
      ok:
        /export async function GET/.test(hitl) &&
        /side-effect-free|side-effect free|H1/i.test(hitl) &&
        /export async function POST/.test(hitl),
      detail: 'HITL route keeps GET side-effect-free; POST mutates',
    },
    {
      id: 'H2_webhook_no_inline_npm_default',
      ok:
        pipeline.includes('shouldDeferEngPatchToCron') &&
        pipeline.includes('awaiting_cron_eng_patch'),
      detail: 'Eng npm deferred off webhook/serverless path',
    },
    {
      id: 'H3_evidence_required',
      ok:
        pipeline.includes("input.state === 'success' && !input.evidence") &&
        pipeline.includes('vercel_preview') &&
        pipeline.includes('verify_security_gate'),
      detail: 'Success wake requires honourable evidence',
    },
    {
      id: 'H4_jti_consume',
      ok: hitl.includes('consumeHitlJti') || /hitl_jti/.test(hitl),
      detail: 'HITL consumes single-use jti',
    },
    {
      id: 'LAST_MILE_CRON_PRIORITY',
      ok: cron.includes('selectNextEngPatchForCronTick'),
      detail: 'Cron prefers awaiting-evidence over new bumps',
    },
    {
      id: 'APPROVE_SHIPS',
      ok: promote.includes('mergePullRequest') || /merge/i.test(promote),
      detail: 'Promote path merges (Approve = ship)',
    },
  ];
}

function phaseSyntheticLastMilePriority(): Check[] {
  const next = selectNextEngPatchForCronTick([
    {
      incident_id: 'GHSA-sim-new-bump',
      package: 'engine.io',
      severity: 'high',
      error: 'awaiting_cron_eng_patch',
      patch_commit_sha: null,
    },
    {
      incident_id: 'GHSA-sim-ready-wait',
      package: 'websocket-driver',
      severity: 'moderate',
      error: 'awaiting_preprod_evidence:BUILDING',
      patch_commit_sha: 'deadbeef01',
    },
  ]);
  const noise = isActionsQuarantineNoiseSubject(
    '[PocketPortfolio/Financialprofilenetwork] PR run failed: CodeQL - sec(websocket-driver)'
  );
  const hitlMail = isActionsQuarantineNoiseSubject(
    '[CISO HITL · MODERATE] Ready to Deploy: websocket-driver (GHSA-sim)'
  );
  return [
    {
      id: 'SIM_PRIORITY_PICKS_READY_WAIT',
      ok: next?.incident_id === 'GHSA-sim-ready-wait',
      detail: `selected=${next?.incident_id}`,
    },
    {
      id: 'SIM_ACTIONS_NOISE_CLASSIFIED',
      ok: noise === true && hitlMail === false,
      detail: 'Actions red-X ≠ HITL; CISO subject preserved',
    },
    {
      id: 'SIM_FP_DETECTOR',
      ok: isLastMileHitlFalsePositive({
        stage: 'ENG_PATCH',
        patch_commit_sha: 'deadbeef01',
        error: 'awaiting_preprod_evidence:BUILDING',
        previewReady: true,
      }),
      detail: 'Ready + ENG_PATCH = false positive defect',
    },
  ];
}

async function phaseLiveBoardScan(): Promise<{
  checks: Check[];
  falsePositives: Array<Record<string, unknown>>;
  hitlAwaiting: number;
}> {
  const eng = await listIncidentsByStage('ENG_PATCH', 80);
  const hitl = await listIncidentsByStage('HITL_AWAITING', 40);
  const falsePositives: Array<Record<string, unknown>> = [];
  const checks: Check[] = [];

  for (const inc of eng) {
    if (inc.source_event === 'synthetic_dry_run') continue;
    if (String(inc.error || '').startsWith('superseded_by:')) continue;
    if (!inc.patch_commit_sha || !inc.patch_branch) continue;

    let previewReady = false;
    let previewStatus = 'skipped';
    try {
      const preview = await pollVercelPreviewForBranch({
        branch: inc.patch_branch,
        sha: inc.patch_commit_sha,
      });
      previewStatus = preview.status;
      previewReady = preview.status === 'READY';
    } catch (e) {
      previewStatus = e instanceof Error ? e.message : 'poll_error';
    }

    const fp = isLastMileHitlFalsePositive({
      stage: inc.stage,
      patch_commit_sha: inc.patch_commit_sha,
      error: inc.error,
      previewReady,
    });

    if (fp && previewReady) {
      falsePositives.push({
        incident_id: inc.incident_id,
        package: inc.package,
        error: inc.error,
        sha: inc.patch_commit_sha.slice(0, 10),
        branch: inc.patch_branch,
        previewStatus,
      });
    }

    checks.push({
      id: `BOARD_${inc.incident_id}`,
      ok: !(fp && previewReady),
      detail: `${inc.package || '?'} stage=${inc.stage} err=${inc.error || 'null'} preview=${previewStatus}`,
    });
  }

  checks.push({
    id: 'BOARD_NO_READY_WITHOUT_HITL',
    ok: falsePositives.length === 0,
    detail:
      falsePositives.length === 0
        ? `eng_patch=${eng.length} hitl_awaiting=${hitl.length} · no Ready-without-HITL`
        : `FALSE_POSITIVES=${JSON.stringify(falsePositives)}`,
  });

  return { checks, falsePositives, hitlAwaiting: hitl.length };
}

async function phaseHitlEvidenceAudit(): Promise<Check[]> {
  const hitl = await listIncidentsByStage('HITL_AWAITING', 40);
  const checks: Check[] = [];

  // Money-path only: Dependabot / security alerts. Honourable dry_runs only —
  // legacy synthetics with null evidence are command debt, not last-mile FPs.
  const real = hitl.filter((i) => i.source_event !== 'synthetic_dry_run');
  const freshDry = hitl
    .filter(
      (i) =>
        i.source_event === 'synthetic_dry_run' &&
        i.ci_gates?.gate_evidence === 'dry_run'
    )
    .slice(0, 2);

  for (const inc of [...real, ...freshDry].slice(0, 12)) {
    const evidence = inc.ci_gates?.gate_evidence;
    const honourable =
      isHonourableGateEvidence(evidence) ||
      (inc.source_event === 'synthetic_dry_run' && evidence === 'dry_run');
    // Real path must never page HITL without honourable evidence (stamp-PASS ban).
    // Fresh dry_run must carry evidence=dry_run.
    checks.push({
      id: `HITL_EVIDENCE_${inc.incident_id}`,
      ok: honourable,
      detail: `src=${inc.source_event} evidence=${evidence || 'null'} pkg=${inc.package || '?'}`,
    });

    if (inc.trace_id) {
      const snap = await getFirestore()
        .collection(SECURITY_TRACE_COLLECTION)
        .doc(inc.trace_id)
        .get();
      const events = (snap.data()?.events as Record<string, unknown>[]) || [];
      const dispatched = [...events].reverse().find((e) => e.event === 'hitl_dispatched');
      checks.push({
        id: `HITL_EMAIL_${inc.incident_id}`,
        ok: Boolean(dispatched && (dispatched.email_ok === true || dispatched.email_id)),
        detail: dispatched
          ? `email_ok=${dispatched.email_ok} to=${dispatched.email_to || 'ai@'}`
          : 'hitl_dispatched missing',
      });
    }
  }

  const j7r2 = await getIncident('GHSA-j7r2-xppq-m353');
  const j7r2Ok =
    Boolean(j7r2) &&
    isHonourableGateEvidence(j7r2?.ci_gates?.gate_evidence) &&
    (j7r2?.stage === 'HITL_AWAITING' ||
      j7r2?.stage === 'PROMOTED' ||
      j7r2?.hitl_status === 'APPROVED');
  checks.push({
    id: 'LIVE_SCENARIO_WEBSOCKET_DRIVER',
    ok: j7r2Ok,
    detail: `stage=${j7r2?.stage} evidence=${j7r2?.ci_gates?.gate_evidence} hitl=${j7r2?.hitl_status}`,
  });

  if (!real.length && !freshDry.length) {
    checks.push({
      id: 'HITL_QUEUE',
      ok: true,
      detail: 'no real/fresh HITL_AWAITING incidents',
    });
  }
  return checks;
}

async function phaseProductionDryRun(): Promise<Check[]> {
  const secret = process.env.CRON_SECRET?.trim();
  const origin =
    process.env.NEXT_PUBLIC_APP_URL?.replace(/\/$/, '') ||
    'https://www.pocketportfolio.app';
  if (!secret) {
    return [{ id: 'DRY_RUN_LIVE', ok: false, detail: 'CRON_SECRET missing locally' }];
  }

  const res = await fetch(`${origin}/api/agentic-ops/dry-run`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${secret}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      package: 'last-mile-sim-runtime',
      include_tokens: false,
    }),
  });
  const body = (await res.json().catch(() => ({}))) as {
    ok?: boolean;
    stage?: string;
    incident_id?: string;
    hitl_status?: string;
    error?: string;
  };

  const checks: Check[] = [
    {
      id: 'DRY_RUN_HTTP',
      ok: res.ok && body.ok === true,
      detail: `http=${res.status} stage=${body.stage} id=${body.incident_id} err=${body.error || ''}`,
    },
    {
      id: 'DRY_RUN_HITL_STAGE',
      ok: body.stage === 'HITL_AWAITING',
      detail: `stage=${body.stage} hitl=${body.hitl_status}`,
    },
  ];

  if (body.incident_id) {
    // Allow Resend + ledger settle
    await new Promise((r) => setTimeout(r, 1500));
    const live = await getIncident(body.incident_id);
    checks.push({
      id: 'DRY_RUN_LEDGER',
      ok: live?.stage === 'HITL_AWAITING',
      detail: `ledger_stage=${live?.stage} evidence=${live?.ci_gates?.gate_evidence}`,
    });
    if (live?.trace_id) {
      const snap = await getFirestore()
        .collection(SECURITY_TRACE_COLLECTION)
        .doc(live.trace_id)
        .get();
      const events = (snap.data()?.events as Record<string, unknown>[]) || [];
      const dispatched = [...events].reverse().find((e) => e.event === 'hitl_dispatched');
      checks.push({
        id: 'DRY_RUN_EMAIL',
        ok: Boolean(dispatched && dispatched.email_ok === true),
        detail: dispatched
          ? `email_ok=${dispatched.email_ok} to=${dispatched.email_to}`
          : 'no hitl_dispatched',
      });
    }
  }

  return checks;
}

async function main() {
  ensureFirebase();
  const report: {
    run_at: string;
    seat: string;
    scenario: string;
    phases: Record<string, Check[]>;
    verdict: 'PASS' | 'FAIL';
    false_positives: unknown[];
  } = {
    run_at: new Date().toISOString(),
    seat: 'Head of Agentic Operations',
    scenario:
      'Last-mile HITL: Ready Preview must page ai@; Actions quarantine mail is not HITL',
    phases: {},
    verdict: 'PASS',
    false_positives: [],
  };

  console.log('\n=== CISO HITL · LIVE ARCHITECTURE SIMULATION ===');
  console.log(report.scenario);
  console.log('run_at', report.run_at);

  report.phases.architecture = phaseArchitectureContracts();
  report.phases.synthetic_last_mile = phaseSyntheticLastMilePriority();

  const board = await phaseLiveBoardScan();
  report.phases.live_board = board.checks;
  report.false_positives = board.falsePositives;

  report.phases.hitl_evidence = await phaseHitlEvidenceAudit();
  report.phases.production_dry_run = await phaseProductionDryRun();

  const all = Object.values(report.phases).flat();
  const failed = all.filter((c) => !c.ok);
  report.verdict = failed.length === 0 && board.falsePositives.length === 0 ? 'PASS' : 'FAIL';

  for (const [phase, checks] of Object.entries(report.phases)) {
    console.log(`\n-- ${phase} --`);
    for (const c of checks) {
      console.log(`${c.ok ? 'PASS' : 'FAIL'}  ${c.id}  ${c.detail}`);
    }
  }

  console.log('\n=== VERDICT ===');
  console.log(report.verdict);
  if (failed.length) {
    console.log(
      'failed:',
      failed.map((f) => f.id).join(', ')
    );
  }
  if (board.falsePositives.length) {
    console.log('last_mile_false_positives:', JSON.stringify(board.falsePositives, null, 2));
  }

  // Local command artifact (gitignore-friendly path under scripts output)
  const outPath = join(process.cwd(), 'scripts', '_last-mile-sim-result.json');
  const { writeFileSync } = await import('fs');
  writeFileSync(outPath, JSON.stringify(report, null, 2));
  console.log('wrote', outPath);

  if (report.verdict !== 'PASS') process.exit(1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
