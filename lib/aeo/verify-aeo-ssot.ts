/**
 * In-process AEO SSOT verification (same checks as `npm run verify:aeo-ssot`).
 * Callable from serverless Growth gates — no ts-node spawn.
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  AEO_SOFT_NUMBER_IDS,
  LAST_HUMAN_VERIFIED,
  NUMBERS_SNAPSHOT,
  REMOVED_PUBLIC_TRACTION_IDS,
  SOVEREIGN_THRESHOLDS,
} from '../canonical-claims';
import { buildOpenLlmsSummary, buildPocketLlmsSummary } from '../llms-feed';

const SOFT_ROW_IDS = new Set<string>(AEO_SOFT_NUMBER_IDS);
const REMOVED_TRACTION_MARKERS = [
  ...REMOVED_PUBLIC_TRACTION_IDS,
  '4,669',
  '4669',
  '176,000',
  '176000',
  'GA4 Monthly Active Users',
  'Google Search Console impressions',
  'Orchestrated content-engine entries',
  'GA4 MAU',
] as const;

function ageDays(isoDate: string): number {
  const t = Date.parse(`${isoDate}T00:00:00Z`);
  if (Number.isNaN(t)) return Number.POSITIVE_INFINITY;
  return Math.floor((Date.now() - t) / (24 * 60 * 60 * 1000));
}

function appOrigin(): string {
  return (
    process.env.NEXT_PUBLIC_APP_URL?.replace(/\/$/, '') ||
    process.env.EMAIL_ASSET_ORIGIN?.replace(/\/$/, '') ||
    'https://www.pocketportfolio.app'
  );
}

async function readLlmsPair(root: string): Promise<
  | { ok: true; pocket: string; open: string; source: 'disk' | 'http' }
  | { ok: false; detail: string }
> {
  const pocketPath = join(root, 'public', 'llms.txt');
  const openPath = join(root, 'public', 'open', 'llms.txt');
  if (existsSync(pocketPath) && existsSync(openPath)) {
    return {
      ok: true,
      pocket: readFileSync(pocketPath, 'utf8'),
      open: readFileSync(openPath, 'utf8'),
      source: 'disk',
    };
  }

  // Vercel serverless does not ship `public/` on the function FS — fetch live CDN.
  const origin = appOrigin();
  try {
    const [pocketRes, openRes] = await Promise.all([
      fetch(`${origin}/llms.txt`, { cache: 'no-store' }),
      fetch(`${origin}/open/llms.txt`, { cache: 'no-store' }),
    ]);
    if (!pocketRes.ok || !openRes.ok) {
      return {
        ok: false,
        detail: `llms_http_${pocketRes.status}_${openRes.status}`,
      };
    }
    return {
      ok: true,
      pocket: await pocketRes.text(),
      open: await openRes.text(),
      source: 'http',
    };
  } catch (e) {
    return {
      ok: false,
      detail: `llms_fetch_failed:${e instanceof Error ? e.message : 'error'}`,
    };
  }
}

export async function verifyAeoSsot(opts?: {
  rootDir?: string;
}): Promise<{ ok: boolean; detail: string }> {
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
  const files = await readLlmsPair(root);
  if (!files.ok) return { ok: false, detail: files.detail };

  if (files.pocket !== pocketExpected) {
    return {
      ok: false,
      detail: `llms.txt drifts from lib/llms-feed.ts (${files.source})`,
    };
  }
  if (files.open !== openExpected) {
    return {
      ok: false,
      detail: `open/llms.txt drifts from lib/llms-feed.ts (${files.source})`,
    };
  }

  for (const marker of REMOVED_TRACTION_MARKERS) {
    if (files.pocket.includes(marker) || files.open.includes(marker)) {
      return {
        ok: false,
        detail: `llms feed reprints removed public traction marker: ${marker}`,
      };
    }
  }
  for (const id of REMOVED_PUBLIC_TRACTION_IDS) {
    if (NUMBERS_SNAPSHOT.some((row) => row.numbersPackRowId === id)) {
      return {
        ok: false,
        detail: `${id} remains in NUMBERS_SNAPSHOT after public-traction removal`,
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

  return { ok: true, detail: `aeo_ssot_pass:${files.source}` };
}
