/* growth-harness:GRO-2026-12-28-829e7d16 */
import type { Metadata } from 'next';
import OpenLandingClient from './_components/OpenLandingClient';
import {
  NUMBERS_SNAPSHOT,
  OPEN_LANDING_COPY,
  OPEN_URLS,
  SDK,
  SURFACE_ORG,
} from '../../lib/canonical-claims';
import { openPageSocial } from './shared-metadata';

/**
 * app/open/page.tsx — Open Portfolio (O.) landing
 *
 * Server entry point. Resolves NUMBERS_SNAPSHOT receipts at build/request time
 * so Sovereign Threshold #3 catches drift before deploy, then hands the
 * resolved props to the client component for motion/interactivity.
 *
 * Narrative arc (CEO mandate 2026-06):
 *   1. Hook — enterprise problem + discovery-call CTA.
 *   2. Proof — Split-Brain architecture video.
 *   3. Integration — developer experience (adapters, SDK).
 *   4. Board moat — regulatory liability + design-partnership credibility.
 *   5. Contact form → Firestore → /admin/analytics.
 */

// SERP ≤70 title / ≤160 desc. Longer doctrine stays in page body/H1.
const OPEN_HOME_TITLE = 'Private AI on Client Portfolios Without a Warehouse | Open Portfolio';
const OPEN_HOME_DESCRIPTION =
  'Keep IdP and client storage. Edge ingestion builds a small approved summary for the model — book a 30-minute architecture review.';

export const metadata: Metadata = {
  // absolute: root layout template is "%s | Pocket Portfolio" — must not append Pocket brand on Open (§6b F1).
  title: { absolute: OPEN_HOME_TITLE },
  description: OPEN_HOME_DESCRIPTION,
  alternates: { canonical: OPEN_URLS.home },
  ...openPageSocial({
    title: OPEN_HOME_TITLE,
    description: OPEN_HOME_DESCRIPTION,
    url: OPEN_URLS.home,
    type: 'website',
  }),
};

function findSnapshot(numbersPackRowId: string) {
  return NUMBERS_SNAPSHOT.find((r) => r.numbersPackRowId === numbersPackRowId) ?? null;
}

function formatValue(v: string | number | null | undefined): string {
  if (v === null || v === undefined) return '—';
  if (typeof v === 'number') return v.toLocaleString('en-GB');
  return String(v);
}

export default function OpenPortfolioLandingPage() {
  const gdprFine = findSnapshot('REG-01');
  const euAiActFine = findSnapshot('REG-03');
  const breachCost = findSnapshot('CODB-01');

  return (
    <OpenLandingClient
      copy={OPEN_LANDING_COPY}
      sdk={{ brokerAdapterCount: SDK.brokerAdapterCount }}
      threats={{
        gdpr: {
          headline: 'GDPR Art. 83(5)',
          value: formatValue(gdprFine?.value),
          citation: 'REG-01',
          context: 'Maximum administrative fine — what your DPO already weighs against every new data store.',
        },
        euAiAct: {
          headline: 'EU AI Act Art. 99',
          value: formatValue(euAiActFine?.value),
          citation: 'REG-03',
          context: 'The legislation enterprises will be audited against from 2026 onward — architecture and processor scope are diligence inputs, not automatic compliance.',
        },
        breach: {
          headline: 'Avg. financial-services breach · 2025',
          value: formatValue(breachCost?.value),
          citation: 'CODB-01',
          context: 'IBM Cost-of-a-Data-Breach 2025. Perimeter width is a commercial risk, not a slogan.',
        },
      }}
    />
  );
}
