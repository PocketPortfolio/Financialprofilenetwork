import { createHmac } from 'crypto';
import { describe, expect, it } from 'vitest';
import {
  normalizeGitHubSecurityPayload,
  verifyGitHubWebhookSignature,
} from '@/lib/agentic-ops/github-webhook';
import { createHitlTokenPair, verifyHitlToken } from '@/lib/agentic-ops/hitl-token';
import { shouldRemindHitl } from '@/lib/agentic-ops/hitl-remind';
import { hitlEmailSubject } from '@/lib/agentic-ops/email-hitl';
import {
  classifyRuntimeReachability,
  runCisoTriage,
  shouldImmediatePage,
  validateDiffAllowlist,
} from '@/lib/agentic-ops/ciso';
import { createInitialState } from '@/lib/agentic-ops/types';
import { freezeBlocksSeverity } from '@/lib/agentic-ops/business-ops-calendar';
import { securitySeverityRank } from '@/lib/agentic-ops/eval-integrity';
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

  it('accepts low dependabot alerts', () => {
    const n = normalizeGitHubSecurityPayload('dependabot_alert', {
      action: 'created',
      alert: {
        number: 3,
        html_url: 'https://example.com/low',
        security_advisory: { ghsa_id: 'GHSA-low0-test-0001', severity: 'low' },
        dependency: { package: { name: 'follow-redirects' } },
      },
    });
    expect(n.should_process).toBe(true);
    expect(n.severity).toBe('low');
    expect(n.package).toBe('follow-redirects');
  });

  it('rejects unmapped dependabot severity', () => {
    const n = normalizeGitHubSecurityPayload('dependabot_alert', {
      action: 'created',
      alert: {
        number: 4,
        html_url: 'https://example.com/unknown',
        security_advisory: { ghsa_id: 'GHSA-unkn-test-0001', severity: 'informational' },
        dependency: { package: { name: 'next' } },
      },
    });
    expect(n.should_process).toBe(false);
    expect(n.severity).toBe('unknown');
    expect(n.reason).toBe('below low');
  });

  it('accepts low code scanning and repository advisory', () => {
    const codeql = normalizeGitHubSecurityPayload('code_scanning_alert', {
      action: 'created',
      alert: {
        number: 11,
        html_url: 'https://example.com/codeql',
        rule: { id: 'js/low', security_severity_level: 'low' },
      },
    });
    expect(codeql.should_process).toBe(true);
    expect(codeql.severity).toBe('low');

    const advisory = normalizeGitHubSecurityPayload('repository_advisory', {
      action: 'published',
      security_advisory: {
        ghsa_id: 'GHSA-low0-adv-0001',
        severity: 'low',
        html_url: 'https://example.com/adv',
      },
    });
    expect(advisory.should_process).toBe(true);
    expect(advisory.severity).toBe('low');
  });

  it('maps GitHub API medium severity to moderate', () => {
    const n = normalizeGitHubSecurityPayload('dependabot_alert', {
      action: 'created',
      alert: {
        number: 2,
        html_url: 'https://example.com/2',
        security_advisory: { ghsa_id: 'GHSA-medium-test-0001', severity: 'medium' },
        dependency: { package: { name: 'minimatch' } },
      },
    });
    expect(n.should_process).toBe(true);
    expect(n.severity).toBe('moderate');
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

describe('HITL remind eligibility', () => {
  const base = {
    stage: 'HITL_AWAITING' as const,
    hitl_status: 'AWAITING_ABBA_DECISION' as const,
    hitl_jti_consumed: false,
    hitl_token_exp: 1,
    hitl_last_notified_at: null as string | null,
    source_event: 'dependabot_alert' as const,
    patch_commit_sha: 'abc',
    updated_at: new Date(1_000_000 * 1000).toISOString(),
  };

  it('reminds when token expired and interval clear', () => {
    const now = 1_000_000;
    expect(shouldRemindHitl({ ...base, hitl_token_exp: now - 10 }, now, 3600).remind).toBe(
      true
    );
  });

  it('overlap-refreshes while the current card is still live', () => {
    const now = 1_000_000;
    const eligibility = shouldRemindHitl(
      {
        ...base,
        hitl_token_exp: now + 6 * 3600,
        hitl_last_notified_at: new Date((now - 6 * 3600) * 1000).toISOString(),
      },
      now,
      3600
    );
    expect(eligibility.remind).toBe(true);
    expect(eligibility.reason).toBe('overlap_refresh');
  });

  it('skips inside remind interval so reminder sends do not overlap', () => {
    const now = 1_000_000;
    expect(
      shouldRemindHitl(
        {
          ...base,
          hitl_token_exp: now + 3600,
          hitl_last_notified_at: new Date((now - 60) * 1000).toISOString(),
        },
        now,
        3600
      ).reason
    ).toBe('remind_interval');
  });

  it('re-pages after Approve-without-ship while the incident is FAILED', () => {
    const now = 1_000_000;
    const eligibility = shouldRemindHitl(
      {
        ...base,
        stage: 'FAILED',
        hitl_status: 'APPROVED',
        hitl_jti_consumed: true,
        hitl_token_exp: now + 3600,
        hitl_last_notified_at: new Date((now - 10 * 3600) * 1000).toISOString(),
        updated_at: new Date((now - 60) * 1000).toISOString(),
      },
      now,
      3600
    );
    expect(eligibility.remind).toBe(true);
    expect(eligibility.reason).toBe('failed_ship_pr_open');
  });

  it('still skips unused HITL after the nonce is consumed and ship has not failed', () => {
    const now = 1_000_000;
    expect(
      shouldRemindHitl(
        {
          ...base,
          hitl_jti_consumed: true,
          hitl_token_exp: now - 10,
        },
        now,
        3600
      ).reason
    ).toBe('jti_consumed');
  });

  it('reminder subject marks REMINDER', () => {
    const subject = hitlEmailSubject(
      {
        incident_id: 'GHSA-vr58-973w-rrxh',
        severity: 'high',
        package: 'protobufjs',
        ciso_triage_verdict: 'PATCH_REQUIRED',
      } as never,
      { reminder: true }
    );
    expect(subject).toContain('REMINDER');
    expect(subject).toContain('GHSA-vr58-973w-rrxh');
  });
});

describe('CISO low-severity triage', () => {
  function incident(partial: {
    severity: 'low' | 'moderate' | 'high' | 'critical';
    package: string;
  }) {
    return createInitialState({
      incident_id: 'GHSA-triage-test',
      source_event: 'dependabot_alert',
      severity: partial.severity,
      package: partial.package,
      trace_id: 'trace-low',
    });
  }

  it('queues dev-only low on the digest, same as moderate', () => {
    const low = runCisoTriage(incident({ severity: 'low', package: 'eslint' }));
    expect(low.ciso_triage_verdict).toBe('DIGEST');
    expect(low.hitl_status).toBe('DIGEST_QUEUED');
    expect(low.stage).toBe('OPS_PREPROD');
  });

  it('requires a patch for production-reachable low', () => {
    const low = runCisoTriage(incident({ severity: 'low', package: 'next' }));
    expect(low.ciso_triage_verdict).toBe('PATCH_REQUIRED');
    expect(low.stage).toBe('ENG_PATCH');
    expect(low.ciso_triage_spec?.max_semver_delta).toBe('patch');
  });

  it('does not P0-page low vulnerabilities', () => {
    expect(shouldImmediatePage('low', 'prod_runtime', 'PATCH_REQUIRED')).toBe(false);
    expect(shouldImmediatePage('low', 'build_only_devdep', 'DIGEST')).toBe(false);
  });

  it('holds low during change freeze', () => {
    expect(freezeBlocksSeverity('low', { active: true, windowId: 'wed-harness-paradox-slot' })).toBe(
      true
    );
    expect(
      freezeBlocksSeverity('critical', { active: true, windowId: 'wed-harness-paradox-slot' })
    ).toBe(false);
  });

  it('ranks low below moderate on the cron queue', () => {
    expect(securitySeverityRank('low')).toBeLessThan(securitySeverityRank('moderate'));
    expect(securitySeverityRank('unknown')).toBe(0);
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

describe('shouldDeferEngPatchToCron', () => {
  it('defers npm Eng patch on Vercel webhook path', async () => {
    const { shouldDeferEngPatchToCron } = await import('@/lib/agentic-ops/pipeline');
    expect(
      shouldDeferEngPatchToCron({
        VERCEL: '1',
      } as NodeJS.ProcessEnv)
    ).toBe(true);
  });

  it('runs inline when cron forces patch', async () => {
    const { shouldDeferEngPatchToCron } = await import('@/lib/agentic-ops/pipeline');
    expect(
      shouldDeferEngPatchToCron({
        VERCEL: '1',
        AGENTIC_OPS_FORCE_INLINE_PATCH: '1',
      } as NodeJS.ProcessEnv)
    ).toBe(false);
  });

  it('runs inline off Vercel', async () => {
    const { shouldDeferEngPatchToCron } = await import('@/lib/agentic-ops/pipeline');
    expect(shouldDeferEngPatchToCron({} as NodeJS.ProcessEnv)).toBe(false);
  });
});

describe('eval-integrity (harness paradox lessons)', () => {
  it('selects package-wide MAX patched version — never weaker GHSA short-circuit', async () => {
    const { selectTargetPatchedVersion } = await import('@/lib/agentic-ops/eval-integrity');
    const target = selectTargetPatchedVersion(
      [
        {
          ghsa_id: 'GHSA-25mm-r35j-6hgm',
          package_name: 'tar',
          first_patched_version: '7.5.24',
        },
        {
          ghsa_id: 'GHSA-other-tar-800',
          package_name: 'tar',
          first_patched_version: '8.0.2',
        },
        {
          ghsa_id: 'GHSA-ws',
          package_name: 'ws',
          first_patched_version: '8.23.0',
        },
      ],
      'GHSA-25mm-r35j-6hgm',
      'tar'
    );
    expect(target).toBe('8.0.2');
  });

  it('flags Vercel sbx_user ENOENT as serverless stall', async () => {
    const { isServerlessNpmStallError, isHonourableGateEvidence } = await import(
      '@/lib/agentic-ops/eval-integrity'
    );
    expect(
      isServerlessNpmStallError(
        "eng_patch:Command failed: npm install\nnpm error path /home/sbx_user1051"
      )
    ).toBe(true);
    expect(isServerlessNpmStallError('awaiting_cron_eng_patch')).toBe(true);
    expect(isServerlessNpmStallError('diff_scope_violations:foo')).toBe(false);
    expect(isHonourableGateEvidence('verify_security_gate')).toBe(true);
    expect(isHonourableGateEvidence(null)).toBe(false);
  });

  it('requires installed pin ≥ first_patched_version before board can clear', async () => {
    const { pinSatisfiesFirstPatched } = await import('@/lib/agentic-ops/eval-integrity');
    expect(pinSatisfiesFirstPatched('8.0.2', '8.0.0')).toBe(true);
    expect(pinSatisfiesFirstPatched('0.8.0', '0.8.1')).toBe(false);
    expect(pinSatisfiesFirstPatched('11.0.8', '11.0.8')).toBe(true);
    expect(pinSatisfiesFirstPatched(null, '8.0.0')).toBe(false);
  });

  it('refuses already_ahead short-circuit when tip under-pins MAX (dompurify lesson)', async () => {
    const { shouldShortCircuitAlreadyAhead, isHitlWakeStallError } = await import(
      '@/lib/agentic-ops/eval-integrity'
    );
    expect(shouldShortCircuitAlreadyAhead('3.4.18', '3.5.0')).toBe(false);
    expect(shouldShortCircuitAlreadyAhead('3.5.0', '3.5.0')).toBe(true);
    expect(isHitlWakeStallError('security_gate:spawn git ENOENT')).toBe(true);
    expect(isHitlWakeStallError('preview_request vercel_token_missing')).toBe(true);
    expect(isHitlWakeStallError('awaiting_preprod_evidence:BUILDING')).toBe(true);
    expect(isHitlWakeStallError('diff_scope_violations:foo')).toBe(false);
  });

  it('last-mile: cron prefers Ready-wait SHA over starting a new package bump', async () => {
    const {
      selectNextEngPatchForCronTick,
      isLastMileHitlFalsePositive,
      isActionsQuarantineNoiseSubject,
    } = await import('@/lib/agentic-ops/eval-integrity');

    // Real 2026-12-06 failure shape: websocket-driver BUILDING vs unpatched sibling.
    const next = selectNextEngPatchForCronTick([
      {
        incident_id: 'GHSA-new-pkg',
        package: 'cross-spawn',
        severity: 'high',
        error: 'awaiting_cron_eng_patch',
        patch_commit_sha: null,
      },
      {
        incident_id: 'GHSA-j7r2-xppq-m353',
        package: 'websocket-driver',
        severity: 'moderate',
        error: 'awaiting_preprod_evidence:BUILDING',
        patch_commit_sha: '0ffd2c97dd',
      },
    ]);
    expect(next?.incident_id).toBe('GHSA-j7r2-xppq-m353');

    expect(
      isLastMileHitlFalsePositive({
        stage: 'ENG_PATCH',
        patch_commit_sha: '0ffd2c97dd',
        error: 'awaiting_preprod_evidence:BUILDING',
        previewReady: true,
      })
    ).toBe(true);
    expect(
      isLastMileHitlFalsePositive({
        stage: 'HITL_AWAITING',
        patch_commit_sha: '0ffd2c97dd',
        previewReady: true,
      })
    ).toBe(false);

    expect(
      isActionsQuarantineNoiseSubject(
        '[PocketPortfolio] PR run failed: CI/CD Pipeline - sec(websocket-driver)'
      )
    ).toBe(true);
    expect(
      isActionsQuarantineNoiseSubject(
        '[CISO HITL · MODERATE] Ready to Deploy: websocket-driver (GHSA-j7r2-xppq-m353)'
      )
    ).toBe(false);
  });

  it('backup poll source includes low alerts and Dependabot cursor pagination', async () => {
    const { readFileSync } = await import('fs');
    const { join } = await import('path');
    const src = readFileSync(join(process.cwd(), 'lib/agentic-ops/github-api.ts'), 'utf8');
    expect(src).toContain('Returns normalized low+ items');
    expect(src).toContain('after=');
    expect(src).not.toContain('page=${page}');
  });

  it('cron source must call selectNextEngPatchForCronTick (last-mile priority)', async () => {
    const { readFileSync } = await import('fs');
    const { join } = await import('path');
    const src = readFileSync(
      join(process.cwd(), 'app/api/cron/agentic-ops-backup-poll/route.ts'),
      'utf8'
    );
    expect(src).toContain('selectNextEngPatchForCronTick');
  });

  it('security webhook source must wake deployment_status for sec/* (not ignore)', async () => {
    const { readFileSync } = await import('fs');
    const { join } = await import('path');
    const src = readFileSync(
      join(process.cwd(), 'app/api/agentic-ops/github-webhook/route.ts'),
      'utf8'
    );
    expect(src).toContain("eventName === 'deployment_status'");
    expect(src).toContain('wakeHitlFromDeploymentStatusPayload');
    // Regression: never silently ignore deployment_status again
    expect(src).not.toMatch(
      /deployment_status \|\| eventName === 'ping'[\s\S]*ignored: eventName/
    );
  });

  it('Preview Ready wake resolves sec/* when deployment.ref is a commit SHA', async () => {
    const { looksLikeGitSha } = await import('@/lib/agentic-ops/github-api');
    const { readFileSync } = await import('fs');
    const { join } = await import('path');
    // Real Vercel→GitHub shape (engine.io 2026-12-06): ref === sha, environment === Preview
    expect(looksLikeGitSha('fadda40236a70acf3935ab5d985f2c5574841433')).toBe(true);
    expect(looksLikeGitSha('sec/ghsa-c8pq-854x-25q2')).toBe(false);
    const wake = readFileSync(
      join(process.cwd(), 'lib/agentic-ops/deployment-status-wake.ts'),
      'utf8'
    );
    const api = readFileSync(join(process.cwd(), 'lib/agentic-ops/github-api.ts'), 'utf8');
    expect(wake).toContain('resolveSecBranchForPreviewWake');
    expect(api).toContain('branches-where-head');
  });
});

describe('preprod gates', () => {
  it('rejects synthetic eng-commit tech evidence', async () => {
    const { assertTechGatesGreen, assertPreprodReadyToPromote } = await import(
      '@/lib/agentic-ops/preprod-gates'
    );
    const state = {
      source_event: 'dependabot_alert' as const,
      severity: 'high' as const,
      diff_scope_valid: true,
      ci_gates: {
        unit_and_importer_tests: 'PASS' as const,
        security_scan: 'PASS' as const,
        preview_url: 'https://example.com',
        preview_deployment_id: 'eng-commit-abcdef',
        rollback_sha: null,
        gate_evidence: 'vercel_preview' as const,
      },
      business_ops_gates: {
        change_freeze_active: false,
        ship_surface_clean: true,
        recommended_window: 'IMMEDIATE' as const,
      },
    };
    expect(assertTechGatesGreen(state as never).ok).toBe(false);
    expect(assertPreprodReadyToPromote(state as never).ok).toBe(false);
  });

  it('allows dry_run evidence for HITL page but not promote', async () => {
    const { assertTechGatesGreen, assertPreprodReadyToPromote } = await import(
      '@/lib/agentic-ops/preprod-gates'
    );
    const state = {
      source_event: 'synthetic_dry_run' as const,
      severity: 'moderate' as const,
      diff_scope_valid: true,
      ci_gates: {
        unit_and_importer_tests: 'PASS' as const,
        security_scan: 'PASS' as const,
        preview_url: 'https://sec-dry-run.vercel.app',
        preview_deployment_id: 'dry-preview-x',
        rollback_sha: null,
        gate_evidence: 'dry_run' as const,
      },
      business_ops_gates: {
        change_freeze_active: false,
        ship_surface_clean: true,
        recommended_window: 'IMMEDIATE' as const,
      },
    };
    expect(assertTechGatesGreen(state as never, { allowDryRun: true }).ok).toBe(true);
    expect(assertPreprodReadyToPromote(state as never).ok).toBe(false);
  });
});
