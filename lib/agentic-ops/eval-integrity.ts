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
 * Pre-HITL wake path dead — Preview may be Ready but CEO never gets email.
 * Dompurify 2026-12-06: vercel_token_missing + spawn git ENOENT + ignored deployment_status.
 */
export function isHitlWakeStallError(error: string | null | undefined): boolean {
  if (!error) return false;
  const e = error.toLowerCase();
  return (
    isServerlessNpmStallError(error) ||
    e.includes('spawn git enoent') ||
    e.includes('gate_checkout_failed') ||
    e.includes('vercel_token_missing') ||
    e.includes('security_gate:spawn git') ||
    e.includes('preprod_waiting') ||
    e.includes('preview_building')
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
