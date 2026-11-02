# GUIDE-PREUVES-KELYOS — formes de commande validées pour rejouer une preuve

> **Pourquoi ce document existe.** Le 02/11/2026, une conclusion d'audit affirmait
> « `DATABASE_URL` absent → preuve live impossible » pour les unités 008/009/010/011/012/013.
> Cette conclusion était **fausse** et elle est **documentée ici pour ne plus se reproduire**.
> La cause n'était pas l'environnement : c'était **la forme de la commande**.
> Toutes les preuves « live » du projet rejouent avec les formes écrites ci-dessous.
>
> **Règle d'archivage (invariante) :** une case n'est prouvée que si **le fichier de log
> existe** dans `log/` avec son compte en dernière ligne. Un script qui passe sans log
> archivé est une **preuve due**, pas une preuve livrée (cf. `specs/009` T050/T051 régularisée
> le 02/11).

---

## 1. La règle d'environnement (le piège mesuré)

### 1.1 Ce qui s'est passé

Deux erreurs de mesure cumulées :

1. **`grep "^DATABASE_URL=" .env.local` → 0 résultat.** Faux négatif : la ligne **8** du
   fichier commence par **une espace** (` DATABASE_URL=…`). La clé est **PRÉSENTE** — valeur
   injectée par Node : **longueur 151** (153 caractères sur la ligne brute, CRLF inclus).
   Deux compteurs valides à citer, pas celui ancré sur `^` : le fichier fait **84 lignes**, dont
   **35 lignes de clé** et **33 clés distinctes** (deux doublons déclaratifs :
   `OPENAI_API_KEY`, `ANTHROPIC_API_KEY`) ; **une seule** ligne porte une espace initiale, et
   c'est précisément `DATABASE_URL`.
2. **`npx tsx scripts/verify-audit-live.ts` → EXIT 1**, « ✗ DATABASE_URL absent/invalide »
   (`log/v0-009-audit-live-2nov.log`). Exact, mais pas pour la raison cru : **`tsx` ne charge
   aucun fichier d'environnement**. Le process ne voyait donc pas la clé, même présente.

### 1.2 Les deux familles de scripts

| Famille | Chargement | Conséquence |
|---|---|---|
| Scripts qui **s'auto-chargent** (`import * as dotenv` + `dotenv.config({ path: ".env.local" })`) | la commande fonctionne avec ou sans `--env-file` | 20 des 25 scripts `verify-*` + `seed-demo-atelier.ts` |
| Scripts qui **lisent `process.env` nu** | **`--env-file=.env.local` est obligatoire** | `verify-audit-live.ts` · `verify-context-live.ts` · `verify-decision-live.ts` · `verify-memory-live.ts` · `verify-skill-inventory.mjs` |

**Forme uniforme et sûre — à utiliser par défaut pour tout :**

```bash
node --env-file=.env.local node_modules/tsx/dist/cli.mjs scripts/<script>.ts
```

Ne jamais écrire `npx tsx scripts/…` dans un rapport de preuve : le résultat dépend de la
famille du script et produit un **faux blocage d'environnement** pour les cinq scripts de la
seconde famille.

### 1.3 `vitest` non plus ne charge pas `.env.local`

`vitest.config.ts` n'installe aucun chargeur d'environnement. Donc :

- **sans** `--env-file` : les 4 fichiers d'intégration sont **silencieusement SKIPPÉS**
  (`describe.skipIf(!dbConfigured)`) → ils n'apparaissent que comme `4 skipped` dans le compte
  global. **Ce n'est pas un succès** ; c'est la ligne « preuves non jouées ».
- **avec** `--env-file` : ils s'exécutent réellement contre Neon.

```bash
# suite complète (les 4 fichiers d'intégration restent skipés — compte de non-régression)
node --env-file=.env.local node_modules/vitest/vitest.mjs run

# uniquement les 4 preuves d'intégration (Neon réel)
node --env-file=.env.local node_modules/vitest/vitest.mjs run \
  src/lib/rag/rag.integration.test.ts \
  src/lib/kernel/login.integration.test.ts \
  src/lib/kernel/session-lifecycle.integration.test.ts \
  src/lib/kernel/fail-closed.integration.test.ts
```

### 1.4 Lire le bandeau `◇ injected env (N) from .env.local` dans un log de preuve

Mesuré le 02/11 (sondes sans valeur affichée) :

