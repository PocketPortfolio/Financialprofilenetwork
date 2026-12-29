/**
 * Q1 P2 honesty gap-close: public compare, npm README, and Open Intelligence copy.
 */

import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';

import { OPEN_INTELLIGENCE } from '../../lib/canonical-claims';

const ROOT = join(__dirname, '../..');

const COMPARE_PAGE = readFileSync(join(ROOT, 'app/compare/[competitor]/page.tsx'), 'utf8');
const WEALTHFOLIO_PAGE = readFileSync(join(ROOT, 'app/compare/wealthfolio/page.tsx'), 'utf8');
const OI_PAGE = readFileSync(join(ROOT, 'app/open/open-intelligence/page.tsx'), 'utf8');
const GENERATOR = readFileSync(join(ROOT, 'scripts/generate-alias-packages.js'), 'utf8');
const IMPORTER_README = readFileSync(join(ROOT, 'packages/importer/README.md'), 'utf8');
const SYMBOL_PAGE = readFileSync(join(ROOT, 'app/s/[symbol]/page.tsx'), 'utf8');
const BROKER_IMPORT_PAGE = readFileSync(join(ROOT, 'app/import/[broker]/page.tsx'), 'utf8');
const IMPORT_CLIENT = readFileSync(join(ROOT, 'app/import/ImportClient.tsx'), 'utf8');
const LANDER_DROPZONE = readFileSync(join(ROOT, 'app/components/ImportLanderDropzone.tsx'), 'utf8');
const USE_TRADES = readFileSync(join(ROOT, 'app/hooks/useTrades.ts'), 'utf8');
const MOBILE_TICKER = readFileSync(join(ROOT, 'app/components/MobileTickerView.tsx'), 'utf8');
const DESKTOP_TICKER = readFileSync(join(ROOT, 'app/components/DesktopTerminalView.tsx'), 'utf8');
const SHEETS_PAGE = readFileSync(join(ROOT, 'app/tools/google-sheets-formula/page.tsx'), 'utf8');

const ALIAS_README_DIRS = [
  'koinly-csv-parser',
  'robinhood-csv-parser',
  'etoro-history-importer',
  'trading212-to-json',
  'fidelity-csv-export',
  'coinbase-transaction-parser',
  'turbotax-csv-parser',
  'ghostfolio-csv-parser',
  'sharesight-csv-parser',
] as const;

const FORBIDDEN_POCKET_COMPARE = [
  'No (optional)',
  'no signup required',
  'No Login Required',
  'No signup required',
  '100% private',
  'Full data privacy',
];

const ALWAYS_SIGN_IN = [
  'Import currently asks the visitor to sign in with Google or Microsoft',
  'Import currently asks you to sign in with Google or Microsoft',
  'Open Pocket Portfolio, sign in with Google or Microsoft, and import your broker CSV',
];

const PATH_B_SPLIT =
  '/import asks the visitor to sign in with Google or Microsoft. Broker import landers currently parse a CSV in the browser.';

describe('Legacy compare honesty copy', () => {
  test('migrated compare template uses CompareShell and the path B import split', () => {
    expect(COMPARE_PAGE).toContain('CompareShell');
    expect(COMPARE_PAGE).toContain('Sign in with Google or Microsoft');
    expect(COMPARE_PAGE).toContain(PATH_B_SPLIT);
    expect(COMPARE_PAGE).toContain('Sign-in is required for Drive or OneDrive sync.');
    for (const banned of FORBIDDEN_POCKET_COMPARE) {
      expect(COMPARE_PAGE).not.toContain(banned);
    }
    for (const banned of ALWAYS_SIGN_IN) {
      expect(COMPARE_PAGE).not.toContain(banned);
    }
  });

  test('Wealthfolio Pocket account cell stays honest; competitor no-account cell is left alone', () => {
    expect(WEALTHFOLIO_PAGE).toContain("'Sign in with Google or Microsoft'");
    expect(WEALTHFOLIO_PAGE).toContain("'No account or sign-up needed'");
  });
});

