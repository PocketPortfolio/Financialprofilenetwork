/* growth-harness:GRO-2026-12-21-9a2cc2d0 */
import type { Metadata } from 'next';
import { OPEN_URLS, SURFACE_ORG } from '../../../lib/canonical-claims';
import { openPageSocial } from '../shared-metadata';

export { default } from '../../architecture/page';

// SERP ≤70 title / ≤160 desc. Full buyer phrase stays in page H1 for AEO.
const TITLE = 'CISO Diligence: ZDR vs VPC vs Edge | Open Portfolio';
const DESCRIPTION =
  'Where client ledgers sit before the model answers. Compare ZDR, VPC, and edge context. Book a 30-minute architecture review.';

export const metadata: Metadata = {
  title: { absolute: TITLE },
  description: DESCRIPTION,
  alternates: { canonical: OPEN_URLS.architecture },
  ...openPageSocial({
    title: TITLE,
    description: DESCRIPTION,
    url: OPEN_URLS.architecture,
    type: 'article',
  }),
};
