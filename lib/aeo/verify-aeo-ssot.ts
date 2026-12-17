/**
 * In-process AEO SSOT verification (same checks as `npm run verify:aeo-ssot`).
 * Callable from serverless Growth gates — no ts-node spawn.
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  LAST_HUMAN_VERIFIED,
  NUMBERS_SNAPSHOT,
  SOVEREIGN_THRESHOLDS,
} from '../canonical-claims';
import { buildOpenLlmsSummary, buildPocketLlmsSummary } from '../llms-feed';

const SOFT_ROW_IDS = new Set(['TRAC-01', 'TRAC-02', 'TRAC-07', 'TRAC-09', 'TRAC-12']);

function ageDays(isoDate: string): number {
  const t = Date.parse(`${isoDate}T00:00:00Z`);
  if (Number.isNaN(t)) return Number.POSITIVE_INFINITY;
  return Math.floor((Date.now() - t) / (24 * 60 * 60 * 1000));
}

export function verifyAeoSsot(opts?: {
  rootDir?: string;
}): { ok: boolean; detail: string } {
  const root = opts?.rootDir || process.cwd();
  const maxAge = SOVEREIGN_THRESHOLDS.maxAgeDays;
  const verifiedAge = ageDays(LAST_HUMAN_VERIFIED);
  if (verifiedAge > maxAge) {
    return {
      ok: false,
      detail: `LAST_HUMAN_VERIFIED (${LAST_HUMAN_VERIFIED}) is ${verifiedAge}d old (max ${maxAge})`,
    };
  }

  const pocketExpected = buildPocketLlmsSummary();
  const openExpected = buildOpenLlmsSummary();
  const pocketPath = join(root, 'public', 'llms.txt');
  const openPath = join(root, 'public', 'open', 'llms.txt');

  if (!existsSync(pocketPath) || !existsSync(openPath)) {
    return { ok: false, detail: 'public llms.txt missing' };
  }

  const pocketDisk = readFileSync(pocketPath, 'utf8');
  const openDisk = readFileSync(openPath, 'utf8');

  if (pocketDisk !== pocketExpected) {
    return { ok: false, detail: 'public/llms.txt drifts from lib/llms-feed.ts' };
  }
  if (openDisk !== openExpected) {
    return { ok: false, detail: 'public/open/llms.txt drifts from lib/llms-feed.ts' };
  }

  if (/GA4 MAU \(28-day\)/i.test(openDisk)) {
    const mau = NUMBERS_SNAPSHOT.find((r) => r.numbersPackRowId === 'TRAC-07');
    if (mau && ageDays(mau.asOf) > maxAge) {
      return {
        ok: false,
        detail: `Open llms.txt cites stale GA4 MAU (TRAC-07 asOf ${mau.asOf})`,
      };
    }
  }

  for (const row of NUMBERS_SNAPSHOT) {
    if (!SOFT_ROW_IDS.has(row.numbersPackRowId)) continue;
    const age = ageDays(row.asOf);
    if (age <= maxAge) continue;
    if (row.numbersPackRowId === 'TRAC-01' || row.numbersPackRowId === 'TRAC-02') {
      return {
        ok: false,
        detail: `${row.numbersPackRowId} asOf ${row.asOf} is ${age}d old (max ${maxAge})`,
      };
    }
    if (pocketExpected.includes(row.label)) {
      return {
        ok: false,
        detail: `${row.numbersPackRowId} stale (${row.asOf}, ${age}d) still in Pocket llms`,
      };
    }
  }

  return { ok: true, detail: 'aeo_ssot_pass' };
}
