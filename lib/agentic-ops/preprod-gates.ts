import { execFile } from 'child_process';
import { mkdirSync } from 'fs';
import { mkdtemp, rm, readdir, writeFile } from 'fs/promises';
import { tmpdir } from 'os';
import { join } from 'path';
import { promisify } from 'util';
import type { SecurityRemediationState } from './types';
import { freezeBlocksSeverity, isChangeFreezeActive } from './business-ops-calendar';

function ensureSandboxHome(root: string): { home: string; cache: string } {
  const home = join(root, '.home');
  const cache = join(root, '.npm-cache');
  mkdirSync(home, { recursive: true });
  mkdirSync(cache, { recursive: true });
  return { home, cache };
}

async function extractGithubTarball(opts: {
  owner: string;
  repo: string;
  token: string;
  sha: string;
  work: string;
}): Promise<{ ok: true; cwd: string } | { ok: false; detail: string }> {
  const zipRes = await fetch(
    `https://api.github.com/repos/${opts.owner}/${opts.repo}/tarball/${opts.sha}`,
    {
      headers: {
        accept: 'application/vnd.github+json',
        authorization: `Bearer ${opts.token}`,
        'x-github-api-version': '2022-11-28',
        'user-agent': 'pocket-portfolio-agentic-ops',
      },
      redirect: 'follow',
    }
  );
  if (!zipRes.ok) return { ok: false, detail: `tarball_${zipRes.status}` };
  const buf = Buffer.from(await zipRes.arrayBuffer());
  const tarPath = join(opts.work, 'src.tgz');
  await writeFile(tarPath, buf);

  try {
    await execFileAsync('tar', ['-xzf', tarPath, '-C', opts.work], {
      timeout: 60_000,
      maxBuffer: 4 * 1024 * 1024,
    });
  } catch (e) {
    return {
      ok: false,
      detail: e instanceof Error ? `tar_extract:${e.message.slice(0, 120)}` : 'tar_extract_failed',
    };
  }

  const entries = (await readdir(opts.work)).filter((s) => s !== 'src.tgz');
  const rootName =
    entries.find((e) => e.toLowerCase().includes(opts.sha.slice(0, 7).toLowerCase())) ||
    entries[0];
  if (!rootName) return { ok: false, detail: 'tarball_extract_empty' };
  return { ok: true, cwd: join(opts.work, rootName) };
}

const execFileAsync = promisify(execFile);

export type GateEvidence = 'vercel_preview' | 'verify_security_gate' | 'dry_run';

export function isSyntheticPreviewId(id: string | null | undefined): boolean {
  if (!id) return true;
  return (
    id.startsWith('eng-commit-') ||
    id === 'none' ||
    id.startsWith('commit-')
  );
}

export function isDryRunPreviewId(id: string | null | undefined): boolean {
  return Boolean(id?.startsWith('dry-preview-'));
}

/** Tech gates must be green before HITL (non-P0) or promote. */
export function assertTechGatesGreen(
  state: SecurityRemediationState,
  opts?: { allowDryRun?: boolean }
): { ok: boolean; detail: string } {
  if (state.ci_gates.unit_and_importer_tests !== 'PASS') {
    return { ok: false, detail: `tech_gate_unit:${state.ci_gates.unit_and_importer_tests}` };
  }
  if (state.ci_gates.security_scan !== 'PASS') {
    return { ok: false, detail: `tech_gate_scan:${state.ci_gates.security_scan}` };
  }
  if (!state.ci_gates.preview_deployment_id || !state.ci_gates.preview_url) {
    return { ok: false, detail: 'tech_gate_preview_missing' };
  }
  if (isSyntheticPreviewId(state.ci_gates.preview_deployment_id)) {
    return { ok: false, detail: 'tech_gate_preview_synthetic' };
  }
  if (isDryRunPreviewId(state.ci_gates.preview_deployment_id) && !opts?.allowDryRun) {
    return { ok: false, detail: 'tech_gate_dry_run_not_shippable' };
  }
  if (state.diff_scope_valid === false) {
    return { ok: false, detail: 'tech_gate_diff_scope_invalid' };
  }
  return { ok: true, detail: 'tech_gates_green' };
}

/** Business ops must allow ship (freeze + ship-surface). */
export function assertBusinessGatesAllowShip(
  state: SecurityRemediationState
): { ok: boolean; detail: string } {
  if (!state.business_ops_gates.ship_surface_clean) {
    return { ok: false, detail: 'business_gate_ship_surface_dirty' };
  }
  const freeze = isChangeFreezeActive();
  if (freezeBlocksSeverity(state.severity, freeze)) {
    return { ok: false, detail: `business_gate_change_freeze:${freeze.windowId}` };
  }
  return { ok: true, detail: 'business_gates_green' };
}

export function assertPreprodReadyToPageHitl(
  state: SecurityRemediationState
): { ok: boolean; detail: string } {
  const tech = assertTechGatesGreen(state, {
    allowDryRun: state.source_event === 'synthetic_dry_run',
  });
  if (!tech.ok) return tech;
  const biz = assertBusinessGatesAllowShip(state);
  if (!biz.ok) return biz;
  return { ok: true, detail: 'preprod_ready' };
}

