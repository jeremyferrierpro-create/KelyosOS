# Implementation Plan: Authentification réelle de production (hors démo)

**Branch** : `005-real-production-auth` (config feature Spec Kit ; branche Git réelle = `main`) · **Date** : 2026-10-27 · **Spec** : [spec.md](./spec.md)

**Input** : Feature specification from `specs/005-real-production-auth/spec.md`

**Note** : Plan produit par `/speckit.plan` (LOT 33). **Ce plan ne code rien** — il décrit la conception, les décisions d'architecture et les jalons. **Aucune migration, dépendance, route, schéma ou code n'est créé ni appliqué ici.** **Aucune authentification de production n'est déclarée opérationnelle.** **B5 = `NOT_PROVEN`.**

## Summary

Ajouter une **porte d'entrée d'authentification réelle** (identifiants locaux vérifiés serveur → session) **sans réécrire** le noyau d'autorisation existant (`resolveAuth` → `(principal, tenant, scopes)` avec contrôle d'intégrité de tenant, sessions à hash HMAC, cookie `HttpOnly`, cycle CAS des missions). Modèle retenu : **authentification locale** (B1), **tenant unique multi-utilisateurs** (B2), **cycle de vie complet** (auto-inscription + vérification e-mail obligatoire + récupération + désactivation + révocation globale — B4/B4-bis), **visibilité intra-tenant mixte A3 à moindre privilège** (A), **rôles serveur avec moindre privilège par défaut et bootstrap admin non public** (B). Toute évolution de base est **additive et préparée** (B6), non appliquée.

## Technical Context

**Language/Version** : TypeScript 5 (strict) ; exécution **serveur Node.js** (route handlers Next.js 16 App Router) ; client React 19.
**Primary Dependencies** : `drizzle-orm` + `@neondatabase/serverless` (PostgreSQL), `zod` 4, `crypto`/WebCrypto (`token.ts`, HMAC-SHA256 existant). **À ajouter lors de l'implémentation (justifié par B1/Argon2id, non ajouté ici)** : une bibliothèque **Argon2id serveur maintenue et compatible runtime Node** (candidat `@node-rs/argon2` — **à valider** avant fixation, cf. research.md) ; l'authentification **ne doit pas** reposer sur WebCrypto pour Argon2 (non fourni). **Messagerie** : abstraction + **fournisseur injecté par configuration** (aucun choisi, aucune dépendance ajoutée dans ce LOT).
**Storage** : Neon PostgreSQL — tables additivas préfixées `kernel_*` (schéma existant `kernel_tenants`/`kernel_principals`/`kernel_sessions`/`kernel_missions`).
**Testing** : `vitest` (node — unit + intégration contre stockage réel), `@playwright/test` (E2E navigateur), scripts de campagne existants (`race-atomicity.mjs`, campagnes B/C).
**Target Platform** : serveur Next.js (runtime Node) + navigateur.
**Project Type** : application web (cockpit frontend + backend kernel API), **projet unique** (`src/app` + `src/lib`).
**Performance Goals** : latences d'authentification bornées ; Argon2id dimensionné pour un coût mémoire/temps maîtrisé côté serveur (valeurs en research.md).
**Constraints** : fail-closed ; isolation tenant **au niveau requête** (principe III) ; sanitisation ≤ 300 caractères sans secret/jeton/PII (principe IV) ; porteur brut jamais persisté/loggé ; **single-tenant multi-utilisateurs** ; aucun contournement démo↔réel.
**Scale/Scope** : déploiement à petit nombre d'utilisateurs réels ; surface = porte d'entrée + cycle de vie + rôles + visibilité.

## Constitution Check

*GATE : doit passer avant la recherche Phase 0. Re-vérifié après la conception Phase 1.*

