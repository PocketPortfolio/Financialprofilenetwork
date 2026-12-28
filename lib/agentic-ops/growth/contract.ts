/**
 * Binds each Growth hypothesis to the exact rendered fields it may change.
 * Variants move forward only; exhausted fields are never toggled back.
 */
import { targetForPath } from './cco-targets';
import type {
  GrowthChange,
  GrowthElement,
  GrowthExperimentState,
  GrowthSurface,
} from './types';

interface FieldDef {
  id: string;
  file: string;
  element: GrowthElement;
  label: string;
  /** Three capture groups: prefix, value, suffix. */
  locator: string;
  occurrences?: number;
  variants: string[];
  titleSuffix?: string;
}

const COMPARE = 'app/compare/uk-portfolio-trackers-without-open-banking/page.tsx';
const CHEAP = 'app/cheapest-portfolio-tracker-no-subscription';

function q(prefix: string): string {
  return `(${prefix}\\s*')([^'\\r\\n]*)(')`;
}

const H1 = String.raw`(<h1\b[^>]*>\s*)([\s\S]*?)(\s*</h1>)`;
const POCKET = ' | Pocket Portfolio';

function field(
  id: string,
  file: string,
  element: GrowthElement,
  label: string,
  locator: string,
  variants: string[],
  extra?: Pick<FieldDef, 'occurrences' | 'titleSuffix'>,
): FieldDef {
  return { id, file, element, label, locator, variants, ...extra };
}

