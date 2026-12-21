/**
 * Growth harness E2E integrity — sensors, locks, commercial mutations, loop wiring.
 * npx tsx --env-file=.env.local scripts/growth-harness-integrity.ts
 */
import { collectTelemetrySnapshot, GROWTH_SEED_TARGETS } from '../lib/agentic-ops/growth/connectors';
import { mutateAllowlistedFile, planPatchFiles } from '../lib/agentic-ops/growth/patch';
import { detectSignals } from '../lib/agentic-ops/growth/signals';
import { isRealPromotedShip, listGrowthExperiments } from '../lib/agentic-ops/growth/ledger';
import { readFileSync } from 'fs';
import { join } from 'path';

type Row = { name: string; ok: boolean; detail: string };
const rows: Row[] = [];

function check(name: string, ok: boolean, detail = '') {
  rows.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
}

async function main() {
  const cron = readFileSync(join(process.cwd(), 'app/api/cron/growth-engineer-eval/route.ts'), 'utf8');
  check('cron_maintenance', cron.includes('runGrowthMaintenance') && cron.includes('runGrowthEvalTick'));
  check('cron_max_duration_300', cron.includes('maxDuration = 300'));

  const importSrc = readFileSync(join(process.cwd(), 'app/import/page.tsx'), 'utf8');
  const importMut = mutateAllowlistedFile({
    path: 'app/import/page.tsx',
    content: importSrc,
    parameterClass: 'import_wedge_cta',
    experimentId: 'GRO-INTEGRITY',
  });
  check(
    'import_commercial_mutation',
    importMut.changed &&
      (importMut.content.includes('Import ISA, SIPP and GIA Broker CSVs') ||
        importMut.content.includes('Multi-Broker CSV Import for ISA, SIPP & GIA')) &&
      importMut.content.includes('<h1'),
    importMut.changed ? 'title_and_h1' : 'no_change'
  );

  const plan = planPatchFiles({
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
    plan.files.some((f) => f.path === 'app/open/architecture/page.tsx') &&
      plan.files.some((f) => f.path === 'app/architecture/page.tsx')
  );

  check(
    'seed_includes_learn_and_real_compare',
    GROWTH_SEED_TARGETS.some((t) => t.target_path === '/learn') &&
      GROWTH_SEED_TARGETS.some((t) => t.target_path.includes('uk-portfolio-trackers-without-open-banking'))
  );

  const snap = await collectTelemetrySnapshot();
  check('gsc_live', snap.sources.gsc === 'OK', snap.sources.gsc);
  check('ga4_live', snap.sources.ga4 === 'OK', snap.sources.ga4);
  check(
    'seed_paths_present',
    GROWTH_SEED_TARGETS.every((t) => snap.paths.some((p) => p.path === t.target_path)),
    snap.paths.map((p) => `${p.path}:${p.impressions_7d}i/${p.clicks_7d}c`).join(' | ')
  );

  const experiments = await listGrowthExperiments(160);
  const falseLocks = experiments.filter(
    (e) =>
      e.stage === 'PROMOTED' &&
      !isRealPromotedShip(e) &&
      e.cooldown_until &&
      Date.parse(e.cooldown_until) > Date.now()
  );
  check(
    'no_false_promoted_locks',
    falseLocks.length === 0,
    falseLocks.map((e) => e.experiment_id).join(',') || 'clear'
  );

  const realLocks = experiments.filter(
    (e) =>
      e.stage === 'PROMOTED' &&
      isRealPromotedShip(e) &&
      e.cooldown_until &&
      Date.parse(e.cooldown_until) > Date.now()
  );
  const locked = new Set(realLocks.map((e) => e.target_url));
  const signals = detectSignals(snap, { lockedUrls: locked });
  check(
    'live_signal_or_legit_lock',
    signals.length > 0 || locked.size > 0,
    signals.length
      ? signals
          .slice(0, 4)
          .map((s) => `${s.signal_id}:${s.target_path}`)
          .join(',')
      : `locked:${[...locked].join(',')}`
  );

  const promoted = experiments.filter((e) => e.stage === 'PROMOTED' && isRealPromotedShip(e));
  const overdue72 = promoted.filter((e) => {
    const started = Date.parse(e.attribution?.clock_started_at || '');
    return Number.isFinite(started) && Date.now() - started >= 72 * 3600_000 && !e.attribution?.readout_72h;
  });
  check(
    'readout_72h_wired_in_cron',
    cron.includes('runGrowthMaintenance'),
    overdue72.length ? `pending_until_tick:${overdue72.map((e) => e.experiment_id).join(',')}` : 'none_overdue'
  );

  const failed = rows.filter((r) => !r.ok);
  console.log(JSON.stringify({ ok: failed.length === 0, failed: failed.map((f) => f.name), rows }, null, 2));
  if (failed.length) process.exit(1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
