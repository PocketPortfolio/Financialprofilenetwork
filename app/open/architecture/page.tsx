import type { Metadata } from 'next';
import { OPEN_URLS, SURFACE_ORG } from '../../../lib/canonical-claims';
import { openPageSocial } from '../shared-metadata';

export { default } from '../../architecture/page';

const TITLE = 'Private AI for Wealth Managers: ZDR vs Single-Tenant VPC vs Edge | Open Portfolio';
const DESCRIPTION =
  'Run AI on client portfolio data without moving it out of your perimeter. Compare ZDR APIs, single-tenant VPC and edge context compilation; diligence questions for Consumer Duty, UK GDPR, FINMA and revFADP.';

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
