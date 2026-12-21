/**
 * Real preview evidence before Growth HITL.
 * Never stamp PASS from a GitHub tree URL or a dry-run host.
 */
import { pollVercelPreviewForBranch, requestVercelPreviewDeployment } from '../vercel-preview';

export type PreviewSmokeResult = {
  ok: boolean;
  preview_url: string | null;
  detail: string;
};

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function gitAliasPreview(branch: string): string {
  const slug = branch.replace(/\//g, '-').toLowerCase();
  return `https://pocket-portfolio-app-git-${slug}-abba-lawals-projects.vercel.app`;
}

function previewHeaders(): HeadersInit {
  const bypass =
    process.env.VERCEL_AUTOMATION_BYPASS_SECRET?.trim() ||
    process.env.VERCEL_PROTECTION_BYPASS?.trim();
  return bypass ? { 'x-vercel-protection-bypass': bypass } : {};
}

async function httpSmoke(opts: {
  origin: string;
  path: string;
  needle?: string | null;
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
  timeoutMs?: number;
}): Promise<PreviewSmokeResult> {
  const timeoutMs = opts.timeoutMs ?? 90_000;
  const started = Date.now();

  let previewOrigin: string | null = null;
  const first = await pollVercelPreviewForBranch({ branch: opts.branch, sha: opts.sha });
  if (first.status === 'NO_TOKEN') {
    previewOrigin = gitAliasPreview(opts.branch);
  } else if (first.ok && first.url) {
    previewOrigin = first.url;
  } else if (first.status === 'NOT_FOUND') {
    await requestVercelPreviewDeployment({ branch: opts.branch, sha: opts.sha });
  } else if (first.url) {
    previewOrigin = first.url;
  }

  while (Date.now() - started < timeoutMs) {
    if (first.status !== 'NO_TOKEN') {
      const poll = await pollVercelPreviewForBranch({ branch: opts.branch, sha: opts.sha });
      if (poll.ok && poll.url) previewOrigin = poll.url;
      if (poll.status === 'ERROR') {
        return { ok: false, preview_url: poll.url || previewOrigin, detail: poll.detail };
      }
    }
    if (!previewOrigin) previewOrigin = gitAliasPreview(opts.branch);

    const smoked = await httpSmoke({
      origin: previewOrigin,
      path: opts.smokePath,
      needle: opts.needle,
    });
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
    detail: 'preview_smoke_timeout',
  };
}
