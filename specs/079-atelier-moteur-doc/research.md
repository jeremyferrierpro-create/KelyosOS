# Research — 079 Moteur documentaire multi-moteurs

Décisions tranchées par lecture du code (29/11/2026).

## R-1 — Le goulot n'est pas le nombre de tokens, c'est la passe unique

`callConverse` (`docs.ts:113`) : `numPredict: 4096`, `maxChars: MAX_DOC_CHARS=60_000`, timeout `min(planTimeoutMs*4, 240s)`. Un CDC « 50-100 p. A4 » (40-80k car.) **tient** dans 60k car. — mais une seule passe produit un document superficiel. La spec exige des **passes** (squelette → sections → cohérence), pas une chaîne plus longue. Le découpage est la bonne réponse, pas l'augmentation de borne.

## R-2 — Sections persistées en `docs/.engine/` (artefacts internes)

Sections et squelette = documents `prd_docs` à paths réservés
`docs/.engine/cdc/*.md` :
- reprise après `blocked`/`failed` à la section près (FR-011) ;
- audit trail réel (chaque passe = un artefact versionné) ;
- le ZIP (082) et `listDocs` UI filtrent `.engine/` — hidden par préfixe.

Le squelette = plan de sections **déclaratif** (`doc-sections.ts`),
pas généré par LLM : la structure est une donnée, pas une création.

## R-3 — Assemblage déterministe, jamais par LLM

`assembleDoc(sections[])` = concaténation triée + titre + TOC
générée — du code, pas du modèle. La **relecture de cohérence** est
un appel LLM borné qui reçoit le plan + extraits (pas le doc entier)
et produit une **liste d'écarts** — persistée dans `verification.md`
(section « écarts moteur doc »), jamais de correction silencieuse.

## R-4 — 11 documents canoniens : `REGENERABLE_DOCS` est déjà la liste

`docs.ts:466` déclare déjà les 11 chemins canoniques (cdc, spec,
planning, architecture, devis, tasks, mcd-mld, schema-sql,
mentions-legales, README, verification). Le chantier **ne crée pas**
une seconde liste : `CANONICAL_DOCS` = `Object.keys(REGENERABLE_DOCS)`
exporté ; `generateVerificationReport` étend `expected` de 4 → 11
entrées (présence + non-vacuité + secret-scan + bornes) et ajoute les
écarts de relecture moteur.

## R-5 — Catalogue de skills : données zod, pas le catalogue AIDF runtime

`/api/skills` indexe les skills AIDF d'exécution (.aidf/.qoder) — ce
n'est PAS le bon format pour des règles rédactionnelles injectées
dans un prompt. Le catalogue doc = `skills-catalog.ts` : entrées
`{ id, family: "redaction"|"gabarit"|"metier", title, body≤2000,
applicability: docPaths[] }` validées par zod, versionnées dans le
dépôt (provenance = le fichier lui-même). FR-003 « y compris les
données ui-ux » : les entrées ui-ux arriveront avec 080 — le format
les accueille sans refonte (`family:"ui-ux"`).

## R-6 — Budgets : `DocBudget` par appel, jamais par document

Chaque appel LLM = `{ maxChars, numPredict, timeoutMs }` issu de
`doc-budget.ts` (table par famille : `cdc-section`, `cdc-skeleton`,
`doc-standard`, `relecture`). dépassement de **taille de sortie** →
la section est refusée (`outputRejected`) ; dépassement de **nombre
d'appels** (plan de sections > maxSections=24) → `blocked` avant
dépense. Le tout est journalisé dans `docs/.engine/cdc/run.json`
(ou métadata provenance du doc assemblé).

## R-7 — Rôle modèle « doc » dans planner config

`modelForRole("converse")` existe ; ajouter le rôle `"doc"` dans
`planner/config.ts` (défaut = converse si absent — le choix par
famille viendra avec 080/081 ; ici on pose le point d'extension sans
changer le comportement par défaut). Indisponible → `KernelError`
nommé (existant), jamais de repli silencieux.

## R-8 — Pas de nouvelle route, pas de migration

`runStep` handlers existants appellent les mêmes exports ;
`/regen` réutilise `REGENERABLE_DOCS`. Une seule fonction change de
comportement en profondeur : `generateCdc` (et les docs « plan »
lourds si budget le permet — sinon elles restent mono-passe, la
spec n'exige le multi-pass que pour le CDC ; les autres docs gagnent
quand même catalogue skills + vérification 11 docs).
