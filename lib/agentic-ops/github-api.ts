import { execFile } from 'child_process';
import { mkdirSync } from 'fs';
import { mkdtemp, readFile, rm, writeFile } from 'fs/promises';
import { tmpdir } from 'os';
import { join } from 'path';
import { promisify } from 'util';
import type { SecurityRemediationState, SecuritySeverity } from './types';
import { appendTrace } from './state-ledger';
import {
  isServerlessNpmStallError,
  pinSatisfiesFirstPatched,
  selectTargetPatchedVersion,
  shouldShortCircuitAlreadyAhead,
} from './eval-integrity';
import { mapGitHubSecuritySeverity } from './github-webhook';

const execFileAsync = promisify(execFile);

function githubConfig(): { token: string; owner: string; repo: string } | null {
  const token = process.env.AGENTIC_OPS_GITHUB_TOKEN?.trim() || process.env.GITHUB_TOKEN?.trim();
  const owner = process.env.AGENTIC_OPS_GITHUB_OWNER?.trim() || 'PocketPortfolio';
  const repo =
    process.env.AGENTIC_OPS_GITHUB_REPO?.trim() || 'Financialprofilenetwork';
  if (!token) return null;
  return { token, owner, repo };
}

async function gh(
  path: string,
  init?: RequestInit & { token: string }
): Promise<Response> {
  return fetch(`https://api.github.com${path}`, {
    ...init,
    headers: {
      accept: 'application/vnd.github+json',
      authorization: `Bearer ${init?.token}`,
      'x-github-api-version': '2022-11-28',
      'content-type': 'application/json',
      ...(init?.headers || {}),
    },
  });
}

function mapApiSeverity(raw: unknown): Exclude<SecuritySeverity, 'unknown'> | null {
  const mapped = mapGitHubSecuritySeverity(raw);
  return mapped === 'unknown' ? null : mapped;
}

async function getMainSha(
  cfg: { token: string; owner: string; repo: string }
): Promise<{ ok: true; sha: string } | { ok: false; detail: string }> {
  const refRes = await gh(`/repos/${cfg.owner}/${cfg.repo}/git/ref/heads/main`, {
    token: cfg.token,
  });
  if (!refRes.ok) return { ok: false, detail: `main_ref_${refRes.status}` };
  const refJson = (await refRes.json()) as { object?: { sha?: string } };
  const sha = refJson.object?.sha;
  if (!sha) return { ok: false, detail: 'no_main_sha' };
  return { ok: true, sha };
}

async function ensureBranchFromMain(
  cfg: { token: string; owner: string; repo: string },
  branch: string,
  opts?: { resetToMain?: boolean }
): Promise<{ ok: boolean; baseSha?: string; detail: string }> {
  const main = await getMainSha(cfg);
  if (!main.ok) return main;
  const sha = main.sha;

  const create = await gh(`/repos/${cfg.owner}/${cfg.repo}/git/refs`, {
    token: cfg.token,
    method: 'POST',
    body: JSON.stringify({
      ref: `refs/heads/${branch}`,
      sha,
    }),
  });

  // 422 = already exists — fine
  if (!create.ok && create.status !== 422) {
    return { ok: false, detail: `create_branch_${create.status}` };
  }

  if (opts?.resetToMain || create.status === 422) {
    if (opts?.resetToMain) {
      const reset = await gh(`/repos/${cfg.owner}/${cfg.repo}/git/refs/heads/${branch}`, {
        token: cfg.token,
        method: 'PATCH',
        body: JSON.stringify({ sha, force: true }),
      });
      if (!reset.ok) return { ok: false, detail: `reset_branch_${reset.status}` };
      return { ok: true, baseSha: sha, detail: 'branch_reset_to_main' };
    }
  }

  const head = await getBranchHeadSha(branch);
  return { ok: true, baseSha: head || sha, detail: 'branch_ready' };
}

function patchedFromAlert(alert: Record<string, unknown>): string | null {
  const vuln = (alert.security_vulnerability ?? {}) as Record<string, unknown>;
  const first = (vuln.first_patched_version ?? {}) as Record<string, unknown>;
  if (first.identifier) return String(first.identifier);
  const adv = (alert.security_advisory ?? {}) as Record<string, unknown>;
  const vulns = (adv.vulnerabilities ?? []) as Array<Record<string, unknown>>;
  for (const v of vulns) {
    const fp = (v.first_patched_version ?? {}) as Record<string, unknown>;
    if (fp.identifier) return String(fp.identifier);
  }
  return null;
}

function mapDependabotPatchAlerts(data: Array<Record<string, unknown>>) {
  return data.map((alert) => {
    const adv = (alert.security_advisory ?? {}) as Record<string, unknown>;
    const dep = (alert.dependency ?? {}) as Record<string, unknown>;
    const pkg = (dep.package ?? {}) as Record<string, unknown>;
    return {
      ghsa_id: String(adv.ghsa_id ?? ''),
      package_name: pkg.name ? String(pkg.name) : undefined,
      first_patched_version: patchedFromAlert(alert),
    };
  });
}

/** Dependabot alerts reject `page=`; follow GitHub cursor (`after`) from Link. */
function nextDependabotAfterCursor(linkHeader: string | null): string | null {
  if (!linkHeader) return null;
  const next = linkHeader.split(',').find((part) => part.includes('rel="next"'));
  if (!next) return null;
  const match = next.match(/[?&]after=([^&>]+)/);
  return match ? decodeURIComponent(match[1]) : null;
}

