import { createHmac, timingSafeEqual } from 'crypto';
import type { SecuritySeverity, SecuritySourceEvent } from './types';

/** Verify GitHub webhook HMAC (X-Hub-Signature-256). */
export function verifyGitHubWebhookSignature(
  rawBody: string,
  signatureHeader: string | null,
  secret: string
): boolean {
  if (!signatureHeader || !secret) return false;
  const expected = `sha256=${createHmac('sha256', secret).update(rawBody).digest('hex')}`;
  const a = Buffer.from(expected);
  const b = Buffer.from(signatureHeader);
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

export interface NormalizedSecurityEvent {
  incident_id: string;
  source_event: SecuritySourceEvent;
  severity: SecuritySeverity;
  package?: string;
  advisory_url?: string;
  should_process: boolean;
  reason?: string;
}

/** GitHub Dependabot uses `low|medium|high|critical`; webhook/UI often say `moderate`. */
export function mapGitHubSecuritySeverity(raw: unknown): SecuritySeverity {
  const s = String(raw ?? '').toLowerCase();
  if (s === 'critical') return 'critical';
  if (s === 'high') return 'high';
  if (s === 'moderate' || s === 'medium') return 'moderate';
  if (s === 'low') return 'low';
  return 'unknown';
}

/** Harness intake floor. Unmapped `unknown` stays out of the loop. */
export const HARNESS_MIN_SEVERITY: SecuritySeverity = 'low';

const SEVERITY_RANK: Record<SecuritySeverity, number> = {
  unknown: 0,
  low: 1,
  moderate: 2,
  high: 3,
  critical: 4,
};

export function severityAtLeast(sev: SecuritySeverity, min: SecuritySeverity): boolean {
  return SEVERITY_RANK[sev] >= SEVERITY_RANK[min];
}

/**
 * Normalize GitHub security webhook payloads into a bounded incident shape.
 * Supports dependabot_alert, code_scanning_alert, secret_scanning_alert, repository_advisory.
 */
export function normalizeGitHubSecurityPayload(
  eventName: string | null,
  payload: Record<string, unknown>
): NormalizedSecurityEvent {
  const action = String(payload.action ?? '');

  if (eventName === 'secret_scanning_alert') {
    const alert = (payload.alert ?? {}) as Record<string, unknown>;
    return {
      incident_id: `secret-${alert.number ?? 'unknown'}`,
      source_event: 'secret_scanning_alert',
      severity: 'critical',
      advisory_url: String(alert.html_url ?? '') || undefined,
      should_process: true,
    };
  }

  if (eventName === 'code_scanning_alert') {
    const alert = (payload.alert ?? {}) as Record<string, unknown>;
    const rule = (alert.rule ?? {}) as Record<string, unknown>;
    const severity = mapGitHubSecuritySeverity(
      rule.security_severity_level ?? rule.severity ?? alert.severity
    );
    const id = `codeql-${alert.number ?? rule.id ?? 'unknown'}`;
    if (!severityAtLeast(severity, HARNESS_MIN_SEVERITY)) {
      return {
        incident_id: id,
        source_event: 'code_scanning_alert',
        severity,
        should_process: false,
        reason: 'below low',
      };
    }
    return {
      incident_id: id,
      source_event: 'code_scanning_alert',
      severity,
      advisory_url: String(alert.html_url ?? '') || undefined,
      should_process: ['created', 'reopened', 'appeared_in_branch'].includes(action) || !action,
    };
  }

  if (eventName === 'dependabot_alert' || (payload.alert && (payload.alert as Record<string, unknown>).security_advisory)) {
    const alert = (payload.alert ?? payload) as Record<string, unknown>;
    const securityAdvisory = (alert.security_advisory ?? {}) as Record<string, unknown>;
    const dependency = (alert.dependency ?? {}) as Record<string, unknown>;
    const pkg = (dependency.package ?? {}) as Record<string, unknown>;
    const severity = mapGitHubSecuritySeverity(securityAdvisory.severity ?? alert.severity);
    const packageName = String(pkg.name ?? '');
    const incident_id = securityAdvisory.ghsa_id
      ? String(securityAdvisory.ghsa_id)
      : `dependabot-${alert.number ?? 'unknown'}`;
    const should =
      ['created', 'reopened', 'auto_reopened'].includes(action) || action === '';
    if (!should) {
      return {
        incident_id,
        source_event: 'dependabot_alert',
        severity,
        package: packageName || undefined,
        should_process: false,
        reason: `ignored action=${action}`,
      };
    }
    if (!severityAtLeast(severity, HARNESS_MIN_SEVERITY)) {
      return {
        incident_id,
        source_event: 'dependabot_alert',
        severity,
        package: packageName || undefined,
        should_process: false,
        reason: 'below low',
      };
    }
    const ref0 = Array.isArray(securityAdvisory.references)
      ? securityAdvisory.references[0]
      : undefined;
    return {
      incident_id,
      source_event: 'dependabot_alert',
      severity,
      package: packageName || undefined,
      advisory_url: String(alert.html_url ?? ref0 ?? '') || undefined,
      should_process: true,
    };
  }

  if (eventName === 'repository_advisory' || payload.security_advisory) {
    const adv = (payload.security_advisory ?? payload) as Record<string, unknown>;
    const severity = mapGitHubSecuritySeverity(adv.severity);
    const id = String(adv.ghsa_id ?? `advisory-${adv.number ?? 'unknown'}`);
    const inScope = severityAtLeast(severity, HARNESS_MIN_SEVERITY);
    return {
      incident_id: id,
      source_event: 'repository_advisory',
      severity,
      advisory_url: String(adv.html_url ?? '') || undefined,
      should_process: inScope,
      reason: inScope ? undefined : 'below low',
    };
  }

  // deployment_status is handled by a separate route
  return {
    incident_id: `unknown-${Date.now()}`,
    source_event: 'dependabot_alert',
    severity: 'unknown',
    should_process: false,
    reason: `unsupported event=${eventName}`,
  };
}