const FIELDS: FieldDef[] = [
  field('open_home_title', 'app/open/page.tsx', 'title', 'Search title', q('const OPEN_HOME_TITLE ='), [
    'AI on Wealth Data Without a Ledger Warehouse | Open Portfolio',
    'Private AI on Client Portfolios Without a Warehouse | Open Portfolio',
    'Use AI on Client Portfolios While Keeping Your Data | Open Portfolio',
    'AI for Wealth Platforms Using Your Existing Data | Open Portfolio',
    'Private AI for Wealth Platforms and Client Portfolios | Open Portfolio',
  ]),
  field('open_home_description', 'app/open/page.tsx', 'description', 'Search description', q('const OPEN_HOME_DESCRIPTION ='), [
    'Keep IdP and client storage. Edge ingestion builds a small approved summary for the model — book a 30-minute architecture review.',
    'Keep your login and client data where they are. The AI model receives a small approved summary — book a 30-minute architecture review.',
    'Use AI with client portfolios without moving your client records. See how approved summaries work in a 30-minute architecture review.',
    'Keep control of client portfolio data while adding AI to your wealth platform. Book a 30-minute architecture review.',
  ]),
  field('open_home_h1', 'lib/canonical-claims.ts', 'h1', 'Visible main heading (H1)', q('\\bheroTitle:'), [
    'Run AI over wealth data without building another client-ledger warehouse.',
    'Use AI on client portfolios while keeping your client data where it is.',
    'Add AI to your wealth platform without copying client records to another vendor.',
    'Ask AI about client portfolios and keep control of the underlying data.',
  ]),
  field('open_home_cta', 'lib/canonical-claims.ts', 'cta', 'Visible contact button', q('\\bheroCta:'), [
    'Book a diligence call',
    'Book a 30-minute architecture review',
    'Talk to us about your client data',
    'Arrange a 30-minute review',
  ]),

  field('arch_title', 'app/open/architecture/page.tsx', 'title', 'Search title', q('const TITLE ='), [
    'Private AI: ZDR vs VPC vs Edge | Open Portfolio',
    'CISO Diligence: ZDR vs VPC vs Edge | Open Portfolio',
    'Where Client Data Goes: ZDR, VPC and Edge AI | Open Portfolio',
    'Private AI Architecture for Wealth Platforms | Open Portfolio',
    'CISO and CTO Guide to Private Portfolio AI | Open Portfolio',
  ]),
  field('arch_description', 'app/open/architecture/page.tsx', 'description', 'Search description', q('const DESCRIPTION ='), [
    'Compare ZDR APIs, single-tenant VPC, and edge context compilation for AI on client portfolios. Book a 30-minute architecture review.',
    'Where client ledgers sit before the model answers. Compare ZDR, VPC, and edge context. Book a 30-minute architecture review.',
    'See what reaches the AI model under ZDR, single-tenant VPC, and edge context compilation. Book a 30-minute architecture review.',
    'Review data custody, retention, and model access for AI on client portfolios. Book a 30-minute architecture review.',
    'Compare private AI deployment options for wealth platforms and the questions to ask before approval. Book an architecture review.',
  ]),
  field('arch_h1', 'app/architecture/page.tsx', 'h1', 'Visible main heading (H1)', H1, [
    'Private AI for wealth managers without moving client data out of your perimeter',
    'CISO diligence: private AI for client portfolios without a vendor ledger',
    'How private AI works when wealth managers keep their client data',
    'Private AI for client portfolios: compare where your data goes',
    'Review private AI for client portfolios before it reaches your systems',
  ]),
  field('arch_h2', 'lib/aeo/open-buyer-diligence.ts', 'h2', 'Visible diligence heading (H2)', q('export const OPEN_BUYER_DILIGENCE = \\{\\s*heading:'), [
    'Private AI for client portfolio data: ZDR vs single-tenant VPC vs edge context compilation',
    'CISO / CTO diligence: where client portfolio data sits before the model answers',
    'Compare what each AI deployment sends to the model',
    'CISO and CTO comparison of client data access across AI deployments',
    'Where client portfolio data is stored, processed, and shared',
  ]),
  field('arch_intro', 'lib/aeo/open-buyer-diligence.ts', 'body', 'Visible diligence introduction', q('\\n\\s*intro:'), [
    'Wealth managers evaluating AI on client holdings usually compare three deployment patterns. The difference that matters to a risk committee is where raw client ledgers sit while the model is answering — and who could be compelled, breached, or subpoenaed for them.',
    'Risk committees ask where raw client ledgers sit while the model answers — and who could be compelled, breached, or subpoenaed for them. CISO and CTO diligence starts there.',
    'Before approving AI on client holdings, risk committees need to know which data reaches the model, where it is retained, and who can access it.',
    'Wealth managers can compare three AI deployment patterns by looking at data custody, retention, and the information each request sends to the model.',
    'Each deployment pattern gives the model and its operator different access to client portfolio data. The comparison below sets out those differences.',
  ]),

  field('learn_title', 'app/open/learn/layout.tsx', 'title', 'Search title',
    String.raw`(title:\s*(?:\{\s*absolute:\s*)?\`)([^\`|]+?)( \| \$\{\s*SURFACE_ORG\.open\.name\s*\}\`)`, [
      'CTO and CISO Architecture Briefs',
      'CISO and CTO Architecture Briefs',
      'Private AI Architecture Briefs for Wealth Platforms',
      'Sovereign AI Briefs for CTOs and CISOs',
    ], { occurrences: 2, titleSuffix: ' | Open Portfolio' }),
  field('learn_description', 'app/open/learn/layout.tsx', 'description', 'Search description', q('\\n\\s*description:'), [
    'Architecture briefs for CISOs and CTOs: sovereign AI, DORA, edge ingestion, and design partnership.',
    'CISO and CTO architecture briefs: sovereign AI, DORA, edge ingestion, design partnership.',
    'Read practical briefs for CISOs and CTOs on private AI, data custody, DORA, and edge ingestion for wealth platforms.',
    'Explore how wealth platforms can use AI while retaining client data. Briefs cover sovereign AI, DORA, and edge ingestion.',
  ]),
  field('learn_h1', 'lib/canonical-claims.ts', 'h1', 'Visible main heading (H1)', q('export const OPEN_LEARN_HUB_COPY = \\{\\s*title:'), [
    'Architecture Briefs for CTOs and CISOs',
    'CISO and CTO Architecture Briefs',
    'Private AI Architecture Briefs for CTOs and CISOs',
    'Architecture Briefs on Private AI for Wealth Platforms',
  ]),

  field('import_title', 'app/import/page.tsx', 'title', 'Search title', q('const TITLE ='), [
    'Import Broker CSVs — ISA, SIPP & GIA',
    'Import ISA, SIPP and GIA Broker CSVs',
    'Multi-Broker CSV Import for ISA, SIPP & GIA',
    'Combine Broker CSV Exports in Your Browser',
  ], { titleSuffix: POCKET }),
  field('import_description', 'app/import/page.tsx', 'description', 'Search description', q('const DESCRIPTION ='), [
    'Combine Trading 212, Freetrade, IBKR and more via CSV. Parsed in your browser — no open banking. Multi-broker import guide.',
    'Import Trading 212, Freetrade and IBKR CSVs into one portfolio. Parsed in your browser. No open banking login.',
    'Bring ISA, SIPP and GIA holdings from several brokers into one tracker using CSV files. Files are parsed in your browser.',
    'Follow the guide to import broker CSV exports for ISA, SIPP and GIA accounts without connecting your bank.',
  ]),
  field('import_h1', 'app/import/page.tsx', 'h1', 'Visible main heading (H1)', H1, [
    'Import broker CSVs into one portfolio tracker',
    'Import ISA, SIPP and GIA CSVs into one tracker',
    'Combine all your broker CSV exports in one portfolio',
    'Import your broker history without connecting a bank',
  ]),

  field('compare_title', COMPARE, 'title', 'Search title', q('const TITLE ='), [
    'UK Trackers Without Open Banking',
    'UK CSV Trackers Without Open Banking',
    'Compare UK Trackers Without Open Banking',
    'UK Portfolio Tracker Comparison for CSV Imports',
  ], { titleSuffix: POCKET }),
  field('compare_description', COMPARE, 'description', 'Search description', q('const DESCRIPTION ='), [
    'Compare CSV-import trackers for ISA, SIPP and GIA — Pocket, Wealthfolio, Sharesight, Portfolio Performance. AI, tax reports, and where data lives.',
    'CSV-import trackers for ISA, SIPP and GIA. Compare Pocket, Wealthfolio, Sharesight. No bank login.',
    'Compare UK portfolio trackers that import broker CSVs. See how Pocket, Wealthfolio, Sharesight and Portfolio Performance store your data.',
    'Choose a UK portfolio tracker for ISA, SIPP and GIA accounts. Compare CSV imports, AI features, tax reports and data storage.',
  ]),
  field('compare_h1', COMPARE, 'h1', 'Visible main heading (H1)',
    String.raw`(breadcrumb="UK trackers without open banking"\s+title=")([^"]*)(")`, [
      'UK portfolio trackers without open banking',
      'UK CSV portfolio trackers without open banking',
      'Compare UK portfolio trackers that use broker CSV files',
      'UK portfolio trackers you can use without a bank connection',
    ]),

  field('cheap_title', `${CHEAP}/layout.tsx`, 'title', 'Search title', q('const TITLE ='), [
    'Cheap Portfolio Management Software',
    'Cheap Portfolio Tracker Software',
    'Affordable Portfolio Management Software',
    'Low-Cost Portfolio Management Software',
  ], { titleSuffix: POCKET }),
  field('cheap_description', `${CHEAP}/layout.tsx`, 'description', 'Search description', q('const DESCRIPTION ='), [
    'Cheap portfolio management software with a free local-first tier. Founders Club £12/mo or £100/yr. Import broker CSVs — no open banking.',
    'Cheap portfolio tracker software with a free local-first tier. Founders Club £12/mo or £100/yr. Import CSVs — no open banking.',
    'Manage your portfolio for free with a local-first tracker, or join Founders Club for £12/mo or £100/yr. Import broker CSVs.',
    'Affordable portfolio management with free local-first tracking and CSV imports. Founders Club costs £12/mo or £100/yr.',
  ]),
  field('cheap_h1', `${CHEAP}/page.tsx`, 'h1', 'Visible main heading (H1)', H1, [
    "Cheap Portfolio <span style={{ color: 'var(--accent-warm)' }}>Management Software</span>",
    "Cheap Portfolio <span style={{ color: 'var(--accent-warm)' }}>Tracker Software</span>",
    "Affordable Portfolio <span style={{ color: 'var(--accent-warm)' }}>Management Software</span>",
    "Low-Cost Portfolio <span style={{ color: 'var(--accent-warm)' }}>Management Software</span>",
  ]),

  field('sponsor_title', 'app/sponsor/layout.tsx', 'title', 'Search title', q('title:\\s*\\{\\s*absolute:'), [
    'Founders Club Pricing | Pocket Portfolio',
    'Founders Club £12/mo or £100/yr | Pocket Portfolio',
    'Pocket Portfolio Pricing — Free and Founders Club',
    'Join Founders Club — Monthly and Annual Pricing | Pocket Portfolio',
  ]),
  field('sponsor_description', 'app/sponsor/layout.tsx', 'description', 'Search description', q('\\n\\s*description:'), [
    'Pocket Portfolio Founders Club £12/mo or £100/yr. Free local-first tier. Code Supporter, Developer Utility, and Corporate options.',
    'Founders Club £12/mo or £100/yr. Free local-first portfolio tracker. Optional Code, Developer, and Corporate plans.',
    'Compare Pocket Portfolio plans. Start with the free local-first tier or choose Founders Club at £12/mo or £100/yr.',
    'See Pocket Portfolio pricing for individuals and companies. Founders Club is £12/mo or £100/yr, with a free local-first tier.',
  ]),

  field('pocket_home_title', 'app/lib/seo/meta.ts', 'title', 'Search title', q('// SERP title budget[^\\n]*\\n\\s*title:'), [
    'Pocket Portfolio | Local-First AI CSV Tracker',
    'Pocket Portfolio | Local-First CSV Portfolio Tracker',
    'Pocket Portfolio | Private Portfolio Tracker with AI',
    'Pocket Portfolio | Track Broker Portfolios in Your Browser',
  ]),
  field('pocket_home_description', 'app/lib/seo/meta.ts', 'description', 'Search description', q('// Bing/Google snippet budget[^\\n]*\\n\\s*description:'), [
    'Local-first portfolio tracker with Pocket Analyst. Import broker CSVs in your browser — ISA, SIPP, GIA — no open banking.',
    'Track ISA, SIPP and GIA investments in your browser. Import broker CSVs and ask Pocket Analyst about your portfolio — no open banking.',
    'A private portfolio tracker for UK investors. Combine broker CSV imports and use Pocket Analyst without connecting your bank.',
    'Import your broker CSVs and understand your portfolio with Pocket Analyst. Your portfolio stays local-first, with no open banking.',
  ]),
];

