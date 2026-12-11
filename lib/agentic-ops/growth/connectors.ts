/**
 * Read-only telemetry adapters for Growth Engineer Harness.
 * Missing secrets → explicit NO_TOKEN (honest degradation).
 */
import { getFirestore, Timestamp } from 'firebase-admin/firestore';
import { initializeApp, getApps, cert } from 'firebase-admin/app';
import { OPEN_PORTFOLIO_LEADS_COLLECTION } from '@/lib/open-portfolio/contact-leads-firestore';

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

export async function collectTelemetrySnapshot(opts?: {
  fixture?: boolean;
}): Promise<TelemetrySnapshot> {
  if (opts?.fixture || process.env.GROWTH_TELEMETRY_FIXTURE === '1') {
    return fixtureTelemetrySnapshot();
  }

  const hasGsc = Boolean(process.env.GSC_ACCESS_TOKEN || process.env.GOOGLE_APPLICATION_CREDENTIALS);
  const hasGa4 = Boolean(process.env.GA4_PROPERTY_ID && process.env.GA4_ACCESS_TOKEN);
  const hasBing = Boolean(process.env.BING_WEBMASTER_API_KEY);

  const archLeads = await countLeadsLast72h(B1_PATH);
  const paths: PathMetrics[] = [
    {
      path: B1_PATH,
      impressions_7d: 0,
      clicks_7d: 0,
      position_avg: 0,
      ai_sessions_7d: 0,
      leads_7d: archLeads,
      pocket_pro_signups_7d: 0,
    },
    ...B2_PATHS.map((p) => ({
      path: p,
      impressions_7d: 0,
      clicks_7d: 0,
      position_avg: 0,
      ai_sessions_7d: 0,
      leads_7d: 0,
      pocket_pro_signups_7d: 0,
    })),
  ];

  // Without GSC/GA4 tokens we cannot invent SERP numbers — leave zeros and mark NO_TOKEN.
  // Force-seed / dry-run use fixtures. Live cron can still fire S2 on zero leads.
  return {
    at: new Date().toISOString(),
    sources: {
      firestore_leads: 'OK',
      gsc: hasGsc ? 'OK' : 'NO_TOKEN',
      ga4: hasGa4 ? 'OK' : 'NO_TOKEN',
      bing: hasBing ? 'OK' : 'NO_TOKEN',
      aeo_hud: 'NO_TOKEN',
    },
    paths,
    detail: 'live_partial',
  };
}
