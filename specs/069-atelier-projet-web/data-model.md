# Data Model — specs/069 Atelier

Toutes les tables portent `(tenant_id, principal_id)` et sont filtrées
en clause WHERE (constitution III). Migration `0050_atelier_projects.sql`.

## `prd_projects` — un projet client

| Champ | Type | Règle |
|---|---|---|
| id | uuid PK | defaultRandom |
| tenant_id, principal_id | uuid NOT NULL | isolation |
| name | varchar(120) NOT NULL | nom du projet = nom du dossier/GitHub |
| slug | varchar(140) NOT NULL | dérivé, unique par (tenant,principal) |
| brief | jsonb NOT NULL | mini-CDC validé zod (idée, domaine, style, couleurs, objectif) |
| stack | varchar(60) NOT NULL DEFAULT 'nextjs-ts-tailwind' | stack choisie/justifiée |
| stage | varchar(30) NOT NULL DEFAULT 'brief' | étape courante du pipeline |
| created_at, updated_at | timestamptz | — |
| delivered_at | timestamptz NULL | posé à la livraison ZIP+GitHub |

## `prd_project_steps` — une étape du pipeline

| Champ | Type | Règle |
|---|---|---|
| id | uuid PK | — |
| project_id | uuid FK → prd_projects CASCADE | — |
| tenant_id, principal_id | uuid NOT NULL | isolation |
| key | varchar(30) NOT NULL | `specify|plan|tasks|generate|verify|deliver` |
| state | varchar(20) NOT NULL DEFAULT 'pending' | `pending|running|done|blocked|failed` |
| artifact_ref | varchar(200) NULL | doc/artefact produit |
| attempts | integer NOT NULL DEFAULT 0 | compteur |
| blocked_reason | varchar(300) NULL | code machine (ex. `stale_step_at_restart`) |
| started_at, finished_at | timestamptz NULL | — |

**Contrainte** : une seule étape `running` par projet (index unique
partiel `WHERE state='running'`). Transition = `UPDATE ... WHERE
state IN ('pending','blocked') AND project_id=? RETURNING` (atomique).

## `prd_project_docs` — documents markdown

| Champ | Type | Règle |
|---|---|---|
| id | uuid PK | — |
| project_id | uuid FK CASCADE | — |
| tenant_id, principal_id | uuid NOT NULL | — |
| path | varchar(200) NOT NULL | `docs/cdc.md`, `docs/planning.md`, … |
| title | varchar(160) NOT NULL | — |
| body | text NOT NULL | markdown source de vérité |
| generated_by | varchar(40) NOT NULL | `llm:converse`, `template`, `user` |
| provenance | jsonb NOT NULL | `{model, stage, at, promptHash?}` |
| version | integer NOT NULL DEFAULT 1 | incrément à chaque régénération |
| updated_at | timestamptz | — |

Unique `(project_id, path)`.

## `prd_project_files` — fichiers de code générés

| Champ | Type | Règle |
|---|---|---|
| id | uuid PK | — |
| project_id | uuid FK CASCADE | — |
| tenant_id, principal_id | uuid NOT NULL | — |
| path | varchar(300) NOT NULL | `src/app/page.tsx`, `drizzle/0001_init.sql`, … |
| content | text NOT NULL | jamais de secret (garde à l'écriture) |
| generated_by | varchar(40) NOT NULL | `scaffold`, `llm:converse` |
| created_at | timestamptz | — |

Unique `(project_id, path)`.

## États du pipeline (transitions)

```
pending → running → done
running → blocked (stale_step_at_restart / #09 requis)
blocked → running (reprise = décision humaine)
running → failed (erreur fatale, retry manuel borné)
done = terminal pour l'étape ; stage projet = max(étapes done)
```

## Validation zod (brief)

`{ idea: string(20..2000), domain: string(2..80), style: string(2..80),
colors: string(2..120), goal: string(20..2000), constraints?: string(0..1000) }`
