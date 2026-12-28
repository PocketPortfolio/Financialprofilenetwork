import { describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'fs';
import { join } from 'path';
import { NextRequest } from 'next/server';
import {
  getGrowthContract,
  listGrowthContracts,
  prepareGrowthPatch,
  verifyGrowthAlignment,
  verifyGrowthFiles,
  verifyRenderedGrowthChanges,
} from '@/lib/agentic-ops/growth/contract';
import {
  GrowthGateChain,
  initialStepGates,
  verifyPreapprovalGates,
} from '@/lib/agentic-ops/growth/step-gates';
import {
  countGrowthApprovalsToday,
  findGrowthConflict,
} from '@/lib/agentic-ops/growth/reservation';
import {
  createInitialGrowthState,
  GROWTH_STEPS,
  type GrowthExperimentState,
} from '@/lib/agentic-ops/growth/types';
import { canonicalGrowthUrl } from '@/lib/agentic-ops/growth/contract';
import { renderGrowthHitlEmail, sendGrowthHitlEmail } from '@/lib/agentic-ops/growth/email-growth-hitl';
import { middleware } from '@/middleware';

function build(surface: 'open' | 'pocket', path: string, cls: string) {
  const contract = getGrowthContract(surface, path, cls)!;
  const base = Object.fromEntries(
    contract.files.map((f) => [f, readFileSync(join(process.cwd(), f), 'utf8')]),
  );
  const prepared = prepareGrowthPatch({ contract, base, experimentId: 'GRO-TEST' });
  const state = createInitialGrowthState({
    experiment_id: 'GRO-TEST',
    surface,
    target_path: path,
    target_url: canonicalGrowthUrl(surface, path)!,
    category: 'cro_lead_capture',
    parameter_class: cls,
    trigger_signal: { metric: 'test', baseline_value: 0, window: '7d', summary: 'test signal', signal_id: 'S2' },
    hypothesis: contract.hypothesis,
    baseline_metric: {
      impressions_7d: 100,
      clicks_7d: 2,
      position_avg: 8,
      ai_sessions_7d: 1,
      leads_7d: 0,
      pocket_pro_signups_7d: 0,
    },
    source: 'cron',
  });
  state.gate_version = 2;
  if (prepared.ok) state.changes = prepared.changes;
  return { contract, base, prepared, state };
}

function escapeHtml(s: string) {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function render(state: GrowthExperimentState, which: 'before' | 'after') {
  return (state.changes || [])
    .map((c) => {
      const v = escapeHtml(c[which]);
      switch (c.element) {
        case 'title': return `<title>${v}</title>`;
        case 'description': return `<meta name="description" content="${v}"/>`;
        case 'h1': return `<h1>${v}</h1>`;
        case 'h2': return `<h2>${v}</h2>`;
        case 'cta': return `<a href="#contact">${v}</a>`;
        default: return `<p>${v}</p>`;
      }
    })
    .join('');
}

describe('growth hypothesis contracts', () => {
  it('changes the visible Open home heading and contact button for a conversion hypothesis', () => {
    const { prepared, state } = build('open', '/', 'buyer_noun_h2');
    expect(prepared.ok).toBe(true);
    expect(state.changes?.map((c) => c.element)).toEqual(['h1', 'cta']);
    expect(state.changes?.every((c) => c.file === 'lib/canonical-claims.ts')).toBe(true);
    expect(verifyGrowthAlignment(state).ok).toBe(true);
  });

  it('rejects the previous metadata-only change for a visible-heading hypothesis', () => {
    const visible = build('open', '/', 'buyer_noun_h2');
    const metadata = build('open', '/', 'meta_jsonld_hygiene');
    expect(metadata.prepared.ok).toBe(true);
    const mismatched = { ...visible.state, changes: metadata.state.changes };
    expect(verifyGrowthAlignment(mismatched).ok).toBe(false);
  });

  it.each(listGrowthContracts().map((c) => [c.surface, c.target_path, c.parameter_class] as const))(
    'prepares and verifies %s %s %s',
    (surface, path, cls) => {
      const { base, prepared, state } = build(surface, path, cls);
      expect(prepared.ok, prepared.detail).toBe(true);
      if (!prepared.ok) return;
      const patched = Object.fromEntries(prepared.files.map((f) => [f.path, f.content]));
      expect(verifyGrowthFiles(state, base, patched)).toEqual({
        ok: true,
        detail: 'exact_contract_diff_verified',
      });
      expect(verifyRenderedGrowthChanges(render(state, 'after'), state.changes).ok).toBe(true);
      expect(verifyRenderedGrowthChanges(render(state, 'before'), state.changes).ok).toBe(false);

      const first = Object.keys(patched)[0];
      const tampered = { ...patched, [first]: `${patched[first]}\n// unrelated edit\n` };
      expect(verifyGrowthFiles(state, base, tampered).ok).toBe(false);
    },
  );

  it('stops when variants are exhausted instead of reversing earlier changes', () => {
    const { contract, base } = build('open', '/learn', 'buyer_noun_h2');
    let current = { ...base };
    const seen: string[] = [];
    for (let i = 0; i < 10; i++) {
      const p = prepareGrowthPatch({ contract, base: current, experimentId: `GRO-${i}` });
      if (!p.ok) {
        expect(p.exhausted).toBe(true);
        break;
      }
      expect(seen).not.toContain(p.changes[0].after);
      seen.push(p.changes[0].after);
      current = Object.fromEntries(p.files.map((f) => [f.path, f.content]));
    }
    expect(prepareGrowthPatch({ contract, base: current, experimentId: 'GRO-END' }).ok).toBe(false);
  });

  it('does not create experiments for the redirected design-partner page', () => {
    expect(getGrowthContract('open', '/tier1designpartner', 'meta_jsonld_hygiene')).toBeNull();
  });
});

describe('sequential growth gates', () => {
  it.each(GROWTH_STEPS.map((s, i) => [s, i] as const))(
    'stops all later steps when %s fails',
    async (failedStep, index) => {
      const chain = new GrowthGateChain();
      const executed: string[] = [];
      let error: unknown;
      for (const step of GROWTH_STEPS) {
        try {
          await chain.run(step, () => {
            executed.push(step);
            return { ok: step !== failedStep, detail: step };
          });
        } catch (e) {
          error = e;
          break;
        }
      }
      expect(error).toBeTruthy();
      expect(executed).toEqual(GROWTH_STEPS.slice(0, index + 1));
      expect(chain.gates[failedStep]?.status).toBe('FAIL');
      for (const later of GROWTH_STEPS.slice(index + 1)) {
        expect(chain.gates[later]?.status).toBe('PENDING');
      }
      const later = vi.fn(() => ({ ok: true, detail: 'later' }));
      await expect(chain.run(GROWTH_STEPS[GROWTH_STEPS.length - 1], later)).rejects.toThrow();
      expect(later).not.toHaveBeenCalled();
    },
  );

  it('records thrown errors and persistence failures as failed gates', async () => {
    const thrown = new GrowthGateChain();
    await expect(
      thrown.run('maintenance', () => {
        throw new Error('boom');
      }),
    ).rejects.toThrow('boom');
    expect(thrown.gates.maintenance?.status).toBe('FAIL');

    const unpersisted = new GrowthGateChain(undefined, async () => {
      throw new Error('db unavailable');
    });
    await expect(
      unpersisted.run('maintenance', () => ({ ok: true, detail: 'ok' })),
    ).rejects.toThrow('gate_persistence_failed');
    expect(unpersisted.gates.maintenance?.status).toBe('FAIL');
  });

  it('blocks legacy and simulated experiments from live approval', () => {
    const gates = initialStepGates();
    for (const step of GROWTH_STEPS) {
      gates[step] = { step, status: 'PASS', detail: 'ok', at: new Date().toISOString() };
    }
    expect(verifyPreapprovalGates({ source: 'cron' }).ok).toBe(false);
    expect(verifyPreapprovalGates({ source: 'cron', gate_version: 2, step_gates: gates }).ok).toBe(true);
    gates.preview = { ...gates.preview!, simulated: true };
    expect(verifyPreapprovalGates({ source: 'cron', gate_version: 2, step_gates: gates }).ok).toBe(false);
  });
});

describe('growth reservations and daily cap', () => {
  it('blocks a second experiment on a pending page and ignores dry runs', () => {
    const { state } = build('open', '/', 'buyer_noun_h2');
    const pending = { ...state, stage: 'HITL_AWAITING' as const };
    const other = { ...state, experiment_id: 'GRO-OTHER' };
    expect(findGrowthConflict(other, [pending])?.experiment_id).toBe(state.experiment_id);
    expect(findGrowthConflict(other, [{ ...pending, source: 'synthetic_dry_run' }])).toBeNull();
    expect(findGrowthConflict(other, [{ ...pending, stage: 'FAILED' }])).toBeNull();
  });

  it('counts approved experiments toward the daily approval cap', () => {
    const { state } = build('open', '/', 'buyer_noun_h2');
    const now = new Date().toISOString();
    expect(
      countGrowthApprovalsToday([
        { ...state, stage: 'PROMOTED', hitl_status: 'APPROVED', hitl_dispatched_at: now },
        { ...state, experiment_id: 'B', stage: 'REJECTED', hitl_status: 'REJECTED', hitl_dispatched_at: now },
        { ...state, experiment_id: 'C', source: 'synthetic_dry_run', hitl_dispatched_at: now },
      ]),
    ).toBe(2);
  });
});

describe('growth approval email', () => {
  it('includes every before and after value in initial emails and reminders', () => {
    const { state } = build('open', '/', 'buyer_noun_h2');
    for (const reminder of [false, true]) {
      const email = renderGrowthHitlEmail({
        state,
        approveUrl: 'https://example.com/approve',
        rejectUrl: 'https://example.com/reject',
        reminder,
      });
      for (const c of state.changes!) {
        expect(email.text).toContain(c.before);
        expect(email.text).toContain(c.after);
        expect(email.html).toContain(escapeHtml(c.before));
        expect(email.html).toContain(escapeHtml(c.after));
      }
      expect(email.text).toContain(state.target_url);
      expect(email.text).toContain('Search impressions: 100');
    }
  });

  it('refuses to send an approval email without verified changes and gates', async () => {
    const { state } = build('open', '/', 'buyer_noun_h2');
    const result = await sendGrowthHitlEmail({
      state,
      approveUrl: 'https://example.com/approve',
      rejectUrl: 'https://example.com/reject',
    });
    expect(result.error).toContain('approval_email_blocked');
  });
});

describe('Open domain country forwarding', () => {
  it.each(['/', '/architecture'])('forwards the visitor country when rewriting %s', async (path) => {
    for (const country of ['GB', 'US']) {
      const request = new NextRequest(`https://www.openportfolio.co.uk${path}`, {
        headers: { host: 'www.openportfolio.co.uk', 'x-vercel-ip-country': country },
      });
      const response = await middleware(request);
      expect(response.headers.get('x-user-country')).toBe(country);
      expect(response.headers.get('x-middleware-request-x-user-country')).toBe(country);
      expect(response.headers.get('x-middleware-rewrite')).toContain('/open');
    }
  });
});
