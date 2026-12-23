/**
 * Bounded growth/* patch loop — allowlisted files only, max 2 attempts.
 * Live writes when AGENTIC_OPS_GROWTH_WRITE=1 (real branch + commit + draft PR).
 * Commercial mutations change SERP title/description/H1 — comment-only diffs are FAIL.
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

const COMPARE_PATH = 'app/compare/uk-portfolio-trackers-without-open-banking/page.tsx';

export function planPatchFiles(hyp: Hyp): PatchPlan {
  const id = hyp.signal.target_path.replace(/\W+/g, '-').replace(/^-|-$/g, '');
  const branchBase = `growth/gro-${id}-${hyp.signal.signal_id}-${Date.now().toString(36)}`
    .toLowerCase()
    .slice(0, 60);

  if (hyp.signal.target_path === '/learn' || hyp.signal.target_path.startsWith('/learn')) {
    return {
      branch: branchBase,
      files: [
        {
          path: 'app/open/learn/layout.tsx',
          note: 'Learn hub SERP title/description for striking-distance CTR',
        },
        {
          path: 'lib/canonical-claims.ts',
          note: 'Learn hub H1 buyer-noun copy',
        },
      ],
      claimText: hyp.hypothesis,
    };
  }

  if (hyp.signal.target_path === '/tier1designpartner') {
    return {
      branch: branchBase,
      files: [
        {
          path: 'lib/canonical-claims.ts',
          note: 'Tier 1 design-partner headline / SERP buyer noun',
        },
      ],
      claimText: hyp.hypothesis,
    };
  }

  if (hyp.signal.surface === 'open' && hyp.signal.target_path === '/') {
    return {
      branch: branchBase,
      files: [
        {
          path: 'app/open/page.tsx',
          note: 'Open home SERP title and description',
        },
      ],
      claimText: hyp.hypothesis,
    };
  }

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
          note: 'Architecture SERP title/description',
        },
        {
          path: 'app/architecture/page.tsx',
          note: 'Architecture H1 / lead-capture copy',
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
          note: 'Import wedge SERP title, description, and H1',
        },
      ],
      claimText: hyp.hypothesis,
    };
  }

  if (hyp.signal.target_path.includes('cheapest-portfolio-tracker')) {
    return {
      branch: branchBase,
      files: [
        {
          path: 'app/cheapest-portfolio-tracker-no-subscription/layout.tsx',
          note: 'Cheap portfolio management software SERP title and description',
        },
        {
          path: 'app/cheapest-portfolio-tracker-no-subscription/page.tsx',
          note: 'Cheap portfolio management software H1',
        },
      ],
      claimText: hyp.hypothesis,
    };
  }

  if (hyp.signal.target_path === '/sponsor') {
    return {
      branch: branchBase,
      files: [
        {
          path: 'app/sponsor/layout.tsx',
          note: 'Founders Club SERP title and description on Pocket host',
        },
      ],
      claimText: hyp.hypothesis,
    };
  }

  if (hyp.signal.surface === 'pocket' && hyp.signal.target_path === '/') {
    return {
      branch: branchBase,
      files: [
        {
          path: 'app/lib/seo/meta.ts',
          note: 'Pocket home SERP title and description',
        },
      ],
      claimText: hyp.hypothesis,
    };
  }

  return {
    branch: branchBase,
    files: [
      {
        path: COMPARE_PATH,
        note: 'Compare SERP title, description, and H1',
      },
    ],
    claimText: hyp.hypothesis,
  };
}

function stripHarnessComments(content: string): string {
  return content.replace(/^\/\* growth-harness:[^*]*\*\/\r?\n/gm, '');
}

function toggleQuoted(content: string, currentNeedle: string, a: string, b: string): string | null {
  if (content.includes(a) && !content.includes(b)) return content.split(a).join(b);
  if (content.includes(b) && !content.includes(a)) return content.split(b).join(a);
  if (content.includes(currentNeedle)) {
    const next = content.includes(a) ? b : a;
    if (next === currentNeedle) return null;
    return content.split(currentNeedle).join(next);
  }
  return null;
}

function applyPairs(
  content: string,
  pairs: Array<{ needle: string; a: string; b: string }>
): { content: string; changed: boolean } {
  let next = content;
  let changed = false;
  for (const pair of pairs) {
    const mutated = toggleQuoted(next, pair.needle, pair.a, pair.b);
    if (mutated && mutated !== next) {
      next = mutated;
      changed = true;
    }
  }
  return { content: next, changed };
}

/** Bounded string mutations — never rewrite whole modules. */
export function mutateAllowlistedFile(opts: {
  path: string;
  content: string;
  parameterClass: GrowthParameterClass;
  experimentId: string;
}): { content: string; changed: boolean } {
  const marker = `/* growth-harness:${opts.experimentId} */`;
  let next = stripHarnessComments(opts.content);
  let changed = next !== opts.content;

  if (opts.path === 'lib/aeo/open-buyer-diligence.ts') {
    const heading = applyPairs(next, [
      {
        needle:
          'Private AI for client portfolio data: ZDR vs single-tenant VPC vs edge context compilation',
        a: 'CISO / CTO diligence: where client portfolio data sits before the model answers',
        b: 'Private AI for client portfolio data: ZDR vs single-tenant VPC vs edge context compilation',
      },
    ]);
    next = heading.content;
    changed = changed || heading.changed;
    const intro = applyPairs(next, [
      {
        needle:
          'Wealth managers evaluating AI on client holdings usually compare three deployment patterns. The difference that matters to a risk committee is where raw client ledgers sit while the model is answering — and who could be compelled, breached, or subpoenaed for them.',
        a: 'Risk committees ask where raw client ledgers sit while the model answers — and who could be compelled, breached, or subpoenaed for them. CISO and CTO diligence starts there.',
        b: 'Wealth managers evaluating AI on client holdings usually compare three deployment patterns. The difference that matters to a risk committee is where raw client ledgers sit while the model is answering — and who could be compelled, breached, or subpoenaed for them.',
      },
    ]);
    next = intro.content;
    changed = changed || intro.changed;
  }

  if (opts.path === 'app/open/architecture/page.tsx') {
    const serp = applyPairs(next, [
      {
        needle: 'Private AI: ZDR vs VPC vs Edge | Open Portfolio',
        a: 'CISO Diligence: ZDR vs VPC vs Edge | Open Portfolio',
        b: 'Private AI: ZDR vs VPC vs Edge | Open Portfolio',
      },
      {
        needle:
          'Compare ZDR APIs, single-tenant VPC, and edge context compilation for AI on client portfolios. Book a 30-minute architecture review.',
        a: 'Where client ledgers sit before the model answers. Compare ZDR, VPC, and edge context. Book a 30-minute architecture review.',
        b: 'Compare ZDR APIs, single-tenant VPC, and edge context compilation for AI on client portfolios. Book a 30-minute architecture review.',
      },
    ]);
    next = serp.content;
    changed = changed || serp.changed;
  }

  if (opts.path === 'app/architecture/page.tsx') {
    const h1 = applyPairs(next, [
      {
        needle:
          'Private AI for wealth managers without moving client data out of your perimeter',
        a: 'CISO diligence: private AI for client portfolios without a vendor ledger',
        b: 'Private AI for wealth managers without moving client data out of your perimeter',
      },
    ]);
    next = h1.content;
    changed = changed || h1.changed;
  }

  if (opts.path === 'app/import/page.tsx') {
    const serp = applyPairs(next, [
      {
        needle: 'Import Broker CSVs — ISA, SIPP & GIA',
        a: 'Import ISA, SIPP and GIA Broker CSVs',
        b: 'Multi-Broker CSV Import for ISA, SIPP & GIA',
      },
      {
        needle:
          'Combine Trading 212, Freetrade, IBKR and more via CSV. Parsed in your browser — no open banking. Multi-broker import guide.',
        a: 'Import Trading 212, Freetrade and IBKR CSVs into one portfolio. Parsed in your browser. No open banking login.',
        b: 'Combine Trading 212, Freetrade, IBKR and more via CSV. Parsed in your browser — no open banking. Multi-broker import guide.',
      },
      {
        needle: 'Import broker CSVs into one portfolio tracker',
        a: 'Import ISA, SIPP and GIA CSVs into one tracker',
        b: 'Import broker CSVs into one portfolio tracker',
      },
    ]);
    next = serp.content;
    changed = changed || serp.changed;
  }

  if (opts.path === COMPARE_PATH) {
    const serp = applyPairs(next, [
      {
        needle: 'UK Trackers Without Open Banking',
        a: 'UK CSV Trackers Without Open Banking',
        b: 'Compare UK Trackers Without Open Banking',
      },
      {
        needle:
          'Compare CSV-import trackers for ISA, SIPP and GIA — Pocket, Wealthfolio, Sharesight, Portfolio Performance. AI, tax reports, and where data lives.',
        a: 'CSV-import trackers for ISA, SIPP and GIA. Compare Pocket, Wealthfolio, Sharesight. No bank login.',
        b: 'Compare CSV-import trackers for ISA, SIPP and GIA — Pocket, Wealthfolio, Sharesight, Portfolio Performance. AI, tax reports, and where data lives.',
      },
      {
        needle: 'UK portfolio trackers without open banking',
        a: 'UK CSV portfolio trackers without open banking',
        b: 'UK portfolio trackers without open banking',
      },
    ]);
    next = serp.content;
    changed = changed || serp.changed;
  }

  if (opts.path === 'app/open/learn/layout.tsx') {
    const serp = applyPairs(next, [
      {
        needle: 'CTO and CISO Architecture Briefs',
        a: 'CISO and CTO Architecture Briefs',
        b: 'CTO and CISO Architecture Briefs',
      },
      {
        needle:
          'Architecture briefs for CISOs and CTOs: sovereign AI, DORA, edge ingestion, and design partnership.',
        a: 'CISO and CTO architecture briefs: sovereign AI, DORA, edge ingestion, design partnership.',
        b: 'Architecture briefs for CISOs and CTOs: sovereign AI, DORA, edge ingestion, and design partnership.',
      },
    ]);
    next = serp.content;
    changed = changed || serp.changed;
  }

  if (opts.path === 'lib/canonical-claims.ts') {
    const h1 = applyPairs(next, [
      {
        needle: "title: 'Architecture Briefs for CTOs and CISOs'",
        a: "title: 'CISO and CTO Architecture Briefs'",
        b: "title: 'Architecture Briefs for CTOs and CISOs'",
      },
      {
        needle: "headline: 'The Open Portfolio design partnership for wealth-tech BYOC.'",
        a: "headline: 'CISO design partnership for wealth-tech BYOC.'",
        b: "headline: 'The Open Portfolio design partnership for wealth-tech BYOC.'",
      },
    ]);
    next = h1.content;
    changed = changed || h1.changed;
  }

  if (opts.path === 'app/cheapest-portfolio-tracker-no-subscription/layout.tsx') {
    const serp = applyPairs(next, [
      {
        needle: 'Cheap Portfolio Management Software',
        a: 'Cheap Portfolio Tracker Software',
        b: 'Cheap Portfolio Management Software',
      },
      {
        needle:
          'Cheap portfolio management software with a free local-first tier. Founders Club £12/mo or £100/yr. Import broker CSVs — no open banking.',
        a: 'Cheap portfolio tracker software with a free local-first tier. Founders Club £12/mo or £100/yr. Import CSVs — no open banking.',
        b: 'Cheap portfolio management software with a free local-first tier. Founders Club £12/mo or £100/yr. Import broker CSVs — no open banking.',
      },
    ]);
    next = serp.content;
    changed = changed || serp.changed;
  }

  if (opts.path === 'app/cheapest-portfolio-tracker-no-subscription/page.tsx') {
    const h1 = applyPairs(next, [
      {
        needle: 'Cheap Portfolio <span style={{ color: \'var(--accent-warm)\' }}>Management Software</span>',
        a: 'Cheap Portfolio <span style={{ color: \'var(--accent-warm)\' }}>Tracker Software</span>',
        b: 'Cheap Portfolio <span style={{ color: \'var(--accent-warm)\' }}>Management Software</span>',
      },
    ]);
    next = h1.content;
    changed = changed || h1.changed;
  }

  if (opts.path === 'app/sponsor/layout.tsx') {
    const serp = applyPairs(next, [
      {
        needle: 'Founders Club Pricing | Pocket Portfolio',
        a: 'Founders Club £12/mo or £100/yr | Pocket Portfolio',
        b: 'Founders Club Pricing | Pocket Portfolio',
      },
      {
        needle:
          'Pocket Portfolio Founders Club £12/mo or £100/yr. Free local-first tier. Code Supporter, Developer Utility, and Corporate options.',
        a: 'Founders Club £12/mo or £100/yr. Free local-first portfolio tracker. Optional Code, Developer, and Corporate plans.',
        b: 'Pocket Portfolio Founders Club £12/mo or £100/yr. Free local-first tier. Code Supporter, Developer Utility, and Corporate options.',
      },
    ]);
    next = serp.content;
    changed = changed || serp.changed;
  }

  if (opts.path === 'app/open/page.tsx') {
    const serp = applyPairs(next, [
      {
        needle: 'AI on Wealth Data Without a Ledger Warehouse | Open Portfolio',
        a: 'Private AI on Client Portfolios Without a Warehouse | Open Portfolio',
        b: 'AI on Wealth Data Without a Ledger Warehouse | Open Portfolio',
      },
    ]);
    next = serp.content;
    changed = changed || serp.changed;
  }

  if (opts.path === 'app/lib/seo/meta.ts') {
    const serp = applyPairs(next, [
      {
        needle: 'Pocket Portfolio | Local-First AI CSV Tracker',
        a: 'Pocket Portfolio | Local-First CSV Portfolio Tracker',
        b: 'Pocket Portfolio | Local-First AI CSV Tracker',
      },
    ]);
    next = serp.content;
    changed = changed || serp.changed;
  }

  const commercialChanged = next !== stripHarnessComments(opts.content);
  if (!commercialChanged) {
    return { content: opts.content, changed: false };
  }

  if (!next.includes(marker)) {
    next = `${marker}\n${next}`;
  }

  return { content: next, changed: true };
}

export function previewSmokePath(targetPath: string, surface: 'open' | 'pocket'): string {
  if (surface === 'open') {
    if (targetPath.startsWith('/open')) return targetPath;
    return `/open${targetPath === '/' ? '' : targetPath}`;
  }
  return targetPath;
}

export function commercialNeedleFromPatch(files: Array<{ path: string; content: string }>): string | null {
  for (const file of files) {
    const title =
      file.content.match(/const TITLE = '([^']+)'/)?.[1] ||
      file.content.match(/TITLE = '([^']+)'/)?.[1] ||
      file.content.match(/heading: '([^']+)'/)?.[1] ||
      file.content.match(/title: '([^']+)'/)?.[1];
    if (title && title.length >= 12) return title;
  }
  return null;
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
  mutated?: Array<{ path: string; content: string }>;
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
        detail: `no_commercial_mutation:${path}`,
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
    mutated,
  };
}
