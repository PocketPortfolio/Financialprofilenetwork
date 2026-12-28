import { describe, expect, it } from 'vitest';
import { readFileSync } from 'fs';
import { join } from 'path';

describe('growth scope + §6b', () => {
  it('allows Open architecture / import / compare and denies api/middleware', async () => {
    const { assertGrowthDiffScope, isAllowedGrowthPath, isDeniedGrowthPath } =
      await import('@/lib/agentic-ops/growth/scope');
    expect(isAllowedGrowthPath('lib/aeo/open-buyer-diligence.ts')).toBe(true);
    expect(isAllowedGrowthPath('app/import/page.tsx')).toBe(true);
    expect(isAllowedGrowthPath('app/cheapest-portfolio-tracker-no-subscription/layout.tsx')).toBe(true);
    expect(isAllowedGrowthPath('app/sponsor/layout.tsx')).toBe(true);
    expect(isDeniedGrowthPath('middleware.ts')).toBe(true);
    expect(isDeniedGrowthPath('app/api/ai/chat/route.ts')).toBe(true);
    expect(assertGrowthDiffScope(['app/api/secret/route.ts']).ok).toBe(false);
    expect(assertGrowthDiffScope(['app/open/architecture/page.tsx']).ok).toBe(true);
  });

  it('§6b lint blocks zero-risk and host conflation', async () => {
    const { lintSection6bClaims } = await import('@/lib/agentic-ops/growth/scope');
    expect(lintSection6bClaims('This is zero-risk AI custody').ok).toBe(false);
    expect(
      lintSection6bClaims(
        'See pocketportfolio.app and also openportfolio.co.uk in one meta line'
      ).ok
    ).toBe(false);
    expect(lintSection6bClaims('ZDR vs edge context compilation diligence').ok).toBe(true);
  });
});

describe('growth signals', () => {
  it('fires S1 striking-distance and S2 zero B2B leads', async () => {
    const { evalS1, evalS2, evalS6, detectSignals } = await import(
      '@/lib/agentic-ops/growth/signals'
    );
    const { fixtureTelemetrySnapshot } = await import(
      '@/lib/agentic-ops/growth/connectors'
    );
    expect(
      evalS1({
        path: '/architecture',
        impressions_7d: 100,
        clicks_7d: 0,
        position_avg: 26,
        ai_sessions_7d: 0,
        leads_7d: 0,
        pocket_pro_signups_7d: 0,
      })
    ).toBe(true);
    expect(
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
        0
      )
    ).toBe(false);
    expect(
      evalS2(
        {
          path: '/architecture',
          impressions_7d: 27,
          clicks_7d: 0,
          position_avg: 37,
          ai_sessions_7d: 0,
          leads_7d: 0,
          pocket_pro_signups_7d: 0,
        },
        'open',
        0
      )
    ).toBe(true);
    expect(
      evalS6({
        path: '/import',
        impressions_7d: 40,
        clicks_7d: 0,
        position_avg: 18,
        ai_sessions_7d: 0,
        leads_7d: 0,
        pocket_pro_signups_7d: 0,
      })
    ).toBe(true);

    const fired = detectSignals(fixtureTelemetrySnapshot(), { forceSeed: false });
    expect(fired.some((s) => s.signal_id === 'S1' || s.signal_id === 'S2')).toBe(true);
  });

  it('forceSeed emits B1/B2 when quiet', async () => {
    const { detectSignals } = await import('@/lib/agentic-ops/growth/signals');
    const fired = detectSignals(
      {
        at: new Date().toISOString(),
        sources: {
          firestore_leads: 'FIXTURE',
          gsc: 'FIXTURE',
          ga4: 'FIXTURE',
          bing: 'FIXTURE',
          aeo_hud: 'FIXTURE',
        },
        paths: [],
        query_rows: [],
        founders: {
          pocket_sponsor_status: 200,
          pocket_sponsor_location: null,
          pocket_sponsor_ok: true,
          stripe_configured: true,
          stripe_paid_keys: 1,
          detail: 'fixture',
        },
        gsc_freshness: 'fixture',
      },
      { forceSeed: true }
    );
    expect(fired.length).toBeGreaterThanOrEqual(2);
    expect(fired.some((s) => s.target_path === '/architecture')).toBe(true);
  });
});

