/**
 * Vercel Preview evidence for sec/* patches (H2).
 * Prefer Git-connected preview via draft PR; optionally create via API when token present.
 */

export interface PreviewPollResult {
  ok: boolean;
  status: 'READY' | 'ERROR' | 'BUILDING' | 'QUEUED' | 'NOT_FOUND' | 'NO_TOKEN';
  url?: string;
  deploymentId?: string;
  detail: string;
}

function vercelConfig(): {
  token: string;
  teamId?: string;
  projectId?: string;
  projectName: string;
} | null {
  const token = process.env.VERCEL_TOKEN?.trim() || process.env.AGENTIC_OPS_VERCEL_TOKEN?.trim();
  if (!token) return null;
  return {
    token,
    teamId: process.env.VERCEL_ORG_ID?.trim() || process.env.VERCEL_TEAM_ID?.trim(),
    projectId: process.env.VERCEL_PROJECT_ID?.trim(),
    projectName:
      process.env.VERCEL_PROJECT_NAME?.trim() ||
      process.env.AGENTIC_OPS_VERCEL_PROJECT?.trim() ||
      'pocket-portfolio-app',
  };
}

/** Poll latest preview deployment for a git branch / sha. */
export async function pollVercelPreviewForBranch(opts: {
  branch: string;
  sha?: string;
}): Promise<PreviewPollResult> {
  const cfg = vercelConfig();
  if (!cfg) return { ok: false, status: 'NO_TOKEN', detail: 'vercel_token_missing' };

  const projectKey = cfg.projectId || cfg.projectName;
  const listUrl = new URL('https://api.vercel.com/v6/deployments');
  if (cfg.teamId) listUrl.searchParams.set('teamId', cfg.teamId);
  listUrl.searchParams.set('projectId', projectKey);
  listUrl.searchParams.set('limit', '20');
  if (opts.sha) {
    listUrl.searchParams.set('meta-githubCommitSha', opts.sha);
  } else {
    listUrl.searchParams.set('branch', opts.branch);
  }

  const listed = await fetch(listUrl, {
    headers: { authorization: `Bearer ${cfg.token}` },
  });
  if (!listed.ok) {
    return { ok: false, status: 'NOT_FOUND', detail: `deployments_list_${listed.status}` };
  }

  const json = (await listed.json()) as {
    deployments?: Array<{
      uid?: string;
      url?: string;
      state?: string;
      readyState?: string;
      meta?: Record<string, string>;
    }>;
  };

  const deployments = json.deployments || [];
  const wantSha = opts.sha;
  const match =
    (wantSha
      ? deployments.find(
          (d) =>
            d.meta?.githubCommitSha === wantSha ||
            d.meta?.gitCommitSha === wantSha ||
            d.uid?.startsWith(wantSha.slice(0, 8))
        )
      : undefined) || deployments[0];

  if (!match) return { ok: false, status: 'NOT_FOUND', detail: 'no_deployment_for_branch' };

  const state = String(match.readyState || match.state || '').toUpperCase();
  const url = match.url ? `https://${match.url}` : undefined;
  const deploymentId = match.uid;

  if (state === 'READY' || state === 'READY_FOR_HYBRID') {
    return {
      ok: true,
      status: 'READY',
      url,
      deploymentId,
      detail: 'preview_ready',
    };
  }
  if (state === 'ERROR' || state === 'CANCELED') {
    return {
      ok: false,
      status: 'ERROR',
      url,
      deploymentId,
      detail: `preview_${state.toLowerCase()}`,
    };
  }
  if (state === 'QUEUED' || state === 'INITIALIZING') {
    return { ok: false, status: 'QUEUED', url, deploymentId, detail: 'preview_queued' };
  }
  return { ok: false, status: 'BUILDING', url, deploymentId, detail: `preview_${state.toLowerCase() || 'building'}` };
}

/** Create a preview deployment from a GitHub ref (requires Vercel↔GitHub link). */
export async function requestVercelPreviewDeployment(opts: {
  branch: string;
  sha: string;
  repoId?: number;
}): Promise<PreviewPollResult> {
  const cfg = vercelConfig();
  if (!cfg) return { ok: false, status: 'NO_TOKEN', detail: 'vercel_token_missing' };

  // Omit `target` for Preview — Vercel rejects `target: "preview"`
  // (allowed: production | staging | custom env id). No target = Preview.
  const body: Record<string, unknown> = {
    name: cfg.projectName,
    project: cfg.projectId || cfg.projectName,
    gitSource: {
      type: 'github',
      ref: opts.branch,
      sha: opts.sha,
      ...(opts.repoId ? { repoId: opts.repoId } : {}),
      ...(opts.repoId
        ? {}
        : {
            org: process.env.AGENTIC_OPS_GITHUB_OWNER?.trim() || 'PocketPortfolio',
            repo: process.env.AGENTIC_OPS_GITHUB_REPO?.trim() || 'Financialprofilenetwork',
          }),
    },
  };

  const url = new URL('https://api.vercel.com/v13/deployments');
  if (cfg.teamId) url.searchParams.set('teamId', cfg.teamId);

  const res = await fetch(url, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${cfg.token}`,
      'content-type': 'application/json',
    },
    body: JSON.stringify(body),
  });

  if (!res.ok) {
    const text = await res.text().catch(() => '');
    return {
      ok: false,
      status: 'ERROR',
      detail: `create_deployment_${res.status}:${text.slice(0, 160)}`,
    };
  }

  const json = (await res.json()) as { id?: string; url?: string; readyState?: string };
  return {
    ok: false,
    status: 'BUILDING',
    deploymentId: json.id,
    url: json.url ? `https://${json.url}` : undefined,
    detail: 'preview_requested',
  };
}
