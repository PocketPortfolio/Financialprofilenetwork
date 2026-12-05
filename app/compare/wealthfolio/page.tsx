import type { Metadata } from 'next';
import Link from 'next/link';
import CompareShell, { CompareSection, CompareTable } from '../_components/CompareShell';

const URL = 'https://www.pocketportfolio.app/compare/wealthfolio';
const TITLE = 'Wealthfolio vs Pocket Portfolio: Local-First Portfolio Trackers Compared';
const DESCRIPTION =
  'Wealthfolio is an open-source desktop and mobile app; Pocket Portfolio is a web-first tracker with Pocket Analyst, a hosted AI portfolio analyst. Compare AI, CSV import, sync, and pricing — honestly.';
const LAST_REVIEWED = '2026-12-05';

export const metadata: Metadata = {
  title: { absolute: `${TITLE} | Pocket Portfolio` },
  description: DESCRIPTION,
  alternates: { canonical: URL },
  openGraph: { title: TITLE, description: DESCRIPTION, url: URL, type: 'article' },
};

const FAQS = [
  {
    q: 'How does the AI compare between Wealthfolio and Pocket Portfolio?',
    a: 'Both include AI. Wealthfolio lets you bring a local model or your own provider API key. Pocket Portfolio includes Pocket Analyst (Founders Club), a hosted analyst that needs no setup and answers allocation, risk, and performance questions from a summary of your portfolio rather than your raw statements, with Cloud Auto or OP-Hosted Sovereign routing.',
  },
  {
    q: 'Is Pocket Portfolio a Wealthfolio alternative?',
    a: 'Yes, if you want a local-first tracker without installing an app. Pocket Portfolio runs in the browser and imports broker CSVs; Wealthfolio is installed on desktop or mobile, or self-hosted.',
  },
  {
    q: 'Do both work without open banking?',
    a: 'Yes. Both can track portfolios from CSV imports without linking bank logins. Wealthfolio offers automated broker imports through its paid Connect subscription.',
  },
  {
    q: 'Which is better for budgeting and net worth?',
    a: 'Wealthfolio. It covers spending, net worth, and goals planning alongside investments. Pocket Portfolio focuses on investment holdings and performance.',
  },
];

const jsonLd = {
  '@context': 'https://schema.org',
  '@graph': [
    {
      '@type': 'Article',
      headline: TITLE,
      description: DESCRIPTION,
      dateModified: LAST_REVIEWED,
      url: URL,
      publisher: { '@type': 'Organization', name: 'Pocket Portfolio', url: 'https://www.pocketportfolio.app' },
    },
    {
      '@type': 'FAQPage',
      mainEntity: FAQS.map((f) => ({
        '@type': 'Question',
        name: f.q,
        acceptedAnswer: { '@type': 'Answer', text: f.a },
      })),
    },
  ],
};

export default function WealthfolioComparePage() {
  return (
    <CompareShell
      breadcrumb="Wealthfolio vs Pocket Portfolio"
      title="Wealthfolio vs Pocket Portfolio"
      lastReviewed={LAST_REVIEWED}
      jsonLd={jsonLd}
      intro={
        <p style={{ margin: 0 }}>
          Both are local-first portfolio trackers that keep your financial history off a vendor cloud by default. The
          main differences are how you run them and how the AI works: Wealthfolio is an installed app where you bring
          your own model, while Pocket Portfolio runs in your browser with Pocket Analyst, a hosted AI analyst that
          reasons over a summary of your portfolio rather than your raw statements.
        </p>
      }
    >
      <CompareSection heading="Wealthfolio vs Pocket Portfolio at a glance">
        <CompareTable
          caption="Feature comparison (vendor public sites, December 2026)"
          columns={['Pocket Portfolio', 'Wealthfolio']}
          rows={[
            {
              label: 'How it runs',
              values: [
                'Web app in your browser; no install',
                'Desktop (macOS, Windows, Linux), iPhone, iPad, Android, or self-hosted',
              ],
            },
            {
              label: 'AI portfolio analyst',
              values: [
                'Pocket Analyst (Founders Club): hosted, no setup; answers from a portfolio summary, not raw statements; Cloud Auto or OP-Hosted Sovereign routing',
                'Built-in; bring a local model (Ollama, LM Studio) or your own API key; MCP access for external agents',
              ],
            },
            {
              label: 'Where data lives',
              values: [
                'Browser local storage; optional Google Drive or OneDrive folder you own',
                'On your devices; optional encrypted sync via Connect',
              ],
            },
            {
              label: 'Account',
              values: ['Sign in with Google or Microsoft', 'No account or sign-up needed'],
            },
            {
              label: 'Broker data',
              values: [
                'CSV import with 19 auto-detected broker formats plus Smart Mapping',
                'Manual entry or CSV import; automatic broker imports with Connect',
              ],
            },
            {
              label: 'Open banking',
              values: ['Not used', 'Not required'],
            },
            {
              label: 'Scope',
              values: [
                'Investment holdings and performance',
                'Investments, net worth, spending, goals and retirement planning',
              ],
            },
            {
              label: 'Source code',
              values: ['Broker importer is open source (MIT)', 'Open source'],
            },
            {
              label: 'Price',
              values: [
                'Free locally; Founders Club £12/month or £100/year',
                'Free app; Connect from $2.99/month (broker imports from $7.99)',
              ],
            },
          ]}
        />
        <p style={{ fontSize: 13 }}>
          Source:{' '}
          <a href="https://wealthfolio.app" rel="nofollow noopener" style={{ color: 'var(--accent-warm)' }}>
            wealthfolio.app
          </a>{' '}
          (reviewed {LAST_REVIEWED}).
        </p>
      </CompareSection>

      <CompareSection heading="Choose Wealthfolio if">
        <ul style={{ paddingLeft: 20, margin: 0 }}>
          <li>You want a native desktop or mobile app, or to self-host on your own server.</li>
          <li>You want budgeting, net worth, and retirement planning in the same app.</li>
          <li>You want to run AI with local models only.</li>
        </ul>
      </CompareSection>

      <CompareSection heading="Choose Pocket Portfolio if">
        <ul style={{ paddingLeft: 20, margin: 0 }}>
          <li>
            <strong style={{ color: 'var(--text)' }}>You want an AI portfolio analyst that works out of the box.</strong>{' '}
            Pocket Analyst answers questions about your allocation, risk, and performance from a summary of your
            portfolio — not your raw statements. No local model to run and no API key to manage; choose Cloud Auto
            or OP-Hosted Sovereign routing in Ask AI.
          </li>
          <li>You want to use any computer&apos;s browser without installing software.</li>
          <li>
            You hold accounts at several brokers such as Trading 212, Freetrade, Interactive Brokers, or DEGIRO and
            want their CSV exports detected automatically.
          </li>
          <li>You want an optional synced copy in a Google Drive or OneDrive folder you already own.</li>
        </ul>
      </CompareSection>

      <CompareSection heading="Frequently asked questions">
        {FAQS.map((f) => (
          <div key={f.q} style={{ marginBottom: 14 }}>
            <h3 style={{ fontSize: 16, fontWeight: 700, color: 'var(--text)', margin: '0 0 4px' }}>{f.q}</h3>
            <p style={{ margin: 0 }}>{f.a}</p>
          </div>
        ))}
        <p style={{ marginTop: 16 }}>
          More options:{' '}
          <Link href="/compare/uk-portfolio-trackers-without-open-banking" style={{ color: 'var(--accent-warm)' }}>
            UK portfolio trackers without open banking
          </Link>
          .
        </p>
      </CompareSection>
    </CompareShell>
  );
}
