/**
 * Harness integrity eval helpers — encode failure modes from the 2026-12-02
 * CISO HITL stall (operator drive replaced the autonomous loop).
 *
 * Paradox lesson: boundaries + evaluation loops are the product. If Eng patch
 * stalls silently on Vercel, or we pin a weaker GHSA version while stronger
 * open alerts exist for the same package, the harness has failed — not "ops noise".
 */

export type DependabotPatchAlert = {
  ghsa_id: string;
  package_name?: string;
  first_patched_version: string | null;
};

/** Numeric-ish semver compare: 8.0.2 > 7.5.24 > 7.5.7 */
export function comparePatchedVersions(a: string, b: string): number {
  return a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' });
}

/**
 * Choose the patch target for Eng.
 * NEVER short-circuit to the incident GHSA's first_patched_version when the
 * same package has a stronger open alert (tar GHSA→7.5.24 while peers need 8.0.2).
 */
export function selectTargetPatchedVersion(
  alerts: DependabotPatchAlert[],
  incidentId: string,
  packageName?: string
): string | null {
  const pkg =
    packageName ||
    alerts.find((a) => a.ghsa_id === incidentId)?.package_name ||
    undefined;

  let max: string | null = null;
  for (const alert of alerts) {
    if (!alert.first_patched_version) continue;
    if (pkg) {
      if (alert.package_name !== pkg) continue;
    } else if (alert.ghsa_id !== incidentId) {
      continue;
    }
    if (!max || comparePatchedVersions(alert.first_patched_version, max) > 0) {
      max = alert.first_patched_version;
    }
  }
  return max;
}

/** Vercel sandbox HOME ENOENT / deferred-cron stall — must redrive, never babysit GitHub. */
export function isServerlessNpmStallError(error: string | null | undefined): boolean {
  if (!error) return false;
  const e = error.toLowerCase();
  return (
    e.includes('sbx_user') ||
    e.includes("mkdir '/home/") ||
    e.includes('awaiting_cron_eng_patch') ||
    (e.includes('enoent') && e.includes('npm')) ||
    (e.includes('eng_patch:command failed') && e.includes('enoent'))
  );
}

/**
 * Patch SHA exists; harness is waiting for Preview Ready or verify:* evidence.
 * 2026-12-06 websocket-driver: cron left BUILDING, next tick started a new package —
 * Ready Preview never woke HITL (last-mile false positive).
 */
export function isAwaitingPreprodEvidenceError(
  error: string | null | undefined
): boolean {
  if (error == null) return false;
  const e = String(error).toLowerCase();
  return (
    e.includes('awaiting_preprod') ||
    e.includes('preview_building') ||
    e.includes('preview_wait') ||
    e.includes('preprod_waiting') ||
    e.includes('building') ||
    e.startsWith('preview_')
  );
}

/**
 * Pre-HITL wake path dead — Preview may be Ready but CEO never gets email.
 * Dompurify 2026-12-06: vercel_token_missing + spawn git ENOENT + ignored deployment_status.
 * websocket-driver 2026-12-06: awaiting_preprod_evidence:BUILDING after Ready.
 */
export function isHitlWakeStallError(error: string | null | undefined): boolean {
  if (!error) return false;
  const e = error.toLowerCase();
  return (
    isServerlessNpmStallError(error) ||
    isAwaitingPreprodEvidenceError(error) ||
    e.includes('spawn git enoent') ||
    e.includes('gate_checkout_failed') ||
    e.includes('vercel_token_missing') ||
    e.includes('security_gate:spawn git')
  );
}

/** unknown=0 · low=1 · moderate/medium=2 · high=3 · critical=4 */
export function securitySeverityRank(severity: string | null | undefined): number {
  const s = String(severity ?? '').toLowerCase();
  if (s === 'critical') return 4;
  if (s === 'high') return 3;
  if (s === 'moderate' || s === 'medium') return 2;
  if (s === 'low') return 1;
  return 0;
}

