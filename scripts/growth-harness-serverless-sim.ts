/**
 * Simulate Vercel function FS: integrity must not ENOENT when source files are absent.
 * npx tsx --env-file=.env.local scripts/growth-harness-serverless-sim.ts
 *
 * Does not deploy. Does not invoke production cron.
 */
import { mkdtempSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { runGrowthIntegrity } from '../lib/agentic-ops/growth/integrity';
import { runGrowthEvalTick } from '../lib/agentic-ops/growth/pipeline';
import { shouldPageGrowthStall } from '../lib/agentic-ops/growth/heartbeat';

async function main() {
  const original = process.cwd();
  const empty = mkdtempSync(join(tmpdir(), 'growth-serverless-'));
  const rows: Array<{ name: string; ok: boolean; detail: string }> = [];
  const check = (name: string, ok: boolean, detail = '') => {
    rows.push({ name, ok, detail });
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
  };

  try {
    process.chdir(empty);
    let threw = false;
    let integrityDetail = '';
    try {
      const integrity = await runGrowthIntegrity({ liveTelemetry: false });
      integrityDetail = `${integrity.status}:${integrity.failed.join(',') || 'none'}`;
      check(
        'serverless_cwd_integrity_no_enoent',
        integrity.rows.every((r) => !String(r.detail).includes('ENOENT')),
        integrityDetail,
      );
      check(
        'serverless_cwd_integrity_returns',
        ['PASS', 'FAIL', 'DEGRADED'].includes(integrity.status),
        integrity.status,
      );
    } catch (e) {
      threw = true;
      integrityDetail = e instanceof Error ? e.message : 'threw';
    }
    check('serverless_cwd_integrity_does_not_throw', !threw, integrityDetail);

    const stall = shouldPageGrowthStall({
      lastTickAt: new Date(Date.now() - 8 * 3600_000).toISOString(),
    });
    check('stall_detector_pages_after_silence', stall.page && stall.reason === 'tick_stale', stall.reason);
  } finally {
    process.chdir(original);
    rmSync(empty, { recursive: true, force: true });
  }

  process.env.GROWTH_OPS_ALERT_DISABLE = '1';
  const dry = await runGrowthEvalTick({ dryRun: true, fixtureTelemetry: true, forceSeed: true });
  check(
    'fixture_dry_run_explicit',
    Boolean(dry.detail),
    `${dry.ok ? 'ok' : 'not_ok'}:${dry.detail}`,
  );

  const failed = rows.filter((r) => !r.ok);
  console.log(JSON.stringify({ ok: failed.length === 0, failed: failed.map((f) => f.name), rows }, null, 2));
  if (failed.length) process.exit(1);
}

main().catch((e) => {
  console.error('FAIL  serverless_sim_threw —', e instanceof Error ? e.message : e);
  process.exit(1);
});
