'use client';

import { trackEvent } from '@/app/lib/analytics/events';

const DILIGENCE_MAIL =
  'mailto:ceo@pocketportfolio.app?subject=Open%20Portfolio%20Architecture%20Review&body=We%20reviewed%20openportfolio.co.uk%2Farchitecture%20and%20want%20a%20CTO%2FCISO%20architecture%20review.';

type Props = {
  /** Only the first instance on the page should own #contact. */
  anchorId?: string;
  /** In-page form anchor (Firestore B2B contact). Default: architecture-contact. */
  formHref?: string;
};

/**
 * /architecture conversion CTA — Firestore B2B contact only.
 * No Cal.com / Calendly. Leads land in open_portfolio_contact_leads → admin analytics.
 */
export default function ArchitectureBookingCta({
  anchorId = 'contact',
  formHref = '/architecture#architecture-contact',
}: Props) {
  return (
    <section
      id={anchorId || undefined}
      aria-label="Request architecture review"
      style={{
        marginBottom: 28,
        padding: '20px 22px',
        border: '1px solid var(--accent-warm)',
        borderRadius: 12,
        background: 'var(--surface)',
      }}
    >
      <p
        style={{
          margin: '0 0 8px',
          fontSize: 12,
          fontWeight: 700,
          letterSpacing: '0.1em',
          textTransform: 'uppercase',
          color: 'var(--accent-warm)',
          fontFamily: 'ui-monospace, monospace',
        }}
      >
        Next step for CTOs / CISOs
      </p>
      <h2 style={{ margin: '0 0 8px', fontSize: 20, fontWeight: 800, color: 'var(--text)' }}>
        Request an architecture review
      </h2>
      <p style={{ margin: '0 0 16px', fontSize: 15, color: 'var(--text-secondary)', lineHeight: 1.6 }}>
        Tell us where client data lives today and what AI should do. We map the BYOC boundary —
        edge ingestion, bounded summary, forgetful hop — and whether a design partnership fits.
        Submissions land in Open B2B contact for CCO follow-up.
      </p>

      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center' }}>
        <a
          href={formHref}
          onClick={() =>
            trackEvent('architecture_cta_click', {
              cta: 'request_review_form',
              source_path: '/architecture',
            })
          }
          style={{
            display: 'inline-block',
            border: 'none',
            background: 'var(--accent-warm)',
            color: 'var(--on-accent)',
            fontWeight: 800,
            padding: '12px 18px',
            borderRadius: 8,
            fontSize: 14,
            textDecoration: 'none',
          }}
        >
          Request architecture review →
        </a>

        <a
          href={DILIGENCE_MAIL}
          onClick={() =>
            trackEvent('architecture_cta_click', {
              cta: 'email_ceo',
              source_path: '/architecture',
            })
          }
          style={{
            display: 'inline-block',
            padding: '12px 18px',
            borderRadius: 8,
            border: '2px solid var(--accent-warm)',
            color: 'var(--text)',
            fontWeight: 700,
            fontSize: 14,
            textDecoration: 'none',
          }}
        >
          Or email ceo@pocketportfolio.app
        </a>
      </div>

      <p
        style={{
          margin: '12px 0 0',
          fontSize: 12,
          color: 'var(--text-muted)',
          fontFamily: 'ui-monospace, monospace',
        }}
      >
        Same pipe as Open home contact → Firestore → /admin/analytics (B2B).
      </p>
    </section>
  );
}
