# Tasks: 072 — Catalogue d'actions exécutables & couverture du dock à la voix

**Input**: Design documents from `/specs/072-actions-dock-catalogue-vocal/`
**Prerequisites**: plan.md, spec.md, research.md (R-1..R-8), data-model.md, contracts/catalogue-vocal.md, quickstart.md

**Organization** : phases par groupes de FR, ordre de déblocage —
R-1/R-3 (unification + couverture) d'abord, puis ambiguïté, audit,
intégration, portes.

## Phase 1 — Setup

- [x] T001 Vérifier l'absence de hooks `.specify/extensions.yml` et créer `specs/072-actions-dock-catalogue-vocal/tasks.md` (ce fichier)

## Phase 2 — Registre unifié (FR-004, R-1/R-3) — bloquant

**But** : `APP_ACTIONS` = source unique ; `atelier.*` migré dedans ;
apps notes/files/workspaces/diagrammes/maquettes couvertes.
**Test indépendant** : `npx vitest run src/lib/apps/actions.test.ts src/lib/voice/catalog-voice.test.ts`

- [x] T002 Étendre `VoiceAppAction` dans `src/lib/apps/actions.ts` : `channel?: "api" | "atelier-voice"` (défaut api) + `query?: Record<string,string>` — data-model.md
- [x] T003 Ajouter les actions api : `workspace.list` (GET /api/projects), `project.create` (POST /api/projects {name}), `note.list`/`files.list`/`diagram.list`/`mockup.list` (GET /api/artifacts + query kind), `note.create`/`file.write` (POST /api/artifacts {kind,name,content}) — kinds réels vérifiés (`note|file|diagramme|maquette`)
- [x] T004 Migrer les 6 `atelier.*` dans `APP_ACTIONS` : reads → `channel:"atelier-voice"`, `path:"/api/atelier/voice"`, `app:"production"` ; writes → `path:"/api/atelier/voice/apply"` — conservation params/summary existants
- [x] T005 Mettre à jour `catalog-voice.ts` : supprimer `ATELIER_VOICE_TOOLS`, dériver 100% des applications depuis `APP_ACTIONS` ; ajouter intent local `catalog.describe` (family systeme, param `app` optionnel max 64)
- [x] T006 Tests garde : tout intent applications du catalogue ∈ APP_ACTIONS ; zéro `atelier.*`/`app.*` en dur hors bloc déclaré ; write ⇒ governed, read ⇒ local — `catalog-voice.test.ts`

## Phase 3 — Ambiguïté conversationnelle (FR-005, R-4)

**But** : « coab » → clarification avec noms réels → « le deuxième » résout.
**Test indépendant** : `npx vitest run src/lib/voice/ambiguity.test.ts`

- [x] T007 [P] Implémenter `src/lib/voice/ambiguity.ts` : `resolveAmbiguity(candidates, utterance)` → resolved/clarify/none — règles data-model.md (premier, exact casse+diacritiques, partiel unique)
- [x] T008 [P] Écrire `ambiguity.test.ts` : cas « coab »/« coab2 », « le premier », aucun match, liste vide, un seul candidat

## Phase 4 — Catalogue consultable + audit (FR-001/007, R-6/R-7)

**But** : « que sais-tu faire ? » répondu du réel ; audit généré sans dérive.
**Test indépendant** : `npx tsx scripts/audit-voice-catalog.ts --check` exit 0

- [x] T009 [P] Implémenter `src/lib/voice/catalog-audit.ts` : `APP_NOT_APPLICABLE` (code, terminal — motivations R-3), `describeAppActions`, `catalogSummary`, `catalogAuditRows` — purs
- [x] T010 [P] Écrire `catalog-audit.test.ts` : description alignée registre, NOT_APPLICABLE couvre apps sans action, summary comptage réel
- [x] T011 Créer `scripts/audit-voice-catalog.ts` : émet `docs/catalogue-actions-vocal.md` depuis APPS+APP_ACTIONS+VOICE_CATALOGUE ; `--check` vérifie routes existantes (fs) + couverture apps + doc à jour
- [x] T012 Exécuter le script → générer `docs/catalogue-actions-vocal.md` ; vérifier SC-001 (15 apps × actions, zéro écart non justifié)

## Phase 5 — Intégration VoicePanel (FR-005/006/007, R-2/R-5)

**But** : exécuteur unifié channel api|atelier-voice ; pendingClarification ;
accusés honnêtes ; catalog.describe local.
**Test indépendant** : `npx tsc --noEmit` + E2E voice-catalog

- [x] T013 Centraliser `executeAppAction(action, params)` dans VoicePanel : channel api → fetch method+path+query+params ; channel atelier-voice → POST /api/atelier/voice (read) ou proposition #09 → /api/atelier/voice/apply (write) — retour `ActionOutcome` borné (detail ≤120 car.)
- [x] T014 `pendingClarification` state (60 s) : début de handleUserTranscript → resolveAmbiguity avant pipeline ; resolved → rejoue intent slot rempli ; expiration → « je laisse tomber »
- [x] T015 Ambiguïté serveur : parse « plusieurs projets »/liste de candidats dans la réponse d'erreur → populate pendingClarification avec noms réels ; oraliser raison nommée (route-down/scope/denied/ambiguity) via oralizeForSpeech — FR-006
- [x] T016 Handler `catalog.describe` : réponse locale immédiate depuis catalog-audit (app ou global), zéro réseau — SC-005

## Phase 6 — Portes (SC-001..006)

- [x] T017 Sonde live `scripts/check-voice-catalog.ts` : actions listées, note.create→#09, ambiguïté→clarification, catalog.describe — serveur dev requis
- [x] T018 E2E `e2e/voice-catalog.spec.ts` : SC-002 notes/files, SC-003 #09 oui/non, SC-004 clarification, SC-005 catalogue ERP — ou équivalent mesurable. **Note analyze 04/12** : l'E2E prouve la proposition #09 affichée et « rien d'écrit sans oui » ; le chemin complet « oui »→exécution réelle + « non »→rien sur notes/files (SC-003 strict) reste **non mesuré** — cf. REGISTRE P100.
- [x] T019 Gates : `npx tsc --noEmit`, `npx eslint` 0 erreur, vitest voice+apps vert, audit --check exit 0
- [x] T020 Evidence AIDF + REGISTRE P100 → EN COURS/LIVRÉE + commit

## Phase 7 — Polish / reporté

- [x] T021 [P] Préfixes parole→action par app manquants (ex. « montre mes fichiers »→files.list, « liste mes notes »→note.list) dans intent-router si non couverts — vérifier couverture lexicale 071
- [x] T022 Vérifier que `dev.*` sous `app:"production"` est documenté dans l'audit (app Dev dock = alias UI) — pas de migration d'app dans cette spec
