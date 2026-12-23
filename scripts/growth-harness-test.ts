/**
 * Growth harness contract test — fixture sensors, fail-closed sources, no silent FAIL.
 * npx tsx --env-file=.env.local scripts/growth-harness-test.ts
 */
import { fixtureTelemetrySnapshot, collectTelemetrySnapshot } from '../lib/agentic-ops/growth/connectors';
import { detectSignals } from '../lib/agentic-ops/growth/signals';
import { runGrowthEvalTick } from '../lib/agentic-ops/growth/pipeline';
import { runGrowthIntegrity } from '../lib/agentic-ops/growth/integrity';
import { bingConfigured } from '../lib/telemetry/bing-webmaster-client';

type Row = { name: string; ok: boolean; detail: string };
const rows: Row[] = [];

function check(name: string, ok: boolean, detail = '') {
  rows.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
}

async function main() {
  const fixture = fixtureTelemetrySnapshot();
  check('fixture_has_cco_paths', fixture.paths.length >= 9, String(fixture.paths.length));
  check('fixture_has_cheap_query', fixture.query_rows.some((r) => /cheap portfolio management software/i.test(r.query)));
  check('fixture_founders_pin', Boolean(fixture.founders));

  const fired = detectSignals(fixture, { forceSeed: false });
  check('fixture_signals_not_empty', fired.length > 0, fired.map((s) => `${s.signal_id}:${s.target_path}`).join(','));
  check(
    's1b_cheap_query_visible',
    fired.some((s) => s.signal_id === 'S1b' && s.target_path.includes('cheapest-portfolio-tracker')),
  );

  const dry = await runGrowthEvalTick({ dryRun: true, fixtureTelemetry: true, forceSeed: true });
  check(
    'dry_run_tick_explicit',
    dry.ok === true || Boolean(dry.detail),
    `${dry.ok ? 'ok' : 'not_ok'}:${dry.detail}`,
  );
  if (!dry.ok) {
    check('dry_run_never_silent', Boolean(dry.detail), dry.detail || 'missing_detail');
  }

  const live = await collectTelemetrySnapshot();
  check(
    'live_sources_explicit',
    Object.values(live.sources).every((s) => ['OK', 'NO_TOKEN', 'ERROR', 'FIXTURE'].includes(s)),
    JSON.stringify(live.sources),
  );
  if (!bingConfigured()) {
    check('bing_degraded_explicit', live.sources.bing === 'NO_TOKEN', live.sources.bing);
    check('bing_detail_never_silent', Boolean(live.detail?.includes('bing:NO_TOKEN')), live.detail || '');
  } else {
    check('bing_live_or_error_explicit', live.sources.bing === 'OK' || live.sources.bing === 'ERROR', live.sources.bing);
  }
  check(
    'firestore_leads_not_silent_zero_on_error',
    live.sources.firestore_leads === 'OK' || live.sources.firestore_leads === 'ERROR',
    live.sources.firestore_leads,
  );

  const integrity = await runGrowthIntegrity({ liveTelemetry: true });
  check(
    'integrity_status_explicit',
    ['PASS', 'FAIL', 'DEGRADED'].includes(integrity.status),
    integrity.status,
  );
  if (!integrity.ok) {
    check('integrity_fail_lists_names', integrity.failed.length > 0, integrity.failed.join(','));
  }
  for (const name of integrity.degraded) {
    console.log(`DEGRADED  ${name}`);
  }

  const failed = rows.filter((r) => !r.ok);
  console.log(
    JSON.stringify(
      {
        ok: failed.length === 0 && integrity.ok,
        harness_failed: failed.map((f) => f.name),
        integrity_status: integrity.status,
        integrity_failed: integrity.failed,
        integrity_degraded: integrity.degraded,
        rows,
      },
      null,
      2,
    ),
  );
  if (failed.length || !integrity.ok) process.exit(1);
}

main().catch((e) => {
  console.error('FAIL  harness_test_threw —', e instanceof Error ? e.message : e);
  process.exit(1);
});
