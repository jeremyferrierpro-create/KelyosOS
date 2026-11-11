# Implementation Plan: Les routes sensibles cessent de répondre sans session ni portée (D-FK-02)

**Branch**: `046-routes-hors-gouvernance` | **Date**: 2026-11-02 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `specs/046-routes-hors-gouvernance/spec.md`

## Summary

Fermer **D-FK-02** sur les **6** routes que la mesure du 02/11 laisse réellement hors
gouvernance d'accès. Chacune adopte le **patron gouverné déjà prouvé** dans le dépôt
(`src/app/api/projects/route.ts` L38–70 : `baseContext` → `runGuarded` →
`resolveAuth(sessionBearer(req), defaultStore())` → `requireScope(...)` →
`assertTrustedOrigin` pour les écritures) :

- `/api/settings` → session + `settings:read` (inventaire) / `settings:write` (pose, retrait),
  avec **fenêtre de clés fermée** sur la famille réellement appelée
  (`secret.apikey.openai|anthropic`) ;
- `/api/storage` → session + `storage:read` / `storage:write`, **bucket résolu par le serveur**,
  erreurs typées (fin de `error.message` brut L45/L82) ;
- `/api/runtime/catalogue`, `/api/runtime/catalogue/skills`, `/api/runtime/engines` → session +
  **`runtime:read`, déjà déclarée** (`types.ts` L57) ; le fail-open de `engines` (L16–23) devient
  un refus ;
- `/api/dwwm` → **suppression du fichier** (G7).

