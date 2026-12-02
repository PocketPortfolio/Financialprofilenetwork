/**
 * Bing Webmaster API → growth HUD pins.
 *
 * Why Bing (not “agents read Bing API”):
 * - Answer engines / Copilot retrieve from Bing’s *index* of our public pages + llms.txt.
 * - This client is Command telemetry: measure Bing+Chat impressions/clicks after IndexNow.
 * - Agents never call /admin/telemetry — humans and tmp-pull do.
 *
 * Auth: BING_WEBMASTER_API_KEY from Bing Webmaster → Settings → API Access.
 * siteUrl must match a verified property exactly (trailing slash matters).
 */

import {
  classifyGscQuery,
  clickShareByBucket,
  totalsFromRows,
  type GscQueryBucket,
} from './classify-gsc-query';

export interface BingQueryRow {
  query: string;
  clicks: number;
  impressions: number;
  ctr: number;
  position: number;
  bucket: GscQueryBucket;
}

export interface BingSiteTelemetry {
  siteUrl: string;
  windowDays: number;
  /** Includes Web + Chat verticals (Bing API post-2023). */
  totals: { clicks: number; impressions: number; ctr: number };
  cleanTotals: { clicks: number; impressions: number; ctr: number };
  collisionTotals: {
    clicks: number;
    impressions: number;
    ctr: number;
    impressionShare: number;
  };
  topQueries: BingQueryRow[];
  clickShare: ReturnType<typeof clickShareByBucket>;
}

export interface BingTelemetryBundle {
  configured: boolean;
  pocket: BingSiteTelemetry | null;
  open: BingSiteTelemetry | null;
  note: string;
}

type BingQueryStat = {
  Query?: string;
  Clicks?: number;
  Impressions?: number;
  AvgClickPosition?: number;
  AvgImpressionPosition?: number;
  Date?: string;
};

type BingTrafficStat = {
  Clicks?: number;
  Impressions?: number;
  Date?: string;
};

function bingApiKey(): string {
  return process.env.BING_WEBMASTER_API_KEY?.trim() || '';
}

export function bingConfigured(): boolean {
  return Boolean(bingApiKey());
}

export function bingPocketSiteUrl(): string {
  return (
    process.env.BING_SITE_URL_POCKET?.trim() || 'https://www.pocketportfolio.app/'
  );
}

export function bingOpenSiteUrl(): string {
  return (
    process.env.BING_SITE_URL_OPEN?.trim() || 'https://www.openportfolio.co.uk/'
  );
}

