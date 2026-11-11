---
description: "Tâches d'implémentation — Authentification réelle de production (feature 005)"
---

# Tasks: Authentification réelle de production (hors démo)

**Input** : Design documents from `specs/005-real-production-auth/` (spec.md, plan.md, research.md, data-model.md, contracts/, quickstart.md)

**Prerequisites** : plan.md (required), spec.md (user stories P1/P2/P3), research.md (R1–R12), data-model.md (entités additives), contracts/ (endpoints + visibilité A3)

**Gouvernance** : ce fichier est une **liste de tâches**, **non exécutée**. `/speckit.tasks` produit le plan d'exécution ; **`/speckit.implement` reste soumis aux portes** (constitution V : 5 gates + B5 prouvé). **B5 = `NOT_PROVEN`** → l'**activation en production** est bloquée jusqu'au jalon T054. Ratifications propriétaire 2026-10-27 : **A/B/B4-bis/R8 approuvés**, **B1/B2/B4/B6** décidés.

**Tests** : **OBLIGATOIRES** (spec §« Critères de test — couches séparées » + principe V). Chaque histoire porte d'abord ses tests (qui doivent **échouer** avant implémentation). Ne jamais confondre **unit simulée** (`UNIT-PASSED`) et **preuve réelle** (`PROVEN-LIVE`).

**Organization** : par user story (US1..US5) pour livraison incrémentale indépendante. MVP = **US1**.

## Path Conventions
- Projet **unique** Next.js App Router (`src/app` + `src/lib`). Voir plan.md §Project Structure.
- Porte réelle isolée sous `src/lib/kernel/auth/` et endpoints sous `src/app/api/auth/` (additif — **ne jamais** toucher `POST /api/session` démo).
- Persistance : `src/lib/db/schema.ts` + migrations `drizzle/` (Drizzle uniquement, additif — B6).
- Tests unit/integration vitest (`*.test.ts`, node, InMemoryKernelStore ou Neon nommé) ; E2E Playwright sous `e2e/*.spec.ts` (backend RÉEL).

---

## Phase 1: Setup (Shared Infrastructure)

**Purpose**: préparer le socle sans behavior code.

