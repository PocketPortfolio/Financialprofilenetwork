import { Metadata } from 'next';
import { generateMetadata as genMeta } from '@/app/lib/seo/meta';

const TITLE = 'Cheap Portfolio Management Software';
const DESCRIPTION =
  'Cheap portfolio management software with a free local-first tier. Founders Club £12/mo or £100/yr. Import broker CSVs — no open banking.';

export const metadata: Metadata = {
  ...genMeta({
    title: TITLE,
    description: DESCRIPTION,
    path: '/cheapest-portfolio-tracker-no-subscription',
  }),
  title: { absolute: `${TITLE} | Pocket Portfolio` },
  description: DESCRIPTION,
};

export default function CheapestPortfolioTrackerLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return <>{children}</>;
}
