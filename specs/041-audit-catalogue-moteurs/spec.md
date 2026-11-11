# Feature 041 — Audit du catalogue des moteurs (C-120 / P065 / D-FK-07)

**Admission** : 31/10/2026 (`specs/REGISTRE.md` § P065, `specs/CHANTIERS.md` C-120, décision **D12** du
propriétaire : « le moteur catalogue engine devra être audité, mis à jour avec améliorations »).
**Ouverture de l'unité** : 03/11/2026, après clôture de `specs/048` (Vague 1).
**Terrain mesuré** : `log/v5-probe-catalogue.mjs` → `log/v5-probe-catalogue.log` (`PROBE_EXIT=0`) et
`scripts/audit-catalogue-evidence.ts` → `log/v5-audit-evidence-avant.log` (`AUDIT_EXIT=0`).

## 1. Problème, en mesures

| # | Ce que le catalogue dit | Ce que la mesure rend |
|---|---|---|
| 1 | Huit limitations affirment « Feature 0NN **non committée** (arbre de travail) » : `#02` decision-engine (010), `#09` observability-audit (009), `#03` planner-goal (006), `#07` approval-risk-engine (008), `#05` memory-second-brain (011), `#06` context-engine (012), `#22` rag-knowledge (006), `#19` local-llm (006) | Les six dossiers `specs/006`, `008`, `009`, `010`, `011`, `012` sont **suivis par git** (4 à 5 fichiers chacun) et **ajoutés par un commit** (`git log --diff-filter=A` → 1) : la consolidation `35635f6` du 31/10/2026 (**1096** entrées). Le code cité est suivi aussi (`src/lib/kernel/decision.ts`, `src/lib/memory/memory.ts`, `src/lib/rag/store.ts` → `git ls-files` les rend). **La phrase est fausse depuis le 31/10 et le garde ne le voit pas.** |
| 2 | L'admission du 31/10 chiffrait le défaut à **deux** lignes (`#19` et `#9`) | **Huit** lignes, sur **huit** moteurs. Le défaut était **sous-chiffré de six** — même leçon que `D-FK-01` (`specs/047`) : on ne recopie pas un chiffre d'admission, on le **rejoue**. |
| 3 | « **aucun** moteur de développement » (P065) | La famille `D-DEV` compte déjà **3** entrées (`browser-dev-tools`, `project-workspace`, `artifact-document`). Ce qui manque n'est pas « un moteur de dev » mais le **moteur de la chaîne de livraison** (brief → CDC → maquette → prix → devis → acompte → livraison) que les décisions **D11** (`specs/042`) et D12 décrivent sans que le catalogue le nomme. |
| 4 | Le garde P052 (`evidence.test.ts`) | Vérifie les **chemins de preuve** (I1/I2/I3a/I3b) : **0 violation**, 174 preuves / 160 chemins exacts / 0 introuvable. Ne vérifie **jamais la fraîcheur** d'une limitation : une phrase devenue fausse passe. |
| 5 | `#20` cloud-llm-gateway déclaré `SCAFFOLDED` alors qu'une preuve existe (signal de l'audit) | **Statut maintenu**, et écrit : l'entrée elle-même dit que la preuve du **conducteur** (`/api/chat`) n'est **pas** celle de ce moteur (D9, « pas de relève de statut par proximité »). Le signal est un **indicateur**, pas un verdict — consigné comme tel. |

Population mesurée au 03/11 : **29** entrées · maturité `PROVEN` 24 / `IMPLEMENTED` 4 / `SCAFFOLDED` 1 ·
validation `PROVEN-LIVE` 24 / `UNIT-PASSED` 2 / `NOT_PROVEN` 2 / `CONTRACT-PROVEN` 1 ·
`legacyNumber: null` **1** (`integrity-engine`).

## 2. Exigences fonctionnelles

- **FR-001** — Chaque limitation du catalogue qui **affirme un état de committment** (`non committé`,
  `arbre de travail`, `non poussé`) est **re-mesurée** contre `git`, et le texte est **corrigé en place**
  avec le fait nommé (commit qui a suivi, date). Une correction n'efface pas la mesure : elle la cite.
