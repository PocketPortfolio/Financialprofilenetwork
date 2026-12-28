/**
 * Real preview evidence before Growth HITL.
 * Never stamp PASS from a GitHub tree URL or a dry-run host.
 * Vercel truncates long git aliases, so resolve the live deployment URL from GitHub + Vercel APIs.
 */
import { getGithubRepoConfig } from '../github-api';
import { pollVercelPreviewForBranch, requestVercelPreviewDeployment } from '../vercel-preview';
import { verifyRenderedGrowthChanges } from './contract';
import type { GrowthChange } from './types';

export type PreviewSmokeResult = {
  ok: boolean;
  preview_url: string | null;
  detail: string;
};

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function previewHeaders(): HeadersInit {
  const bypass =
    process.env.VERCEL_AUTOMATION_BYPASS_SECRET?.trim() ||
    process.env.VERCEL_PROTECTION_BYPASS?.trim();
  return bypass ? { 'x-vercel-protection-bypass': bypass } : {};
}

function vercelPreviewOrigin(raw: string | null | undefined): string | null {
  if (!raw) return null;
  try {
    const u = new URL(raw);
    if (u.hostname.endsWith('.vercel.app')) return `${u.protocol}//${u.hostname}`;
  } catch {
    return null;
  }
  return null;
}

async function githubPreviewOrigin(sha: string): Promise<string | null> {
  const cfg = getGithubRepoConfig();
  if (!cfg || !sha) return null;
  const headers = {
    accept: 'application/vnd.github+json',
    authorization: `Bearer ${cfg.token}`,
    'x-github-api-version': '2022-11-28',
  };
  const listed = await fetch(
    `https://api.github.com/repos/${cfg.owner}/${cfg.repo}/deployments?sha=${encodeURIComponent(sha)}&per_page=10`,
    { headers }
  );
  if (!listed.ok) return null;
  const deployments = (await listed.json()) as Array<{ statuses_url?: string }>;
  for (const dep of deployments) {
    if (!dep.statuses_url) continue;
    const st = await fetch(dep.statuses_url, { headers });
    if (!st.ok) continue;
    const statuses = (await st.json()) as Array<{
      state?: string;
      environment_url?: string;
      target_url?: string;
      log_url?: string;
    }>;
    for (const row of statuses) {
      if (String(row.state || '').toLowerCase() !== 'success') continue;
      const origin =
        vercelPreviewOrigin(row.environment_url) ||
        vercelPreviewOrigin(row.target_url) ||
        vercelPreviewOrigin((row as { log_url?: string }).log_url);
      if (origin) return origin;
    }
  }
  return null;
}

async function httpSmoke(opts: {
  origin: string;
  path: string;
  needle?: string | null;
  changes?: GrowthChange[];
}): Promise<{ ok: boolean; detail: string }> {
  const url = `${opts.origin.replace(/\/$/, '')}${opts.path.startsWith('/') ? opts.path : `/${opts.path}`}`;
  try {
    const res = await fetch(url, {
      headers: { ...previewHeaders(), Accept: 'text/html' },
      redirect: 'follow',
      cache: 'no-store',
    });
    if (res.status !== 200) {
      return { ok: false, detail: `preview_http_${res.status}` };
    }
    const html = await res.text();
    if (opts.needle && !html.includes(opts.needle)) {
      return { ok: false, detail: 'preview_missing_commercial_copy' };
    }
    if (opts.changes) {
      const rendered = verifyRenderedGrowthChanges(html, opts.changes);
      if (!rendered.ok) return { ok: false, detail: `preview_${rendered.detail}` };
      return { ok: true, detail: `preview_smoke_200:${rendered.detail}` };
    }
    return { ok: true, detail: 'preview_smoke_200' };
  } catch (e) {
    return { ok: false, detail: e instanceof Error ? e.message : 'preview_fetch_failed' };
  }
}

export async function smokeGrowthPreview(opts: {
  branch: string;
  sha: string;
  smokePath: string;
  needle?: string | null;
  changes?: GrowthChange[];
  timeoutMs?: number;
}): Promise<PreviewSmokeResult> {
  const timeoutMs = opts.timeoutMs ?? 210_000;
  const started = Date.now();
  let previewOrigin: string | null = null;
  let lastDetail = 'preview_unresolved';

  const first = await pollVercelPreviewForBranch({ branch: opts.branch, sha: opts.sha });
  if (first.status === 'NOT_FOUND') {
    await requestVercelPreviewDeployment({ branch: opts.branch, sha: opts.sha });
  }
  if (first.ok && first.url) previewOrigin = first.url;

  while (Date.now() - started < timeoutMs) {
    const poll = await pollVercelPreviewForBranch({ branch: opts.branch, sha: opts.sha });
    if (poll.ok && poll.url) previewOrigin = poll.url;
    if (poll.status === 'ERROR') {
      return { ok: false, preview_url: poll.url || previewOrigin, detail: poll.detail };
    }

    const ghOrigin = await githubPreviewOrigin(opts.sha);
    if (ghOrigin) previewOrigin = ghOrigin;

    if (!previewOrigin) {
      lastDetail = poll.detail || 'preview_unresolved';
      await sleep(8_000);
      continue;
    }

    const smoked = await httpSmoke({
      origin: previewOrigin,
      path: opts.smokePath,
      needle: opts.needle,
      changes: opts.changes,
    });
    lastDetail = smoked.detail;
    if (smoked.ok) {
      return {
        ok: true,
        preview_url: `${previewOrigin.replace(/\/$/, '')}${opts.smokePath}`,
        detail: smoked.detail,
      };
    }
    await sleep(8_000);
  }

  return {
    ok: false,
    preview_url: previewOrigin,
    detail: lastDetail === 'preview_smoke_200' ? 'preview_smoke_timeout' : lastDetail,
  };
}
