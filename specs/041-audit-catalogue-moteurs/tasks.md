# Tâches — `specs/041` (C-120 / P065 / D-FK-07)

Engagement du tableau maître (`specs/CHANTIERS.md` C-120) : **6 étapes · 4 tests unitaires · 0 E2E**.

- [x] **T001** Sonde de terrain **avant toute écriture** : population, statuts, allégations de
      committment, ce que `git` dit de chaque `Feature NNN` cité, références de log.
      → `log/v5-probe-catalogue.mjs`, `log/v5-probe-catalogue.log`, `PROBE_EXIT=0`.
      **Rendu** : `29` entrées · maturité `PROVEN 24 / IMPLEMENTED 4 / SCAFFOLDED 1` · validation
      `PROVEN-LIVE 24 / UNIT-PASSED 2 / NOT_PROVEN 2 / CONTRACT-PROVEN 1` · familles dont `D-DEV 3` ·
      **8** lignes de limitation affirmant un committment, **toutes** sur un objet suivi par git
      (`4` à `5` fichiers chacun, `--diff-filter=A` → `1` commit : `35635f6`) · `27` scripts `verify-*` ·
      `219` entrées non commitées · HEAD `2476471`.
- [x] **T002** Rejouer l'audit de preuves **avant** la correction (dénominateurs de référence) :
      `scripts/audit-catalogue-evidence.ts` → `log/v5-audit-evidence-avant.log`, `AUDIT_EXIT=0`.
      **Rendu** : `29` moteurs · `174` preuves · `160` exacts · `4` tables · `6` prose · `4` hors dépôt ·
      `0` imprécis · `0` introuvable · `29` COMPLETE · **0 violation** · signal `#20` = `1`.
- [x] **T003** Module **PUR** `src/lib/catalogue/limitation-freshness.ts` : `extractCommitClaims`
      (trois marqueurs seulement : `non commit*`, `arbre de travail`, `non pouss*`) et
      `findStaleClaims(claims, resolver)` ; **aucune** lecture de fichier, **aucun** `process`,
      **aucun** réseau (D-1, FR-005). **+ `formatViolation`** qui nomme moteur, `#`, marqueur, objet,
      nombre de fichiers suivis et phrase.
- [x] **T004** Garde `limitation-freshness.test.ts` **écrite avant la correction** et sa **rougeur
      jouée** sur `engines.ts` tel quel (les 8 phrases fausses doivent être **nommées**) :
      `log/v5-guard-freshness-rouge.log` (`VITEST_EXIT=1`, **1 failed | 6 passed**, **15** violations
      nommées) → `log/v5-guard-freshness-verte.log` (`VITEST_EXIT=0`, **7 passed**).
      **7 tests** engagés (≥ aux 4 promis ; l'unité en promettait 4) : (1) résolveur « 0 fichier suivi » →
      aucune périmée ; (2) résolveur « fichiers suivis » → la claim est nommée avec moteur + feature +
      phrase ; (3) `non poussée` **extraite mais jamais relevée** (FR-002) ; (4) allégation **sans objet
      nommé** refusée (FR-003) ; (5) objet **non suivi** → `unverifiable`, pas `stale` ; (6) toute allégation
      non-`pushed` **ancre** un objet (`specs/\d{3}`) — mesure sur `ENGINES` réel ; (7) **vrai** `git` sur
      `ENGINES` → **aucune** limitation périmée (SC-001).
- [x] **T005** Corriger les **8** limitations en place (D-3 : « committée par la consolidation `35635f6`
      (31/10/2026), **non poussée** (principe VII) ») et **aucune autre** — pas de réécriture de style.
      **Mesures** : occurrences du motif « consolidation 35635f6 » → **8** · occurrences de « non committ » → **0** ·
      `git diff --stat src/lib/catalogue/engines.ts` → **8 insertions(+), 8 deletions(-)**.
- [x] **T006** *(reformulée par la mesure — décision **D-6**)* : l'entrée `dev-delivery` `PLANNED` est
      **écrite, jouée, puis retirée** parce qu'elle entrait en conflit avec l'invariant feature 022
      (« aucun moteur `PLANNED` », `catalogue.test.ts:224`) et **4** compteurs de population ; **la garde
      n'a pas été affaiblie**. À la place : `src/lib/catalogue/gaps.ts` (registre **non exécutable** des
      écarts) + `gaps.test.ts` (**5** tests, dont les absences revérifiées **sur disque**).
      Audit de preuves **rejoué** → `log/v5-audit-evidence-apres.log` : `29` · `174` · `160` · **0 violation**
      (`AUDIT_EXIT=0`). `log/v5-table-audit.mjs` → `entrées : 29 · limitations encore fausses : 0`.
- [x] **T007** `specs/041-audit-catalogue-moteurs/rapport-audit.md` **daté du 03/11/2026** : tableau par
      moteur (généré, non recopié), dénominateurs avant/après, verdict sur le signal `#20` (consigné,
      **pas** de relève de statut, D-5), la décision D-6 en § 3, l'**accident `git checkout`** en § 7, et
      « ce que cet audit ne dit pas ».