- **FR-002** — La distinction **committé / poussé** est tenue : `non poussée` est une affirmation **vraie**
  (principe VII, rien n'est poussé) et ne devient **jamais** fausse par cette unité.
- **FR-003** — Une allégation de committment **sans objet nommé** (aucun `Feature NNN`, aucun chemin) est
  refusée par la garde : on ne peut pas être périmé « en général ».
- **FR-004** — **Un test refuse une limitation périmée** : pour toute affirmation « non committée »
  désignant un `specs/NNN-*` réellement suivi par git, la garde échoue **en nommant** moteur, feature et
  phrase. Le test emploie le **vrai** `git` (c'est un fait du dépôt, pas une simulation) et un **fausse
  résolveur** pour les cas où git dit autre chose.
- **FR-005** — Module **pur** (`limitation-freshness.ts`) : extraction et verdict **sans** lecture de
  fichier, **sans** `process`, **sans** réseau ; l'appelant injecte le résolveur `feature → fichiers
  suivis`. Même patron que `evidence-index.ts` (feature 017).
- **FR-006** — La chaîne de livraison est **nommée par écrit** et **rattachée aux chantiers qui la
  portent**, sans que le catalogue exécutable contienne une promesse non construite.
  *Écrit puis mesuré :* l'entrée `dev-delivery` en `PLANNED` a été ajoutée, et elle **rentre en conflit
  réel** avec l'invariant de la feature 022 (`catalogue.test.ts:224` : « aucun moteur `PLANNED` dans le
  catalogue exécutable », parce que `resolveForExecution()` bloquerait une entrée fantôme) et avec quatre
  compteurs de population. Retirer la garde pour faire passer le compte était **interdit** (FR-010).
  Résultat — décision **D-6** : registre **`src/lib/catalogue/gaps.ts`**, non exécutable, testé (**5** tests),
  avec ses absences **mesurées sur disque** ; `ENGINES` reste à **29** et à **zéro** `PLANNED`.
- **FR-007** — Le nombre d'entrées est **tenu par les tests existants** (`catalogue.test.ts`,
  `runtime/catalogue/route.test.ts`) : il reste **29**, et c'est **le garde 022 qui l'impose** — non pas
  parce qu'on a décrété le compte, mais parce qu'on a **laissé la garde gagner** le conflit.
- **FR-008** — Un **rapport d'audit daté** est écrit (`specs/041-audit-catalogue-moteurs/rapport-audit.md`)
  : tableau par moteur (statuts déclarés, classe de preuve, fraîcheur des limitations), dénominateurs
  **rejoués**, et ce que l'audit **ne peut pas** dire.
- **FR-009** — **Aucun statut n'est relevé par confort.** Une **baisse** est un résultat acceptable ; une
  montée exige la preuve **rejouée** avec log. Cette unité ne monte **rien** et ne baisse **rien** : elle
  dit **pourquoi** (mesure 5).
- **FR-010** — Aucune régression : socle `vitest`, `tsc`, `eslint`, `next build`, `audit-catalogue-evidence`
  rejoués, gardes **non affaiblies**.

## 3. Décisions

- **D-1** La garde porte sur la **fraîcheur des limitations**, pas sur leur **style**. Elle ne juge que
  les affirmations vérifiables (committment) et laisse la prose technique tranquille.
- **D-2** Le critère de fraîcheur est **git**, pas le registre ni la mémoire : `git ls-files` sur le
  dossier `specs/NNN-*`. Un fichier suivi est un fait ; une phrase du 31/10 est une opinion datée.
- **D-3** La forme de correction est **« committé par `35635f6`, non poussé »** : on écrit les **deux**
  états, jamais l'un en cachant l'autre (FR-002).
- **D-4** *(écrite le 31/10 à l'admission, **remplacée par D-6** le 03/11 après mesure)* — le projet
  d'entrée `dev-delivery` en `PLANNED` dans `ENGINES` est **abandonné** : il entrait en contradiction avec
  un invariant instauré par une unité close, et le résoudre passait par l'affaiblissement de la garde.
- **D-5** Le signal « SCAFFOLDED alors qu'une preuve existe » sur `#20` est **consigné, pas corrigé** :
  le texte de l'entrée explique déjà le refus d'héritage (D9). Corriger eût été monter un statut.
- **D-6** — **Séparer le catalogue exécutable du registre des écarts.** `ENGINES` décrit ce qui **tourne**
  (et la feature 022 l'y oblige) ; `gaps.ts` décrit ce qui est **promis et non construit**, avec pour chaque
  écart : les briques d'appui (qui doivent exister dans `ENGINES`), les absences **mesurées**, les chantiers
  porteurs, la date de mesure et l'unité d'ouverture. Un gap **n'est pas** un moteur : il ne peut être
  résolu pour exécution, et un test l'interdit.

## 4. Hors périmètre (dit, pas tu)

Aucune implémentation de moteur ; aucun changement de `validationStatus` ; aucune migration ; aucune
route nouvelle ; aucune E2E (**C-120 engage 0 E2E**) ; aucun `npm install` ; **aucun commit, aucun push**
(principe VII).

## 5. Critères de succès

- **SC-001** : `grep` des allégations de committment dans `engines.ts` → **0** phrase affirmant
  « non committé / arbre de travail » sur un feature **suivi par git**.
- **SC-002** : la nouvelle garde **rougit** sur une limitation injectée fausse (rougeur **jouée**, log).
- **SC-003** : rapport d'audit daté, avec les **dénominateurs rejoués avant/après** — qui ne bougent **pas**
  (`29` moteurs, `174` preuves, `160` chemins exacts, `0` violation), parce que la correction porte sur les
  **limitations**, pas sur les preuves — et la colonne qui bouge : **limitations périmées `15` → `0`**.
- **SC-004** : socle `vitest` **0 échec**, `audit-catalogue-evidence` **0 violation**, `tsc`/`eslint`/
  `next build` **EXIT 0**.
- **SC-005** : `D-FK-07` **radié avec preuve** au registre, et la radiation écrit **ce qu'elle ne
  prétend pas**.
