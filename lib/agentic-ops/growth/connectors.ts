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
  gscOpenSiteUrl,
  gscPocketSiteUrl,
} from '@/lib/telemetry/gsc-client';
import { bingConfigured, fetchBingTelemetry } from '@/lib/telemetry/bing-webmaster-client';

export type ConnectorStatus = 'OK' | 'NO_TOKEN' | 'ERROR' | 'FIXTURE';

export interface PathMetrics {
  path: string;
  impressions_7d: number;
  clicks_7d: number;
  position_avg: number;
  ai_sessions_7d: number;
  leads_7d: number;
  pocket_pro_signups_7d: number;
}

export interface TelemetrySnapshot {
  at: string;
  sources: {
    firestore_leads: ConnectorStatus;
    gsc: ConnectorStatus;
    ga4: ConnectorStatus;
    bing: ConnectorStatus;
    aeo_hud: ConnectorStatus;
  };
  paths: PathMetrics[];
  detail?: string;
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

const B1_PATH = '/architecture';
const B2_PATHS = ['/import', '/compare'];

export const GROWTH_SEED_TARGETS = [
  {
    surface: 'open' as const,
    target_path: B1_PATH,
    target_url: 'https://www.openportfolio.co.uk/architecture',
    workload: 'B1',
  },
  {
    surface: 'pocket' as const,
    target_path: '/import',
    target_url: 'https://www.pocketportfolio.app/import',
    workload: 'B2',
  },
  {
    surface: 'pocket' as const,
    target_path: '/compare',
    target_url: 'https://www.pocketportfolio.app/compare',
    workload: 'B2',
  },
];

async function countLeadsLast72h(pathPrefix: string): Promise<number> {
  const since = Timestamp.fromMillis(Date.now() - 72 * 60 * 60 * 1000);
  try {
    const snap = await getDb()
      .collection(OPEN_PORTFOLIO_LEADS_COLLECTION)
      .where('createdAt', '>=', since)
      .limit(200)
      .get();
    return snap.docs.filter((d) => {
      const path = String(d.data().path || '');
      return path === pathPrefix || path.startsWith(pathPrefix);
    }).length;
  } catch {
    return 0;
  }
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
    },
    paths: [
      {
        path: B1_PATH,
        impressions_7d: 100,
        clicks_7d: 0,
        position_avg: 26,
        ai_sessions_7d: 0,
        leads_7d: 0,
        pocket_pro_signups_7d: 0,
      },
      {
        path: '/import',
        impressions_7d: 40,
        clicks_7d: 1,
        position_avg: 18,
        ai_sessions_7d: 2,
        leads_7d: 0,
        pocket_pro_signups_7d: 0,
      },
      {
        path: '/compare',
        impressions_7d: 35,
        clicks_7d: 0,
        position_avg: 15,
        ai_sessions_7d: 1,
        leads_7d: 0,
        pocket_pro_signups_7d: 0,
      },
    ],
    detail: 'fixture_for_dry_run',
  };
}

function emptyPath(path: string, leads = 0): PathMetrics {
  return {
    path,
    impressions_7d: 0,
    clicks_7d: 0,
    position_avg: 0,
    ai_sessions_7d: 0,
    leads_7d: leads,
    pocket_pro_signups_7d: 0,
  };
}

export async function collectTelemetrySnapshot(opts?: {
  fixture?: boolean;
}): Promise<TelemetrySnapshot> {
  if (opts?.fixture || process.env.GROWTH_TELEMETRY_FIXTURE === '1') {
    return fixtureTelemetrySnapshot();
  }

  const archLeads = await countLeadsLast72h(B1_PATH);
  const warnings: string[] = [];
  let gscStatus: ConnectorStatus = 'NO_TOKEN';
  let ga4Status: ConnectorStatus = 'NO_TOKEN';
  let bingStatus: ConnectorStatus = bingConfigured() ? 'OK' : 'NO_TOKEN';
  let aeoStatus: ConnectorStatus = 'NO_TOKEN';

  const byPath = new Map<string, PathMetrics>([
    [B1_PATH, emptyPath(B1_PATH, archLeads)],
    ...B2_PATHS.map((p) => [p, emptyPath(p)] as const),
  ]);

  if (growthSaConfigured()) {
    const [openPages, pocketPages, ga4Result] = await Promise.allSettled([
      fetchGscPathMetrics(gscOpenSiteUrl(), [B1_PATH], 7),
      fetchGscPathMetrics(gscPocketSiteUrl(), B2_PATHS, 7),
      fetchGa4Telemetry(7),
    ]);

    if (openPages.status === 'fulfilled') {
      gscStatus = 'OK';
      for (const row of openPages.value) {
        const cur = byPath.get(row.path) || emptyPath(row.path);
        byPath.set(row.path, {
          ...cur,
          impressions_7d: row.impressions,
          clicks_7d: row.clicks,
          position_avg: row.position,
        });
      }
    } else {
      gscStatus = 'ERROR';
      warnings.push(`gsc_open:${(openPages.reason as Error)?.message || 'fail'}`);
    }

    if (pocketPages.status === 'fulfilled') {
      if (gscStatus !== 'ERROR') gscStatus = 'OK';
      for (const row of pocketPages.value) {
        const cur = byPath.get(row.path) || emptyPath(row.path);
        byPath.set(row.path, {
          ...cur,
          impressions_7d: row.impressions,
          clicks_7d: row.clicks,
          position_avg: row.position,
        });
      }
    } else {
      gscStatus = gscStatus === 'OK' ? 'OK' : 'ERROR';
      warnings.push(`gsc_pocket:${(pocketPages.reason as Error)?.message || 'fail'}`);
    }

    if (ga4Result.status === 'fulfilled') {
      ga4Status = 'OK';
      aeoStatus = 'OK';
      const aeo = buildAeoReferralsPin({
        windowDays: 7,
        sources: ga4Result.value.sources,
      });
      const arch = byPath.get(B1_PATH);
      if (arch) {
        byPath.set(B1_PATH, { ...arch, ai_sessions_7d: aeo.totalSessions });
      }
      const signupEvent = ga4Result.value.conversionEvents.find(
        (e) =>
          e.eventName === 'csv_import_success' ||
          e.eventName === 'developer_utility_conversion'
      );
      for (const p of B2_PATHS) {
        const cur = byPath.get(p);
        if (!cur) continue;
        byPath.set(p, {
          ...cur,
          ai_sessions_7d: aeo.totalSessions,
          pocket_pro_signups_7d: signupEvent?.eventCount ?? 0,
        });
      }
    } else {
      ga4Status = 'ERROR';
      warnings.push(`ga4:${(ga4Result.reason as Error)?.message || 'fail'}`);
    }
  }

  if (bingConfigured()) {
    try {
      const bing = await fetchBingTelemetry(7);
      bingStatus = bing.configured && (bing.pocket || bing.open) ? 'OK' : 'ERROR';
      if (!bing.pocket && !bing.open) warnings.push(`bing:${bing.note}`);
    } catch (e) {
      bingStatus = 'ERROR';
      warnings.push(`bing:${e instanceof Error ? e.message : 'fail'}`);
    }
  }

  return {
    at: new Date().toISOString(),
    sources: {
      firestore_leads: 'OK',
      gsc: gscStatus,
      ga4: ga4Status,
      bing: bingStatus,
      aeo_hud: aeoStatus,
    },
    paths: [B1_PATH, ...B2_PATHS].map((p) => byPath.get(p) || emptyPath(p)),
    detail:
      warnings.length > 0
        ? `live_partial:${warnings.join('|').slice(0, 240)}`
        : 'live_gsc_ga4',
  };
}