async function fetchDependabotAlertsByState(
  cfg: { token: string; owner: string; repo: string },
  state: 'open' | 'fixed' | 'dismissed' | 'auto_dismissed'
): Promise<Array<Record<string, unknown>>> {
  const out: Array<Record<string, unknown>> = [];
  let after: string | null = null;
  // Dependabot boards can exceed one page once low alerts are in harness scope.
  for (let i = 0; i < 10; i++) {
    const cursor = after ? `&after=${encodeURIComponent(after)}` : '';
    const res = await gh(
      `/repos/${cfg.owner}/${cfg.repo}/dependabot/alerts?state=${state}&per_page=100${cursor}`,
      { token: cfg.token }
    );
    if (!res.ok) return out;
    const data = (await res.json()) as Array<Record<string, unknown>>;
    if (!Array.isArray(data) || data.length === 0) break;
    out.push(...data);
    after = nextDependabotAfterCursor(res.headers.get('link'));
    if (!after) break;
  }
  return out;
}

async function patchedVersionFromAdvisory(
  cfg: { token: string; owner: string; repo: string },
  incidentId: string,
  packageName?: string
): Promise<string | null> {
  if (!incidentId.startsWith('GHSA-')) return null;
  const res = await gh(`/advisories/${incidentId}`, { token: cfg.token });
  if (!res.ok) return null;
  const adv = (await res.json()) as {
    vulnerabilities?: Array<{
      package?: { name?: string };
      first_patched_version?: string | null;
    }>;
  };
  const vulns = adv.vulnerabilities || [];
  const match = packageName
    ? vulns.find((v) => v.package?.name === packageName)
    : vulns[0];
  return match?.first_patched_version ? String(match.first_patched_version) : null;
}

async function resolveFirstPatchedVersion(
  cfg: { token: string; owner: string; repo: string },
  incidentId: string,
  packageName?: string
): Promise<string | null> {
  const states: Array<'open' | 'fixed' | 'dismissed' | 'auto_dismissed'> = [
    'open',
    'auto_dismissed',
    'dismissed',
    'fixed',
  ];
  const alerts = [];
  for (const state of states) {
    const data = await fetchDependabotAlertsByState(cfg, state);
    alerts.push(...mapDependabotPatchAlerts(data));
  }

  // Package-wide MAX patched version — never weaker GHSA short-circuit.
  const fromAlerts = selectTargetPatchedVersion(alerts, incidentId, packageName);
  if (fromAlerts) return fromAlerts;

  // Auto-dismissed / closed alerts used to strand ENG_PATCH with no_first_patched_version.
  return patchedVersionFromAdvisory(cfg, incidentId, packageName);
}

/** Force npm cache/home into the work dir — Vercel sandbox has no writable $HOME. */
function npmSandboxEnv(workDir: string): NodeJS.ProcessEnv {
  const home = join(workDir, '.home');
  const cache = join(workDir, '.npm-cache');
  mkdirSync(home, { recursive: true });
  mkdirSync(cache, { recursive: true });
  return {
    ...process.env,
    HOME: home,
    USERPROFILE: home,
    npm_config_cache: cache,
    npm_config_userconfig: join(workDir, '.npmrc'),
    npm_config_ignore_scripts: 'true',
    npm_config_update_notifier: 'false',
    CI: '1',
  };
}

export { isServerlessNpmStallError };

async function fetchFileContent(
  cfg: { token: string; owner: string; repo: string },
  path: string,
  ref: string
): Promise<{ content: string; sha: string } | null> {
  const res = await gh(
    `/repos/${cfg.owner}/${cfg.repo}/contents/${path.split('/').map(encodeURIComponent).join('/')}?ref=${encodeURIComponent(ref)}`,
    { token: cfg.token }
  );
  if (!res.ok) return null;
  const json = (await res.json()) as { content?: string; encoding?: string; sha?: string };
  if (!json.content || !json.sha) return null;
  const content =
    json.encoding === 'base64'
      ? Buffer.from(json.content.replace(/\n/g, ''), 'base64').toString('utf8')
      : json.content;
  return { content, sha: json.sha };
}

type PkgJson = {
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
  overrides?: Record<string, unknown>;
};

function bumpManifest(
  pkgJson: PkgJson,
  packageName: string,
  version: string
): { changed: boolean; next: PkgJson } {
  const next: PkgJson = {
    ...pkgJson,
    dependencies: { ...(pkgJson.dependencies || {}) },
    devDependencies: { ...(pkgJson.devDependencies || {}) },
    overrides: { ...(pkgJson.overrides || {}) },
  };
  let changed = false;

  if (next.dependencies?.[packageName] && next.dependencies[packageName] !== version) {
    next.dependencies[packageName] = version;
    changed = true;
  }
  if (next.devDependencies?.[packageName] && next.devDependencies[packageName] !== version) {
    next.devDependencies[packageName] = version;
    changed = true;
  }

  // Transitive: pin via overrides (allowlisted path)
  const prevOverride = next.overrides?.[packageName];
  if (prevOverride !== version) {
    next.overrides = { ...next.overrides, [packageName]: version };
    changed = true;
  }

  return { changed, next };
}

