/**
 * CCO × Growth harness alignment — registry, sensors, signals, patch scope.
 * npx tsx --env-file=.env.local scripts/growth-cco-alignment.ts
 */
import { CCO_GROWTH_TARGETS } from '../lib/agentic-ops/growth/cco-targets';
import { collectTelemetrySnapshot, fixtureTelemetrySnapshot } from '../lib/agentic-ops/growth/connectors';
import { detectSignals, evalS2, evalS4 } from '../lib/agentic-ops/growth/signals';
import { planPatchFiles } from '../lib/agentic-ops/growth/patch';
import { isAllowedGrowthPath } from '../lib/agentic-ops/growth/scope';
import { pickNextHypothesis } from '../lib/agentic-ops/growth/analyst';

type Row = { name: string; ok: boolean; detail: string };
const rows: Row[] = [];

function check(name: string, ok: boolean, detail = '') {
  rows.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
}

async function main() {
  check(
    'cco_open_lead_surfaces_first',
    CCO_GROWTH_TARGETS[0]?.target_path === '/architecture' &&
      CCO_GROWTH_TARGETS[1]?.target_path === '/learn',
  );
  check(
    'cco_includes_cheap_query_url',
    CCO_GROWTH_TARGETS.some((t) => t.target_path === '/cheapest-portfolio-tracker-no-subscription'),
  );
  check(
    'cco_includes_pocket_sponsor',
    CCO_GROWTH_TARGETS.some((t) => t.surface === 'pocket' && t.target_path === '/sponsor'),
  );

  const fixture = fixtureTelemetrySnapshot();
  const fired = detectSignals(fixture, { forceSeed: false });
  check(
    'fixture_fires_cheap_s1b',
    fired.some(
      (s) => s.signal_id === 'S1b' && s.target_path === '/cheapest-portfolio-tracker-no-subscription',
    ),
    fired.map((s) => `${s.signal_id}:${s.target_path}`).join(','),
  );
  check(
    's2_silent_on_zero_impressions',
    evalS2(
      {
        path: '/architecture',
        impressions_7d: 0,
        clicks_7d: 0,
        position_avg: 0,
        ai_sessions_7d: 0,
        leads_7d: 0,
        pocket_pro_signups_7d: 0,
      },
      'open',
      0,
    ) === false,
  );
  check('s4_silent_without_matrix', evalS4(undefined) === false && evalS4(3) === false);

  const cheapHyp = await pickNextHypothesis(
    fired.filter((s) => s.target_path === '/cheapest-portfolio-tracker-no-subscription'),
  );
  if (!cheapHyp) {
    check('cheap_hypothesis_planned', false, 'no_hypothesis');
  } else {
    const plan = planPatchFiles(cheapHyp);
    check(
      'cheap_hypothesis_patches_cheap_files',
      plan.files.every((f) => f.path.includes('cheapest-portfolio-tracker') && isAllowedGrowthPath(f.path)),
      plan.files.map((f) => f.path).join(','),
    );
  }

  const live = await collectTelemetrySnapshot();
  check('live_gsc_ok', live.sources.gsc === 'OK', live.sources.gsc);
  check(
    'live_registry_paths_sensed',
    CCO_GROWTH_TARGETS.every((t) => live.paths.some((p) => p.path === t.target_path && p.surface === t.surface)),
    live.paths.map((p) => `${p.surface}:${p.path}`).join(','),
  );
  const cheapQuery = (live.query_rows || []).filter((r) =>
    /cheap portfolio management software/i.test(r.query),
  );
  check(
    'live_query_sensor_can_see_cheap_query_or_explicit_empty',
    live.gsc_freshness !== 'incomplete',
    cheapQuery.length
      ? cheapQuery
          .map((r) => `${r.query}|${r.path}|${r.impressions}i/${r.clicks}c/pos_${r.position}`)
          .join(' ; ')
      : `no_row_in_${live.query_rows.length}_queries`,
  );

  const failed = rows.filter((r) => !r.ok);
  console.log(JSON.stringify({ ok: failed.length === 0, failed: failed.map((f) => f.name), rows }, null, 2));
  if (failed.length) process.exit(1);
}

main().catch((e) => {
  console.error('FAIL  alignment_script_threw —', e instanceof Error ? e.message : e);
  process.exit(1);
});
