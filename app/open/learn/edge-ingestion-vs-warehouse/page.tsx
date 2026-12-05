import type { Metadata } from 'next';
import { OPEN_URLS, SURFACE_ORG } from '../../../../lib/canonical-claims';
import { openPageSocial } from '../../shared-metadata';

export { default } from '../../../learn/edge-ingestion-vs-warehouse/page';

const TITLE = 'ZDR vs Single-Tenant VPC vs Edge: Where Client Data Lives When AI Runs | Open Portfolio';
const DESCRIPTION =
  'Zero data retention APIs, single-tenant VPC SaaS, or client-side context compilation? An honest comparison of custody risk for AI over wealth and portfolio data — including when a warehouse still wins.';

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