async function commitFilesToBranch(opts: {
  cfg: { token: string; owner: string; repo: string };
  branch: string;
  message: string;
  files: Array<{ path: string; content: string }>;
}): Promise<{ ok: boolean; sha?: string; detail: string }> {
  const { cfg, branch, message, files } = opts;
  const headSha = await getBranchHeadSha(branch);
  if (!headSha) return { ok: false, detail: 'missing_branch_head' };

  const commitRes = await gh(`/repos/${cfg.owner}/${cfg.repo}/git/commits/${headSha}`, {
    token: cfg.token,
  });
  if (!commitRes.ok) return { ok: false, detail: `commit_get_${commitRes.status}` };
  const commitJson = (await commitRes.json()) as { tree?: { sha?: string } };
  const baseTree = commitJson.tree?.sha;
  if (!baseTree) return { ok: false, detail: 'no_base_tree' };

  const treeItems: Array<{ path: string; mode: string; type: string; sha: string }> = [];
  for (const file of files) {
    const blobRes = await gh(`/repos/${cfg.owner}/${cfg.repo}/git/blobs`, {
      token: cfg.token,
      method: 'POST',
      body: JSON.stringify({ content: file.content, encoding: 'utf-8' }),
    });
    if (!blobRes.ok) return { ok: false, detail: `blob_${file.path}_${blobRes.status}` };
    const blob = (await blobRes.json()) as { sha?: string };
    if (!blob.sha) return { ok: false, detail: `blob_sha_${file.path}` };
    treeItems.push({ path: file.path, mode: '100644', type: 'blob', sha: blob.sha });
  }

  const treeRes = await gh(`/repos/${cfg.owner}/${cfg.repo}/git/trees`, {
    token: cfg.token,
    method: 'POST',
    body: JSON.stringify({ base_tree: baseTree, tree: treeItems }),
  });
  if (!treeRes.ok) return { ok: false, detail: `tree_${treeRes.status}` };
  const treeJson = (await treeRes.json()) as { sha?: string };
  if (!treeJson.sha) return { ok: false, detail: 'no_tree_sha' };

  const newCommitRes = await gh(`/repos/${cfg.owner}/${cfg.repo}/git/commits`, {
    token: cfg.token,
    method: 'POST',
    body: JSON.stringify({
      message,
      tree: treeJson.sha,
      parents: [headSha],
    }),
  });
  if (!newCommitRes.ok) return { ok: false, detail: `commit_create_${newCommitRes.status}` };
  const newCommit = (await newCommitRes.json()) as { sha?: string };
  if (!newCommit.sha) return { ok: false, detail: 'no_commit_sha' };

  const refUpdate = await gh(`/repos/${cfg.owner}/${cfg.repo}/git/refs/heads/${branch}`, {
    token: cfg.token,
    method: 'PATCH',
    body: JSON.stringify({ sha: newCommit.sha, force: false }),
  });
  if (!refUpdate.ok) return { ok: false, detail: `ref_update_${refUpdate.status}` };

  return { ok: true, sha: newCommit.sha, detail: 'committed' };
}

async function commitDependencyBump(opts: {
  cfg: { token: string; owner: string; repo: string };
  state: SecurityRemediationState;
  packageName: string;
  targetVersion: string;
  head: string;
}): Promise<{ ok: boolean; detail: string; commitSha?: string }> {
  const { cfg, state, packageName, targetVersion, head } = opts;
  if (!state.patch_branch) return { ok: false, detail: 'missing_branch' };

  const pkgFile = await fetchFileContent(cfg, 'package.json', head);
  const lockFile = await fetchFileContent(cfg, 'package-lock.json', head);
  if (!pkgFile || !lockFile) {
    return { ok: false, detail: 'missing_manifest_or_lock' };
  }

  let pkgJson: PkgJson;
  try {
    pkgJson = JSON.parse(pkgFile.content) as PkgJson;
  } catch {
    return { ok: false, detail: 'package_json_parse_error' };
  }

  const bumped = bumpManifest(pkgJson, packageName, targetVersion);
  if (!bumped.changed) {
    // Already pinned on this tip — treat as success if override/dep matches
    const current =
      bumped.next.dependencies?.[packageName] ||
      bumped.next.devDependencies?.[packageName] ||
      bumped.next.overrides?.[packageName];
    if (current === targetVersion || current === `>=${targetVersion}`) {
      return { ok: true, detail: 'already_pinned', commitSha: head };
    }
    return { ok: false, detail: 'manifest_unchanged' };
  }

  const work = await mkdtemp(join(tmpdir(), 'agentic-ops-patch-'));
  try {
    await writeFile(join(work, 'package.json'), `${JSON.stringify(bumped.next, null, 2)}\n`, 'utf8');
    await writeFile(join(work, 'package-lock.json'), lockFile.content, 'utf8');
    // npm needs a minimal workspace root; ignore scripts for safety on serverless.
    // Windows: execFile(npm.cmd) → EINVAL unless shell:true.
    await execFileAsync(
      process.platform === 'win32' ? 'npm.cmd' : 'npm',
      ['install', '--package-lock-only', '--ignore-scripts', '--no-audit', '--no-fund'],
      {
        cwd: work,
        timeout: 90_000,
        maxBuffer: 8 * 1024 * 1024,
        shell: process.platform === 'win32',
        env: npmSandboxEnv(work),
      }
    );

    const nextPkg = await readFile(join(work, 'package.json'), 'utf8');
    const nextLock = await readFile(join(work, 'package-lock.json'), 'utf8');

    if (nextPkg === pkgFile.content && nextLock === lockFile.content) {
      return { ok: false, detail: 'npm_produced_no_diff' };
    }

    const committed = await commitFilesToBranch({
      cfg,
      branch: state.patch_branch,
      message: `sec(${packageName}): bump to ${targetVersion} for ${state.incident_id}`,
      files: [
        { path: 'package.json', content: nextPkg },
        { path: 'package-lock.json', content: nextLock },
      ],
    });

    if (!committed.ok) return { ok: false, detail: committed.detail };
    return { ok: true, detail: 'committed', commitSha: committed.sha };
  } finally {
    await rm(work, { recursive: true, force: true }).catch(() => undefined);
  }
}

