/**
 * GrowthExperimentState v1 — typed ledger for Growth Engineer Harness.
 * SPEC: docs/command/op-cmd-growth-engineer-harness-spec-2026-12-02.md
 */
import { randomUUID } from 'crypto';

export const GROWTH_EXPERIMENTS_COLLECTION = 'growth_experiments';
export const GROWTH_MEMORY_COLLECTION = 'growth_parameter_memory';
export const GROWTH_TRACE_COLLECTION = 'growth_experiment_traces';

export type GrowthSurface = 'open' | 'pocket';
export type GrowthCategory = 'aeo_retrieval' | 'serp_ctr' | 'cro_lead_capture';

export type GrowthStage =
  | 'DETECTED'
  | 'ANALYZED'
  | 'PATCHING'
  | 'GATED'
  | 'HITL_AWAITING'
  | 'APPROVED'
  | 'APPROVED_PENDING_MERGE'
  | 'MERGED_PENDING_VERIFY'
  | 'PROMOTED'
  | 'REJECTED'
  | 'EXPIRED'
  | 'FAILED';

export type GrowthHitlStatus =
  | 'PENDING'
  | 'AWAITING_ABBA_POST_APPROVAL'
  | 'APPROVED'
  | 'REJECTED'
  | 'EXPIRED'
  | 'NOT_REQUIRED';

export type GateFlag = 'PENDING' | 'PASS' | 'FAIL';

export type GrowthParameterClass =
  | 'ssr_comparison_table_and_cta_copy'
  | 'buyer_noun_h2'
  | 'broker_fact_injection'
  | 'import_wedge_cta'
  | 'meta_jsonld_hygiene'
  | string;

export interface GrowthTriggerSignal {
  metric: string;
  baseline_value: number;
  window: string;
  summary: string;
  signal_id?: string;
}

export interface GrowthBaselineMetric {
  impressions_7d: number;
  clicks_7d: number;
  position_avg: number;
  ai_sessions_7d: number;
  leads_7d: number;
  pocket_pro_signups_7d: number;
}

export interface GrowthGates {
  allowed_parameter_scope: GateFlag;
  section_6b_claim_gate: GateFlag;
  verify_aeo_ssot: GateFlag;
  preview_smoke_200: GateFlag;
  freeze_calendar_clear: boolean;
  gate_evidence?: 'vercel_preview' | 'verify_aeo_ssot' | 'dry_run' | null;
}

export interface GrowthAttribution {
  clock_started_at: string | null;
  readout_72h: Record<string, unknown> | null;
  readout_7d: Record<string, unknown> | null;
  parameter_class_score: number | null;
  commercial_lift: number | null;
}

export interface GrowthMemoryFields {
  polarity: 'positive' | 'negative' | 'flat' | null;
  class_weight_delta: number | null;
  suppress_identical_hypothesis: boolean;
}

export const GROWTH_PREAPPROVAL_STEPS = [
  'maintenance',
  'integrity',
  'telemetry',
  'signals',
  'hypothesis',
  'reservation',
  'patch',
  'scope',
  'alignment',
  'claims',
  'aeo',
  'freeze',
  'preview',
  'approval_email',
] as const;

export const GROWTH_POSTAPPROVAL_STEPS = [
  'approval',
  'pre_merge',
  'merge',
  'production',
  'indexnow',
  'readout_72h',
  'readout_7d',
] as const;

export const GROWTH_STEPS = [
  ...GROWTH_PREAPPROVAL_STEPS,
  ...GROWTH_POSTAPPROVAL_STEPS,
] as const;

export type GrowthStep = (typeof GROWTH_STEPS)[number];

export interface GrowthStepGate {
  step: GrowthStep;
  status: 'PENDING' | 'PASS' | 'FAIL' | 'WAITING' | 'IDLE';
  detail: string;
  at: string | null;
  simulated?: boolean;
}

export type GrowthStepGates = Partial<Record<GrowthStep, GrowthStepGate>>;

export type GrowthElement = 'title' | 'description' | 'h1' | 'h2' | 'cta' | 'body';