describe('growth memory ranking', () => {
  it('prioritizes positive class weight and scores lift', async () => {
    const { rankByMemoryWeight, scoreCommercialLift } = await import(
      '@/lib/agentic-ops/growth/memory'
    );
    const ranked = rankByMemoryWeight(
      [
        { parameter_class: 'flat_class', commercial_ev: 1 },
        { parameter_class: 'winner_class', commercial_ev: 1 },
      ],
      new Map([
        ['flat_class', 0],
        ['winner_class', 4],
      ])
    );
    expect(ranked[0].parameter_class).toBe('winner_class');
    expect(
      scoreCommercialLift({
        baselineLeads: 0,
        readoutLeads: 2,
        baselineClicks: 0,
        readoutClicks: 5,
      }).polarity
    ).toBe('positive');
  });
});

describe('growth HITL + cron contracts', () => {
  it('growth-hitl route is GET-safe / POST-mutate', () => {
    const src = readFileSync(
      join(process.cwd(), 'app/api/agentic-ops/growth-hitl/route.ts'),
      'utf8'
    );
    expect(src).toContain('export async function GET');
    expect(src).toContain('export async function POST');
    expect(src).toContain('side-effect-free');
    expect(src).toContain('consumeGrowthHitlJti');
  });

  it('cron route verifies Vercel cron and runs eval tick', () => {
    const src = readFileSync(
      join(process.cwd(), 'app/api/cron/growth-engineer-eval/route.ts'),
      'utf8'
    );
    expect(src).toContain('verifyVercelCron');
    expect(src).toContain('runGrowthEvalTick');
    const pipeline = readFileSync(
      join(process.cwd(), 'lib/agentic-ops/growth/pipeline.ts'),
      'utf8'
    );
    expect(pipeline).toContain('runGrowthMaintenance');
    expect(pipeline).toContain('runGrowthIntegrity');
    expect(pipeline).toContain('integrity_fail');
    expect(src).toContain('writeGrowthTickHeartbeat');
    expect(src).toContain('sendGrowthOpsAlert');
  });

  it('dry-run pipeline does not page ceo@', () => {
    const src = readFileSync(
      join(process.cwd(), 'lib/agentic-ops/growth/pipeline.ts'),
      'utf8'
    );
    expect(src).toContain('growth_hitl_dry_run_held');
    expect(src).toContain('synthetic_dry_run_does_not_page_ceo');
  });

  it('runtime integrity does not read serverless-missing source files', () => {
    const src = readFileSync(
      join(process.cwd(), 'lib/agentic-ops/growth/integrity.ts'),
      'utf8'
    );
    expect(src).not.toContain('readFileSync');
    expect(src).not.toContain("read('app/api/cron/growth-engineer-eval/route.ts')");
    expect(src).toContain('probeLive');
  });

  it('backup-poll watches Growth tick heartbeat and pages stalls to ops', () => {
    const src = readFileSync(
      join(process.cwd(), 'app/api/cron/agentic-ops-backup-poll/route.ts'),
      'utf8'
    );
    expect(src).toContain('watchGrowthTickOrPage');
    expect(src).toContain('growth_tick_watch');
  });

  it('preview smoke resolves GitHub deployment URLs instead of truncated git aliases', () => {
    const src = readFileSync(
      join(process.cwd(), 'lib/agentic-ops/growth/preview-smoke.ts'),
      'utf8'
    );
    expect(src).toContain('githubPreviewOrigin');
    expect(src).toContain('deployments?sha=');
    expect(src).toContain('210_000');
  });

  it('vercel.json schedules 6h growth-engineer-eval (GET)', () => {
    const raw = readFileSync(join(process.cwd(), 'vercel.json'), 'utf8');
    const json = JSON.parse(raw) as {
      schedules?: Record<string, { path: string; schedule: string; requestMethod?: string }>;
      crons?: unknown;
    };
    expect(json.crons).toBeUndefined();
    const hit = Object.values(json.schedules || {}).find(
      (c) => c.path === '/api/cron/growth-engineer-eval'
    );
    expect(hit?.schedule).toBe('0 */6 * * *');
    expect(hit?.requestMethod).toBe('GET');
  });

  it('mutates Open buyer diligence heading for buyer_noun_h2', async () => {
    const { mutateAllowlistedFile } = await import('@/lib/agentic-ops/growth/patch');
    const src = `export const OPEN_BUYER_DILIGENCE = {
  heading: 'Private AI for client portfolio data: ZDR vs single-tenant VPC vs edge context compilation',
  intro: 'Wealth managers evaluating AI on client holdings usually compare three deployment patterns.',
} as const;`;
    const next = mutateAllowlistedFile({
      path: 'lib/aeo/open-buyer-diligence.ts',
      content: src,
      parameterClass: 'buyer_noun_h2',
      experimentId: 'GRO-TEST-1',
    });
    expect(next.changed).toBe(true);
    expect(next.content).toContain('CISO / CTO diligence');
    expect(next.content).toContain('growth-harness:GRO-TEST-1');
  });

  it('mutates import SERP title and H1 instead of a comment-only marker', async () => {
    const { mutateAllowlistedFile } = await import('@/lib/agentic-ops/growth/patch');
    const src = `/* growth-harness:OLD */
const TITLE = 'Import Broker CSVs — ISA, SIPP & GIA';
const DESCRIPTION =
  'Combine Trading 212, Freetrade, IBKR and more via CSV. Parsed in your browser — no open banking. Multi-broker import guide.';
export default function ImportPage() {
  return <h1>Import broker CSVs into one portfolio tracker</h1>;
}
`;
    const next = mutateAllowlistedFile({
      path: 'app/import/page.tsx',
      content: src,
      parameterClass: 'import_wedge_cta',
      experimentId: 'GRO-TEST-IMPORT',
    });
    expect(next.changed).toBe(true);
    expect(next.content).not.toContain('growth-harness:OLD');
    expect(next.content).toContain('Import ISA, SIPP and GIA Broker CSVs');
    expect(next.content).toContain('Import ISA, SIPP and GIA CSVs into one tracker');
    expect(next.content).toContain('growth-harness:GRO-TEST-IMPORT');
  });

  it('refuses comment-only import files with no commercial strings', async () => {
    const { mutateAllowlistedFile } = await import('@/lib/agentic-ops/growth/patch');
    const next = mutateAllowlistedFile({
      path: 'app/import/page.tsx',
      content: 'export default function ImportPage() { return null; }\n',
      parameterClass: 'import_wedge_cta',
      experimentId: 'GRO-TEST-EMPTY',
    });
    expect(next.changed).toBe(false);
  });

  it('does not treat dry SHA promotes as observation locks', async () => {
    const { isRealPromotedShip } = await import('@/lib/agentic-ops/growth/ledger');
    expect(
      isRealPromotedShip({
        patch_commit_sha: 'dryabc',
        source: 'cron',
        deploy_sha: null,
      } as never)
    ).toBe(false);
    expect(
      isRealPromotedShip({
        patch_commit_sha: '268e2981aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
        source: 'cron',
        deploy_sha: '268e2981aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
      } as never)
    ).toBe(true);
  });

  it('S3/S4/S5 fire on architecture when sensors are live', async () => {
    const { detectSignals } = await import('@/lib/agentic-ops/growth/signals');
    const { fixtureTelemetrySnapshot } = await import('@/lib/agentic-ops/growth/connectors');
    const snap = fixtureTelemetrySnapshot();
    const fired = detectSignals(snap, {
      aiWowDropPct: 50,
      citationUncited: 4,
      aeoSsotWouldFail: true,
    });
    expect(fired.some((s) => s.signal_id === 'S3' && s.target_path === '/architecture')).toBe(true);
    expect(fired.some((s) => s.signal_id === 'S4' && s.target_path === '/architecture')).toBe(true);
    expect(fired.some((s) => s.signal_id === 'S5' && s.target_path === '/architecture')).toBe(true);
    expect(fired.some((s) => s.target_path === '/learn')).toBe(true);
    expect(
      fired.some(
        (s) => s.signal_id === 'S1b' && s.target_path === '/cheapest-portfolio-tracker-no-subscription'
      )
    ).toBe(true);
  });

  it('gates reject denylist and pass clean claim text', async () => {
    const { evaluateAllGates } = await import('@/lib/agentic-ops/growth/gates');
    const bad = await evaluateAllGates({
      files: ['middleware.ts'],
      claimText: 'safe copy',
      skipAeoSsot: true,
      previewOk: true,
    });
    expect(bad.ok).toBe(false);
    const good = await evaluateAllGates({
      files: ['lib/aeo/open-buyer-diligence.ts'],
      claimText: 'Buyer diligence ZDR vs edge',
      skipAeoSsot: true,
      previewOk: true,
    });
    expect(good.ok).toBe(true);
    expect(good.gates.gate_evidence).toBe('dry_run');
  });
});

