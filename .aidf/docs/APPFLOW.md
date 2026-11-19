---
doc: APPFLOW
status: VALIDATED
version: 0.2.0
source: kelyos-repo-audit
updated: 2026-11-13
validated_by: jeremy
---

# Application Flow (APPFLOW)

> **Status: DRAFT → pending VALIDATED.** Flows match observable behaviour in
> the repository; unverified items are marked.

## 1. Actors

| Actor | Description | Authentication | Evidence |
|---|---|---|---|
| Operator (human) | Sole current user; owns tenant data and approvals | real session (argon2 + HttpOnly cookie) | `src/app/api/auth/*`, kernel session lib |
| Anonymous visitor | Can reach the shell but governed APIs return 401 | none / demo session path | governance logs `code=unauthorized` |
| AI agent (Devin) | Develops Kelyos under Spec Kit + AIDF governance | n/a (tooling) | AGENTS.md, .aidf/ |
| MCP connector server | External tool endpoint (stdio/HTTP) | per-connector credential in encrypted store | `src/lib/appconnectors/mcp-probe.ts` |

## 2. Entry points

| Entry point | URL / command / event | Auth required | Evidence |
|---|---|---|---|
| Desktop shell | `http://127.0.0.1:3777/` | no (shell); APIs yes | launch.ts |
| Login | `POST /api/auth/login` | n/a | route + tests |
| Session check | `GET /api/session` | partial (demo path) | route.ts |
| Governed APIs | `/api/missions`, `/api/artifacts`, `/api/appconnectors`, … | yes (scope per route) | route files |
| Launcher | `kelyos.bat` → `scripts/launch.ts` | n/a | scripts/launch.ts |

## 3. Primary flows

### Flow F-001 — Governed mission execution

- Trigger: operator request via app UI (mission creation).
- Preconditions: authenticated session with required scopes.
- Steps:
  1. UI calls governed API (e.g. `POST /api/missions`).
  2. Route enforces `requireScope`; missing scope → 403 + governance log.
  3. Kernel records proposal; consequential step requires approval bound to
     request fingerprint.
  4. Operator approves → kernel executes within granted scopes → audit entry.
  5. Result/artifact persisted; UI reflects mission status.
- Success outcome: mission completes with audit trail.
- Failure branches: 401 unauthenticated, 403 scope denial, approval rejected →
  no execution, fingerprint mismatch → new request required.
- Data written: kernel mission/approval/audit rows, domain entities.
- Evidence: `src/lib/kernel/approval*.test.ts`, governance refusal logs.

### Flow F-002 — Connector probe and status

- Trigger: `GET /api/appconnectors` (Settings UI load).
- Preconditions: session + `connector:read`.
- Steps:
  1. Route merges declared catalogue + tenant custom connectors.
  2. Each probeable connector is probed (HTTP `initialize` or stdio spawn with
     `--no-install`, 5 s timeout, child cleanup).
  3. State resolved: `integrated` (native proof) / `connected` (probe OK) /
     `auth-required` / `unavailable` / `declared`.
- Success outcome: honest per-connector state displayed.
- Failure branches: probe timeout/error → `unavailable`/`declared`, never
  fake `connected`.
- Data written: none (read-only probes).
- Evidence: `mcp-probe` tests, `/api/appconnectors` route tests.

### Flow F-003 — Custom connector registration

- Trigger: `POST /api/appconnectors/custom` from Settings form.
- Preconditions: session + `settings:write`.
- Steps:
  1. Validate name + URL (https required; http only for loopback; no embedded
     credentials).
  2. Optional token encrypted via `encryptSecret`, stored under
     `appconnector.custom.<tenantId>.<id>`.
  3. Next GET probes it like any connector.
- Success outcome: card appears with real probe state.
- Failure branches: invalid URL → 400 named error; missing scope → 403.
- Data written: encrypted setting row (tenant-scoped).
- Evidence: route tests, `AppConnectorsSection` form.

## 4. State transitions

| Entity | From | Event | To | Guard | Side effects |
|---|---|---|---|---|---|
| Mission | proposed | human approval | approved→executing | fingerprint match + scopes | audit entry |
| Mission | executing | completion/failure | done/failed | — | artifact write |
| Session | active | logout | revoked | owns session | cookie purge |
| Connector | declared | probe success | connected | probe evidence | none (read) |

## 5. Error and recovery paths

| Condition | User-visible behaviour | System behaviour | Recovery | Evidence |
|---|---|---|---|---|
| 401 on governed API | UI shows unauthenticated state | request refused + logged w/ correlationId | re-login | governance logs |
| Probe timeout | connector shows `unavailable` | child killed, no retry storm | manual re-check | mcp-probe tests |
| DB unreachable at launch | launch.ts reports failure step | startup halts before Next | fix env/network | launch.ts checks |

## 6. Permissions and roles

See `SECURITY.md` — scope-based authorization (`requireScope`), tenant
isolation, approval gates. UI hides nothing security-relevant; server enforces.

## 7. Open questions

| ID | Question | Owner | Status |
|---|---|---|---|
| AF-Q1 | Voice/conversation flow design | owner | open — deferred chantier |
| AF-Q2 | Connector deletion UI | owner | open |
