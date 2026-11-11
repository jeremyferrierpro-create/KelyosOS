# Rapport d'audit du catalogue des moteurs — C-120 / P065

**Daté du 03/11/2026.** Produit par `specs/041-audit-catalogue-moteurs` (décision **D12** du
propriétaire : « le moteur catalogue engine devra être audité, mis à jour avec améliorations »).

**Comment cet audit est fait, en une phrase :** on ne relit pas le catalogue, on le **rejoue contre le
dépôt** — `git` pour les affirmations d'état de dépôt, l'index du dépôt pour les chemins de preuve, la
sonde pour la population. Une ligne que personne ne mesure est une ligne qui ment lentement.

## 1. Ce que la mesure a trouvé (avant correction)

Sonde `log/v5-probe-catalogue.mjs` → `log/v5-probe-catalogue.log` (`PROBE_EXIT=0`) et
`scripts/audit-catalogue-evidence.ts` → `log/v5-audit-evidence-avant.log` (`AUDIT_EXIT=0`).

| Constat | Mesure | Verdict |
|---|---|---|
| Limitations affirmant « Feature 0NN **non committée** (arbre de travail) » | **8** lignes, sur **8** moteurs (`#02` decision-engine·010, `#24` observability-audit·009, `#03` planner-goal·006, `#09` approval-risk-engine·008, `#05` memory-second-brain·011, `#06` context-engine·012, `#22` rag-knowledge·006, `#19` local-llm·006) | **FAUX depuis le 31/10/2026.** Les six dossiers `specs/006`·`008`·`009`·`010`·`011`·`012` sont suivis par git (**4 à 5** fichiers chacun) et ajoutés par **un** commit — la consolidation `35635f6`. Le code cité est suivi aussi (`src/lib/kernel/decision.ts`, `src/lib/memory/memory.ts`, `src/lib/rag/store.ts` → `git ls-files` les rend). **`D-FK-07` est réel et sous-chiffré : l'admission du 31/10 en nommait 2, la mesure en rend 8.** |
| Population | **29** entrées · maturité `PROVEN` 24 / `IMPLEMENTED` 4 / `SCAFFOLDED` 1 · validation `PROVEN-LIVE` 24 / `UNIT-PASSED` 2 / `NOT_PROVEN` 2 / `CONTRACT-PROVEN` 1 | Mesurée, non recopiée |
| Preuves | 174 entrées déclarées · **160** chemins exacts résolus · **4** tables de schéma · **6** prose assumée · **4** marquées `hors dépôt` · **0** introuvable · **0** imprécis | Le garde P052 (`evidence.test.ts`) tenait — et **ne voyait rien** des huit phrases fausses : il vérifie où pointe une preuve, jamais ce que dit une limitation |
| « **aucun** moteur de développement » (texte d'admission) | La famille `D-DEV` compte déjà **3** entrées réelles et prouvées (`#17 browser-dev-tools`, `#23 project-workspace`, `#25 artifact-document`) | L'admission était **fausse sur ce point** et l'est écrit ici. Ce qui manque n'est pas « un moteur de dev » mais le nom de la **chaîne de livraison** que D11 décrit — voir § 3 |
| Signalement `#20 cloud-llm-gateway` « déclaré SCAFFOLDED alors qu'une preuve existe » | L'entrée cite le conducteur `/api/chat` (prouvé en vif par P061) et **refuse explicitement** d'en hériter (D9 : « pas de relève de statut par proximité ») | **Signal consigné, statut MAINTENU** (décision **D-5**). Corriger eût été **monter** un statut sur la foi d'un compteur |
| `#28 api-integration-gateway` : `IMPLEMENTED` + `PROVEN-LIVE` | La validation « exécutée en vif » porte sur la **voie livrée** (une opération déclarée à un fournisseur choisi) ; la maturité décrit l'**intégration du reste** (routing à politique, budget, fallback : absents) | **Pair assumé, dit dans l'entrée.** Non modifié : rien à monter, rien à baisser (FR-009) |

## 2. Ce qui a été corrigé (FR-001, D-3)

Les **8** phrases, **et aucune autre** — pas de réécriture de style. Forme unique :

> « Feature 0NN **committée** par la consolidation `35635f6` (31/10/2026), **non poussée** (principe VII) »

Les deux états sont écrits **ensemble** (FR-002) : la partie « non poussée » reste **vraie** — rien n'a
été poussé par cette unité ni par la précédente. C'est la partie « non committée » qui était fausse.

Garde ajoutée : `src/lib/catalogue/limitation-freshness.ts` (module **pur**, aucune lecture de fichier,
aucun `git` interne) + `limitation-freshness.test.ts` (**7** tests engagés, l'unité en promettait 4).
Sa **rougeur a été jouée sur le catalogue avant correction** : `log/v5-guard-freshness-rouge.log` rend
**15** violations nommées (moteur, `#`, marqueur, objet, nombre de fichiers suivis, phrase), puis
`log/v5-guard-freshness-verte.log` rend **7 passed / 0** (`VITEST_EXIT=0`). Le cinquième test appelle le
**vrai** `git` : un état de committment est un fait du dépôt, pas une opinion que l'on simule.

Deux choses que la garde **ne fait pas**, exprès : elle ne relève **jamais** « non poussé » (le principe
VII rend cette affirmation vraie par construction — la relever mettrait la garde en contradiction avec la
gouvernance) ; elle **refuse** en revanche une allégation d'état de dépôt **sans objet nommé** (FR-003),
parce qu'on ne peut pas être périmé « en général ».

## 3. Ce que l'ajout a donné, et ce qu'il a fallu faire à la place (FR-006 → décision **D-6**)

L'engagement d'admission était : « ajouter l'entrée `dev-delivery`, `PLANNED`, `legacyNumber: null` ».
**Écrit, joué, et le dépôt a rendu un conflit réel** — pas une gêne de confort :

- `src/lib/catalogue/catalogue.test.ts:224` porte l'invariant instauré par la feature 022 : **« aucun moteur
  `PLANNED` dans le catalogue exécutable »**. `resolveForExecution()` renvoie `ENGINE_BLOCKED` pour une
  entrée `PLANNED` : le catalogue exécutable **ne peut pas contenir une promesse non construite**, sinon il
  devient une source de tâches fantômes pour l'orchestrateur.
- Quatre autres tests tiennent la population par la valeur exacte (**29**), dont les deux de
  `src/app/api/runtime/catalogue/route.test.ts` qui engagent le dénominateur affiché à l'écran.

La voie facile consistait à **retirer la garde 022** ou à relâcher ses compteurs. Ce n'est pas arrivé : une
garde ne se fragilise pas pour que le rapport d'une unité tombe juste (principe VII, règle énoncée dans
l'admission). Le **conflit** est une information sur le dépôt, pas sur la rédaction.

Décision **D-6** — le catalogue garde sa sémantique, la chaîne de livraison est nommée **ailleurs** :

| | |
|---|---|
| `src/lib/catalogue/engines.ts` | **29 entrées**, aucune `PLANNED` — statut quo **prouvé** par la garde 022 (6 fichiers / **121** tests, `VITEST_EXIT=0`) |
| `src/lib/catalogue/gaps.ts` (créé) | registre **non exécutable** des écarts nommés : `dev-delivery`, ses 5 briques d'appui, ses 4 absences **mesurées**, ses 2 chantiers porteurs (`specs/042` C-121, `specs/043` C-122), sa date de mesure et son ouverture |
| `src/lib/catalogue/gaps.test.ts` (créé) | **5** tests, dont : un gap **n'est pas** un moteur et la liste `PLANNED` du catalogue reste vide ; chaque brique citée existe réellement dans `ENGINES` ; les 4 absences sont revérifiées **sur disque** (`existsSync("src/lib/delivery") === false`, aucune route `delivery/` sous `src/app/api`) |

Ce que ça change, énoncé sobrement : **le nom existe, la promesse n'est pas exécutable.** Un orchestrateur
ne peut pas consommer `dev-delivery` ; un lecteur, si. C'est exactement la distinction que D11 posait sans
l'avoir écrite.

## 4. Tableau par moteur (rejoué)

Généré par `log/v5-table-audit.mjs` → `log/v5-table-audit.md`. Colonne « allégation de committment » : ce
que la **garde** voit, après correction.

| moteur | # | famille | maturité | validation | allégation de committment | objets cités (fichiers suivis par git) |
|---|---|---|---|---|---|---|
| `operator-core` | 1 | A-KERNEL | PROVEN | PROVEN-LIVE | — | — |
| `decision-engine` | 2 | A-KERNEL | PROVEN | PROVEN-LIVE | non poussé (vrai par VII) | 010:5 |
| `governance-socguard` | 12 | A-KERNEL | PROVEN | UNIT-PASSED | — | — |
| `identity-permissions` | 26 | A-KERNEL | PROVEN | PROVEN-LIVE | — | — |
| `observability-audit` | 24 | A-KERNEL | PROVEN | PROVEN-LIVE | non poussé (vrai par VII) | 009:5 |
| `planner-goal` | 3 | B-COGNITION | PROVEN | PROVEN-LIVE | non poussé (vrai par VII) | 006:4 |
| `execution-observation-loop` | 4 | B-COGNITION | PROVEN | PROVEN-LIVE | — | — |
| `workflow-persistent` | 7 | B-COGNITION | PROVEN | PROVEN-LIVE | — | — |
| `proactive-engine` | 8 | B-COGNITION | PROVEN | PROVEN-LIVE | — | — |
| `agent-orchestrator` | 13 | B-COGNITION | PROVEN | PROVEN-LIVE | — | — |
| `approval-risk-engine` | 9 | A-KERNEL | PROVEN | PROVEN-LIVE | non poussé (vrai par VII) | 008:5 |
| `memory-second-brain` | 5 | C-KNOWLEDGE | PROVEN | PROVEN-LIVE | non poussé (vrai par VII) | 011:5 |
| `context-engine` | 6 | C-KNOWLEDGE | PROVEN | PROVEN-LIVE | non poussé (vrai par VII) | 012:5 |
| `rag-knowledge` | 22 | C-KNOWLEDGE | PROVEN | PROVEN-LIVE | non poussé (vrai par VII) | 006:4 |
| `tool-registry` | 21 | A-KERNEL | PROVEN | PROVEN-LIVE | — | — |
| `browser-dev-tools` | 17 | D-DEV | PROVEN | PROVEN-LIVE | — | 039:3 |
| `project-workspace` | 23 | D-DEV | PROVEN | PROVEN-LIVE | — | — |
| `artifact-document` | 25 | D-DEV | PROVEN | PROVEN-LIVE | — | — |
| `voice-engine` | 10 | E-MULTIMODAL | IMPLEMENTED | NOT_PROVEN | — | — |
| `vision-engine` | 11 | E-MULTIMODAL | IMPLEMENTED | UNIT-PASSED | — | — |
| `local-llm` | 19 | F-INTEGRATION | PROVEN | PROVEN-LIVE | non poussé (vrai par VII) | 006:4 |
| `cloud-llm-gateway` | 20 | F-INTEGRATION | SCAFFOLDED | NOT_PROVEN | — | — |
| `crm-engine` | 14 | F-INTEGRATION | PROVEN | PROVEN-LIVE | — | — |
| `erp-engine` | 15 | F-INTEGRATION | PROVEN | PROVEN-LIVE | — | — |
| `production-engine` | 16 | F-INTEGRATION | PROVEN | PROVEN-LIVE | — | — |
| `mail-integrations` | 18 | F-INTEGRATION | IMPLEMENTED | CONTRACT-PROVEN | — | — |
| `notification-event` | 27 | F-INTEGRATION | PROVEN | PROVEN-LIVE | — | — |
| `api-integration-gateway` | 28 | F-INTEGRATION | IMPLEMENTED | PROVEN-LIVE | — | — |
| `integrity-engine` | null | A-KERNEL | PROVEN | PROVEN-LIVE | — | — |

entrées : 29 · limitations encore fausses : 0
maturité : {"PROVEN":24,"IMPLEMENTED":4,"SCAFFOLDED":1}
validation : {"PROVEN-LIVE":24,"UNIT-PASSED":2,"NOT_PROVEN":2,"CONTRACT-PROVEN":1}
familles : {"A-KERNEL":8,"B-COGNITION":5,"C-KNOWLEDGE":3,"D-DEV":3,"E-MULTIMODAL":2,"F-INTEGRATION":8}

Le tableau est **recalculé à partir de `engines.ts`** par le script, pas recopié du catalogue : si une ligne
de ce rapport diverge de `log/v5-table-audit.md`, c'est le rapport qui a tort.

## 5. Dénominateurs rejoués APRÈS

Dénominateurs rejoués le 03/11/2026 après les écritures, par le MÊME script
(`scripts/audit-catalogue-evidence.ts`) et la MÊME garde (`src/lib/catalogue/evidence.test.ts`) :

| | avant (`log/v5-audit-evidence-avant.log`) | après (`log/v5-audit-evidence-apres.log`) |
|---|---|---|
| moteurs recensés | 29 | **29** (inchangé — cf. § 3, décision D-6) |
| preuves déclarées | 174 | **174** |
| chemin exact résolu | 160 | **160** |
| table de schéma committée | 4 | 4 |
| citation imprécise (nom seul) | **0** | **0** |
| introuvable dans le dépôt | **0** | **0** |
| prose non vérifiable | 6 | 6 |
| marquée « hors dépôt » | 4 | 4 |
| moteurs à preuve COMPLETE | 29 | 29 |
| moteurs SANS preuve exacte | **0** | **0** |
| **violations d'invariant (garde P052)** | **0** | **0** (`AUDIT_EXIT=0`) |
| **limitations périmées (nouvelle garde fraîcheur)** | **15** (`log/v5-guard-freshness-rouge.log`, `VITEST_EXIT=1`) | **0** (`log/v5-guard-freshness-verte.log`, `VITEST_EXIT=0`) |
| signal « SCAFFOLDED avec preuve » | 1 (`#20`) | 1 (`#20`) — **inchangé, consigné au § 1** |

Ce que le rapport **doit** dire ici, parce que c'est la seule colonne qui bouge : l'unité n'a pas amélioré
les preuves — elles étaient déjà justes et la garde P052 ne voyait rien de faux. Elle a fait passer **les
limitations** d'un état « recopié et périmé depuis le 31/10 » à un état **mesuré et tenu par un test**.

Suite des portes (T008) : `log/v5-tests-catalogue.log` (6 fichiers / **121** tests, `VITEST_EXIT=0`) et
`log/v5-tests-catalogue-2.log` (catalogue + route runtime : 9 fichiers / **144** tests).

## 6. Ce que cet audit **ne dit pas**

- Il **ne prouve pas** qu'un moteur marche. Il prouve que ses **preuves désignent** des artefacts réels
  et que ses **limitations ne mentent pas sur l'état du dépôt**. La chaîne d'exécution réelle reste du
  ressort des `verify-*` et des E2E.
- Il **ne relève aucun statut** (`FR-009`). Les deux paires qui interrogent (`#20` `SCAFFOLDED` avec
  preuve citée, `#28` `IMPLEMENTED` + `PROVEN-LIVE`) sont **maintenues avec leur motif écrit**.
- Il **ne dit rien** de la fraîcheur des affirmations **non ancrées** : une limitation qui ne nomme ni
  feature, ni chemin, ni table ne peut pas être mesurée — la garde la **refuse** plutôt que de la juger.
- Il **ne touche pas** aux skills (`37` entrées, inchangées) ni aux tools.
- Il **ne committe et ne pousse rien** (principe VII). Une limitation corrigée est un fait daté, pas une
  réécriture silencieuse de l'histoire : le commit `35635f6` qu'elle cite est le témoin, pas l'auteur.

## 7. Accident consigné (pas de mémoire cachée)

Pendant l'unité, une remise à zéro ciblée de `src/lib/catalogue/catalogue.test.ts` a été tentée avec
`git checkout -- … src/app/api/runtime/catalogue/route.test.ts`. Le second fichier **n'était pas** celui à
réinitialiser : il portait les tests de garde d'accès ajoutés par `specs/046` (unité close, non commitée),
et `git checkout` les a écrasés depuis HEAD. `git fsck --dangling` n'a rendu que le blob de HEAD — **pas de
récupération possible**.

| | |
|---|---|
| Ce qui a été perdu | 2 tests (anonyme `401` sans fuite de `totals`/`generatedAt`, `principal` insuffisant `403` mentionnant `SCOPE.runtimeRead`) |
| Comment ça a été restauré | **re-dérivé du code réel** de la route (`src/app/api/runtime/catalogue/route.ts`, toujours modifié) en suivant le patron de `src/app/api/runtime/skills/route.test.ts`, puis **rejoué** : 401 et 403 passent, et les 4 tests `LOT 24` (couverture, branche `skills` morte, payload au premier niveau, `GET` seul exporté) sont intacts |
| Preuve | `log/v5-tests-catalogue.log` : 9 fichiers / **144 passed / 0** |
| Leçon écrite dans la garde | un fichier « M » non commité ne se restaure pas : il n'a pas d'autre copie que soi. La règle de prudence (vérifier `git status` avant toute remise à zéro) est un **préalable d'exécution**, pas une note de bas de page |

Rien de ce que `specs/046` affirmait n'est devenu faux : ses deux tests existent à nouveau et rendent les
mêmes verdicts. Mais l'unité porte la trace d'une perte temporaire plutôt que de la passer sous silence.
Et une précision qui compte : le fichier re-dérivé rend **6** tests là où `specs/046` en écrivait **5** — le
treizième test du delta du socle n'est **pas** un restauré, c'est une assertion **ajoutée** pendant la
reconstruction (« `GET` est le seul export de la route »). Il est donc compté à part, et non porté au crédit
de cette unité comme une preuve de `specs/046`.

## 8. Effet sur l'écran (invariant 11), mesuré

`log/v5-probe-atelier.mjs` → `log/v5-probe-atelier.log` (`ATELIER_EXIT=0`) : session de démo créée en HTTP,
puis la voie **réellement consommée par le panneau Catalogue** (`src/components/apps/CatalogueSection.tsx`
lit `/api/runtime/engines`, pas `/api/runtime/catalogue` — la première rend les moteurs et leurs
limitations, la seconde un agrégat).

| Ce que l'écran affiche | Avant | Après (mesuré sur le HTTP vivant) |
|---|---|---|
| moteurs servis | 29 | **29** |
| limitations niant un committment git | **8** | **0** (SC-001) |
| limitations « arbre de travail » | présentes | **0** |
| phrases corrigées **datées** (`35635f6`) | 0 | **8** |
| « non poussée » (vraie par principe VII) | 8 | **8** — non effacées |
| moteurs `PLANNED` | 0 | **0** |
| familles | `D-DEV 3` | `D-DEV 3` |
| `/api/runtime/catalogue` → `totals.engines` | 29 | **29** |
| `issues` rendus par l'agrégat | 5 | **5** — **4 `DUPLICATE` + 1 `ORPHAN_SKILL`**, tous sur le graphe de **skills**, préexistants et **non touchés** par C-120 |

Ce que ça change, vu par l'opérateur : le texte sous un moteur **ne ment plus** sur l'état du dépôt ; **rien
d'autre ne change à l'écran** — pas de nouvelle carte, pas de nouveau moteur. La chaîne de livraison
(`dev-delivery`) **n'apparaît pas**, parce que D-6 la place dans le registre des écarts et non dans le
catalogue exécutable. C'est un **choix dit**, pas une omission.

## 9. Portes jouées (T008)

| Porte | Commande validée | Rendu | Log |
|---|---|---|---|
| Types | `tsc --noEmit` | **EXIT 0**, sortie vide | `log/v5-gate-tsc.log` |
| Lint | `eslint .` | **0 erreur / 47 warnings** (47 = préexistants, inchangé) | `log/v5-gate-eslint.log` |
| Socle | `vitest run` **sans** `--env-file` | **210 fichiers passed / 4 skipped · 2867 passed / 22 skipped / 0 failed** | `log/v5-gate-vitest.log` |
| Intégrations | `--env-file` + 4 fichiers nommés | **22 passed** | `log/v5-gate-integration.log` |
| Atomicité | `race-atomicity.mjs` | **9 PASS / 0 FAIL** | `log/v5-gate-race.log` |
| Preuves | `audit-catalogue-evidence.ts` | **29** moteurs / **174** preuves / **`total : 0`** violation | `log/v5-gate-evidence.log` |
| Build | `next build` **sans** `--env-file` | **EXIT 0**, **71** routes `/api` | `log/v5-gate-next-build.log` |
| Navigateur | Playwright **complète** | **86 passed / 0 failed / 4 skipped**, `PW_EXIT=0` | `log/v5-gate-e2e.log` |

**Aucune garde affaiblie** pour obtenir ces comptes (FR-010) : la garde 022 (« aucun moteur `PLANNED` ») est
jouée **telle quelle** et a **gagné** le conflit (§ 3). Le socle passe de **2854** à **2867** : **+7**
fraîcheur, **+5** gaps, **+1** assertion ajoutée lors de la reconstruction (§ 7).

Le serveur de démo n'a **pas** été relancé : `:3777` était déjà à l'écoute, et `POST /api/session` a été
**sondé d'abord** (**200**, mode démo) avant le rejeu — sans ce contrôle, le piège documenté
(`reuseExistingServer` sur un serveur lancé **sans** `KELYOS_DEMO_ENABLED=1` → **403** et 41 E2E rouges) se
serait rejoué.
