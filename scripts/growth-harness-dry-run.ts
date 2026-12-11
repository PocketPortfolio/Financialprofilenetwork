/**
 * Activation dry-run for Growth Engineer Harness v1.
 * Usage: npx tsx --env-file=.env.local scripts/growth-harness-dry-run.ts
 */
import { runGrowthEvalTick } from '../lib/agentic-ops/growth/pipeline';
import { getGrowthExperiment } from '../lib/agentic-ops/growth/ledger';
import { getFirestore } from 'firebase-admin/firestore';
import { initializeApp, getApps, cert } from 'firebase-admin/app';
import { GROWTH_TRACE_COLLECTION } from '../lib/agentic-ops/growth/types';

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
  const dispatched = [...events]
    .reverse()
    .find((e) => e.event === 'growth_hitl_dispatched');
  console.log('hitl_dispatched', dispatched || 'MISSING');
  if (!dispatched || (dispatched.email_ok !== true && !dispatched.email_id)) {
    // Allow email_error in local if Resend missing — still require dispatch attempt
    if (!dispatched) process.exit(1);
    console.warn('WARN: email not ok', dispatched.email_error);
  }

  console.log('VERDICT PASS');
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