const FIELD_MAP = new Map(FIELDS.map((f) => [f.id, f]));

export interface GrowthContract {
  surface: GrowthSurface;
  target_path: string;
  parameter_class: string;
  fields: FieldDef[];
  files: string[];
  hypothesis: string;
}

const PAGE_NAMES: Record<string, string> = {
  'open:/': 'Open home',
  'open:/architecture': 'Open architecture',
  'open:/learn': 'Open learn hub',
  'pocket:/': 'Pocket home',
  'pocket:/import': 'Pocket import',
  'pocket:/sponsor': 'Pocket Founders Club',
  'pocket:/cheapest-portfolio-tracker-no-subscription': 'Pocket affordable portfolio software',
  'pocket:/compare/uk-portfolio-trackers-without-open-banking': 'Pocket UK comparison',
};

const CONTRACTS: Record<string, Record<string, string[]>> = {
  'open:/': {
    meta_jsonld_hygiene: ['open_home_title', 'open_home_description'],
    buyer_noun_h2: ['open_home_h1', 'open_home_cta'],
  },
  'open:/architecture': {
    meta_jsonld_hygiene: ['arch_title', 'arch_description'],
    buyer_noun_h2: ['arch_h2', 'arch_h1'],
    ssr_comparison_table_and_cta_copy: ['arch_h2', 'arch_intro'],
  },
  'open:/learn': {
    meta_jsonld_hygiene: ['learn_title', 'learn_description'],
    buyer_noun_h2: ['learn_h1'],
  },
  // /tier1designpartner redirects to /architecture in production.
  'pocket:/import': {
    meta_jsonld_hygiene: ['import_title', 'import_description'],
    broker_fact_injection: ['import_title', 'import_description', 'import_h1'],
    import_wedge_cta: ['import_title', 'import_description', 'import_h1'],
  },
  'pocket:/compare/uk-portfolio-trackers-without-open-banking': {
    meta_jsonld_hygiene: ['compare_title', 'compare_description'],
    ssr_comparison_table_and_cta_copy: ['compare_title', 'compare_description', 'compare_h1'],
  },
  'pocket:/cheapest-portfolio-tracker-no-subscription': {
    meta_jsonld_hygiene: ['cheap_title', 'cheap_description'],
    buyer_noun_h2: ['cheap_h1'],
  },
  'pocket:/sponsor': {
    meta_jsonld_hygiene: ['sponsor_title', 'sponsor_description'],
  },
  'pocket:/': {
    meta_jsonld_hygiene: ['pocket_home_title', 'pocket_home_description'],
  },
};

