import type { PathMetrics, TelemetrySnapshot } from './connectors';
import { GROWTH_SEED_TARGETS } from './connectors';
import type { GrowthCategory, GrowthSurface } from './types';

export type SignalId = 'S1' | 'S2' | 'S3' | 'S4' | 'S5' | 'S6';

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

function targetForPath(path: string) {
  return GROWTH_SEED_TARGETS.find((t) => t.target_path === path);
}

/** S1: striking-distance SERP */
export function evalS1(m: PathMetrics): boolean {
  return m.impressions_7d >= 50 && m.position_avg >= 11 && m.position_avg <= 26 && m.clicks_7d <= 2;
}

/** S2: zero-conversion B2B on architecture / learn (leads over 72h ≈ leads_7d proxy) */
export function evalS2(m: PathMetrics, surface: GrowthSurface): boolean {
  if (surface !== 'open' || m.leads_7d !== 0) return false;
  return m.path.startsWith('/architecture') || m.path === '/learn' || m.path.startsWith('/learn');
}

/** S3: AI referral drop — needs WoW baseline; v1 fires only if ai_sessions provided as current=0 with prior flag */
export function evalS3(m: PathMetrics, wowDropPct?: number): boolean {
  if (wowDropPct == null) return false;
  return wowDropPct >= 40;
}

/** S4: citation drought — needs Marketing matrix; v1 silent unless env provides count */
export function evalS4(uncitedEngines?: number): boolean {
  return typeof uncitedEngines === 'number' && uncitedEngines >= 4;
}

/** S5: feed/robots drift — caller passes verify fail */
export function evalS5(aeoSsotWouldFail?: boolean): boolean {
  return Boolean(aeoSsotWouldFail);
}

/** S6: import wedge CTR */
export function evalS6(m: PathMetrics): boolean {
  if (!m.path.startsWith('/import') && !m.path.startsWith('/compare')) return false;
  if (m.impressions_7d < 30 || m.position_avg > 20 || m.position_avg <= 0) return false;
  const ctr = m.impressions_7d > 0 ? m.clicks_7d / m.impressions_7d : 0;
  return ctr < 0.03;
}

export function detectSignals(
  snapshot: TelemetrySnapshot,
  opts?: {
    lockedUrls?: Set<string>;
    forceSeed?: boolean;
    aeoSsotWouldFail?: boolean;
    citationUncited?: number;
    aiWowDropPct?: number;
  }
): FiredSignal[] {
  const locked = opts?.lockedUrls ?? new Set<string>();
  const fired: FiredSignal[] = [];

  for (const m of snapshot.paths) {
    const target = targetForPath(m.path);
    if (!target) continue;
    if (locked.has(target.target_url)) continue;

    const push = (
      signal_id: SignalId,
      category: GrowthCategory,
      metric: string,
      baseline: number,
      summary: string,
      commercial_ev: number
    ) => {
      fired.push({
        signal_id,
        surface: target.surface,
        target_path: target.target_path,
        target_url: target.target_url,
        category,
        metric,
        baseline_value: baseline,
        window: '7d_rolling',
        summary,
        commercial_ev,
        path_metrics: m,
      });
    };

    if (evalS1(m)) {
      push(
        'S1',
        'serp_ctr',
        'gsc_striking_distance',
        m.position_avg,
        `${m.impressions_7d} impr @ pos ${m.position_avg}, ${m.clicks_7d} clicks`,
        target.surface === 'open' ? 3 : 2
      );
    }
    if (evalS2(m, target.surface)) {
      push(
        'S2',
        'cro_lead_capture',
        'firestore_b2b_lead_rate',
        0,
        `0 Firestore leads on ${m.path} (72h/7d proxy)`,
        m.path.startsWith('/architecture') ? 5 : 4
      );
    }
    const wow = opts?.aiWowDropPct ?? snapshot.ai_wow_drop_pct ?? undefined;
    const uncited = opts?.citationUncited ?? snapshot.citation_uncited_engines ?? undefined;
    if (m.path.startsWith('/architecture') && evalS3(m, wow ?? undefined)) {
      push(
        'S3',
        'aeo_retrieval',
        'ai_referral_sessions_wow',
        wow ?? 0,
        `AI sessions WoW drop ≥40%`,
        3
      );
    }
    if (m.path.startsWith('/architecture') && evalS4(uncited ?? undefined)) {
      push(
        'S4',
        'aeo_retrieval',
        'citation_drought',
        uncited ?? 0,
        `Uncited on ≥4/5 engines`,
        4
      );
    }
    if (m.path.startsWith('/architecture') && evalS5(opts?.aeoSsotWouldFail)) {
      push('S5', 'aeo_retrieval', 'aeo_ssot_drift', 1, 'verify:aeo-ssot would fail', 1);
    }
    if (evalS6(m)) {
      push(
        'S6',
        'serp_ctr',
        'import_wedge_ctr',
        m.clicks_7d / Math.max(1, m.impressions_7d),
        `Low CTR on ${m.path} with impr ${m.impressions_7d}`,
        4
      );
    }
  }

  if (opts?.forceSeed && fired.length === 0) {
    // Activation seed: fabricate S2 for B1 and S6-shaped signal for B2 from fixture zeros
    for (const t of GROWTH_SEED_TARGETS) {
      if (locked.has(t.target_url)) continue;
      const m =
        snapshot.paths.find((p) => p.path === t.target_path) ||
        ({
          path: t.target_path,
          impressions_7d: t.workload === 'B1' ? 100 : 40,
          clicks_7d: 0,
          position_avg: t.workload === 'B1' ? 26 : 18,
          ai_sessions_7d: 0,
          leads_7d: 0,
          pocket_pro_signups_7d: 0,
        } satisfies PathMetrics);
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

  return fired.sort((a, b) => b.commercial_ev - a.commercial_ev);
}
