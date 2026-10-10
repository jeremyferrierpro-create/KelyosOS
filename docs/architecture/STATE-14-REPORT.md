# KELYOS vNext — STATE-14 REPORT

## IDENTITY, USERS, TENANT & AUTHORIZATION FOUNDATION

- **STATE:** STATE-14
- **STATUS:** COMPLETE
- **VERDICT:** **PARTIAL** (honest — see §Final Question)
- **isBusinessCapability:** false (no new domain, no UI redesign)
- **Role:** Identity/Runtime Engineer + Verification Engineer
- **Baseline preserved:** STATE-13 ERP journey still green; `tsc -b` exit 0; sole suite failure unchanged (boot/Ollama ENVIRONMENT).

> Absolute rules honoured: INSPECT BEFORE MODIFY · REAL CODE OVER REPORTS · NO FAKE AUTH ·
> NO FAKE DATABASE · NO FAKE PERSISTENCE · NO UI REDESIGN · NO NEW BUSINESS DOMAIN · NO SECOND
> AUTHORITY · NO SECOND DATA STORE · NO CLAIM WITHOUT PROOF · STOP AFTER STATE-14.

---

## 1. Summary

STATE-14 inspected the **real** identity code, produced a **factual cartography** (answers to
Q1/Q2/Q3), **classified** every mechanism against the required vocabulary, then implemented **only
what is provable without PostgreSQL**: a pure, subordinate **authorization projection** module and
a real **current-identity** endpoint, all locked behind UNIT + HTTP + E2E tests. It changed **no**
business rule, **no** cockpit file, and created **no** second authority or data store.

The central finding is that KelyOS has a **real, proven authentication edge** and **real, proven
authorization on the Document/CRM/Commercial verticals**, but **identity itself is not persisted**
(env-provisioned, process-memory only) and **Project/Production have no edge authorization** (data
tenant-gate only). PostgreSQL is **ENVIRONMENT-BLOCKED**. That is why the verdict is **PARTIAL**,
not YES.

---

## 2. Factual cartography (INSPECT BEFORE MODIFY)

All statements below are grounded in the current source, not in prior reports.

### Key files inspected
- `services/api/src/identity.ts` — the stateless crypto edge (scrypt + HMAC bearer). **Not** an authority.
- `services/api/src/server.ts` — `createAuthRuntime`, `docGuard`, `/api/auth/token`, `buildBootAuthFromEnv`, all route guards.
- `database/migrations/0001_foundation.sql` — `tenants` / `users` tables.
- `packages/data/src/port.ts` / `context.ts` / `store.ts` — `DataStorePort`, `TenantContext`, `createUser`.
- `services/api/public/cockpit.js` — how the bearer is attached to requests.
- Existing auth tests: `tests/unit/identity.test.mjs`, `tests/integration/state05-auth-spoofing.test.mjs`, `state05-fail-closed.test.mjs`, `state08-cockpit-http.test.mjs`.

### Q1 — How is a user currently created?
**Only at process boot, from the environment.** `buildBootAuthFromEnv(env)` (server.ts) reads
`KELYOS_AUTH_SECRET` + `KELYOS_AUTH_USERS` (a JSON array of `{tenantId, actorId, password, scopes[]}`),
scrypt-hashes each password with the **same** `hashCredential` the runtime verifies against, and
**fails CLOSED** on absent/empty/malformed users. `createAuthRuntime` then materialises an
in-process `Map` keyed `tenantId\u0000actorId`. There is **no runtime user-creation path**, **no
registration endpoint**, and **no persisted user store** touched by application code.

### Q2 — Where is identity currently persisted?
**Nowhere durable.** The provisioned principals live only in the process-lifetime `Map` inside
`createAuthRuntime`; a restart rebuilds them from env. The PostgreSQL tables exist
(`0001_foundation.sql`) but are **bare stubs** — `users(user_id, tenant_id, created_at)` and
`tenants(tenant_id, created_at)` — with **no credential / role / scope / status columns**, and they
are **never referenced by any TypeScript** (grep `INTO/FROM users|tenants` and `app.tenant_id` → no
code). `DataStorePort.createUser` inserts a stub FK anchor `{userId, tenantId, createdAt}` that is
**disconnected from the auth path**. PostgreSQL is **ENVIRONMENT-BLOCKED** (probe →
`DATABASE_NOT_CONFIGURED`). ⇒ **identity persistence = NOT_IMPLEMENTED; DURABILITY = NOT_PROVEN.**

