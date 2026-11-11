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
| Scripts qui **s'auto-chargent** (`import * as dotenv` + `dotenv.config({ path: ".env.local" })`) | la commande fonctionne avec ou sans `--env-file` | 22 des 27 scripts `verify-*` (relevé 03/11) + `seed-demo-atelier.ts` |
| Scripts qui **lisent `process.env` nu** | **`--env-file=.env.local` est obligatoire** | `verify-audit-live.ts` · `verify-context-live.ts` · `verify-decision-live.ts` · `verify-memory-live.ts` · `verify-skill-inventory.mjs` |

**Forme uniforme et sûre — à utiliser par défaut pour tout :**

```bash
node --env-file=.env.local node_modules/tsx/dist/cli.mjs scripts/<script>.ts
```

Ne jamais écrire `npx tsx scripts/…` dans un rapport de preuve : le résultat dépend de la
famille du script et produit un **faux blocage d'environnement** pour les cinq scripts de la
seconde famille.

### 1.3 `vitest` non plus ne charge pas `.env.local` — mais **le socle ne s'injecte pas**

`vitest.config.ts` n'installe aucun chargeur d'environnement. Donc :

- **sans** `--env-file` : les 4 fichiers d'intégration sont **silencieusement SKIPPÉS**
  (`describe.skipIf(!dbConfigured)`) → ils n'apparaissent que comme `4 skipped` dans le compte
  global. **Ce n'est pas un succès** ; c'est la ligne « preuves non jouées ».
- **avec** `--env-file` : ils s'exécutent réellement contre Neon — **mais l'injection casse
  ~75 suites écrites pour un dépôt en mémoire**, qui partent alors sur Neon et échouent sur
  `invalid input syntax for type uuid: "test-tenant-1"` (mesuré le 02/11, `specs/046`).

**Règle mesurée, donc deux commandes distinctes — pas une seule :**

```bash
# SOCLE de non-régression : SANS --env-file.
# log/v1-gate-vitest.log -> 2826 passed / 22 skipped / 0 failed, VITEST_EXIT=0
node_modules/vitest/vitest.mjs run

# PREUVES D'INTÉGRATION (4 fichiers, Neon réel) : AVEC --env-file, jouées À PART.
# log/v1-gate-integration.log -> 22 passed / 0 failed
node --env-file=.env.local node_modules/vitest/vitest.mjs run \
  src/lib/rag/rag.integration.test.ts \
  src/lib/kernel/login.integration.test.ts \
  src/lib/kernel/session-lifecycle.integration.test.ts \
  src/lib/kernel/fail-closed.integration.test.ts
```

Un rapport qui annonce « `vitest` : 2739 passed » **sans nommer la commande** ne dit pas laquelle
des deux il a jouée — et la deuxième ne peut pas rendre ce chiffre. Les deux sont des preuves
différentes : le **socle** dit la non-régression, les **4 fichiers** disent l'intégration live.

### 1.3 bis `next build` **et** `next dev` : **jamais** avec `--env-file`

Mesuré le 02/11 (`specs/046`) : `node --env-file=.env.local node_modules/next/dist/bin/next build`
échoue en **`ERR_WORKER_INVALID_EXEC_ARGV : --env-file= is not allowed in NODE_OPTIONS`** — Next
détache des workers qui héritent de `NODE_OPTIONS`. La forme qui marche est `next build` **nu** :
Next charge `.env.local` lui‑même (`log/v1-gate-build.log` → `✓ Compiled successfully`,
**BUILD_EXIT=0**). Ça ne contredit pas § 1.2 : les scripts `verify-*` lisent `process.env` nu et
**doivent** être injectés ; le **build**, lui, s'injecte déjà.

**Le même refus est mesuré sur `next dev`** — et c'était la commande **publiée** en § 4.3 depuis la
création de ce guide, sans avoir jamais été jouée. Mesuré le 03/11 (`specs/047` T021) :
`node --env-file=.env.local node_modules/next/dist/bin/next dev --port 3777` sort **exit 9** avec
`node.exe: --env-file= is not allowed in NODE_OPTIONS` — le serveur de développement détache des
workers, comme le build. La forme validée est **`next dev` nu**, et c'est son propre bandeau qui le
dit : `log/v3-dev-server-3777.log` → `- Environments: .env.local`, `✓ Ready in 956ms`, **aucun**
`--env-file` dans la ligne de commande.

