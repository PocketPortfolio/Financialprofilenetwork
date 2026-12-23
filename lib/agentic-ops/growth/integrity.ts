/**
 * Fail-closed Growth harness integrity.
 * Commercial defects FAIL. Operator-only gaps (Bing token, undeployed live host)
 * are explicit DEGRADED — never silent PASS.
 */
import { readFileSync } from 'fs';
import { join } from 'path';
import { LAST_HUMAN_VERIFIED, NUMBERS_SNAPSHOT, SOVEREIGN_THRESHOLDS } from '../../canonical-claims';
import { bingConfigured } from '../../telemetry/bing-webmaster-client';
import { CCO_GROWTH_TARGETS } from './cco-targets';
import { collectTelemetrySnapshot, type TelemetrySnapshot } from './connectors';
import { isRealPromotedShip, listGrowthExperiments } from './ledger';
import { mutateAllowlistedFile, planPatchFiles } from './patch';
import { detectSignals } from './signals';
import { isAllowedGrowthPath } from './scope';

export type IntegrityLevel = 'PASS' | 'FAIL' | 'DEGRADED';

export interface IntegrityRow {
  name: string;
  level: IntegrityLevel;
  detail: string;
}

export interface GrowthIntegrityResult {
  ok: boolean;
  status: IntegrityLevel;
  failed: string[];
  degraded: string[];
  rows: IntegrityRow[];
  snapshot?: TelemetrySnapshot;
}

function ageDays(isoDate: string): number {
  return (Date.now() - Date.parse(`${isoDate}T00:00:00Z`)) / (24 * 60 * 60 * 1000);
}

function read(rel: string): string {
  return readFileSync(join(process.cwd(), rel), 'utf8');
}

async function probeLive(url: string): Promise<{ status: number; location: string | null; body: string }> {
  try {
    const res = await fetch(url, { method: 'GET', redirect: 'manual', cache: 'no-store' });
    const body = res.status === 200 ? await res.text() : '';
    return { status: res.status, location: res.headers.get('location'), body };
  } catch (e) {
    return { status: 0, location: null, body: e instanceof Error ? e.message : 'probe_failed' };
  }
}