/**
 * Ensure sec/<id> exists and commit a minimal dependency bump (manifest + lockfile).
 * Empty branches never trigger Vercel previews — this closes that gap.
 */
export async function maybeOpenSecurityBranch(
  state: SecurityRemediationState
): Promise<{ ok: boolean; detail: string; commitSha?: string }> {
  const cfg = githubConfig();
  if (!cfg || !state.patch_branch) {
    await appendTrace(state.trace_id, {
      event: 'eng_patch_skipped',
      reason: 'missing_github_token_or_branch',
    });
    return { ok: false, detail: 'missing_token_or_branch' };
  }

  try {
    const packageName = state.package?.trim();
    if (!packageName) {
      await appendTrace(state.trace_id, {
        event: 'eng_patch_skipped',
        reason: 'missing_package',
      });
      return { ok: false, detail: 'missing_package' };
    }

    const targetVersion = await resolveFirstPatchedVersion(cfg, state.incident_id, packageName);
    if (!targetVersion) {
      await appendTrace(state.trace_id, {
        event: 'eng_patch_failed',
        detail: 'no_first_patched_version',
      });
      return { ok: false, detail: 'no_first_patched_version' };
    }

    // Diverged/behind main → reset + replay (lockfile conflicts otherwise on Approve)
    let resetToMain = false;
    const compare = await gh(
      `/repos/${cfg.owner}/${cfg.repo}/compare/main...${state.patch_branch}`,
      { token: cfg.token }
    );
    if (compare.ok) {
      const cmp = (await compare.json()) as {
        ahead_by?: number;
        behind_by?: number;
        status?: string;
      };
      if ((cmp.behind_by ?? 0) > 0 || cmp.status === 'diverged') {
        resetToMain = true;
      } else if ((cmp.ahead_by ?? 0) > 0 && (cmp.behind_by ?? 0) === 0) {
        const sha = await getBranchHeadSha(state.patch_branch);
        // Only short-circuit when tip already meets package-wide MAX target.
        // (dompurify 3.4.18 ahead blocked upgrade to 3.5.0 → HITL never for high GHSA)
        const tipPkg = sha ? await fetchFileContent(cfg, 'package.json', sha) : null;
        let tipPin: string | null = null;
        if (tipPkg) {
          try {
            const parsed = JSON.parse(tipPkg.content) as PkgJson;
            const raw =
              parsed.overrides?.[packageName] ||
              parsed.dependencies?.[packageName] ||
              parsed.devDependencies?.[packageName];
            tipPin = typeof raw === 'string' ? raw.replace(/^[=^~>=<\s]+/, '').trim() : null;
          } catch {
            tipPin = null;
          }
        }
        if (shouldShortCircuitAlreadyAhead(tipPin, targetVersion)) {
          await appendTrace(state.trace_id, {
            event: 'eng_patch_already_ahead',
            ahead_by: cmp.ahead_by,
            sha,
            pin: tipPin,
            target: targetVersion,
          });
          return { ok: true, detail: 'already_ahead', commitSha: sha ?? undefined };
        }
        await appendTrace(state.trace_id, {
          event: 'eng_patch_ahead_but_under_pinned',
          ahead_by: cmp.ahead_by,
          sha,
          pin: tipPin,
          target: targetVersion,
        });
        // Fall through — commitDependencyBump will raise pin to MAX.
      }
    }

    const ensured = await ensureBranchFromMain(cfg, state.patch_branch, { resetToMain });
    if (!ensured.ok) {
      await appendTrace(state.trace_id, { event: 'eng_patch_failed', detail: ensured.detail });
      return { ok: false, detail: ensured.detail };
    }

    await appendTrace(state.trace_id, {
      event: 'eng_patch_branch_ready',
      branch: state.patch_branch,
      base_sha: ensured.baseSha,
      reset_to_main: resetToMain,
    });

    const head = ensured.baseSha || (await getBranchHeadSha(state.patch_branch));
    if (!head) return { ok: false, detail: 'no_head' };

    const committed = await commitDependencyBump({
      cfg,
      state,
      packageName,
      targetVersion,
      head,
    });

    if (!committed.ok) {
      await appendTrace(state.trace_id, {
        event: 'eng_patch_failed',
        detail: committed.detail,
      });
      return committed;
    }

    await appendTrace(state.trace_id, {
      event: 'eng_patch_committed',
      branch: state.patch_branch,
      sha: committed.commitSha,
      package: packageName,
      version: targetVersion,
    });
    return committed;
  } catch (e) {
    const detail = e instanceof Error ? e.message : 'exception';
    await appendTrace(state.trace_id, { event: 'eng_patch_failed', detail });
    return { ok: false, detail };
  }
}

