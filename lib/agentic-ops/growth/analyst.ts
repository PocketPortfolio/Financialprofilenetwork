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
  'open:/architecture:S1b': {
    parameter_class: 'meta_jsonld_hygiene',
    hypothesis:
      'Architecture page-1 SERP title and description repair recovers clicks from zero-click impressions.',
  },
  'open:/architecture:S2': {
    parameter_class: 'buyer_noun_h2',
    hypothesis:
      'Buyer-noun H2 (CISO/CTO diligence) above the fold increases architecture-review lead rate from zero.',
  },
  'open:/architecture:S3': {
    parameter_class: 'ssr_comparison_table_and_cta_copy',
    hypothesis:
      'Architecture SERP + diligence copy refresh recovers AI-referral sessions after a ≥40% WoW drop.',
  },
  'open:/architecture:S4': {
    parameter_class: 'ssr_comparison_table_and_cta_copy',
    hypothesis:
      'Procurement FAQ + ZDR/VPC diligence block improves AI citation and inbound architecture leads.',
  },
  'open:/architecture:S5': {
    parameter_class: 'meta_jsonld_hygiene',
    hypothesis:
      'Architecture SERP hygiene after AEO SSOT drift restores retrieval surfaces without touching denylist paths.',
  },
  'open:/learn:S1': {
    parameter_class: 'meta_jsonld_hygiene',
    hypothesis:
      'Learn-hub SERP title and H1 buyer nouns lift striking-distance CTR from zero-click impressions.',
  },
  'open:/learn:S1b': {
    parameter_class: 'meta_jsonld_hygiene',
    hypothesis:
      'Learn-hub page-1 CTR collapse is a snippet problem: title, description, and H1 buyer nouns.',
  },
  'open:/learn:S2': {
    parameter_class: 'buyer_noun_h2',
    hypothesis:
      'Learn-hub H1 aimed at CISO/CTO diligence increases architecture-review lead rate from zero.',
  },
  'open:/:S1': {
    parameter_class: 'meta_jsonld_hygiene',
    hypothesis:
      'Open home SERP title and description lift striking-distance CTR toward architecture-review leads.',
  },
  'open:/:S1b': {
    parameter_class: 'meta_jsonld_hygiene',
    hypothesis:
      'Open home page-1 CTR collapse is repaired with a buyer-noun title and 30-minute review CTA.',
  },
  'open:/:S2': {
    parameter_class: 'buyer_noun_h2',
    hypothesis:
      'Open home H1 and contact path aimed at CISO/CTO diligence lift qualified lead rate from zero.',
  },
  'open:/tier1designpartner:S1': {
    parameter_class: 'meta_jsonld_hygiene',
    hypothesis:
      'Tier 1 design-partner SERP title and description lift striking-distance CTR.',
  },
  'open:/tier1designpartner:S1b': {
    parameter_class: 'meta_jsonld_hygiene',
    hypothesis:
      'Tier 1 design-partner page-1 CTR collapse is a snippet and H1 buyer-noun problem.',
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
  'pocket:/cheapest-portfolio-tracker-no-subscription:S1': {
    parameter_class: 'meta_jsonld_hygiene',
    hypothesis:
      'Cheap portfolio management software SERP title and description match the query so page-1 impressions convert to clicks.',
  },
  'pocket:/cheapest-portfolio-tracker-no-subscription:S1b': {
    parameter_class: 'meta_jsonld_hygiene',
    hypothesis:
      'Page-1 CTR collapse on cheap portfolio management software is repaired with query-matched title, description, and H1 plus Founders £12/£100.',
  },
  'pocket:/sponsor:S7': {
    parameter_class: 'meta_jsonld_hygiene',
    hypothesis:
      'Pocket /sponsor must stay on the Pocket host with Founders £12/mo or £100/yr schema so Stripe checkout is reachable.',
  },
  'pocket:/sponsor:S1b': {
    parameter_class: 'meta_jsonld_hygiene',
    hypothesis:
      'Founders SERP title and description on Pocket /sponsor convert page-1 impressions into checkout visits.',
  },
  'pocket:/:S1b': {
    parameter_class: 'meta_jsonld_hygiene',
    hypothesis:
      'Pocket home page-1 CTR collapse is repaired with a local-first CSV tracker title and description.',
  },
  'pocket:/compare/uk-portfolio-trackers-without-open-banking:S1': {
    parameter_class: 'ssr_comparison_table_and_cta_copy',
    hypothesis:
      'SSR comparison title and H1 clarity on the UK no-open-banking compare page lifts CTR toward Pro/Founders.',
  },
  'pocket:/compare/uk-portfolio-trackers-without-open-banking:S6': {
    parameter_class: 'ssr_comparison_table_and_cta_copy',
    hypothesis:
      'Competitor-comparison SERP and H1 microcopy on the UK compare page improves import funnel CTR.',
  },
};

function templateKey(signal: FiredSignal): string {
  return `${signal.surface}:${signal.target_path}:${signal.signal_id}`;
}

function defaultTemplate(signal: FiredSignal): {
  parameter_class: GrowthParameterClass;
  hypothesis: string;
} {
  const keyed = TEMPLATES[templateKey(signal)];
  if (keyed) return keyed;
  if (signal.target_path.startsWith('/learn')) {
    return TEMPLATES['open:/learn:S1'];
  }
  if (signal.target_path.startsWith('/import')) {
    return TEMPLATES['pocket:/import:S6'];
  }
  if (signal.target_path.includes('cheapest-portfolio-tracker')) {
    return TEMPLATES['pocket:/cheapest-portfolio-tracker-no-subscription:S1b'];
  }
  if (signal.target_path === '/sponsor') {
    return TEMPLATES['pocket:/sponsor:S7'];
  }
  if (signal.surface === 'open') {
    return TEMPLATES['open:/architecture:S2'];
  }
  return TEMPLATES['pocket:/compare/uk-portfolio-trackers-without-open-banking:S6'];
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