**Règle :** `--env-file=.env.local` s'applique aux **scripts Node / tsx / vitest-du-dépôt** (§ 1.2
et § 1.3) et **jamais** aux binaires **Next** — ni `build`, ni `dev`. Le doute se tranche en lisant
le bandeau du log, pas en ajoutant le flag « pour être sûr » : ici, l'ajout faisait **échouer** le
démarrage.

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
| G3 | `node_modules/vitest/vitest.mjs run` — **SANS** `--env-file` (§ 1.3) | `0 failed`, mention explicite des suites de non-régression | `log/v0-vitest-full-2nov.log` : **2739 passed / 22 skipped / 0 failed**, `VITEST_EXIT=0` · `log/v1-gate-vitest.log` : **2826 passed / 22 skipped / 0 failed** |
| G4 | `node --env-file=.env.local node_modules/vitest/vitest.mjs run <4 fichiers d'intégration>` | `22 passed / 0 failed` | `log/v0-integration-2nov.log` : **22 passed (4 fichiers)** · rejoué 02/11 (`log/v1-gate-integration.log`) : **22 passed** |
| G5 | `node --env-file=.env.local node_modules/tsx/dist/cli.mjs scripts/race-atomicity.mjs` | `9 PASS, 0 FAIL` | `log/v0-race-2nov.log`, `RACE_EXIT=0` · rejoué 02/11 (`log/v1-gate-race.log`) : **9 PASS / 0 FAIL** |
| G6 | `node_modules/next/dist/bin/next build` — **SANS** `--env-file` (§ 1.3 bis) | `BUILD_EXIT=0`, routes compilées | `log/v0-next-build-2nov.log` : `✓ Compiled successfully in 41s`, **BUILD_EXIT=0** · `log/v1-gate-build.log` : **BUILD_EXIT=0** (47 s) — les deux logs portent `Environments: .env.local`, c'est Next qui charge |
| G7 | `node node_modules/tsx/dist/cli.mjs scripts/audit-catalogue-evidence.ts` | `total : 0` violation d'invariant | `log/v0-gate-evidence.log` : **0 violation** |
| G8 | Journal de migration : `git diff --stat -- drizzle/` | **vide** (aucune migration ajoutée par un rejeu) | vérifié 02/11 (`_journal.json`, `0012`–`0014` inchangés) |

> **Correction du 02/11 (soir), en place et datée.** Les lignes G3 et G6 de ce tableau portaient
> `--env-file=.env.local` **au matin** — ce que leurs propres logs ne montrent pas : G3 rendait
> `22 skipped`, donc les 4 fichiers d'intégration **n'ont pas** été joués, ce qui est le comportement
> **sans** injection ; et G6 injecté échoue en `ERR_WORKER_INVALID_EXEC_ARGV` (§ 1.3 bis). La commande
> publiée et la mesure étaient donc en désaccord — c'est la commande qui a été alignée sur la mesure,
> pas l'inverse, et le désaccord reste écrit ici.

> **Ne jamais affaiblir une garde pour rendre une porte verte.** Une porte qui échoue se
> consigne avec son compte réel et sa cause mesurée ; c'est le contrat du projet.

### 2 bis Rejeu complet du 03/11/2026 (clôture de `specs/047`)

Neuf portes rejouées **après** les écritures de `specs/046` et `specs/047`, chacune avec son log
nommé. Les comptes sont ceux **du jour**, pas une moyenne ni un souvenir :