/**
 * Force-replay the single-package bump onto current main (merge-conflict recovery).
 */
export async function replaySecurityPatchOntoMain(
  state: SecurityRemediationState
): Promise<{ ok: boolean; detail: string; commitSha?: string }> {
  const cfg = githubConfig();
  if (!cfg || !state.patch_branch) {
    return { ok: false, detail: 'missing_token_or_branch' };
  }
  const packageName = state.package?.trim();
  if (!packageName) return { ok: false, detail: 'missing_package' };

  const targetVersion =
    (await resolveFirstPatchedVersion(cfg, state.incident_id, packageName)) ||
    // Fall back: read override from existing branch tip if alert already closed
    null;
  if (!targetVersion) return { ok: false, detail: 'no_first_patched_version' };

  const ensured = await ensureBranchFromMain(cfg, state.patch_branch, { resetToMain: true });
  if (!ensured.ok || !ensured.baseSha) {
    await appendTrace(state.trace_id, {
      event: 'eng_patch_replay_failed',
      detail: ensured.detail,
    });
    return { ok: false, detail: ensured.detail };
  }

  const committed = await commitDependencyBump({
    cfg,
    state,
    packageName,
    targetVersion,
    head: ensured.baseSha,
  });

  await appendTrace(state.trace_id, {
    event: committed.ok ? 'eng_patch_replayed_onto_main' : 'eng_patch_replay_failed',
    detail: committed.detail,
    sha: committed.commitSha,
    package: packageName,
    version: targetVersion,
  });
  return committed;
}

/**
 * After HITL Approve merges to main: close open Dependabot alerts for the package
 * when main's pin meets first_patched_version.
 *
 * GitHub will not let us PATCH state=fixed (read-only / auto). When the pin is
 * verified on main but the board is still open (graph lag / overrides), dismiss
 * with an audit comment so CEO does not see a false open vulnerability.
 */
export async function reconcileDependabotAlertsAfterPromote(opts: {
  packageName?: string | null;
  incidentId: string;
  mergeSha?: string;
}): Promise<{
  ok: boolean;
  closed: number[];
  left_open: Array<{ number: number; detail: string }>;
  installed_pin: string | null;
}> {
  const cfg = githubConfig();
  if (!cfg) {
    return { ok: false, closed: [], left_open: [{ number: 0, detail: 'missing_github_config' }], installed_pin: null };
  }

  const pkgFile = await fetchFileContent(cfg, 'package.json', 'main');
  if (!pkgFile) {
    return { ok: false, closed: [], left_open: [{ number: 0, detail: 'main_package_json_missing' }], installed_pin: null };
  }

  let pkgJson: PkgJson;
  try {
    pkgJson = JSON.parse(pkgFile.content) as PkgJson;
  } catch {
    return { ok: false, closed: [], left_open: [{ number: 0, detail: 'package_json_parse_error' }], installed_pin: null };
  }

  const packageName = opts.packageName?.trim() || null;
  const overrideRaw = packageName ? pkgJson.overrides?.[packageName] : null;
  const installedPin =
    (typeof overrideRaw === 'string' ? overrideRaw : null) ||
    (packageName ? pkgJson.dependencies?.[packageName] : null) ||
    (packageName ? pkgJson.devDependencies?.[packageName] : null) ||
    null;
  const installedClean = installedPin ? installedPin.replace(/^[=^~>=<\s]+/, '').trim() : null;

  const alerts = await fetchDependabotAlertsByState(cfg, 'open');
  if (!alerts.length) {
    const probe = await gh(
      `/repos/${cfg.owner}/${cfg.repo}/dependabot/alerts?state=open&per_page=1`,
      { token: cfg.token }
    );
    if (!probe.ok) {
      return {
        ok: false,
        closed: [],
        left_open: [{ number: 0, detail: `list_alerts_${probe.status}` }],
        installed_pin: installedClean,
      };
    }
  }
  const closed: number[] = [];
  const left_open: Array<{ number: number; detail: string }> = [];

  for (const alert of alerts) {
    const number = Number(alert.number);
    const state = String(alert.state || '');
    const adv = (alert.security_advisory ?? {}) as Record<string, unknown>;
    const ghsa = String(adv.ghsa_id ?? '');
    const dep = (alert.dependency ?? {}) as Record<string, unknown>;
    const pkg = (dep.package ?? {}) as Record<string, unknown>;
    const pkgName = pkg.name ? String(pkg.name) : '';
    const patched = patchedFromAlert(alert);

    const matchesPackage = packageName ? pkgName === packageName : false;
    const matchesIncident = ghsa === opts.incidentId;
    if (!matchesPackage && !matchesIncident) continue;

    // GitHub's ?state=open can lag; already fixed/dismissed = board clear for this alert.
    if (state === 'fixed' || state === 'dismissed' || state === 'auto_dismissed') {
      closed.push(number);
      continue;
    }
    if (state && state !== 'open') continue;

    if (!pinSatisfiesFirstPatched(installedClean, patched)) {
      left_open.push({
        number,
        detail: `pin_insufficient:installed=${installedClean || 'none'}:need=${patched || 'unknown'}`,
      });
      continue;
    }

    const patchRes = await gh(
      `/repos/${cfg.owner}/${cfg.repo}/dependabot/alerts/${number}`,
      {
        token: cfg.token,
        method: 'PATCH',
        body: JSON.stringify({
          state: 'dismissed',
          dismissed_reason: 'inaccurate',
          dismissed_comment: [
            `HITL promote closed this alert: ${packageName || ghsa}@${installedClean}`,
            `meets first_patched_version ${patched} on main`,
            opts.mergeSha ? `(merge ${opts.mergeSha.slice(0, 12)})` : '',
            `incident ${opts.incidentId}.`,
            'GitHub API cannot set state=fixed; pin verified by Agentic Ops post-promote reconcile.',
          ]
            .filter(Boolean)
            .join(' '),
        }),
      }
    );

    if (patchRes.ok) {
      closed.push(number);
    } else if (patchRes.status === 409) {
      // Race: graph marked fixed between list and dismiss
      closed.push(number);
    } else {
      left_open.push({ number, detail: `dismiss_${patchRes.status}` });
    }
  }

  return {
    ok: left_open.length === 0,
    closed,
    left_open,
    installed_pin: installedClean,
  };
}