### Q3 — How are tenant / role / scopes / rights currently determined?
- **Tenant** — on the **edge-guarded** verticals (Document, CRM, Commercial) the trusted
  `tenantId`/`actorId` come from the **verified bearer**; a declared tenant that disagrees is
  rejected **403 TENANT_MISMATCH** (`authenticateEdge` I7/I8, applied by `docGuard`). On the
  **declared-tenant** verticals (Project, Production) the tenant comes from the body/query with **no
  bearer check**; isolation is then enforced **only** by the tenant-gated `DataStorePort`.
- **Role** — **does not exist** as a stored concept. STATE-14 adds `roleFromScopes` as a pure
  **projection** over existing scopes (read-model aid), explicitly **not** an authority.
- **Scopes** — signed inside the bearer (`crm:read/write`, `document:read/write`), enforced by
  `authenticateEdge(requiredScope)` → **403 SCOPE_DENIED**. **RUNTIME-PROVEN** on Document/CRM/Commercial.
- **Rights on business data** — edge authorization **enforced** on Document + CRM + Commercial;
  Project + Production rely on the **data tenant-gate** only. **No `/api/auth/me` existed** before STATE-14.

### Edge guard matrix (verified against source)
`docGuard(req, …)` appears **15 times**, covering exactly:
- **Document** — create / validate / artifact / get (`document:write`, `document:read`).
- **CRM** — leads create / advance / convert / clients / pipeline / get (`crm:write`, `crm:read`).
- **Commercial** — quotes create / list / send / decide / expire / associate / get / patch + invoices
  create / list / get (`crm:write`, `crm:read`).

**Declared-tenant only (no edge auth):** **Project** (list/create/propose/validate/artifact/get) and
**Production** (work create/list/transition/get, deliverable create/list, production summary).

---

## 3. Classification (required vocabulary)

| Mechanism | Classification |
|---|---|
| scrypt credential hashing | IMPLEMENTED / PROVEN |
| HMAC bearer sign/verify | IMPLEMENTED / PROVEN / RUNTIME-PROVEN |
| authentication at the edge (`/api/auth/token`) | RUNTIME-PROVEN |
| **current identity `/api/auth/me`** | **IMPLEMENTED / RUNTIME-PROVEN** (new; inert 404 when off) |
| tenant binding I7/I8 (`TENANT_MISMATCH`) | RUNTIME-PROVEN on Document/CRM/Commercial; data-gate-only on Project/Production |
| scope authorization (`SCOPE_DENIED`) | RUNTIME-PROVEN on Document/CRM/Commercial; CONTRACT-PROVEN on Project/Production |
| role | NOT_IMPLEMENTED (entity); `roleFromScopes` projection = CONTRACT-PROVEN |
| membership | IMPLEMENTED (in-memory `(tenant,actor,scopes)`); PERSISTED = NOT_IMPLEMENTED |
| user creation / registration | NOT_IMPLEMENTED (env provisioning only) |
| identity persistence | NOT_IMPLEMENTED / BLOCKED |
| PostgreSQL | ENVIRONMENT-BLOCKED |
| durability | NOT_PROVEN |
| `0xC0000142` | UNKNOWN / ENVIRONMENT |

`COMPLETE` was deliberately **not** used for any merely-planned capability.

---

## 4. Minimal identity model (reuse, no second truth)

STATE-14 **did not create new tables** (§5 "reuse existing authorities"). The equivalent structures
already exist and were mapped to the conceptual chain:

| Concept | Existing carrier |
|---|---|
| USER | `actorId` (AuthUser / VerifiedIdentity) |
| TENANT | `tenantId` (governed `TenantContext`) |
| MEMBERSHIP | `(tenantId, actorId, scopes)` already encoded by `AuthUser` |
| ROLE | projected from scopes by `roleFromScopes` (never stored) |
| SCOPES | signed `scopes[]` (real authorization substrate) |

New module **`services/api/src/principal.ts`** is a **pure, subordinate projection** —
`resolvePrincipal` / `roleFromScopes` / `authorize`. It owns **no Map, no table, no session**, so it
is neither a second authority nor a second data store. It makes **AUTHENTICATION** (identity.ts =
"who are you") and **AUTHORIZATION** (principal.ts = "what may you do") explicit in code (§10).

---

## 5. Tenant isolation (§6) — audited and TESTED

Proven across all six data types via two distinct enforcement mechanisms, fail-closed:

