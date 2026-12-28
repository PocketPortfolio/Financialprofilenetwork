import { getGrowthContract } from './contract';
import type { GrowthExperimentState, GrowthStage } from './types';

export const GROWTH_INFLIGHT_STAGES: GrowthStage[] = [
  'DETECTED',
  'ANALYZED',
  'PATCHING',
  'GATED',
  'HITL_AWAITING',
  'APPROVED',
  'APPROVED_PENDING_MERGE',
  'MERGED_PENDING_VERIFY',
];

export function growthFilesForState(
  state: Pick<GrowthExperimentState, 'surface' | 'target_path' | 'parameter_class' | 'files_touched'>,
): string[] {
  const contract = getGrowthContract(state.surface, state.target_path, state.parameter_class);
  return [...new Set([...(state.files_touched || []), ...(contract?.files || [])])];
}

export function isGrowthExperimentBlocking(
  state: GrowthExperimentState,
  now = Date.now(),
): boolean {
  if (state.source === 'synthetic_dry_run') return false;
  if (GROWTH_INFLIGHT_STAGES.includes(state.stage)) return true;
  if (state.stage === 'PROMOTED') {
    const sha = String(state.patch_commit_sha || '');
    if (!sha || sha.startsWith('dry')) return false;
    return Boolean(state.cooldown_until && Date.parse(state.cooldown_until) > now);
  }
  return false;
}

export function findGrowthConflict(
  candidate: Pick<
    GrowthExperimentState,
    'experiment_id' | 'surface' | 'target_path' | 'target_url' | 'parameter_class' | 'files_touched'
  >,
  experiments: GrowthExperimentState[],
  now = Date.now(),
): GrowthExperimentState | null {
  const files = new Set(growthFilesForState(candidate));
  for (const other of experiments) {
    if (other.experiment_id === candidate.experiment_id) continue;
    if (!isGrowthExperimentBlocking(other, now)) continue;
    if (
      other.target_url === candidate.target_url ||
      (other.surface === candidate.surface && other.target_path === candidate.target_path)
    ) {
      return other;
    }
    // Shared files conflict while another experiment is still in flight.
    if (GROWTH_INFLIGHT_STAGES.includes(other.stage)) {
      if (growthFilesForState(other).some((f) => files.has(f))) return other;
    }
  }
  return null;
}

export function countGrowthApprovalsToday(
  experiments: GrowthExperimentState[],
  now = new Date(),
): number {
  const start = new Date(now);
  start.setUTCHours(0, 0, 0, 0);
  const iso = start.toISOString();
  return experiments.filter((s) => {
    if (s.source === 'synthetic_dry_run') return false;
    if (s.hitl_dispatched_at) return s.hitl_dispatched_at >= iso;
    if (s.hitl_last_notified_at) {
      // Legacy cards: count the original request on the day the experiment was created.
      return s.created_at >= iso;
    }
    return (
      s.created_at >= iso &&
      ['DETECTED', 'ANALYZED', 'PATCHING', 'GATED'].includes(s.stage) &&
      s.gate_version === 2
    );
  }).length;
}