| Porte | Log du 03/11 | Compte mesuré |
|---|---|---|
| G1 `tsc --noEmit` | `log/v3-gate-tsc.log` | **0 octet** · EXIT 0 |
| G2 `eslint .` | `log/v3-gate-eslint.log` | `47 problems (0 errors, 47 warnings)` |
| G3 `vitest` — **sans** `--env-file` | `log/v3-gate-vitest.log` | **2834 passed / 22 skipped / 0 failed** (2826 + **8** : la garde de `specs/047`) |
| G4 intégrations, 4 fichiers — **avec** `--env-file` | `log/v3-gate-integration.log` | **22 passed / 0 failed** |
| G5 `race-atomicity.mjs` | `log/v3-gate-race.log` | **9 PASS / 0 FAIL** |
| G6 `next build` — **sans** `--env-file` | `log/v3-gate-build.log` | **BUILD_EXIT=0**, bandeau `- Environments: .env.local` |
| G7 `audit-catalogue-evidence.ts` | `log/v3-gate-evidence.log` | `total : 0` violation d'invariant |
| G8 journal `drizzle/` | — | `git diff --stat -- drizzle/` **VIDE** ; `git status --porcelain -- drizzle/` = **1** ligne `??` (`0030`, ajout **sans retouche** des 26 migrations suivies — principe VI) |
| G9 E2E Playwright complète | `log/v3-gate-e2e.log` | **86 passed / 0 failed**, serveur lancé **nu** (`log/v3-dev-server-3777.log`) |

**Ce que ce rejeu change et ce qu'il ne change pas** : le socle passe de **2826** à **2834** parce
que `specs/047` apporte **8** tests sur les fichiers de migration ; le compte E2E **reste 86** parce
que `specs/047` ouvre **0 écran** — la capacité est prouvée **en base** par la suppression réellement
jouée, pas par un scénario navigateur. Deux chiffres qui ne bougent pas sont une information, pas un
oubli : ils se lisent avec la commande qui les produit. Les *warnings* d'eslint suivent le dépôt
(**49** le 02/11, **47** le 03/11) — la porte est **0 erreur**, pas « 0 signal ».

### 2 ter Rejeu des portes du 03/11/2026 (clôture de `specs/048` / P072) — et **la CI n'est pas une preuve jouée**

Neuf portes (G1 → G9) rejouées après les écritures de `specs/048`, plus la porte **G10** (le job
`reconstruct` de la CI), **jouée localement** :

