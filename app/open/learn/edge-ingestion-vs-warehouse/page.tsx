import type { Metadata } from 'next';
import { OPEN_URLS, SURFACE_ORG } from '../../../../lib/canonical-claims';
import { openPageSocial } from '../../shared-metadata';

export { default } from '../../../learn/edge-ingestion-vs-warehouse/page';

const TITLE = 'ZDR vs VPC vs Edge for Wealth AI | Open Portfolio';
const DESCRIPTION =
  'Where client data lives when AI runs: ZDR APIs, single-tenant VPC, or edge context compilation — and when a warehouse still wins.';

export const metadata: Metadata = {
  title: { absolute: TITLE },
  description: DESCRIPTION,
  alternates: { canonical: OPEN_URLS.edgeVsWarehouse },
  ...openPageSocial({
    title: TITLE,
    description: 'Custody risk of AI deployment patterns over client portfolio data — with concessions.',
    url: OPEN_URLS.edgeVsWarehouse,
    type: 'article',
  }),
};
