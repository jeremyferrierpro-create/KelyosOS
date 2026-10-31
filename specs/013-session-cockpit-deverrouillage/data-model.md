# Data Model — Feature 013 (P048) : Déverrouillage P0

**Aucune migration.** Cette feature **ne crée ni ne modifie aucune table**. Elle **projette** des données déjà persistées et **consomme** des contrats déjà existants. Le présent document décrit : (a) les **vues projetées** (non persistées), (b) les **tables existantes** réutilisées telles quelles, (c) les **contrats d'API** consommés ou ajoutés, (d) les **invariants**.

## 1. Vues projetées (non persistées)

### 1.1 `SessionState` — état de session assaini

Produit par `projectSessionState` / `anonymousSession` (`src/lib/session/session-state.ts`), **jamais stocké**, **jamais persisté côté navigateur**.

| champ | type | présent si | signification |
|-------|------|-----------|---------------|
| `authenticated` | `boolean` | toujours | l'appelant est-il un acteur **résolu** par `resolveAuth` |
| `mode` | `"real" \| "demo" \| "none"` | toujours | `real` = tenant `isDemo:false` ; `demo` = tenant `isDemo:true` ; `none` = aucun acteur |
| `principal` | `{ label: string; kind: string } \| null` | authentifié | identité **affichable** ; **pas** d'identifiant interne |
| `tenant` | `{ slug: string; isDemo: boolean } \| null` | authentifié | tenant **affichable** ; **pas** d'identifiant interne |
| `scopes` | `string[]` | authentifié (sinon `[]`) | droits **effectifs** délivrés par le serveur |
| `expiresAt` | `string \| null` (ISO) | authentifié | expiration de la session |
| `reason` | `string \| null` | **non** authentifié | motif typé de l'anonymat |
| `capabilities` | `SessionCapabilities` | toujours | capacités d'entrée + motifs |
| `observedAt` | `string` (ISO) | toujours | horodatage serveur de la lecture |

**Interdits absolus (FR-004)** — `FORBIDDEN_KEYS` : `token`, `tokenHash`, `password`, `passwordHash`, `secret`, `authorization`, `cookie`, `sessionId`, `principalId`, `tenantId`. `findForbiddenKeys(state)` doit retourner `[]` (vérifié en test unitaire **et** sur la réponse HTTP réelle en preuve live).

### 1.2 `SessionCapabilities` / `SessionCapability`

| champ | type | dérivation |
|-------|------|-----------|
| `login` | `SessionCapability` | `available = isAuthConfigured() && isDatabaseConfigured()` ; motif : `"KELYOS_RUNTIME_SECRET absent ou invalide (≥ 32 caractères)."` / `"DATABASE_URL absent ou invalide."` |
| `demo` | `SessionCapability` | `available = demoEnabled() && demoReachable` ; motif : `"Mode démonstration désactivé (KELYOS_DEMO_ENABLED requis, hors production)."` / motif réseau de `assertDemoReachable` |

`SessionCapability = { available: boolean; reason: string | null }` — `reason` **jamais nul** quand `available === false` (invariant I-3).

### 1.3 Motifs d'anonymat (`ANONYMOUS_REASONS`, fermé)

| motif | cause | source |
|-------|-------|--------|
| `no_cookie` | aucune cookie de session | `sessionBearer(req) === null` |
| `not_authenticated` | cookie présent mais `resolveAuth` refuse sans motif classable | défaut |
| `expired` | « Session expirée. » | `auth.ts` |
| `revoked` | « Session révoquée. » | `auth.ts` |
| `invalid` | « Session invalide. » / jeton inconnu | `auth.ts` |
| `unresolvable` | « Identité irrésolue. » | `auth.ts` |
| `unavailable` | secret runtime ou persistance absents | `auth.ts` / `config.ts` |

**Invariant I-1** : `authenticated === false` ⇔ `mode === "none"` **et** `reason !== null`.
**Invariant I-2** : `authenticated === true` ⇔ `mode ∈ {real, demo}` **et** `reason === null`.

### 1.4 `PanelState<T>` — état d'un panneau de missions (client)

Union discriminée **purement locale** (aucune persistance) :

| variante | déclencheur | rendu |
|----------|-------------|-------|
| `loading` | requête en vol initiale | squelette |
| `unauthorized` | `authenticated === false` **ou** statut `401`/`403` | action « Se connecter » |
| `unavailable` | statut `503`, `code === "unavailable"`, ou `network` | code machine + motif |
| `empty` | réponse **réussie** avec `count === 0` | « Aucune mission » |
| `data` | réponse **réussie** avec `count > 0` | liste + `truncated` |

**Invariant I-4** : `empty` n'est **atteignable** que depuis une réponse `2xx` (FR-017) — jamais depuis une erreur.

## 2. Tables existantes réutilisées (aucune modification)