| Principe | Verdict | Commentaire de conception |
|---|---|---|
| **I. Atomicité des transitions** | **PASS** | Révocation (ciblée/globale) et usage des jetons = `UPDATE ... WHERE <prédicat> RETURNING` (idempotent) ; le retrait/usage d'un jeton de récupération est une transition atomique (usage unique). |
| **II. Reprise conservatrice** | **PASS (N/A runtime)** | L'auth n'introduit pas d'étape `running` ; le **bootstrap** et le provisioning doivent être **idempotents** (pas de double création). |
| **III. Isolation tenant & moindre privilège** | **PASS (étendu)** | Inter-tenant `404` conservé. **A3 intra-tenant** : chaque ressource déclarée par domaine ; **défaut = refus** ; filtre **au niveau requête** (SQL), pas applicatif après coup. Rôle par défaut minimal, sans `tool:execute`. |
| **IV. Exposition minimale** | **PASS** | Erreurs d'auth génériques (anti-énumération), message borné, aucun secret/jeton/e-mail en clair en réponse ni journal ; événements de sécurité journalisés côté serveur sans PII. |
| **V. Test-first, 5 portes** | **PASS (exécution différée)** | Le plan **définit** les portes (`tsc --noEmit`, `vitest run`, `playwright test`, `race-atomicity.mjs`, `next build`) + tests sécurité/non-régression ; **non exécutées ici** (aucun code). |
| **VI. Additif & préservation** | **PASS (avec justifications)** | Réutilisation du cycle session/`resolveAuth`/gouvernance ; **schéma uniquement via Drizzle** (`drizzle/`), **préparé non appliqué** (B6) ; nouvelles dépendances **justifiées** (Argon2id ← B1 approuvé ; mailer ← B4) ; démo inchangée, aucune régression. |
| **VII. Discipline Git & statut** | **PASS** | Aucun commit/push/reset/deploy ; **auth = NOT_PROVEN/ABSENTE** ; **B5 = NOT_PROVEN** ; seuls des artefacts documentels sont produits (CONTRACT-PROVEN). |

**Post-Phase-1 re-check** : les sept portes restent PASS. **Aucune violation** → Complexity Tracking non requis. **B5 n'est pas une violation de constitution** : c'est une **porte de mise en production** (jalon §6), conservée `NOT_PROVEN`.

## Project Structure

### Documentation (cette feature)

```text
specs/005-real-production-auth/
├── spec.md              # clarifié (LOT 31) + décisions de conception (LOT 33)
├── plan.md              # CE fichier (/speckit.plan)
├── research.md          # Phase 0 — décisions techniques + alternatives
├── data-model.md        # Phase 1 — entités, colonnes additifs, états, contraintes
├── quickstart.md        # Phase 1 — guide de validation exécutable (futur)
├── contracts/           # Phase 1 — contrats d'endpoints + règles de visibilité
│   ├── auth-endpoints.md
│   └── visibility-rules.md
├── checklists/requirements.md
└── tasks.md             # Phase 2 — /speckit.tasks (PRODUIT LOT 34 — 55 tâches, 8 phases, MVP=US1)
```

### Source code (racine du dépôt) — disposition **additive** prévue (non créée)

```text
src/lib/kernel/                 # EXISTANT — réutilisé, non réécrit
├── auth.ts session.ts store.ts cookies.ts config.ts token.ts types.ts   # invariants (contraintes)
└── auth/                       # NOUVEAU — porte d'entrée réelle (additif)
    ├── identities.ts           # mapping e-mail/identifiant ↔ principal ↔ tenant unique
    ├── credentials.ts          # Argon2id hash/verify + version params + rehash opportuniste
    ├── provisioning.ts         # auto-inscription, activation (post-vérif.), désactivation, bootstrap admin
    ├── tokens.ts               # jetons vérification/récupération (hash, TTL, usage unique, invalidation)
    ├── mailer.ts               # abstraction fournisseur (interface isolée), injection config
    └── visibility.ts           # règles A3 par domaine ; défaut = refus

src/app/api/auth/               # NOUVEAUX endpoints (additifs) — /api/session DÉMO inchangé
├── register/route.ts  login/route.ts  logout/route.ts
├── verify-email/route.ts  forgot-password/route.ts  reset-password/route.ts

src/lib/db/schema.ts            # extensions additives kernel_* (colonnes + tables) — via Drizzle, PRÉPARÉ
drizzle/                        # migration additive — PRÉPARÉE, NON créée ni appliquée dans ce LOT
```

**Structure Decision** : projet **unique** Next.js App Router ; la couche réelle est **isolée** sous `src/lib/kernel/auth/` et `src/app/api/auth/` pour ne jamais toucher la porte démo ni le noyau d'autorisation. Les règles de visibilité s'appliquent **au niveau requête** sur les routes gouvernées existantes.

## Architecture decisions (résumé — détail dans research.md)

