import { createHmac, randomUUID, timingSafeEqual } from 'crypto';

export type HitlAction = 'approve' | 'reject';

export interface HitlTokenPayload {
  incident_id: string;
  patch_commit_sha: string;
  preview_deployment_id: string;
  action: HitlAction;
  jti: string;
  exp: number;
}

function getHitlSigningSecret(): string {
  const secret = process.env.HITL_SIGNING_SECRET?.trim();
  if (secret) return secret;
  if (process.env.NODE_ENV === 'production') {
    throw new Error('HITL_SIGNING_SECRET is required in production (never reuse CRON_SECRET)');
  }
  return 'dev-only-hitl-signing-secret';
}

function canonical(payload: Omit<HitlTokenPayload, 'action'> & { action?: HitlAction }): string {
  // action is included when signing action-specific tokens
  return [
    payload.incident_id,
    payload.patch_commit_sha,
    payload.preview_deployment_id,
    payload.action ?? '',
    payload.jti,
    String(payload.exp),
  ].join('|');
}

export function createHitlTokenPair(input: {
  incident_id: string;
  patch_commit_sha: string;
  preview_deployment_id: string;
  ttlSec?: number;
}): { jti: string; approveToken: string; rejectToken: string; exp: number } {
  return createHitlTokenPairForJti({
    ...input,
    jti: randomUUID(),
  });
}

/** Re-issue tokens for an existing incident jti (Platform E2E / dry-run include_tokens). */
export function createHitlTokenPairForJti(input: {
  incident_id: string;
  patch_commit_sha: string;
  preview_deployment_id: string;
  jti: string;
  ttlSec?: number;
}): { jti: string; approveToken: string; rejectToken: string; exp: number } {
  const exp = Math.floor(Date.now() / 1000) + (input.ttlSec ?? 60 * 60 * 12);
  const base = {
    incident_id: input.incident_id,
    patch_commit_sha: input.patch_commit_sha,
    preview_deployment_id: input.preview_deployment_id,
    jti: input.jti,
    exp,
  };
  const secret = getHitlSigningSecret();
  const sign = (action: HitlAction) => {
    const payload: HitlTokenPayload = { ...base, action };
    const body = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
    const sig = createHmac('sha256', secret).update(canonical(payload)).digest('base64url');
    return `${body}.${sig}`;
  };
  return {
    jti: input.jti,
    approveToken: sign('approve'),
    rejectToken: sign('reject'),
    exp,
  };
}

export function verifyHitlToken(token: string): HitlTokenPayload | null {
  const [body, sig] = token.split('.');
  if (!body || !sig) return null;
  try {
    const payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as HitlTokenPayload;
    if (!payload.incident_id || !payload.patch_commit_sha || !payload.jti || !payload.action) {
      return null;
    }
    if (!Number.isFinite(payload.exp) || payload.exp < Math.floor(Date.now() / 1000)) {
      return null;
    }
    const expected = createHmac('sha256', getHitlSigningSecret())
      .update(canonical(payload))
      .digest('base64url');
    if (
      expected.length !== sig.length ||
      !timingSafeEqual(Buffer.from(expected), Buffer.from(sig))
    ) {
      return null;
    }
    return payload;
  } catch {
    return null;
  }
}
