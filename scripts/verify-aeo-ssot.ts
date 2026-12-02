/**
 * A3 — verify:aeo-ssot
 * Fails when committed llms feeds drift from SSOT, or honesty dates exceed 30 days.
 *
 * Run: npm run verify:aeo-ssot
 */
import { readFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { buildOpenLlmsSummary, buildPocketLlmsSummary } from '../lib/llms-feed';
import {
  LAST_HUMAN_VERIFIED,
  NUMBERS_SNAPSHOT,
  SOVEREIGN_THRESHOLDS,
} from '../lib/canonical-claims';

const root = resolve(__dirname, '..');
const SOFT_ROW_IDS = new Set(['TRAC-01', 'TRAC-02', 'TRAC-07', 'TRAC-09', 'TRAC-12']);

function fail(msg: string): never {
  console.error(`[verify:aeo-ssot] FAIL: ${msg}`);
  process.exit(1);
}

function ageDays(isoDate: string): number {
  const t = Date.parse(`${isoDate}T00:00:00Z`);
  if (Number.isNaN(t)) return Number.POSITIVE_INFINITY;
  return Math.floor((Date.now() - t) / (24 * 60 * 60 * 1000));
}

const maxAge = SOVEREIGN_THRESHOLDS.maxAgeDays;
const verifiedAge = ageDays(LAST_HUMAN_VERIFIED);
if (verifiedAge > maxAge) {
  fail(
    `LAST_HUMAN_VERIFIED (${LAST_HUMAN_VERIFIED}) is ${verifiedAge}d old (max ${maxAge}). Refresh lib/canonical-claims.ts.`,
  );
}

const pocketExpected = buildPocketLlmsSummary();
const openExpected = buildOpenLlmsSummary();
const pocketPath = resolve(root, 'public', 'llms.txt');
const openPath = resolve(root, 'public', 'open', 'llms.txt');

if (!existsSync(pocketPath) || !existsSync(openPath)) {
  fail('public/llms.txt or public/open/llms.txt missing — run npm run build:llms');
}

const pocketDisk = readFileSync(pocketPath, 'utf8');
const openDisk = readFileSync(openPath, 'utf8');

if (pocketDisk !== pocketExpected) {
  fail("public/llms.txt drifts from lib/llms-feed.ts — run 'npm run build:llms' and commit");
}
if (openDisk !== openExpected) {
  fail("public/open/llms.txt drifts from lib/llms-feed.ts — run 'npm run build:llms' and commit");
}

if (/GA4 MAU \(28-day\)/i.test(openDisk)) {
  const mau = NUMBERS_SNAPSHOT.find((r) => r.numbersPackRowId === 'TRAC-07');
  if (mau && ageDays(mau.asOf) > maxAge) {
    fail(`Open llms.txt cites stale GA4 MAU (TRAC-07 asOf ${mau.asOf}). Drop or re-verify.`);
  }
}

for (const row of NUMBERS_SNAPSHOT) {
  if (!SOFT_ROW_IDS.has(row.numbersPackRowId)) continue;
  const age = ageDays(row.asOf);
  if (age <= maxAge) continue;
  if (row.numbersPackRowId === 'TRAC-01' || row.numbersPackRowId === 'TRAC-02') {
    fail(
      `${row.numbersPackRowId} asOf ${row.asOf} is ${age}d old (max ${maxAge}). Refresh NUMBERS_SNAPSHOT npm rows.`,
    );
  }
  if (pocketExpected.includes(row.label)) {
    fail(
      `${row.numbersPackRowId} stale (${row.asOf}, ${age}d) still appears in Pocket llms. Refresh or filter from agent feed.`,
    );
  }
}

console.log(
  `[verify:aeo-ssot] PASS — llms feeds match SSOT; LAST_HUMAN_VERIFIED=${LAST_HUMAN_VERIFIED} (${verifiedAge}d)`,
);
