/**
 * Bounded growth/* patch loop — allowlisted files only, max 2 attempts.
 * Dry-run path records intended files without writing GitHub.
 */
import { getGithubRepoConfig } from '../github-api';
import { assertGrowthDiffScope } from './scope';
import type { GrowthExperimentState } from './types';
import type { GrowthHypothesis as Hyp } from './analyst';

export type PatchPlan = {
  branch: string;
  files: Array<{ path: string; note: string }>;
  claimText: string;
};

export function planPatchFiles(hyp: Hyp): PatchPlan {
  const id = hyp.signal.target_path.replace(/\W+/g, '-').replace(/^-|-$/g, '');
  const branchBase = `growth/gro-${id}-${hyp.signal.signal_id}`.toLowerCase().slice(0, 60);

  if (hyp.signal.surface === 'open') {
    return {
      branch: branchBase,
      files: [
        {
          path: 'lib/aeo/open-buyer-diligence.ts',
          note: 'Buyer-noun / diligence copy within OpenBuyerDiligence SSOT',
        },
        {
          path: 'app/open/architecture/page.tsx',
          note: 'Architecture surface H2 / SSR table wiring (allowlisted)',
        },
      ],
      claimText: hyp.hypothesis,
    };
  }

  if (hyp.signal.target_path.startsWith('/import')) {
    return {
      branch: branchBase,
      files: [
        {
          path: 'app/import/page.tsx',
          note: 'Import wedge CTA / broker fact microcopy',
        },
      ],
      claimText: hyp.hypothesis,
    };
  }

  return {
    branch: branchBase,
    files: [
      {
        path: 'app/compare/page.tsx',
        note: 'CompareShell table / CTA microcopy',
      },
    ],
    claimText: hyp.hypothesis,
  };
}

/**
 * Dry-run / gated patch: validate scope only.
 * Live Git writes deferred until AGENTIC_OPS_GROWTH_WRITE=1 and token present.
 */
export async function applyGrowthPatch(opts: {
  state: GrowthExperimentState;
  hyp: Hyp;
  dryRun?: boolean;
}): Promise<{
  ok: boolean;
  detail: string;
  branch: string;
  files: string[];
  patch_commit_sha: string | null;
  preview_url: string | null;
  rollback_sha: string | null;
}> {
  const plan = planPatchFiles(opts.hyp);
  const files = plan.files.map((f) => f.path);
  const scope = assertGrowthDiffScope(files);
  if (!scope.ok) {
    return {
      ok: false,
      detail: `denylist:${scope.violations.join(',')}`,
      branch: plan.branch,
      files,
      patch_commit_sha: null,
      preview_url: null,
      rollback_sha: null,
    };
  }

  if (opts.dryRun || process.env.AGENTIC_OPS_GROWTH_WRITE !== '1') {
    const fakeSha = `dry${Buffer.from(opts.state.experiment_id)
      .toString('hex')
      .slice(0, 36)}`.slice(0, 40);
    return {
      ok: true,
      detail: 'patch_planned_dry_run',
      branch: plan.branch,
      files,
      patch_commit_sha: fakeSha,
      preview_url: `https://growth-dry-run.vercel.app${opts.hyp.signal.target_path}`,
      rollback_sha: 'main',
    };
  }

  const cfg = getGithubRepoConfig();
  if (!cfg) {
    return {
      ok: false,
      detail: 'github_token_missing',
      branch: plan.branch,
      files,
      patch_commit_sha: null,
      preview_url: null,
      rollback_sha: null,
    };
  }

  // Live write path reserved: create branch + commit require Platform unlock.
  // v1 EXECUTE ships dry-run-safe planning; set AGENTIC_OPS_GROWTH_WRITE=1 in a follow-on.
  return {
    ok: false,
    detail: 'growth_write_not_enabled',
    branch: plan.branch,
    files,
    patch_commit_sha: null,
    preview_url: null,
    rollback_sha: null,
  };
}
