import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import Link from 'next/link';
import CompareShell, { CompareSection, CompareTable } from '../_components/CompareShell';

const LAST_REVIEWED = '2026-12-29';

const COMPETITORS = {
  koinly: {
    name: 'Koinly',
    description: 'Crypto tax software',
    intro:
      'Koinly is crypto tax software. Pocket Portfolio is a local-first portfolio ledger in the browser. /import asks the visitor to sign in with Google or Microsoft. Broker import landers currently parse a CSV in the browser. Sign-in is required for Drive or OneDrive sync.',
  },
  turbotax: {
    name: 'TurboTax',
    description: 'Tax preparation software',
    intro:
      'TurboTax is tax preparation software. Pocket Portfolio is a local-first portfolio ledger in the browser. /import asks the visitor to sign in with Google or Microsoft. Broker import landers currently parse a CSV in the browser. Sign-in is required for Drive or OneDrive sync.',
  },
  ghostfolio: {
    name: 'Ghostfolio',
    description: 'Portfolio tracker',
    intro:
      'Ghostfolio is a portfolio tracker. Pocket Portfolio is a local-first portfolio ledger in the browser. /import asks the visitor to sign in with Google or Microsoft. Broker import landers currently parse a CSV in the browser. Sign-in is required for Drive or OneDrive sync.',
  },
  sharesight: {
    name: 'Sharesight',
    description: 'Portfolio tracking',
    intro:
      'Sharesight is a portfolio tracker. Pocket Portfolio is a local-first portfolio ledger in the browser. /import asks the visitor to sign in with Google or Microsoft. Broker import landers currently parse a CSV in the browser. Sign-in is required for Drive or OneDrive sync.',
  },
  'trade-republic': {
    name: 'Trade Republic',
    description: 'Broker and portfolio analytics',
    intro:
      'Trade Republic is a broker with its own analytics. Pocket Portfolio is a local-first portfolio ledger in the browser. /import asks the visitor to sign in with Google or Microsoft. Broker import landers currently parse a CSV in the browser. Sign-in is required for Drive or OneDrive sync.',
  },
} as const;

type CompetitorId = keyof typeof COMPETITORS;

function isCompetitorId(value: string): value is CompetitorId {
  return value in COMPETITORS;
}

export async function generateStaticParams() {
  return Object.keys(COMPETITORS).map((competitor) => ({
    competitor,
  }));
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ competitor: string }>;
}): Promise<Metadata> {
  const resolvedParams = await params;
  if (!isCompetitorId(resolvedParams.competitor)) {
    return {
      title: 'Competitor Comparison - Pocket Portfolio',
    };
  }

  const competitor = COMPETITORS[resolvedParams.competitor];
  const title = `${competitor.name} vs Pocket Portfolio`;
  const description = `${competitor.name} vs Pocket Portfolio. Local-first ledger. /import asks the visitor to sign in with Google or Microsoft. Broker import landers currently parse a CSV in the browser.`;

  return {
    title: { absolute: title },
    description,
    keywords: [
      `${competitor.name} alternative`,
      `${competitor.name} vs Pocket Portfolio`,
      'local-first portfolio tracker',
    ],
    openGraph: {
      title,
      description,
      type: 'website',
      url: `https://www.pocketportfolio.app/compare/${resolvedParams.competitor}`,
    },
    alternates: {
      canonical: `https://www.pocketportfolio.app/compare/${resolvedParams.competitor}`,
    },
  };
}

export default async function ComparePage({
  params,
}: {
  params: Promise<{ competitor: string }>;
}) {
  const resolvedParams = await params;
  if (!isCompetitorId(resolvedParams.competitor)) {
    notFound();
  }

  const competitor = COMPETITORS[resolvedParams.competitor];
  const url = `https://www.pocketportfolio.app/compare/${resolvedParams.competitor}`;
  const title = `${competitor.name} vs Pocket Portfolio`;
  const vendorFact = 'Not re-dated on this migration. Check the vendor site.';

  const jsonLd = {
    '@context': 'https://schema.org',
    '@type': 'Article',
    headline: title,
    description: competitor.intro,
    dateModified: LAST_REVIEWED,
    url,
    publisher: {
      '@type': 'Organization',
      name: 'Pocket Portfolio',
      url: 'https://www.pocketportfolio.app',
    },
  };

  return (
    <CompareShell
      breadcrumb={title}
      title={title}
      lastReviewed={LAST_REVIEWED}
      reviewNote="Competitor cells were not re-dated on this migration. Check the vendor site."
      jsonLd={jsonLd}
      intro={<p style={{ margin: 0 }}>{competitor.intro}</p>}
    >
      <CompareSection heading={`${competitor.name} vs Pocket Portfolio at a glance`}>
        <CompareTable
          caption="Pocket rows are current product facts. Competitor cells are not re-dated on this 2026-12-29 migration; check the vendor site."
          columns={['Pocket Portfolio', competitor.name]}
          rows={[
            {
              label: 'How it runs',
              values: ['Web app in your browser', competitor.description],
            },
            {
              label: 'Account',
              values: ['Sign in with Google or Microsoft', vendorFact],
            },
            {
              label: 'Where data lives',
              values: [
                'Local-first ledger in the browser; optional Google Drive or OneDrive folder you own',
                vendorFact,
              ],
            },
            {
              label: 'Broker data',
              values: [
                'CSV import with 19 auto-detected broker formats plus Smart Mapping',
                vendorFact,
              ],
            },
            {
              label: 'Price',
              values: [
                'Free locally; Founders Club £12/month or £100/year',
                vendorFact,
              ],
            },
          ]}
        />
      </CompareSection>

      <CompareSection heading="Choose Pocket Portfolio if">
        <ul style={{ paddingLeft: 20, margin: 0 }}>
          <li>You want a local-first ledger in the browser.</li>
          <li>You can drop a broker CSV on an import lander, or sign in with Google or Microsoft on /import.</li>
          <li>You want CSV import across dedicated broker adapters plus Smart Mapping.</li>
          <li>You want an optional synced copy in a Google Drive or OneDrive folder you already own.</li>
        </ul>
      </CompareSection>

      <CompareSection heading="Import">
        <p style={{ margin: 0 }}>
          Pocket Portfolio is a local-first ledger. /import asks the visitor to sign in with Google or Microsoft. Broker import landers currently parse a CSV in the browser. Sign-in is required for Drive or OneDrive sync.{' '}
          <Link href="/import" style={{ color: 'var(--accent-warm)' }}>
            Sign in to import trades
          </Link>
          .
        </p>
      </CompareSection>
    </CompareShell>
  );
}
