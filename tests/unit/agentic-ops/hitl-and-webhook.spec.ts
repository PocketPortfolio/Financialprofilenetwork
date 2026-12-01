import { createHmac } from 'crypto';
import { describe, expect, it } from 'vitest';
import {
  normalizeGitHubSecurityPayload,
  verifyGitHubWebhookSignature,
} from '@/lib/agentic-ops/github-webhook';
import { createHitlTokenPair, verifyHitlToken } from '@/lib/agentic-ops/hitl-token';
import {
  classifyRuntimeReachability,
  validateDiffAllowlist,
} from '@/lib/agentic-ops/ciso';
import { isChangeFreezeActive } from '@/lib/agentic-ops/business-ops-calendar';

describe('verifyGitHubWebhookSignature', () => {
  it('accepts valid sha256 HMAC', () => {
    const secret = 'test-webhook-secret';
    const body = '{"action":"created"}';
    const sig = `sha256=${createHmac('sha256', secret).update(body).digest('hex')}`;
    expect(verifyGitHubWebhookSignature(body, sig, secret)).toBe(true);
  });

  it('rejects forged signatures', () => {
    expect(
      verifyGitHubWebhookSignature('{}', 'sha256:deadbeef', 'test-webhook-secret')
    ).toBe(false);
  });
});

describe('normalizeGitHubSecurityPayload', () => {
  it('accepts moderate+ dependabot alerts', () => {
    const n = normalizeGitHubSecurityPayload('dependabot_alert', {
      action: 'created',
      alert: {
        number: 1,
        html_url: 'https://example.com',
        security_advisory: { ghsa_id: 'GHSA-aaaa-bbbb-cccc', severity: 'high' },
        dependency: { package: { name: 'next' } },
      },
    });
    expect(n.should_process).toBe(true);
    expect(n.severity).toBe('high');
    expect(n.package).toBe('next');
  });

  it('forces secret scanning to critical process', () => {
    const n = normalizeGitHubSecurityPayload('secret_scanning_alert', {
      action: 'created',
      alert: { number: 9, html_url: 'https://example.com/secret' },
    });
    expect(n.should_process).toBe(true);
    expect(n.severity).toBe('critical');
  });
});

describe('HITL token (H1/H3)', () => {
  it('round-trips approve token with SHA binding', () => {
    process.env.HITL_SIGNING_SECRET = 'unit-test-hitl-secret';
    const pair = createHitlTokenPair({
      incident_id: 'GHSA-test',
      patch_commit_sha: 'abc123def456',
      preview_deployment_id: 'dpl_1',
      ttlSec: 600,
    });
    const approve = verifyHitlToken(pair.approveToken);
    expect(approve?.action).toBe('approve');
    expect(approve?.patch_commit_sha).toBe('abc123def456');
    expect(approve?.jti).toBe(pair.jti);
    const reject = verifyHitlToken(pair.rejectToken);
    expect(reject?.action).toBe('reject');
  });

  it('rejects tampered token', () => {
    process.env.HITL_SIGNING_SECRET = 'unit-test-hitl-secret';
    const pair = createHitlTokenPair({
      incident_id: 'GHSA-test',
      patch_commit_sha: 'abc',
      preview_deployment_id: 'dpl',
    });
    expect(verifyHitlToken(pair.approveToken + 'x')).toBeNull();
  });
});

describe('CISO reachability + diff allowlist', () => {
  it('classifies eslint as build_only_devdep', () => {
    expect(classifyRuntimeReachability('eslint')).toBe('build_only_devdep');
  });

  it('blocks docs/command ship-surface leaks', () => {
    const v = validateDiffAllowlist(
      ['package.json', 'docs/command/secret.md'],
      { allowed_paths: ['package.json', 'package-lock.json'], max_semver_delta: 'patch' }
    );
    expect(v.ok).toBe(false);
    expect(v.violations.some((x) => x.includes('docs/command'))).toBe(true);
  });
});

describe('business-ops-calendar', () => {
  it('loads calendar without throw', () => {
    expect(() => isChangeFreezeActive(new Date('2026-12-02T08:30:00Z'))).not.toThrow();
  });
});