function parseBingDate(raw: string | undefined): Date | null {
  if (!raw) return null;
  const ms = /\/Date\((-?\d+)/.exec(raw);
  if (ms) return new Date(Number(ms[1]));
  const d = new Date(raw);
  return Number.isNaN(d.getTime()) ? null : d;
}

async function bingJsonGet<T>(method: string, siteUrl: string): Promise<T[]> {
  const key = bingApiKey();
  if (!key) throw Object.assign(new Error('BING_WEBMASTER_API_KEY not set'), { code: 'MISSING_BING_KEY' });

  const url = new URL(`https://ssl.bing.com/webmaster/api.svc/json/${method}`);
  url.searchParams.set('siteUrl', siteUrl);
  url.searchParams.set('apikey', key);

  const res = await fetch(url.toString(), {
    headers: { Accept: 'application/json' },
    cache: 'no-store',
  });
  const text = await res.text();
  let json: { d?: T[]; Message?: string; error?: { message?: string } } = {};
  try {
    json = JSON.parse(text) as typeof json;
  } catch {
    throw Object.assign(
      new Error(`Bing ${method} non-JSON (${res.status}): ${text.slice(0, 180)}`),
      { code: 'BING_BAD_JSON', status: res.status },
    );
  }
  if (!res.ok) {
    throw Object.assign(
      new Error(json.Message || json.error?.message || `Bing ${method} HTTP ${res.status}`),
      { code: 'BING_HTTP', status: res.status },
    );
  }
  return Array.isArray(json.d) ? json.d : [];
}

function withinDays(d: Date | null, days: number): boolean {
  if (!d) return false;
  const cutoff = Date.now() - days * 24 * 60 * 60 * 1000;
  return d.getTime() >= cutoff;
}

function siteUrlFallbacks(primary: string): string[] {
  const u = primary.trim();
  const out = [u];
  try {
    const parsed = new URL(u.endsWith('/') ? u : `${u}/`);
    const host = parsed.hostname;
    const altHost = host.startsWith('www.') ? host.slice(4) : `www.${host}`;
    const variants = [
      `${parsed.protocol}//${host}/`,
      `${parsed.protocol}//${altHost}/`,
      `${parsed.protocol}//${host}`,
      `${parsed.protocol}//${altHost}`,
    ];
    for (const v of variants) {
      if (!out.includes(v)) out.push(v);
    }
  } catch {
    /* keep primary */
  }
  return out;
}

async function fetchSiteTelemetry(preferredSiteUrl: string, days: number): Promise<BingSiteTelemetry> {
  let traffic: BingTrafficStat[] | null = null;
  let queries: BingQueryStat[] | null = null;
  let siteUrl = preferredSiteUrl;
  let lastErr: Error | null = null;

  for (const candidate of siteUrlFallbacks(preferredSiteUrl)) {
    try {
      const [t, q] = await Promise.all([
        bingJsonGet<BingTrafficStat>('GetRankAndTrafficStats', candidate),
        bingJsonGet<BingQueryStat>('GetQueryStats', candidate),
      ]);
      traffic = t;
      queries = q;
      siteUrl = candidate;
      lastErr = null;
      break;
    } catch (e) {
      lastErr = e as Error;
    }
  }
  if (!traffic || !queries) {
    throw lastErr || new Error(`Bing siteUrl failed for ${preferredSiteUrl}`);
  }

  let clicks = 0;
  let impressions = 0;
  for (const row of traffic) {
    if (!withinDays(parseBingDate(row.Date), days)) continue;
    clicks += Number(row.Clicks) || 0;
    impressions += Number(row.Impressions) || 0;
  }

  const byQuery = new Map<
    string,
    { clicks: number; impressions: number; posSum: number; posN: number }
  >();
  for (const row of queries) {
    if (!withinDays(parseBingDate(row.Date), days)) continue;
    const q = (row.Query || '').trim();
    if (!q) continue;
    const cur = byQuery.get(q) || { clicks: 0, impressions: 0, posSum: 0, posN: 0 };
    cur.clicks += Number(row.Clicks) || 0;
    cur.impressions += Number(row.Impressions) || 0;
    const pos = Number(row.AvgImpressionPosition) || 0;
    if (pos > 0) {
      cur.posSum += pos;
      cur.posN += 1;
    }
    byQuery.set(q, cur);
  }

  const classified = [...byQuery.entries()]
    .map(([query, v]) => {
      const bucket = classifyGscQuery(query);
      const ctr = v.impressions > 0 ? v.clicks / v.impressions : 0;
      const position = v.posN > 0 ? v.posSum / v.posN : 0;
      return {
        query,
        clicks: v.clicks,
        impressions: v.impressions,
        ctr,
        position,
        bucket,
      } satisfies BingQueryRow;
    })
    .sort((a, b) => b.clicks - a.clicks || b.impressions - a.impressions);

  const cleanRows = classified.filter((r) => r.bucket !== 'brand_collision');
  const collisionRows = classified.filter((r) => r.bucket === 'brand_collision');
  const cleanTotals = totalsFromRows(cleanRows);
  const collisionTotalsRaw = totalsFromRows(collisionRows);
  const clickShare = clickShareByBucket(
    classified.map((r) => ({ clicks: r.clicks, impressions: r.impressions, bucket: r.bucket })),
  );

  const totalImp = impressions || classified.reduce((s, r) => s + r.impressions, 0);
  const totalClk = clicks || classified.reduce((s, r) => s + r.clicks, 0);

  return {
    siteUrl,
    windowDays: days,
    totals: {
      clicks: totalClk,
      impressions: totalImp,
      ctr: totalImp > 0 ? totalClk / totalImp : 0,
    },
    cleanTotals,
    collisionTotals: {
      ...collisionTotalsRaw,
      impressionShare: totalImp > 0 ? collisionTotalsRaw.impressions / totalImp : 0,
    },
    topQueries: classified.slice(0, 15),
    clickShare,
  };
}

export async function fetchBingTelemetry(days = 28): Promise<BingTelemetryBundle> {
  const note =
    'Bing Web+Chat traffic (Copilot retrieval surface). Agents do not read this API — they crawl public HTML/llms.txt indexed by Bing.';

  if (!bingConfigured()) {
    return { configured: false, pocket: null, open: null, note };
  }

  const [pocketResult, openResult] = await Promise.allSettled([
    fetchSiteTelemetry(bingPocketSiteUrl(), days),
    fetchSiteTelemetry(bingOpenSiteUrl(), days),
  ]);

  const pocket = pocketResult.status === 'fulfilled' ? pocketResult.value : null;
  const open = openResult.status === 'fulfilled' ? openResult.value : null;

  if (pocketResult.status === 'rejected' && openResult.status === 'rejected') {
    const msg =
      (pocketResult.reason as Error)?.message ||
      (openResult.reason as Error)?.message ||
      'Bing fetch failed';
    throw Object.assign(new Error(msg), { code: 'BING_FETCH_FAILED' });
  }

  return {
    configured: true,
    pocket,
    open,
    note:
      pocketResult.status === 'rejected'
        ? `${note} Pocket: ${(pocketResult.reason as Error)?.message}`
        : openResult.status === 'rejected'
          ? `${note} Open: ${(openResult.reason as Error)?.message}`
          : note,
  };
}