Deux choses accompagnent le verrouillage, sans elles il serait faux : les **quatre portées
nouvelles hors `DEFAULT_REAL_USER_SCOPES`** (A3), délivrées par
`scripts/operator-account.ts --grant` — **aucune migration** (budget du défaut, tenu) — et la
**reprise du client** (`src/lib/api.ts` L24–56 + l'écran Réglages L712/L728), parce qu'un
`null` sur `!res.ok` transformerait un 401 en **écran vide** et un 403 en « Renseigne
DATABASE_URL » (message mesuré `Settings.tsx` L741–742, faux pour un refus de portée).

## Technical Context

**Language/Version**: TypeScript 5.x strict, Next.js App Router (route handlers), Node 24 (version mesurée de l'environnement d'exécution)

**Primary Dependencies**: aucune **nouvelle** dépendance (principe VI) — `zod` (contrats existants), Drizzle + Neon, `@aws-sdk`-free `src/lib/storage/s3` (`putObject`, `presignedGetUrl`, `resolveBucket` — L3 de la route), vitest, Playwright

**Storage**: PostgreSQL (Neon) — **aucune migration, aucune table nouvelle, aucune colonne touchée**. Les seules tables lues/écrites par les routes borderées restent `settings` (schema.ts L165–173, **globale, sans `tenant_id`** — limite écrite n° 1 de la spec) et le S3 objet. Les portées vivent dans `kernel_principals.scopes` et se modifient par **l'outil opérateur existant**, pas par SQL.

**Testing**: vitest (modules purs : fenêtre de clés, résolution de bucket, enveloppe ; routes avec dépendances simulées ; garde structurelle par liste d'exceptions), scripts de preuve live sur Neon (`scripts/verify-*.ts`), Playwright E2E navigateur sur `127.0.0.1:3777`

**Target Platform**: application web Kelyos (cockpit), serveur `next dev`/`next start` single-process, loopback uniquement

**Project Type**: web application (Next.js + PostgreSQL)

**Constraints**: principe III (scope sur chaque endpoint, `runGuarded`/`resolveAuth`/`requireScope`), principe IV (aucune valeur secrète ni message brut en réponse ; ≤ 300 car.), principe VI (additif, réutilisation des patterns, aucune dépendance), principe V (cinq portes agrégées), **budget D-FK-02 : aucune migration** ; **contrainte d'acquis mesurée : `/api/runtime/health` et `/api/runtime/diagnostic` restent publics** (`e2e/ux-startup-boot.spec.ts` L21 attend 200 + ≥ 8 trames **sans session**)

**Scale/Scope**: **6** routes borderées + **1** supprimée · **4** portées ajoutées à `SCOPE` (21 → 25, mesuré) · **1** module pur de fenêtre de clés · **1** module pur de résolution de bucket · **1** ajout dans `baseContext`/`runGuarded` (trace `[governance]` + `route` dans le contexte) · **1** fichier client repris (`src/lib/api.ts`) + **2** sites d'appel d'écran (`Settings.tsx` L712, L728) · **~6** fichiers de tests unitaires · **1** E2E (`e2e/settings-guard.spec.ts`) · **1** épreuve live (`scripts/verify-routes-governed-live.ts`) · **0** migration · **0** nouvelle dépendance

## Constitution Check

*GATE : passé avant la Phase 0, revérifié après la Phase 1.*

| Principe | Verdict | Comment ce plan le respecte (ou pourquoi il ne s'applique pas) |
|---|---|---|
| **I — Atomicité des transitions** | **N/A (dit, pas esquivé)** | Cette unité ne change **aucun** état de mission ni d'étape. Les seules mutations sont un upsert `settings` et des opérations objet, sans machine à états. `race-atomicity.mjs` reste joué à la clôture comme **porte de non-régression**. |
| **II — Reprise conservatrice** | **N/A (dit)** | Aucune relance automatique en cause. |
| **III — Isolation tenant et moindre privilège** | **CENTRAL** | C'est le cœur de l'unité : chaque route borderée adopte `requireScope`. Le 404 anti-énumération est **déjà** garanti par l'absence de ressource identifiante ici (des routes à chemin plat, pas des lignes par tenant) ; en revanche `settings` **ne peut pas** être isolée par tenant sans colonne (limite écrite, renvoyée à une unité distincte). Les portées nouvelles **n'entrent pas** dans `DEFAULT_REAL_USER_SCOPES`. |
| **IV — Exposition minimale** | **CENTRAL** | Suppression des fuites mesurées : `error.message` brut (`storage` L45/L82), `parsed.error.format()` tel quel (`settings` L47), `principal.label`/`tenant.slug` rendus par `engines` (L31–32). La trace `[governance]` nomme route + code + `correlationId`, **jamais** le corps. Épreuve anti-fuite exigée sur les deux voies publiques maintenues (D-8). |
| **V — Test-First et portes** | **PASSÉ** | Cinq portes + E2E + preuve live nommées, avec **commandes exactes** (§ Portes) et socle chiffré du 02/11 pour comparer (`2739/22/0`, E2E `81/0`). |
| **VI — Additif et préservation des acquis** | **PASSÉ, avec deux limites nommées** | Ajout des portées et du patron de garde sans retoucher les 60 routes déjà gouvernées. **Deux touches non additives assumées et justifiées** : suppression de `dwwm/route.ts` (ratifiée G7, **0** appelant HTTP mesuré) et changement des **codes de statut** des 6 routes (un 200 tolérant devient 401/403) — c'est **exactement** le défaut fermé, et il est compensé par FR-014 (le refus est rendu à l'écran). Aucune dépendance nouvelle. |
| **VII — Discipline Git et reporting probant** | **PASSÉ** | Aucun commit/push sans demande explicite ; statuts réservés (`PROVEN`, `CONTRACT-PROVEN`, `BLOCKED`, `NOT_PROVEN`) ; chaque affirmation de clôture devra une commande exécutée ou un test nommable. |

**Verdict** : pas de violation → aucun Complex Tracking nécessaire pour VI (les deux touches
assumées ne régressent aucun lot : elles suppriment une porte non appelante et ferment un accès
qui n'a jamais été promis par un écran).

## Project Structure

### Documentation (cette feature)

```text
specs/046-routes-hors-gouvernance/
├── spec.md                       # FAIT — FR-001…FR-018, SC-001…SC-008, D-1…D-9, 0 NEEDS CLARIFICATION
├── checklists/requirements.md    # FAIT
├── plan.md                       # ce fichier
├── research.md                   # Phase 0 — les mesures qui ont décidé
├── data-model.md                 # Phase 1 — portées et données (aucune migration, et pourquoi)
├── quickstart.md                 # Phase 1 — la cérémonie de preuve, pas à pas
└── contracts/
    └── routes-gouvernees.md      # Phase 1 — contrat par route (statuts, enveloppe, refus nommés)
```

### Code source concerné

```text
src/lib/kernel/types.ts              # +4 portées dans SCOPE (25 entrées)
src/lib/kernel/identities.ts         # inchangé — DEFAULT_REAL_USER_SCOPES reste à 4 (A3)
src/lib/kernel/http.ts               # baseContext: ctx.route ; runGuarded: trace [governance] sur 401/403
src/lib/settings/write-keys.ts       # NOUVEAU (pur) — fenêtre de clés + refus nommé
src/lib/storage/target.ts            # NOUVEAU (pur) — résolution serveur du bucket, category→bucket
src/app/api/settings/route.ts        # patron gouverné + fenêtre + enveloppe (95 l. → ~)
src/app/api/storage/route.ts         # patron gouverné + target pur + erreurs typées (87 l. → ~)
src/app/api/runtime/catalogue/route.ts       # session + runtime:read (40 l. → ~)
src/app/api/runtime/catalogue/skills/route.ts# session + runtime:read (27 l. → ~)
src/app/api/runtime/engines/route.ts         # fin du fail-open (37 l. → ~)
src/app/api/dwwm/route.ts            # SUPPRIMÉ (34 l.)
src/lib/api.ts                       # aides enveloppe-aware ; refus ≠ null (L24–56)
src/components/apps/Settings.tsx     # L712/L728 : refus rendu (401/403) au lieu de « DATABASE_URL »
tests/unitaires: settings/storage/catalogue + garde structurelle (liste d'exceptions vide)
e2e/settings-guard.spec.ts           # NOUVEAU
scripts/verify-routes-governed-live.ts # NOUVEAU (preuve live Neon, résidu 0)
```

**RÈGLE** : deux modules **purs** seulement (`write-keys`, `target`). Aucune nouvelle abstraction
de « couche de garde » : le patron existe déjà et est appelé **dans chaque route**, comme dans
les 60 routes gouvernées — une factorisation supplémentaire serait un sixième patron à apprendre.

## Phases

### Phase 0 — Recherche → [research.md](./research.md)

Huit décisions documentées (R1…R8), toutes assises sur une mesure du 02/11 : compte à deux
niveaux des routes, patron gouverné à réutiliser, `GRANTABLE_SCOPES = Object.values(SCOPE)`
(mesuré L42 — donc **aucune liste à maintenir** pour les nouvelles portées), enveloppe `{ok,
data|error, correlationId}`, codes `KernelError.unauthorized/forbidden/unprocessable`, fenêtre
de clés dérivée de l'appelant réel, bucket dérivé par `resolveBucket(category)`, trace `[governance]`
placée dans `runGuarded` (et non dans les six routes), et le sort des deux voies publiques.

### Phase 1 — Design → [data-model.md](./data-model.md), [contracts/routes-gouvernees.md](./contracts/routes-gouvernees.md), [quickstart.md](./quickstart.md)

Aucune entité nouvelle. Le livrable de design est le **contrat de refus** par route : statut,
code machine, message ≤ 300 car., ce que la réponse **ne contient pas**.

### Phase 2 et suivantes → [tasks.md](./tasks.md) (joué par `/speckit.tasks`)

Ordre retenu (chaque étape porte son test, règle §1.3 de `CHANTIERS.md`) :

1. **Pur d'abord** : `settings/write-keys.ts` + `storage/target.ts` et leurs tests (refus nommés, bucket ignoré) — vérifiable sans serveur.
2. **Portées** : `SCOPE` +4, et **épreuve négative** que `DEFAULT_REAL_USER_SCOPES` reste à 4 entrées.
3. **Trace** : `ctx.route` dans `baseContext`, `[governance]` dans `runGuarded`, test de la ligne écrite (et de ce qu'elle ne contient pas).
4. **Routes** : `settings` (la plus grave d'abord), `storage`, les trois voies catalogue, `engines` sans fail-open. Test de refus **par** garde à chaque fois.
5. **Suppression** `dwwm/route.ts` + grep de non-régression (`scanDwwmDirectory` n'est plus importé hors `scripts/launch.ts` et `src/lib/dwwm/`).
6. **Client et écran** : aides enveloppe-aware, `Settings.tsx` L712/L728, message de refus qui nomme la **portée manquante** et la **commande** pour l'obtenir.
7. **E2E + preuve live + portes** : `e2e/settings-guard.spec.ts`, `scripts/verify-routes-governed-live.ts`, sonde `log/v1-probe-routes.mjs` rejouée (fossé **10 → 4**), cinq portes agrégées, radiation D-FK-02.

## Portes et preuves (commandes exactes, formes validées consignées dans `docs/GUIDE-PREUVES-KELYOS.md`)

```bash
node node_modules/typescript/bin/tsc --noEmit                                  # EXIT 0
node node_modules/vitest/vitest.mjs run                                        # socle 2739/22/0, aucun nouveau rouge
node --env-file=.env.local node_modules/tsx/dist/cli.mjs scripts/verify-routes-governed-live.ts
node node_modules/@playwright/test/cli.js test                                 # socle 81/0 — serveur lancé AVEC KELYOS_DEMO_ENABLED=1
node scripts/race-atomicity.mjs                                                # 9 PASS / 0 FAIL (non-régression I)
node node_modules/next/dist/bin/next build                                     # EXIT 0
node log/v1-probe-routes.mjs                                                   # fossé d'accès 10 → 4, justifié nommément
git diff --stat -- drizzle/                                                    # VIDE (FR-017)
```

Pièges déjà lus et écrits (guide §1/§4) : `tsx`/`vitest` **ne chargent pas** `.env.local`
(`--env-file` obligatoire pour la preuve live et les intégrations `skipIf`) ; le Playwright
réutilise un serveur existant (`reuseExistingServer: true`) — lancé **sans**
`KELYOS_DEMO_ENABLED=1`, il produit des 403 et un run faux négatif (mesuré le 02/11 :
41 failed contre 81 passed dans les mêmes conditions inversées).

## Complexity Tracking

| Élément | Coût | Justification mesurée |
|---|---|---|
| 2 modules purs nouveaux | 2 fichiers | La fenêtre de clés et la résolution de bucket sont des **décisions** (nommées en test), pas du câblage. |
| `ctx.route` + `[governance]` dans `http.ts` | 2 lignes de plus dans le noyau | Placé dans `runGuarded` plutôt que dupliqué dans 6 routes : FR-011 est satisfait **partout** avec un seul point d'écriture. Aucun changement d'enveloppe ni de statut. |
| 4 portées | 4 clés dans `SCOPE` | `settings` et `storage` sont des domaines distincts du CRM/ERP ; lire n'est pas écrire (D-1). |
| 0 migration, 0 dépendance, 0 nouvelle table | — | Budget de D-FK-02, et `GRANTABLE_SCOPES` dérive déjà de `SCOPE` (mesuré). |

## Scope Guard (hors périmètre, écrit ici pour qu'aucun « pendant que j'y suis » ne passe)

Pas de cloisonnement tenant de `settings` (migration → unité distincte) ; pas d'historique
interrogeable des refus HTTP (table → unité distincte) ; pas de réouverture de `chat`, `search`,
`image` (contrat écrit et prouvé par `specs/025`/P061) ; pas de changement de statut de
`health`/`diagnostic` ; pas de requalification des risques d'outils ; pas de refonte de l'écran
Réglages au-delà du rendu du refus ; pas de suppression de `/api/storage` (reportée, D-3) ; pas
de dépendance ni de migration.
