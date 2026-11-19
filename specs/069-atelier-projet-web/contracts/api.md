# Contracts — specs/069 Atelier

Toutes les routes suivent l'enveloppe `runGuarded` (`{ok, data}` /
`{ok:false, error:{code,message}}`), session + scope `atelier:read` /
`atelier:write` (nouvelles portées, migration 0050), isolation
(tenant, principal).

## `POST /api/atelier/projects`
Body: `{ name, brief }` → `{ project }` (stage=`brief`, étape `specify`
créée `pending`). `atelier:write`.

## `GET /api/atelier/projects` → `{ projects[] }` (resume stage, étape
courante, nb docs/fichiers). `atelier:read`.

## `GET /api/atelier/projects/[id]` → `{ project, steps[], docs[],
files[] }` (arborescence complète). `atelier:read`.

## `POST /api/atelier/projects/[id]/steps/[key]/run`
Lance/avance une étape (transition atomique). Effet de bord LLM →
réponse synchrone bornée ; les étapes longues restent `running` et
sont drainées par un worker borné (patron extract-worker). `atelier:write`.

## `GET /api/atelier/projects/[id]/docs/[path]` → `{ doc }` (markdown).
## `PUT /api/atelier/projects/[id]/docs/[path]` `{ body }` → édition
humaine (version++, generated_by=`user`). `atelier:write`.
## `POST /api/atelier/projects/[id]/docs/[path]/regen` → régénère
(version++). `atelier:write`.

## `GET /api/atelier/projects/[id]/pdf?path=docs/cdc.md` → `application/pdf`
(rendu Playwright template Kelyos). `atelier:read`.

## `GET /api/atelier/projects/[id]/deliver` → `{ zipUrl }` (bundle)
## `POST /api/atelier/projects/[id]/deliver` `{ githubRepo }` →
proposition #09 (`atelier.deliver.push`) → apply route séparée
`/api/atelier/projects/[id]/deliver/apply` `{ approvalId }` — push
réel uniquement après consommation unique. `atelier:write`.

## Voix — intentions `atelier.*` (catalog-voice)

| Intent | Effet | #09 |
|---|---|---|
| `atelier.status` | briefing projet courant | non |
| `atelier.list` | liste projets | non |
| `atelier.step.run` | lance une étape | oui si `generate|deliver` |
| `atelier.doc.gen` | régénère un document | oui |
| `atelier.pdf` | export PDF d'un doc | non |
| `atelier.deliver` | prépare livraison | oui (push) |

Dispatch : `src/lib/voice/catalog-voice.ts` + route voix existante ;
propositions #09 via le même patron que `voicestudio/proposals`.
