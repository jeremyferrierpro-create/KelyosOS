# KELYOS — RAPPORT PHASE 1 · Fondation technique et frontière de sécurité

## A. Résultat

- **Phase :** 1 — Fondation technique et frontière de sécurité.
- **Objectif :** préparer la base technique du nouveau runtime KelyOS (socle d'API
  interne, contrats requête/réponse/erreur, corrélation, erreurs/timeouts, identité
  minimale principal/tenant/session, stratégie de secrets, config dev/test) **sans
  aucune refonte du frontend**.
- **Statut :** **VALIDÉE** — fondation opérationnelle, testée (27/27), branchée sur une
  persistance réelle (Neon), échec fermé vérifié en HTTP, design intact.
- **Fonctionnalités réellement opérationnelles :**
  - Socle kernel gouverné (`src/lib/kernel/`) : frontier d'authentification → autorisation,
    enveloppe corrélée unique, contrats zod, erreurs typées, timeout/annulation, hachage
    HMAC-SHA256 des jetons au repos.
  - Trois routes réelles : `/api/runtime/health` (publique, corrélée), `/api/runtime/identity`
    (gouvernée, `identity:read`), `/api/runtime/demo` (gouvernée, `demo_tenant:read` +
    validation d'entrée + timeout).
  - Persistance additive réelle (Neon) : tables `kernel_tenants`, `kernel_principals`,
    `kernel_sessions` + migration `0002` **appliquée** + seed de démonstration exécuté.
- **Limites restantes :**
  - Aucune autorisation par tenant au niveau SQL (RLS) ; l'isolation est appliquée dans
    la couche kernel (`resolveAuth`) — à durcir quand les missions/mémoires arriveront.
  - Les routes de niveau 1 lisent l'identité mais n'orchestrent encore aucune mission
    (c'est la Phase 2 — Operator Core).
  - Le mécanisme de rotation/révocation côté client (durée de vie du jeton démo 7 jours)
    est minimal ; la révocation est stockée (`revokedAt`) mais aucun endpoint de logout
    n'est exposé pour l'instant.

## B. Fichiers et base de données

**Fichiers créés — kernel (12) :**
- `src/lib/kernel/config.ts` — secret runtime (>=32), timeout, en-têtes. Serveur uniquement.
- `src/lib/kernel/correlation.ts` — id de corrélation (nanoid), validation anti-injection de log.
- `src/lib/kernel/errors.ts` — `KernelError` typé + code + statut HTTP.
- `src/lib/kernel/envelope.ts` — enveloppes `ok`/`fail` + `statusOf` (défaut 500).
- `src/lib/kernel/types.ts` — `Tenant`/`Principal`/`Session`/`AuthContext`/`RuntimeContext`, `SCOPE`, `hasScope`.
- `src/lib/kernel/token.ts` — `generateToken`/`hashToken`/`verifyToken` (WebCrypto HMAC-SHA256, comparaison temps constant).
- `src/lib/kernel/store.ts` — port `KernelStore` + adaptateurs Postgres (Neon/Drizzle) et `InMemoryKernelStore`.
- `src/lib/kernel/auth.ts` — `bearerToken`, `resolveAuth` (échec fermé), `requireScope`.
- `src/lib/kernel/contracts.ts` — `PaginationSchema`, `mustParse`, `paramsToObject`.
- `src/lib/kernel/asyncutil.ts` — `withTimeout` (timeout 504 / annulation 499).
- `src/lib/kernel/http.ts` — glue Next : `baseContext`, `authenticatedContext`, `runGuarded`.
- `src/lib/kernel/index.ts` — surface publique (exclut `http.ts` pour garder les tests unitaires hors Next).

**Fichiers créés — API & script :**
- `src/app/api/runtime/health/route.ts`, `src/app/api/runtime/identity/route.ts`, `src/app/api/runtime/demo/route.ts`.
- `scripts/seed-kernel.ts` (+ script npm `seed:kernel`) — seed de démonstration **explicite, ré-exécutable, jamais automatique en production**.

**Fichiers modifiés :**
- `src/lib/db/schema.ts` — ajout **additif** des 3 tables `kernel_*` (aucune table existante altérée).
- `package.json` — ajout de `seed:kernel`.
- `.env.local` — ajout de `KELYOS_RUNTIME_SECRET` (secret **développement**, serveur uniquement ;
  même classe que l'`ENCRYPTION_KEY` déjà présente). **À remplacer en production ; ne jamais exposer au navigateur.**

**Fichiers supprimés :** aucun.

**Migrations :**
- `drizzle/0002_kernel_foundation.sql` — strictement additive (CREATE TABLE / ADD CONSTRAINT /
  CREATE INDEX). Snapshot + entrée `_journal` générés. **Appliquée sur la base Neon de développement.**
  Retour arrière possible : DROP des 3 tables `kernel_*` (aucune donnée utilisateur touchée).

**Tables & relations :** `kernel_tenants` (1) → `kernel_principals` (N, FK cascade) →
`kernel_sessions` (N, FK cascade sur principal + tenant). Contrainte `unique` sur `slug` (tenant)
et `token_hash` (session). Index sur `tenant_id`, `principal_id`, `slug`, `token_hash`.

**Seed de démonstration :** un tenant `is_demo = true` (`kelyos-demo`), un principal humain
`demo-operator` (scopes `runtime:read, identity:read, demo_tenant:read`), une session au jeton
haché (hash stocké, brut imprimé une seule fois). Note : le jeton brut n'est **jamais** stocké.

**Procédure de test navigateur :**
1. `node node_modules/drizzle-kit/bin.cjs migrate`
2. `node node_modules/tsx/dist/cli.mjs scripts/seed-kernel.ts` → affiche `KELYOS_DEMO_TOKEN`.
3. `GET /api/runtime/health` (sans jeton) → 200. `GET /api/runtime/identity` avec
   `Authorization: Bearer <token>` → 200 ; sans jeton → 401 ; `?limit=abc` sur `/demo` → 400.

## C. Trois ensembles de tests

**Ensemble A — fonctionnel** (`src/lib/kernel/foundation.test.ts`, 12 tests)
- Objectif : scénario nominal des briques pures (corrélation, enveloppe, contrats, erreurs, timeout).
- Commande : `node node_modules/vitest/vitest.mjs run src/lib/kernel` → **12 PASS**.
- Preuves : normalisation/rejet d'id de corrélation ; enveloppe succès/erreur sans fuite ;
  `statusOf` 401/503/500 ; `mustParse` défauts + rejet `invalid_input` (400) ; `withTimeout`
  résultat rapide, `timeout` (504), `canceled` (499).

**Ensemble B — intégration / persistance** (`src/lib/kernel/auth.test.ts`, section B)
- Objectif : aller-retour store + résolution nominale d'authentification/autorisation, isolation des données démo.
- Résultat : **PASS** (roundtrip hash/verify, `resolveAuth` → principal/tenant/session,
  `requireScope` accordé, `listDemoTenants` ne renvoie que l'isDemo).
- **Vérification navigateur/réelle (HTTP contre le serveur + Neon)** :
  - `health` → 200 `{authConfigured:true, dbConfigured:true}` + en-tête `x-kelyos-correlation-id`.
  - `identity` (bon jeton) → 200, données **redacted** (aucun jeton/hash renvoyé).
  - `demo` (bon jeton) → 200, `count:1`, uniquement le tenant démo. Persistance relue depuis Neon.

**Ensemble C — sécurité adversariale** (`src/lib/kernel/auth.test.ts`, section C + HTTP)
- Objectif : rejeter fermement les accès/entrées invalides.
- Unitaires (**PASS**) : pas de jeton → 401 ; jeton inconnu → 401 ; révoqué → 401 ; expiré → 401 ;
  incohérence inter-tenant → 403 ; scope manquant → 403 ; entrée malformée → 400 ;
  secret absent → 503 ; store absent → 503.
- HTTP réel : `identity` sans jeton → **401 `unauthorized`** ; `identity` faux jeton → **401
  `Session invalide`** ; `demo?limit=abc` → **400 `invalid_input`** (détails non sensibles, pas de stack).

**Total : 27/27 tests kernel PASS.** `tsc --noEmit` propre. `next build` : compiled successfully,
11 routes (dont les 3 routes runtime dynamiques) ; seul résidu = avertissement NFT **préexistant**
de `src/lib/dwwm/scanner.ts` (hors Phase 1).

## D. Sécurité

- **Menaces couvertes :** accès sans identité ; falsification de jeton ; rejeu d'un jeton
  expiré/révoqué ; élévation/ contournement de permission (`requireScope`) ; accès inter-tenant
  (incohérence session/principal/tenant) ; entrée malformée ; injection de log via id de
  corrélation (charset/longueur bornés) ; épuisement de ressource (`withTimeout` borné) ;
  fuite de secret (le hash et le jeton brut ne quittent jamais le serveur ; réponse `identity` redacted).
- **Accès refusés (vérifiés) :** 401/403/400/503 selon le cas, jamais de succès silencieux.
- **Secrets/données contrôlés :** `KELYOS_RUNTIME_SECRET` serveur uniquement ; jetons stockés
  hachés (HMAC-SHA256) ; comparaison temps constant ; aucune valeur secrète dans les traces ni les réponses.
- **Fail-closed :** sans secret ou sans store, `resolveAuth` lève `unavailable` (503) — le kernel
  n'invente jamais d'identité (pas de défaut « owner »).
- **Risques non couverts (à traiter plus tard) :** pas encore de RLS PostgreSQL ; pas de rate-limiting
  applicatif ; pas de endpoint de révocation/logout ; pas d'audit persistant des décisions (Phase 5).

## E. Design

- **Composants visuels touchés :** **aucun.** La Phase 1 est confinée aux couches
  `src/lib/kernel/*`, `src/app/api/runtime/*`, `src/lib/db/schema.ts` (additif), `scripts/`, `.env.local`, `package.json`.
- **Justification :** la frontière de sécurité est purement serveur/persistance ; elle ne motive
  aucun changement de rendu.
- **Contrôle de non-régression :** `git status` confirme qu'aucun fichier de style ni composant
  `components/**` n'est modifié par le travail de Phase 1 (les diffs de `globals.css`/composants
  présents proviennent du renommage ARIA→Kelyos **déjà acquis**, hors cette phase). `next build`
  réussit ; les routes existantes et le cockpit restent inchangés.
- **Différences constatées :** aucune.

## F. Statut des capacités

- `PROVEN` — frontière d'authentification/autorisation fail-closed, enveloppes corrélées,
  contrats d'entrée, timeout/annulation, hachage de jetons, persistance réelle Neon des tables
  `kernel_*`, seed de démonstration, routes health/identity/demo (vérifiées en HTTP réel).
- `CONTRACT-PROVEN` — port `KernelStore` et surface `@/lib/kernel` (contrats stables pour les phases suivantes).
- `PARTIAL` — isolation par tenant (appliquée en couche, pas encore en RLS SQL).
- `NOT_PROVEN` — orchestration de missions, décisions, outils, mémoire (hors périmètre Phase 1).
- `MISSING` — moteur proactif, mail/notification (absents du périmètre et, rappelé en Phase 0, absents même d'OS2).

## G. Décision de phase

**PHASE VALIDÉE — PASSAGE À LA PHASE SUIVANTE**

Critères de sortie satisfaits : scénario fonctionnel opérationnel ; données persistées et relues
(réel Neon) ; intégration vérifiée ; sécurité adversariale vérifiée (unit + HTTP) ; build + contrôles
statiques OK ; design non régressé ; limites explicitées. Le socle du runtime (identité minimale,
frontière d'exécution contrôlée, autorité d'authentification unique) est en place pour accueillir
la **Phase 2 — Operator Core et cycle de vie des missions**.