| Observation | Signification |
|---|---|
| `node node_modules/tsx/dist/cli.mjs -e …` **sans** `--env-file` → `DATABASE_URL` **non défini** | **`tsx` n'injecte rien** ; il ne fait que compiler/charger le script |
| `node --env-file=.env.local …` → `DATABASE_URL` défini (longueur **151**) | c'est **Node** qui injecte, avant toute ligne de code |
| `vitest` sans `--env-file` → les 4 fichiers d'intégration **skipés** | `vitest` n'injecte pas `.env.local` au `process.env` des tests |
| Bandeau `… (33) from .env.local` en tête de log | le script **s'est auto-chargé** via `dotenv` (33 clés ajoutées au processus) |
| Bandeau `… (0) from .env.local` en tête de log | `dotenv` n'a **rien eu à ajouter** : les variables étaient **déjà** injectées par `--env-file` (ou par le parent) |

Donc : **(0) n'est pas une absence d'environnement** — c'est la trace d'un `--env-file` qui a
fonctionné. Un log qui commence par `(0)` est un log joué **avec** la bonne forme.

### 1.5 Ce qui ne se dit PAS

Les **valeurs** de `.env.local` ne sont **jamais** lues ni affichées (noms et longueurs
seulement). Un log de preuve ne contient donc que des comptes, des identifiants éphémères et
des hashes — jamais une chaîne de connexion.

---

## 2. Les portes (ordre canonique)

| # | Commande | Attendu | Rejeu 02/11 |
|---|---|---|---|
| G1 | `node --env-file=.env.local node_modules/typescript/bin/tsc --noEmit` | EXIT 0, log **vide** = aucun écart | `log/v0-gate-tsc.log` : 0 octet |
| G2 | `node --env-file=.env.local node_modules/eslint/bin/eslint.js .` | **0 erreur** ; warnings admis (compte affiché) | `log/v0-gate-eslint.log` : `49 problems (0 errors, 49 warnings)` |
| G3 | `node --env-file=.env.local node_modules/vitest/vitest.mjs run` | `0 failed`, mention explicite des suites de non-régression | `log/v0-vitest-full-2nov.log` : **2739 passed / 22 skipped / 0 failed** (197 fichiers + 4 skipés), `VITEST_EXIT=0` |
| G4 | `node --env-file=.env.local node_modules/vitest/vitest.mjs run <4 fichiers d'intégration>` | `22 passed / 0 failed` | `log/v0-integration-2nov.log` : **22 passed (4 fichiers)** |
| G5 | `node --env-file=.env.local node_modules/tsx/dist/cli.mjs scripts/race-atomicity.mjs` | `9 PASS, 0 FAIL` | `log/v0-race-2nov.log`, `RACE_EXIT=0` |
| G6 | `node --env-file=.env.local node_modules/next/dist/bin/next build` | `BUILD_EXIT=0`, routes compilées | `log/v0-next-build-2nov.log` : `✓ Compiled successfully in 41s`, **BUILD_EXIT=0** |
| G7 | `node node_modules/tsx/dist/cli.mjs scripts/audit-catalogue-evidence.ts` | `total : 0` violation d'invariant | `log/v0-gate-evidence.log` : **0 violation** |
| G8 | Journal de migration : `git diff --stat -- drizzle/` | **vide** (aucune migration ajoutée par un rejeu) | vérifié 02/11 (`_journal.json`, `0012`–`0014` inchangés) |

> **Ne jamais affaiblir une garde pour rendre une porte verte.** Une porte qui échoue se
> consigne avec son compte réel et sa cause mesurée ; c'est le contrat du projet.

---

## 3. Les preuves « live » par unité

Chaque script **crée ses propres tenants éphémères, écrit ses propres fichiers de preuve hors
dépôt, et les supprime à la fin (cleanup en cascade)**. Un `RÉSULTAT : 100 % OK` /
`n PASS / 0 FAIL` en dernière ligne implique résidu 0 ; sinon le script sort EXIT 1.

```bash
node --env-file=.env.local node_modules/tsx/dist/cli.mjs scripts/verify-<x>-live.ts 2>&1 | tee log/<unite>-live-<date>.log
```

### 3.1 Les six rejeux du 02/11/2026 (tous rejoués, tous verts)

