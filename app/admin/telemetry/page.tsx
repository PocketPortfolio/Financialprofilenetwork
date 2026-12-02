'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useAuth } from '@/app/hooks/useAuth';
import { SovereignHeader } from '@/app/components/dashboard/SovereignHeader';
import { useGoogleDrive } from '@/app/hooks/useGoogleDrive';

type Bucket =
  | 'farm'
  | 'import'
  | 'brand'
  | 'brand_collision'
  | 'enterprise'
  | 'wm_advisor'
  | 'other';

type GscTotals = { clicks: number; impressions: number; ctr: number; position: number };

interface TelemetryPayload {
  generatedAt: string;
  windowDays: number;
  auth: { googleSa: boolean; googleSaEmail?: string | null; stripe: boolean; bing?: boolean };
  bing?: {
    configured: boolean;
    note: string;
    pocket: {
      siteUrl: string;
      totals: { clicks: number; impressions: number; ctr: number };
      cleanTotals: { clicks: number; impressions: number; ctr: number };
      collisionTotals: { clicks: number; impressions: number; ctr: number; impressionShare: number };
      topQueries: Array<{
        query: string;
        clicks: number;
        impressions: number;
        ctr: number;
        position: number;
        bucket: Bucket;
      }>;
    } | null;
    open: {
      siteUrl: string;
      totals: { clicks: number; impressions: number; ctr: number };
      cleanTotals: { clicks: number; impressions: number; ctr: number };
      topQueries: Array<{
        query: string;
        clicks: number;
        impressions: number;
        ctr: number;
        position: number;
        bucket: Bucket;
      }>;
    } | null;
  };
  pin: { paidKeys: number; mrrGbp: number; day28Pass: boolean; configured: boolean };
  gsc: {
    siteUrl: string;
    startDate: string;
    endDate: string;
    totals: GscTotals;
    cleanTotals: GscTotals;
    collisionTotals: GscTotals & { impressionShare: number };
    topQueries: Array<{
      query: string;
      clicks: number;
      impressions: number;
      ctr: number;
      position: number;
      bucket: Bucket;
    }>;
    signalQueries: Array<{ query: string; clicks: number; ctr: number; bucket: Bucket }>;
    clickShare: Record<Bucket, { clicks: number; share: number }>;
  } | null;
  gscOpen: TelemetryPayload['gsc'];
  pageMix: { farmPageShare: number; importPageShare: number };
  openPageMix: {
    blogFarmPageShare: number;
    pillarPageShare: number;
    pillarZeroClick: Array<{ page: string; impressions: number; position: number }>;
  };
  gscSites?: { pocket: string; open: string };
  ga4: {
    propertyId: string;
    sources: Array<{ sourceMedium: string; sessions: number; engagedSessions: number; avgEngagementSec: number }>;
    conversionEvents: Array<{ eventName: string; eventCount: number }>;
    enterpriseLandings: Array<{ landingPage: string; sessions: number; avgEngagementSec: number }>;
  } | null;
  aeoReferrals?: {
    windowDays: number;
    totalSessions: number;
    totalEngaged: number;
    byEngine: Array<{
      engine: string;
      sessions: number;
      engagedSessions: number;
      sources: string[];
    }>;
    aiInquiries: number;
    architectureCtaClicks: number;
    formSubmitted: number;
    note: string;
  };
  conversionFunnel?: {
    inquiries: number;
    qualifiedOpportunities: number;
    won: number;
    lost: number;
    byChannel: Record<string, number>;
    byPath?: Record<string, number>;
    last7DaysQualified: number;
    openSerpClicks: number;
    gaFormStarted: number;
    gaFormSubmitted: number;
    gaQualified: number;
    gaArchitectureCta?: number;
    scoreboard?: {
      targetPillarClicks14d: number;
      targetTaggedSubmits14d: number;
      targetQualifiedOpps14d: number;
      targetPaidKeys: number;
      note: string;
    };
    error?: string;
  };
  warnings: string[];
}

function apiDisabledWarning(warnings: string[] | undefined, prefix: 'GSC' | 'GA4'): boolean {
  return Boolean(
    warnings?.some(
      (w) =>
        w.startsWith(`${prefix}:`) &&
        (/has not been used/i.test(w) || /is disabled/i.test(w) || /SERVICE_DISABLED/i.test(w)),
    ),
  );
}

const BUCKET_COLOR: Record<Bucket, string> = {
  farm: 'rgba(239, 68, 68, 0.15)',
  import: 'rgba(245, 158, 11, 0.18)',
  brand: 'rgba(245, 158, 11, 0.1)',
  brand_collision: 'rgba(239, 68, 68, 0.22)',
  enterprise: 'rgba(16, 185, 129, 0.15)',
  wm_advisor: 'rgba(245, 158, 11, 0.22)',
  other: 'transparent',
};

