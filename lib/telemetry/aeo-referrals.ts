/**
 * A5 — AEO referral rollup for /admin/telemetry.
 * Buckets GA4 sessionSourceMedium into answer-engine hosts Command cares about.
 */

export type AeoEngine = 'chatgpt' | 'perplexity' | 'claude' | 'gemini' | 'copilot' | 'other_ai';

export interface AeoEngineStats {
  engine: AeoEngine;
  sessions: number;
  engagedSessions: number;
  sources: string[];
}

export interface AeoReferralsPin {
  windowDays: number;
  totalSessions: number;
  totalEngaged: number;
  byEngine: AeoEngineStats[];
  /** Firestore Open leads with attributionChannel === 'ai' (when provided). */
  aiInquiries: number;
  architectureCtaClicks: number;
  formSubmitted: number;
  note: string;
}

const ENGINE_MATCH: Array<{ engine: AeoEngine; re: RegExp }> = [
  { engine: 'chatgpt', re: /chatgpt|openai\.com|chat\.openai/i },
  { engine: 'perplexity', re: /perplexity/i },
  { engine: 'claude', re: /claude\.ai|anthropic/i },
  { engine: 'gemini', re: /gemini\.google|bard\.google|google.*ai.?assistant/i },
  { engine: 'copilot', re: /copilot\.microsoft|bing\.com\s*\/\s*chat|edgeservices/i },
  { engine: 'other_ai', re: /\bai-assistant\b|\byou\.com\b|\bpoe\.com\b|\bphind\b/i },
];

export function classifyAeoSourceMedium(sourceMedium: string): AeoEngine | null {
  const s = sourceMedium.trim();
  if (!s || s === '(not set)') return null;
  for (const { engine, re } of ENGINE_MATCH) {
    if (re.test(s)) return engine;
  }
  // Explicit medium tags from our own UTMs
  if (/\s\/\s(ai|aeo|geo)$/i.test(s) || /\/\s*(ai|aeo|geo)\b/i.test(s)) {
    if (/chatgpt|openai/i.test(s)) return 'chatgpt';
    if (/perplexity/i.test(s)) return 'perplexity';
    if (/claude|anthropic/i.test(s)) return 'claude';
    if (/gemini/i.test(s)) return 'gemini';
    if (/copilot|bing/i.test(s)) return 'copilot';
    return 'other_ai';
  }
  return null;
}

export function buildAeoReferralsPin(input: {
  windowDays?: number;
  sources: Array<{ sourceMedium: string; sessions: number; engagedSessions: number }>;
  aiInquiries?: number;
  architectureCtaClicks?: number;
  formSubmitted?: number;
}): AeoReferralsPin {
  const buckets = new Map<AeoEngine, AeoEngineStats>();
  const ensure = (engine: AeoEngine): AeoEngineStats => {
    let row = buckets.get(engine);
    if (!row) {
      row = { engine, sessions: 0, engagedSessions: 0, sources: [] };
      buckets.set(engine, row);
    }
    return row;
  };

  for (const src of input.sources) {
    const engine = classifyAeoSourceMedium(src.sourceMedium);
    if (!engine) continue;
    const row = ensure(engine);
    row.sessions += src.sessions;
    row.engagedSessions += src.engagedSessions;
    if (!row.sources.includes(src.sourceMedium)) row.sources.push(src.sourceMedium);
  }

  const order: AeoEngine[] = ['chatgpt', 'perplexity', 'claude', 'gemini', 'copilot', 'other_ai'];
  const byEngine = order.map((engine) => buckets.get(engine) || { engine, sessions: 0, engagedSessions: 0, sources: [] });
  const totalSessions = byEngine.reduce((s, r) => s + r.sessions, 0);
  const totalEngaged = byEngine.reduce((s, r) => s + r.engagedSessions, 0);

  return {
    windowDays: input.windowDays ?? 28,
    totalSessions,
    totalEngaged,
    byEngine,
    aiInquiries: input.aiInquiries ?? 0,
    architectureCtaClicks: input.architectureCtaClicks ?? 0,
    formSubmitted: input.formSubmitted ?? 0,
    note: 'GA4 sessions from answer-engine referrers. Google AI Mode often lands as google/organic — use GSC Generative AI report for that surface.',
  };
}
