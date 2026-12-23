/**
 * Growth harness E2E integrity — sensors, locks, commercial mutations, loop wiring.
 * npx tsx --env-file=.env.local scripts/growth-harness-integrity.ts
 *
 * Exit 1 on FAIL. DEGRADED rows print and stay in JSON; they never silent-PASS as OK.
 */
import { runGrowthIntegrity } from '../lib/agentic-ops/growth/integrity';

async function main() {
  const result = await runGrowthIntegrity({ liveTelemetry: true });
  for (const row of result.rows) {
    console.log(`${row.level}  ${row.name}${row.detail ? ` — ${row.detail}` : ''}`);
  }
  console.log(
    JSON.stringify(
      {
        ok: result.ok,
        status: result.status,
        failed: result.failed,
        degraded: result.degraded,
        rows: result.rows,
      },
      null,
      2,
    ),
  );
  if (!result.ok) process.exit(1);
}

main().catch((e) => {
  console.error('FAIL  integrity_script_threw —', e instanceof Error ? e.message : e);
  process.exit(1);
});
