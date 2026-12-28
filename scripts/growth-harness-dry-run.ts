/**
 * Activation dry-run for Growth Engineer Harness v1.
 * Usage: npx tsx --env-file=.env.local scripts/growth-harness-dry-run.ts
 */
import { runGrowthEvalTick } from '../lib/agentic-ops/growth/pipeline';
import { getGrowthExperiment } from '../lib/agentic-ops/growth/ledger';
import { getFirestore } from 'firebase-admin/firestore';
import { initializeApp, getApps, cert } from 'firebase-admin/app';
import { GROWTH_PREAPPROVAL_STEPS, GROWTH_TRACE_COLLECTION } from '../lib/agentic-ops/growth/types';

async function main() {
  if (!getApps().length) {
    initializeApp({
      credential: cert({
        projectId: process.env.FIREBASE_PROJECT_ID,
        clientEmail: process.env.FIREBASE_CLIENT_EMAIL,
        privateKey: process.env.FIREBASE_PRIVATE_KEY?.replace(/\\n/g, '\n'),
      }),
    });
  }

  const result = await runGrowthEvalTick({
    dryRun: true,
    forceSeed: true,
    fixtureTelemetry: true,
  });

  console.log(
    JSON.stringify(
      {
        ok: result.ok,
        detail: result.detail,
        experiment_id: result.experiment?.experiment_id,
        stage: result.experiment?.stage,
        hitl: result.experiment?.hitl_status,
        surface: result.experiment?.surface,
        path: result.experiment?.target_path,
        evidence: result.experiment?.gates?.gate_evidence,
      },
      null,
      2
    )
  );

  if (!result.experiment?.experiment_id) process.exit(1);
  const live = await getGrowthExperiment(result.experiment.experiment_id);
  if (live?.stage !== 'HITL_AWAITING') {
    console.error('FAIL: expected HITL_AWAITING');
    process.exit(1);
  }

  const snap = await getFirestore()
    .collection(GROWTH_TRACE_COLLECTION)
    .doc(live.trace_id)
    .get();
  const events = (snap.data()?.events as Record<string, unknown>[]) || [];
  const dispatched = events.find((e) => e.event === 'growth_hitl_dispatched');
  const held = events.find((e) => e.event === 'growth_hitl_dry_run_held');
  if (!result.ok || dispatched || !held || !live.changes?.length) {
    console.error('FAIL: dry run must record changes and hold the approval email', {
      dispatched: Boolean(dispatched),
      held: Boolean(held),
      changes: live.changes?.length || 0,
    });
    process.exit(1);
  }
  const incomplete = GROWTH_PREAPPROVAL_STEPS.filter(
    (step) => live.step_gates?.[step]?.status !== 'PASS',
  );
  if (incomplete.length) {
    console.error('FAIL: incomplete dry-run gates', incomplete.join(','));
    process.exit(1);
  }

  console.log('VERDICT PASS');
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
