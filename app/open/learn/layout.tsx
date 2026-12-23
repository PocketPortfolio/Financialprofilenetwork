/* growth-harness:GRO-2026-12-21-a07c6489 */
import type { Metadata } from 'next';
import { OPEN_URLS, SURFACE_ORG } from '../../../lib/canonical-claims';
import { openPageSocial } from '../shared-metadata';

export const metadata: Metadata = {
  title: { absolute: `CTO and CISO Architecture Briefs | ${SURFACE_ORG.open.name}` },
  description:
    'Architecture briefs for CISOs and CTOs: sovereign AI, DORA, edge ingestion, and design partnership.',
  alternates: { canonical: OPEN_URLS.learnHub },
  ...openPageSocial({
    title: `CTO and CISO Architecture Briefs | ${SURFACE_ORG.open.name}`,
    description: 'Sovereign ingestion and stateless inference doctrine for regulated wealth-tech platforms.',
    url: OPEN_URLS.learnHub,
    type: 'website',
  }),
};

export default function OpenLearnLayout({ children }: { children: React.ReactNode }) {
  return children;
}
