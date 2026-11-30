import { describe, expect, it } from 'vitest';
import { siteConfig } from '../../app/lib/seo/meta';
import { RETAIL_LANDING_COPY } from '../../lib/landing-retail-copy';
import { loginMetadata } from '../../app/login/login-seo';

/** Tokens that train Google to match pocketfolio-class queries. */
const COLLISION_RE =
  /\bpocketfolio\b|\bpocket\s+folio\b|pocketfolio\.com|not\s+pocketfolio|not\s+pocket\s+folio/i;

function assertNoCollisionTokens(label: string, value: string | undefined | null) {
  expect(value, label).toBeTruthy();
  expect(String(value), label).not.toMatch(COLLISION_RE);
}

describe('SERP collision token ban (Option A kill path)', () => {
  it('siteConfig title/description/keywords never name competitor spellings', () => {
    assertNoCollisionTokens('title', siteConfig.title);
    assertNoCollisionTokens('description', siteConfig.description);
    for (const kw of siteConfig.keywords) {
      assertNoCollisionTokens(`keyword:${kw}`, kw);
    }
    for (const alt of siteConfig.alternateNames) {
      assertNoCollisionTokens(`alternateName:${alt}`, alt);
    }
  });

  it('homepage brand line is domain-only (no competitor tokens)', () => {
    assertNoCollisionTokens(
      'brandDisambiguation',
      RETAIL_LANDING_COPY.hero.brandDisambiguation
    );
    expect(RETAIL_LANDING_COPY.hero.brandDisambiguation).toMatch(/pocketportfolio\.app/i);
  });

  it('/login is noindex and free of collision tokens', () => {
    expect(loginMetadata.robots).toMatchObject({ index: false, follow: true });
    assertNoCollisionTokens('login title', String(loginMetadata.title));
    assertNoCollisionTokens('login description', loginMetadata.description);
    assertNoCollisionTokens(
      'login og title',
      loginMetadata.openGraph && 'title' in loginMetadata.openGraph
        ? String(loginMetadata.openGraph.title)
        : ''
    );
    assertNoCollisionTokens(
      'login og description',
      loginMetadata.openGraph && 'description' in loginMetadata.openGraph
        ? String(loginMetadata.openGraph.description)
        : ''
    );
  });
});
