/**
 * SecurityRemediationState v1 — shared session-state contract for the
 * Head of Agentic Operations CISO HITL flagship harness.
 * @see docs/command/ciso-hitl-agentic-ops-harness-cmd1-cmd2-org-verdict-2026-12-01.md
 */

export const SECURITY_REMEDIATION_COLLECTION = 'security_remediation_incidents';
export const SECURITY_DELIVERY_COLLECTION = 'security_remediation_deliveries';
export const SECURITY_TRACE_COLLECTION = 'security_remediation_traces';

export type SecuritySourceEvent =
  | 'dependabot_alert'
  | 'code_scanning_alert'
  | 'secret_scanning_alert'
  | 'repository_advisory'
  | 'synthetic_dry_run';

export type SecuritySeverity = 'low' | 'moderate' | 'high' | 'critical' | 'unknown';

export type RuntimeReachability =
  | 'prod_runtime'
  | 'prod_edge_bundle'
  | 'build_only_devdep'
  | 'unknown';

export type PipelineStage =
  | 'INGESTED'
  | 'CISO_TRIAGE'
  | 'ENG_PATCH'
  | 'CISO_VERIFY'
  | 'OPS_PREPROD'
  | 'HITL_AWAITING'
  | 'PROMOTED'
  | 'HELD'
  | 'P0_CONTAINMENT'
  | 'FAILED';

export type HitlStatus =
  | 'NOT_REQUIRED'
  | 'AWAITING_ABBA_DECISION'
  | 'APPROVED'
  | 'REJECTED'
  | 'TIMEOUT'
  | 'DIGEST_QUEUED';

export type CiGateStatus = 'PENDING' | 'PASS' | 'FAIL' | 'SKIPPED';

export type GateEvidence =
  | 'vercel_preview'
  | 'verify_security_gate'
  | 'dry_run'
  | null;

export interface CiGates {
  unit_and_importer_tests: CiGateStatus;
  security_scan: CiGateStatus;
  preview_url: string | null;
  preview_deployment_id: string | null;
  rollback_sha: string | null;
  /** How tech gates were proven — synthetic eng-commit stamps are forbidden. */
  gate_evidence?: GateEvidence;
}

export interface BusinessOpsGates {
  change_freeze_active: boolean;
  ship_surface_clean: boolean;
  recommended_window: 'IMMEDIATE' | 'HOLD_UNTIL_WINDOW' | 'DIGEST';
}

export interface CisoTriageSpec {
  allowed_paths: string[];
  max_semver_delta: 'patch' | 'minor' | 'major';
  target_package?: string;
  target_version_floor?: string;
  notes?: string;
}

export interface SecurityRemediationState {
  incident_id: string;
  source_event: SecuritySourceEvent;
  severity: SecuritySeverity;
  package?: string;
  advisory_url?: string;
  runtime_reachability: RuntimeReachability;
  ciso_triage_verdict: 'PATCH_REQUIRED' | 'DIGEST' | 'P0_CONTAINMENT' | 'NO_ACTION' | 'PENDING';
  ciso_triage_spec: CisoTriageSpec | null;
  patch_branch: string | null;
  patch_commit_sha: string | null;
  patch_attempts: number;
  diff_scope_valid: boolean | null;
  ci_gates: CiGates;
  business_ops_gates: BusinessOpsGates;
  hitl_status: HitlStatus;
  hitl_jti: string | null;
  hitl_jti_consumed: boolean;
  /** Unix seconds — when current HITL tokens expire (HMAC `exp`). */
  hitl_token_exp?: number | null;
  /** ISO timestamp of last HITL email (initial or reminder). */
  hitl_last_notified_at?: string | null;
  /** Reminder emails sent after initial dispatch (0 = first page only). */
  hitl_remind_count?: number;
  stage: PipelineStage;
  github_delivery_id: string | null;
  brief_lines: string[];
  error?: string | null;
  created_at: string;
  updated_at: string;
  trace_id: string;
}

export function createInitialState(partial: {
  incident_id: string;
  source_event: SecuritySourceEvent;
  severity: SecuritySeverity;
  package?: string;
  advisory_url?: string;
  github_delivery_id?: string | null;
  trace_id: string;
}): SecurityRemediationState {
  const now = new Date().toISOString();
  return {
    incident_id: partial.incident_id,
    source_event: partial.source_event,
    severity: partial.severity,
    package: partial.package,
    advisory_url: partial.advisory_url,
    runtime_reachability: 'unknown',
    ciso_triage_verdict: 'PENDING',
    ciso_triage_spec: null,
    patch_branch: null,
    patch_commit_sha: null,
    patch_attempts: 0,
    diff_scope_valid: null,
    ci_gates: {
      unit_and_importer_tests: 'PENDING',
      security_scan: 'PENDING',
      preview_url: null,
      preview_deployment_id: null,
      rollback_sha: null,
      gate_evidence: null,
    },
    business_ops_gates: {
      change_freeze_active: false,
      ship_surface_clean: true,
      recommended_window: 'IMMEDIATE',
    },
    hitl_status: 'NOT_REQUIRED',
    hitl_jti: null,
    hitl_jti_consumed: false,
    hitl_token_exp: null,
    hitl_last_notified_at: null,
    hitl_remind_count: 0,
    stage: 'INGESTED',
    github_delivery_id: partial.github_delivery_id ?? null,
    brief_lines: [],
    error: null,
    created_at: now,
    updated_at: now,
    trace_id: partial.trace_id,
  };
}
