import type { Metadata } from 'next';
import { OPEN_URLS, SURFACE_ORG } from '../../../lib/canonical-claims';
import { openPageSocial } from '../shared-metadata';

export { default } from '../../architecture/page';

const TITLE = 'Private AI for Wealth Managers: ZDR vs Single-Tenant VPC vs Edge | Open Portfolio';
const DESCRIPTION =
  'ZDR API vs single-tenant VPC vs edge context compilation — where client ledger data sits when AI runs. Diligence checklist for Consumer Duty, UK GDPR, FINMA and revFADP. Book a 30-minute architecture review.';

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
