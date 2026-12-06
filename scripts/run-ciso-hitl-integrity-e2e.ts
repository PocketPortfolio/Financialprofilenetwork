/**
 * Head of Agentic Operations — CISO HITL harness integrity E2E.
 * Runs contract evals + live board + cron tick + dry-run HITL + Ready-wake resolve.
 *
 * Usage: npx tsx --env-file=.env.local scripts/run-ciso-hitl-integrity-e2e.ts
 */
import { spawnSync } from 'child_process';
import { writeFileSync } from 'fs';
import { join } from 'path';
import { initializeApp, getApps, cert } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import {
  isActionsQuarantineNoiseSubject,
  isHonourableGateEvidence,
  isLastMileHitlFalsePositive,
  selectNextEngPatchForCronTick,
} from '../lib/agentic-ops/eval-integrity';
import { resolveSecBranchForPreviewWake } from '../lib/agentic-ops/github-api';
import { pollOpenDependabotAlerts } from '../lib/agentic-ops/github-api';
import { getIncident, listIncidentsByStage } from '../lib/agentic-ops/state-ledger';
import { pollVercelPreviewForBranch } from '../lib/agentic-ops/vercel-preview';
import { SECURITY_TRACE_COLLECTION } from '../lib/agentic-ops/types';

type Gate = { id: string; status: 'GREEN' | 'YELLOW' | 'RED'; detail: string };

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

function runCmd(label: string, command: string, args: string[]): Gate {
  const r = spawnSync(command, args, {
    cwd: process.cwd(),
    encoding: 'utf8',
    shell: true,
    env: process.env,
    timeout: 300_000,
  });
  const ok = r.status === 0;
  const tail = `${r.stdout || ''}\n${r.stderr || ''}`.trim().slice(-500);
  return {
    id: label,
    status: ok ? 'GREEN' : 'RED',
    detail: ok ? 'exit 0' : `exit ${r.status}: ${tail}`,
  };
}

async function phaseLiveBoard(): Promise<Gate[]> {
  const gates: Gate[] = [];
  const alerts = await pollOpenDependabotAlerts();
  gates.push({
    id: 'OPEN_MODERATE_PLUS',
    status: 'GREEN',
    detail: alerts.map((a) => `${a.package}:${a.severity}`).join(', ') || 'none',
  });

  const eng = (await listIncidentsByStage('ENG_PATCH', 50)).filter(
    (i) =>
      i.source_event !== 'synthetic_dry_run' &&
      !String(i.error || '').startsWith('superseded_by:')
  );
  const hitl = (await listIncidentsByStage('HITL_AWAITING', 40)).filter(
    (i) => i.source_event !== 'synthetic_dry_run'
  );

  const falsePositives: string[] = [];
  for (const inc of eng) {
    if (!inc.patch_commit_sha || !inc.patch_branch) continue;
    let previewReady = false;
    let previewStatus = 'n/a';
    try {
      const p = await pollVercelPreviewForBranch({
        branch: inc.patch_branch,
        sha: inc.patch_commit_sha,
      });
      previewStatus = p.status;
      previewReady = p.status === 'READY';
    } catch (e) {
      previewStatus = e instanceof Error ? e.message : 'poll_error';
    }
    if (
      isLastMileHitlFalsePositive({
        stage: inc.stage,
        patch_commit_sha: inc.patch_commit_sha,
        error: inc.error,
        previewReady,
      }) &&
      previewReady
    ) {
      falsePositives.push(`${inc.incident_id}:${previewStatus}`);
    }
  }

  gates.push({
    id: 'NO_READY_WITHOUT_HITL',
    status: falsePositives.length ? 'RED' : 'GREEN',
    detail: falsePositives.length
      ? falsePositives.join('; ')
      : `eng=${eng.length} hitl_real=${hitl.length}`,
  });

  for (const inc of hitl.slice(0, 10)) {
    const honourable = isHonourableGateEvidence(inc.ci_gates?.gate_evidence);
    gates.push({
      id: `HITL_EVIDENCE_${inc.incident_id}`,
      status: honourable ? 'GREEN' : 'RED',
      detail: `evidence=${inc.ci_gates?.gate_evidence || 'null'} pkg=${inc.package}`,
    });
  }

  const next = selectNextEngPatchForCronTick(eng);
  gates.push({
    id: 'CRON_NEXT_PICK',
    status: 'GREEN',
    detail: next
      ? `${next.incident_id} ${next.package} sha=${next.patch_commit_sha?.slice(0, 8) || 'none'} err=${next.error || 'null'}`
      : 'empty_queue',
  });

  return gates;
}