/** Poll open Dependabot alerts (backup cron). Returns normalized low+ items. */
export async function pollOpenDependabotAlerts(): Promise<
  Array<{
    incident_id: string;
    severity: Exclude<SecuritySeverity, 'unknown'>;
    package?: string;
    advisory_url?: string;
  }>
> {
  const cfg = githubConfig();
  if (!cfg) return [];

  const data = await fetchDependabotAlertsByState(cfg, 'open');
  const out: Array<{
    incident_id: string;
    severity: Exclude<SecuritySeverity, 'unknown'>;
    package?: string;
    advisory_url?: string;
  }> = [];

  for (const alert of data) {
    const adv = (alert.security_advisory ?? {}) as Record<string, unknown>;
    const severity = mapApiSeverity(adv.severity);
    if (!severity) continue;
    const dep = (alert.dependency ?? {}) as Record<string, unknown>;
    const pkg = (dep.package ?? {}) as Record<string, unknown>;
    out.push({
      incident_id: String(adv.ghsa_id ?? `dependabot-${alert.number}`),
      severity,
      package: pkg.name ? String(pkg.name) : undefined,
      advisory_url: alert.html_url ? String(alert.html_url) : undefined,
    });
  }
  return out;
}

export async function getBranchHeadSha(branch: string): Promise<string | null> {
  const cfg = githubConfig();
  if (!cfg) return null;
  const res = await gh(`/repos/${cfg.owner}/${cfg.repo}/git/ref/heads/${branch}`, {
    token: cfg.token,
  });
  if (!res.ok) return null;
  const json = (await res.json()) as { object?: { sha?: string } };
  return json.object?.sha ?? null;
}

/** Re-run Eng patch for incidents stuck before a real commit exists. */
export async function redriveEngPatch(
  state: SecurityRemediationState
): Promise<{ ok: boolean; detail: string; commitSha?: string }> {
  return maybeOpenSecurityBranch(state);
}

export function getGithubRepoConfig(): { token: string; owner: string; repo: string } | null {
  return githubConfig();
}

/** Growth harness: create/reset branch from main, commit allowlisted files, open draft PR. */
export async function writeFilesOnBranch(opts: {
  branch: string;
  message: string;
  files: Array<{ path: string; content: string }>;
  resetToMain?: boolean;
  expectedBaseSha?: string;
}): Promise<{ ok: boolean; sha?: string; detail: string; prUrl?: string }> {
  const cfg = githubConfig();
  if (!cfg) return { ok: false, detail: 'github_token_missing' };
  if (opts.expectedBaseSha) {
    const main = await getMainSha(cfg);
    if (!main.ok) return { ok: false, detail: main.detail };
    if (main.sha !== opts.expectedBaseSha) {
      return { ok: false, detail: 'main_changed_before_patch' };
    }
  }
  const ensured = await ensureBranchFromMain(cfg, opts.branch, {
    resetToMain: opts.resetToMain ?? true,
  });
  if (!ensured.ok) return { ok: false, detail: ensured.detail };
  if (opts.expectedBaseSha && ensured.baseSha !== opts.expectedBaseSha) {
    return { ok: false, detail: 'branch_base_changed_before_patch' };
  }
  const committed = await commitFilesToBranch({
    cfg,
    branch: opts.branch,
    message: opts.message,
    files: opts.files,
  });
  if (!committed.ok) return committed;

  const list = await gh(
    `/repos/${cfg.owner}/${cfg.repo}/pulls?state=open&head=${cfg.owner}:${opts.branch}&base=main&per_page=5`,
    { token: cfg.token }
  );
  let prUrl: string | undefined;
  if (list.ok) {
    const existing = (await list.json()) as Array<{ html_url?: string }>;
    prUrl = existing[0]?.html_url;
  }
  if (!prUrl) {
    const create = await gh(`/repos/${cfg.owner}/${cfg.repo}/pulls`, {
      token: cfg.token,
      method: 'POST',
      body: JSON.stringify({
        title: opts.message.slice(0, 72),
        head: opts.branch,
        base: 'main',
        body: `Growth Engineer Harness patch on \`${opts.branch}\`.\n\nDo not merge manually — Growth HITL Approve owns ship.`,
        draft: true,
      }),
    });
    if (create.ok) {
      const pr = (await create.json()) as { html_url?: string };
      prUrl = pr.html_url;
    }
  }

  return { ok: true, sha: committed.sha, detail: 'growth_branch_committed', prUrl };
}

