/* growth-harness:GRO-2026-12-17-4c530efc */
import type { Metadata } from 'next';
import Link from 'next/link';
import { generateMetadata as genMeta } from '@/app/lib/seo/meta';
import { VERIFIED_BROKER_ADAPTER_GROUPS } from '@/lib/canonical-claims';
import ImportClient from './ImportClient';

const TITLE = 'Import Broker CSVs — ISA, SIPP & GIA';
const DESCRIPTION =
  'Combine Trading 212, Freetrade, IBKR and more via CSV. Parsed in your browser — no open banking. Multi-broker import guide.';

export const metadata: Metadata = {
  ...genMeta({
    title: TITLE,
    description: DESCRIPTION,
    path: '/import',
  }),
  title: { absolute: `${TITLE} | Pocket Portfolio` },
  description: DESCRIPTION,
};

/** Display name → `/import/[broker]` slug, for adapters that have a landing page. */
const BROKER_PAGE_SLUGS: Record<string, string> = {
  'Charles Schwab': 'schwab',
  Vanguard: 'vanguard',
  'E*TRADE': 'etrade',
  Fidelity: 'fidelity',
  Trading212: 'trading212',
  Freetrade: 'freetrade',
  DEGIRO: 'degiro',
  IG: 'ig',
  Saxo: 'saxo',
  Revolut: 'revolut',
  Kraken: 'kraken',
  Binance: 'binance',
  Coinbase: 'coinbase',
  'Interactive Brokers (Flex)': 'interactive-brokers',
  Koinly: 'koinly',
  TurboTax: 'turbotax',
  Ghostfolio: 'ghostfolio',
  Sharesight: 'sharesight',
};

const SMART_MAPPING_PAGES = [
  { name: 'Hargreaves Lansdown', slug: 'hargreaves-lansdown' },
  { name: 'AJ Bell', slug: 'aj-bell' },
  { name: 'eToro', slug: 'etoro' },
  { name: 'Trade Republic', slug: 'trade-republic' },
  { name: 'Scalable Capital', slug: 'scalable-capital' },
  { name: 'XTB', slug: 'xtb' },
];

const cell: React.CSSProperties = {
  border: '1px solid var(--border-subtle)',
  padding: '8px 10px',
  textAlign: 'left',
  verticalAlign: 'top',
};

const link: React.CSSProperties = { color: 'var(--accent-warm)', textDecoration: 'none' };

export default function ImportPage() {
  return (
    <>
      <header style={{ maxWidth: 1200, margin: '0 auto', padding: '24px 20px 8px', color: 'var(--text)' }}>
        <h1 style={{ fontSize: 28, fontWeight: 700, margin: '0 0 8px' }}>
          Import broker CSVs into one portfolio tracker
        </h1>
        <p style={{ color: 'var(--text-secondary)', margin: 0, maxWidth: 760, lineHeight: 1.6 }}>
          Combine ISA, SIPP, and GIA holdings from several brokers by importing their CSV exports. Files are parsed
          in your browser; Pocket Portfolio does not use open banking or ask for broker logins.
        </p>
      </header>

      <ImportClient />

      <article
        style={{ maxWidth: 1200, margin: '0 auto 48px', padding: '0 20px', color: 'var(--text)', lineHeight: 1.65 }}
      >
        <section style={{ marginBottom: 32 }}>
          <h2 style={{ fontSize: 22, fontWeight: 700, marginBottom: 10 }}>
            How to combine ISA, SIPP, and GIA accounts from multiple UK brokers
          </h2>
          <ol style={{ color: 'var(--text-secondary)', paddingLeft: 20, margin: 0 }}>
            <li style={{ marginBottom: 6 }}>
              From each platform, download the transaction or trade history CSV for every account you hold there —
              most platforms export ISA, SIPP, and general investment accounts separately.
            </li>
            <li style={{ marginBottom: 6 }}>
              Import each file above. Dedicated adapters detect the broker format automatically; other files go
              through Smart Mapping, where you confirm which columns hold date, ticker, quantity, and price.
            </li>
            <li style={{ marginBottom: 6 }}>
              Repeat for every broker. Trades from all files combine into one portfolio view with positions and
              performance across accounts.
            </li>
            <li>
              Optionally connect a Google Drive or OneDrive folder you own to keep a synced copy; otherwise data stays
              in your browser&apos;s local storage.
            </li>
          </ol>
          <p style={{ color: 'var(--text-secondary)', fontSize: 14, marginTop: 12 }}>
            Pocket Portfolio tracks holdings and performance. It does not calculate ISA allowances, SIPP tax relief,
            or produce tax returns — use your platform statements or an accountant for those.
          </p>
        </section>

        <section style={{ marginBottom: 32 }}>
          <h2 style={{ fontSize: 22, fontWeight: 700, marginBottom: 10 }}>Supported broker CSV formats</h2>
          <p style={{ color: 'var(--text-secondary)', marginTop: 0 }}>
            The open-source importer ships dedicated adapters tested against real export files. Brokers without an
            adapter use Smart Mapping.
          </p>
          <div style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 14, background: 'var(--surface)' }}>
              <thead>
                <tr>
                  <th scope="col" style={cell}>Category</th>
                  <th scope="col" style={cell}>Dedicated adapter (auto-detected)</th>
                </tr>
              </thead>
              <tbody>
                {VERIFIED_BROKER_ADAPTER_GROUPS.map((group) => (
                  <tr key={group.title}>
                    <th scope="row" style={{ ...cell, fontWeight: 600 }}>{group.title}</th>
                    <td style={{ ...cell, color: 'var(--text-secondary)' }}>
                      {group.brokers.map((name, i) => {
                        const slug = BROKER_PAGE_SLUGS[name];
                        return (
                          <span key={name}>
                            {i > 0 && ', '}
                            {slug ? (
                              <Link href={`/import/${slug}`} style={link}>{name}</Link>
                            ) : (
                              name
                            )}
                          </span>
                        );
                      })}
                    </td>
                  </tr>
                ))}
                <tr>
                  <th scope="row" style={{ ...cell, fontWeight: 600 }}>Smart Mapping</th>
                  <td style={{ ...cell, color: 'var(--text-secondary)' }}>
                    {SMART_MAPPING_PAGES.map((b, i) => (
                      <span key={b.slug}>
                        {i > 0 && ', '}
                        <Link href={`/import/${b.slug}`} style={link}>{b.name}</Link>
                      </span>
                    ))}
                    , and any other CSV with date, ticker, quantity, and price columns
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </section>

        <section>
          <h2 style={{ fontSize: 22, fontWeight: 700, marginBottom: 10 }}>Why CSV import instead of open banking</h2>
          <p style={{ color: 'var(--text-secondary)', margin: 0 }}>
            Open banking and broker-linking aggregators need ongoing access to your accounts and typically store a
            copy of your data on their servers. CSV import works with platforms that offer no API, needs no stored credentials, and keeps
            the raw statement on your device. The trade-off is that you re-export files to refresh, rather than
            syncing automatically. Compare options in{' '}
            <Link href="/compare/uk-portfolio-trackers-without-open-banking" style={link}>
              UK portfolio trackers without open banking
            </Link>
            .
          </p>
        </section>
      </article>
    </>
  );
}
