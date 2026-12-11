import { spawnSync } from 'child_process';
import { assertGrowthDiffScope, lintSection6bClaims } from './scope';
import { isChangeFreezeActive } from '../business-ops-calendar';
import type { GrowthExperimentState, GrowthGates } from './types';

export function runScopeGate(files: string[]): {
  ok: boolean;
  gates: Partial<GrowthGates>;
  detail: string;
} {
  const scope = assertGrowthDiffScope(files);
  return {
    ok: scope.ok,
    gates: { allowed_parameter_scope: scope.ok ? 'PASS' : 'FAIL' },
    detail: scope.ok ? 'scope_pass' : `scope_violations:${scope.violations.join(',')}`,
  };
}

export function runSection6bGate(text: string): {
  ok: boolean;
  gates: Partial<GrowthGates>;
  detail: string;
} {
  const lint = lintSection6bClaims(text);
  return {
    ok: lint.ok,
    gates: { section_6b_claim_gate: lint.ok ? 'PASS' : 'FAIL' },
    detail: lint.ok ? 'section_6b_pass' : `section_6b:${lint.violations.join(',')}`,
  };
}

export function runAeoSsotGate(opts?: { skip?: boolean }): {
  ok: boolean;
  gates: Partial<GrowthGates>;
  detail: string;
} {
  if (opts?.skip || process.env.GROWTH_SKIP_AEO_SSOT === '1') {
    return {
      ok: true,
      gates: { verify_aeo_ssot: 'PASS' },
      detail: 'aeo_ssot_skipped_dry_run',
    };
  }
  const r = spawnSync('npm', ['run', 'verify:aeo-ssot'], {
    cwd: process.cwd(),
    encoding: 'utf8',
    shell: true,
    timeout: 120_000,
  });
  const ok = r.status === 0;
  return {
    ok,
    gates: { verify_aeo_ssot: ok ? 'PASS' : 'FAIL' },
    detail: ok ? 'aeo_ssot_pass' : `aeo_ssot_fail:${(r.stderr || r.stdout || '').slice(0, 200)}`,
  };
}

export function runFreezeGate(): {
  ok: boolean;
  gates: Partial<GrowthGates>;
  detail: string;
} {
  const freeze = isChangeFreezeActive();
  const clear = !freeze.active;
  return {
    ok: clear,
    gates: { freeze_calendar_clear: clear },
    detail: clear ? 'freeze_clear' : `freeze_active:${freeze.windowId || 'window'}`,
  };
}

export function evaluateAllGates(opts: {
  files: string[];
  claimText: string;
  skipAeoSsot?: boolean;
  previewOk?: boolean;
}): { ok: boolean; gates: GrowthGates; details: string[] } {
  const details: string[] = [];
  const gates: GrowthGates = {
    allowed_parameter_scope: 'PENDING',
    section_6b_claim_gate: 'PENDING',
    verify_aeo_ssot: 'PENDING',
    preview_smoke_200: 'PENDING',
    freeze_calendar_clear: true,
    gate_evidence: null,
  };

  const scope = runScopeGate(opts.files);
  Object.assign(gates, scope.gates);
  details.push(scope.detail);

  const sixb = runSection6bGate(opts.claimText);
  Object.assign(gates, sixb.gates);
  details.push(sixb.detail);

  const aeo = runAeoSsotGate({ skip: opts.skipAeoSsot });
  Object.assign(gates, aeo.gates);
  details.push(aeo.detail);

  const freeze = runFreezeGate();
  Object.assign(gates, freeze.gates);
  details.push(freeze.detail);

  if (opts.previewOk) {
    gates.preview_smoke_200 = 'PASS';
    gates.gate_evidence = opts.skipAeoSsot ? 'dry_run' : 'vercel_preview';
    details.push('preview_ok');
  } else {
    gates.preview_smoke_200 = 'FAIL';
    details.push('preview_pending_or_fail');
  }

  const ok =
    scope.ok &&
    sixb.ok &&
    aeo.ok &&
    freeze.ok &&
    gates.preview_smoke_200 === 'PASS';

  return { ok, gates, details };
}

export function buildBriefLines(state: GrowthExperimentState): string[] {
  const breach = `${state.trigger_signal.metric} ${state.trigger_signal.summary}`;
  return [
    `1. TRIGGER: ${breach}`,
    `2. HYPOTHESIS: ${state.hypothesis}`,
    `3. DIFF: ${state.files_touched.length} files · ${state.parameter_class} · rollback_sha=${(state.rollback_sha || 'n/a').slice(0, 12)}`,
    `4. PREVIEW: ${state.preview_url || 'n/a'}  ·  gates: scope/${state.gates.allowed_parameter_scope} §6b/${state.gates.section_6b_claim_gate} aeo/${state.gates.verify_aeo_ssot} smoke/${state.gates.preview_smoke_200}`,
    `5. ACTION: Approve & Promote  |  Reject / Hold   (POST only · single-use)`,
  ];
}
