import type { PathMetrics, QueryPageSignalRow, TelemetrySnapshot } from './connectors';
import { CCO_GROWTH_TARGETS, GROWTH_SEED_TARGETS, targetForPath } from './cco-targets';
import type { GrowthCategory, GrowthSurface } from './types';

export type SignalId = 'S1' | 'S1b' | 'S2' | 'S3' | 'S4' | 'S5' | 'S6' | 'S7';

export interface FiredSignal {
  signal_id: SignalId;
  surface: GrowthSurface;
  target_path: string;
  target_url: string;
  category: GrowthCategory;
  metric: string;
  baseline_value: number;
  window: string;
  summary: string;
  commercial_ev: number;
  path_metrics: PathMetrics;
}

function metricsFor(snapshot: TelemetrySnapshot, surface: GrowthSurface, path: string): PathMetrics {
  return (
    snapshot.paths.find((p) => p.path === path && (p.surface ? p.surface === surface : true)) || {
      path,
      surface,
      impressions_7d: 0,
      clicks_7d: 0,
      position_avg: 0,
      impressions_72h: 0,
      clicks_72h: 0,
      ai_sessions_7d: 0,
      leads_7d: 0,
      pocket_pro_signups_7d: 0,
    }
  );
}

/** S1: striking-distance SERP */
export function evalS1(m: PathMetrics): boolean {
  return m.impressions_7d >= 50 && m.position_avg >= 11 && m.position_avg <= 26 && m.clicks_7d <= 2;
}

/** S1b: page-1 CTR collapse on a commercial query or path */
export function evalS1bPath(m: PathMetrics): boolean {
  return m.impressions_7d >= 30 && m.position_avg > 0 && m.position_avg <= 10 && m.clicks_7d <= 1;
}

export function evalS1bQuery(row: QueryPageSignalRow): boolean {
  if (row.bucket === 'brand_collision' || row.bucket === 'farm') return false;
  return row.impressions >= 30 && row.position > 0 && row.position <= 10 && row.clicks <= 1;
}

/** S2: zero-conversion B2B — requires live Open impressions this window */
export function evalS2(
  m: PathMetrics,
  surface: GrowthSurface,
  openLeads72h: number,
): boolean {
  if (surface !== 'open') return false;
  if (m.impressions_7d <= 0) return false;
  if (openLeads72h > 0) return false;
  return m.path.startsWith('/architecture') || m.path === '/learn' || m.path.startsWith('/learn') || m.path === '/';
}

export function evalS3(_m: PathMetrics, wowDropPct?: number): boolean {
  if (wowDropPct == null) return false;
  return wowDropPct >= 40;
}

/** S4 stays silent unless Marketing matrix count is supplied. GA4 sessions are not citations. */
export function evalS4(uncitedEngines?: number): boolean {
  return typeof uncitedEngines === 'number' && uncitedEngines >= 4;
}

export function evalS5(aeoSsotWouldFail?: boolean): boolean {
  return Boolean(aeoSsotWouldFail);
}

export function evalS6(m: PathMetrics): boolean {
  if (!m.path.startsWith('/import') && !m.path.startsWith('/compare')) return false;
  if (m.impressions_7d < 30 || m.position_avg > 20 || m.position_avg <= 0) return false;
  const ctr = m.impressions_7d > 0 ? m.clicks_7d / m.impressions_7d : 0;
  return ctr < 0.03;
}

export function evalS7(snapshot: TelemetrySnapshot): boolean {
  if (!snapshot.founders) return false;
  if (!snapshot.founders.pocket_sponsor_ok) return true;
  const sponsor = snapshot.paths.find((p) => p.path === '/sponsor' && p.surface === 'pocket');
  return Boolean(
    snapshot.founders.stripe_configured &&
      snapshot.founders.stripe_paid_keys === 0 &&
      (sponsor?.impressions_7d ?? 0) >= 1,
  );
}