// Anchor descriptions that share a generic key with later metadata.
for (const [id, anchor] of [
  ['learn_description', 'export const metadata: Metadata = \\{\\s*title:[^\\n]*\\n\\s*description:'],
  ['sponsor_description', 'export const metadata: Metadata = \\{\\s*title:[^\\n]*\\n\\s*description:'],
] as const) {
  const f = FIELD_MAP.get(id);
  if (f) f.locator = q(anchor);
}

export function getGrowthContract(
  surface: GrowthSurface,
  targetPath: string,
  parameterClass: string,
): GrowthContract | null {
  const key = `${surface}:${targetPath}`;
  const ids = CONTRACTS[key]?.[parameterClass];
  if (!ids) return null;
  const fields = ids.map((id) => FIELD_MAP.get(id)!);
  const labels = fields.map((f) => f.label.charAt(0).toLowerCase() + f.label.slice(1));
  const list =
    labels.length === 1
      ? labels[0]
      : `${labels.slice(0, -1).join(', ')} and ${labels[labels.length - 1]}`;
  const outcome =
    surface === 'open'
      ? 'increase qualified architecture-review leads'
      : targetPath === '/sponsor'
        ? 'increase Founders Club conversions'
        : 'increase visits and portfolio imports';
  return {
    surface,
    target_path: targetPath,
    parameter_class: parameterClass,
    fields,
    files: [...new Set(fields.map((f) => f.file))],
    hypothesis: `Changing the ${list} on the ${PAGE_NAMES[key]} page will ${outcome}.`,
  };
}

