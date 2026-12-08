# Financialprofilenetwork

Local-first portfolio tracking and sovereign ingestion for wealth data.

This monorepo powers two product surfaces on one Next.js App Router codebase, plus the MIT broker CSV importer:

| Surface | Who it is for | Live URL |
|---------|----------------|----------|
| **Pocket Portfolio** | Retail investors and operators | [pocketportfolio.app](https://www.pocketportfolio.app/) |
| **Open Portfolio** | Wealth-tech / procurement (CTO, CISO, DPO) | [openportfolio.co.uk](https://www.openportfolio.co.uk/) |
| **`@pocket-portfolio/importer`** | Engineers embedding broker CSV → OpenBrokerCSV | [npm](https://www.npmjs.com/package/@pocket-portfolio/importer) |

> **Disclaimer:** Not a brokerage, financial adviser, or trading platform. Broker files are parsed in the browser. Pocket Analyst answers from a **portfolio summary**, not your raw statements. We do not claim regulatory certification (FCA, FINMA, etc.).

---

## Pocket Portfolio

**Local-first portfolio tracker with an AI analyst: import broker CSVs, no open banking.**

Web-first (runs in the browser — no install). Combine ISA, SIPP, and GIA holdings across brokers from CSV exports, without linking bank logins. Optional Google Drive or OneDrive sync to a folder you own.

- **19 dedicated broker adapters** + Smart Import for the long tail (Trading 212, Interactive Brokers, Freetrade, Schwab, Ghostfolio, and more)
- **Pocket Analyst** — allocation, risk, and performance questions over a bounded summary (Cloud Auto or OP-Hosted Sovereign routing)
- **Sign-in:** Google or Microsoft (for sync and Founders Club features)

Does **not** produce UK dividend / CGT tax packs or ISA/SIPP allowance calculations.

[Import guide](https://www.pocketportfolio.app/import) · [UK trackers without open banking](https://www.pocketportfolio.app/compare/uk-portfolio-trackers-without-open-banking) · [vs Wealthfolio](https://www.pocketportfolio.app/compare/wealthfolio)

---

## Open Portfolio

**The Sovereign Ingestion & Inference Layer** for wealth-tech buyers.

Run AI over client portfolio context while the firm keeps IdP and ledger storage — compare zero data retention (ZDR) APIs, single-tenant VPC SaaS, and edge context compilation. Diligence questions for risk and DPO teams; not compliance warranties.

[Architecture & diligence](https://www.openportfolio.co.uk/architecture) · [ZDR vs VPC vs edge](https://www.openportfolio.co.uk/learn/edge-ingestion-vs-warehouse)

---

## Architecture (how we store data)

- **Core philosophy:** local-first. The browser (IndexedDB) and optional Google Drive / OneDrive are the portfolio database.
- **Firebase:** Auth, tier tracking, and AI quotas only — not a client-ledger warehouse.
- **AI:** Hybrid RAG. Context is built client-side and sent statelessly to `/api/ai/chat` (Vercel AI SDK streaming).
- **Stack:** Next.js (App Router) · Zustand · Tailwind · Framer Motion · Lucide.

Canonical claims and surface copy live in [`lib/canonical-claims.ts`](lib/canonical-claims.ts).

---

## Quick start

**Prerequisites:** Node.js ≥ 20 · npm ≥ 9

```bash
git clone https://github.com/PocketPortfolio/Financialprofilenetwork.git
cd Financialprofilenetwork
npm install
cp .env.example .env.local   # fill Firebase Auth + AI quota keys (not a ledger store)
npm run dev                  # http://localhost:3001 (Pocket)
                             # http://open.localhost:3001 (Open host gate)
```

### Useful scripts

```bash
npm run lint
npm run typecheck
npm run test          # Vitest
npm run e2e           # Playwright
npm run build
```

### OpenBrokerCSV

Broker CSVs normalize to a shared schema. Spec: [`SCHEMA.md`](SCHEMA.md). Implementation: [`packages/importer`](packages/importer) → [`@pocket-portfolio/importer`](https://www.npmjs.com/package/@pocket-portfolio/importer).

```json
{
  "date": "2024-01-15",
  "ticker": "AAPL",
  "action": "BUY",
  "quantity": 10,
  "price": 150.00,
  "currency": "USD"
}
```

---

## Repository layout

```
app/                    # Next.js App Router (Pocket + Open routes)
packages/importer/      # MIT broker CSV / Excel adapters (OSS floor)
lib/                    # Shared domain, SEO, claims, AEO copy
tests/                  # Vitest unit + Playwright e2e
docs/                   # Operator and product docs
firebase/               # Auth / rules (quotas & tier — not ledger store)
```

Host gating: `middleware.ts` rewrites `openportfolio.co.uk` → `/open/*`.

---

## Security

- CSP and security headers on Vercel
- Least-privilege Firestore rules for Auth/tier/quota docs only
- Secrets stay server-side
- Report issues via [`SECURITY.md`](SECURITY.md)

---

## Contributing

See [`docs/CONTRIBUTING.md`](docs/CONTRIBUTING.md). Fork → branch → `npm run lint` + typecheck + tests → conventional commits → PR.

---

## Links

| | |
|--|--|
| Pocket app | https://www.pocketportfolio.app/ |
| Open | https://www.openportfolio.co.uk/ |
| Open press / identity | https://www.openportfolio.co.uk/press |
| Pocket press | https://www.pocketportfolio.app/press |
| Importer (npm) | https://www.npmjs.com/package/@pocket-portfolio/importer |
| Issues | https://github.com/PocketPortfolio/Financialprofilenetwork/issues |
| Discussions | https://github.com/PocketPortfolio/Financialprofilenetwork/discussions |

Importer package license: **MIT** (see `packages/importer`).