| Unité | Moteur | Script | Compte mesuré | Log |
|---|---|---|---|---|
| #02 / `specs/010` | decision | `verify-decision-live.ts` | **18 PASS / 0 FAIL** | `log/v0-t051-decision-live.log` |
| #05 / `specs/011` | mémoire sémantique | `verify-memory-live.ts` | **14 PASS / 0 FAIL** | `log/v0-t051-memory-live.log` |
| #06 / `specs/012` | contexte | `verify-context-live.ts` | **18 PASS / 0 FAIL** | `log/v0-t051-context-live.log` |
| #09 / `specs/008` | write-gating | `verify-approval-live.ts` | **14 PASS / 0 FAIL** | `log/v0-t050-approval-live.log` |
| #24 / `specs/009` | audit/reconstruction | `verify-audit-live.ts` | **16 PASS / 0 FAIL** | `log/v0-t050-audit-live.log` |
| #013 / `specs/013` | session cockpit | `verify-session-live.ts` | **100 % OK** — **37** assertions `[T-A]…[T-H]` | `log/v0-t048-session-live.log` |

Sections nommées à retrouver dans chaque log (un compte seul ne suffit pas à prouver la
portée) : `[1] … [4]` pour 008/009, et les gardes d'**isolation inter-tenant** (`not_found`,
zéro existence révélée) + **cleanup** (`tenants éphémères supprimés`, `résidu A = 0`).

### 3.2 Les 25 scripts `verify-*` disponibles

**23 `.ts` + 2 `.mjs`.** Marqués ◐ = exigent `--env-file` (section 1.2).

