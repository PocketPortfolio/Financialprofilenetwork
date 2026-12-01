import type { SecurityRemediationState } from './types';
import { appendTrace } from './state-ledger';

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

/**
 * Best-effort: ensure sec/<id> branch exists from main.
 * CISO agent must NOT receive merge/deploy tokens — this uses a narrowly scoped PAT
 * (contents:write on branches only) when configured.
 */
export async function maybeOpenSecurityBranch(
  state: SecurityRemediationState
): Promise<{ ok: boolean; detail: string }> {
  const cfg = githubConfig();
  if (!cfg || !state.patch_branch) {
    await appendTrace(state.trace_id, {
      event: 'eng_patch_skipped',
      reason: 'missing_github_token_or_branch',
    });
    return { ok: false, detail: 'missing_token_or_branch' };
  }

  try {
    const refRes = await gh(`/repos/${cfg.owner}/${cfg.repo}/git/ref/heads/main`, {
      token: cfg.token,
    });
    if (!refRes.ok) {
      const detail = `main_ref_${refRes.status}`;
      await appendTrace(state.trace_id, { event: 'eng_patch_failed', detail });
      return { ok: false, detail };
    }
    const refJson = (await refRes.json()) as { object?: { sha?: string } };
    const sha = refJson.object?.sha;
    if (!sha) return { ok: false, detail: 'no_main_sha' };

    const create = await gh(`/repos/${cfg.owner}/${cfg.repo}/git/refs`, {
      token: cfg.token,
      method: 'POST',
      body: JSON.stringify({
        ref: `refs/heads/${state.patch_branch}`,
        sha,
      }),
    });

    // 422 = already exists — fine
    if (!create.ok && create.status !== 422) {
      const detail = `create_branch_${create.status}`;
      await appendTrace(state.trace_id, { event: 'eng_patch_failed', detail });
      return { ok: false, detail };
    }

    await appendTrace(state.trace_id, {
      event: 'eng_patch_branch_ready',
      branch: state.patch_branch,
      base_sha: sha,
    });
    return { ok: true, detail: 'branch_ready' };
  } catch (e) {
    const detail = e instanceof Error ? e.message : 'exception';
    await appendTrace(state.trace_id, { event: 'eng_patch_failed', detail });
    return { ok: false, detail };
  }
}

/** Poll open Dependabot alerts (backup cron). Returns normalized moderate+ items. */
export async function pollOpenDependabotAlerts(): Promise<
  Array<{
    incident_id: string;
    severity: 'moderate' | 'high' | 'critical';
    package?: string;
    advisory_url?: string;
  }>
> {
  const cfg = githubConfig();
  if (!cfg) return [];

  const res = await gh(
    `/repos/${cfg.owner}/${cfg.repo}/dependabot/alerts?state=open&per_page=20`,
    { token: cfg.token }
  );
  if (!res.ok) return [];
  const data = (await res.json()) as Array<Record<string, unknown>>;
  const out: Array<{
    incident_id: string;
    severity: 'moderate' | 'high' | 'critical';
    package?: string;
    advisory_url?: string;
  }> = [];

  for (const alert of data) {
    const adv = (alert.security_advisory ?? {}) as Record<string, unknown>;
    const sev = String(adv.severity ?? '').toLowerCase();
    if (!['moderate', 'high', 'critical'].includes(sev)) continue;
    const dep = (alert.dependency ?? {}) as Record<string, unknown>;
    const pkg = (dep.package ?? {}) as Record<string, unknown>;
    out.push({
      incident_id: String(adv.ghsa_id ?? `dependabot-${alert.number}`),
      severity: sev as 'moderate' | 'high' | 'critical',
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