| Porte | Log du 03/11 | Compte mesuré |
|---|---|---|
| G1 `tsc --noEmit` | `log/v4-gate-tsc.log` | **`TSC_EXIT=0`** (avait rendu `EXIT=2` avec **4 × TS2345** `quand` manquant dans `apply-all-plan.test.ts` — corrigé par le test, pas par l'exigence) |
| G2 `eslint .` | `log/v4-gate-eslint.log` puis `log/v4-gate-eslint-rejeu.log` | `48 problems (0 errors, 48 warnings)` → **47** après suppression de `'eols'` à `log/v4-controle-admission.mjs:12`. **Delta nommé**, aucune règle désactivée, **0 erreur** |
| G3 `vitest` — **sans** `--env-file` | `log/v4-gate-vitest.log` | **2854 passed / 22 skipped (2876)**, 208 fichiers (+4 skipés), `VITEST_EXIT=0` — dont `journal.test.ts` **(6)** et `apply-all-plan.test.ts` **(14)**, les deux gardes de P072 |
| G4 intégrations, 4 fichiers — **avec** `--env-file` | `log/v4-gate-integration.log` | **4 passed (4) / 22 passed (22)** |
| G5 `race-atomicity.mjs` | `log/v4-gate-race.log` | **9 PASS / 0 FAIL**, `RACE_EXIT=0` |
| G6 `next build` — **sans** `--env-file` | `log/v4-gate-next-build.log` | **`BUILD_EXIT=0`**, `✓ Compiled successfully in 37.8s`, **71** routes `/api/*` dans l'artefact |
| G7 `audit-catalogue-evidence.ts` | `log/v4-gate-catalogue-rejeu.log` | **`total : 0`** violation · dénominateurs **29** moteurs / **174** preuves / **160** chemins exacts résolus / **0** introuvable |
| G8 journal `drizzle/` | `git diff --stat -- drizzle/`, `git status --porcelain -- drizzle/` | `drizzle/meta/_journal.json` **156 insertions / 2 deletions** (le journal des 27 entrées, régénéré par `build-journal`) · **0** fichier `drizzle/NNNN_*.sql` modifié — une migration appliquée n'est **pas** retouchée (principe VI) · ajouts non suivis `0030_fk_set_null_columns.sql` et `meta/RECONSTRUCTION-P072.md` |
| G9 E2E Playwright complète | `log/v4-gate-e2e.log` puis `log/v4-gate-e2e-rejeu.log` | **90 collectés = 86 passed + 4 skipped**, `PW_EXIT=0` · le **1ᵉʳ** passage rendait **84 passed / 4 skipped / 1 failed / 1 did not run**, `PW_EXIT=1` (§ 4.6) |
| G10 job `reconstruct` de la CI | `log/v4-ci-job.log` (+ `log/v4-fingerprint-ci-service.json`) | cinq étapes **conformes** : `LOCAL_CI_RUN=0`, `V4_CI_LOCAL_EXIT=0` · résidu **0 conteneur, 0 réseau** |

**Ce que G10 contient, en cinq codes** (le détail est dans le log, pas ici) : `build-journal --check
--offline` → `CHECK_EXIT=0`, **27** entrées journal / **27** produites ; premier `apply-all --psql` →
**`APPLY 27 · SKIP 0 · ÉCHEC 0`** ; second passage → **`APPLY 0 · SKIP 27 · ÉCHEC 0`** (l'attente est
**comptée depuis le journal**, pas codée en dur) ; empreinte → **1281 objets** ; garde-fou live →
**`REFUSÉ avant toute connexion`**, code **3** attendu **3**.

**Et la porte qui manque, dite au lieu d'être oubliée.** Le job `reconstruct` n'a **pas** été exécuté
par GitHub Actions : rien n'a été poussé (principe VII), donc **la CI n'est pas une preuve jouée** — sa
seule preuve est un **rejeu local** des cinq étapes, dans un conteneur `node:24-bookworm` contre un
service `pgvector/pgvector:pg18`, avec les **mêmes scripts** (`build-journal`, `apply-all`,
`schema-fingerprint`) et le **même transport** que le job (`--psql`, le binaire que le runner trouve
déjà). Le log porte donc deux verdicts différents, et c'est voulu :

1. **parité des deux reconstructions** : `BILAN : A 1281 objets (c89fcf3a…) · B 1281 objets (c89fcf3a…)
· absents de B 0 · absents de A 0 · différents 0 · SHA IDENTIQUES : OUI` — la base du service CI et la
base vierge de T018/019, reconstruites indépendamment, rendent la **même** empreinte bit à bit ;
2. **ce que le job ne prouve pas**, écrit **dans le job lui-même** : il ne compare **rien** à Neon
(aucune donnée de locataire dans une CI publique, FR-014 — la comparaison avec la live est T019, jouée
**en local**) ; il ne **déploie** rien ; il ne valide **aucun** `drizzle-kit generate` (4 snapshots pour
27 fichiers, D-2 refuse d'en fabriquer — un vert ici ne veut pas dire que `generate` marche, il ne
marche pas).

Un run de CI vert est une **affirmation**. Un **rejeu local avec son log** est une preuve. Écrire le
job sans le rejouer aurait mis une promesse à la place d'une mesure ; l'inverse — rejouer sans écrire
que la CI ne dit rien de la live — aurait fait croire à une parité non mesurée.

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

### 3.2 Les 27 scripts `verify-*` disponibles

**25 `.ts` + 2 `.mjs`.** Marqués ◐ = exigent `--env-file` (section 1.2).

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
| `verify-routes-governed-live.ts` | C-102 / `specs/046` — les six routes répondent 401 ou 403 **nommés**, ligne `[governance]` avec `correlationId`, anti-fuite des trames, résidu 0 |
| `verify-fk-set-null-live.ts` | C-101 / `specs/047` — forme **lue** en base (`pg_get_constraintdef`), les trois `DELETE` réellement rejoués, cloisonnement lu depuis un tenant voisin, résidu 0 |
| `verify-skill-inventory.mjs` ◐ | inventaire des skills — **aucun** `dotenv` importé : même famille de piège que les quatre moteurs |

### 3.3 Patron d'écriture d'un script `verify-*` live (mesuré, pas déduit)

Un script de preuve live du dépôt s'écrit avec une **fonction `main` asynchrone**, jamais en `await`
de premier niveau :

```ts
async function main(): Promise<number> { /* assertions, comptes, cleanup */ return 0 }
void main().then((code) => { process.exitCode = code })
```

**Pourquoi (mesuré le 03/11, `specs/047` T016)** : `tsx` compile ces scripts en sortie **`cjs`**, et
le top-level `await` y est refusé — `SyntaxError: Top-level await is not available in the configured
target environment`. Le script ne sort pas `EXIT 1` avec un compte rouge : il **ne s'exécute pas du
tout**, ce qui ne se lit nulle part dans un log. Les deux échecs obtenus d'abord sont consignés à
T016 au lieu d'être gommés, puis le patron du dépôt a été suivi ; `verify-routes-governed-live.ts`
et `verify-fk-set-null-live.ts` sont tous deux écrits et joués de cette forme.

Renvoi utile : le `return` d'un code et son `process.exitCode` sont ce qui rend une porte
**rejouable par script**. Un compte en dernière ligne sans code de sortie n'est pas une preuve, c'est
une affirmation lisible par un humain.

### 3.4 `scripts/apply-all.mjs` — les trois formes et ce que chacune a le droit de toucher (P072, T015)

Le script lit l'ordre dans **`drizzle/meta/_journal.json`** (le journal est l'ordre, le fichier `.sql`
est le contenu — décision D-1) et compare le **SHA-256 brut du fichier** à
`drizzle.__drizzle_migrations.hash`. La forme du hash n'est pas une déduction : elle est mesurée dans
`log/v4-probe-forme-hash.log` (27 fichiers → **23** reconnus par la forme brute, **0** par une forme
« sans commentaires », **4** non reconnus, **1** enregistrement orphelin).