export function resolveGrowthContract(
  surface: GrowthSurface,
  targetPath: string,
  preferredClass: string,
): GrowthContract | null {
  const exact = getGrowthContract(surface, targetPath, preferredClass);
  if (exact) return exact;
  return getGrowthContract(surface, targetPath, 'meta_jsonld_hygiene');
}

export function listGrowthContracts(): GrowthContract[] {
  const out: GrowthContract[] = [];
  for (const [key, classes] of Object.entries(CONTRACTS)) {
    const split = key.indexOf(':');
    const surface = key.slice(0, split) as GrowthSurface;
    const path = key.slice(split + 1);
    for (const cls of Object.keys(classes)) {
      const c = getGrowthContract(surface, path, cls);
      if (c) out.push(c);
    }
  }
  return out;
}

export function canonicalGrowthUrl(surface: GrowthSurface, path: string): string | null {
  return targetForPath(path, surface)?.target_url ?? null;
}

function renderValue(f: FieldDef, source: string): string {
  const text = source.replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
  return `${text}${f.titleSuffix || ''}`;
}

export function growthFieldVariants(id: string): string[] {
  const f = FIELD_MAP.get(id);
  return f ? f.variants.map((v) => renderValue(f, v)) : [];
}

function locate(f: FieldDef, content: string): Array<{ start: number; end: number; value: string }> {
  const matches = [...content.matchAll(new RegExp(f.locator, 'g'))];
  return matches.map((m) => {
    const start = (m.index ?? 0) + m[1].length;
    return { start, end: start + m[2].length, value: m[2] };
  });
}

function readField(f: FieldDef, content: string): { ok: true; value: string } | { ok: false; detail: string } {
  const found = locate(f, content);
  const expected = f.occurrences ?? 1;
  if (found.length !== expected) {
    return { ok: false, detail: `field_location:${f.id}:${found.length}_matches` };
  }
  const value = found[0].value;
  if (found.some((m) => m.value !== value)) {
    return { ok: false, detail: `field_inconsistent:${f.id}` };
  }
  if (!f.variants.includes(value)) {
    return { ok: false, detail: `field_unrecognized_content:${f.id}` };
  }
  return { ok: true, value };
}

function replaceField(f: FieldDef, content: string, value: string): string {
  let next = content;
  const found = locate(f, content);
  for (const m of [...found].reverse()) {
    next = next.slice(0, m.start) + value + next.slice(m.end);
  }
  return next;
}