export function assertPreprodReadyToPromote(
  state: SecurityRemediationState
): { ok: boolean; detail: string } {
  if (state.source_event === 'synthetic_dry_run') {
    return { ok: false, detail: 'dry_run_not_shippable' };
  }
  const tech = assertTechGatesGreen(state, { allowDryRun: false });
  if (!tech.ok) return tech;
  const biz = assertBusinessGatesAllowShip(state);
  if (!biz.ok) return biz;
  return { ok: true, detail: 'preprod_ship_ready' };
}

/**
 * Run `npm run verify:security-gate` in cwd (defaults to repo root).
 * Used for local/cron gate evidence when a Vercel preview is unavailable.
 */
export async function runVerifySecurityGate(opts?: {
  cwd?: string;
  timeoutMs?: number;
}): Promise<{ ok: boolean; detail: string; log?: string }> {
  const cwd = opts?.cwd || process.cwd();
  const timeout = opts?.timeoutMs ?? 240_000;
  try {
    const { stdout, stderr } = await execFileAsync(
      process.platform === 'win32' ? 'npm.cmd' : 'npm',
      ['run', 'verify:security-gate'],
      {
        cwd,
        timeout,
        maxBuffer: 8 * 1024 * 1024,
        shell: process.platform === 'win32',
        env: (() => {
          const { home, cache } = ensureSandboxHome(cwd);
          return {
            ...process.env,
            CI: '1',
            HOME: home,
            USERPROFILE: home,
            npm_config_cache: cache,
            npm_config_ignore_scripts: 'true',
          };
        })(),
      }
    );
    return {
      ok: true,
      detail: 'verify_security_gate_pass',
      log: `${stdout || ''}\n${stderr || ''}`.slice(-4000),
    };
  } catch (e) {
    const err = e as { message?: string; stdout?: string; stderr?: string };
    return {
      ok: false,
      detail: 'verify_security_gate_fail',
      log: `${err.stdout || ''}\n${err.stderr || ''}\n${err.message || ''}`.slice(-4000),
    };
  }
}

/**
 * Fetch GitHub tarball for sha, npm ci, run verify:security-gate.
 * Heavy — intended for cron / long maxDuration workers, not the fast webhook path.
 */
export async function runVerifySecurityGateAtSha(opts: {
  owner: string;
  repo: string;
  token: string;
  sha: string;
  timeoutMs?: number;
}): Promise<{ ok: boolean; detail: string; log?: string }> {
  // Prefer cwd gate when operator/cron already verified the working tree (Windows tar/tarball is fragile).
  if (
    process.env.AGENTIC_OPS_GATE_USE_CWD === '1' ||
    process.env.AGENTIC_OPS_GATE_USE_CWD === 'true'
  ) {
    return runVerifySecurityGate({
      cwd: process.cwd(),
      timeoutMs: opts.timeoutMs ?? 240_000,
    });
  }

  const work = await mkdtemp(join(tmpdir(), 'agentic-ops-gate-'));
  try {
    // Vercel serverless often has no `git` binary — prefer GitHub tarball extract.
    let cwd: string | null = null;
    const tarball = await extractGithubTarball({
      owner: opts.owner,
      repo: opts.repo,
      token: opts.token,
      sha: opts.sha,
      work,
    });
    if (tarball.ok) {
      cwd = tarball.cwd;
    } else {
      // Fallback: git sparse fetch when available (local/dev).
      const gitCwd = join(work, 'src');
      try {
        await execFileAsync('git', ['init', gitCwd], { timeout: 30_000 });
        const remote = `https://x-access-token:${opts.token}@github.com/${opts.owner}/${opts.repo}.git`;
        await execFileAsync('git', ['remote', 'add', 'origin', remote], {
          cwd: gitCwd,
          timeout: 30_000,
        });
        await execFileAsync('git', ['fetch', '--depth', '1', 'origin', opts.sha], {
          cwd: gitCwd,
          timeout: 120_000,
          env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
        });
        await execFileAsync('git', ['checkout', '--force', 'FETCH_HEAD'], {
          cwd: gitCwd,
          timeout: 30_000,
        });
        cwd = gitCwd;
      } catch (e) {
        return {
          ok: false,
          detail: `gate_checkout_failed:${tarball.detail}:${e instanceof Error ? e.message.slice(0, 100) : 'git_fail'}`,
        };
      }
    }

    await execFileAsync(
      process.platform === 'win32' ? 'npm.cmd' : 'npm',
      ['ci', '--ignore-scripts', '--no-audit', '--no-fund'],
      {
        cwd,
        timeout: opts.timeoutMs ? Math.floor(opts.timeoutMs * 0.55) : 150_000,
        maxBuffer: 8 * 1024 * 1024,
        shell: process.platform === 'win32',
        env: (() => {
          const { home, cache } = ensureSandboxHome(work);
          return {
            ...process.env,
            CI: '1',
            HOME: home,
            USERPROFILE: home,
            npm_config_cache: cache,
            npm_config_ignore_scripts: 'true',
            GIT_TERMINAL_PROMPT: '0',
          };
        })(),
      }
    );

    return runVerifySecurityGate({
      cwd,
      timeoutMs: opts.timeoutMs ? Math.floor(opts.timeoutMs * 0.4) : 120_000,
    });
  } catch (e) {
    return {
      ok: false,
      detail: e instanceof Error ? e.message.slice(0, 180) : 'gate_at_sha_exception',
    };
  } finally {
    await rm(work, { recursive: true, force: true }).catch(() => undefined);
  }
}