| forme | commande | écriture autorisée | sortie attendue |
| --- | --- | --- | --- |
| **lecture seule** | `node --env-file=.env.local scripts/apply-all.mjs --dry-run` | **aucune** — le chemin `--dry-run` n'atteint pas `appliqueFichier` (prouvé par la garde, pas promis) | une ligne par entrée : `[APPLY] idx tag · raison · N instruction(s)` ou `[SKIP] idx tag · hash déjà enregistré (id=N)`, puis le compte `--dry-run : APPLY 4 · SKIP 23 · écriture tentée 0 · DDL rejoué 0`, **EXIT 0** |
| **cible locale** (base vierge, conteneur de test) | `node scripts/apply-all.mjs --target-url postgres://…@127.0.0.1:PORT/postgres`, ou `--container <nom>` pour jouer via `psql` dans le conteneur | **oui, sans drapeau** : une cible locale n'est pas l'atelier | `[APPLY] …` par fichier joué puis `apply-all : APPLY 27 · SKIP 0 · ÉCHEC 0`, **EXIT 0**. Second passage : **27 `SKIP`**, 0 instruction, **EXIT 0** (SC-002) |
| **cible atelier / live** | `node --env-file=.env.local scripts/apply-all.mjs --confirm-live` | **seulement avec le drapeau** — c'est un acte engagé, jamais un réflexe | même sortie ; **sans** le drapeau : `apply-all : REFUSÉ avant toute connexion …` et **EXIT 3** |

**Le refus est mesuré** (`log/v4-apply-all-gardedefuse.log`) : la garde intervient **avant** la
construction de tout transport, donc aucune session n'est ouverte sur la base de l'atelier quand le
drapeau manque. Le log ne porte que la **longueur** de l'URL (151), jamais sa valeur.

Trois choses que la sortie dit et que le script ne peut pas taire :

- **une transaction par fichier** : `neon(url).query()` refuse le multi-instructions (« cannot insert
  multiple commands into a prepared statement », mesuré dans `log/v4-probe-transport-neon.log`) ; le
  script utilise donc une **session** (`Pool`) avec `BEGIN` / `COMMIT` et insère le bookkeeping
  `(hash, created_at)` **dans la même transaction**. Un fichier est enregistré ou ne l'est pas.
