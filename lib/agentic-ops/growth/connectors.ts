/**
 * Read-only telemetry adapters for Growth Engineer Harness.
 * Uses the same Google Growth SA + GSC/GA4 clients as /admin/telemetry.
 * Missing secrets → explicit NO_TOKEN (honest degradation). Never invents SERP numbers.
 */
import { getFirestore, Timestamp } from 'firebase-admin/firestore';
import { initializeApp, getApps, cert } from 'firebase-admin/app';
import { OPEN_PORTFOLIO_LEADS_COLLECTION } from '@/lib/open-portfolio/contact-leads-firestore';
import { buildAeoReferralsPin } from '@/lib/telemetry/aeo-referrals';
import { fetchGa4Telemetry } from '@/lib/telemetry/ga4-client';
import { growthSaConfigured } from '@/lib/telemetry/google-sa-token';
import {
  fetchGscPathMetrics,
  fetchGscQueryPageMetrics,
  gscOpenSiteUrl,
  gscPocketSiteUrl,
  type GscQueryPageMetric,
} from '@/lib/telemetry/gsc-client';
import {
  bingConfigured,
  bingOpenSiteUrl,
  bingPocketSiteUrl,
  fetchBingPathMetrics,
  fetchBingTelemetry,
} from '@/lib/telemetry/bing-webmaster-client';
import { fetchStripePaidKeysPin } from '@/lib/telemetry/stripe-paid-keys';
import { classifyGscQuery, type GscQueryBucket } from '@/lib/telemetry/classify-gsc-query';
import {
  CCO_GROWTH_TARGETS,
  GROWTH_SEED_TARGETS,
  openTargetPaths,
  pathFromPageUrl,
  pocketTargetPaths,
} from './cco-targets';

export { CCO_GROWTH_TARGETS, GROWTH_SEED_TARGETS };

export type ConnectorStatus = 'OK' | 'NO_TOKEN' | 'ERROR' | 'FIXTURE';
export type GscFreshness = 'final' | 'incomplete' | 'fixture';

export interface PathMetrics {
  path: string;
  surface?: 'open' | 'pocket';
  impressions_7d: number;
  clicks_7d: number;
  position_avg: number;
  impressions_72h: number;
  clicks_72h: number;
  ai_sessions_7d: number;
  leads_7d: number;
  pocket_pro_signups_7d: number;
}

export interface QueryPageSignalRow {
  query: string;
  page: string;
  path: string;
  surface: 'open' | 'pocket';
  clicks: number;
  impressions: number;
  position: number;
  bucket: GscQueryBucket;
}

export interface FoundersPathPin {
  pocket_sponsor_status: number | null;
  pocket_sponsor_location: string | null;
  pocket_sponsor_ok: boolean;
  stripe_configured: boolean;
  stripe_paid_keys: number;
  detail: string;
}

export interface TelemetrySnapshot {
  at: string;
  sources: {
    firestore_leads: ConnectorStatus;
    gsc: ConnectorStatus;
    ga4: ConnectorStatus;
    bing: ConnectorStatus;
    aeo_hud: ConnectorStatus;
    stripe: ConnectorStatus;
  };
  paths: PathMetrics[];
  query_rows: QueryPageSignalRow[];
  founders: FoundersPathPin;
  gsc_freshness: GscFreshness;
  detail?: string;
  ai_sessions_7d?: number;
  ai_wow_drop_pct?: number | null;
  citation_uncited_engines?: number | null;
  open_leads_72h?: number;
  open_leads_7d?: number;
}

function getDb() {
  if (!getApps().length) {
    initializeApp({
      credential: cert({
        projectId: process.env.FIREBASE_PROJECT_ID,
        clientEmail: process.env.FIREBASE_CLIENT_EMAIL,
        privateKey: process.env.FIREBASE_PRIVATE_KEY?.replace(/\\n/g, '\n'),
      }),
    });
  }
  return getFirestore();
}

async function countOpenLeadsSince(hours: number): Promise<{ ok: boolean; total: number; byPath: Record<string, number>; error?: string }> {
  const since = Timestamp.fromMillis(Date.now() - hours * 60 * 60 * 1000);
  try {
    const snap = await getDb()
      .collection(OPEN_PORTFOLIO_LEADS_COLLECTION)
      .where('createdAt', '>=', since)
      .limit(200)
      .get();
    const byPath: Record<string, number> = {};
    for (const d of snap.docs) {
      const path = String(d.data().path || '/');
      byPath[path] = (byPath[path] || 0) + 1;
    }
    return { ok: true, total: snap.size, byPath };
  } catch (e) {
    return { ok: false, total: 0, byPath: {}, error: e instanceof Error ? e.message : 'firestore_leads_failed' };
  }
}