function stripMarkers(content: string): string {
  return content.replace(/^\/\* growth-harness:[^*]*\*\/\r?\n/gm, '');
}

function mark(content: string, experimentId: string): string {
  return `/* growth-harness:${experimentId} */\n${stripMarkers(content)}`;
}

export type PreparedGrowthPatch =
  | {
      ok: true;
      detail: string;
      changes: GrowthChange[];
      files: Array<{ path: string; content: string }>;
    }
  | { ok: false; detail: string; exhausted?: boolean };

export function prepareGrowthPatch(opts: {
  contract: GrowthContract;
  base: Record<string, string>;
  experimentId: string;
}): PreparedGrowthPatch {
  const { contract, base, experimentId } = opts;
  const next: Record<string, string> = {};
  const changes: GrowthChange[] = [];

  for (const file of contract.files) {
    if (typeof base[file] !== 'string') return { ok: false, detail: `file_missing:${file}` };
    next[file] = stripMarkers(base[file]);
  }

  for (const f of contract.fields) {
    const current = readField(f, next[f.file]);
    if (!current.ok) return current;
    const index = f.variants.indexOf(current.value);
    const after = f.variants[index + 1];
    if (after === undefined) {
      return { ok: false, detail: `variants_exhausted:${f.id}`, exhausted: true };
    }
    next[f.file] = replaceField(f, next[f.file], after);
    changes.push({
      field_id: f.id,
      file: f.file,
      element: f.element,
      label: f.label,
      before: renderValue(f, current.value),
      after: renderValue(f, after),
      source_before: current.value,
      source_after: after,
    });
  }

  return {
    ok: true,
    detail: 'contract_patch_prepared',
    changes,
    files: contract.files.map((path) => ({ path, content: mark(next[path], experimentId) })),
  };
}

type ContractState = Pick<
  GrowthExperimentState,
  'surface' | 'target_path' | 'target_url' | 'parameter_class' | 'hypothesis' | 'changes' | 'experiment_id'
>;

/** Verify that the recorded changes are exactly the fields promised by the hypothesis. */
export function verifyGrowthAlignment(
  state: ContractState,
): { ok: boolean; detail: string } {
  const contract = getGrowthContract(state.surface, state.target_path, state.parameter_class);
  if (!contract) return { ok: false, detail: 'no_contract_for_hypothesis' };
  if (state.hypothesis !== contract.hypothesis) {
    return { ok: false, detail: 'hypothesis_contract_mismatch' };
  }
  if (state.target_url !== canonicalGrowthUrl(state.surface, state.target_path)) {
    return { ok: false, detail: 'target_url_mismatch' };
  }
  const changes = state.changes || [];
  if (!changes.length || changes.length !== contract.fields.length) {
    return { ok: false, detail: `change_count_mismatch:${changes.length}/${contract.fields.length}` };
  }
  for (let i = 0; i < contract.fields.length; i++) {
    const f = contract.fields[i];
    const c = changes[i];
    if (c.field_id !== f.id || c.file !== f.file || c.element !== f.element) {
      return { ok: false, detail: `hypothesis_field_mismatch:${f.id}` };
    }
    const index = f.variants.indexOf(c.source_before);
    if (
      index < 0 ||
      f.variants[index + 1] !== c.source_after ||
      c.before !== renderValue(f, c.source_before) ||
      c.after !== renderValue(f, c.source_after) ||
      c.before === c.after
    ) {
      return { ok: false, detail: `invalid_forward_change:${f.id}` };
    }
    if (f.element === 'title' && c.after.length > 70) {
      return { ok: false, detail: `title_too_long:${f.id}:${c.after.length}` };
    }
    if (f.element === 'description' && c.after.length > 160) {
      return { ok: false, detail: `description_too_long:${f.id}:${c.after.length}` };
    }
  }
  return { ok: true, detail: `${changes.length}_changes_match_hypothesis` };
}