- **l'arrêt au premier échec** : `apply-all : ARRÊTÉ à <tag> — aucune entrée postérieure n'est
  enregistrée`, **EXIT 1**. Les entrées suivantes ne sont ni jouées ni marquées.
- **`created_at` en millisecondes** : la colonne est un `bigint` déjà en ms (mesuré à T005) — le script
  écrit `Date.now()` et ne divise rien. La formule `created_at/1000` de l'énoncé de tâche est une
  erreur de datation, corrigée et consignée, pas une préférence.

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
KELYOS_DEMO_ENABLED=1 node node_modules/next/dist/bin/next dev --port 3777

# puis la suite complète (reuseExistingServer réutilise CE serveur)
KELYOS_DEMO_ENABLED=1 node --env-file=.env.local node_modules/@playwright/test/cli.js test 2>&1 | tee log/pw-full-<date>.log

# un seul fichier
KELYOS_DEMO_ENABLED=1 node --env-file=.env.local node_modules/@playwright/test/cli.js test e2e/orchestrated-approval.spec.ts
```

### 4.3 bis Rejeu du 03/11/2026, serveur **nu**

Les deux lignes de commande ci-dessus, jouées telles quelles le 03/11 :

```bash
KELYOS_DEMO_ENABLED=1 node node_modules/next/dist/bin/next dev --port 3777
#   -> log/v3-dev-server-3777.log : « - Environments: .env.local », « ✓ Ready in 956ms »

KELYOS_DEMO_ENABLED=1 node --env-file=.env.local node_modules/@playwright/test/cli.js test \
  2>&1 | tee log/v3-gate-e2e.log
#   -> « Running 86 tests using 4 workers » puis « 86 passed (2.5m) », PW_EXIT=0
```

Le runner Playwright, lui, **garde** `--env-file` : son log s'ouvre sur
`◇ injected env (33) from .env.local` (§ 1.4) — c'est bien un process Node du dépôt, pas un
binaire Next. La distinction § 1.3 bis porte donc sur **Next**, pas sur « tout ce qui touche le
navigateur ».

### 4.4 Ollama

`#05`, `#06`, `#22` (RAG) et les E2E du planner appellent un modèle **local**. Aucune clé
`OLLAMA_*` n'est requise : les valeurs par défaut suffisent
(`src/lib/planner/config.ts:11,54-56` → `http://127.0.0.1:11434`), **à condition qu'Ollama
tourne**. Modèles présents sur la machine (mesuré `log/v0-ollama-tags.json`) :
`nomic-embed-text:latest` (embeddings) et `qwen3:1.7b` (génération). Vérification avant
rejeu : `curl -s http://127.0.0.1:11434/api/tags` → liste non vide.

### 4.5 La jambe sur **artefact servi** (`next build` + `next start`)

`specs/048` T025/T026 ajoute `e2e/prod-serve-smoke.spec.ts` : elle parle au **build**, pas au serveur
de développement. Les trois commandes, dans cet ordre exact :

```bash
# 1 · le build, SANS --env-file (§ 1.3 bis : avec, il meurt en ERR_WORKER_INVALID_EXEC_ARGV)
node node_modules/next/dist/bin/next build                       # log/v4-gate-next-build.log, BUILD_EXIT=0

# 2 · le serveur de production sur son propre port (3777 reste le port du dev)
KELYOS_DEMO_ENABLED=1 node node_modules/next/dist/bin/next start --port 3877   # log/v4-prod-start.log, « Ready in 323ms »

# 3 · la suite ciblée, pointée sur CE serveur
KELYOS_DEMO_ENABLED=1 E2E_BASE_URL=http://127.0.0.1:3877 node --env-file=.env.local \
  node_modules/@playwright/test/cli.js test e2e/prod-serve-smoke.spec.ts --reporter=list
#  → log/v4-e2e-prod-smoke.log : 4 passed (3.3s), PW_EXIT=0
```

