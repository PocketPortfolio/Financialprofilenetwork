/**
 * Fail-closed Growth harness integrity for the Vercel runtime.
 * Commercial defects FAIL. Operator-only gaps (Bing token, undeployed live host)
 * are explicit DEGRADED — never silent PASS.
 *
 * Runtime checks use imported modules, live HTTP, sensors, and the ledger.
 * Source-shape assertions stay in unit tests — serverless functions do not ship
 * `app/**` or cron route source on disk.
 */
import { LAST_HUMAN_VERIFIED, NUMBERS_SNAPSHOT, SOVEREIGN_THRESHOLDS } from '../../canonical-claims';
import { bingConfigured } from '../../telemetry/bing-webmaster-client';
import { CCO_GROWTH_TARGETS } from './cco-targets';
import { collectTelemetrySnapshot, type TelemetrySnapshot } from './connectors';
import { isRealPromotedShip, listAllGrowthExperiments, listGrowthExperiments } from './ledger';
import { planPatchFiles } from './patch';
import { detectSignals } from './signals';
import { isAllowedGrowthPath } from './scope';
import { growthFieldVariants, listGrowthContracts, verifyGrowthAlignment } from './contract';
import { GrowthGateChain, verifyPreapprovalGates } from './step-gates';
import { GROWTH_STEPS } from './types';
import { findGrowthConflict } from './reservation';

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

async function probeLive(url: string): Promise<{ status: number; location: string | null; body: string }> {
  try {
    const res = await fetch(url, { method: 'GET', redirect: 'manual', cache: 'no-store' });
    const body = res.status === 200 ? await res.text() : '';
    return { status: res.status, location: res.headers.get('location'), body };
  } catch (e) {
    return { status: 0, location: null, body: e instanceof Error ? e.message : 'probe_failed' };
  }
}

