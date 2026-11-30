import type { Metadata } from 'next';

/**
 * /login must not rank. Naming competitor spellings in meta previously trained
 * Google to show us for pocketfolio-class queries (esp. “pocket folio login”).
 */
export const loginMetadata: Metadata = {
  title: 'Pocket Portfolio Sign In',
  description:
    'Sign in to Pocket Portfolio (pocketportfolio.app). Private local-first dashboard — Google or Microsoft sign-in, on-device ledger, optional Drive sync.',
  keywords: [
    'pocket portfolio sign in',
    'local-first portfolio sign in',
  ],
  alternates: {
    canonical: 'https://www.pocketportfolio.app/login',
  },
  openGraph: {
    title: 'Pocket Portfolio Sign In',
    description:
      'Sign in to Pocket Portfolio (pocketportfolio.app). Private local-first dashboard — your ledger stays on your device.',
    url: 'https://www.pocketportfolio.app/login',
    type: 'website',
  },
  robots: {
    index: false,
    follow: true,
  },
};