function leadsForPath(byPath: Record<string, number>, pathPrefix: string): number {
  return Object.entries(byPath).reduce((sum, [path, n]) => {
    if (path === pathPrefix || path.startsWith(`${pathPrefix}/`) || (pathPrefix !== '/' && path.startsWith(pathPrefix))) {
      return sum + n;
    }
    return sum;
  }, 0);
}

async function probePocketSponsor(): Promise<FoundersPathPin> {
  const stripe = await fetchStripePaidKeysPin().catch((e: Error) => ({
    paidKeys: 0,
    mrrGbp: 0,
    day28Pass: false,
    configured: false,
    error: e.message,
  }));
  try {
    const res = await fetch('https://www.pocketportfolio.app/sponsor', {
      method: 'GET',
      redirect: 'manual',
      cache: 'no-store',
    });
    const location = res.headers.get('location');
    const pocketOk = res.status === 200;
    return {
      pocket_sponsor_status: res.status,
      pocket_sponsor_location: location,
      pocket_sponsor_ok: pocketOk,
      stripe_configured: Boolean(stripe.configured),
      stripe_paid_keys: stripe.paidKeys ?? 0,
      detail: pocketOk
        ? 'pocket_sponsor_200'
        : `pocket_sponsor_${res.status}${location ? `:${location}` : ''}`,
    };
  } catch (e) {
    return {
      pocket_sponsor_status: null,
      pocket_sponsor_location: null,
      pocket_sponsor_ok: false,
      stripe_configured: Boolean(stripe.configured),
      stripe_paid_keys: stripe.paidKeys ?? 0,
      detail: `pocket_sponsor_probe_failed:${e instanceof Error ? e.message : 'error'}`,
    };
  }
}

function emptyPath(path: string, leads = 0, surface?: 'open' | 'pocket'): PathMetrics {
  return {
    path,
    surface,
    impressions_7d: 0,
    clicks_7d: 0,
    position_avg: 0,
    impressions_72h: 0,
    clicks_72h: 0,
    ai_sessions_7d: 0,
    leads_7d: leads,
    pocket_pro_signups_7d: 0,
  };
}

function classifyRows(rows: GscQueryPageMetric[]): QueryPageSignalRow[] {
  const out: QueryPageSignalRow[] = [];
  for (const row of rows) {
    const mapped = pathFromPageUrl(row.page);
    if (!mapped) continue;
    out.push({
      query: row.query,
      page: row.page,
      path: mapped.path,
      surface: mapped.surface,
      clicks: row.clicks,
      impressions: row.impressions,
      position: row.position,
      bucket: classifyGscQuery(row.query),
    });
  }
  return out;
}

/** Fixture snapshot for dry-run / force-seed when external APIs absent. */
export function fixtureTelemetrySnapshot(): TelemetrySnapshot {
  return {
    at: new Date().toISOString(),
    sources: {
      firestore_leads: 'FIXTURE',
      gsc: 'FIXTURE',
      ga4: 'FIXTURE',
      bing: 'FIXTURE',
      aeo_hud: 'FIXTURE',
      stripe: 'FIXTURE',
    },
    paths: CCO_GROWTH_TARGETS.map((t) => ({
      ...emptyPath(t.target_path, 0, t.surface),
      impressions_7d: t.workload === 'B1' ? 100 : 40,
      clicks_7d: t.target_path === '/import' ? 1 : 0,
      position_avg: t.workload === 'B1' ? 26 : 18,
    })),
    query_rows: [
      {
        query: 'cheap portfolio management software',
        page: 'https://www.pocketportfolio.app/cheapest-portfolio-tracker-no-subscription',
        path: '/cheapest-portfolio-tracker-no-subscription',
        surface: 'pocket',
        clicks: 0,
        impressions: 40,
        position: 8.4,
        bucket: 'other',
      },
    ],
    founders: {
      pocket_sponsor_status: 200,
      pocket_sponsor_location: null,
      pocket_sponsor_ok: true,
      stripe_configured: true,
      stripe_paid_keys: 0,
      detail: 'fixture',
    },
    gsc_freshness: 'fixture',
    detail: 'fixture_for_dry_run',
    ai_sessions_7d: 0,
    ai_wow_drop_pct: null,
    citation_uncited_engines: null,
    open_leads_72h: 0,
    open_leads_7d: 0,
  };
}