async function phaseReadyWakeResolve(): Promise<Gate[]> {
  // Live engine.io Ready sha observed earlier — proves SHA-ref resolution.
  const sampleSha = 'fadda40236a70acf3935ab5d985f2c5574841433';
  const resolved = await resolveSecBranchForPreviewWake({
    ref: sampleSha,
    sha: sampleSha,
    environment: 'Preview',
  });
  return [
    {
      id: 'SHA_REF_RESOLVES_SEC_BRANCH',
      status:
        resolved.branch === 'sec/ghsa-c8pq-854x-25q2' ? 'GREEN' : 'RED',
      detail: `${resolved.detail} → ${resolved.branch}`,
    },
    {
      id: 'ACTIONS_NOISE_NOT_HITL',
      status:
        isActionsQuarantineNoiseSubject('PR run failed: CodeQL') &&
        !isActionsQuarantineNoiseSubject('[CISO HITL · HIGH] Ready to Deploy: x')
          ? 'GREEN'
          : 'RED',
      detail: 'Actions red-X ≠ HITL subject',
    },
  ];
}

async function phaseCronTick(): Promise<Gate[]> {
  const secret = process.env.CRON_SECRET?.trim();
  const origin =
    process.env.NEXT_PUBLIC_APP_URL?.replace(/\/$/, '') ||
    'https://www.pocketportfolio.app';
  if (!secret) {
    return [{ id: 'CRON_TICK', status: 'RED', detail: 'CRON_SECRET missing' }];
  }
  const res = await fetch(`${origin}/api/cron/agentic-ops-backup-poll`, {
    headers: { Authorization: `Bearer ${secret}` },
  });
  const body = (await res.json().catch(() => ({}))) as {
    ok?: boolean;
    redrives?: Array<{ incident_id: string; stage?: string; detail?: string }>;
    polled?: number;
    vercel_preview_path?: boolean;
    error?: string;
  };
  return [
    {
      id: 'CRON_TICK',
      status: res.ok && body.ok ? 'GREEN' : 'RED',
      detail: `http=${res.status} polled=${body.polled} preview_path=${body.vercel_preview_path} redrives=${JSON.stringify(body.redrives || [])}`,
    },
  ];
}

async function phaseDryRunHitl(): Promise<Gate[]> {
  const secret = process.env.CRON_SECRET?.trim();
  const origin =
    process.env.NEXT_PUBLIC_APP_URL?.replace(/\/$/, '') ||
    'https://www.pocketportfolio.app';
  if (!secret) {
    return [{ id: 'DRY_RUN', status: 'RED', detail: 'CRON_SECRET missing' }];
  }
  const res = await fetch(`${origin}/api/agentic-ops/dry-run`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${secret}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ package: 'integrity-e2e-runtime' }),
  });
  const body = (await res.json().catch(() => ({}))) as {
    ok?: boolean;
    stage?: string;
    incident_id?: string;
    error?: string;
  };
  const gates: Gate[] = [
    {
      id: 'DRY_RUN_HTTP',
      status: res.ok && body.ok && body.stage === 'HITL_AWAITING' ? 'GREEN' : 'RED',
      detail: `http=${res.status} stage=${body.stage} id=${body.incident_id} err=${body.error || ''}`,
    },
  ];
  if (body.incident_id) {
    await new Promise((r) => setTimeout(r, 1200));
    const live = await getIncident(body.incident_id);
    gates.push({
      id: 'DRY_RUN_LEDGER',
      status:
        live?.stage === 'HITL_AWAITING' && live.ci_gates?.gate_evidence === 'dry_run'
          ? 'GREEN'
          : 'RED',
      detail: `stage=${live?.stage} evidence=${live?.ci_gates?.gate_evidence}`,
    });
    if (live?.trace_id) {
      const snap = await getFirestore()
        .collection(SECURITY_TRACE_COLLECTION)
        .doc(live.trace_id)
        .get();
      const events = (snap.data()?.events as Record<string, unknown>[]) || [];
      const dispatched = [...events].reverse().find((e) => e.event === 'hitl_dispatched');
      gates.push({
        id: 'DRY_RUN_EMAIL',
        status: dispatched?.email_ok === true ? 'GREEN' : 'RED',
        detail: dispatched
          ? `to=${dispatched.email_to} id=${dispatched.email_id}`
          : 'hitl_dispatched missing',
      });
    }
  }
  return gates;
}