function finish(rows: IntegrityRow[], snapshot?: TelemetrySnapshot): GrowthIntegrityResult {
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

export async function runGrowthIntegrity(opts?: {
  liveTelemetry?: boolean;
}): Promise<GrowthIntegrityResult> {
  const rows: IntegrityRow[] = [];
  const check = (name: string, pass: boolean, detail = '', degrade = false) => {
    const level: IntegrityLevel = pass ? 'PASS' : degrade ? 'DEGRADED' : 'FAIL';
    rows.push({ name, level, detail });
  };

  try {
    check(
      'cco_registry_covers_cheap_and_sponsor',
      CCO_GROWTH_TARGETS.some((t) => t.target_path === '/cheapest-portfolio-tracker-no-subscription') &&
        CCO_GROWTH_TARGETS.some((t) => t.target_path === '/sponsor' && t.surface === 'pocket') &&
        CCO_GROWTH_TARGETS.some((t) => t.target_path === '/learn') &&
        CCO_GROWTH_TARGETS.some((t) => t.target_path.includes('uk-portfolio-trackers-without-open-banking')),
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
      'architecture_heading_patch_matches_hypothesis',
      archPlan.files.some((f) => f.path === 'lib/aeo/open-buyer-diligence.ts') &&
        archPlan.files.some((f) => f.path === 'app/architecture/page.tsx') &&
        !archPlan.files.some((f) => f.path === 'app/open/architecture/page.tsx'),
      archPlan.files.map((f) => f.path).join(','),
    );

    const contracts = listGrowthContracts();
    const unsupported = CCO_GROWTH_TARGETS.filter(
      (t) =>
        !(t.surface === 'open' && t.target_path === '/tier1designpartner') &&
        !contracts.some((c) => c.surface === t.surface && c.target_path === t.target_path),
    );
    const invalidContracts = contracts.filter(
      (c) => !c.files.length || c.files.some((f) => !isAllowedGrowthPath(f)),
    );
    check(
      'hypothesis_contracts_cover_active_targets',
      unsupported.length === 0 && invalidContracts.length === 0,
      [...unsupported.map((t) => `${t.surface}${t.target_path}`), ...invalidContracts.map((c) => c.hypothesis)].join(',') ||
        `${contracts.length}_contracts`,
    );

    const chain = new GrowthGateChain();
    let blockedOutOfOrder = false;
    let executedOutOfOrder = false;
    try {
      await chain.run('merge', () => {
        executedOutOfOrder = true;
        return { ok: true, detail: 'unexpected' };
      });
    } catch {
      blockedOutOfOrder = true;
    }
    check(
      'sequential_step_gates_enforced',
      blockedOutOfOrder && !executedOutOfOrder,
      `${GROWTH_STEPS.length}_ordered_steps`,
    );

    const importPlan = planPatchFiles({
      signal: {
        signal_id: 'S6',
        surface: 'pocket',
        target_path: '/import',
        target_url: 'https://www.pocketportfolio.app/import',
        category: 'serp_ctr',
        metric: 'x',
        baseline_value: 0,
        window: '7d',
        summary: 'x',
        commercial_ev: 5,
        path_metrics: {
          path: '/import',
          impressions_7d: 40,
          clicks_7d: 0,
          position_avg: 12,
          impressions_72h: 0,
          clicks_72h: 0,
          ai_sessions_7d: 0,
          leads_7d: 0,
          pocket_pro_signups_7d: 0,
        },
      },
      parameter_class: 'import_wedge_cta',
      hypothesis: 'x',
      commercial_ev: 5,
    });
    check(
      'import_patch_targets_import_page',
      importPlan.files.some((f) => f.path === 'app/import/page.tsx') &&
        importPlan.files.every((f) => isAllowedGrowthPath(f.path)),
      importPlan.files.map((f) => f.path).join(','),
    );

    const liveCheap = await probeLive('https://www.pocketportfolio.app/cheapest-portfolio-tracker-no-subscription');
    const liveCheapOk =
      liveCheap.status === 200 &&
      growthFieldVariants('cheap_title').some((title) =>
        liveCheap.body.replace(/<[^>]+>/g, '').includes(title.replace(/ \| Pocket Portfolio$/, '')),
      ) &&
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
    const sponsorSchemaOk =
      liveSponsorOk &&
      liveSponsor.body.includes('2027-12-31') &&
      !liveSponsor.body.includes('2026-12-31');
    check(
      'founders_schema_price_valid',
      sponsorSchemaOk,
      sponsorSchemaOk ? 'priceValidUntil_clears_2026' : `status_${liveSponsor.status}_schema_mismatch`,
      !sponsorSchemaOk,
    );

    const liveLlms = await probeLive('https://www.pocketportfolio.app/llms.txt');
    const llmsOk =
      liveLlms.status === 200 && liveLlms.body.includes(`Last human-verified: ${LAST_HUMAN_VERIFIED}`);
    check(
      'llms_matches_last_human_verified',
      llmsOk,
      llmsOk ? LAST_HUMAN_VERIFIED : `status_${liveLlms.status}_llms_mismatch`,
      !llmsOk,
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
        const allExperiments = await listAllGrowthExperiments();
        const invalidPending = allExperiments.filter((e) => {
          if (e.source === 'synthetic_dry_run' || e.stage !== 'HITL_AWAITING') return false;
          return (
            !verifyPreapprovalGates(e).ok ||
            !verifyGrowthAlignment(e).ok ||
            Boolean(findGrowthConflict(e, allExperiments))
          );
        });
        check(
          'pending_approvals_have_verified_changes',
          invalidPending.length === 0,
          invalidPending.map((e) => e.experiment_id).join(',') || 'clear',
        );

        const unverified = allExperiments.filter(
          (e) =>
            e.gate_version === 2 &&
            e.source !== 'synthetic_dry_run' &&
            (e.stage === 'MERGED_PENDING_VERIFY' ||
              (e.stage === 'PROMOTED' &&
                (e.step_gates?.production?.status !== 'PASS' ||
                  e.step_gates?.indexnow?.status !== 'PASS'))),
        );
        check(
          'merged_experiments_verified_in_production',
          unverified.length === 0,
          unverified.map((e) => `${e.experiment_id}:${e.stage}`).join(',') || 'clear',
        );

        const legacyMismatches = realLocks.filter(
          (e) =>
            e.gate_version !== 2 &&
            e.surface === 'open' &&
            e.target_path === '/' &&
            e.parameter_class === 'buyer_noun_h2' &&
            e.files_touched?.length === 1 &&
            e.files_touched[0] === 'app/open/page.tsx',
        );
        check(
          'no_mismatched_legacy_observation_locks',
          legacyMismatches.length === 0,
          legacyMismatches.map((e) => e.experiment_id).join(',') || 'clear',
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

    return finish(rows, snapshot);
  } catch (e) {
    check('integrity_threw', false, e instanceof Error ? e.message : 'integrity_threw');
    return finish(rows);
  }
}
