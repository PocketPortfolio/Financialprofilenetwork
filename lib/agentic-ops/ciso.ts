import type {
  CisoTriageSpec,
  RuntimeReachability,
  SecurityRemediationState,
  SecuritySeverity,
} from './types';

const PROD_RUNTIME_HINTS = [
  'next',
  'react',
  'firebase',
  'resend',
  '@vercel',
  'zod',
  'stripe',
  'openai',
  '@ai-sdk',
  'plaid',
];

const DEV_ONLY_HINTS = [
  'eslint',
  'prettier',
  'vitest',
  'playwright',
  'typescript',
  '@types/',
  'tailwind',
  'postcss',
  'autoprefixer',
  'lhci',
  'ts-node',
  'tsx',
];

export function classifyRuntimeReachability(packageName?: string): RuntimeReachability {
  if (!packageName) return 'unknown';
  const name = packageName.toLowerCase();
  if (DEV_ONLY_HINTS.some((h) => name.includes(h))) return 'build_only_devdep';
  if (PROD_RUNTIME_HINTS.some((h) => name.includes(h))) return 'prod_runtime';
  // Default conservative: treat unknown npm deps as prod_edge_bundle until proven otherwise
  return 'prod_edge_bundle';
}

export function runCisoTriage(state: SecurityRemediationState): Partial<SecurityRemediationState> {
  if (state.source_event === 'secret_scanning_alert') {
    return {
      stage: 'P0_CONTAINMENT',
      ciso_triage_verdict: 'P0_CONTAINMENT',
      runtime_reachability: 'prod_runtime',
      brief_lines: buildBriefLines({
        ...state,
        ciso_triage_verdict: 'P0_CONTAINMENT',
        runtime_reachability: 'prod_runtime',
      }),
    };
  }

  const reachability = classifyRuntimeReachability(state.package);
  // Dev-only low/moderate stay on the daily digest so production HITL is not flooded.
  const isDevOnlyDigest =
    reachability === 'build_only_devdep' &&
    (state.severity === 'low' || state.severity === 'moderate');

  if (isDevOnlyDigest) {
    return {
      stage: 'OPS_PREPROD',
      runtime_reachability: reachability,
      ciso_triage_verdict: 'DIGEST',
      hitl_status: 'DIGEST_QUEUED',
      business_ops_gates: {
        ...state.business_ops_gates,
        recommended_window: 'DIGEST',
      },
      brief_lines: buildBriefLines({
        ...state,
        runtime_reachability: reachability,
        ciso_triage_verdict: 'DIGEST',
      }),
    };
  }

  if (state.severity === 'critical' && reachability === 'unknown') {
    // Unpatchable / unclear critical → P0 page
    return {
      stage: 'P0_CONTAINMENT',
      runtime_reachability: reachability,
      ciso_triage_verdict: 'P0_CONTAINMENT',
      brief_lines: buildBriefLines({
        ...state,
        runtime_reachability: reachability,
        ciso_triage_verdict: 'P0_CONTAINMENT',
      }),
    };
  }

  const spec: CisoTriageSpec = {
    allowed_paths: ['package.json', 'package-lock.json', 'packages/importer/package.json'],
    max_semver_delta: state.severity === 'critical' ? 'minor' : 'patch',
    target_package: state.package,
    notes: 'Minimal bump only; zero docs/command or feature scope.',
  };

  return {
    stage: 'ENG_PATCH',
    runtime_reachability: reachability,
    ciso_triage_verdict: 'PATCH_REQUIRED',
    ciso_triage_spec: spec,
    patch_branch: `sec/${slugIncident(state.incident_id)}`,
    brief_lines: buildBriefLines({
      ...state,
      runtime_reachability: reachability,
      ciso_triage_verdict: 'PATCH_REQUIRED',
    }),
  };
}

function slugIncident(id: string): string {
  return id.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 48);
}

export function buildBriefLines(
  state: Pick<
    SecurityRemediationState,
    | 'incident_id'
    | 'severity'
    | 'package'
    | 'runtime_reachability'
    | 'ciso_triage_verdict'
    | 'ci_gates'
    | 'business_ops_gates'
    | 'patch_commit_sha'
  > & { advisory_url?: string }
): string[] {
  return [
    `1. Severity & ID: ${state.severity.toUpperCase()} · ${state.incident_id}${state.package ? ` · ${state.package}` : ''}`,
    `2. Reachability: ${state.runtime_reachability}`,
    `3. CISO verdict: ${state.ciso_triage_verdict}${state.patch_commit_sha ? ` · sha ${state.patch_commit_sha.slice(0, 7)}` : ''}`,
    `4. Tech gates: tests=${state.ci_gates.unit_and_importer_tests} · scan=${state.ci_gates.security_scan} · preview=${state.ci_gates.preview_url ? 'ready' : 'pending'} · evidence=${state.ci_gates.gate_evidence || 'none'}`,
    `5. Business ops: freeze=${state.business_ops_gates.change_freeze_active ? 'YES' : 'no'} · ship-surface=${state.business_ops_gates.ship_surface_clean ? 'clean' : 'DIRTY'} · window=${state.business_ops_gates.recommended_window}`,
    `6. Action: Approve or Hold via signed POST (GET is view-only).`,
  ];
}

export function shouldImmediatePage(
  severity: SecuritySeverity,
  reachability: RuntimeReachability,
  verdict: SecurityRemediationState['ciso_triage_verdict']
): boolean {
  if (verdict === 'P0_CONTAINMENT') return true;
  if (severity === 'critical') return true;
  if (severity === 'high' && reachability !== 'build_only_devdep') return true;
  if (
    (severity === 'low' || severity === 'moderate') &&
    (reachability === 'prod_runtime' || reachability === 'prod_edge_bundle')
  ) {
    return false; // page only after gates + HITL email (not phone)
  }
  return false;
}

/** Diff allowlist check — CISO verify step (no CodeQL required). */
export function validateDiffAllowlist(
  changedPaths: string[],
  spec: CisoTriageSpec | null
): { ok: boolean; violations: string[] } {
  const allowed = new Set(
    (spec?.allowed_paths ?? ['package.json', 'package-lock.json']).map((p) => p.replace(/\\/g, '/'))
  );
  const violations: string[] = [];
  for (const p of changedPaths) {
    const norm = p.replace(/\\/g, '/');
    if (norm.startsWith('docs/command')) {
      violations.push(norm);
      continue;
    }
    const ok = [...allowed].some((a) => norm === a || norm.endsWith(`/${a}`) || norm.startsWith(a));
    if (!ok) violations.push(norm);
  }
  return { ok: violations.length === 0, violations };
}
