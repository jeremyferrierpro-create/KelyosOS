---
doc: SECURITY
status: VALIDATED
version: 0.2.0
source: kelyos-repo-audit
updated: 2026-11-13
validated_by: jerem
---

# Security Specification

> **Status: DRAFT → pending VALIDATED.** Working security baseline grounded in
> the repository; not a certification. Each control lists its real
> implementation and verification status honestly.

## 1. Assets and data classification

| Asset | Classification | Owner | Storage | Retention | Notes |
|---|---|---|---|---|---|
| User credentials | restricted | kernel | Neon `kernel_*` tables (argon2 hash) | until account deletion | never logged |
| Session tokens | restricted | kernel | HttpOnly cookie + `kernel_sessions` | revoked on logout | server-side revocation |
| Tenant business data (CRM/ERP/docs) | confidential | domain libs | Neon, tenant-scoped rows | per-domain | isolation enforced server-side |
| Connector secrets (tokens) | restricted | appconnectors | encrypted at rest (`encryptSecret`), namespaced `appconnector.custom.<tenant>.<id>` | until config removed | never returned to UI |
| Local AI models/prompts | internal | brainRouter | Ollama local + client prefs | n/a | closed model catalogue |
| Audit log | internal | kernel audit | Neon | append-only intent | correlation IDs |

## 2. Trust boundaries and threat model

```text
Browser ──(HTTPS not required: loopback dev)──> Next.js API (trust boundary 1:
session + scope check) ──> kernel/domain services (boundary 2: tenant scope)
──> Neon Postgres ──> external MCP servers (boundary 3: untrusted, probed
read-only, secrets injected server-side only)
```

| ID | Threat | STRIDE | Asset | Likelihood | Impact | Mitigation | Status |
|---|---|---|---|---|---|---|---|
| T-001 | Cross-tenant data access | Information disclosure | tenant data | med | high | tenantId/principalId on every governed route + `requireScope` | implemented, tested |
| T-002 | Privilege escalation via approval | Elevation | scopes | med | high | approval fingerprint binding; approval grants NO scope widening (test `approval-binding`) | implemented, tested |
| T-003 | Credential brute force / enumeration | Spoofing | credentials | med | high | argon2, fail-closed non-enumerating login, HttpOnly cookie | implemented (`api/auth/login`) |
| T-004 | SSRF via custom connector URL | Tampering | internal network | med | high | https-only except loopback http; no embedded credentials; server-side probe only | implemented |
| T-005 | Secret leakage to client/logs | Information disclosure | tokens | med | high | encrypted at rest, namespaced keys, never serialized to UI, no secrets in logs | implemented |
| T-006 | MCP server compromise / malicious tool | Tampering | execution | low | high | probes are read-only `initialize`; no auto-download (`--no-install`); execution requires governed approval | implemented |
| T-007 | Session theft via XSS | Spoofing | session | low | high | HttpOnly cookie; React escaping; CSP not formally audited | partial |

## 3. Authentication and authorization

- Authentication: real auth (feature 005) — argon2 password hashing, session
  token in HttpOnly cookie, `kernel_sessions` rows with `revoked_at`.
  Independent of demo `/api/session` path (structural real↔demo separation).
- Session/token lifetime: server-side revocation on logout; rotation policy
  not formally specified.
- Authorization model: scope-based (`requireScope`, e.g. `toolExecute`,
  `settings:write`, `connector:read`) inside `AuthContext {tenantId,
  principalId, scopes}` — ABAC-like ownership + scopes.
- Server-side enforcement points: every `/api/*` governed route; governance
  middleware logs refusals with correlationId.
- Deny-by-default: yes — missing scope → 403; missing session → 401.

## 4. Input, output and data protection

| Control | Implementation | Verification | Status |
|---|---|---|---|
| Input validation | zod schemas on API inputs + domain validators (`src/lib/validators`) | tests | PROVEN (partial coverage) |
| Output encoding | React default escaping; no `dangerouslySetInnerHTML` audit done | review | NOT_PROVEN |
| SQL/NoSQL injection prevention | Drizzle parameterized queries exclusively | review + schema tests | PROVEN |
| Path traversal prevention | storage routes scope paths per tenant (to verify per-route) | tests | PARTIAL |
| SSRF protection | connector URL validator (https / loopback-only http, no creds) | tests | PROVEN |
| File upload controls | artifacts/storage routes — size/type limits per route | tests | PARTIAL |
| Secrets management | `src/lib/crypto/secrets.ts` encryptSecret; `.env.local` for env secrets | review | PROVEN |
| Encryption in transit/at rest | loopback dev = no TLS (accepted for local); secrets encrypted at rest in DB | config review | PARTIAL |

## 5. Dependencies and supply chain

- Lockfile policy: npm with package-lock; no floating `latest`/`^` on critical
  additions without review (agent policy).
- Audit command: `npm audit` — **not yet run as a gate** (open item).
- Update policy: prefer versions ≥7 days old; avoid auto-resolving ranges.
- Provenance: external resources tracked in `.aidf/registry/resources.lock.json`.

## 6. Logging, monitoring and incident response

- Security events logged: governance refusals (`[governance] refus route=…
  code=… correlationId=…`), auth failures (non-enumerating).
- Sensitive data excluded from logs: secrets never logged; policy enforced by
  review (no automated secret-scanner gate yet).
- Alerting: none — local single-operator deployment.
- Incident contact: owner (jerem). No formal IR plan.

## 7. Compliance and privacy

| Requirement | Applicability | Implementation | Evidence |
|---|---|---|---|
| RGPD (EU personal data) | applicable (future tenants) | tenant isolation, no analytics trackers observed | partial — DPIA not done |
| Accessibility (RGAA/WCAG) | applicable (web app) | not audited | NOT_PROVEN |
| Data residency | applicable | Neon cloud DB — owner decision | accepted risk |

## 8. Human validation requirements

The following operations require explicit human approval before execution:

- production data migration or deletion;
- credential or permission changes;
- dependency addition from an unverified source;
- release to production;
- AIDF document VALIDATED transitions (`--by <name>` records accountability);
- security-relevant config changes (auth, scopes, connector policies).

## 9. Residual risks

| ID | Risk | Accepted by | Date | Rationale |
|---|---|---|---|---|
| RR-001 | Loopback HTTP without TLS | owner | 2026-11 | local-first single-machine deployment |
| RR-002 | Neon stores data in cloud (not fully local-first for persistence) | owner | 2026-11 | pragmatic DB choice; documented |
| RR-003 | No automated secret scanning / npm audit gate in workflow | owner | 2026-11 | to be added as AIDF gate candidate |

## 10. Validation record

| Field | Value |
|---|---|
| Security reviewer | pending — requires `aidf docs status SECURITY VALIDATED --by <name>` |
| Date | pending |
| Checks executed | code review of auth/kernel/appconnectors/db layers; test suite presence |
| Limitations | No pentest, no dependency audit run, no CSP/header audit, partial upload/path coverage |