/** Cron candidate — enough fields to score last-mile vs new-bump. */
export type CronEngPatchCandidate = {
  incident_id: string;
  package?: string | null;
  severity: string;
  error?: string | null;
  patch_commit_sha?: string | null;
};

/**
 * Higher score = must run this tick before any new npm bump.
 * Last-mile rule: SHA + awaiting Preview/evidence beats unpatched stalls.
 */
export function scoreCronEngPatchPriority(c: CronEngPatchCandidate): number {
  const waiting =
    c.patch_commit_sha &&
    (isAwaitingPreprodEvidenceError(c.error) || c.error == null)
      ? 100
      : 0;
  const stall = isServerlessNpmStallError(c.error) ? 10 : 0;
  const rank = securitySeverityRank(c.severity);
  return waiting + stall + rank;
}

/** One package per tick — prefer last-mile wake over starting another bump. */
export function selectNextEngPatchForCronTick<T extends CronEngPatchCandidate>(
  candidates: T[]
): T | null {
  if (!candidates.length) return null;
  return [...candidates].sort(
    (a, b) =>
      scoreCronEngPatchPriority(b) - scoreCronEngPatchPriority(a) ||
      a.incident_id.localeCompare(b.incident_id)
  )[0];
}

/**
 * Last-mile false positive: Vercel/UI shows Ready (or honourable gate possible)
 * while ledger is still ENG_PATCH with a patch SHA — HITL was never dispatched.
 * This is a harness defect, not "ops noise".
 */
export function isLastMileHitlFalsePositive(opts: {
  stage: string;
  patch_commit_sha?: string | null;
  error?: string | null;
  previewReady?: boolean;
}): boolean {
  if (opts.stage !== 'ENG_PATCH') return false;
  if (!opts.patch_commit_sha) return false;
  if (opts.previewReady) return true;
  return isAwaitingPreprodEvidenceError(opts.error) || opts.error == null;
}

/**
 * GitHub Actions red-X / billing quarantine mail is NOT a HITL signal.
 * CEO monitors ai@ for [CISO HITL · …] only.
 */
export function isActionsQuarantineNoiseSubject(subject: string): boolean {
  const s = subject.toLowerCase();
  if (s.includes('[ciso hitl')) return false;
  return (
    s.includes('pr run failed') ||
    s.includes('ci/cd pipeline') ||
    s.includes('codeql') ||
    s.includes('gitleaks') ||
    s.includes('lighthouse ci') ||
    s.includes('dependency review') ||
    s.includes('secret scan')
  );
}

/**
 * Ahead sec/* may short-circuit Eng only when tip pin already meets package-wide MAX.
 * Under-pin (dompurify 3.4.18 while MAX is 3.5.0) must fall through and bump.
 */
export function shouldShortCircuitAlreadyAhead(
  tipPin: string | null | undefined,
  targetVersion: string | null | undefined
): boolean {
  return pinSatisfiesFirstPatched(tipPin, targetVersion);
}

/** Evidence that must exist before HITL — stamp paths are defects. */
export function isHonourableGateEvidence(
  evidence: string | null | undefined
): boolean {
  return evidence === 'vercel_preview' || evidence === 'verify_security_gate';
}

/**
 * True when installed pin on main meets or exceeds the alert's first_patched_version.
 * Used post-promote: if true, the Security board must not stay "open".
 */
export function pinSatisfiesFirstPatched(
  installedPin: string | null | undefined,
  firstPatchedVersion: string | null | undefined
): boolean {
  if (!installedPin || !firstPatchedVersion) return false;
  const installed = installedPin.replace(/^[=^~>=<\s]+/, '').trim();
  const need = firstPatchedVersion.replace(/^[=^~>=<\s]+/, '').trim();
  if (!installed || !need) return false;
  return comparePatchedVersions(installed, need) >= 0;
}