- **A — Visibilité intra-tenant** : mixte **A3**, moindre privilège, **défaut = refus** ; inventaire par domaine (CRM/ERP/production, listes, recherches, exports, pièces jointes, journaux, API) à produire avant implémentation. Inter-tenant `404` maintenu et non suffisant.
- **B — Rôles** : rôle **minimal par défaut** (aucun `tool:execute`, aucun admin) ; **scopes autoritaires serveur persistés** ; **anti-auto-élévation** ; attribution/retrait **journalisés** ; **garde du dernier admin actif** ; **premier inscrit ≠ admin** ; **bootstrap non public** (seed idempotent, cf. `scripts/seed-kernel.ts`, vérifié adéquat puis fermé après initialisation).
- **B4-bis — Vérification e-mail** : **obligatoire avant activation métier** ; compte créé « pending » ; aucune permission métier avant validation ; anti-énumération, jeton TTL + usage unique, limitation des envois, renvois sûrs.
- **Désactivation ↔ sessions** : la désactivation **révoque toutes** les sessions (via `idx_kernel_sessions_principal`, **sans migration**) et interdit toute nouvelle émission ; **changement/récupération de mot de passe ⇒ révocation globale**.
- **C — Paramètres** : cf. research.md (Argon2id, rate limiting, jetons, CSRF/cookies, TTL session réelle, journalisation, messagerie).

## Migration strategy (B6 — préparation, non application)

Additif et non destructif, **uniquement via Drizzle** (`drizzle/`), **autorisé en préparation, ni créé ni appliqué dans ce LOT** :
- colonnes additivas sur `kernel_principals` (statut de compte `pending|active|disabled`, e-mail normalisé **unique**, drapeau vérifié) — ou table d'extension dédiée, arbitré en data-model ;
- nouvelles tables : **identifiants de connexion** (hash Argon2id + version params), **jetons** (vérification/récupération : hash, purpose, expireAt, usedAt), **journal de privilèges** (append-only) ;
- **révocation globale** : **aucune migration** (index existant `idx_kernel_sessions_principal`) → **opération applicative** seulement.
Rollback + non-régression (identité démo intacte) exigés en tests.

## Testing & quality gates (principe V — à exécuter à l'implémentation, pas ici)

- **Unitaires simulées** (InMemoryKernelStore) : résolution porteur, refus preuve invalide/expirée/révoquée, incohérence tenant (403/404), défaut = refus visibilité, anti-auto-élévation, garde dernier admin, jetons usage unique. → **UNIT-PASSED ≠ PROVEN-LIVE**.
- **Intégration stockage réel** : émission seulement après preuve vérifiée ; porteur brut jamais en base/log ; révocation ciblée **et globale** observées ; e-mail unique ; anti-énumération. → **PROVEN sur infra nommée**.
- **E2E navigateur** : register→verify→login→accès gouverné→logout→refus post-révocation ; récupération ; non-régression démo ; prod sans flag → démo refusée.
- **Sécurité** : CSRF/origine, cookie `Secure`/`HttpOnly`/`SameSite`, anti-fuite bundle (scan), limitation tentatives.
- **5 portes** de la constitution : `tsc --noEmit`, `vitest run`, `playwright test`, `race-atomicity.mjs`, `next build`.

## Operational validation milestone (B5 — NOT_PROVEN)

Jalon distinct, **obligatoire avant toute activation en production**, couvrant par **preuves concrètes** : terminaison TLS ; reverse proxy & fiabilisation `X-Forwarded-Proto` (avec test d'en-tête spoofé) ; absence d'accès Internet direct non maîtrisé ; émission du cookie `Secure` sur HTTPS ; stockage/accès/rotation des secrets ; tests de configuration fail-closed. **Aucune validation de production déclarée sur la seule base de la conception.**

## Conditions de mise en production (critères d'acceptation vérifiables)

Non bloquantes pour le plan, **bloquantes pour l'activation** : (1) SC-001..SC-008 prouvées sur infra réelle nommée ; (2) 5 portes vertes ; (3) jalon B5 prouvé ; (4) non-régression démo + campagnes B/C vertes ; (5) dépendances Argon2id + mailer validées en runtime réel ; (6) **ratification propriétaire des décisions de conception A/B/B4-bis/R8 — OBTENUE (LOT 34, 2026-10-27)**.

## Out of scope (ce LOT et cette feature)

Toute implémentation ; page de connexion ; création de routes/migrations/dépendances réelles ; bascule du mode gouverné par défaut ; déblocage Python ; modification cockpit/Dock/navigation ; refonte des 28 moteurs ; choix d'un fournisseur commercial. **`/speckit.tasks` LANÇÉ (LOT 34 → `tasks.md`)** ; `/speckit.analyze`/`implement` **non lancés** (`implement` gated portes V + B5 prouvé).

## Complexity Tracking

> Constitution Check sans violation injustifiée → **N/A**.
