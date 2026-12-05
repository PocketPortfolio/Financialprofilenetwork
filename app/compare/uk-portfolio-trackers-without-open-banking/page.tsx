import type { Metadata } from 'next';
import Link from 'next/link';
import CompareShell, { CompareSection, CompareTable } from '../_components/CompareShell';

const URL = 'https://www.pocketportfolio.app/compare/uk-portfolio-trackers-without-open-banking';
const TITLE = 'UK Portfolio Trackers Without Open Banking: CSV-Import Options Compared';
const DESCRIPTION =
  'Track ISA, SIPP and GIA holdings across brokers without linking bank logins. Pocket Portfolio, Wealthfolio, Sharesight, Portfolio Performance and spreadsheets compared — AI analysis, UK tax reports, and where your data lives.';
const LAST_REVIEWED = '2026-12-05';

export const metadata: Metadata = {
  title: { absolute: `${TITLE} | Pocket Portfolio` },
  description: DESCRIPTION,
  alternates: { canonical: URL },
  openGraph: { title: TITLE, description: DESCRIPTION, url: URL, type: 'article' },
};

const FAQS = [
  {
    q: 'Can I track my portfolio without open banking in the UK?',
    a: 'Yes. Download CSV transaction exports from each broker and import them into a tracker that supports file import, such as Pocket Portfolio, Wealthfolio, Sharesight, or Portfolio Performance. No bank or broker login is shared.',
  },
  {
    q: 'Which tracker is best for UK dividend and capital gains reporting?',
    a: 'If you need tax reports, Sharesight’s paid plans include taxable income and sold securities reports. Pocket Portfolio tracks holdings and performance but does not produce tax reports.',
  },
  {
    q: 'Which UK portfolio tracker has AI analysis without open banking?',
    a: 'Pocket Portfolio includes Pocket Analyst (Founders Club), a hosted AI analyst that answers allocation, risk, and performance questions from a summary of holdings imported via broker CSVs — not from raw statements. Wealthfolio also has built-in AI if you supply a local model or your own API key.',
  },
  {
    q: 'Which option needs no install?',
    a: 'Pocket Portfolio and Sharesight run in a web browser. Wealthfolio and Portfolio Performance are installed apps (Wealthfolio can also be self-hosted).',
  },
  {
    q: 'Where is my data stored?',
    a: 'Pocket Portfolio keeps data in your browser with optional sync to your own Google Drive or OneDrive. Wealthfolio and Portfolio Performance store data on your device. Sharesight stores portfolios in its cloud service.',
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

const SOURCES = [
  { label: 'wealthfolio.app', href: 'https://wealthfolio.app' },
  { label: 'sharesight.com/uk/pricing', href: 'https://www.sharesight.com/uk/pricing/' },
  { label: 'portfolio-performance.info', href: 'https://www.portfolio-performance.info/en/' },
];

export default function UkTrackersWithoutOpenBankingPage() {
  return (
    <CompareShell
      breadcrumb="UK trackers without open banking"
      title="UK portfolio trackers without open banking"
      lastReviewed={LAST_REVIEWED}
      jsonLd={jsonLd}
      intro={
        <p style={{ margin: 0 }}>
          If you hold ISAs, SIPPs, or general investment accounts at several brokers and do not want to hand an
          aggregator ongoing access to your accounts, the alternative is CSV import: export your transaction history
          from each broker and load the files into a tracker. These are the main options, including where each one
          falls short.
        </p>
      }
    >
      <CompareSection heading="Comparison: CSV-import portfolio trackers for UK investors">
        <CompareTable
          caption="Options that work from broker exports instead of bank linking (vendor public sites, December 2026)"
          columns={['Pocket Portfolio', 'Wealthfolio', 'Sharesight', 'Portfolio Performance', 'Spreadsheet']}
          rows={[
            {
              label: 'How it runs',
              values: [
                'Web app in your browser',
                'Desktop, mobile, or self-hosted',
                'Web and mobile app',
                'Desktop app',
                'Excel or Google Sheets',
              ],
            },
            {
              label: 'AI analysis of your portfolio',
              values: [
                'Pocket Analyst: hosted, no setup; reasons over a portfolio summary, not raw statements',
                'Built-in; bring a local model or your own API key',
                'None listed on pricing page',
                'None listed',
                'Paste data into a chatbot yourself',
              ],
            },
            {
              label: 'Where data lives',
              values: [
                'Browser; optional your own Drive or OneDrive',
                'Your devices',
                'Sharesight cloud',
                'Local file on your computer',
                'Wherever you save it',
              ],
            },
            {
              label: 'Getting broker data in',
              values: [
                'CSV with 19 auto-detected broker formats + Smart Mapping',
                'CSV or manual; automated imports on paid Connect',
                'File upload, trade confirmation emails, broker integrations',
                'CSV import',
                'Manual paste',
              ],
            },
            {
              label: 'UK tax reports (dividends, CGT)',
              values: ['No', 'No dedicated UK tax reports listed', 'Paid plans', 'No', 'Build your own'],
            },
            {
              label: 'Free tier',
              values: [
                'Free locally',
                'Free app',
                '1 portfolio, 10 holdings',
                'Free, open source',
                'Free',
              ],
            },
            {
              label: 'Paid',
              values: [
                'Founders Club £12/mo or £100/yr',
                'Connect from $2.99/mo',
                'From £6/mo billed annually',
                '—',
                '—',
              ],
            },
          ]}
        />
        <p style={{ fontSize: 13 }}>
          Sources (reviewed {LAST_REVIEWED}):{' '}
          {SOURCES.map((s, i) => (
            <span key={s.href}>
              {i > 0 && ' · '}
              <a href={s.href} rel="nofollow noopener" style={{ color: 'var(--accent-warm)' }}>
                {s.label}
              </a>
            </span>
          ))}
        </p>
      </CompareSection>

      <CompareSection heading="Which one fits">
        <ul style={{ paddingLeft: 20, margin: 0 }}>
          <li style={{ marginBottom: 6 }}>
            <strong style={{ color: 'var(--text)' }}>
              You want an AI analyst on your whole multi-broker portfolio without pasting statements into a chatbot:
            </strong>{' '}
            Pocket Portfolio. Pocket Analyst answers allocation, risk, and performance questions from a summary of your
            combined holdings, with Cloud Auto or OP-Hosted Sovereign routing — see the{' '}
            <Link href="/import" style={{ color: 'var(--accent-warm)' }}>multi-broker import guide</Link>.
          </li>
          <li style={{ marginBottom: 6 }}>
            <strong style={{ color: 'var(--text)' }}>You need UK dividend and capital gains tax reports:</strong>{' '}
            Sharesight (paid plan), accepting that your portfolio lives in its cloud.
          </li>
          <li style={{ marginBottom: 6 }}>
            <strong style={{ color: 'var(--text)' }}>You want an installed, open-source app with budgeting:</strong>{' '}
            <Link href="/compare/wealthfolio" style={{ color: 'var(--accent-warm)' }}>Wealthfolio</Link>.
          </li>
          <li style={{ marginBottom: 6 }}>
            <strong style={{ color: 'var(--text)' }}>You want detailed performance maths on the desktop:</strong>{' '}
            Portfolio Performance (true time-weighted return and IRR).
          </li>
          <li>
            <strong style={{ color: 'var(--text)' }}>
              You want a browser-based tracker that combines several brokers&apos; CSVs without installing anything:
            </strong>{' '}
            Pocket Portfolio.
          </li>
        </ul>
      </CompareSection>

      <CompareSection heading="Frequently asked questions">
        {FAQS.map((f) => (
          <div key={f.q} style={{ marginBottom: 14 }}>
            <h3 style={{ fontSize: 16, fontWeight: 700, color: 'var(--text)', margin: '0 0 4px' }}>{f.q}</h3>
            <p style={{ margin: 0 }}>{f.a}</p>
          </div>
        ))}
      </CompareSection>
    </CompareShell>
  );
}