describe('growth HITL remind eligibility', () => {
  it('re-pages after Approve-without-ship while the experiment is FAILED', async () => {
    const { shouldRemindGrowthHitl } = await import('@/lib/agentic-ops/growth/hitl-remind');
    const now = 1_000_000;
    const eligibility = shouldRemindGrowthHitl(
      {
        stage: 'FAILED',
        hitl_status: 'APPROVED',
        hitl_jti_consumed: true,
        hitl_token_exp: now + 3600,
        hitl_last_notified_at: new Date((now - 10 * 3600) * 1000).toISOString(),
        source: 'cron',
        patch_commit_sha: 'abc123',
        updated_at: new Date((now - 60) * 1000).toISOString(),
      },
      now,
      3600
    );
    expect(eligibility.remind).toBe(true);
    expect(eligibility.reason).toBe('failed_ship_pr_open');
  });

  it('overlap-refreshes Growth HITL before the live card expires', async () => {
    const { shouldRemindGrowthHitl } = await import('@/lib/agentic-ops/growth/hitl-remind');
    const now = 1_000_000;
    const eligibility = shouldRemindGrowthHitl(
      {
        stage: 'HITL_AWAITING',
        hitl_status: 'AWAITING_ABBA_POST_APPROVAL',
        hitl_jti_consumed: false,
        hitl_token_exp: now + 6 * 3600,
        hitl_last_notified_at: new Date((now - 6 * 3600) * 1000).toISOString(),
        source: 'cron',
        patch_commit_sha: 'abc123',
        updated_at: new Date((now - 6 * 3600) * 1000).toISOString(),
      },
      now,
      3600
    );
    expect(eligibility.remind).toBe(true);
    expect(eligibility.reason).toBe('overlap_refresh');
  });

  it('pages Growth stall only after 7h silence and honours 6h re-page gap', async () => {
    const { shouldPageGrowthStall } = await import('@/lib/agentic-ops/growth/heartbeat');
    const now = Date.parse('2026-12-27T18:00:00.000Z');
    expect(
      shouldPageGrowthStall({
        lastTickAt: '2026-12-27T12:30:00.000Z',
        nowMs: now,
      }).page
    ).toBe(false);
    expect(
      shouldPageGrowthStall({
        lastTickAt: '2026-12-27T10:00:00.000Z',
        nowMs: now,
      })
    ).toEqual({ page: true, reason: 'tick_stale' });
    expect(
      shouldPageGrowthStall({
        lastTickAt: '2026-12-27T10:00:00.000Z',
        lastAlertAt: '2026-12-27T16:00:00.000Z',
        nowMs: now,
      }).reason
    ).toBe('alert_interval');
    expect(
      shouldPageGrowthStall({
        lastTickAt: null,
        nowMs: now,
      }).reason
    ).toBe('tick_missing');
  });
});
