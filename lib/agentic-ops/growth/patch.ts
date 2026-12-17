/**
 * Bounded growth/* patch loop — allowlisted files only, max 2 attempts.
 * Live writes when AGENTIC_OPS_GROWTH_WRITE=1 (real branch + commit + draft PR).
 */
import {
  getGithubRepoConfig,
  readRepoFileAtRef,
  writeFilesOnBranch,
} from '../github-api';
import { assertGrowthDiffScope } from './scope';
import type { GrowthExperimentState, GrowthParameterClass } from './types';
import type { GrowthHypothesis as Hyp } from './analyst';

export type PatchPlan = {
  branch: string;
  files: Array<{ path: string; note: string }>;
  claimText: string;
};

export function planPatchFiles(hyp: Hyp): PatchPlan {
  const id = hyp.signal.target_path.replace(/\W+/g, '-').replace(/^-|-$/g, '');
  const branchBase = `growth/gro-${id}-${hyp.signal.signal_id}-${Date.now().toString(36)}`
    .toLowerCase()
    .slice(0, 60);

  if (hyp.signal.surface === 'open') {
    return {
      branch: branchBase,
      files: [
        {
          path: 'lib/aeo/open-buyer-diligence.ts',
          note: 'Buyer-noun / diligence copy within OpenBuyerDiligence SSOT',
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

/** Bounded string mutations — never rewrite whole modules. */
export function mutateAllowlistedFile(opts: {
  path: string;
  content: string;
  parameterClass: GrowthParameterClass;
  experimentId: string;
}): { content: string; changed: boolean } {
  const marker = `/* growth-harness:${opts.experimentId} */`;
  if (opts.content.includes(marker)) {
    return { content: opts.content, changed: false };
  }

  let next = opts.content;
  let changed = false;

  if (opts.path === 'lib/aeo/open-buyer-diligence.ts') {
    if (
      opts.parameterClass === 'buyer_noun_h2' ||
      opts.parameterClass === 'ssr_comparison_table_and_cta_copy'
    ) {
      const heading =
        opts.parameterClass === 'buyer_noun_h2'
          ? "heading: 'CISO / CTO diligence: where client portfolio data sits before the model answers'"
          : "heading: 'Private AI for client portfolio data: ZDR vs single-tenant VPC vs edge context compilation'";
      if (/heading:\s*'[^']*'/.test(next)) {
        next = next.replace(/heading:\s*'[^']*'/, heading);
        changed = true;
      }
      const introRe = /intro:\s*'[^']*'/;
      if (introRe.test(next) && opts.parameterClass === 'buyer_noun_h2') {
        next = next.replace(
          introRe,
          "intro: 'Risk committees ask where raw client ledgers sit while the model answers — and who could be compelled, breached, or subpoenaed for them. CISO and CTO diligence starts there.'"
        );
        changed = true;
      }
    }
  }

  if (opts.path === 'app/import/page.tsx' || opts.path === 'app/compare/page.tsx') {
    // Inject a single-line harness marker comment near the top export without touching logic.
    if (!next.includes(marker)) {
      next = `${marker}\n${next}`;
      changed = true;
    }
  }

  if (changed && !next.includes(marker)) {
    next = `${marker}\n${next}`;
  }

  return { content: next, changed };
}

/**
 * Dry-run validates scope only. Live Git writes when AGENTIC_OPS_GROWTH_WRITE=1.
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

  const mutated: Array<{ path: string; content: string }> = [];
  for (const path of files) {
    const current = await readRepoFileAtRef(path, 'main');
    if (!current) {
      return {
        ok: false,
        detail: `file_missing:${path}`,
        branch: plan.branch,
        files,
        patch_commit_sha: null,
        preview_url: null,
        rollback_sha: null,
      };
    }
    const next = mutateAllowlistedFile({
      path,
      content: current.content,
      parameterClass: opts.hyp.parameter_class,
      experimentId: opts.state.experiment_id,
    });
    if (!next.changed) {
      return {
        ok: false,
        detail: `no_mutation:${path}`,
        branch: plan.branch,
        files,
        patch_commit_sha: null,
        preview_url: null,
        rollback_sha: null,
      };
    }
    mutated.push({ path, content: next.content });
  }

  const written = await writeFilesOnBranch({
    branch: plan.branch,
    message: `growth(${opts.hyp.parameter_class}): ${opts.state.experiment_id}`,
    files: mutated,
    resetToMain: true,
  });

  if (!written.ok || !written.sha) {
    return {
      ok: false,
      detail: written.detail,
      branch: plan.branch,
      files,
      patch_commit_sha: null,
      preview_url: null,
      rollback_sha: null,
    };
  }

  return {
    ok: true,
    detail: 'growth_branch_committed',
    branch: plan.branch,
    files,
    patch_commit_sha: written.sha,
    preview_url: written.prUrl || `https://github.com/${cfg.owner}/${cfg.repo}/tree/${plan.branch}`,
    rollback_sha: 'main',
  };
}
