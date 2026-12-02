import { describe, expect, it } from 'vitest';
import { bingConfigured, bingOpenSiteUrl, bingPocketSiteUrl } from '../../lib/telemetry/bing-webmaster-client';
import { classifyGscQuery } from '../../lib/telemetry/classify-gsc-query';

describe('Bing Webmaster HUD client', () => {
  it('exposes pocket/open site URL defaults with trailing slash', () => {
    expect(bingPocketSiteUrl()).toMatch(/^https:\/\/www\.pocketportfolio\.app\/?/);
    expect(bingOpenSiteUrl()).toMatch(/^https:\/\/www\.openportfolio\.co\.uk\/?/);
  });

  it('reports configured=false without BING_WEBMASTER_API_KEY', () => {
    const prev = process.env.BING_WEBMASTER_API_KEY;
    delete process.env.BING_WEBMASTER_API_KEY;
    expect(bingConfigured()).toBe(false);
    if (prev !== undefined) process.env.BING_WEBMASTER_API_KEY = prev;
  });

  it('reuses GSC classifier for Bing query buckets (collision quarantine)', () => {
    expect(classifyGscQuery('pocket folio login')).toBe('brand_collision');
    expect(classifyGscQuery('sovereign ai wealth-tech architecture')).toBe('enterprise');
  });
});
