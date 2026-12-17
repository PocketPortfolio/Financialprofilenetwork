/**
 * A3 — verify:aeo-ssot
 * Fails when committed llms feeds drift from SSOT, or honesty dates exceed 30 days.
 *
 * Run: npm run verify:aeo-ssot
 */
import { verifyAeoSsot } from '../lib/aeo/verify-aeo-ssot';
import { LAST_HUMAN_VERIFIED } from '../lib/canonical-claims';

void (async () => {
  const result = await verifyAeoSsot();
  if (!result.ok) {
    console.error(`[verify:aeo-ssot] FAIL: ${result.detail}`);
    process.exit(1);
  }

  const verifiedAge = Math.floor(
    (Date.now() - Date.parse(`${LAST_HUMAN_VERIFIED}T00:00:00Z`)) / (24 * 60 * 60 * 1000)
  );
  console.log(
    `[verify:aeo-ssot] PASS — llms feeds match SSOT; LAST_HUMAN_VERIFIED=${LAST_HUMAN_VERIFIED} (${verifiedAge}d); ${result.detail}`
  );
})();
