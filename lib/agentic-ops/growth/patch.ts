/**
 * Bounded growth/* patch loop. Every file and field comes from the
 * hypothesis contract. Live writes require AGENTIC_OPS_GROWTH_WRITE=1.
 */
import {
  compareGrowthCommits,
  getBranchHeadSha,
  getGithubRepoConfig,
  readRepoFileAtRef,
  writeFilesOnBranch,
} from '../github-api';
import {
  getGrowthContract,
  mutateContractFile,
  prepareGrowthPatch,
  verifyGrowthAlignment,
  verifyGrowthFiles,
} from './contract';
import { assertGrowthDiffScope } from './scope';
import type { GrowthChange, GrowthExperimentState, GrowthParameterClass } from './types';
import type { GrowthHypothesis as Hyp } from './analyst';

export type PatchPlan = {
  branch: string;
  files: Array<{ path: string; note: string }>;
  claimText: string;
};

export function planPatchFiles(hyp: Hyp): PatchPlan {
  const id = hyp.signal.target_path.replace(/\W+/g, '-').replace(/^-|-$/g, '') || 'home';
  const branch = `growth/gro-${hyp.signal.surface}-${id}-${hyp.signal.signal_id}-${Date.now().toString(36)}`
    .toLowerCase()
    .slice(0, 80);
  const contract = getGrowthContract(
    hyp.signal.surface,
    hyp.signal.target_path,
    hyp.parameter_class,
  );
  return {
    branch,
    files: (contract?.files || []).map((path) => ({
      path,
      note: contract!.fields
        .filter((f) => f.file === path)
        .map((f) => f.label)
        .join(', '),
    })),
    claimText: hyp.hypothesis,
  };
}

export function mutateAllowlistedFile(opts: {
  path: string;
  content: string;
  parameterClass: GrowthParameterClass;
  experimentId: string;
}): { content: string; changed: boolean } {
  return mutateContractFile(opts);
}

export function previewSmokePath(targetPath: string, surface: 'open' | 'pocket'): string {
  if (surface === 'open') {
    if (targetPath.startsWith('/open')) return targetPath;
    return `/open${targetPath === '/' ? '' : targetPath}`;
  }
  return targetPath;
}

export async function readGrowthFiles(
  files: string[],
  ref: string,
): Promise<Record<string, string>> {
  const entries = await Promise.all(
    files.map(async (path) => {
      const file = await readRepoFileAtRef(path, ref);
      if (!file) throw new Error(`file_missing:${path}@${ref.slice(0, 12)}`);
      return [path, file.content] as const;
    }),
  );
  return Object.fromEntries(entries);
}

export interface GrowthPatchResult {
  ok: boolean;
  detail: string;
  branch: string;
  files: string[];
  patch_commit_sha: string | null;
  preview_url: string | null;
  rollback_sha: string | null;
  pr_url?: string | null;
  changes?: GrowthChange[];
  mutated?: Array<{ path: string; content: string }>;
}