**Le runner `--env-file` le garde** (§ 1.3) : son log s'ouvre sur `◇ injected env (N) from .env.local`.
`playwright.config.ts` **n'est pas touché** : `reuseExistingServer: true` réutilise le serveur **déjà**
à l'écoute sur le port déduit de `E2E_BASE_URL`, et `git status --short -- playwright.config.ts` rend une
sortie **vide**.

**Quatre mesures sans lesquelles cette jambe ment :**

- **le mode se lit dans ce que le serveur rend**, jamais dans une variable. `E2E_BASE_URL` peut pointer
  n'importe quoi : la spec détermine donc `production` / `development` d'après le HTML — le champ de
  build `\"b\":\"development\"` **ou** les chunks `next-devtools` / `browser_dev_hmr-client` /
  `root-of-the-server` → développement ; un `b` haché et des chunks `/_next/static/chunks/…` →
  production. **Mode indéterminé = échec, pas saut.**
- **`/_next/webpack-hmr` NE DISCRIMINE PAS** : mesuré `404` **des deux côtés** sous Next 16.2.6. Le
  premier jet utilisait ce marqueur ; son verdict était donc inventé. Marqueur écarté, consigné.
- **`APIResponse.body()` rend un Buffer**, pas une chaîne : `.includes` et `RegExp.test` l'avalent en
  silence, `.replace` casse. C'est `.text()`. Le défaut n'a **pas** été trouvé par la relecture ni par
  le run contre production (qui passait) : il est tombé au **contre-jeu** contre `next dev` —
  `TypeError: (intermediate value).replace is not a function`
  (`log/v4-e2e-prod-smoke-contre-dev.log`, **4 skipped**, `PW_EXIT=0`).
- **la démo est refusée en production** par `demoEnabled()` (`src/lib/kernel/config.ts:57` :
  `NODE_ENV === "production"` → `false`, flag ou pas flag). `/api/session` servi rend donc
  `capabilities.demo.available = false` **avec son motif**, et la voie gouvernée se vérifie **sans**
  cookie (`GET /api/missions` → **401**, enveloppe `ok:false`, code ∈ {unauthorized, unauthenticated,
  forbidden}, `correlationId ≠ "unknown"`) : une session démo n'existe pas dans l'artefact servi, et
  l'inventer aurait menti sur le produit. Les **4** sauts du G8 en development sont exactement cette
  spec qui **se refuse** à parler du build depuis un serveur de dev.

Contre-jeu complet, dans les deux sens : la même suite **verte** contre `next start` (`4 passed`) et
**sautée avec motif** contre `next dev` (`4 skipped`) ; et la lecture du corps de `/api/session`
**sous `data`** de l'enveloppe `{ok,data}` (lire `authenticated` au premier niveau échouait) sans
jamais rencontrer une des `FORBIDDEN_KEYS` à profondeur quelconque.

### 4.6 Une rougeur **motivée** ne se règle pas en abaissant la garde

Le 1ᵉʳ passage de la suite complète (`log/v4-gate-e2e.log`) rend `84 passed / 4 skipped / 1 failed /
1 did not run`, `PW_EXIT=1` : `e2e/orchestrated-approval.spec.ts:66` attend `getByTestId('orchestrated-
approval-item')` sous **5000 ms**, ligne qui suit un panneau attendu jusqu'à **40 000 ms**. La garde
n'a **pas** été retouchée — spec et config **intacts** (`git status --short` vide sur les deux
fichiers), `timeout` et `retries: 0` inchangés. Deux rejeux : le fichier seul sur serveur **chaud**
(**2 passed**, `PW_EXIT=0`, `log/v4-e2e-045-rejeu.log`), puis la suite **entière** sur le même serveur
(**86 passed / 4 skipped**, `PW_EXIT=0`). Cause mesurée, pas inventée : le 1ᵉʳ passage jouait dans la
foulée de `next build` + 2 854 tests + 4 intégrations, donc sur des routes **non encore compilées**
sous charge — le « did not run » du même passage signe une exécution interrompue, pas une assertion
devenue fausse. **Forme de preuve : rejouer, puis écrire ce qui a changé ; jamais changer la garde pour
que le compte change.**

