'use client';

import { Suspense } from 'react';
import { useLandingVariant } from '../hooks/useLandingVariant';
import { useLandingAbTelemetry } from '../hooks/useLandingAbTelemetry';
import LandingPage from './ControlLandingPage';
import RetailLandingPage from './RetailLandingPage';

function ControlLandingWithTelemetry() {
  useLandingAbTelemetry('control');
  return <LandingPage />;
}

function LandingVariantGateInner() {
  const variant = useLandingVariant();
  if (variant === 'retail') {
    return <RetailLandingPage />;
  }
  return <ControlLandingWithTelemetry />;
}

/**
 * useSearchParams bails the gate out of SSR, so the fallback is what crawlers and
 * answer engines receive. It must be the standing retail page, not a spinner.
 */
export default function LandingVariantGate() {
  return (
    <Suspense fallback={<RetailLandingPage />}>
      <LandingVariantGateInner />
    </Suspense>
  );
}