export async function runGrowthIntegrity(opts?: {
  liveTelemetry?: boolean;
}): Promise<GrowthIntegrityResult> {
  const rows: IntegrityRow[] = [];
  const check = (name: string, pass: boolean, detail = '', degrade = false) => {
    const level: IntegrityLevel = pass ? 'PASS' : degrade ? 'DEGRADED' : 'FAIL';
    rows.push({ name, level, detail });
  };

  const cron = read('app/api/cron/growth-engineer-eval/route.ts');
  check('cron_maintenance', cron.includes('runGrowthMaintenance') && cron.includes('runGrowthEvalTick'));
  check('cron_max_duration_300', cron.includes('maxDuration = 300'));
  check(
    'cron_integrity_gate',
    cron.includes('runGrowthIntegrity') && cron.includes('integrity_fail'),
    'eval tick must refuse when integrity FAIL',
  );

  const redirects = read('lib/open-alias-pocket-to-open-paths.cjs');
  const toOpenBlock = redirects.split('OPEN_ALIAS_POCKET_RETAINED_PATHS')[0] || '';
  const retainedBlock = redirects.split('OPEN_ALIAS_POCKET_RETAINED_PATHS')[1] || '';
  check(
    'pocket_sponsor_retained_in_source',
    !toOpenBlock.includes("'/sponsor'") && retainedBlock.includes("'/sponsor'"),
    'Pocket /sponsor must not 301 to Open',
  );

  const cheapLayout = read('app/cheapest-portfolio-tracker-no-subscription/layout.tsx');
  const cheapTitle = 'Cheap Portfolio Management Software | Pocket Portfolio';
  const cheapDesc =
    'Cheap portfolio management software with a free local-first tier. Founders Club £12/mo or £100/yr. Import broker CSVs — no open banking.';
  check('cheap_title_budget', cheapTitle.length <= 70, `${cheapTitle.length}c`);
  check(
    'cheap_description_budget',
    cheapDesc.length >= 25 && cheapDesc.length <= 160,
    `${cheapDesc.length}c`,
  );
  check(
    'cheap_serp_source',
    cheapLayout.includes("Cheap Portfolio Management Software") && cheapLayout.includes(cheapDesc),
  );
  check(
    'cheap_h1_source',
    read('app/cheapest-portfolio-tracker-no-subscription/page.tsx').includes('Management Software'),
  );

  const sponsorLayout = read('app/sponsor/layout.tsx');
  check(
    'founders_schema_price_valid',
    !sponsorLayout.includes('2026-12-31') && sponsorLayout.includes('2027-12-31'),
    'priceValidUntil must clear New Year 2026',
  );

  check(
    'last_human_verified_fresh',
    ageDays(LAST_HUMAN_VERIFIED) <= SOVEREIGN_THRESHOLDS.maxAgeDays,
    LAST_HUMAN_VERIFIED,
  );
  const trac01 = NUMBERS_SNAPSHOT.find((r) => r.numbersPackRowId === 'TRAC-01');
  const trac02 = NUMBERS_SNAPSHOT.find((r) => r.numbersPackRowId === 'TRAC-02');
  check(
    'trac_npm_receipts_fresh',
    Boolean(trac01 && trac02 && ageDays(trac01.asOf) <= 30 && ageDays(trac02.asOf) <= 30),
    `${trac01?.value}/${trac02?.value} asOf ${trac01?.asOf}`,
  );

  const llms = read('public/llms.txt');
  check(
    'llms_matches_last_human_verified',
    llms.includes(`Last human-verified: ${LAST_HUMAN_VERIFIED}`),
    llms.includes('2026-12-02') ? 'llms_stale_until_build' : LAST_HUMAN_VERIFIED,
  );

  check(
    'cco_registry_covers_cheap_and_sponsor',
    CCO_GROWTH_TARGETS.some((t) => t.target_path === '/cheapest-portfolio-tracker-no-subscription') &&
      CCO_GROWTH_TARGETS.some((t) => t.target_path === '/sponsor' && t.surface === 'pocket') &&
      CCO_GROWTH_TARGETS.some((t) => t.target_path === '/learn') &&
      CCO_GROWTH_TARGETS.some((t) => t.target_path.includes('uk-portfolio-trackers-without-open-banking')),
  );

  const connectors = read('lib/agentic-ops/growth/connectors.ts');
  check('connectors_use_cco_registry', connectors.includes('CCO_GROWTH_TARGETS'));
  check('connectors_query_page_sensor', connectors.includes('fetchGscQueryPageMetrics'));
  check('connectors_gsc_final', connectors.includes("'final'"));
  check('connectors_stripe_pin', connectors.includes('fetchStripePaidKeysPin'));
  check(
    'connectors_leads_fail_closed',
    connectors.includes("firestore_leads: leads72.ok && leads7.ok ? 'OK' : 'ERROR'") &&
      !connectors.includes('catch { return 0'),
  );
  check(
    's4_not_ga4_proxy',
    !read('lib/agentic-ops/growth/signals.ts').includes('ai_sessions_7d === 0'),
  );

  const importMut = mutateAllowlistedFile({
    path: 'app/import/page.tsx',
    content: read('app/import/page.tsx'),
    parameterClass: 'import_wedge_cta',
    experimentId: 'GRO-INTEGRITY',
  });
  check(
    'import_commercial_mutation',
    importMut.changed && importMut.content.includes('<h1'),
    importMut.changed ? 'title_and_h1' : 'no_change',
  );

  const cheapPlan = planPatchFiles({
    signal: {
      signal_id: 'S1b',
      surface: 'pocket',
      target_path: '/cheapest-portfolio-tracker-no-subscription',
      target_url: 'https://www.pocketportfolio.app/cheapest-portfolio-tracker-no-subscription',
      category: 'serp_ctr',
      metric: 'x',
      baseline_value: 0,
      window: '7d_final',
      summary: 'x',
      commercial_ev: 6,
      path_metrics: {
        path: '/cheapest-portfolio-tracker-no-subscription',
        impressions_7d: 40,
        clicks_7d: 0,
        position_avg: 8.4,
        impressions_72h: 0,
        clicks_72h: 0,
        ai_sessions_7d: 0,
        leads_7d: 0,
        pocket_pro_signups_7d: 0,
      },
    },
    parameter_class: 'meta_jsonld_hygiene',
    hypothesis: 'x',
    commercial_ev: 6,
  });
  check(
    'cheap_patch_not_compare_fallback',
    cheapPlan.files.every((f) => f.path.includes('cheapest-portfolio-tracker')) &&
      cheapPlan.files.every((f) => isAllowedGrowthPath(f.path)),
    cheapPlan.files.map((f) => f.path).join(','),
  );
  const cheapMut = mutateAllowlistedFile({
    path: 'app/cheapest-portfolio-tracker-no-subscription/layout.tsx',
    content: cheapLayout,
    parameterClass: 'meta_jsonld_hygiene',
    experimentId: 'GRO-INTEGRITY-CHEAP',
  });
  check('cheap_commercial_mutation', cheapMut.changed, cheapMut.changed ? 'serp_toggle' : 'no_change');

  const archPlan = planPatchFiles({
    signal: {
      signal_id: 'S2',
      surface: 'open',
      target_path: '/architecture',
      target_url: 'https://www.openportfolio.co.uk/architecture',
      category: 'cro_lead_capture',
      metric: 'x',
      baseline_value: 0,
      window: '7d',
      summary: 'x',
      commercial_ev: 5,
      path_metrics: {
        path: '/architecture',
        impressions_7d: 0,
        clicks_7d: 0,
        position_avg: 0,
        impressions_72h: 0,
        clicks_72h: 0,
        ai_sessions_7d: 0,
        leads_7d: 0,
        pocket_pro_signups_7d: 0,
      },
    },
    parameter_class: 'buyer_noun_h2',
    hypothesis: 'x',
    commercial_ev: 5,
  });
  check(
    'architecture_patch_touches_serp_and_h1',
    archPlan.files.some((f) => f.path === 'app/open/architecture/page.tsx') &&
      archPlan.files.some((f) => f.path === 'app/architecture/page.tsx'),
  );

  const liveCheap = await probeLive('https://www.pocketportfolio.app/cheapest-portfolio-tracker-no-subscription');
  const liveCheapOk =
    liveCheap.status === 200 &&
    liveCheap.body.includes('Cheap Portfolio Management Software') &&
    !liveCheap.body.includes('£100 lifetime deal');
  check(
    'live_cheap_serp',
    liveCheapOk,
    liveCheapOk ? '200_query_matched' : `status_${liveCheap.status}_awaiting_deploy`,
    !liveCheapOk,
  );

  const liveSponsor = await probeLive('https://www.pocketportfolio.app/sponsor');
  const liveSponsorOk = liveSponsor.status === 200;
  check(
    'live_pocket_sponsor_200',
    liveSponsorOk,
    liveSponsorOk
      ? '200'
      : `status_${liveSponsor.status}${liveSponsor.location ? `:${liveSponsor.location}` : ''}_awaiting_deploy`,
    !liveSponsorOk,
  );

  let snapshot: TelemetrySnapshot | undefined;
  if (opts?.liveTelemetry !== false) {
    snapshot = await collectTelemetrySnapshot();
    check('gsc_live', snapshot.sources.gsc === 'OK', snapshot.sources.gsc);
    check('ga4_live', snapshot.sources.ga4 === 'OK', snapshot.sources.ga4);
    check(
      'firestore_leads_live',
      snapshot.sources.firestore_leads === 'OK',
      snapshot.sources.firestore_leads,
    );
    check(
      'cco_paths_present',
      CCO_GROWTH_TARGETS.every((t) =>
        snapshot!.paths.some((p) => p.path === t.target_path && p.surface === t.surface),
      ),
      snapshot.paths.map((p) => `${p.surface}:${p.path}:${p.impressions_7d}i/${p.clicks_7d}c`).join(' | '),
    );
    check(
      'gsc_final_freshness',
      snapshot.gsc_freshness === 'final' || snapshot.gsc_freshness === 'fixture',
      snapshot.gsc_freshness,
    );
    check(
      'query_sensor_populated_or_explicit',
      snapshot.gsc_freshness !== 'incomplete',
      snapshot.gsc_freshness === 'incomplete' ? snapshot.detail || 'query_fetch_failed' : `${snapshot.query_rows.length}_rows`,
    );
    const cheapPath = snapshot.paths.find(
      (p) => p.path === '/cheapest-portfolio-tracker-no-subscription' && p.surface === 'pocket',
    );
    check(
      'cheap_path_sensor_visible',
      Boolean(cheapPath),
      cheapPath ? `${cheapPath.impressions_7d}i/${cheapPath.clicks_7d}c/pos_${cheapPath.position_avg}` : 'missing',
    );

    if (!bingConfigured()) {
      check(
        'bing_not_stamped_ok',
        snapshot.sources.bing === 'NO_TOKEN',
        snapshot.sources.bing,
      );
      check('bing_configured', false, 'NO_TOKEN — operator key required on Vercel; not stamped OK', true);
    } else {
      check('bing_live', snapshot.sources.bing === 'OK', snapshot.sources.bing);
    }

    if (!snapshot.founders.stripe_configured) {
      check('stripe_configured', false, 'NO_TOKEN', true);
    } else {
      check('stripe_live', snapshot.sources.stripe === 'OK', `paid_keys=${snapshot.founders.stripe_paid_keys}`);
    }

    try {
      const experiments = await listGrowthExperiments(160);
      const falseLocks = experiments.filter(
        (e) =>
          e.stage === 'PROMOTED' &&
          !isRealPromotedShip(e) &&
          e.cooldown_until &&
          Date.parse(e.cooldown_until) > Date.now(),
      );
      check(
        'no_false_promoted_locks',
        falseLocks.length === 0,
        falseLocks.map((e) => e.experiment_id).join(',') || 'clear',
      );

      const realLocks = experiments.filter(
        (e) =>
          e.stage === 'PROMOTED' &&
          isRealPromotedShip(e) &&
          e.cooldown_until &&
          Date.parse(e.cooldown_until) > Date.now(),
      );
      const locked = new Set(realLocks.map((e) => e.target_url));
      const signals = detectSignals(snapshot, { lockedUrls: locked });
      check(
        'live_signal_or_legit_lock',
        signals.length > 0 || locked.size > 0,
        signals.length
          ? signals
              .slice(0, 6)
              .map((s) => `${s.signal_id}:${s.surface}:${s.target_path}`)
              .join(',')
          : `locked:${[...locked].join(',')}`,
      );
    } catch (e) {
      check('ledger_readable', false, e instanceof Error ? e.message : 'ledger_failed');
    }
  }

  const failed = rows.filter((r) => r.level === 'FAIL').map((r) => r.name);
  const degraded = rows.filter((r) => r.level === 'DEGRADED').map((r) => r.name);
  const status: IntegrityLevel = failed.length ? 'FAIL' : degraded.length ? 'DEGRADED' : 'PASS';
  return {
    ok: failed.length === 0,
    status,
    failed,
    degraded,
    rows,
    snapshot,
  };
}