### 4.7 `next build` **avant** la porte Playwright fabrique le rouge — et une isolation sur un second port est une **mesure nulle**

Rejoué le 03/11/2026 (E11 de `specs/043`, `log/v6-e11-playwright.log`) : l'ordre joué était G7 `next build`
**puis** G8 Playwright, et `p062-company-settings.spec.ts:263` rouge en **5 s** (`getByTestId('company-
emission')` introuvable) sur un écran **pourtant vert** dans le relevé de la veille. Deux faits d'environnement,
**mesurés** et non plaidés :

1. **`next build` et `next dev` partagent `.next`** : le build écrase le cache de compilation du serveur de dev,
   donc les routes des premiers tests sont re-compilées **sous la charge des workers** — c'est déjà la cause
   consignée au § 4.6, et elle mord une deuxième fois.
2. **Next 16 n'autorise qu'un seul serveur `dev` par dossier** : la tentative d'isolation sur `:3788` rend au
   log `[WebServer] ⨯ Another next dev server is already running … PID 23884`, puis
   `ECONNREFUSED ::1:3788`, puis `1 failed (0 ms) · 5 did not run`. **Ce relevé n'a rien mesuré** : il ne
   prouve **ni** une régression **ni** son absence, et l'écrire comme preuve serait la faute la plus grave des
   trois.

**Forme tenue** : jouer G8 **avant** G7, ou réchauffer le serveur (une requête réelle sur la voie testée, puis
rejeu) avant le relevé. Pour attribuer une rougeur, isoler **sur le serveur chaud** en nommant les specs —
`p062` + `lot18` seuls → **11 passed / 0 failed** (`log/v6-e11-attribution.log`), suite entière ensuite →
**86 passed / 4 skipped**, `PW_EXIT=0`. **Une isolation qui ne démarre pas n'est pas une isolation : c'est un
échec d'outillage, et il se consigne comme tel.**

---

## 5. Checklist d'une preuve (à dérouler à chaque fois)

1. Quelle **famille de script** ? → `--env-file=.env.local` par défaut pour Node / tsx / le runner
   Playwright, **jamais** pour un binaire Next, `build` comme `dev` (§ 1.2, § 1.3, § 1.3 bis).
2. Le compte en **dernière ligne** du log est-il `0 FAIL` / `100 % OK` / `EXIT 0` ?
3. Les **sections nommées** attendues sont-elles présentes (isolation, cleanup, fidélité) ?
4. Le log est-il **archivé** sous `log/` et **cité par son chemin** dans la case du `tasks.md` ?
5. Une porte rouge → **cause mesurée écrite**, pas de conclusion d'environnement sans preuve
   (la double erreur du 02/11 est venue d'une cause cru, pas d'un état lu).
6. Après preuve live : `git status` sur l'atelier hors dépôt + compte de **résidu 0**.
7. Ordre des portes : **G8 (Playwright) avant G7 (`next build`)**, ou serveur **réchauffé** avant le relevé —
   et une tentative d'isolation sur un **second port** qui ne démarre pas est une **mesure nulle**, à consigner
   comme échec d'outillage (§ 4.7).

---

*Créé le 02/11/2026 (plan de convergence, cas 0.5), **mis à jour le 03/11/2026** à la clôture de
`specs/047` : la forme `next dev` était **publiée fausse** (§ 1.3 bis, § 4.3), les portes ont un
rejeu daté et nommé (§ 2 bis), deux scripts de preuve sont apparus depuis la création du guide
(§ 3.2) et le patron `main()` est écrit (§ 3.3). **Deuxième mise à jour du 03/11/2026**, au rendu de
`specs/043` : § 4.7 (l'ordre `build` → Playwright fabrique le rouge, et un second serveur `dev` n'existe
pas) et checklist **n° 7**. Référencé par `specs/005` · `specs/008` ·
`specs/009` · `specs/011` · `specs/012` · `specs/013` · `specs/046` · `specs/047` · `specs/043`.*
