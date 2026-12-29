import type { ReactNode } from 'react';
import Link from 'next/link';
import ProductionNavbar from '@/app/components/marketing/ProductionNavbar';
import SEOPageTracker from '@/app/components/SEOPageTracker';

export type CompareTableData = {
  caption: string;
  columns: readonly string[];
  rows: ReadonlyArray<{ label: string; values: readonly string[] }>;
};

const cell: React.CSSProperties = {
  border: '1px solid var(--border-subtle)',
  padding: '8px 10px',
  textAlign: 'left',
  verticalAlign: 'top',
};

export function CompareTable({ caption, columns, rows }: CompareTableData) {
  return (
    <div style={{ overflowX: 'auto', margin: '0 0 8px' }}>
      <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 14, background: 'var(--surface)' }}>
        <caption style={{ textAlign: 'left', fontSize: 12, color: 'var(--text-secondary)', paddingBottom: 6 }}>
          {caption}
        </caption>
        <thead>
          <tr>
            <th scope="col" style={cell}>&nbsp;</th>
            {columns.map((c, i) => (
              <th key={c} scope="col" style={{ ...cell, color: i === 0 ? 'var(--accent-warm)' : 'var(--text)' }}>
                {c}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.label}>
              <th scope="row" style={{ ...cell, fontWeight: 600 }}>{r.label}</th>
              {r.values.map((v, i) => (
                <td key={i} style={{ ...cell, color: 'var(--text-secondary)' }}>{v}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function CompareSection({ heading, children }: { heading: string; children: ReactNode }) {
  return (
    <section style={{ marginBottom: 32 }}>
      <h2 style={{ fontSize: 22, fontWeight: 700, marginBottom: 10 }}>{heading}</h2>
      <div style={{ color: 'var(--text-secondary)' }}>{children}</div>
    </section>
  );
}

export default function CompareShell({
  breadcrumb,
  title,
  intro,
  lastReviewed,
  reviewNote,
  jsonLd,
  children,
}: {
  breadcrumb: string;
  title: string;
  intro: ReactNode;
  lastReviewed: string;
  reviewNote?: string;
  jsonLd: object;
  children: ReactNode;
}) {
  return (
    <>
      <ProductionNavbar />
      <SEOPageTracker />
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }} />
      <div style={{ minHeight: '100vh', background: 'var(--bg)', color: 'var(--text)' }}>
        <article style={{ maxWidth: 900, margin: '0 auto', padding: 'clamp(24px, 5vw, 48px) 20px', lineHeight: 1.65 }}>
          <nav style={{ marginBottom: 20, fontSize: 14 }}>
            <Link href="/" style={{ color: 'var(--text-secondary)', textDecoration: 'none' }}>Home</Link>
            <span style={{ margin: '0 8px', color: 'var(--text-secondary)' }}>/</span>
            <span>{breadcrumb}</span>
          </nav>
          <header style={{ marginBottom: 28 }}>
            <h1 style={{ fontSize: 'clamp(28px, 4.5vw, 38px)', fontWeight: 800, lineHeight: 1.15, margin: '0 0 12px' }}>
              {title}
            </h1>
            <div style={{ fontSize: 17, color: 'var(--text-secondary)' }}>{intro}</div>
            <p style={{ fontSize: 12, color: 'var(--text-secondary)', fontFamily: 'var(--font-mono)', marginTop: 12 }}>
              Last reviewed {lastReviewed} ·{' '}
              {reviewNote ??
                "Vendor facts taken from each vendor's public site; check them for current pricing."}
            </p>
          </header>
          {children}
          <div style={{ marginTop: 32, display: 'flex', gap: 12, flexWrap: 'wrap' }}>
            <Link
              href="/import"
              style={{
                padding: '12px 22px',
                background: 'var(--accent-warm)',
                color: '#111',
                fontWeight: 700,
                borderRadius: 8,
                textDecoration: 'none',
              }}
            >
              Import a broker CSV (free)
            </Link>
          </div>
        </article>
      </div>
    </>
  );
}
