# Agentic Ops · CISO HITL flagship harness

Internal control plane for Head of Agentic Operations.  
Doctrine: `docs/command/ciso-hitl-agentic-ops-harness-cmd1-cmd2-org-verdict-2026-12-01.md`

## Routes

| Route | Role |
|-------|------|
| `POST /api/agentic-ops/github-webhook` | Primary ingest (`X-Hub-Signature-256` → `202`) |
| `POST /api/agentic-ops/deployment-status` | Wake CISO Verify / Ops after `sec/*` Preview |
| `GET/POST /api/agentic-ops/hitl` | H1: GET view card · POST Approve/Hold |
| `POST /api/agentic-ops/dry-run` | Synthetic Moderate drill (`CRON_SECRET`) |
| `GET /api/cron/agentic-ops-backup-poll` | Backup Dependabot poll (not sole Critical path) |
| `GET /api/cron/agentic-ops-dev-digest` | Daily Dev-Only Moderate digest |

## Secrets

- `GITHUB_WEBHOOK_SECRET` — GitHub webhook HMAC  
- `HITL_SIGNING_SECRET` — SHA-bound HITL tokens (**never** `CRON_SECRET`)  
- `AGENTIC_OPS_GITHUB_TOKEN` — branch create + merge to `main` after HITL Approve  
- `AGENTIC_OPS_ALLOW_AUTO_MERGE=1` — **required**; Approve without ship is incomplete  
- `RESEND_API_KEY` + `CISO_HITL_EMAIL` — HITL packet (default `ai@pocketportfolio.app`; keep `ceo@` clean)  

## Gate

```bash
npm run verify:security-gate
```
