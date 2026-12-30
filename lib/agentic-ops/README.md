# Agentic Ops · CISO HITL flagship harness

Internal control plane for Head of Agentic Operations.  
Doctrine: `docs/command/ciso-hitl-agentic-ops-harness-cmd1-cmd2-org-verdict-2026-12-01.md`  
Intake (2026-12-30): webhook and backup poll process `low` through `critical`. Unmapped `unknown` stays out. Dev-only low/moderate go to the daily digest. Production-reachable low still requires Eng patch, honourable pre-prod evidence, and CEO HITL Approve. Low does not trigger P0 paging. HITL GET remains view-only; POST is the only mutate path.

## Routes

| Route | Role |
|-------|------|
| `POST /api/agentic-ops/github-webhook` | Primary ingest (`X-Hub-Signature-256` → `202`) |
| `POST /api/agentic-ops/deployment-status` | Wake CISO Verify / Ops after `sec/*` Preview |
| `GET/POST /api/agentic-ops/hitl` | H1: GET view card · POST Approve/Hold |
| `POST /api/agentic-ops/dry-run` | Synthetic Moderate drill (`CRON_SECRET`) |
| `GET /api/cron/agentic-ops-backup-poll` | Backup Dependabot poll (low through critical) + redrive empty `ENG_PATCH` |
| `GET /api/cron/agentic-ops-dev-digest` | Daily Dev-Only digest (low + moderate) |

## Secrets

- `GITHUB_WEBHOOK_SECRET` — GitHub webhook HMAC  
- `HITL_SIGNING_SECRET` — SHA-bound HITL tokens (**never** `CRON_SECRET`)  
- `AGENTIC_OPS_GITHUB_TOKEN` — branch create + merge to `main` after HITL Approve  
- `AGENTIC_OPS_ALLOW_AUTO_MERGE=1` — **required**; Approve without ship is incomplete  
- `RESEND_API_KEY` + `CISO_HITL_EMAIL` — HITL packet (default `ai@pocketportfolio.app`; keep `ceo@` clean)  

## Pre-prod gates (mandatory before HITL / promote)

Tech + business gates must be **green with real evidence** — stamped `PASS` is rejected.

| Evidence | How |
|----------|-----|
| `vercel_preview` | Draft `sec/*` PR → Vercel Preview READY (+ deployment_status) |
| `verify_security_gate` | Cron/worker runs `npm run verify:security-gate` on the patch SHA |
| `dry_run` | Synthetic drill only — **not shippable** |

Business: change-freeze calendar + ship-surface allowlist (`package.json` / lockfile only).

```bash
npm run verify:security-gate
```

Optional env: `VERCEL_TOKEN` (+ `VERCEL_ORG_ID` / `VERCEL_PROJECT_ID`) for Preview API; `AGENTIC_OPS_INLINE_GATE=1` forces SHA gate on cron.
