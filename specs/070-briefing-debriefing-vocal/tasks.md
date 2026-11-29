# Tasks: Briefing & débriefing vocaux de direction

**Input**: Design documents from `/specs/070-briefing-debriefing-vocal/`
**Prerequisites**: plan.md, spec.md, research.md, data-model.md, contracts/voice-briefings.md

**Tests**: inclus — la constitution (principe V) impose les portes ; chaque
phase livre ses unitaires vitest avant de passer à la suivante.

**Organisation** : le spec n'a pas de user stories formelles ; les phases
suivent les FR par valeur décroissante : moteur+briefing auto (FR-001/003/006/007),
fenêtre+PDF (FR-004/005/008), débriefing+voix (FR-002/009) puis polish.

## Phase 1: Setup

- [x] T001 Écrire la migration `drizzle/0051_voice_briefings.sql` + `drizzle/meta` selon `specs/070-briefing-debriefing-vocal/data-model.md` (table `voice_briefings`, index partiel `voice_briefings_auto_dedup` `UNIQUE (tenant_id,principal_id,kind,local_date) WHERE trigger='auto'`, CHECKs kind/trigger/status)
- [x] T002 Déclarer `voiceBriefings` dans `src/lib/db/schema.ts` (colonnes exactes du data-model, FK `kernel_tenants`/`kernel_principals`, index drizzle correspondants)

## Phase 2: Foundational (bloquant)