describe('Alias and importer README honesty copy', () => {
  test('generator no longer writes a no-signup line or an always-sign-in import line', () => {
    expect(GENERATOR).not.toMatch(/no signup required/i);
    expect(GENERATOR).toContain(PATH_B_SPLIT);
    for (const banned of ALWAYS_SIGN_IN) {
      expect(GENERATOR).not.toContain(banned);
    }
  });

  test('named alias READMEs match the path B import split', () => {
    for (const dir of ALIAS_README_DIRS) {
      const readme = readFileSync(join(ROOT, 'packages/aliases', dir, 'README.md'), 'utf8');
      expect(readme, dir).not.toMatch(/no signup required/i);
      expect(readme, dir).toContain(PATH_B_SPLIT);
      for (const banned of ALWAYS_SIGN_IN) {
        expect(readme, dir).not.toContain(banned);
      }
    }
  });

  test('importer README matches the path B import split', () => {
    expect(IMPORTER_README).not.toMatch(/No signup required/);
    expect(IMPORTER_README).toContain(PATH_B_SPLIT);
    for (const banned of ALWAYS_SIGN_IN) {
      expect(IMPORTER_README).not.toContain(banned);
    }
  });

  test('repo package homepages no longer point at /press', () => {
    const packageFiles = [
      join(ROOT, 'packages/importer/package.json'),
      ...readdirSync(join(ROOT, 'packages/aliases')).map((dir) =>
        join(ROOT, 'packages/aliases', dir, 'package.json'),
      ),
    ];
    for (const file of packageFiles) {
      const pkg = JSON.parse(readFileSync(file, 'utf8')) as { homepage?: string };
      expect(pkg.homepage, file).toBe('https://www.pocketportfolio.app');
    }
  });
});

describe('Open Intelligence next briefing', () => {
  test('S1 is not named as the next briefing; S3 is scheduled and not public', () => {
    expect(OPEN_INTELLIGENCE.nextBriefing).toBe(
      'DORA, the EU AI Act, and the Data Minimization Fallacy',
    );
    expect(OPEN_INTELLIGENCE.nextBriefingLine).toBe(
      'Next briefing, scheduled: DORA, the EU AI Act, and the Data Minimization Fallacy. The S3 watch page is not public yet. Watch the intro trailer.',
    );
    expect(OPEN_INTELLIGENCE.youtubeWatch).toBe('https://youtu.be/TNWNvyW67wc');
    expect(OI_PAGE).toContain('OPEN_INTELLIGENCE.nextBriefingLine');
    expect(OI_PAGE).not.toContain('The Client-Ledger Warehouse Problem');
    expect(OI_PAGE).not.toMatch(/Next briefing: \{OPEN_INTELLIGENCE\.nextBriefing\}/);
    expect(OI_PAGE).not.toMatch(/youtu\.be\/(?!TNWNvyW67wc)/);
  });
});

describe('Remaining public no-signup honesty gaps', () => {
  test('ticker fallback metadata no longer says No Login or no signup wall', () => {
    expect(SYMBOL_PAGE).not.toContain('(No Login)');
    expect(SYMBOL_PAGE).not.toContain('no signup wall');
    expect(SYMBOL_PAGE).toContain(PATH_B_SPLIT);
    expect(SYMBOL_PAGE).not.toContain(
      'Import currently asks the visitor to sign in with Google or Microsoft.',
    );
  });

  test('broker import guide no longer says no registration required or always-sign-in import', () => {
    expect(BROKER_IMPORT_PAGE).not.toContain('No registration required');
    expect(BROKER_IMPORT_PAGE).toContain(PATH_B_SPLIT);
    expect(BROKER_IMPORT_PAGE).not.toContain(
      'Import currently asks the visitor to sign in with Google or Microsoft',
    );
  });

  test('import gate offers Google and Microsoft', () => {
    expect(IMPORT_CLIENT).toContain('SignInOptions');
    expect(IMPORT_CLIENT).toContain('signInWithMicrosoft');
    expect(IMPORT_CLIENT).toContain('Sign in to import trades');
  });

  test('ticker views and Sheets tool drop the no-signup slogan', () => {
    expect(MOBILE_TICKER).not.toContain('No signup required');
    expect(DESKTOP_TICKER).not.toContain('No signup required');
    expect(MOBILE_TICKER).toContain(PATH_B_SPLIT);
    expect(DESKTOP_TICKER).toContain(PATH_B_SPLIT);
    expect(SHEETS_PAGE).not.toContain('No signup required');
    expect(SHEETS_PAGE).not.toContain('Import currently asks the visitor to sign in');
  });
});

describe('Path B import-gate contradiction stays closed', () => {
  test('broker lander still parses unsigned CSVs and does not sit next to an always-sign-in sentence', () => {
    expect(LANDER_DROPZONE).toContain('<CSVImporter');
    expect(LANDER_DROPZONE).not.toContain('isAuthenticated');
    expect(LANDER_DROPZONE).toContain(PATH_B_SPLIT);
    expect(LANDER_DROPZONE).toContain('Sign-in is required for Drive or OneDrive sync.');
    expect(USE_TRADES).toContain('Importing trades locally (no sign-in required)');
    expect(BROKER_IMPORT_PAGE).not.toContain(
      'Import currently asks the visitor to sign in with Google or Microsoft',
    );
    expect(COMPARE_PAGE).not.toContain(
      'Import currently asks the visitor to sign in with Google or Microsoft',
    );
  });
});