1. **Edge-bound (Document / CRM / Commercial):** user A acts under its own verified bearer; user B
   either **spoofs** A's declared tenant → **403 TENANT_MISMATCH**, or reads under its **own**
   tenant → **404** (A's record is invisible behind B's tenant gate). Quotes/invoices reuse the exact
   same `docGuard` path, so the binding is demonstrated on the commercial vertical too.
2. **Data-gate (Project / Production work / deliverable):** a record created under declared
   `tenantId=A` is **not** returned by a `tenantId=B` read — the `DataStorePort` filters by
   `ctx.tenantId`, so a cross-tenant `getRun/findRun` yields **404**, never a leak.

**Residual (documented, not hidden):** for Project/Production there is **no bearer enforcement** —
the server trusts the declared tenant when auth is on. Fixing this requires adding edge scopes that
do not yet exist and would regress the STATE-13 auth-on demo (whose principals lack
project/production scopes), so it is recorded as a deliberate, separately-governed follow-up rather
than done here.

---

## 6. Current authentication + clean migration path (§7)

The env-driven mechanism is **kept** (no useless rupture). The proposed, honest phases:

`ENV CONFIG → BOOTSTRAP/TEST → PERSISTED USER → DATABASE-BACKED IDENTITY`

Phases 1–2 are exactly today's behaviour (and what the tests use). Phases 3–4 require PostgreSQL and
are **not implemented and not faked**.

---

## 7. Test user & auth matrix (§8)

There is **no persisted test user**; principals are **deterministically provisioned** via env/test
fixtures (`tenant-A/writerA`, `tenant-B/writerB`, `tenant-A/readonlyA` [viewer]). No real secret is
ever written. The full matrix is now **tested**: correct login / wrong password / unknown user /
absent token / invalid (forged) token / access without auth / access with correct auth.

---

## 8. Registration decision (§9)

Three models analysed against KelyOS's B2B, strictly-tenant-isolated posture:

- **A. self-registration — REJECTED.** A public surface must not mint memberships; it also needs a
  persisted store (blocked) and risks privilege misassignment.
- **B. invitation — RECOMMENDED TARGET.** An existing member provisions a tenant-bound invitation;
  the invitee sets a credential. Safe only once identity is persisted.
- **C. provisioning/admin — CURRENT & IMPLEMENTED.** Operators provision principals through config.

**Decision:** keep **C** as the real mechanism, aim at **B**, do **not** build **A**. No registration
endpoint was added in STATE-14 (none is provable without persisted identity; none is architecturally
required). A self-serve path **never** auto-grants admin. The future security minimum (validation,
unicité, scrypt hashing, no plaintext / no returned hash, status, coherent tenant/membership) is
documented.

---

## 9. Authorization separation (§10)

`identity.ts` = authentication; `principal.ts` `authorize` = authorization. The chain
**User → Tenant → Role → Scope → Resource** is tested on **CRM** (runtime `SCOPE_DENIED` for a
viewer write) and, for **Project/Commercial/Production**, at the **principal contract** level, with
the honest split between RUNTIME (guarded) and CONTRACT (unguarded) coverage recorded above.

---

## 10. PostgreSQL (§11)

`scripts/probe-postgres.mjs` → `{"status":"BLOCKED","reason":"DATABASE_NOT_CONFIGURED"}`. Identity is
**not** wired to any durable store; the `users/tenants` tables are unused stubs. STATE-14 therefore
implemented **only** what is provable without it and declares
**PERSISTENCE_RUNTIME = BLOCKED**, **DURABILITY = NOT_PROVEN**. No memory array was dressed up as a
database; no test was altered to bypass PostgreSQL.

---

## 11. Frontend (§12) & non-regression contracts (§13)

**No UI redesign.** `cockpit.html/css/js` were not touched. The backend evolves independently of the
UI: the new `/api/auth/me` and the `principal` module are pure backend contracts, and the protected
API surfaces (login, current identity, unauthorized, forbidden, tenant isolation, CRM/project/quote/
invoice/production/deliverable) are locked by the STATE-14 tests so a future interface rebuild needs
no business-rule change.

---

## 12. Tests added (§14)

| Layer | File | Cases |
|---|---|---|
| UNIT | `tests/unit/state14-principal.test.mjs` | 8 |
| HTTP | `tests/integration/state14-identity-http.test.mjs` | 15 |
| E2E | `tests/e2e/state14-identity-browser.test.mjs` | 1 |