export interface GrowthChange {
  field_id: string;
  file: string;
  element: GrowthElement;
  label: string;
  before: string;
  after: string;
  source_before: string;
  source_after: string;
}

export interface GrowthExperimentState {
  gate_version?: 2;
  step_gates?: GrowthStepGates;
  changes?: GrowthChange[];
  merged_at?: string | null;
  production_verified_at?: string | null;
  hitl_dispatched_at?: string | null;
  experiment_id: string;
  trace_id: string;
  stage: GrowthStage;
  surface: GrowthSurface;
  target_path: string;
  target_url: string;
  category: GrowthCategory;
  parameter_class: GrowthParameterClass;
  trigger_signal: GrowthTriggerSignal;
  hypothesis: string;
  baseline_metric: GrowthBaselineMetric;
  branch: string | null;
  patch_commit_sha: string | null;
  pr_url: string | null;
  preview_url: string | null;
  files_touched: string[];
  gates: GrowthGates;
  hitl_status: GrowthHitlStatus;
  hitl_jti: string | null;
  hitl_jti_consumed: boolean;
  hitl_token_exp?: number | null;
  hitl_last_notified_at?: string | null;
  hitl_remind_count?: number;
  brief_lines: string[];
  observation_lock_hours: number;
  cooldown_until: string | null;
  rollback_sha: string | null;
  deploy_sha: string | null;
  rejection_reason: string | null;
  attribution: GrowthAttribution;
  memory: GrowthMemoryFields;
  patch_attempts: number;
  source: 'cron' | 'lead_webhook' | 'synthetic_dry_run' | 'force_seed';
  error: string | null;
  created_at: string;
  updated_at: string;
}

export interface GrowthParameterMemory {
  parameter_class: string;
  weight: number;
  wins: number;
  losses: number;
  flats: number;
  last_polarity: 'positive' | 'negative' | 'flat' | null;
  suppressed_hypotheses: string[];
  updated_at: string;
}

export function createInitialGrowthState(
  partial: Pick<
    GrowthExperimentState,
    | 'experiment_id'
    | 'surface'
    | 'target_path'
    | 'target_url'
    | 'category'
    | 'parameter_class'
    | 'trigger_signal'
    | 'hypothesis'
    | 'baseline_metric'
    | 'source'
  > & { trace_id?: string; observation_lock_hours?: number }
): GrowthExperimentState {
  const now = new Date().toISOString();
  return {
    experiment_id: partial.experiment_id,
    trace_id: partial.trace_id || randomUUID(),
    stage: 'DETECTED',
    surface: partial.surface,
    target_path: partial.target_path,
    target_url: partial.target_url,
    category: partial.category,
    parameter_class: partial.parameter_class,
    trigger_signal: partial.trigger_signal,
    hypothesis: partial.hypothesis,
    baseline_metric: partial.baseline_metric,
    branch: null,
    patch_commit_sha: null,
    pr_url: null,
    preview_url: null,
    files_touched: [],
    gates: {
      allowed_parameter_scope: 'PENDING',
      section_6b_claim_gate: 'PENDING',
      verify_aeo_ssot: 'PENDING',
      preview_smoke_200: 'PENDING',
      freeze_calendar_clear: true,
      gate_evidence: null,
    },
    hitl_status: 'PENDING',
    hitl_jti: null,
    hitl_jti_consumed: false,
    hitl_token_exp: null,
    hitl_last_notified_at: null,
    hitl_remind_count: 0,
    brief_lines: [],
    observation_lock_hours: partial.observation_lock_hours ?? 168,
    cooldown_until: null,
    rollback_sha: null,
    deploy_sha: null,
    rejection_reason: null,
    attribution: {
      clock_started_at: null,
      readout_72h: null,
      readout_7d: null,
      parameter_class_score: null,
      commercial_lift: null,
    },
    memory: {
      polarity: null,
      class_weight_delta: null,
      suppress_identical_hypothesis: false,
    },
    patch_attempts: 0,
    source: partial.source,
    error: null,
    created_at: now,
    updated_at: now,
  };
}