/** Generate the same exact patch for live runs and dry runs. */
export async function applyGrowthPatch(opts: {
  state: GrowthExperimentState;
  hyp: Hyp;
  dryRun?: boolean;
  baseSha?: string;
}): Promise<GrowthPatchResult> {
  const plan = planPatchFiles(opts.hyp);
  const files = plan.files.map((f) => f.path);
  const fail = (detail: string, rollback: string | null = null): GrowthPatchResult => ({
    ok: false,
    detail,
    branch: plan.branch,
    files,
    patch_commit_sha: null,
    preview_url: null,
    rollback_sha: rollback,
  });

  const contract = getGrowthContract(
    opts.state.surface,
    opts.state.target_path,
    opts.state.parameter_class,
  );
  if (!contract) return fail('no_contract_for_hypothesis');
  if (
    opts.hyp.signal.surface !== opts.state.surface ||
    opts.hyp.signal.target_path !== opts.state.target_path ||
    opts.hyp.parameter_class !== opts.state.parameter_class ||
    opts.hyp.hypothesis !== opts.state.hypothesis
  ) {
    return fail('patch_hypothesis_mismatch');
  }

  const scope = assertGrowthDiffScope(files);
  if (!scope.ok || !files.length) {
    return fail(`denylist:${scope.violations.join(',') || 'no_files'}`);
  }

  if (!opts.dryRun && process.env.AGENTIC_OPS_GROWTH_WRITE !== '1') {
    return fail('growth_write_disabled');
  }

  const cfg = getGithubRepoConfig();
  if (!cfg) return fail('github_token_missing');

  const baseSha = opts.baseSha || (await getBranchHeadSha('main'));
  if (!baseSha) return fail('main_sha_missing');

  const base = await readGrowthFiles(files, baseSha);
  const prepared = prepareGrowthPatch({
    contract,
    base,
    experimentId: opts.state.experiment_id,
  });
  if (!prepared.ok) return fail(prepared.detail, baseSha);

  const candidate = { ...opts.state, changes: prepared.changes };
  const aligned = verifyGrowthFiles(
    candidate,
    base,
    Object.fromEntries(prepared.files.map((f) => [f.path, f.content])),
  );
  if (!aligned.ok) return fail(aligned.detail, baseSha);

  if (opts.dryRun) {
    const fakeSha = `dry${Buffer.from(opts.state.experiment_id).toString('hex').slice(0, 36)}`.slice(0, 40);
    return {
      ok: true,
      detail: 'patch_prepared_dry_run',
      branch: plan.branch,
      files,
      patch_commit_sha: fakeSha,
      preview_url: null,
      rollback_sha: baseSha,
      changes: prepared.changes,
      mutated: prepared.files,
    };
  }

  const written = await writeFilesOnBranch({
    branch: plan.branch,
    message: `growth(${opts.hyp.parameter_class}): ${opts.state.experiment_id}`,
    files: prepared.files,
    resetToMain: true,
    expectedBaseSha: baseSha,
  });

  if (!written.ok || !written.sha) {
    return fail(written.detail || 'growth_branch_write_failed', baseSha);
  }

  return {
    ok: true,
    detail: written.prUrl ? 'growth_branch_committed' : 'growth_branch_committed_without_pr',
    branch: plan.branch,
    files,
    patch_commit_sha: written.sha,
    preview_url: null,
    rollback_sha: baseSha,
    pr_url: written.prUrl || null,
    changes: prepared.changes,
    mutated: prepared.files,
  };
}

/** Re-read the committed patch and verify it against the approved contract. */
export async function verifyCommittedGrowthPatch(
  state: GrowthExperimentState,
  opts?: { requireCurrentMain?: boolean },
): Promise<{ ok: boolean; detail: string }> {
  const aligned = verifyGrowthAlignment(state);
  if (!aligned.ok) return aligned;
  if (!state.branch || !state.patch_commit_sha || !state.rollback_sha) {
    return { ok: false, detail: 'missing_branch_patch_or_base' };
  }
  if (!/^[a-f0-9]{40}$/i.test(state.rollback_sha) || !/^[a-f0-9]{40}$/i.test(state.patch_commit_sha)) {
    return { ok: false, detail: 'invalid_commit_sha' };
  }

  const head = await getBranchHeadSha(state.branch);
  if (!head) return { ok: false, detail: 'branch_head_missing' };
  if (head !== state.patch_commit_sha) {
    return { ok: false, detail: `toctou_sha_mismatch:${head.slice(0, 10)}` };
  }

  const contract = getGrowthContract(state.surface, state.target_path, state.parameter_class)!;
  const diff = await compareGrowthCommits(state.rollback_sha, state.patch_commit_sha);
  const expected = [...contract.files].sort();
  const actual = [...diff.files].sort();
  if (actual.join('|') !== expected.join('|')) {
    return { ok: false, detail: `committed_files_mismatch:${actual.join(',')}` };
  }

  const [base, patched] = await Promise.all([
    readGrowthFiles(contract.files, state.rollback_sha),
    readGrowthFiles(contract.files, state.patch_commit_sha),
  ]);
  const verified = verifyGrowthFiles(state, base, patched);
  if (!verified.ok) return verified;

  if (opts?.requireCurrentMain) {
    const main = await getBranchHeadSha('main');
    if (!main) return { ok: false, detail: 'main_sha_missing' };
    if (main !== state.rollback_sha) {
      const current = await readGrowthFiles(contract.files, main);
      for (const file of contract.files) {
        if (current[file] !== base[file]) {
          return { ok: false, detail: `main_file_changed_since_patch:${file}` };
        }
      }
    }
  }
  return { ok: true, detail: 'committed_patch_verified' };
}
