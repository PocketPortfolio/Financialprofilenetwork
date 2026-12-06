/**
 * Shared Preview Ready → HITL wake.
 * Design contract: email on Ready, not on the next cron tick.
 */
import { resolveSecBranchForPreviewWake } from './github-api';
import { onPreviewDeploymentStatus } from './pipeline';
import type { SecurityRemediationState } from './types';

export async function wakeHitlFromDeploymentStatusPayload(
  payload: Record<string, unknown>
): Promise<{
  ignored?: string;
  branch?: string;
  resolve?: string;
  result: SecurityRemediationState | null;
}> {
  const deployment = (payload.deployment ?? payload) as Record<string, unknown>;
  const deploymentStatus = (payload.deployment_status ?? payload) as Record<string, unknown>;
  const state = String(deploymentStatus.state ?? payload.state ?? '').toLowerCase();
  if (!['success', 'error', 'failure'].includes(state)) {
    return { ignored: state || 'unknown_state', result: null };
  }

  const ref = String(deployment.ref ?? payload.ref ?? '');
  const sha = String(deployment.sha ?? payload.sha ?? ref);
  const environment = String(
    deployment.environment ?? deploymentStatus.environment ?? payload.environment ?? ''
  );
  const deploymentPayload = (deployment.payload ?? {}) as Record<string, unknown>;
  const url = String(
    deploymentStatus.environment_url ?? deploymentPayload.url ?? payload.url ?? ''
  );
  const deploymentId = String(deployment.id ?? deploymentStatus.id ?? sha);

  const resolved = await resolveSecBranchForPreviewWake({ ref, sha, environment });
  if (!resolved.branch) {
    return {
      ignored: `non_sec_branch:${resolved.detail}`,
      resolve: resolved.detail,
      result: null,
    };
  }

  const result = await onPreviewDeploymentStatus({
    branch: resolved.branch,
    sha,
    deploymentId,
    url: url || 'https://www.pocketportfolio.app/api/health',
    state: state as 'success' | 'error' | 'failure',
    evidence: state === 'success' ? 'vercel_preview' : undefined,
  });

  return {
    branch: resolved.branch,
    resolve: resolved.detail,
    result,
  };
}