- [x] T003 [P] Créer `src/lib/kernel/governed-route.ts` : déplacer `callGovernedRoute` + `governedFetch` depuis `src/lib/routines/runner.ts` (export identique, `SELF_URL`/`SESSION_TTL_MS` conservés)
- [x] T004 [P] Mettre à jour `src/lib/routines/runner.ts` pour importer depuis `governed-route.ts` (aucun changement de comportement)
- [x] T005 Créer `src/lib/briefing/types.ts` : `BriefingKind`, `BriefingTrigger`, `BriefingStatus`, `SourceReport`, `BriefingSection`, `BriefingRecord`, bornes (`MAX_FACTS_CHARS`, `MAX_SECTIONS=8`, `MAX_BRIEF_CHARS`)
- [x] T006 Créer `src/lib/briefing/store.ts` : `insertBriefing` (gère `version` = max+1 pour manual/routine, `1` pour auto), `getToday(kind)`, `getById`, `listRange(from,to,kind)`, `markGenerating/markReady/markFailed`, dédup auto par contrainte SQL (catch `23505` → retourner l'existant)
- [x] T007 [P] Tests unitaires store/mock : `src/lib/briefing/store.test.ts` — dédup auto, versioning, isolation tenant (mock drizzle)

**Checkpoint** : fondation prête — aucune route ne répond encore.

## Phase 3: US1 — Briefing matinal automatique (P1, MVP)

**Goal** : premier lancement du jour → briefing multi-sources énoncé une fois,
persisté, redemandable.

**Independent Test** : `POST /api/voice/briefings` produit un artefact `ready`
avec sections par source ; second POST auto → 409.

- [x] T008 [US1] Créer `src/lib/briefing/sources.ts` : `collectBriefingFacts(identity, kind)` → `SourceReport[]` + `facts` — sources `mail.list` (limit 10), `calendar.list`, `crm.pipeline.summary`, `erp.finance.summary`, `notif.list`, `GET /api/atelier/projects` ; pour `debriefing` ajouter runs routines du jour + approbations pendantes ; chaque source `{ok,data|error}` jamais d'exception (research R-3)
- [x] T009 [P] [US1] Tests `src/lib/briefing/sources.test.ts` — source en échec → `ok:false` nommé, jamais de throw
- [x] T010 [US1] Créer `src/lib/briefing/compose.ts` : `composeBriefing(kind, facts, sources)` → appels `converse` par famille (mails+notifs / agenda / agence / atelier) en `Promise.all` + appel d'assemblage ; prompts anti-invention (cite uniquement les faits fournis, sections vides = « aucune donnée ») ; **aucune mémoire #05/#68 injectée** ; sortie zod + `findSecretLike` + bornes (research R-4)
- [x] T011 [P] [US1] Tests `src/lib/briefing/compose.test.ts` — provider mocké : sections ordonnées, spoken ≤ borne, source failed → section error, prompt ne contient aucun souvenir
- [x] T012 [US1] Créer `src/lib/briefing/service.ts` : `getOrCreateBriefing({kind,force,trigger,identity})` (auto→contrainte dédup, manual→version+1, routine→version+1), `getToday`, `listHistory`, `getRecord`, `composeOnly` (wrapper sans persistance pour l'ancienne route) ; statut `generating`→`ready`/`failed` avec `error` borné
- [x] T013 [US1] Routes `src/app/api/voice/briefings/route.ts` : `GET` (historique `?from&to&kind`, ≤62 j/≤100) + `POST` (`{kind,force?}` → trigger auto|manual ; `voice:write`, `runGuarded`) ; `src/app/api/voice/briefings/today/route.ts` (`GET ?kind`, `voice:read`) ; `src/app/api/voice/briefings/[id]/route.ts` (`GET` détail, 404 cross-tenant)
- [x] T014 [US1] Tests routes `src/app/api/voice/briefings/*.test.ts` — contrat : 409 sur doublon auto, 404 cross-tenant, bornes body, `force` → version+1
- [x] T015 [US1] Modifier `src/app/api/voice/briefing/route.ts` : wrapper → `service.composeOnly`/`getOrCreateBriefing` (compat `{text}`)
- [x] T016 [US1] Modifier `src/lib/routines/runner.ts` : `composeBriefingText` délègue au service (même signature de retour `{text,error}`) ; `runBriefingRoutine` utilise `getOrCreateBriefing(trigger:"routine")` + notifie `spoken` (SC-007)
- [x] T017 [US1] Modifier `src/components/os/VoicePanel.tsx` : remplacer le bloc `greetedRef`/`GET /api/voice/briefing` (l. ~1496-1508) par : `GET /api/voice/briefings/today?kind=briefing` → si `null` → `POST {kind:"briefing"}` → `speakLocal(spoken)` ; garder la non-régression (fetch fail → silence)
- [x] T018 [US1] Tests `src/lib/briefing/service.test.ts` — orchestration : auto dedup, failed LLM → statut failed + spoken vide, routine trigger

**Checkpoint** : briefing auto 1×/jour prouvé en unitaire + route.

## Phase 4: US2 — Fenêtre overlay, historique, PDF (P2)

**Goal** : le briefing reste lisible après l'énonciation ; historique par
jour ; export PDF A4.

**Independent Test** : overlay affiche les sections persistées ; bouton
PDF télécharge un `%PDF` valide.

- [x] T019 [US2] Créer `src/store/useBriefing.ts` (zustand) : `open`, `currentId`, `setOpen`, `setCurrent`, `refresh()`
- [x] T020 [P] [US2] Créer `src/components/os/BriefingOverlay.tsx` : overlay fixed (pas d'`AppId`), sections `title`+`text`, badge sources ok/ko, liste historique (GET `?from&to`), bouton « Exporter PDF », fermeture ; `data-testid="briefing-overlay"`
- [x] T021 [US2] Monter `BriefingOverlay` dans le shell bureau (`src/components/os/Desktop.tsx` ou équivalent montage VoicePanel) + icône « Briefing » dans `MenuBar.tsx`/`VoiceControls.tsx` → `setOpen(true)` + charge `today`
- [x] T022 [US2] `VoicePanel.tsx` : après `speakLocal` du briefing auto → `useBriefing.setOpen(true)+setCurrent(id)` ; intent « refais le briefing » → `POST force:true` → speak + overlay (étendre le mapping regex existant l. ~988)
- [x] T023 [US2] Créer `src/lib/briefing/pdf.ts` : patron `src/lib/atelier/pdf.ts` — markdown→HTML sûr→`page.pdf()` A4, gabarit KelyOS, cache LRU 20, body = sections + « Sources consultées » ; `renderBriefingPdf(record)`
- [x] T024 [US2] Route `src/app/api/voice/briefings/[id]/pdf/route.ts` : `GET` → `application/pdf` + `Content-Disposition`, 404 cross-tenant, 503 Chromium absent
- [x] T025 [P] [US2] Tests `src/lib/briefing/pdf.test.ts` (gabarit HTML pur) + test overlay (render sections, bouton PDF)

**Checkpoint** : US1+US2 — briefing énoncé, affiché, historisé, PDF.

## Phase 5: US3 — Débriefing + intents vocaux (P3)

**Goal** : débriefing auto après heure de coupure ; briefing/débriefing
pilotables à la voix.

**Independent Test** : `kind=debriefing` produit un bilan du jour ;
« refais le briefing » et « fais le débriefing » déclenchent les intents.

- [x] T026 [US3] `sources.ts` : compléter les faits `debriefing` — runs `voice_routine_runs` du jour, approbations #09 tranchées du jour, missions du jour (via routes/store existants, tenant-scopé)
- [x] T027 [US3] `compose.ts` : prompt débriefing (« bilan de la journée : faits de la journée, points à reporter ») distinct du briefing — même garde anti-invention
- [x] T028 [US3] `service.ts`/`settings` : lire `voice.briefing_evening_cutoff` (défaut `"18:00"`, validation HH:MM) — helper `getEveningCutoff()`
- [x] T029 [US3] `VoicePanel.tsx` : au montage, si `now >= cutoff` et `GET today?kind=debriefing` → `null` → `POST {kind:"debriefing"}` → speak + overlay ; briefing prioritaire si les deux manquent (research R-5)
- [x] T030 [US3] Intents `catalog-voice.ts` + `actions.ts` : `briefing.read` (local, params `kind?`) et `briefing.generate` (local, `kind?`) — handlers dans `VoicePanel.tsx`/`app-actions.ts` : read → speak+overlay ; generate → POST force → speak+overlay
- [x] T031 [P] [US3] Tests intents : `briefing.read`/`generate` routés, `kind` validé, overlay ouvert

**Checkpoint** : les 3 FR de déclenchement couverts.

## Phase 6: Polish & portes

- [x] T032 Ajouter `scripts/check-briefing-live.ts` (sonde quickstart §3 : today→POST→409→force→history→pdf→wrapper→routine→isolation) — rejouable, résidu 0
- [x] T033 E2E Playwright `e2e/briefing.spec.ts` : montage → overlay + pas de doublon au reload + intent « refais le briefing » (spec 070 SC-001/002/004) — **3/3 verts** (montage→overlay auto, reload sans doublon `auto`, saisie écrite « refais le briefing » → version `manual`)
- [x] T034 Mettre à jour `specs/070-briefing-debriefing-vocal/quickstart.md` si écarts constatés + `specs/REGISTRE.md` ligne P098
- [x] T035 Portes complètes : `tsc --noEmit` · `vitest run` · `playwright test` · `race-atomicity.mjs` · `next build` — résultats consignés (statuts PROVEN/…)
  - `tsc --noEmit` : **0 erreur**
  - `vitest run` : **4056 passés / 0 échoué** (346 fichiers) — gardes de surface apps resynchronisées sur `dev` (062), provenance journal `0050`/`0051` inscrite, timeout test vision réel (modèle VL installé)
  - `race-atomicity.mjs` : **9/9 PASS**
  - `next build` : **OK** (6 min, warnings NFT pré-existants `workspace-tools`)
  - `playwright test` : `e2e/briefing.spec.ts` **3/3** ; cluster missions (cockpit/lot16/17/18/20) vert après semis `seed-demo-atelier` ; ~16 échecs **pré-existants** classés (specs périmées : `assistant`/`agents` retirés, testids `voice-trigger` absents, compte d'onglets Mail, sélecteur dock renommé ; env : llama-server down, `test.run` sans node_modules dans l'atelier démo, audits 5 min)

---

## Dependencies & Execution Order

- Phase 1 → Phase 2 (fondation) → Phase 3 (US1) → Phase 4 (US2) → Phase 5 (US3) → Phase 6.
- US2 dépend de US1 (overlay lit les artefacts) ; US3 dépend de US1 (même service) mais pas d'US2 (intents peuvent ouvrir l'overlay déjà montée).
- T003/T004 (extraction helper) peuvent se faire en parallèle de T001/T002.
- T008/T009, T010/T011, T019/T020/T025, T030/T031 sont parallélisables (fichiers distincts).

## Parallel Example — Phase 3

```text
Task: "Tests sources.test.ts" ∥ "Tests compose.test.ts" (fichiers distincts)
Puis : sources.ts → compose.ts → service.ts → routes → VoicePanel → runner
```

## Implementation Strategy

1. T001–T007 : migration + types + store (socle).
2. T008–T018 : moteur + routes + déclencheur auto (MVP = briefing parlé 1×/jour).
3. T019–T025 : overlay + PDF (valeur lecture).
4. T026–T031 : débriefing + voix.
5. T032–T035 : preuves live + E2E + portes.