/** Reconstruct the entire expected file content; any unrelated edit fails. */
export function verifyGrowthFiles(
  state: ContractState,
  base: Record<string, string>,
  patched: Record<string, string>,
): { ok: boolean; detail: string } {
  const aligned = verifyGrowthAlignment(state);
  if (!aligned.ok) return aligned;
  const contract = getGrowthContract(state.surface, state.target_path, state.parameter_class)!;
  const expected = prepareGrowthPatch({ contract, base, experimentId: state.experiment_id });
  if (!expected.ok) return { ok: false, detail: expected.detail };
  if (JSON.stringify(expected.changes) !== JSON.stringify(state.changes)) {
    // Firestore may reorder map keys; compare field by field.
    const same =
      expected.changes.length === (state.changes || []).length &&
      expected.changes.every((c, i) => {
        const s = state.changes![i];
        return (Object.keys(c) as Array<keyof GrowthChange>).every((k) => c[k] === s[k]);
      });
    if (!same) return { ok: false, detail: 'recorded_changes_differ_from_source' };
  }
  const actualPaths = Object.keys(patched).sort();
  if (actualPaths.join('|') !== [...contract.files].sort().join('|')) {
    return { ok: false, detail: `changed_files_mismatch:${actualPaths.join(',')}` };
  }
  for (const file of expected.files) {
    if (patched[file.path] !== file.content) {
      return { ok: false, detail: `unexpected_file_content:${file.path}` };
    }
  }
  return { ok: true, detail: 'exact_contract_diff_verified' };
}

/** Compatibility helper for single-file mutation tests. */
export function mutateContractFile(opts: {
  path: string;
  content: string;
  parameterClass: string;
  experimentId: string;
}): { content: string; changed: boolean } {
  const contract = listGrowthContracts().find(
    (c) => c.parameter_class === opts.parameterClass && c.files.includes(opts.path),
  );
  if (!contract) return { content: opts.content, changed: false };
  const sub = {
    ...contract,
    fields: contract.fields.filter((f) => f.file === opts.path),
    files: [opts.path],
  };
  const prepared = prepareGrowthPatch({
    contract: sub,
    base: { [opts.path]: opts.content },
    experimentId: opts.experimentId,
  });
  if (!prepared.ok) return { content: opts.content, changed: false };
  return { content: prepared.files[0].content, changed: true };
}

function decodeHtml(s: string): string {
  return s
    .replace(/&#x([0-9a-f]+);/gi, (_, h: string) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d: string) => String.fromCodePoint(Number(d)))
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&');
}

function textOf(html: string): string {
  return decodeHtml(html.replace(/<!--[\s\S]*?-->/g, '').replace(/<[^>]+>/g, ''))
    .replace(/\s+/g, ' ')
    .trim();
}

function elements(html: string, tag: string): string[] {
  return [...html.matchAll(new RegExp(`<${tag}\\b[^>]*>([\\s\\S]*?)<\\/${tag}>`, 'gi'))].map((m) =>
    textOf(m[1]),
  );
}

/** Check each change in the HTML element where a visitor or search engine sees it. */
export function verifyRenderedGrowthChanges(
  html: string,
  changes: GrowthChange[] | undefined,
): { ok: boolean; detail: string } {
  if (!changes?.length) return { ok: false, detail: 'no_recorded_changes' };
  const withoutScripts = html.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, '');
  const missing: string[] = [];

  for (const c of changes) {
    let values: string[];
    if (c.element === 'title') {
      values = elements(withoutScripts, 'title');
    } else if (c.element === 'description') {
      values = [...withoutScripts.matchAll(/<meta\b[^>]*>/gi)]
        .map((m) => m[0])
        .filter((tag) => /\bname\s*=\s*["']description["']/i.test(tag))
        .map((tag) => decodeHtml(tag.match(/\bcontent\s*=\s*"([^"]*)"/i)?.[1] ?? ''));
    } else if (c.element === 'h1' || c.element === 'h2') {
      values = elements(withoutScripts, c.element);
    } else if (c.element === 'cta') {
      values = [...elements(withoutScripts, 'a'), ...elements(withoutScripts, 'button')];
    } else {
      values = [textOf(withoutScripts)];
    }

    const found =
      c.element === 'body'
        ? values.some((v) => v.includes(c.after))
        : values.some((v) => v === c.after);
    if (!found) missing.push(c.field_id);
  }
  return missing.length
    ? { ok: false, detail: `rendered_change_missing:${missing.join(',')}` }
    : { ok: true, detail: `${changes.length}_rendered_changes_verified` };
}