export async function readRepoFileAtRef(
  path: string,
  ref: string
): Promise<{ content: string; sha: string } | null> {
  const cfg = githubConfig();
  if (!cfg) return null;
  return fetchFileContent(cfg, path, ref);
}

/** Strict comparison used by Growth gates; API errors never look like an empty diff. */
export async function compareGrowthCommits(
  base: string,
  head: string,
): Promise<{ files: string[]; status: string }> {
  const cfg = githubConfig();
  if (!cfg) throw new Error('github_token_missing');
  const res = await gh(
    `/repos/${cfg.owner}/${cfg.repo}/compare/${encodeURIComponent(base)}...${encodeURIComponent(head)}`,
    { token: cfg.token },
  );
  if (!res.ok) throw new Error(`github_compare_${res.status}`);
  const json = (await res.json()) as {
    status?: string;
    files?: Array<{ filename?: string; previous_filename?: string }>;
  };
  const files = json.files || [];
  if (files.length >= 300) throw new Error('github_compare_truncated');
  return {
    status: json.status || '',
    files: [
      ...new Set(
        files.flatMap((f) => [f.filename, f.previous_filename].filter((p): p is string => Boolean(p))),
      ),
    ],
  };
}

export async function mergeBranchToMain(opts: {
  branch: string;
  commitMessage: string;
  expectedSha?: string;
}): Promise<{ ok: boolean; detail: string; mergeSha?: string }> {
  const cfg = githubConfig();
  if (!cfg) return { ok: false, detail: 'github_token_missing' };
  try {
    const res = await gh(`/repos/${cfg.owner}/${cfg.repo}/merges`, {
      token: cfg.token,
      method: 'POST',
      body: JSON.stringify({
        base: 'main',
        head: opts.expectedSha || opts.branch,
        commit_message: opts.commitMessage,
      }),
    });
    if (res.status === 204) {
      return { ok: true, detail: 'already_on_main' };
    }
    if (!res.ok && res.status !== 201) {
      const body = await res.text().catch(() => '');
      return { ok: false, detail: `merge_${res.status}:${body.slice(0, 180)}` };
    }
    const json = (await res.json().catch(() => ({}))) as { sha?: string };
    return { ok: true, detail: 'merged_to_main', mergeSha: json.sha };
  } catch (e) {
    return { ok: false, detail: e instanceof Error ? e.message : 'merge_exception' };
  }
}

/** Vercel→GitHub deployments often set `ref` to the commit SHA, not `sec/*`. */
export function looksLikeGitSha(ref: string): boolean {
  return /^[0-9a-f]{7,40}$/i.test(ref.trim());
}

/**
 * Contract: Preview Ready must wake HITL immediately.
 * Resolve the sec/* branch when deployment.ref is a SHA (observed 2026-12-06).
 */