| Script | Ce qu'il prouve |
|---|---|
| `verify-approval-live.ts` | #09 — `file.write` → `awaiting_approval` → `approve` → exécution **une seule fois** ; refus/expiration → 0 écriture |
| `verify-approval-orchestrated-live.ts` | #09 en voie **orchestrée** (approbation d'une mission orchestrée) |
| `verify-audit-live.ts` ◐ | #24 — reconstruction de la chaîne d'audit, `consistent=true`, hash 64 hex, déterminisme de relecture, isolation B |
| `verify-decision-live.ts` ◐ | #02 — `explainToolDecision` : `allowed` / `blocked_awaiting_approval` / `denied` + `scopesMissing`, fidélité avec l'`outcome` réel |
| `verify-memory-live.ts` ◐ | #05 — ingestion/retrieval mémoire sémantique, isolation tenant (exige **Ollama**) |
| `verify-context-live.ts` ◐ | #06 — assemblage de contexte fidèle, résidu 0 (exige **Ollama**) |
| `verify-session-live.ts` | #013 — cycle de session complet A/B, renouvellement glissant, révocations, cas T-A..T-H |
| `verify-sandbox-live.ts` | 039 — résolution de racine, refus nommés (`project_root_missing`, `workshop_root_missing`) |
| `verify-sandbox-t007-live.ts` | 039 T007 — `file.write` **confine** hors dépôt, dépôt à 0 octet, cross-tenant → `project_not_found` |
| `verify-sandbox-t020-live.ts` | 039 T020 — les **4 sites de production** mesurés, plus aucun `root: process.cwd()` |
| `verify-projects-live.ts` | gouvernance projets (création, appartenance, `project_not_owned`) |
| `verify-persistence-live.ts` | persistance réelle des missions + relecture |
| `verify-neon-orchestrated.mjs` | voie orchestrée contre Neon (journal d'étapes) |
| `verify-connectors-live.ts` | C-104 — passerelle connecteurs (sortante) |
| `verify-crm-live.ts` · `verify-erp-live.ts` · `verify-einvoicing-live.ts` · `verify-mail-live.ts` · `verify-notifications-live.ts` · `verify-navigation-live.ts` · `verify-devtools-live.ts` · `verify-voice-live.ts` · `verify-production-live.ts` | preuves par connecteur/domaine (portée d'outil réellement appelée) |
| `verify-pgvector.ts` | capacité vectorielle de la base (index/extension) |
| `verify-skill-inventory.mjs` ◐ | inventaire des skills — **aucun** `dotenv` importé : même famille de piège que les quatre moteurs |

---

## 4. E2E navigateur (Playwright)

### 4.1 Deux prérequis, tous deux mesurés le 02/11

1. **`KELYOS_DEMO_ENABLED="1"`** — sinon `POST /api/session` renvoie **403**
   (`Mode démonstration désactivé`) et les E2E qui ouvrent une session démo échouent sur
   `expect(...).toBeTruthy()`. Le sémantique est **fail-closed** : seule la valeur exacte
   `"1"` (après `trim()`) compte, et **jamais** en `production`
   (`src/lib/kernel/config.ts:53-58`). Cette clé **n'est pas** dans `.env.local` : elle doit
   être posée dans l'environnement du process qui lance le serveur **et** le runner.
2. **Atelier semé** — les E2E de mission ont besoin d'une racine provisionnée **hors dépôt**
   pour le tenant de la session démo cockpit (`slug kelyos-cockpit-demo`) :
   ```bash
   node --env-file=.env.local node_modules/tsx/dist/cli.mjs scripts/seed-demo-atelier.ts
   ```
   Le navigateur **ne peut pas** le faire lui-même (le compte démo ne porte pas
   `project:write`) ; sans semis, les missions E2E sortent `failed` / `project_root_missing`
   — et c'est le **comportement correct**, pas un succès à forcer.

### 4.2 Le piège `reuseExistingServer: true`

`playwright.config.ts:23-28` : le runner réutilise un serveur **déjà à l'écoute** sur le port
(3777 par défaut, ou `E2E_BASE_URL`). Next 16 n'autorise qu'**un seul** `next dev` par
répertoire de projet. **Conséquence mesurée le 02/11 :**

- run sur un serveur lancé **sans** le flag → `log/v0-pw-full-2nov.log` :
  **41 failed / 23 passed / 17 did not run**, `PW_EXIT=1` ;
- même suite relancée avec le serveur **correctment configuré** → `log/v0-pw-full-2nov-replay.log` :
  **81 passed / 0 failed**, `PW_EXIT=0`.

**Avant de conclure à une régression de produit, vérifier le serveur servi** : un échec
massif qui commence par `POST /api/session` est un **défaut d'environnement**, pas une casse.
Le log serveur est la pièce à charge : `403` sur `/api/session` = flag absent.

### 4.3 Formes validées

```bash
# (recommandé) lancer d'abord le serveur avec le flag, sur le port du config
KELYOS_DEMO_ENABLED=1 node --env-file=.env.local node_modules/next/dist/bin/next dev --port 3777

# puis la suite complète (reuseExistingServer réutilise CE serveur)
KELYOS_DEMO_ENABLED=1 node --env-file=.env.local node_modules/@playwright/test/cli.js test 2>&1 | tee log/pw-full-<date>.log

# un seul fichier
KELYOS_DEMO_ENABLED=1 node --env-file=.env.local node_modules/@playwright/test/cli.js test e2e/orchestrated-approval.spec.ts
```

### 4.4 Ollama

`#05`, `#06`, `#22` (RAG) et les E2E du planner appellent un modèle **local**. Aucune clé
`OLLAMA_*` n'est requise : les valeurs par défaut suffisent
(`src/lib/planner/config.ts:11,54-56` → `http://127.0.0.1:11434`), **à condition qu'Ollama
tourne**. Modèles présents sur la machine (mesuré `log/v0-ollama-tags.json`) :
`nomic-embed-text:latest` (embeddings) et `qwen3:1.7b` (génération). Vérification avant
rejeu : `curl -s http://127.0.0.1:11434/api/tags` → liste non vide.

---

## 5. Checklist d'une preuve (à dérouler à chaque fois)

1. Quelle **famille de script** ? → employer `--env-file=.env.local` par défaut (§ 1.2).
2. Le compte en **dernière ligne** du log est-il `0 FAIL` / `100 % OK` / `EXIT 0` ?
3. Les **sections nommées** attendues sont-elles présentes (isolation, cleanup, fidélité) ?
4. Le log est-il **archivé** sous `log/` et **cité par son chemin** dans la case du `tasks.md` ?
5. Une porte rouge → **cause mesurée écrite**, pas de conclusion d'environnement sans preuve
   (la double erreur du 02/11 est venue d'une cause cru, pas d'un état lu).
6. Après preuve live : `git status` sur l'atelier hors dépôt + compte de **résidu 0**.

---

*Créé le 02/11/2026 (plan de convergence, cas 0.5). Référencé par
`specs/005` · `specs/008` · `specs/009` · `specs/011` · `specs/012` · `specs/013`.*