export async function collectTelemetrySnapshot(opts?: {
  fixture?: boolean;
}): Promise<TelemetrySnapshot> {
  if (opts?.fixture || process.env.GROWTH_TELEMETRY_FIXTURE === '1') {
    return fixtureTelemetrySnapshot();
  }

  const warnings: string[] = [];
  const [leads72, leads7] = await Promise.all([countOpenLeadsSince(72), countOpenLeadsSince(168)]);
  const founders = await probePocketSponsor();
  let gscStatus: ConnectorStatus = 'NO_TOKEN';
  let ga4Status: ConnectorStatus = 'NO_TOKEN';
  let bingStatus: ConnectorStatus = bingConfigured() ? 'OK' : 'NO_TOKEN';
  let aeoStatus: ConnectorStatus = 'NO_TOKEN';
  const stripeStatus: ConnectorStatus = founders.stripe_configured ? 'OK' : 'NO_TOKEN';
  let aiSessions7d = 0;
  let aiWowDropPct: number | null = null;
  const citationUncited: number | null = null;
  let gscFreshness: GscFreshness = 'final';

  const byPath = new Map<string, PathMetrics>();
  for (const t of CCO_GROWTH_TARGETS) {
    const key = `${t.surface}:${t.target_path}`;
    const leadCount =
      t.surface === 'open' ? (t.target_path === '/' ? leads7.total : leadsForPath(leads7.byPath, t.target_path)) : 0;
    byPath.set(key, emptyPath(t.target_path, leadCount, t.surface));
  }

  let queryRows: QueryPageSignalRow[] = [];

  if (growthSaConfigured()) {
    const [openPages, pocketPages, openPages72, pocketPages72, openQueries, pocketQueries, ga4Result, ga4Prior] =
      await Promise.allSettled([
        fetchGscPathMetrics(gscOpenSiteUrl(), openTargetPaths(), 7, 'final'),
        fetchGscPathMetrics(gscPocketSiteUrl(), pocketTargetPaths(), 7, 'final'),
        fetchGscPathMetrics(gscOpenSiteUrl(), openTargetPaths(), 3, 'final'),
        fetchGscPathMetrics(gscPocketSiteUrl(), pocketTargetPaths(), 3, 'final'),
        fetchGscQueryPageMetrics(gscOpenSiteUrl(), 7, 'final'),
        fetchGscQueryPageMetrics(gscPocketSiteUrl(), 7, 'final'),
        fetchGa4Telemetry(7),
        fetchGa4Telemetry(14),
      ]);

    const applyPages = (
      surface: 'open' | 'pocket',
      result: PromiseSettledResult<Awaited<ReturnType<typeof fetchGscPathMetrics>>>,
      window: '7d' | '72h',
    ) => {
      if (result.status !== 'fulfilled') return;
      for (const row of result.value) {
        const key = `${surface}:${row.path}`;
        const cur = byPath.get(key) || emptyPath(row.path, 0, surface);
        if (window === '7d') {
          byPath.set(key, {
            ...cur,
            impressions_7d: row.impressions,
            clicks_7d: row.clicks,
            position_avg: row.position,
          });
        } else {
          byPath.set(key, {
            ...cur,
            impressions_72h: row.impressions,
            clicks_72h: row.clicks,
          });
        }
      }
    };

    if (openPages.status === 'fulfilled' || pocketPages.status === 'fulfilled') gscStatus = 'OK';
    if (openPages.status === 'rejected') {
      gscStatus = 'ERROR';
      warnings.push(`gsc_open:${(openPages.reason as Error)?.message || 'fail'}`);
    }
    if (pocketPages.status === 'rejected') {
      gscStatus = gscStatus === 'OK' ? 'OK' : 'ERROR';
      warnings.push(`gsc_pocket:${(pocketPages.reason as Error)?.message || 'fail'}`);
    }
    applyPages('open', openPages, '7d');
    applyPages('pocket', pocketPages, '7d');
    applyPages('open', openPages72, '72h');
    applyPages('pocket', pocketPages72, '72h');

    if (openQueries.status === 'fulfilled' && pocketQueries.status === 'fulfilled') {
      queryRows = [...classifyRows(openQueries.value), ...classifyRows(pocketQueries.value)];
    } else {
      gscFreshness = 'incomplete';
      if (openQueries.status === 'rejected') {
        warnings.push(`gsc_query_open:${(openQueries.reason as Error)?.message || 'fail'}`);
      }
      if (pocketQueries.status === 'rejected') {
        warnings.push(`gsc_query_pocket:${(pocketQueries.reason as Error)?.message || 'fail'}`);
      }
    }

    if (ga4Result.status === 'fulfilled') {
      ga4Status = 'OK';
      aeoStatus = 'OK';
      const aeo = buildAeoReferralsPin({
        windowDays: 7,
        sources: ga4Result.value.sources,
      });
      aiSessions7d = aeo.totalSessions;
      if (ga4Prior.status === 'fulfilled') {
        const priorPin = buildAeoReferralsPin({ windowDays: 14, sources: ga4Prior.value.sources });
        const prior7 = Math.max(0, priorPin.totalSessions - aeo.totalSessions);
        aiWowDropPct = prior7 >= 20 ? ((prior7 - aeo.totalSessions) / prior7) * 100 : 0;
      }
      for (const t of CCO_GROWTH_TARGETS) {
        const key = `${t.surface}:${t.target_path}`;
        const cur = byPath.get(key);
        if (!cur) continue;
        byPath.set(key, { ...cur, ai_sessions_7d: aeo.totalSessions, pocket_pro_signups_7d: founders.stripe_paid_keys });
      }
    } else {
      ga4Status = 'ERROR';
      warnings.push(`ga4:${(ga4Result.reason as Error)?.message || 'fail'}`);
    }
  }

  if (bingConfigured()) {
    try {
      const [bing, openBingPages, pocketBingPages] = await Promise.all([
        fetchBingTelemetry(7),
        fetchBingPathMetrics(bingOpenSiteUrl(), openTargetPaths(), 7).catch((e: Error) => {
          warnings.push(`bing_open_paths:${e.message}`);
          return [];
        }),
        fetchBingPathMetrics(bingPocketSiteUrl(), pocketTargetPaths(), 7).catch((e: Error) => {
          warnings.push(`bing_pocket_paths:${e.message}`);
          return [];
        }),
      ]);
      bingStatus = bing.configured && (bing.pocket || bing.open) ? 'OK' : 'ERROR';
      if (!bing.pocket && !bing.open) warnings.push(`bing:${bing.note}`);
      for (const row of [...openBingPages, ...pocketBingPages]) {
        for (const t of CCO_GROWTH_TARGETS) {
          if (t.target_path !== row.path) continue;
          const key = `${t.surface}:${t.target_path}`;
          const cur = byPath.get(key);
          if (!cur) continue;
          if (cur.impressions_7d === 0 && row.impressions > 0) {
            byPath.set(key, {
              ...cur,
              impressions_7d: row.impressions,
              clicks_7d: row.clicks,
              position_avg: row.position,
            });
          }
        }
      }
    } catch (e) {
      bingStatus = 'ERROR';
      warnings.push(`bing:${e instanceof Error ? e.message : 'fail'}`);
    }
  } else {
    warnings.push('bing:NO_TOKEN');
  }

  const envUncitedRaw = process.env.GROWTH_CITATION_UNCITED?.trim();
  let citation: number | null = citationUncited;
  if (envUncitedRaw) {
    const envUncited = Number(envUncitedRaw);
    if (Number.isFinite(envUncited) && envUncited >= 0) citation = envUncited;
  }

  if (!leads72.ok) warnings.push(`firestore_leads:${leads72.error}`);
  if (!leads7.ok) warnings.push(`firestore_leads_7d:${leads7.error}`);

  return {
    at: new Date().toISOString(),
    sources: {
      firestore_leads: leads72.ok && leads7.ok ? 'OK' : 'ERROR',
      gsc: gscStatus,
      ga4: ga4Status,
      bing: bingStatus,
      aeo_hud: aeoStatus,
      stripe: stripeStatus,
    },
    paths: CCO_GROWTH_TARGETS.map((t) => byPath.get(`${t.surface}:${t.target_path}`) || emptyPath(t.target_path, 0, t.surface)),
    query_rows: queryRows,
    founders,
    gsc_freshness: gscFreshness,
    detail: warnings.length > 0 ? `live_partial:${warnings.join('|').slice(0, 240)}` : 'live_gsc_ga4',
    ai_sessions_7d: aiSessions7d,
    ai_wow_drop_pct: aiWowDropPct,
    citation_uncited_engines: citation,
    open_leads_72h: leads72.total,
    open_leads_7d: leads7.total,
  };
}
