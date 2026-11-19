# Quickstart — specs/069 Atelier

## Prérequis

- Serveur dev `:3777` + Neon (`DATABASE_URL`) + Ollama (768) — comme
  toute preuve live du dépôt.
- Migration `0050_atelier_projects.sql` appliquée (`node
  scripts/apply-0050.mjs`).

## Scénarios de validation (chacun = un script `check-atelier-*.ts`)

### V1 — Brief → CDC (SC-001)
```
POST /api/atelier/projects { name:"Site vitrine Coiffure", brief:{...} }
POST /api/atelier/projects/[id]/steps/specify/run
GET  /api/atelier/projects/[id]/docs/docs/cdc.md
```
Attendu : CDC markdown complet (vision, périmètre, fonctionnalités,
charte avec les couleurs du brief, critères d'acceptation),
`generated_by=llm:converse`, provenance présente. < 5 min.

### V2 — Pipeline + reprise (SC-002)
Créer un projet, lancer `plan`, redémarrer le serveur pendant
l'étape → au boot, l'étape `running` passe `blocked`
(`stale_step_at_restart`), JAMAIS rejouée ; reprise = décision #09.

### V3 — PDF (SC-003)
`GET /api/atelier/projects/[id]/pdf?path=docs/cdc.md` → PDF avec
logo Kelyos, couleurs du brief, mentions légales en pied de page.

### V4 — Livraison (SC-004)
`GET .../deliver` → ZIP (docs/*.md + *.pdf + code/ + README) ;
`POST .../deliver { githubRepo }` → #09 → apply → push effectif.
Attendu : dépôt GitHub au nom du projet, jamais sans approbation.

### V5 — Voix (SC-005)
« Kelyos, où en est le projet X ? » → briefing ; « lance l'étape
plan » → proposition #09 → approbation → exécution.

### V6 — Isolation (SC-006)
Deux tenants : le projet de A est invisible pour B (404, pas 403).

## Commandes de vérification

```bash
npx tsc --noEmit
npx vitest run src/lib/atelier src/lib/voice
npx tsx scripts/check-atelier-live.ts   # V1..V6 en une passe
npx playwright test e2e/atelier.spec.ts # écran dock
```
