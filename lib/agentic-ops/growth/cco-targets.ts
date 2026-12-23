/**
 * CCO commercial target registry for the Growth harness.
 * Open qualified-lead surfaces first; Pocket Founders / CTR second.
 */

import type { GrowthSurface } from './types';

export type GrowthWorkload = 'B1' | 'B2' | 'CCO';

export interface GrowthTarget {
  surface: GrowthSurface;
  target_path: string;
  target_url: string;
  workload: GrowthWorkload;
  commercial_rank: number;
}

export const CCO_GROWTH_TARGETS: GrowthTarget[] = [
  {
    surface: 'open',
    target_path: '/architecture',
    target_url: 'https://www.openportfolio.co.uk/architecture',
    workload: 'B1',
    commercial_rank: 1,
  },
  {
    surface: 'open',
    target_path: '/learn',
    target_url: 'https://www.openportfolio.co.uk/learn',
    workload: 'B1',
    commercial_rank: 2,
  },
  {
    surface: 'open',
    target_path: '/',
    target_url: 'https://www.openportfolio.co.uk/',
    workload: 'CCO',
    commercial_rank: 3,
  },
  {
    surface: 'open',
    target_path: '/tier1designpartner',
    target_url: 'https://www.openportfolio.co.uk/tier1designpartner',
    workload: 'CCO',
    commercial_rank: 4,
  },
  {
    surface: 'pocket',
    target_path: '/sponsor',
    target_url: 'https://www.pocketportfolio.app/sponsor',
    workload: 'CCO',
    commercial_rank: 5,
  },
  {
    surface: 'pocket',
    target_path: '/import',
    target_url: 'https://www.pocketportfolio.app/import',
    workload: 'B2',
    commercial_rank: 6,
  },
  {
    surface: 'pocket',
    target_path: '/cheapest-portfolio-tracker-no-subscription',
    target_url: 'https://www.pocketportfolio.app/cheapest-portfolio-tracker-no-subscription',
    workload: 'CCO',
    commercial_rank: 7,
  },
  {
    surface: 'pocket',
    target_path: '/',
    target_url: 'https://www.pocketportfolio.app/',
    workload: 'CCO',
    commercial_rank: 8,
  },
  {
    surface: 'pocket',
    target_path: '/compare/uk-portfolio-trackers-without-open-banking',
    target_url: 'https://www.pocketportfolio.app/compare/uk-portfolio-trackers-without-open-banking',
    workload: 'B2',
    commercial_rank: 9,
  },
];

export const GROWTH_SEED_TARGETS = CCO_GROWTH_TARGETS;

export function pocketTargetPaths(): string[] {
  return CCO_GROWTH_TARGETS.filter((t) => t.surface === 'pocket').map((t) => t.target_path);
}

export function openTargetPaths(): string[] {
  return CCO_GROWTH_TARGETS.filter((t) => t.surface === 'open').map((t) => t.target_path);
}

export function targetForPath(path: string, surface?: GrowthSurface): GrowthTarget | undefined {
  return CCO_GROWTH_TARGETS.find(
    (t) => t.target_path === path && (surface ? t.surface === surface : true),
  );
}

export function pathFromPageUrl(pageUrl: string): { surface: GrowthSurface; path: string } | null {
  try {
    const u = new URL(pageUrl);
    const host = u.hostname.replace(/^www\./, '');
    const path = u.pathname.replace(/\/$/, '') || '/';
    if (host === 'openportfolio.co.uk') return { surface: 'open', path };
    if (host === 'pocketportfolio.app') return { surface: 'pocket', path };
    return null;
  } catch {
    return null;
  }
}