async function phaseMoneyPathSpotCheck(): Promise<Gate[]> {
  const ids = ['GHSA-c8pq-854x-25q2', 'GHSA-w3gc-668g-rf8f', 'GHSA-j7r2-xppq-m353'];
  const gates: Gate[] = [];
  for (const id of ids) {
    const i = await getIncident(id);
    if (!i) {
      gates.push({ id: `SPOT_${id}`, status: 'YELLOW', detail: 'not_in_ledger' });
      continue;
    }
    const okStages = new Set(['HITL_AWAITING', 'PROMOTED', 'HELD', 'ENG_PATCH']);
    const evidenceOk =
      i.stage === 'ENG_PATCH' ||
      isHonourableGateEvidence(i.ci_gates?.gate_evidence) ||
      i.stage === 'PROMOTED';
    gates.push({
      id: `SPOT_${id}`,
      status: okStages.has(i.stage) && evidenceOk ? 'GREEN' : 'RED',
      detail: `pkg=${i.package} stage=${i.stage} hitl=${i.hitl_status} evidence=${i.ci_gates?.gate_evidence || 'null'} err=${i.error || 'null'}`,
    });
  }
  return gates;
}

async function main() {
  ensureFirebase();
  const report: {
    run_at: string;
    seat: string;
    phases: Record<string, Gate[]>;
    verdict: 'PASS' | 'FAIL';
  } = {
    run_at: new Date().toISOString(),
    seat: 'Head of Agentic Operations',
    phases: {},
    verdict: 'PASS',
  };

  console.log('\n=== CISO HITL · INTEGRITY E2E ===');
  console.log(report.run_at);

  report.phases.unit_evals = [
    runCmd('UNIT_HITL_WEBHOOK', 'npx', [
      'vitest',
      'run',
      'tests/unit/agentic-ops/hitl-and-webhook.spec.ts',
    ]),
  ];

  report.phases.contract_audit = [
    runCmd('INTEGRITY_AUDIT_SCRIPT', 'npx', [
      'tsx',
      '--env-file=.env.local',
      'scripts/tmp-ciso-hitl-integrity-audit.ts',
    ]),
  ];

  report.phases.last_mile_sim = [
    runCmd('LAST_MILE_SIM', 'npx', [
      'tsx',
      '--env-file=.env.local',
      'scripts/live-sim-ciso-hitl-last-mile.ts',
    ]),
  ];

  report.phases.ready_wake_resolve = await phaseReadyWakeResolve();
  report.phases.live_board = await phaseLiveBoard();
  report.phases.money_path = await phaseMoneyPathSpotCheck();
  report.phases.cron_tick = await phaseCronTick();
  report.phases.dry_run_hitl = await phaseDryRunHitl();

  const all = Object.values(report.phases).flat();
  const reds = all.filter((g) => g.status === 'RED');
  report.verdict = reds.length ? 'FAIL' : 'PASS';

  for (const [phase, gates] of Object.entries(report.phases)) {
    console.log(`\n-- ${phase} --`);
    for (const g of gates) {
      console.log(`${g.status.padEnd(6)} ${g.id}  ${g.detail}`);
    }
  }
  console.log('\n=== VERDICT ===');
  console.log(report.verdict);
  if (reds.length) {
    console.log(
      'RED:',
      reds.map((r) => r.id).join(', ')
    );
  }

  const out = join(process.cwd(), 'scripts', '_integrity-e2e-result.json');
  writeFileSync(out, JSON.stringify(report, null, 2));
  console.log('wrote', out);

  if (report.verdict !== 'PASS') process.exit(1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
