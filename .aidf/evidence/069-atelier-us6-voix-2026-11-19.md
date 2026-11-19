# Evidence — specs/069 P097 · US6 (T044–T050) : voix `atelier.*` + actions exécutables — 19/11/2026

## Mesures jouées

- **`npx tsc --noEmit`** : EXIT 0.
- **`npx eslint`** sur les fichiers touchés : 0 erreur (2 warnings
  pré-existants dans VoicePanel, hors diff).
- **`npx vitest run src/lib/atelier src/lib/voice src/components/apps`** :
  **703 passed / 6 failed** — les 6 échecs sont les gardes de surface
  pré-existants de l'app `dev` non commitée (feature 062, documenté
  depuis US1) ; `voice.test.ts` nouveau : **8/8** (catalogue, lectures
  honnêtes, apply #09 complet, usage unique, empreinte params).
- **Preuve live SC-005** `npx tsx scripts/check-atelier-voice.ts` :
  **17 PASS / 0 FAIL** — catalogue fermé : 6 intentions `atelier.*`
  (3 `local` lectures, 3 `governed` écritures) ; `atelier.status`
  répond une phrase FAITE (« 1/6 étapes… plan (pending)… cdc.md ») ;
  `atelier.list`/`atelier.pdf` honnêtes ; écriture via route lecture
  → 400 ; `POST /api/voice/proposals {atelier.step.run, plan}` →
  #09 pending ; apply sans décision → 422 ; décision humaine → 200 ;
  **apply → `plan` réellement done en 31 s (LLM)** ; second apply →
  409 ; params différents → 422 (empreinte) ; status cross-tenant → 404.
- **E2E** `npx playwright test e2e/atelier.spec.ts` : **3/3 passed**
  (dock→Atelier→stepper ; CDC visible + bouton PDF avec href `/pdf?path=` ;
  Livraison checklist + ZIP + formulaire repo).
- **Audit T050** `npx tsx scripts/check-voice-coverage.ts` : **7/15
  apps couvertes** — écarts documentés : workspaces, code, terminal,
  files, notes, diagrammes, maquettes, dev sans intention dédiée
  (features ultérieures, hors périmètre 069).

## Décisions d'implémentation

- **`voice.ts`** : 3 lectures (`status`/`list`/`pdf`) exécutées par
  `POST /api/atelier/voice` (scope `atelier:read`, pas de #09 pour
  lire son propre projet) ; 3 écritures (`step.run`/`doc.gen`/
  `deliver`) `governed` dans le catalogue → proposition #09 via la
  route existante `/api/voice/proposals` → apply dédié
  `/api/atelier/voice/apply` qui recalcule `argsHash(intent, params)`,
  revérifie l'appartenance mission/outil, consomme une seule fois
  (CAS), exécute, puis `rememberActionFact` (`source=action`).
- **Résolution projet** : slot `project` = nom/slug (insensible à la
  casse, sous-chaîne) ou UUID ; ambiguïté → erreur nommant les
  candidats, jamais de choix deviné.
- **Honnêteté (T047)** : `atelier.status` énonce étape courante réelle,
  derniers docs, compteurs `done/total`, `delivered_at`, et chaque
  `blocked_reason` tel quel — rien d'inventé.
- **`atelier.pdf`** = lecture de disponibilité (doc + version +
  chemin), pas de rendu Playwright côté voix — la réponse reste
  parlée en <1 s.
- **`atelier.deliver`** = préparation du bundle (étape `deliver`
  pipeline) ; le push GitHub reste l'action `deliver/apply` dédiée —
  la voix ne contourne pas la garde #09 livraison.
- **VoicePanel** : branche locale `atelier.*` → POST `/api/atelier/voice` ;
  branche gouvernée → POST `/api/atelier/voice/apply` avec
  `{missionId, approvalId, intent, params}` après décision #09.

## Honnêteté — NON prouvé / limites

- SC-005 prouvé au niveau **câblage** (intentions → routes → #09 →
  exécution) ; le transport audio realtime est couvert par
  `verify-voice-live.ts` (spec 060), pas rejoué ici — la chaîne
  `function_call → decideToolCall → createVoiceProposal` est identique.
- `atelier.step.run`/`doc.gen`/`deliver` exécutent **synchrone** : un
  `generate` LLM peut prendre ~60 s — la requête apply reste ouverte
  tant que l'étape tourne (pas de file d'attente vocale).
- 8 apps sans intention dédiée listées par l'audit (T050) — hors
  périmètre 069, features dédiées ultérieures.
- `atelier.pdf` ne prononce pas le PDF : il annonce sa disponibilité
  (l'onglet Docs porte le bouton) — un envoi vocal de fichier n'existe
  pas dans le produit.
