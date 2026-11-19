# Plan — 065 Agent du poste : pilotage Windows, suite intégrée, harnais AIDF, auto-évolution (P089)

> Spec : `spec.md` (FR-001..013, SC-001..008, D1–D7). Plan rédigé le 17/11/2026.
> Livré en 4 phases — la phase 1 est implémentée dans cette passe.

## 1. Contexte et faisabilité mesurée

- **Existant prouvé** : `os.app.open`/`os.file.read`/`os.ui.type`
  gouvernés `os:execute` + #09 (consommation atomique T032) ; sidecar
  `scripts/os-agent/server.py` :3780 **vivant** (health OK, 3 actions,
  allowlist + jeton partagé, stdlib only) ; migration 0037 a accordé
  `os:execute` aux porteurs de `voice:write`.
- **Manques mesurés** : aucune énumération de fenêtres, aucune touche
  clavier (`ui.type` tape du texte, pas Enter/Tab), aucune résolution
  d'alias (« visual studio code » ≠ `code` pour `os.startfile`), aucune
  couverture dock des apps externes, harnais AIDF non exposé (skills
  ✅ via 064), aucune proposition d'auto-évolution.
- **Gouvernance réutilisée** : `evaluateOsAction` (deny-list absolue),
  `validateVoiceParams` (catalogue fermé), `consumeForExecution`
  (approbation à usage unique), journal `capability_failures` (064).

## 2. Modèle de données

Aucune migration en phase 1 — le catalogue d'apps est du **code pur**
(`OS_APP_TARGETS`), pas de la donnée tenant. Phases 3–4 : migration
additive pour portées `aidf:read`/`aidf:write` (patron 0035/0037).

## 3. Contrats

| Couche | Ajout phase 1 |
|---|---|
| Catalogue vocal | `os.window.list` (governed, params `filter?`≤64), `os.ui.key` (governed, `app`≤64 + `key`≤16) |
| Policy | `OS_INTENT_CLASS` += read/type ; `OS_UI_KEYS` liste fermée ; deny-list re-jugée sur cible résolue |
| Apps | `src/lib/voice/os-apps.ts` : `OS_APP_TARGETS`, `resolveOsAppTarget` |
| Route | `ACTION_FOR_INTENT` += `window.list`/`ui.key` ; alias résolu pour `os.app.open` uniquement (D4) |
| Client | union d'actions élargie (`window.list`, `ui.key`) |
| Sidecar | actions `window.list` (EnumWindows borné 50) + `ui.key` (VK map bornée, SendInput) |

## 4. Phases de réalisation

- **P1 Agent du poste (cette passe)** : FR-002 + FR-003 — module
  `os-apps.ts` + tests, intents + policy + route + client + sidecar,
  preuves live (`window.list`, alias, refus deny-list).
- **P2 Suite logicielle** : FR-006 lanceurs dock (frontend, #09 par
  lancement) + élargissement `OS_APP_TARGETS` sur apps réelles
  installées (audit `where`/App Paths).
- **P3 Harnais AIDF** : FR-009 portées `aidf:*` + routes documents +
  UI ; FR-010 gates productions web (brancher `aidf validate` sur les
  artefacts dev/sandbox).
- **P4 Auto-évolution** : FR-011/012/013 — propositions
  `specs/`/`.aidf/proposals/` + notification ; **déclencheur =
  benchmark 062 prouvé**, sinon la phase reste `NOT_STARTED` honnête.

## 5. Risques et verrous

- **Injection UI** : `os.ui.key` = classe `type` (confirmation
  renforcée) ; touches en liste fermée des DEUX côtés (policy +
  sidecar) — jamais de vk arbitraire.
- **Ciblage fenêtre** : `window.list` rend des titres (donnée
  utilisateur) — borné 50×120 car., pas de contenu de fenêtre.
- **Alias → deny-list** : la cible résolue est re-jugée par
  `evaluateOsAction` avant consommation de l'approbation (D2/D4).
- **Pas de régression** : `os.ui.type`/`os.file.read` inchangés ;
  catalogue fermé → intents inconnus toujours refusés.
- **Effets réels** : `ui.key`/`app.open` agissent sur le poste réel —
  la preuve live se limite à `window.list` (lecture) + tests unitaires ;
  l'exécution clavier reste derrière #09 comme prévu.
