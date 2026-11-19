# Tasks — specs/065 agent du poste & autonomie (P089)

> Spec : `spec.md` · Plan : `plan.md`. Phases P2–P4 listées en fin —
> non découpées tant que P1 n'est pas prouvée (règle : pas de plan
> pour ce qu'on ne mesure pas).

## Phase 1 — Agent du poste (FR-002/003/004/005) — FAITE le 17/11

- [x] **T001** `src/lib/voice/os-apps.ts` : `OS_APP_TARGETS` (15 cibles,
  aliases FR → `os.startfile`), `resolveOsAppTarget` ; tests
  `os-apps.test.ts` (alias, casse/accents, préfixe, passthrough inconnu,
  aucune cible shell, alias uniques).
- [x] **T002** `catalog-voice.ts` : intents `os.window.list`
  (governed, `filter?`≤64) + `os.ui.key` (governed, `app`≤64,
  `key`≤16).
- [x] **T003** `os-policy.ts` : `OS_INTENT_CLASS` += `read`/`type` ;
  `OS_UI_KEYS` liste fermée (14 touches) ; `os.ui.key` exige `app` +
  touche connue ; tests `os-policy.test.ts` (f13/ctrl+alt+del/0x0d
  refusés, fenêtre exigée, reinforced).
- [x] **T004** `/api/os/execute` : `ACTION_FOR_INTENT` += `window.list`/
  `ui.key` ; alias résolu pour `os.app.open` **uniquement** (D4) puis
  deny-list re-jugée sur la cible résolue avant consommation #09.
- [x] **T005** `os-agent-client.ts` : union d'actions += `window.list`,
  `ui.key`.
- [x] **T006** `scripts/os-agent/server.py` : actions `window.list`
  (EnumWindows, titres ≤120, filtre optionnel, cap 50) + `ui.key`
  (VK map fermée miroir policy, SetForegroundWindow + SendInput) ;
  `ACTIONS`/`DISPATCH` à 5 actions.
- [x] **T007** Preuves : tsc EXIT 0 · vitest voice 54/54 (os-policy,
  os-apps, app-actions, toolcall-bridge) · sidecar :3780 **redémarré**
  → `/health` 5 actions · `scripts/check-os-agent.ts` **6/6** ·
  **`scripts/check-os-e2e.ts` E2E gouverné 10/10** (17/11) : proposition
  #09 → approve → `/api/os/execute` → sidecar → poste réel —
  `window.list` borné, `app.open` alias « bloc-notes »→`notepad`,
  `window.list` filtre, `ui.key enter`, approvalId consommé → 409,
  deny-list `cmd` + touche `f13` refusés avant proposition.

## Phase 2 — Suite logicielle (FR-006/007)

- [x] **T101** Lanceurs dock : **révisé le 17/11** — les lanceurs vivent
  dans l'espace « Outils » (`OsLauncherItems` dans `OsLaunchers.tsx`,
  section « Applications externes » du menu Outils), l'espace « Poste »
  séparé est **supprimé** (décision propriétaire). Cibles
  `OS_DOCK_TARGETS` (installed===true), proposition #09 `os.app.open` →
  confirmation dans le menu → `/api/os/execute`. Client
  `src/lib/voice/os-launcher.ts`. **Prouvé E2E live 9/9**
  (`scripts/check-os-launchers.ts`, 17/11) : alias
  « open code » → chemin absolu 67 car. → sidecar → lancement réel ;
  deny-list basename (`powershell.exe` par chemin → 400) ; deny #09 →
  mission clôturée (`queued → cancelled`, bug de transition corrigé dans
  la route décision) ; approvalId rejoué → 409.
- [x] **T102** Audit des apps réelles installées (App Paths HKLM/HKCU,
  PATH `where`, Start Menu — `scripts/audit-app-paths.ps1`) →
  `OS_APP_TARGETS` factuel : 28 cibles, `installed` booléen par entrée,
  chemins absolus vérifiés pour les apps sans App Paths ; chrome,
  firefox, cursor, figma, postman marquées `installed:false` (absentes
  du poste — jamais proposées au dock). Borne `app` portée à 260
  (MAX_PATH) : catalogue + sidecar `MAX_APP_CHARS`.
- [ ] **T103** Réimplémentations natives candidates (sur usage réel
  mesuré par `capability_failures`) — **non déclenché** : aucune
  réimplémentation n'est justifiée sans mesure d'usage ; spec dédiée
  si ≥1 candidate est retenue un jour.

## Phase 3 — Harnais AIDF embarqué (FR-009/010)

- [x] **T201** Portées `aidf:read`/`aidf:write` : `SCOPE` (30 entrées),
  migration `0045_aidf_scopes.sql` appliquée (hash `8186b27ae110`) —
  grant additif aux porteurs d'`os:execute`, jamais dans
  `DEFAULT_REAL_USER_SCOPES` ; `GRANTABLE_SCOPES` en dérive (grant
  explicite `operator-account.ts --grant aidf:read,aidf:write`).
- [x] **T202** Routes documents `.aidf/docs/` :
  `GET /api/aidf/docs` + `GET /api/aidf/docs/:doc` (`aidf:read`, borné
  256 Kio, noms = registre `config.json` uniquement) ;
  `POST /api/aidf/docs/proposals` (mission+approbation
  `aidf.doc.update`, argsHash sur doc+corps+statut) →
  `POST /api/aidf/docs/apply` (`aidf:write` + approvalId consommé une
  fois, nominatif) → écriture bornée : corps markdown seul, front-matter
  préservé côté serveur, transition de statut miroir `aidf docs status`
  (VALIDATED exige `validatedBy`), audit JSONL
  `.aidf/logs/aidf-doc-writes.jsonl`. **Prouvé live 22/22**
  (`scripts/check-aidf-docs.ts`) : cycle complet CHANGELOG réversible,
  deny→refus, rejeu→409, gardes 403.
- [x] **T203** Gates productions web : `GET /api/aidf/gates?project=`
  (`project:read` + `aidf:read`) → `reportAidfGates` : workspace sans
  `.aidf/` → `not_applicable` honnête ; avec `.aidf/` → `aidf validate
  --phase <courante> --kind exit` réellement exécuté (execFile borné) ;
  sondes package.json/tsconfig `declared` jamais jouées ;
  `deliverable=true` exige le gate passé + zéro échec. Prouvé : validate
  phase implementation → **pass** sur le dépôt réel.

## Phase 4 — Auto-évolution bornée (FR-011/012/013) — CONDITIONNÉE

> Précondition : benchmarks specs/062 prouvés. Sinon `NOT_STARTED`.

- [ ] **T301** Mécanisme de proposition : brouillon spec/plan/diff →
  `specs/` ou `.aidf/proposals/` + notification #09 — jamais d'apply.
- [ ] **T302** Alimentation : `capability_failures` (064) → priorisation
  des capacités manquantes → propositions.
- [ ] **T303** Verrou prouvé : aucun chemin d'écriture `src/` sans
  spec+plan+gate+approbation (test d'absence de chemin).
