import type { FiredSignal } from './signals';
import {
  getParameterMemory,
  isHypothesisSuppressed,
  rankByMemoryWeight,
} from './memory';
import type { GrowthParameterClass } from './types';

export interface GrowthHypothesis {
  signal: FiredSignal;
  parameter_class: GrowthParameterClass;
  hypothesis: string;
  commercial_ev: number;
}

const TEMPLATES: Record<
  string,
  { parameter_class: GrowthParameterClass; hypothesis: string }
> = {
  'open:/architecture:S1': {
    parameter_class: 'ssr_comparison_table_and_cta_copy',
    hypothesis:
      'Top-of-page SSR ZDR-vs-edge comparison table + CTA copy lifts clicks and #architecture-contact submissions.',
  },
  'open:/architecture:S2': {
    parameter_class: 'buyer_noun_h2',
    hypothesis:
      'Buyer-noun H2 (CISO/CTO diligence) above the fold increases architecture-review lead rate from zero.',
  },
  'open:/architecture:S4': {
    parameter_class: 'ssr_comparison_table_and_cta_copy',
    hypothesis:
      'Procurement FAQ + ZDR/VPC diligence block improves AI citation and inbound architecture leads.',
  },
  'pocket:/import:S1': {
    parameter_class: 'broker_fact_injection',
    hypothesis:
      'Broker-specific export facts on /import improve SERP CTR and Pro/Founders conversion wedge.',
  },
  'pocket:/import:S6': {
    parameter_class: 'import_wedge_cta',
    hypothesis:
      'ISA/SIPP/GIA multi-broker CTA sharpening on /import lifts CTR without touching importer core.',
  },
  'pocket:/compare:S1': {
    parameter_class: 'ssr_comparison_table_and_cta_copy',
    hypothesis:
      'SSR comparison table clarity on /compare lifts CTR toward Pro/Founders.',
  },
  'pocket:/compare:S6': {
    parameter_class: 'ssr_comparison_table_and_cta_copy',
    hypothesis:
      'Competitor-comparison CTA microcopy on /compare improves import funnel CTR.',
  },
};

function templateKey(signal: FiredSignal): string {
  return `${signal.surface}:${signal.target_path}:${signal.signal_id}`;
}

function defaultTemplate(signal: FiredSignal): {
  parameter_class: GrowthParameterClass;
  hypothesis: string;
} {
  if (signal.surface === 'open') {
    return TEMPLATES['open:/architecture:S2'];
  }
  if (signal.target_path.startsWith('/import')) {
    return TEMPLATES['pocket:/import:S6'];
  }
  return TEMPLATES['pocket:/compare:S6'];
}

export async function proposeHypotheses(
  signals: FiredSignal[]
): Promise<GrowthHypothesis[]> {
  const candidates: GrowthHypothesis[] = [];
  const weightMap = new Map<string, number>();

  for (const signal of signals) {
    const tpl = TEMPLATES[templateKey(signal)] || defaultTemplate(signal);
    const mem = await getParameterMemory(tpl.parameter_class);
    weightMap.set(tpl.parameter_class, mem?.weight ?? 0);
    if (isHypothesisSuppressed(mem, tpl.hypothesis)) continue;
    candidates.push({
      signal,
      parameter_class: tpl.parameter_class,
      hypothesis: tpl.hypothesis,
      commercial_ev: signal.commercial_ev,
    });
  }

  return rankByMemoryWeight(candidates, weightMap);
}

/** Pick one hypothesis for this tick (highest EV × memory). */
export async function pickNextHypothesis(
  signals: FiredSignal[]
): Promise<GrowthHypothesis | null> {
  const ranked = await proposeHypotheses(signals);
  return ranked[0] ?? null;
}