export function detectSignals(
  snapshot: TelemetrySnapshot,
  opts?: {
    lockedUrls?: Set<string>;
    forceSeed?: boolean;
    aeoSsotWouldFail?: boolean;
    citationUncited?: number;
    aiWowDropPct?: number;
  },
): FiredSignal[] {
  const locked = opts?.lockedUrls ?? new Set<string>();
  const fired: FiredSignal[] = [];
  const openLeads = snapshot.open_leads_72h ?? 0;

  const push = (
    signal_id: SignalId,
    surface: GrowthSurface,
    target_path: string,
    target_url: string,
    category: GrowthCategory,
    metric: string,
    baseline: number,
    summary: string,
    commercial_ev: number,
    path_metrics: PathMetrics,
  ) => {
    if (locked.has(target_url)) return;
    fired.push({
      signal_id,
      surface,
      target_path,
      target_url,
      category,
      metric,
      baseline_value: baseline,
      window: snapshot.gsc_freshness === 'final' ? '7d_final' : '7d_rolling',
      summary,
      commercial_ev,
      path_metrics,
    });
  };

  for (const target of CCO_GROWTH_TARGETS) {
    const m = metricsFor(snapshot, target.surface, target.target_path);
    if (evalS1(m)) {
      push(
        'S1',
        target.surface,
        target.target_path,
        target.target_url,
        'serp_ctr',
        'gsc_striking_distance',
        m.position_avg,
        `${m.impressions_7d} impr @ pos ${m.position_avg}, ${m.clicks_7d} clicks`,
        target.surface === 'open' ? 6 : 4,
        m,
      );
    }
    if (evalS1bPath(m) && target.target_path !== '/') {
      push(
        'S1b',
        target.surface,
        target.target_path,
        target.target_url,
        'serp_ctr',
        'gsc_page1_ctr_collapse',
        m.clicks_7d / Math.max(1, m.impressions_7d),
        `Page-1 CTR collapse on ${target.target_path}: ${m.impressions_7d} impr, ${m.clicks_7d} clicks, pos ${m.position_avg}`,
        target.surface === 'open' ? 7 : 5,
        m,
      );
    }
    if (evalS2(m, target.surface, openLeads)) {
      push(
        'S2',
        target.surface,
        target.target_path,
        target.target_url,
        'cro_lead_capture',
        'firestore_b2b_lead_rate',
        0,
        `0 Firestore Open leads / 72h; ${m.path} ${m.impressions_7d} impr`,
        m.path.startsWith('/architecture') ? 8 : 6,
        m,
      );
    }
    const wow = opts?.aiWowDropPct ?? snapshot.ai_wow_drop_pct ?? undefined;
    const uncited = opts?.citationUncited ?? snapshot.citation_uncited_engines ?? undefined;
    if (target.target_path === '/architecture' && evalS3(m, wow ?? undefined)) {
      push('S3', 'open', '/architecture', target.target_url, 'aeo_retrieval', 'ai_referral_sessions_wow', wow ?? 0, 'AI sessions WoW drop ≥40%', 3, m);
    }
    if (target.target_path === '/architecture' && evalS4(uncited ?? undefined)) {
      push('S4', 'open', '/architecture', target.target_url, 'aeo_retrieval', 'citation_drought', uncited ?? 0, 'Uncited on ≥4/5 engines (matrix)', 4, m);
    }
    if (target.target_path === '/architecture' && evalS5(opts?.aeoSsotWouldFail)) {
      push('S5', 'open', '/architecture', target.target_url, 'aeo_retrieval', 'aeo_ssot_drift', 1, 'verify:aeo-ssot would fail', 2, m);
    }
    if (evalS6(m)) {
      push(
        'S6',
        target.surface,
        target.target_path,
        target.target_url,
        'serp_ctr',
        'import_wedge_ctr',
        m.clicks_7d / Math.max(1, m.impressions_7d),
        `Low CTR on ${m.path} with impr ${m.impressions_7d}`,
        5,
        m,
      );
    }
  }

  for (const row of snapshot.query_rows || []) {
    if (!evalS1bQuery(row)) continue;
    const target =
      targetForPath(row.path, row.surface) ||
      CCO_GROWTH_TARGETS.find((t) => t.surface === row.surface && (row.path === t.target_path || row.path.startsWith(`${t.target_path}/`)));
    if (!target) continue;
    const m = metricsFor(snapshot, target.surface, target.target_path);
    push(
      'S1b',
      target.surface,
      target.target_path,
      target.target_url,
      'serp_ctr',
      'gsc_query_page1_ctr_collapse',
      row.position,
      `Query "${row.query}" → ${row.path}: ${row.impressions} impr, ${row.clicks} clicks, pos ${row.position}`,
      target.surface === 'open' ? 7 : 6,
      m,
    );
  }

  if (evalS7(snapshot)) {
    const sponsor = targetForPath('/sponsor', 'pocket');
    if (sponsor) {
      const m = metricsFor(snapshot, 'pocket', '/sponsor');
      push(
        'S7',
        'pocket',
        '/sponsor',
        sponsor.target_url,
        'cro_lead_capture',
        'founders_path_integrity',
        snapshot.founders?.stripe_paid_keys ?? 0,
        snapshot.founders?.detail || 'founders_pin_missing',
        snapshot.founders.pocket_sponsor_ok ? 5 : 9,
        m,
      );
    }
  }

  if (opts?.forceSeed && fired.length === 0) {
    for (const t of GROWTH_SEED_TARGETS.filter((x) => x.workload === 'B1' || x.workload === 'B2')) {
      if (locked.has(t.target_url)) continue;
      const m = metricsFor(snapshot, t.surface, t.target_path);
      fired.push({
        signal_id: t.workload === 'B1' ? 'S2' : 'S6',
        surface: t.surface,
        target_path: t.target_path,
        target_url: t.target_url,
        category: t.workload === 'B1' ? 'cro_lead_capture' : 'serp_ctr',
        metric: t.workload === 'B1' ? 'force_seed_b1' : 'force_seed_b2',
        baseline_value: 0,
        window: '7d_rolling',
        summary: `FORCE_SEED ${t.workload} ${t.target_path}`,
        commercial_ev: t.surface === 'open' ? 5 : 4,
        path_metrics: m,
      });
    }
  }

  const dedup = new Map<string, FiredSignal>();
  for (const s of fired.sort((a, b) => b.commercial_ev - a.commercial_ev)) {
    const key = `${s.signal_id}:${s.surface}:${s.target_path}`;
    if (!dedup.has(key)) dedup.set(key, s);
  }
  return [...dedup.values()].sort((a, b) => b.commercial_ev - a.commercial_ev);
}