- [x] **T008** Portes agrégées **sans garde affaiblie** : `tsc` · `eslint` · `vitest` (socle, **sans**
      `--env-file`) · intégrations (**avec**) · `race-atomicity` · `audit-catalogue-evidence` ·
      `next build` → `log/v5-gate-*.log`, chaque compte et code de sortie consignés.
      **Rendu (03/11, jouées en entier)** : `tsc --noEmit` **EXIT 0** (sortie vide) · `eslint` **0 erreur /
      47 warnings** (`v5-gate-eslint.log`) · socle `vitest run` **210 fichiers passed / 4 skipped ·
      2867 passed / 22 skipped / 0 failed** `VITEST_EXIT=0` · intégrations (`--env-file`, 4 fichiers nommés)
      **22 passed** `IT_EXIT=0` · `race-atomicity` **9 PASS / 0 FAIL** `RACE_EXIT=0` ·
      `audit-catalogue-evidence` **`total : 0`** (29 moteurs / 174 preuves) `AUDIT_EXIT=0` ·
      `next build` **EXIT 0**, **71** routes `/api` · **Playwright complète 86 passed / 0 failed / 4 skipped**
      `PW_EXIT=0` contre le serveur de démo déjà à l'écoute (session `POST /api/session` sondée **200**
      **avant** le rejeu, pour ne pas rejouer le piège `reuseExistingServer` du guide).
      **Delta du socle, nommé** : 2854 → **2867** = **+7** `limitation-freshness.test.ts` · **+5**
      `gaps.test.ts` · **+1** dans `runtime/catalogue/route.test.ts` — ce dernier **n'est pas** un test
      restauré : la re-dérivation après l'accident (§ 7 du rapport) en rend **6** là où `specs/046` en
      écrivait **5**. **Aucune E2E nouvelle** (C-120 en engage 0) ; le socle Playwright est **rejoué** parce
      que la voie `/api/runtime/engines`, consommée par le panneau Catalogue, est atteignable depuis
      l'écran (invariant 11).
- [x] **T009** Effet sur l'écran (invariant 11), **mesuré** et non raconté —
      `log/v5-probe-atelier.mjs` → `log/v5-probe-atelier.log` (`ATELIER_EXIT=0`), session de démo réelle,
      voie **`/api/runtime/engines`** lue par `src/components/apps/CatalogueSection.tsx` :
      **29** moteurs servis · limitations niant un committment **0** (SC-001) · « arbre de travail » **0** ·
      phrases corrigées **datées** `35635f6` **8** · « non poussée » **8** (vraies par VII) ·
      `PLANNED` **0** · familles `D-DEV 3`. Et `/api/runtime/catalogue` : `totals.engines` **29** (pas 30 —
      **c'est le choix D-6, dit à l'écran par l'absence**), **5** `issues` **préexistants** sur le graphe de
      skills (**4** `DUPLICATE` + **1** `ORPHAN_SKILL`), non touchés par C-120 et **nommés** ici au lieu
      d'être comptés comme siens.
- [x] **T010** Registres : `P065` → **LIVRÉE‑PROUVÉE**, **`D-FK-07` radié avec preuve** (avec « ce que
      cette radiation ne prétend pas »), `C-120` → **LIVRÉ‑PROUVÉ** (§ 2 et § 3), ligne de journal § 5,
      totaux recalculés **par la sonde** (`log/v0-totaux.mjs`), invariant au § 6 si la leçon tient.
      **Rendu (03/11)** : `REGISTRE.md` — ligne d'index **P065** au statut LIVRÉE‑PROUVÉE · § P065 :
      **trois** lignes d'admission **corrigées en place avec leur motif** (« aucun moteur de
      développement » → `D-DEV` en compte **3** déjà prouvées ; « deux lignes » → **huit** ; « entrée
      `dev-delivery` `PLANNED` » → **D-6**) + **cinq** lignes de clôture dont l'**accident** ·
      § **D-FK-07** : titre marqué **RADIÉ** + « **Compte re-mesuré** » + « **Radiation** » + « **Ce que
      cette radiation ne prétend pas** » (**six** limites écrites).
      `CHANTIERS.md` — § 2 ligne `C-120` **LIVRÉ‑PROUVÉ** (compteurs d'engagement **non réécrits**, écart
      **4 engagés / 12 rendus** dit dans la cellule) · § 3 **nouvelle section C-120** (engagement → mesure,
      six lignes, + « ce que cette clôture ne prétend pas ») · § 5 **ligne de journal de clôture** · totaux
      **recalculés par la sonde** (`log/v5-totaux.log`, `TOTAUX_EXIT=0`) : **250 · 433 · 30 inchangés**,
      seul le classement bouge (`livré` **6 → 7**, `à ouvrir` **16 → 15**) · § 6 **invariant n° 14**
      instauré (« une limitation du catalogue est un fait mesurable, pas une phrase de style ») et son
      compteur passé de **treize** à **quatorze**.
      **Une réparation de registre jouée ce jour** : le titre de l'invariant **13** portait
      « se DÉRI VE » — une **césure dans un mot**, pas une corruption d'accents ; rendu « se DÉRIVE »
      **après** décompte (`occurrences: 1`, écriture conditionnelle — à défaut, aucune écriture), la ligne
      restant **celle de `specs/048`**.
