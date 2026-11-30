'use client';

import Link from 'next/link';
import { trackEvent } from '@/app/lib/analytics/events';

const DILIGENCE_MAIL =
  'mailto:ceo@pocketportfolio.app?subject=Open%20Portfolio%20Architecture%20Review&body=We%20reviewed%20openportfolio.co.uk%2Farchitecture%20and%20want%20to%20book%20a%2030-minute%20architecture%20review.';

/** Cal.com / Calendly (or equivalent). Set on Vercel + local .env*.local. */
const BOOKING_URL = (process.env.NEXT_PUBLIC_OPEN_BOOKING_URL || '').trim();

type Props = {
  /** Only the first instance on the page should own #contact. */
  anchorId?: string;
};

function appendUtmPreserve(url: string): string {
  if (typeof window === 'undefined') return url;
  try {
    const target = new URL(url, window.location.origin);
    const here = new URLSearchParams(window.location.search);
    for (const key of ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content']) {
      const v = here.get(key);
      if (v && !target.searchParams.has(key)) target.searchParams.set(key, v);
    }
    return target.toString();
  } catch {
    return url;
  }
}

/**
 * Above-fold conversion CTA for /architecture — primary path is a real 30-min slot
 * when NEXT_PUBLIC_OPEN_BOOKING_URL is set; otherwise in-page contact form.
 */
export default function ArchitectureBookingCta({ anchorId = 'contact' }: Props) {
  const hasExternalBooking = /^https?:\/\//i.test(BOOKING_URL);

  return (
    <section
      id={anchorId || undefined}
      aria-label="Book architecture review"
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
        Book a 30-minute architecture review
      </h2>
      <p style={{ margin: '0 0 16px', fontSize: 15, color: 'var(--text-secondary)', lineHeight: 1.6 }}>
        Tell us where client data lives today and what AI should do. We map the BYOC boundary —
        edge ingestion, bounded summary, forgetful hop — and whether a design partnership fits.
      </p>

      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center' }}>
        {hasExternalBooking ? (
          <a
            href={BOOKING_URL}
            target="_blank"
            rel="noopener noreferrer"
            onClick={(e) => {
              const href = appendUtmPreserve(BOOKING_URL);
              if (href !== BOOKING_URL) {
                e.preventDefault();
                window.open(href, '_blank', 'noopener,noreferrer');
              }
              trackEvent('architecture_cta_click', {
                cta: 'book_review_calendar',
                source_path: '/architecture',
              });
            }}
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
            Book a 30-minute architecture review →
          </a>
        ) : (
          <Link
            href="/#contact"
            onClick={() =>
              trackEvent('architecture_cta_click', {
                cta: 'book_review',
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
            Book a 30-minute architecture review →
          </Link>
        )}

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
      {!hasExternalBooking ? (
        <p
          style={{
            margin: '12px 0 0',
            fontSize: 12,
            color: 'var(--text-muted)',
            fontFamily: 'ui-monospace, monospace',
          }}
        >
          Platform: set NEXT_PUBLIC_OPEN_BOOKING_URL to a live Cal.com / Calendly 30-min slot.
        </p>
      ) : null}
    </section>
  );
}