| table | usage dans cette feature | accès |
|-------|--------------------------|-------|
| `kernel_tenants` | slug + `isDemo` pour la projection ; création du tenant opérateur lors du provisionnement | **lecture** (projection via `auth.tenant`) ; **écriture** via `provisionRealUser` (existant) |
| `kernel_principals` | libellé, nature (`kind`), scopes, statut | **lecture** via `resolveAuth` ; **écriture** via `provisionRealUser` |
| `kernel_identities` | e-mail normalisé + vérification | **lecture** via `findLoginRecord` ; **écriture** via `provisionRealUser` |
| `kernel_credentials` | justificatif Argon2id | **lecture** via `findLoginRecord` ; **écriture** via `provisionRealUser` / `upgradeCredentialParams` |
| `kernel_sessions` | session résolue / révoquée | **lecture** via `resolveAuth` ; **révocation** via `revokeSession` (route logout existante) |
| `kernel_missions` | historique du noyau gouverné | **lecture** via `GET /api/cockpit/missions` |
| missions orchestrées (+ `kernel_orchestrated_mission_steps`) | historique multi-étapes + journal | **lecture** via `GET /api/cockpit/missions/orchestrated` + `[id]/steps` |

**Aucun DDL**, aucun index, aucune colonne ajoutée, aucun `_journal.json` modifié.

## 3. Contrats d'API

### 3.1 Ajouté — `GET /api/session`

| aspect | valeur |
|--------|--------|
| auth | **aucune** exigée (lecture publique d'un état personnel) |
| statut | **toujours `200`** (FR-001) sauf erreur interne inattendue (alors enveloppe `fail` standard, jamais un acteur) |
| effets | **aucun** — n'émet, ne rafraîchit, ne révoque rien (FR-004) |
| corps | `{ ok: true, data: SessionState, correlationId }` |
| CSRF | non applicable (GET, sans effet) |
| cache | `dynamic = "force-dynamic"`, `Cache-Control` non public (par défaut Next pour un handler dynamique) |

### 3.2 Consommés **sans modification**

| route | usage | contrat |
|-------|-------|---------|
| `POST /api/auth/login` | connexion réelle | corps `{email, password}` ; `200 {authenticated:true, expiresAt}` + `Set-Cookie HttpOnly` ; `401` message **générique** ; `429` ; `503` |
| `POST /api/auth/logout` | déconnexion réelle | `200 {revoked:boolean, authenticated:false}` + cookie effacé |
| `POST /api/session` | **démonstration** (inchangée) | `403` si indisponible, avec le motif **exact** rendu tel quel dans `capabilities.demo.reason` |
| `DELETE /api/session` | déconnexion démo | `200 {revoked:true}` + cookie effacé |
| `GET /api/cockpit/missions?limit=` | missions du noyau | `{count, missions[]}` ; `401/403` sans scope ; `503` si base absente |
| `GET /api/cockpit/missions/orchestrated?limit=` | missions orchestrées | `{count, missions[], storage}` ; mêmes gardes |
| `GET /api/cockpit/missions/orchestrated/:id/steps` | journal LOT 16 | `{missionId, missionState, count, steps[]}` |

## 4. Matrice de traçabilité FR → invariant → preuve

| FR | invariant / mécanisme | preuve |
|----|----------------------|--------|
| FR-001 | toujours `200` | `session/route.test.ts` (4 situations) + T-A/T-F live |
| FR-002 | champs de `SessionState` | `session-state.test.ts` |
| FR-003 | `capabilities.*.reason` non nul si indisponible (I-3) | `session-state.test.ts` + T-A live |
| FR-004 | `findForbiddenKeys === []` + aucun appel d'émission | route test (`issueDemoSession`/`revokeSession` non appelés) + T-B live |
| FR-005 | I-1/I-2 + motifs expiré/révoqué | route test + T-E/T-F live |
| FR-006/FR-007 | `SessionMenu` | `SessionMenu.test.tsx` |
| FR-008 | route logout existante (révocation) | T-E live (rejeu cookie → `401` métier) |
| FR-009 | démo désactivée + motif | `SessionMenu.test.tsx` + T-A live |
| FR-010 | aucun stockage, champ vidé | `SessionMenu.test.tsx` (assertion `localStorage`) |
| FR-011 | message verbatim + `aria-live` | `SessionMenu.test.tsx` |
| FR-012/FR-020 | `epoch` + remise à `[]` | `Dashboard.missions.test.tsx` |
| FR-014/FR-018 | deux panneaux, journal LOT 16 conservé | `Dashboard.missions.test.tsx` + inspection |
| FR-015/FR-017 | `PanelState`, I-4 | `Dashboard.missions.test.tsx` |
| FR-016 | code machine rendu, aucun exemple | `Dashboard.missions.test.tsx` |
| FR-019 | `truncated` quand `count === limit` | `Dashboard.missions.test.tsx` |
| FR-021..FR-025 | `provision-operator.ts` | `provision-operator.test.ts` + T-B/T-G live |
| FR-026 | aucun fichier de non-régression touché | revue de diff + suites vertes |
| FR-027 | aucune migration | `drizzle/meta/_journal.json` inchangé |
| FR-028 | états explicites | tous les tests ci-dessus |
