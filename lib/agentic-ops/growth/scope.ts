/**
 * Allowed Parameter Registry — growth/* diffs only.
 * Denylist paths are automatic pre-flight FAIL.
 */

const DENY_EXACT = new Set([
  'middleware.ts',
  'firebase/firestore.rules',
  'firestore.rules',
]);

const DENY_PREFIXES = [
  'app/api/',
  'lib/auth',
  'lib/billing',
  'lib/stripe',
  'packages/importer',
  '@pocket-portfolio/importer',
];

const DENY_SUBSTRINGS = [
  'firebase/firestore.rules',
  'middleware.ts',
];

/** Narrow IndexNow exception under app/api */
const ALLOW_API_EXCEPTIONS = [
  'app/api/indexnow',
  'app/api/cron/indexnow',
];

const ALLOW_PREFIXES = [
  'app/architecture/',
  'app/open/architecture/',
  'app/open/learn/',
  'app/open/page.tsx',
  'app/open/tier1designpartner/',
  'app/import/',
  'app/compare/',
  'app/sponsor/',
  'app/cheapest-portfolio-tracker-no-subscription/',
  'app/lib/seo/meta.ts',
  'app/components/open/',
  'app/components/learn/',
  'lib/aeo/',
  'lib/canonical-claims.ts',
  'lib/llms-feed.ts',
  'public/',
  'content/',
];

export function isDeniedGrowthPath(filePath: string): boolean {
  const p = filePath.replace(/\\/g, '/').replace(/^\.\//, '');
  if (DENY_EXACT.has(p)) return true;
  for (const s of DENY_SUBSTRINGS) {
    if (p.includes(s)) return true;
  }
  if (p.startsWith('app/api/')) {
    if (ALLOW_API_EXCEPTIONS.some((ex) => p.startsWith(ex))) return false;
    return true;
  }
  return DENY_PREFIXES.some((prefix) => p.startsWith(prefix));
}

export function isAllowedGrowthPath(filePath: string): boolean {
  if (isDeniedGrowthPath(filePath)) return false;
  const p = filePath.replace(/\\/g, '/').replace(/^\.\//, '');
  return ALLOW_PREFIXES.some(
    (prefix) => p === prefix.replace(/\/$/, '') || p.startsWith(prefix)
  );
}

export function assertGrowthDiffScope(files: string[]): {
  ok: boolean;
  violations: string[];
} {
  const violations = files.filter((f) => !isAllowedGrowthPath(f));
  return { ok: violations.length === 0, violations };
}

/** §6b claim lint on candidate copy / diff text. */
const FORBIDDEN_CLAIM_PATTERNS: Array<{ id: string; re: RegExp }> = [
  { id: 'zero_risk', re: /\bzero[\s-]?risk\b/i },
  { id: 'ai_never_sees_data', re: /\bai never sees (your )?data\b/i },
  { id: 'guaranteed_compliance', re: /\b(guaranteed|certified)\s+(dora|fca|finma|revfadp)\b/i },
  { id: 'autonomous_zero_hitl', re: /\bautonomous\b.*\bzero[\s-]?hitl\b|\bzero[\s-]?human growth\b/i },
  {
    id: 'host_conflation',
    re: /pocketportfolio\.app[^\n]{0,80}openportfolio\.co\.uk|openportfolio\.co\.uk[^\n]{0,80}pocketportfolio\.app/i,
  },
  { id: 'competitor_meta_stuff', re: /\b(meta\s+keywords?|keyword stuffing).*(sharesight|wealthfolio|morningstar)\b/i },
];

export function lintSection6bClaims(text: string): {
  ok: boolean;
  violations: string[];
} {
  const violations: string[] = [];
  for (const rule of FORBIDDEN_CLAIM_PATTERNS) {
    if (rule.re.test(text)) violations.push(rule.id);
  }
  return { ok: violations.length === 0, violations };
}
