import { describe, expect, it } from 'vitest';
import { buildAeoReferralsPin, classifyAeoSourceMedium } from '../../lib/telemetry/aeo-referrals';

describe('AEO referrals pin', () => {
  it('classifies answer-engine source/medium rows', () => {
    expect(classifyAeoSourceMedium('chatgpt.com / ai-assistant')).toBe('chatgpt');
    expect(classifyAeoSourceMedium('perplexity.ai / referral')).toBe('perplexity');
    expect(classifyAeoSourceMedium('claude.ai / referral')).toBe('claude');
    expect(classifyAeoSourceMedium('gemini.google.com / referral')).toBe('gemini');
    expect(classifyAeoSourceMedium('copilot.microsoft.com / referral')).toBe('copilot');
    expect(classifyAeoSourceMedium('google / organic')).toBeNull();
  });

  it('rolls up sessions and AI inquiries without raw GA4 dump', () => {
    const pin = buildAeoReferralsPin({
      sources: [
        { sourceMedium: 'chatgpt.com / ai-assistant', sessions: 29, engagedSessions: 19 },
        { sourceMedium: 'perplexity.ai / referral', sessions: 4, engagedSessions: 2 },
        { sourceMedium: 'google / organic', sessions: 170, engagedSessions: 99 },
      ],
      aiInquiries: 1,
      architectureCtaClicks: 3,
      formSubmitted: 2,
    });
    expect(pin.totalSessions).toBe(33);
    expect(pin.byEngine.find((e) => e.engine === 'chatgpt')?.sessions).toBe(29);
    expect(pin.byEngine.find((e) => e.engine === 'perplexity')?.sessions).toBe(4);
    expect(pin.aiInquiries).toBe(1);
  });
});