export async function resolveSecBranchForPreviewWake(opts: {
  ref: string;
  sha?: string;
  environment?: string;
}): Promise<{ branch: string | null; detail: string }> {
  const cleaned = String(opts.ref || '')
    .replace(/^refs\/heads\//, '')
    .trim();
  if (cleaned.startsWith('sec/')) {
    return { branch: cleaned, detail: 'ref_branch' };
  }

  const env = String(opts.environment || '');
  const envMatch = env.match(/sec\/[A-Za-z0-9._/-]+/);
  if (envMatch?.[0]?.startsWith('sec/')) {
    return { branch: envMatch[0], detail: 'environment_branch' };
  }

  const sha = (opts.sha || (looksLikeGitSha(cleaned) ? cleaned : '')).trim();
  if (!sha) {
    return { branch: null, detail: 'no_sha_to_resolve' };
  }

  const cfg = githubConfig();
  if (!cfg) return { branch: null, detail: 'github_token_missing' };

  const branchesRes = await gh(
    `/repos/${cfg.owner}/${cfg.repo}/commits/${sha}/branches-where-head`,
    { token: cfg.token }
  );
  if (branchesRes.ok) {
    const branches = (await branchesRes.json()) as Array<{ name?: string }>;
    const sec = branches.map((b) => String(b.name || '')).find((n) => n.startsWith('sec/'));
    if (sec) return { branch: sec, detail: 'branches_where_head' };
  }

  const pullsRes = await gh(`/repos/${cfg.owner}/${cfg.repo}/commits/${sha}/pulls`, {
    token: cfg.token,
  });
  if (pullsRes.ok) {
    const pulls = (await pullsRes.json()) as Array<{ head?: { ref?: string } }>;
    const sec = pulls
      .map((p) => String(p.head?.ref || ''))
      .find((n) => n.startsWith('sec/'));
    if (sec) return { branch: sec, detail: 'commit_pulls' };
  }

  return { branch: null, detail: 'sec_branch_unresolved' };
}

/** Changed paths for main...branch (CISO diff allowlist input). */
export async function getBranchChangedPaths(branch: string): Promise<string[]> {
  const cfg = githubConfig();
  if (!cfg) return [];
  const res = await gh(`/repos/${cfg.owner}/${cfg.repo}/compare/main...${branch}`, {
    token: cfg.token,
  });
  if (!res.ok) return [];
  const json = (await res.json()) as { files?: Array<{ filename?: string }> };
  return (json.files || []).map((f) => String(f.filename || '')).filter(Boolean);
}

export async function listOpenHarnessPrs(
  prefix: 'sec/' | 'growth/'
): Promise<Array<{ prNumber: number; prUrl: string; branch: string }>> {
  const cfg = githubConfig();
  if (!cfg) return [];
  const list = await gh(
    `/repos/${cfg.owner}/${cfg.repo}/pulls?state=open&base=main&per_page=100`,
    { token: cfg.token }
  );
  if (!list.ok) {
    if (prefix === 'growth/') throw new Error(`list_growth_prs_${list.status}`);
    return [];
  }
  const rows = (await list.json()) as Array<{
    number?: number;
    html_url?: string;
    head?: { ref?: string };
  }>;
  return rows
    .filter((r) => r.number && r.html_url && String(r.head?.ref || '').startsWith(prefix))
    .map((r) => ({
      prNumber: r.number as number,
      prUrl: r.html_url as string,
      branch: String(r.head?.ref),
    }));
}

export async function closeHarnessPr(
  prNumber: number,
  comment: string
): Promise<{ ok: boolean; detail: string }> {
  const cfg = githubConfig();
  if (!cfg) return { ok: false, detail: 'missing_token' };
  await gh(`/repos/${cfg.owner}/${cfg.repo}/issues/${prNumber}/comments`, {
    token: cfg.token,
    method: 'POST',
    body: JSON.stringify({ body: comment }),
  });
  const res = await gh(`/repos/${cfg.owner}/${cfg.repo}/pulls/${prNumber}`, {
    token: cfg.token,
    method: 'PATCH',
    body: JSON.stringify({ state: 'closed' }),
  });
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    return { ok: false, detail: `close_${res.status}:${body.slice(0, 120)}` };
  }
  return { ok: true, detail: 'closed' };
}

/** Open draft/ready PR for a sec/* branch, if any. */
export async function findOpenSecurityPr(
  patchBranch: string
): Promise<{ prNumber: number; prUrl: string } | null> {
  const cfg = githubConfig();
  if (!cfg || !patchBranch) return null;
  const list = await gh(
    `/repos/${cfg.owner}/${cfg.repo}/pulls?state=open&head=${cfg.owner}:${patchBranch}&base=main&per_page=5`,
    { token: cfg.token }
  );
  if (!list.ok) return null;
  const existing = (await list.json()) as Array<{ number?: number; html_url?: string }>;
  if (!existing[0]?.number || !existing[0]?.html_url) return null;
  return { prNumber: existing[0].number, prUrl: existing[0].html_url };
}

/**
 * Ensure a draft PR exists for the sec/* branch so Vercel Git can build a Preview.
 */
export async function ensureSecurityPullRequest(
  state: SecurityRemediationState
): Promise<{ ok: boolean; detail: string; prNumber?: number; prUrl?: string }> {
  const cfg = githubConfig();
  if (!cfg || !state.patch_branch) {
    return { ok: false, detail: 'missing_token_or_branch' };
  }

  const existingOpen = await findOpenSecurityPr(state.patch_branch);
  if (existingOpen) {
    await appendTrace(state.trace_id, {
      event: 'security_pr_exists',
      pr: existingOpen.prNumber,
      url: existingOpen.prUrl,
    });
    return {
      ok: true,
      detail: 'pr_exists',
      prNumber: existingOpen.prNumber,
      prUrl: existingOpen.prUrl,
    };
  }

  const title = `sec(${state.package || 'deps'}): ${state.incident_id} — CISO harness draft`;
  const body = [
    `## Agentic Ops · security remediation`,
    ``,
    `- Incident: \`${state.incident_id}\``,
    `- Package: \`${state.package || 'n/a'}\``,
    `- Severity: \`${state.severity}\``,
    `- Branch: \`${state.patch_branch}\``,
    ``,
    `Draft PR for **Vercel Preview + verify:security-gate evidence** before CEO HITL.`,
    `Do not merge manually — HITL Approve owns ship.`,
  ].join('\n');

  const create = await gh(`/repos/${cfg.owner}/${cfg.repo}/pulls`, {
    token: cfg.token,
    method: 'POST',
    body: JSON.stringify({
      title,
      head: state.patch_branch,
      base: 'main',
      body,
      draft: true,
    }),
  });

  if (!create.ok) {
    const text = await create.text().catch(() => '');
    await appendTrace(state.trace_id, {
      event: 'security_pr_failed',
      detail: `${create.status}:${text.slice(0, 160)}`,
    });
    return { ok: false, detail: `pr_create_${create.status}` };
  }

  const pr = (await create.json()) as { number?: number; html_url?: string };
  await appendTrace(state.trace_id, {
    event: 'security_pr_opened',
    pr: pr.number,
    url: pr.html_url,
  });
  return {
    ok: true,
    detail: 'pr_created',
    prNumber: pr.number,
    prUrl: pr.html_url,
  };
}
