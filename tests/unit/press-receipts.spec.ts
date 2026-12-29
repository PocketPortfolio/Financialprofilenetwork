/**
 * Public /press receipts must not reprint removed April traction.
 * /press and openportfolio.co.uk/press share app/press/page.tsx.
 */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';

import {
  NUMBERS_SNAPSHOT,
  publicPressReceipts,
} from '../../lib/canonical-claims';
import { withLiveNpmReceipts } from '../../lib/npm-live-receipts';

const PRESS_PAGE = readFileSync(join(__dirname, '../../app/press/page.tsx'), 'utf8');

describe('Public /press receipts', () => {
  test('press page filters through the public receipt allow-list', () => {
    expect(PRESS_PAGE).toContain('publicPressReceipts');
    expect(PRESS_PAGE).not.toContain('GA4 dashboard');
  });

  test('public rows omit TRAC-07, TRAC-09, TRAC-12 and the removed figures', () => {
    const rows = publicPressReceipts(
      withLiveNpmReceipts(NUMBERS_SNAPSHOT, {
        totalDownloads: 20000,
        last30DaysDownloads: 300,
        lastUpdated: '2026-12-29T00:00:00.000Z',
        source: 'live',
      }),
    );
    const ids = rows.map((r) => r.numbersPackRowId);
    const printed = JSON.stringify(rows);

    expect(ids).toContain('TRAC-01');
    expect(ids).toContain('TRAC-02');
    expect(ids).toContain('TRAC-11');
    expect(ids).toContain('SDK-04');
    expect(ids).not.toContain('TRAC-07');
    expect(ids).not.toContain('TRAC-09');
    expect(ids).not.toContain('TRAC-12');
    expect(printed).not.toContain('4669');
    expect(printed).not.toContain('4,669');
    expect(printed).not.toContain('176000');
    expect(printed).not.toContain('176,000');
    expect(printed).not.toContain('TRAC-12');
    expect(rows.some((r) => r.value === 822)).toBe(false);
  });
});
