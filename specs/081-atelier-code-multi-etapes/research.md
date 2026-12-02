# Research — 081 Moteur de code multi-étapes

Décisions tranchées par lecture du code (02/12/2026).

## R-1 — Les sous-étapes sont des LIGNES `prd_project_steps`, pas une FSM parallèle

`prd_project_steps.key` = `varchar(30)` : `generate.squelette` (19),
`generate.interface` (18) tiennent. La table a déjà `state`,
`artifact_ref`, `blocked_reason`, `attempts`, timestamps — tout ce que
FR-002/SC-003 exigent. `transitionStep` est typé `key: StepKey` (union
des 6) → on ajoute `ensureSubStep`/`transitionSubStep` acceptant
`string` (la colonne est varchar, le type TS est la seule barrière).
Les 6 lignes canoniques sont créées à `createProject` ; les sous-étapes
s'insèrent à la demande (`ON CONFLICT DO NOTHING` sur (project,key) —
contrainte à vérifier à l'implémentation ; sinon select-puis-insert).

## R-2 — Ordre et contenu des 6 familles (mesuré dans generate.ts/scaffold.ts)

Aujourd'hui `generateProjectFiles` enchaîne déjà : plan-stack →
mcd-mld → schema-sql → contenu métier → scaffold+DDL+drizzle →
design-system (080). Le découpage FR-001 :

| Famille | Contenu actuel | Modèle |
|---|---|---|
| `squelette` | scaffoldFiles (package.json, configs, layout, globals, api health/lead) | `null` (templates) |
| `donnees` | drizzle/0001_init.sql + src/db/schema.ts | `null` |
| `metier` | api/lead, api/health, site-content.ts (LLM JSON déjà validé) | `converse` (contenu seul) |
| `interface` | page.tsx, SiteSections, ui/*, écrans CDC, layout | `null` (templates 080) |
| `tests` | **NOUVEAU** — fichiers de test minimaux générés | `null` |
| `readme` | README.md racine + docs/design-system.md | `null` |

Le LLM n'écrit jamais du code : `metier` réutilise `generateSiteContent`
(JSON zod existant) ; les routes métier restent des templates bornés.
`model` déclaré par famille même quand `null` — honnête (FR-003).

## R-3 — Reprise = skip des `done`, jamais de rejeu automatique

Sous-étape `done` → ignorée au re-run de `generate`. `pending`/`blocked`/
`failed` → (re)exécutée. `blocked` sur budget/modèle → la famille
suivante n'est PAS tentée (ordre strict), `generate` reste `failed`
avec `blocked_reason` nommant la sous-étape — même sémantique que la
FSM canonique, aucune régression PROVEN.

## R-4 — Budgets par famille (`code-budget.ts`, pur)

```ts
{ maxFiles, maxFileChars, maxLlmCalls, timeoutMs }
```
Bornes dures : `MAX_PROJECT_FILES=200`/`MAX_FILE_CHARS=20_000`
existants restent les plafonds absolus ; chaque famille a le sien
(ex. `interface` ≤ 30 fichiers, `tests` ≤ 6). Dépassement →
`KernelError` → sous-étape `blocked`/`failed` raison `budget_exceeded`.

## R-5 — Vérification structurelle déterministe (`code-check.ts`, pur)

Parse les fichiers `.ts/.tsx` produits :
- **imports relatifs** `./x`, `../x` → résout vers un fichier existant
  (`.ts/.tsx/index.ts`) ;
- **alias `@/`** → `src/` ;
- **imports de packages** (`react`, `next/*`) → whitelist
  (package.json deps) ;
- **routes** `src/app/**/page.tsx|route.ts` déclarées = fichiers
  présents ;
- **orphelins** : fichiers `src/**` jamais importés ET pas un point
  d'entrée (page/layout/route/globals/site-content) → listés.
Sortie : `{ ok, importsManquants[], packagesInconnus[], orphelins[] }`
→ section « Cohérence code » de `verification.md` (checks nommés,
mesurés — FR-005). Déterministe, testable sans LLM.

## R-6 — `tests` : gabarits minimaux honnêtes

Fichiers `src/**/*.test.ts` pour les modules purs générés
(schema dérivé, utilitaires) — gabarits Vitest déterministes, marqués
`generatedBy:"template"`. Pas de promesse de couverture : le README
dit « tests gabarits — à compléter ». Le `package.json` scaffold
n'a pas vitest : ajouter `vitest` en devDependency + script `test`
(cohérent avec ce qui est réellement testable dans le projet généré).

## R-07 — Provenance par sous-étape

`artifact_ref` de la ligne sous-étape = `files:N` (comme l'étape
canonique) ; chaque fichier porte déjà `generatedBy` ; le rapport
`docs/design-system.md` (080) + le futur `docs/code-pipeline.md`
(template) listent familles, artefacts, budgets consommés, date.