const CLEAN_CTR_TARGET = 0.02; // 28d gate ≥ 2.0%

export default function AdminGrowthTelemetryPage() {
  const { user, isAuthenticated, loading } = useAuth();
  const { syncState } = useGoogleDrive();
  const [isAdmin, setIsAdmin] = useState(false);
  const [checkingAdmin, setCheckingAdmin] = useState(true);
  const [data, setData] = useState<TelemetryPayload | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loadingData, setLoadingData] = useState(true);

  useEffect(() => {
    const run = async () => {
      if (!user) {
        setIsAdmin(false);
        setCheckingAdmin(false);
        return;
      }
      try {
        const token = await user.getIdTokenResult();
        setIsAdmin(token.claims.admin === true);
      } catch {
        setIsAdmin(false);
      } finally {
        setCheckingAdmin(false);
      }
    };
    if (!loading) void run();
  }, [user, loading]);

  const load = useCallback(async () => {
    if (!isAdmin || !user) return;
    setLoadingData(true);
    setError(null);
    try {
      const token = await user.getIdToken(true);
      const res = await fetch(`/api/admin/telemetry?_=${Date.now()}`, {
        cache: 'no-store',
        headers: { Authorization: `Bearer ${token}` },
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to load telemetry');
      setData(json);
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : 'Failed to load telemetry');
    } finally {
      setLoadingData(false);
    }
  }, [isAdmin, user]);

  useEffect(() => {
    if (isAdmin && !checkingAdmin) void load();
  }, [isAdmin, checkingAdmin, load]);

  if (loading || checkingAdmin) {
    return (
      <div className="min-h-screen" style={{ background: 'var(--background)', color: 'var(--text)' }}>
        <SovereignHeader
          syncState={syncState.isSyncing ? 'syncing' : syncState.isConnected ? 'idle' : 'error'}
          lastSyncTime={syncState.lastSyncTime}
          user={user}
        />
        <p style={{ padding: '48px', textAlign: 'center', fontFamily: 'ui-monospace, monospace' }}>Loading…</p>
      </div>
    );
  }

  if (!isAuthenticated || !isAdmin) {
    return (
      <div className="min-h-screen" style={{ background: 'var(--background)', color: 'var(--text)' }}>
        <SovereignHeader
          syncState={syncState.isSyncing ? 'syncing' : syncState.isConnected ? 'idle' : 'error'}
          lastSyncTime={syncState.lastSyncTime}
          user={user}
        />
        <div style={{ maxWidth: 480, margin: '80px auto', textAlign: 'center' }}>
          <h1 style={{ fontSize: 22, marginBottom: 12 }}>Access Denied</h1>
          <p style={{ color: 'var(--text-muted)', marginBottom: 24 }}>
            Admin claim required. Sign out/in after `npm run set-admin`.
          </p>
          <Link href="/dashboard" style={{ color: 'var(--accent-warm)' }}>
            Return to dashboard
          </Link>
        </div>
      </div>
    );
  }

  const pin = data?.pin;
  const mix = data?.gsc?.clickShare;
  const openMix = data?.openPageMix;
  const openGsc = data?.gscOpen;
  const gaCsvImports =
    data?.ga4?.conversionEvents?.find((e) => e.eventName === 'csv_import_success')?.eventCount ??
    null;
  const gaDuConversions =
    data?.ga4?.conversionEvents?.find((e) => e.eventName === 'developer_utility_conversion')
      ?.eventCount ?? null;

  return (
    <div className="min-h-screen" style={{ background: 'var(--background)', color: 'var(--text)' }}>
      <SovereignHeader
        syncState={syncState.isSyncing ? 'syncing' : syncState.isConnected ? 'idle' : 'error'}
        lastSyncTime={syncState.lastSyncTime}
        user={user}
      />
      <main style={{ maxWidth: 1200, margin: '0 auto', padding: '32px 20px 80px' }}>
        <header style={{ marginBottom: 28, display: 'flex', justifyContent: 'space-between', gap: 16, flexWrap: 'wrap' }}>
          <div>
            <p
              style={{
                fontSize: 11,
                letterSpacing: '0.14em',
                textTransform: 'uppercase',
                color: 'var(--accent-warm)',
                fontFamily: 'ui-monospace, Menlo, monospace',
                marginBottom: 8,
              }}
            >
              Command HUD · last 28 days
            </p>
            <h1 style={{ fontSize: 28, fontWeight: 800, letterSpacing: '-0.03em' }}>Growth Telemetry</h1>
            <p style={{ color: 'var(--text-muted)', marginTop: 8, maxWidth: 640 }}>
              Board gates: paid Stripe keys → <strong style={{ color: 'var(--text)' }}>Clean CTR</strong> (ex
              pocketfolio / pocket folio collision) → import share → Open pillar clicks. Blended site CTR is
              deprecated for board briefs. Cached 2 minutes. Does not replace{' '}
              <Link href="/admin/analytics" style={{ color: 'var(--accent-warm)' }}>
                /admin/analytics
              </Link>
              .
            </p>
          </div>
          <button
            type="button"
            onClick={() => void load()}
            style={{
              alignSelf: 'flex-start',
              padding: '10px 16px',
              borderRadius: 8,
              border: '1px solid var(--accent-warm)',
              background: 'rgba(245, 158, 11, 0.12)',
              color: 'var(--accent-warm)',
              fontFamily: 'ui-monospace, monospace',
              fontWeight: 600,
              cursor: 'pointer',
            }}
          >
            Refresh
          </button>
        </header>

        {error && (
          <p style={{ color: '#f87171', fontFamily: 'ui-monospace, monospace', marginBottom: 16 }}>{error}</p>
        )}
        {data?.warnings?.map((w) => (
          <p key={w} style={{ color: 'var(--accent-warm)', fontSize: 13, fontFamily: 'ui-monospace, monospace', marginBottom: 8 }}>
            {w}
          </p>
        ))}

        {loadingData && !data ? (
          <p style={{ fontFamily: 'ui-monospace, monospace' }}>Fetching GSC / GA4 / Bing / Stripe…</p>
        ) : null}

        <section
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))',
            gap: 16,
            margin: '24px 0 32px',
          }}
        >
          <PinCard
            label="Paid Stripe keys"
            value={pin ? String(pin.paidKeys) : '—'}
            hint={pin?.day28Pass ? 'Day-28 gate PASS' : 'Day-28 gate FAIL · target ≥ 1'}
            pass={Boolean(pin?.day28Pass)}
          />
          <PinCard
            label="MRR (sponsor prices)"
            value={pin ? `£${pin.mrrGbp.toFixed(2)}` : '—'}
            hint="Stripe first-party · not GA4 MP"
          />
          <PinCard
            label="Clean CTR (ex-collision)"
            value={
              data?.gsc?.cleanTotals
                ? `${(data.gsc.cleanTotals.ctr * 100).toFixed(2)}%`
                : '—'
            }
            hint={
              data?.gsc?.cleanTotals
                ? `${data.gsc.cleanTotals.clicks} clk / ${data.gsc.cleanTotals.impressions} impr · gate ≥ ${(CLEAN_CTR_TARGET * 100).toFixed(0)}%`
                : 'Growth CTR — collision excluded'
            }
            pass={
              data?.gsc?.cleanTotals ? data.gsc.cleanTotals.ctr >= CLEAN_CTR_TARGET : undefined
            }
          />
          <PinCard
            label="Collision (excluded)"
            value={
              data?.gsc?.collisionTotals
                ? `${Math.round(data.gsc.collisionTotals.impressionShare * 100)}% impr`
                : '—'
            }
            hint={
              data?.gsc?.collisionTotals
                ? `CTR ${(data.gsc.collisionTotals.ctr * 100).toFixed(2)}% · never a success gate · do not reclaim`
                : 'pocketfolio / pocket folio*'
            }
            pass={false}
          />
          <PinCard
            label="Farm query click share"
            value={mix ? `${Math.round(mix.farm.share * 100)}%` : '—'}
            hint="Clean clicks only · target under 50%"
            pass={mix ? mix.farm.share < 0.5 : undefined}
          />
          <PinCard
            label="Import query click share"
            value={mix ? `${Math.round(mix.import.share * 100)}%` : '—'}
            hint="Clean clicks only · target ≥ 10% → 15%"
            pass={mix ? mix.import.share >= 0.1 : undefined}
          />
          <PinCard
            label="csv_import_success (GA4)"
            value={gaCsvImports != null ? String(gaCsvImports) : '—'}
            hint="Product signal → DU close path"
          />
          <PinCard
            label="DU conversions (GA4)"
            value={gaDuConversions != null ? String(gaDuConversions) : '—'}
            hint="Checkout MP — not a substitute for Stripe paid keys"
            pass={gaDuConversions != null ? gaDuConversions >= 1 : undefined}
          />
          <PinCard
            label="Open · blog farm page share"
            value={openMix ? `${Math.round(openMix.blogFarmPageShare * 100)}%` : '—'}
            hint="Lower is better — dev blog misallocation"
            pass={openMix ? openMix.blogFarmPageShare < 0.5 : undefined}
          />
          <PinCard
            label="Open · pillar page share"
            value={openMix ? `${Math.round(openMix.pillarPageShare * 100)}%` : '—'}
            hint="B2B architecture / learn / tier1"
            pass={openMix ? openMix.pillarPageShare >= 0.05 : undefined}
          />
          <PinCard
            label="Bing Pocket clicks (Web+Chat)"
            value={
              data?.bing?.pocket ? String(data.bing.pocket.totals.clicks) : data?.bing?.configured === false ? '—' : '—'
            }
            hint={
              data?.bing?.pocket
                ? `${data.bing.pocket.totals.impressions.toLocaleString()} impr · ${(data.bing.pocket.totals.ctr * 100).toFixed(2)}% CTR · Copilot surface`
                : data?.auth?.bing === false || data?.bing?.configured === false
                  ? 'Set BING_WEBMASTER_API_KEY on Vercel'
                  : 'Bing Webmaster · weekly lag OK'
            }
          />
          <PinCard
            label="Bing Open clicks (Web+Chat)"
            value={data?.bing?.open ? String(data.bing.open.totals.clicks) : '—'}
            hint={
              data?.bing?.open
                ? `${data.bing.open.totals.impressions.toLocaleString()} impr · clean ${data.bing.open.cleanTotals.clicks} clk`
                : 'openportfolio.co.uk · Copilot / Bing'
            }
          />
        </section>

        <section style={{ marginBottom: 32 }}>
          <h2
            style={{
              fontSize: 13,
              letterSpacing: '0.1em',
              textTransform: 'uppercase',
              color: 'var(--accent-warm)',
              fontFamily: 'ui-monospace, monospace',
              marginBottom: 8,
            }}
          >
            AEO referrals · ChatGPT / Perplexity / Claude / Gemini / Copilot
          </h2>
          <p style={{ fontSize: 13, color: 'var(--text-muted)', marginBottom: 12, maxWidth: 720 }}>
            {data?.aeoReferrals?.note ||
              'GA4 answer-engine referrers → sessions and Open AI-attributed inquiries. No raw GA4 dump required.'}
          </p>
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))',
              gap: 12,
              marginBottom: 12,
            }}
          >
            <PinCard
              label="AEO sessions (28d)"
              value={data?.aeoReferrals ? String(Math.round(data.aeoReferrals.totalSessions)) : '—'}
              hint={
                data?.aeoReferrals
                  ? `${Math.round(data.aeoReferrals.totalEngaged)} engaged`
                  : 'Needs GA4'
              }
            />
            {(data?.aeoReferrals?.byEngine ?? []).map((row) => (
              <PinCard
                key={row.engine}
                label={row.engine}
                value={String(Math.round(row.sessions))}
                hint={`${Math.round(row.engagedSessions)} engaged`}
              />
            ))}
            <PinCard
              label="AI → Open inquiries"
              value={data?.aeoReferrals ? String(data.aeoReferrals.aiInquiries) : '—'}
              hint="Firestore attributionChannel=ai"
            />
            <PinCard
              label="Architecture CTA"
              value={data?.aeoReferrals ? String(data.aeoReferrals.architectureCtaClicks) : '—'}
              hint="architecture_cta_click"
            />
            <PinCard
              label="Form submitted (GA4)"
              value={data?.aeoReferrals ? String(data.aeoReferrals.formSubmitted) : '—'}
              hint="homepage_form_submitted"
            />
          </div>
          {!data?.ga4 ? (
            <p style={{ fontSize: 13, color: 'var(--text-muted)', fontFamily: 'ui-monospace, monospace' }}>
              AEO pin waiting on GA4 (growth SA Viewer on property 501238770).
            </p>
          ) : data.aeoReferrals && data.aeoReferrals.totalSessions === 0 ? (
            <p style={{ fontSize: 13, color: 'var(--text-muted)', fontFamily: 'ui-monospace, monospace' }}>
              No answer-engine referrers in top GA4 sources this window (or zero AI traffic).
            </p>
          ) : null}
        </section>

        <section style={{ marginBottom: 32 }}>
          <h2
            style={{
              fontSize: 13,
              letterSpacing: '0.1em',
              textTransform: 'uppercase',
              color: 'var(--accent-warm)',
              fontFamily: 'ui-monospace, monospace',
              marginBottom: 12,
            }}
          >
            Open conversion funnel · SERP → form → qualified → key
          </h2>
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))',
              gap: 12,
              marginBottom: 12,
            }}
          >
            <PinCard
              label="Open SERP clicks"
              value={data?.conversionFunnel ? String(data.conversionFunnel.openSerpClicks) : '—'}
              hint={`Scoreboard ≥${data?.conversionFunnel?.scoreboard?.targetPillarClicks14d ?? 20} (14d)`}
              pass={
                data?.conversionFunnel
                  ? data.conversionFunnel.openSerpClicks >=
                    (data.conversionFunnel.scoreboard?.targetPillarClicks14d ?? 20)
                  : undefined
              }
            />
            <PinCard
              label="Architecture CTA (GA4)"
              value={
                data?.conversionFunnel
                  ? String(data.conversionFunnel.gaArchitectureCta ?? 0)
                  : '—'
              }
              hint="architecture_cta_click"
            />
            <PinCard
              label="Form started (GA4)"
              value={data?.conversionFunnel ? String(data.conversionFunnel.gaFormStarted) : '—'}
              hint="homepage_form_started"
            />
            <PinCard
              label="Form submitted"
              value={
                data?.conversionFunnel
                  ? String(
                      Math.max(
                        data.conversionFunnel.gaFormSubmitted,
                        data.conversionFunnel.inquiries +
                          data.conversionFunnel.qualifiedOpportunities +
                          data.conversionFunnel.won +
                          data.conversionFunnel.lost,
                      ),
                    )
                  : '—'
              }
              hint={`Firestore ≥${data?.conversionFunnel?.scoreboard?.targetTaggedSubmits14d ?? 5}`}
              pass={
                data?.conversionFunnel
                  ? data.conversionFunnel.inquiries +
                      data.conversionFunnel.qualifiedOpportunities >=
                    (data.conversionFunnel.scoreboard?.targetTaggedSubmits14d ?? 5)
                  : undefined
              }
            />
            <PinCard
              label="Qualified opps"
              value={
                data?.conversionFunnel
                  ? String(data.conversionFunnel.qualifiedOpportunities)
                  : '—'
              }
              hint={`Last 7d promote: ${data?.conversionFunnel?.last7DaysQualified ?? 0} · target ≥${data?.conversionFunnel?.scoreboard?.targetQualifiedOpps14d ?? 2}`}
              pass={
                data?.conversionFunnel
                  ? data.conversionFunnel.qualifiedOpportunities >=
                    (data.conversionFunnel.scoreboard?.targetQualifiedOpps14d ?? 2)
                  : undefined
              }
            />
            <PinCard
              label="Paid keys"
              value={pin ? String(pin.paidKeys) : '—'}
              hint="North star · day-28"
              pass={Boolean(pin?.day28Pass)}
            />
          </div>
          {data?.conversionFunnel?.byChannel &&
          Object.keys(data.conversionFunnel.byChannel).length > 0 ? (
            <div>
              <p style={{ fontSize: 13, color: 'var(--text-muted)', fontFamily: 'ui-monospace, monospace', margin: 0 }}>
                By channel:{' '}
                {Object.entries(data.conversionFunnel.byChannel)
                  .map(([k, v]) => `${k}=${v}`)
                  .join(' · ')}
                {' · '}
                <Link href="/admin/analytics" style={{ color: 'var(--accent-warm)' }}>
                  Promote leads in analytics →
                </Link>
              </p>
              {data.conversionFunnel.byPath &&
              Object.keys(data.conversionFunnel.byPath).length > 0 ? (
                <p
                  style={{
                    fontSize: 13,
                    color: 'var(--text-muted)',
                    fontFamily: 'ui-monospace, monospace',
                    margin: '8px 0 0',
                  }}
                >
                  By path:{' '}
                  {Object.entries(data.conversionFunnel.byPath)
                    .sort((a, b) => b[1] - a[1])
                    .slice(0, 8)
                    .map(([k, v]) => `${k}=${v}`)
                    .join(' · ')}
                </p>
              ) : null}
            </div>
          ) : (
            <p style={{ fontSize: 13, color: 'var(--text-muted)', fontFamily: 'ui-monospace, monospace' }}>
              No Open contact leads in window yet.{' '}
              <Link href="/admin/analytics" style={{ color: 'var(--accent-warm)' }}>
                /admin/analytics
              </Link>
            </p>
          )}
        </section>

        <section style={{ marginBottom: 24 }}>
          <h2 style={{ fontSize: 13, letterSpacing: '0.1em', textTransform: 'uppercase', color: 'var(--accent-warm)', fontFamily: 'ui-monospace, monospace', marginBottom: 12 }}>
            Pocket · {data?.gscSites?.pocket ?? 'sc-domain:pocketportfolio.app'}
          </h2>
        </section>

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(340px, 1fr))', gap: 20, marginBottom: 32 }}>
          <HudPanel title="GSC Pocket · top queries by clicks">
            {!data?.gsc ? (
              <p style={{ color: 'var(--text-muted)', fontSize: 13 }}>
                {apiDisabledWarning(data?.warnings, 'GSC')
                  ? 'Search Console API is disabled on GCP project 862430760996. Enable it as the project owner, wait ~1 minute, then Refresh.'
                  : `Add ${data?.auth?.googleSaEmail || 'the growth service account'} as Restricted on ${data?.gscSites?.pocket ?? 'sc-domain:pocketportfolio.app'}. Then Refresh.`}
              </p>
            ) : (
              <table style={{ width: '100%', fontSize: 13, borderCollapse: 'collapse', fontFamily: 'ui-monospace, monospace' }}>
                <thead>
                  <tr style={{ color: 'var(--text-muted)', textAlign: 'left' }}>
                    <th>Query</th>
                    <th>Clk</th>
                    <th>CTR</th>
                    <th>Bucket</th>
                  </tr>
                </thead>
                <tbody>
                  {data.gsc.topQueries.map((row) => (
                    <tr key={row.query} style={{ background: BUCKET_COLOR[row.bucket] }}>
                      <td style={{ padding: '6px 4px' }}>{row.query}</td>
                      <td>{row.clicks}</td>
                      <td>{(row.ctr * 100).toFixed(1)}%</td>
                      <td>{row.bucket}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
            {data?.gsc?.signalQueries?.length ? (
              <>
                <p style={{ marginTop: 16, fontSize: 12, color: 'var(--accent-warm)', letterSpacing: '0.06em', textTransform: 'uppercase' }}>
                  High-intent (import / brand / WM / enterprise)
                </p>
                <ul style={{ margin: '8px 0 0', paddingLeft: 18, fontSize: 13 }}>
                  {data.gsc.signalQueries.slice(0, 3).map((row) => (
                    <li key={row.query}>
                      {row.query} · {row.clicks} clicks · {(row.ctr * 100).toFixed(1)}% CTR · {row.bucket}
                    </li>
                  ))}
                </ul>
              </>
            ) : null}
          </HudPanel>

          <HudPanel title="GA4 · source / medium">
            {!data?.ga4 ? (
              <p style={{ color: 'var(--text-muted)', fontSize: 13 }}>
                {apiDisabledWarning(data?.warnings, 'GA4')
                  ? 'Analytics Data API is disabled on GCP project 862430760996. Enable it as the project owner, wait ~1 minute, then Refresh.'
                  : `Add ${data?.auth?.googleSaEmail || 'the growth service account'} as Viewer on GA4 property 501238770 (Admin → Property access management). Search Console Restricted is a different product. Then Refresh.`}
              </p>
            ) : (
              <table style={{ width: '100%', fontSize: 13, borderCollapse: 'collapse', fontFamily: 'ui-monospace, monospace' }}>
                <thead>
                  <tr style={{ color: 'var(--text-muted)', textAlign: 'left' }}>
                    <th>Source / medium</th>
                    <th>Sess</th>
                    <th>Engaged</th>
                  </tr>
                </thead>
                <tbody>
                  {data.ga4.sources.map((row) => (
                    <tr key={row.sourceMedium}>
                      <td style={{ padding: '6px 4px' }}>{row.sourceMedium}</td>
                      <td>{Math.round(row.sessions)}</td>
                      <td>{Math.round(row.engagedSessions)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </HudPanel>

          <HudPanel title="Leading conversions (not waitlist)">
            {!data?.ga4 ? (
              <p style={{ color: 'var(--text-muted)', fontSize: 13 }}>GA4 custom events: csv_import_success, newsroom_cta_click, advisor_tool, developer_utility_conversion.</p>
            ) : data.ga4.conversionEvents.length === 0 ? (
              <p style={{ color: 'var(--text-muted)', fontSize: 13 }}>No keyed conversion events in this window.</p>
            ) : (
              <ul style={{ margin: 0, paddingLeft: 18, fontSize: 13, fontFamily: 'ui-monospace, monospace' }}>
                {data.ga4.conversionEvents.map((ev) => (
                  <li key={ev.eventName}>
                    {ev.eventName}: {ev.eventCount}
                  </li>
                ))}
              </ul>
            )}
          </HudPanel>

          <HudPanel title="LinkedIn / organic → enterprise landings">
            {!data?.ga4?.enterpriseLandings?.length ? (
              <p style={{ color: 'var(--text-muted)', fontSize: 13 }}>
                Watch /tier1designpartner, /architecture, /for/advisors, /import/*, /learn/*, /newsroom after the
                LinkedIn post.
              </p>
            ) : (
              <ul style={{ margin: 0, paddingLeft: 18, fontSize: 13, fontFamily: 'ui-monospace, monospace' }}>
                {data.ga4.enterpriseLandings.map((row) => (
                  <li key={row.landingPage}>
                    {row.landingPage} · {Math.round(row.sessions)} sess · {Math.round(row.avgEngagementSec)}s
                  </li>
                ))}
              </ul>
            )}
          </HudPanel>
        </div>

        <section style={{ marginBottom: 24 }}>
          <h2 style={{ fontSize: 13, letterSpacing: '0.1em', textTransform: 'uppercase', color: 'var(--accent-warm)', fontFamily: 'ui-monospace, monospace', marginBottom: 12 }}>
            Open Portfolio · {data?.gscSites?.open ?? 'sc-domain:openportfolio.co.uk'}
          </h2>
        </section>

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(340px, 1fr))', gap: 20 }}>
          <HudPanel title="GSC Open · top queries (AEO perimeter)">
            {!openGsc ? (
              <p style={{ color: 'var(--text-muted)', fontSize: 13 }}>
                {data?.warnings?.some((w) => w.startsWith('GSC Open:') && /403|permission|denied/i.test(w))
                  ? `Grant ${data?.auth?.googleSaEmail || 'the growth SA'} Restricted access on ${data?.gscSites?.open ?? 'sc-domain:openportfolio.co.uk'} in GSC → Settings → Users.`
                  : `Open GSC unavailable. Add SA on ${data?.gscSites?.open ?? 'sc-domain:openportfolio.co.uk'} (Restricted).`}
              </p>
            ) : (
              <>
                <p style={{ fontSize: 12, color: 'var(--text-muted)', margin: '0 0 12px', fontFamily: 'ui-monospace, monospace' }}>
                  {openGsc.totals.clicks} clicks · {openGsc.totals.impressions.toLocaleString()} imp · {(openGsc.totals.ctr * 100).toFixed(2)}% CTR · pos {openGsc.totals.position.toFixed(1)}
                </p>
                <table style={{ width: '100%', fontSize: 13, borderCollapse: 'collapse', fontFamily: 'ui-monospace, monospace' }}>
                  <thead>
                    <tr style={{ color: 'var(--text-muted)', textAlign: 'left' }}>
                      <th>Query</th>
                      <th>Clk</th>
                      <th>Imp</th>
                      <th>Bucket</th>
                    </tr>
                  </thead>
                  <tbody>
                    {openGsc.topQueries.map((row) => (
                      <tr key={row.query} style={{ background: BUCKET_COLOR[row.bucket] }}>
                        <td style={{ padding: '6px 4px' }}>{row.query || '(empty)'}</td>
                        <td>{row.clicks}</td>
                        <td>{row.impressions}</td>
                        <td>{row.bucket}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </>
            )}
          </HudPanel>

          <HudPanel title="GSC Open · pillar CTR gap (imp, 0 clicks)">
            {!openMix?.pillarZeroClick?.length ? (
              <p style={{ color: 'var(--text-muted)', fontSize: 13 }}>
                {openGsc
                  ? 'No pillar URLs with impressions and zero clicks in this window — or SA not granted yet.'
                  : 'Requires Open GSC access. URL Inspection targets: /architecture, /learn/*, /tier1designpartner.'}
              </p>
            ) : (
              <ul style={{ margin: 0, paddingLeft: 18, fontSize: 13, fontFamily: 'ui-monospace, monospace' }}>
                {openMix.pillarZeroClick.map((row) => (
                  <li key={row.page}>
                    {row.page} · {row.impressions} imp · pos {row.position.toFixed(1)}
                  </li>
                ))}
              </ul>
            )}
          </HudPanel>
        </div>

        <section style={{ marginTop: 32, marginBottom: 24 }}>
          <h2
            style={{
              fontSize: 13,
              letterSpacing: '0.1em',
              textTransform: 'uppercase',
              color: 'var(--accent-warm)',
              fontFamily: 'ui-monospace, monospace',
              marginBottom: 8,
            }}
          >
            Bing · Copilot retrieval surface (Web + Chat)
          </h2>
          <p style={{ fontSize: 13, color: 'var(--text-muted)', marginBottom: 12, maxWidth: 720 }}>
            Command pin only. Answer agents do not call this API — they crawl public pages / llms.txt that Bing
            indexes. Use these numbers to see if IndexNow + Open robots parity moved Bing/Copilot impressions.
          </p>
        </section>

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(340px, 1fr))', gap: 20 }}>
          <HudPanel title="Bing Pocket · top queries">
            {!data?.bing?.configured ? (
              <p style={{ color: 'var(--text-muted)', fontSize: 13 }}>
                Set <code>BING_WEBMASTER_API_KEY</code> (Bing Webmaster → Settings → API Access). Match{' '}
                <code>BING_SITE_URL_POCKET</code> to the verified property URL.
              </p>
            ) : !data.bing.pocket ? (
              <p style={{ color: 'var(--text-muted)', fontSize: 13 }}>
                {data.bing.note || 'Pocket Bing fetch failed — check siteUrl trailing slash vs verified property.'}
              </p>
            ) : data.bing.pocket.topQueries.length === 0 ? (
              <p style={{ color: 'var(--text-muted)', fontSize: 13 }}>
                No query rows yet (fresh property / weekly lag). Totals: {data.bing.pocket.totals.clicks} clk /{' '}
                {data.bing.pocket.totals.impressions} impr.
              </p>
            ) : (
              <table style={{ width: '100%', fontSize: 13, borderCollapse: 'collapse', fontFamily: 'ui-monospace, monospace' }}>
                <thead>
                  <tr style={{ color: 'var(--text-muted)', textAlign: 'left' }}>
                    <th>Query</th>
                    <th>Clk</th>
                    <th>Imp</th>
                    <th>Bucket</th>
                  </tr>
                </thead>
                <tbody>
                  {data.bing.pocket.topQueries.slice(0, 10).map((row) => (
                    <tr key={row.query} style={{ background: BUCKET_COLOR[row.bucket] }}>
                      <td style={{ padding: '6px 4px' }}>{row.query}</td>
                      <td>{row.clicks}</td>
                      <td>{row.impressions}</td>
                      <td>{row.bucket}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </HudPanel>

          <HudPanel title="Bing Open · top queries (AEO / Copilot)">
            {!data?.bing?.configured ? (
              <p style={{ color: 'var(--text-muted)', fontSize: 13 }}>
                Same API key covers both verified hosts. Set <code>BING_SITE_URL_OPEN</code> to the exact Bing
                property string.
              </p>
            ) : !data.bing.open ? (
              <p style={{ color: 'var(--text-muted)', fontSize: 13 }}>
                {data.bing.note || 'Open Bing fetch failed.'}
              </p>
            ) : data.bing.open.topQueries.length === 0 ? (
              <p style={{ color: 'var(--text-muted)', fontSize: 13 }}>
                No query rows yet. Totals: {data.bing.open.totals.clicks} clk / {data.bing.open.totals.impressions}{' '}
                impr · clean {data.bing.open.cleanTotals.clicks} clk.
              </p>
            ) : (
              <table style={{ width: '100%', fontSize: 13, borderCollapse: 'collapse', fontFamily: 'ui-monospace, monospace' }}>
                <thead>
                  <tr style={{ color: 'var(--text-muted)', textAlign: 'left' }}>
                    <th>Query</th>
                    <th>Clk</th>
                    <th>Imp</th>
                    <th>Bucket</th>
                  </tr>
                </thead>
                <tbody>
                  {data.bing.open.topQueries.slice(0, 10).map((row) => (
                    <tr key={row.query} style={{ background: BUCKET_COLOR[row.bucket] }}>
                      <td style={{ padding: '6px 4px' }}>{row.query}</td>
                      <td>{row.clicks}</td>
                      <td>{row.impressions}</td>
                      <td>{row.bucket}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </HudPanel>
        </div>

        <p style={{ marginTop: 28, fontSize: 12, color: 'var(--text-muted)', fontFamily: 'ui-monospace, monospace' }}>
          {data?.generatedAt ? `Generated ${data.generatedAt}` : ''}
          {data?.gsc
            ? ` · Pocket page farm ${Math.round((data.pageMix.farmPageShare ?? 0) * 100)}% · import ${Math.round((data.pageMix.importPageShare ?? 0) * 100)}%`
            : ' · Pocket page mix waiting on GSC'}
          {openMix
            ? ` · Open blog farm ${Math.round(openMix.blogFarmPageShare * 100)}% · pillar ${Math.round(openMix.pillarPageShare * 100)}%`
            : ' · Open page mix waiting on GSC'}
          {data?.bing?.configured ? ' · Bing pin live' : ' · Bing pin waiting on API key'}
        </p>
      </main>
    </div>
  );
}

function PinCard({
  label,
  value,
  hint,
  pass,
}: {
  label: string;
  value: string;
  hint: string;
  pass?: boolean;
}) {
  return (
    <div
      style={{
        padding: 18,
        borderRadius: 12,
        border: '1px solid var(--border-subtle)',
        background: 'var(--surface)',
      }}
    >
      <p style={{ fontSize: 11, letterSpacing: '0.08em', textTransform: 'uppercase', color: 'var(--text-muted)' }}>{label}</p>
      <p style={{ fontSize: 32, fontWeight: 800, color: pass === false ? '#f87171' : 'var(--accent-warm)', margin: '8px 0 4px' }}>
        {value}
      </p>
      <p style={{ fontSize: 12, color: 'var(--text-muted)' }}>{hint}</p>
    </div>
  );
}

function HudPanel({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section
      style={{
        padding: 18,
        borderRadius: 12,
        border: '1px solid var(--border-subtle)',
        background: 'var(--surface)',
      }}
    >
      <h2 style={{ fontSize: 14, margin: '0 0 12px', color: 'var(--accent-warm)', fontFamily: 'ui-monospace, monospace' }}>
        {title}
      </h2>
      {children}
    </section>
  );
}
