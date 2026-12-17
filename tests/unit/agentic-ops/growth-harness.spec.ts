import { describe, expect, it } from 'vitest';
import { readFileSync } from 'fs';
import { join } from 'path';

describe('growth scope + §6b', () => {
  it('allows Open architecture / import / compare and denies api/middleware', async () => {
    const { assertGrowthDiffScope, isAllowedGrowthPath, isDeniedGrowthPath } =
      await import('@/lib/agentic-ops/growth/scope');
    expect(isAllowedGrowthPath('lib/aeo/open-buyer-diligence.ts')).toBe(true);
    expect(isAllowedGrowthPath('app/import/page.tsx')).toBe(true);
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
        'open'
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
