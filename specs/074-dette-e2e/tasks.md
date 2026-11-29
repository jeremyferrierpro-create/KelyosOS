# Tasks — specs/074-dette-e2e

- [x] T001 Inventorier les échecs E2E et classifier (périmée / bug / env / non-gate)
- [x] T002 `specs/074-dette-e2e/spec.md` + `plan.md` + registre (P102)
- [x] T003 Calque E2E dock : portail `<body>` + position `right:8/top:40` + boutons 28 px (Dock.tsx)
- [x] T004 `dockcheck.spec.ts` : sélecteur `data-testid='dock-space-wrap-*'`
- [x] T005 `mail-navigation.spec.ts` : 9 onglets, 6 groupes dock
- [x] T006 `lot23-catalogue-code.spec.ts` : surface 15 apps réelle + timeouts C1
- [x] T007 `production-hub.spec.ts` : test voix réécrit (saisie écrite → `data-win-app`)
- [x] T008 `settings-pricing.spec.ts` : onglet `tarifaire` + `test.setTimeout(90_000)`
- [x] T009 `ux-startup-boot.spec.ts` : textes courants (« System Integrity POST », dock 6 espaces)
- [x] T010 `atelier-schema.spec.ts` : refus nommé non filtré + sous-ensembles mesurés
- [x] T011 `VoicePanel.tsx` : gating `voice:read`/`voice:write` sur status+greeting
- [x] T012 `lot18-operator-core.spec.ts` : `describe.skip` motivé (surface retirée)
- [x] T013 `planner-ollama.spec.ts` : `KNOWN_REGISTRY` dérivé du registre réel
- [x] T014 `playwright.config.ts` : `testIgnore` sondes audit/voice-debug
- [x] T015 Nettoyage scripts temporaires de diagnostic (`scripts/tmp-*`)
- [x] T016 Rejouer le sous-ensemble corrigé complet (preuves par spec)
  - Série (`--workers=1`, 53 tests des 10 specs en échec) : **49 passés**,
    2 échecs résiduels corrigés depuis (cockpit boot-wait, p062-reception
    timeout+reload) → rejeu ciblé : cockpit **17/17**, p062-reception **3/3**,
    planner-ollama **4/4** (PL2 `llm-local` prouvé, PL3 `awaiting_approval`
    admis + regex admission resserrée), briefing **3/3**.
  - 2e passe complète (120 tests, 4 workers) : 92 passés / 8 échecs — tous
    des timeouts internes sous charge, verts en série → budgets relevés
    (timeout global 30 s→60 s, attentes dock/boot 60 s, sections cockpit
    45 s, contenu briefing 120 s, sondes `expect.poll`).
  - 3e passe complète (120 tests, 4 workers) : **107 passés / 2 échecs**
    (briefing intent — overlay n'attend que le retour du POST synchrone ;
    p062-reception R3 — alerte 409 >30 s sous charge) → budgets relevés
    (overlay 240 s, timeout test 420 s, alerte 45 s + timeout test 120 s)
    → rejeu ciblé **6/6 verts**.
  - 4e passe complète (120 tests, 4 workers) : **101 passés / 5 échecs** —
    encore des timeouts internes ALÉATOIRES (connectors, crm-relances,
    erp-installments, erp-services, p062-reception R2), tous verts en série.
    Mesure : à 4 workers la suite rend 2–8 flakes par passe — le dev server
    + Neon + Ollama saturent. `workers: 2` acté dans `playwright.config.ts`
    (assertions inchangées, seule la concurrence diminue) — hors périmètre
    « refactor workers » assumé en spec, ici c'est le correctif minimal.
    E17 cockpit : `test.sleep` borné à 60 s par l'outil → 2 sommeils
    enchaînés (~120 s de fenêtre running).
  - Correctifs specs : `cockpit-orchestrated` (attente boot réel ≥15 s),
    `p062-reception` (reload = second boot + timeouts test),
    `planner-ollama` (PL3 timeout 180 s, `awaiting_approval` état gouverné
    honnête, regex négative resserrée à l'admission), `briefing` (sonde
    historique + timeouts contenu/overlay), `atelier` (timeout liste
    projets), `playwright.config.ts` (timeout global 30 s→60 s justifié —
    le boot réel est ≥15 s + POST d'intégrité).
- [x] T017 Portes : `tsc --noEmit` 0 erreur ; vitest ciblé 40/40
  (`DockSpaces`, `os`, `briefing`) ; `next build` vert au T035 de 070.
- [x] T018 Suite Playwright complète de contrôle — **108 passés / 0 échec /
  1 flaky** (PL2 `llm-local` vert au retry — Ollama local sous charge),
  11 skipped (sondes conditionnelles), exit 0, `workers: 2`, 13,9 min.
  `tsc --noEmit` : 0 erreur après toutes les retouches.