The E2E drives the real browser against the edge-ON server: a real credential exchange →
`/api/auth/me` resolves the Principal → an invalid bearer → **401 AUTH_INVALID** → an absent bearer →
**401 AUTH_REQUIRED**, with no page JS errors.

---

## 13. Non-regression & verification (§15/§18)

- `tsc -b` → **exit 0**.
- Full suite → **1449 tests / 592 suites / 1396 pass / 1 fail / 52 skipped**.
- Baseline STATE-13 → 1425 / 582 / 1372 / 1 / 52. **Net +24 tests, +10 suites, +24 pass; fail
  identical; skipped identical ⇒ zero regression** (`1372 + 24 = 1396`).
- STATE-13 ERP browser journey + STATE-05/08 auth suites all green.
- **Sole failure** = `tests/integration/boot.test.mjs:15` — the LIVE Ollama daemon held
  `qwen3:1.7b` resident during the long suite. **ENVIRONMENT**, identical to STATE-13; standalone
  with the daemon idle it passes **2/2** (verified `models=0`). The assertion was **not weakened**.
- `0xC0000142`: **not observed** this session (build/tests/browser all launched normally); no
  reproducible correlation → **UNKNOWN / ENVIRONMENT**, not attributed to Qoder or KelyOS.

---

## 14. ARIA (§17)

**Not implemented.** Optional research note created at `docs/research/ARIA-STEFANE-DELGADO.md`,
strictly separating OBSERVED / DOCUMENTED / INFERRED / UNKNOWN. The public record is thin and
non-architectural, so ARIA's real technical design is left as **UNKNOWN** rather than invented.

---

## Files changed
- `services/api/src/principal.ts` — NEW pure authorization projection (`resolvePrincipal`, `roleFromScopes`, `authorize`).
- `services/api/src/server.ts` — import `resolvePrincipal`; NEW read-only route `GET /api/auth/me` (inert 404 when edge off).
- `tests/unit/state14-principal.test.mjs`, `tests/integration/state14-identity-http.test.mjs`, `tests/e2e/state14-identity-browser.test.mjs` — NEW.
- `docs/research/ARIA-STEFANE-DELGADO.md`, `docs/architecture/STATE-14-REPORT.md`, `docs/architecture/kelyos_vnext_state_14.json` — NEW.

No cockpit file, no migration, no business-vertical logic was modified.

---

## Final Question (§ required)

> *"Est-ce que KelyOS possède maintenant un véritable socle d'identité permettant à un utilisateur
> réel d'être créé, authentifié, autorisé, associé à un tenant et, lorsque PostgreSQL est disponible,
> persisté durablement, sans que le cockpit soit devenu dépendant de l'implémentation ?"*

**Réponse : PARTIAL.**

- **Authentifié = OUI** — une vraie arête scrypt+HMAC (RUNTIME-PROVEN) et un nouvel endpoint réel
  d'identité courante `/api/auth/me`.
- **Autorisé = OUI** sur Document/CRM/Commercial (scopes, `SCOPE_DENIED`/`TENANT_MISMATCH`
  RUNTIME-PROVEN et testés) ; **PARTIEL** sur Project/Production (porte tenant uniquement, pas de
  scope en arête).
- **Associé à un tenant = OUI** en arête pour les routes gardées ; déclaré seulement pour les autres.
- **Créé = seulement par PROVISIONING env** — aucune création runtime / inscription.
- **Persisté durablement quand PostgreSQL est disponible = NON** — l'identité n'est raccordée à
  aucune store durable, les tables `users/tenants` sont des stubs inutilisés et PostgreSQL est
  ENVIRONMENT-BLOCKED (DURABILITY = NOT_PROVEN).
- **Cockpit non dépendant de l'implémentation = OUI** — aucun redesign ; les contrats sont backend.

Parce que les volets **« créé »** et surtout **« persisté durablement »** ne sont pas satisfaits, la
réponse véridique est **PARTIAL**, pas YES. Aucun faux auth, aucune fausse base, aucune fausse
persistance, aucune affirmation sans preuve.

---

## STOP

STATE-14 is complete. STATE-15 is **NOT** started. No new business domain, agents IA, Vision, Voice,
or cockpit rebuild was begun. The single highest-value next decision is recorded: lift the
PostgreSQL ENVIRONMENT-BLOCK to move identity to phases 3–4 and upgrade DURABILITY
NOT_PROVEN → PROVEN.
