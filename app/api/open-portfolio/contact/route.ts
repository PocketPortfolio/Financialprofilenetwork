import { NextRequest, NextResponse } from 'next/server';
import { recordOpenPortfolioContactLead } from '@/lib/open-portfolio/contact-leads-firestore';
import { notifyEnterpriseLeadSlack } from '@/lib/open-portfolio/enterprise-lead-slack';
import { parseAttributionChannel } from '@/lib/open-portfolio/attribution-channel';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const fetchCache = 'force-no-store';

/**
 * POST /api/open-portfolio/contact
 *
 * Accepts Open Portfolio (B2B) contact-form submissions and writes them to
 * Firestore. Reads surface in /admin/analytics via getOpenPortfolioLeadsAnalytics.
 *
 * Returns 200 on success, 400 on validation failure, 500 on persistence failure.
 * No tier or auth gate — this is the top-of-funnel capture for institutional
 * leads. Rate-limited by Vercel's default edge protections; if abuse becomes
 * an issue we can layer the existing rateLimit helper later.
 */

const VALID_CONTEXTS = new Set([
  'design-partner',
  'architecture-review',
  'sdk-embed',
  'general',
  // Legacy values still accepted for in-flight clients
  'tier1',
  'design-challenge',
  'investor',
  'grant',
]);
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export async function POST(request: NextRequest) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
  }

  if (!body || typeof body !== 'object') {
    return NextResponse.json({ error: 'Invalid payload' }, { status: 400 });
  }

  const b = body as Record<string, unknown>;
  const email = typeof b.email === 'string' ? b.email.trim() : '';
  const message = typeof b.message === 'string' ? b.message.trim() : '';
  const company = typeof b.company === 'string' ? b.company.trim() : '';
  const role = typeof b.role === 'string' ? b.role.trim() : '';
  const context = typeof b.context === 'string' ? b.context.trim() : 'general';
  const source = typeof b.source === 'string' ? b.source.trim() : 'open_portfolio_landing';
  const pathRaw = typeof b.path === 'string' ? b.path.trim() : '';
  const path =
    pathRaw && pathRaw.startsWith('/') && pathRaw.length <= 300 ? pathRaw : undefined;
  const utmSource = typeof b.utmSource === 'string' ? b.utmSource.trim().slice(0, 120) : undefined;
  const utmMedium = typeof b.utmMedium === 'string' ? b.utmMedium.trim().slice(0, 120) : undefined;
  const utmCampaign =
    typeof b.utmCampaign === 'string' ? b.utmCampaign.trim().slice(0, 160) : undefined;
  const utmContent =
    typeof b.utmContent === 'string' ? b.utmContent.trim().slice(0, 160) : undefined;

  if (!email || !EMAIL_RE.test(email)) {
    return NextResponse.json({ error: 'A valid email is required' }, { status: 400 });
  }
  if (!company) {
    return NextResponse.json({ error: 'Company / organization is required.' }, { status: 400 });
  }
  if (!role) {
    return NextResponse.json({ error: 'Role is required.' }, { status: 400 });
  }
  if (!message || message.length < 8) {
    return NextResponse.json(
      { error: 'Please describe the perimeter problem you are solving (min 8 chars).' },
      { status: 400 },
    );
  }
  if (message.length > 4000) {
    return NextResponse.json({ error: 'Message too long (max 4000 chars).' }, { status: 400 });
  }
  if (!VALID_CONTEXTS.has(context)) {
    return NextResponse.json({ error: 'Invalid context.' }, { status: 400 });
  }
  if (company.length > 200 || role.length > 200) {
    return NextResponse.json({ error: 'Company or role too long.' }, { status: 400 });
  }

  const leadPayload = {
      email,
      company,
      role,
      message,
      context: context as
        | 'design-partner'
        | 'architecture-review'
        | 'sdk-embed'
        | 'general'
        | 'tier1'
        | 'design-challenge'
        | 'investor'
        | 'grant',
      source,
      attributionChannel: parseAttributionChannel(b.attributionChannel),
      path,
      utmSource,
      utmMedium,
      utmCampaign,
      utmContent,
    };

  try {
    await recordOpenPortfolioContactLead(leadPayload);
  } catch (e: unknown) {
    const m = e instanceof Error ? e.message : String(e);
    console.error('[open-portfolio/contact] persist failed:', m);
    return NextResponse.json({ error: 'Persistence failed. Please retry shortly.' }, { status: 500 });
  }

  // Wave 2 Pillar 3: best-effort Slack alert — never fail the HTTP response
  notifyEnterpriseLeadSlack(leadPayload).then((result) => {
    if (!result.ok) {
      console.warn('[open-portfolio/contact] Slack notify skipped:', result.error);
    }
  });

  return NextResponse.json({ ok: true }, { status: 200 });
}