- [ ] T001 Valider le candidat Argon2id `@node-rs/argon2` en **installation + chargement CI** sous runtime Node/Next.js 16 / Windows (research R1) ; consigner go/no-go **avant** toute fixation. Aucun code applicatif.
- [ ] T002 Si T001 = GO : ajouter `@node-rs/argon2` aux `dependencies` de `package.json` ; sinon activer le repli documenté `hash-wasm` (R1). (Exécuté à l'implémentation.)
- [ ] T003 [P] Définir les clés de configuration serveur dans `src/lib/kernel/config.ts` : TTL session réelle (R8 **ratifié** ≈ 8 h / absolue 30 j / glissant), seuils rate-limit (R3), paramètres Argon2id (R2), config fournisseur mail (R10) — additif, **défauts fail-closed**, **aucune valeur secrète commitée**.
- [ ] T004 [P] Escalader le module `src/lib/kernel/auth/` (barrel `index.ts` vide + sous-modules déclarés) selon plan.md §Project Structure.

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: socle **bloquant** — MUST complete before ANY user story.

**CRITICAL**: aucune histoire ne commence avant la fin de cette phase.

- [ ] T005 Rédiger la migration **additive** Drizzle dans `drizzle/` pour `kernel_identities`, `kernel_credentials`, `kernel_auth_tokens`, `kernel_privilege_journal` + **colonnes minimales** sur `kernel_principals` (`status ∈ {pending,active,disabled}` défaut `pending`, `email` normalisé **unique** dans le tenant, `emailVerifiedAt` nullable) — **préparée** (B6), **réversible**, **non destructive** de l'existant (data-model.md §Contraintes).
- [ ] T006 [P] Déclarer les mêmes tables/colonnes dans `src/lib/db/schema.ts` (définitions drizzle-orm) en cohérence exacte avec T005 ; conserver `idx_kernel_sessions_principal` (schéma.ts:224) pour la révocation globale **sans migration**.
- [ ] T007 Étendre le **port d'écriture** du store (`src/lib/kernel/store.ts`) : méthodes provisioning (insert principal/identity/credential, **mint** de session, revoke ciblée **et globale** par `principalId`, insert/consommation de `AuthToken`, append au `PrivilegeJournal`) sur l'interface `KernelStore` + `InMemoryKernelStore` + `postgresKernelStore`. **Le port de lecture démo existant reste inchangé** (FR-019/020/021).
- [ ] T008 Implémenter `src/lib/kernel/auth/credentials.ts` : hash/verify **Argon2id** avec préfixe versionné `$argon2id$v=19$m=..,t=..,p=..`, **rehash opportuniste** au login si paramètres montés, verify en **temps constant** (R2). Le mot de passe clair **jamais** persisté/loggé.
- [ ] T009 [P] Implémenter `src/lib/kernel/auth/identities.ts` : normalisation e-mail (lowercase + trim), mapping **identity ↔ principal ↔ tenant unique** (FR-011), **refus** si mapping absent **ou ambigu** (edge case), le client ne fournit jamais tenant/principal/scopes.
- [ ] T010 [P] Implémenter `src/lib/kernel/auth/tokens.ts` : jeton haute entropie **≥ 128 bits (CSPRNG)**, stocké **hashé** (réutilisation du patron HMAC-SHA256 `token.ts`), `purpose ∈ {verify_email, password_reset}`, TTL (vérif ≈ 24 h, reset ≈ 15–30 min — R4), **un seul actif par (principal,purpose)** (la ré-émission invalide le précédent), **consommation atomique** `UPDATE ... SET used_at=now() WHERE token_hash=? AND used_at IS NULL AND expires_at > now() RETURNING` (principe I). Le jeton **brut jamais persisté**.
- [ ] T011 [P] Implémenter `src/lib/kernel/auth/mailer.ts` : interface unique `Mailer.send(to, template, ctx)` isolant le domaine du fournisseur (R10) ; **no-op fail-closed** si fournisseur non configuré ; gabarits **sans données sensibles**. **Aucun fournisseur choisi** (dépend B5).
- [ ] T012 Implémenter `src/lib/kernel/auth/visibility.ts` : registre de règles A3 **par domaine**, **défaut = REFUS** (aucune règle ⇒ deny), constructeur de **prédicat au niveau requête** (SQL), cohérent avec `hasScope` (scope = capacité, visibilité = sous-ensemble de lignes) — contracts/visibility-rules.md.
- [ ] T013 Implémenter les primitives de bootstrap/ privilèges dans `src/lib/kernel/auth/provisioning.ts` : **garde du dernier admin actif** (transition atomique `UPDATE ... WHERE <prédicat> RETURNING`, principe I), **anti-auto-élévation** (un principal ne modifie pas ses propres scopes), helper d'append au journal de privilèges **append-only** (R9/R12).
- [ ] T014 Câbler la **durée de session réelle** (R8 ratifié ≈ 8 h / absolue 30 j / glissant) dans l'émission de session (`src/lib/kernel/session.ts`), **distincte** du clamp démo `[60 s, 30 min]` **laissé intact**.
- [ ] T015 [P] Bootstrap du **premier administrateur** par **seed idempotent, ponctuel, non public** (réutiliser `scripts/seed-kernel.ts` **après vérification d'adéquation**, puis **fermer** après initialisation ; **aucune route publique** d'élévation ; **aucun e-mail admin inventé**) (R12). Fournit le compte connu rendant **US1 indépendamment testable**.

**Checkpoint** : fondation prête — les histoires peuvent démarrer (en parallèle si capacité).

---

## Phase 3: User Story 1 — Se connecter avec une identité réelle vérifiée (Priority: P1) — MVP

**Goal**: un utilisateur réel muni d'une preuve vérifiée serveur obtient une session gouvernée (identité/tenant/scopes **décidés serveur**) hors mode démo.

**Independent Test**: avec un compte bootstrap (T015) provisionné, un opérateur se connecte en prod **sans** drapeau démo et n'obtient **que** les scopes serveur.

### Tests for User Story 1 (obligatoires — échouer avant implémentation)
- [ ] T016 [P] [US1] **Unit simulée** `src/lib/kernel/auth/login.test.ts` (InMemoryKernelStore) : preuve valide → session mintée ; preuve invalide/absente/malformée → **aucune session + aucun cookie** ; scopes issus **uniquement** du serveur ; principal/tenant/scope **fournis par le client ignorés** (US1-AC1..4, FR-002/003/012/016).
- [ ] T017 [US1] **Intégration stockage RÉEL** `src/lib/kernel/auth/login.integration.test.ts` (Neon nommé) : émission **seulement après** vérif Argon2id ; **porteur brut jamais** en base/JSON/URL/log ; cookie `HttpOnly` posé **uniquement** au succès. → **PROVEN-LIVE sur infra nommée**.

### Implementation for User Story 1
- [ ] T018 [US1] Implémenter `src/app/api/auth/login/route.ts` : vérifier via `credentials.ts`, **exiger `status=active`**, **mint** via store, poser cookie via `cookies.ts` ; **401 générique identique** pour compte inconnu / mauvais mdp / pending / disabled (R5 anti-énumération) ; `429` rate-limit ; `503` fail-closed (store/secret absents, FR-023).
- [ ] T019 [US1] Imposer l'**identité autoritaire serveur** : ignorer tout principal/tenant/scope client (FR-003/012) ; résoudre via le **noyau `resolveAuth` existant inchangé** (FR-015) — aucune élévation à la connexion (identity ≠ tous les droits, FR-016).
- [ ] T020 [US1] Raccorder la lecture gouvernée au cockpit/kernel **sans toucher** `POST /api/session` (démo) ; vérifie la non-intersection démo↔réel.
- [ ] T021 [P] [US1] **E2E** `e2e/auth-login.spec.ts` (Playwright, backend réel + Neon) : login compte bootstrap → lecture gouvernée → **non-régression** : démo refusée en prod.

**Checkpoint**: US1 fonctionnelle et testable seule → **MVP livrable**.

---

## Phase 4: User Story 2 — Expirez, déconnectez et révoquez (Priority: P1)

**Goal**: expiration serveur, déconnexion (révocation courante) et **révocation globale** d'un principal, sans toucher autrui.

**Independent Test**: après US1, une session expirée/révoquée est refusée ; la révocation globale d'un principal coupe **toutes ses** sessions et **aucune autre** (SC-005).

### Tests for User Story 2
- [ ] T022 [P] [US2] **Unit simulée** `src/lib/kernel/auth/session-lifecycle.test.ts` : expiration refusée ; logout révoque le **courant seulement** ; révocation globale = toutes les sessions du principal et aucune autre ; révocation ciblée multi-onglets préserve les autres (US2-AC1..5, FR-008/009/010).
- [ ] T023 [P] [US2] **Intégration RÉELLE** `src/lib/kernel/auth/session-lifecycle.integration.test.ts` : logout `UPDATE ... SET revoked_at` idempotent ; **globale via `idx_kernel_sessions_principal` sans migration** ; **missions persistées survivent** au logout.

### Implementation for User Story 2
- [ ] T024 [US2] Implémenter `src/app/api/auth/logout/route.ts` : révoquer la **session courante** serveur (`UPDATE ... SET revoked_at WHERE token_hash=? AND revoked_at IS NULL`, idempotent), purger le cookie, **les missions survivent** (FR-009).
- [ ] T025 [US2] Faire respecter **expiration + révocation serveur à chaque opération gouvernée** (FR-008) via le chemin `resolveAuth` (la session morte ne fabrique pas de succès).
- [ ] T026 [US2] Exposer la capacité **`revokeAllSessionsForPrincipal(principalId)`** (store T007) — distincte et non destructive de la révocation ciblée (FR-010) ; consommée par désactivation + changement/récupération de mdp (US4, R6).
- [ ] T027 [P] [US2] **E2E** `e2e/auth-logout-revoke.spec.ts` : login → logout → refus post-révocation ; multi-onglet : revoke ciblée ≠ coupe l'autre.

**Checkpoint**: US1 + US2 indépendamment fonctionnelles.

---

## Phase 5: User Story 3 — Refus ferme et isolation par défaut (Priority: P1)

**Goal**: tout accès non vérifié/expiré/révoqué/inter-tenant/usurpé est **refusé par défaut**, **sans fuite d'existence**.

**Independent Test**: rejouable dès US1 — codes de refus (401/403/404/503) + **non-divulgation** d'existence sur toutes routes gouvernées.

### Tests for User Story 3
- [ ] T028 [P] [US3] **Unit simulée** `src/lib/kernel/auth/fail-closed.test.ts` : sans session → 401 ; porteur d'un **autre tenant** → **404** (jamais 403 qui confirmerait) ; incohérence tenant du principal → 403 ; portée absente → 403 ; store/secret absents → **503 fail-closed** (aucune émission partielle/cookie/faux succès) ; **visibilité sans règle → deny** (US3-AC1..5, FR-013/018/023).
- [ ] T029 [P] [US3] **Intégration RÉELLE** : refus inter-tenant **404** sur les routes gouvernées **lecture/exécution/annulation/reprise** ; anti-énumération (temps lissé).

### Implementation for User Story 3
- [ ] T030 [US3] Appliquer la **visibilité A3 au niveau requête** sur les routes gouvernées via le prédicat `visibility.ts` (défaut = refus) ; **conserver** l'inter-tenant `404` existant (il ne suffit pas, il ne disparaît pas).
- [ ] T031 [US3] Confirmer la **chaîne fail-closed existante** (`resolveAuth`, incohérence de tenant 403) **inchangée** et **couverte** par les nouveaux tests (FR-018, principe III) — l'auth réelle n'élargit **pas** la surface.
- [ ] T032 [P] [US3] **E2E** `e2e/auth-fail-closed.spec.ts` : op protégée sans session → 401 ; ressource autre tenant → 404 ; tentative d'élévation de scope → 403.
- [ ] T033 [US3] Vérifier qu'aucune **route anonyme additionnelle** n'élargit la surface (register/login/etc. = seuls ajouts) + **scan anti-fuite de bundle** (SC-006) : 0 secret/porteur/chemin interne.

**Checkpoint**: invariant fail-closed prouvé dès la 1re livraison (constitution III/IV/VII).

---

## Phase 6: User Story 4 — Approvisionnement et cycle de vie du compte (Priority: P2)

**Goal**: compte réel créé de façon contrôlée (auto-inscription + **vérification e-mail obligatoire** B4-bis), récupération, désactivation, changement de secret ⇒ **révocation globale**.

**Independent Test**: un compte provisionné peut se connecter ; un compte **pending** n'a **aucune** permission métier ; un compte **désactivé** ne peut plus ouvrir de session.

### Tests for User Story 4
- [ ] T034 [P] [US4] **Unit simulée** `src/lib/kernel/auth/lifecycle.test.ts` : register → `status=pending` + rôle `member` (**sans `tool:execute` ni admin**) + **0 permission métier** ; verify-email → `active` atomique ; reset → remplacement credential + **révocation globale** ; désactivation → toutes sessions coupées + blocage nouvelle émission ; e-mail **unique** ; mdp **≥ 12 + compromis rejeté** (US4-AC1..3, FR-024, B4/B4-bis).
- [ ] T035 [P] [US4] **Intégration RÉELLE** : double-inscription même e-mail → **même réponse générique** ; jeton usage unique ; reset coupe bien **toutes** les sessions en base réelle.

### Implementation for User Story 4
- [ ] T036 [US4] Implémenter `src/app/api/auth/register/route.ts` : politique mdp **≥ 12** + **contrôle des mots de passe compromis** (B4) ; créer principal `pending` + identity + credential (Argon2id) ; émettre jeton `verify_email` ; envoyer via `mailer` ; **202 générique** (« si l'adresse est valide… ») — jamais l'existence (R5).
- [ ] T037 [US4] Implémenter `src/app/api/auth/verify-email/route.ts` : consommer le jeton **atomiquement** (usage unique, non expiré) → `status=active` ; **400 générique** si invalide/expiré/déjà utilisé (pas de distinction divulgatrice, B4-bis).
- [ ] T038 [US4] Implémenter `src/app/api/auth/forgot-password/route.ts` : **si** compte `active` → émettre `password_reset` (un seul actif, invalide le précédent, TTL ≈ 15–30 min) + Mailer ; **202 toujours** générique (existence non révélée).
- [ ] T039 [US4] Implémenter `src/app/api/auth/reset-password/route.ts` : consommer le jeton atomiquement ; **remplacer le credential** (Argon2id re-versionné) ; **révoquer TOUTES les sessions** (T026, R6, `idx_kernel_sessions_principal`, **sans migration**) ; journaliser (`PrivilegeJournal`).
- [ ] T040 [US4] Flux de **désactivation** (admin autorisé, **journalisé**) : `status=disabled` + **révocation globale** (R6) + interdiction de nouvelle émission. Aucune route publique.
- [ ] T041 [P] [US4] Module `src/lib/kernel/auth/password-policy.ts` : longueur **≥ 12** + **breached-password check** (B4), réutilisé par register/reset ; seuils depuis config T003.
- [ ] T042 [P] [US4] **E2E** `e2e/auth-lifecycle.spec.ts` : register → verify → login → changement mdp → **anciennes sessions refusées** ; compte disabled → login refusé (401 générique).

**Checkpoint**: cycle de vie complet sans contournement de privilèges.

---

## Phase 7: User Story 5 — Séparation stricte démo ↔ réel (Priority: P3)

**Goal**: la démo garde son comportement ; **aucun contournement** démo↔réel dans les deux sens.

**Independent Test**: en prod `KELYOS_DEMO_ENABLED=1` → mint démo **refusé** (inchangé) ; l'auth réelle ne consulte **jamais** le flag ; démo et réel sans intersection de privilèges.

### Tests for User Story 5
- [ ] T043 [P] [US5] **Unit simulée** `src/lib/kernel/auth/demo-separation.test.ts` : prod + flag démo → refus fail-closed **inchangé** (`demoEnabled()` non modifié) ; la voie réelle ne dépend d'**aucun** flag démo ; scopes démo moindres (`DEMO_SCOPES`) intacts (US5-AC1..3, FR-004/019/020/021).
- [ ] T044 [US5] **Non-régression** : `POST /api/session` + campagnes démo existantes **inchangés** ; test de garde « **aucune voie de contournement** » dans les deux sens (session démo n'obtient pas de droits réels, ni l'inverse par confusion).
- [ ] T045 [P] [US5] **E2E** `e2e/auth-demo-separation.spec.ts` : prod sans flag → démo refusée ; non-intersection privilèges démo/réel.

**Checkpoint**: acquis LOT 7–24 préservés (principe VI).

---

## Phase 8: Polish & Cross-Cutting Concerns

- [ ] T046 [P] Durcir **CSRF/transport** (R7) : évaluer `SameSite=Strict` vs `Lax + jeton anti-CSRF` sur les POST d'état (register/login/logout/verify/reset) ; `Secure` décidé **uniquement** par config serveur (`isSecureRequest`, jamais un en-tête client) ; réutiliser `assertTrustedOrigin`.
- [ ] T047 [P] Câbler le **rate limiting** (R3) : verrou **temporaire** par compte à backoff exponentiel (≈ 1 min → 15 min → 1 h, **jamais permanent**) + **leaky bucket par IP** sur register/login/forgot/reset ; compteur réinitialisé au succès ; journalisation **sans** révéler l'existence du compte.
- [ ] T048 **Journalisation de sécurité** (R9) : événements inscription/connexion (échec/réussite)/vérification/récupération/changement mdp/attribution-retrait privilège/désactivation/révocation globale, **corrélation** incluse, message **borné ≤ 300, aucun secret/jeton/e-mail en clair** ; `PrivilegeJournal` **append-only**.
- [ ] T049 [P] **Compléter l'inventaire de visibilité A3** (D2 ratifié = **CRM/ERP/Production/Workspace** + missions/S3/exports/journaux/listes) : déclarer la règle de **chaque** domaine (sinon = deny) dans `contracts/visibility-rules.md` + registre `visibility.ts`. Condition d'entrée d'implémentation.
- [ ] T050 [P] **Finaliser les paramètres Argon2id par mesure en environnement réel** (R2) : fixer `m/t/p` (min OWASP `m=19456 KiB,t=2,p=1` ou alternative `m=64 MiB,t=3,p=4`), documenter versionnement + rehash.
- [ ] T051 **Lisser l'anti-énumération** (R5) sur register/forgot/verify : réponses identiques + temps lissé.
- [ ] T052 **Exécuter les 5 portes** (constitution V, à l'implémentation) : `tsc --noEmit`, `vitest run`, `playwright test`, `race-atomicity.mjs`, `next build` — **toutes vertes**.
- [ ] T053 **Validation quickstart.md** : rejouer les scénarios d'acceptation + preuves B5 contre l'infra réelle nommée.
- [ ] T054 **[BLOCKED — gate d'activation] Établir les preuves opérationnelles B5** (`NOT_PROVEN` → `PROVEN`) : terminaison TLS ; reverse proxy + fiabilisation `X-Forwarded-Proto` (**avec test d'en-tête spoofé**) ; **absence d'accès Internet direct** non maîtrisé ; émission cookie `Secure` sur HTTPS ; stockage/accès/**rotation des secrets** ; tests de config fail-closed. **L'activation en production reste bloquée tant que B5 n'est pas prouvé** (n'est PAS résolu par la conception).
- [ ] T055 **Garde de déclaration** : NE PAS déclarer l'auth de production opérationnelle avant SC-001..SC-008 prouvées sur infra nommée + **B5 prouvé** + 5 portes vertes.

---

## Dependencies & Execution Order

### Phase Dependencies
- **Setup (P1)** : aucune dépendance — immédiat.
- **Foundational (P2)** : dépend de P1 — **BLOQUE toutes les histoires**.
- **US1..US5 (P3..P7)** : dépendent toutes de **P2 terminée** ; ensuite séquentiel P1→(priorité) ou parallèle.
- **Polish (P8)** : dépend des histoires ciblées ; T054/T055 = **gates d'activation** transverses.

### User Story Dependencies
- **US1 (P1)** : après P2. Requiert T015 (bootstrap admin) comme **compte connu** pour être testable seule. MVP.
- **US2 (P1)** : après P2, **nécessite US1** (une session à révoquer).
- **US3 (P1)** : après P2, **nécessite US1** (routes à protéger). Renforce les invariants existants.
- **US4 (P2)** : après P2, **nécessite US1+US2** (révocation globale pour reset/désactivation).
- **US5 (P3)** : après P2, vérifie la **non-régression** (peut se tester en parallèle de US1).

### Within Each Story
- Tests **écrits d'abord et en échec** avant implémentation (principe V).
- Modèle/store avant service ; service avant endpoint ; endpoint avant intégration ; histoire complète avant la suivante.

### Parallel Opportunities
- Tasks marquées `[P]` dans une même phase (fichiers distincts, pas de dépendance croisée).
- Une fois P2 fait : US1 → US2/US3 peuvent être menés en parallèle ; US5 en parallèle de US1.

---

## Parallel Example: Foundational + User Story 1
```bash
# Foundational en parallèle (fichiers distincts) :
T006 schema.ts | T009 identities.ts | T010 tokens.ts | T011 mailer.ts | T015 seed-kernel.ts
# Tests US1 ensemble (avant impl) :
T016 unit login.test.ts | T017 integration login.integration.test.ts
```

---

## Implementation Strategy

### MVP First (User Story 1)
1. Phase 1 Setup → 2. Phase 2 Foundational (**CRITIQUE**, bloque tout) → 3. Phase 3 **US1** (avec T015 bootstrap) → 4. **STOP & VALIDATE** US1 seule (unit + intégration réelle + e2e) → 5. démo/demo si prêt.

### Incremental Delivery
Setup → Foundational → US1 (connexion réelle) → US2 (révocation) → US3 (fail-closed/isolation) → US4 (cycle de vie) → US5 (séparation démo) → Polish. Chaque incrémentation **sans régression** des précédentes.

### Activation Gate (non négociable)
`/speckit.implement` exécuté **uniquement** avec autorisation explicite ; **production activée uniquement** si **T052 (5 portes) + T054 (B5 prouvé) + T055** satisfaits. **B5 = `NOT_PROVEN`** à ce jour.

---

## Notes
- `[P]` = fichiers distincts, sans dépendance. `[US#]` = traçabilité à l'histoire.
- Ne jamais confondre `UNIT-PASSED` (simulé, InMemoryKernelStore) et `PROVEN-LIVE` (Neon/serveur nommés) — spec §Critères de test.
- Additivité stricte (principe VI) : migrations **Drizzle uniquement**, préparées (B6), non destructives ; **démo intacte** ; rollback + non-régression exigés.
- Aucune **valeur d'environnement inconnue** affirmée acquise : R2/R3/R8 à **valider par mesure** ; R8 ratifié comme valeur de conception.
- Commit **uniquement sur demande explicite** (principe VII).
