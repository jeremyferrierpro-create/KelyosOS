# Spec 065 — Agent du poste : pilotage Windows, suite logicielle intégrée, harnais AIDF, auto-évolution

> **Statut : SPÉCIFIÉE le 17/11/2026 — planifiée, phase 1 en implémentation.**
> Quatre exigences propriétaire du 16/11 regroupées — même trajectoire
> (« Kelyos pilote et s'améliore »), livrées en phases (voir plan.md).
> Références : `specs/060` (os.* existant, T030–T032), `specs/062`
> (suite dev — prérequis talents), `specs/064` (coffre + skills + journal
> d'échecs), `scripts/os-agent/server.py`, `src/lib/voice/os-policy.ts`.

## Contexte et exigences propriétaire (verbatim condensé)

1. **« Kelyos puisse ouvrir des logiciels sur mon PC Windows et les
   piloter à la voix »** — partiellement existant : `os.app.open`,
   `os.file.read`, `os.ui.type` gouvernés `os:execute` + #09 via
   `scripts/os-agent/server.py`. Manque : couverture des apps réelles
   (Looping, StarUML, Figma, IDE, Bruno…), `os:execute` sur la session
   réelle, intents `os.window.*`/`os.app.*` élargis.
2. **« Copier/intégrer des logiciels comme Looping, StarUML, Figma, IDE
   de codage, Bruno, dans la suite Kelyos »** — tranché par FR-001 :
   hybride, hébergement/pilotage d'abord, réimplémentation native
   au cas par cas ensuite.
3. **« Implémenter et intégrer la gouvernance AIDF dans Kelyos pour la
   production web : harnais professionnel, lois et règles obligatoires
   de l'IA, enrichissement régulier par documents »** — AIDF existe dans
   le dépôt (`.aidf/`) ; il s'agit de l'**embarquer** : skills
   interrogeables (064 ✅), documents de gouvernance enrichissables,
   gates applicables aux productions web générées.
4. **« Doter Kelyos des capacités d'auto-évolution et auto-codage pour
   s'améliorer lorsqu'il prouvera ses talents de dev web full stack et
   ingénieur IA »** — conditionnée à la preuve : Kelyos doit d'abord
   démontrer ses compétences (spec 062) avant toute auto-modification.
   **Verrou explicite** : aucune auto-écriture de code sans spec, plan,
   gates AIDF et approbation humaine — l'auto-évolution = propositions
   de spec/plan, jamais push silencieux.

## Exigences fonctionnelles

### A — Agent du poste (besoin 1, phase 1 de cette spec)

- **FR-001** Approche **hybride en deux temps** (tranchée le 16/11 par
  délégation propriétaire) : (a) phase 1 = hébergement/pilotage — les
  outils externes sont ouverts et pilotés via l'agent OS gouverné et
  présents dans le dock comme lanceurs ; (b) phase 2 = réimplémentation
  native au cas par cas, uniquement quand l'audit le justifie, dans le
  cadre de specs/062. Jamais de réécriture par défaut.
- **FR-002** Inventaire déclaré : `src/lib/voice/os-apps.ts` (module
  pur) recense les applications cibles — alias vocaux FR → cible de
  lancement (`os.startfile`), avec `id`, `label`, `aliases`, `launch`,
  `kind`. La résolution d'alias est faite **côté serveur** avant
  transport au sidecar ; un nom inconnu passe tel quel (comportement
  actuel conservé — l'allowlist dure reste une décision ultérieure,
  D3). La deny-list `os-policy` reste absolue et est **re-jugée sur la
  cible résolue**.
- **FR-003** Nouveaux intents gouvernés :
  - `os.window.list` (classe `read`) : énumère les fenêtres visibles
    du poste (titres bornés, filtre optionnel) — pour « qu'est-ce
    qui est ouvert ? » ;
  - `os.ui.key` (classe `type` → **confirmation renforcée**) : envoie
    UNE touche bornée dans une fenêtre désignée (`enter`, `tab`,
    `esc`, `backspace`, `delete`, `space`, flèches, `home`, `end`,
    `pageup`, `pagedown`) — liste fermée côté policy ET côté sidecar ;
  - `os.app.open` accepte désormais la résolution d'alias FR
    (« visual studio code » → `code`, « bloc-notes » → `notepad`…).
- **FR-004** Portée `os:execute` : inchangée — octroi explicite par
  `operator-account.ts --grant` ou migration additive, **jamais** dans
  `DEFAULT_REAL_USER_SCOPES` (décision : le propriétaire accorde, au
  compte-gouttes — déjà le cas depuis 0037).
- **FR-005** Traçabilité : chaque exécution `os.*` reste auditée
  (approbation #09 consommée une fois + journal des tours) ; les
  échecs remontent au journal `capability_failures` (064 T011).

### B — Suite logicielle intégrée (besoin 2, phases 2–3)

- **FR-006** Lanceurs dock : les apps externes déclarées dans
  `OS_APP_TARGETS` apparaissent dans le dock Kelyos comme lanceurs —
  chaque lancement passe par la proposition #09 `os.app.open`
  (jamais de lancement dock sans consentement, même règle que la voix).
  **Révisé le 17/11 (décision propriétaire)** : les lanceurs vivent dans
  l'espace dock « Outils » existant (section « Applications externes »),
  PAS dans un espace « Poste » séparé — celui-ci est supprimé.
- **FR-007** Réimplémentation native : au cas par cas, sur audit
  d'usage réel (journal 064) et dans le cadre de specs/062 — jamais
  par défaut, jamais en double emploi avec un outil tiers fonctionnel.

### C — Harnais AIDF embarqué (besoin 3, phase 3)

- **FR-008** Skills AIDF interrogeables : **fait** via specs/064
  (`/api/skills`, injection cerveau rôle code/vocal) — cette spec
  s'appuie dessus, ne le duplique pas.
- **FR-009** Documents de gouvernance enrichissables : les documents
  `.aidf/docs/` (statuts DRAFT→VALIDATED) sont modifiables depuis
  Kelyos via une route gouvernée — nouvelle portée `aidf:write`
  (délivrée explicitement, jamais par défaut ; `aidf:read` pour la
  consultation). Chaque écriture est auditée.
- **FR-010** Gates de production : les artefacts « production web »
  générés par Kelyos (app dev, sandbox) sont soumis aux gates AIDF
  applicables (lint, types, tests, evidence) avant d'être déclarés
  livrés — statut honnête, jamais de « done » sans preuve.

### D — Auto-évolution bornée (besoin 4, phase 4 — conditionnée)

- **FR-011** Propositions uniquement : Kelyos produit des
  **propositions** (brouillon de spec/plan/diff) soumises au circuit
  existant — `specs/` + #09 + gate humain. Jamais d'application
  automatique, jamais de push.
- **FR-012** Préconditions : l'auto-évolution ne s'active que sur
  preuve des talents dev (benchmarks specs/062) ; les capacités
  manquantes prioritaires viennent du journal `capability_failures`
  (064 FR-015) — c'est lui qui alimente les propositions.
- **FR-013** Verrou absolu : aucune écriture de code par Kelyos sans
  spec + plan + gates AIDF + approbation humaine — l'auto-écriture
  reste interdite par construction (pas de chemin de code qui écrive
  dans `src/` sans revue).

## Critères d'acceptation (SC)

- **SC-001** « ouvre Figma » (alias inconnu du catalogue → passthrough)
  et « ouvre visual studio code » (alias résolu → `code`) → #09 →
  exécution sidecar réelle, auditée.
- **SC-002** `os.window.list` retourne les fenêtres visibles réelles
  du poste, borné à 50, filtrable — preuve live.
- **SC-003** `os.ui.key` n'accepte que les touches de la liste fermée
  (test : `enter` ok, `f13`/`ctrl+alt+del` refusés) et exige la
  confirmation **renforcée** (2ᵉ accord).
- **SC-004** La deny-list reste prioritaire : un alias ou une cible
  résolue vers un shell/credential est refusé avant #09.
- **SC-005** Aucune action `os.*` sans `approvalId` #09 consommé
  exactement une fois (non-régression T032).
- **SC-006** tsc 0, vitest vert sur les modules touchés, preuves live
  consignées AIDF.
- **SC-007** (phase 3+) Un document `.aidf/docs/` modifié via Kelyos
  porte l'audit et exige `aidf:write`.
- **SC-008** (phase 4) Aucune proposition d'auto-évolution n'est
  appliquée sans approbation — prouvé par l'absence de chemin
  d'écriture directe.

## Décisions

- **D1** Hybride hébergement→réimplémentation (FR-001, tranchée 16/11).
- **D2** Catalogue d'apps **déclaratif** (`OS_APP_TARGETS`) : aliases →
  cible de lancement ; inconnu = passthrough `os.startfile` (status
  quo). Allowlist dure écartée en v1 : elle casserait les apps non
  recensées sans gain de sécurité (la deny-list protège déjà).
- **D3** `os.ui.key` classé `type` → confirmation renforcée : toute
  injection UI est à risque maximal (même règle que `os.ui.type`).
- **D4** Résolution d'alias **uniquement pour `os.app.open`** : pour
  `os.ui.type`/`os.ui.key`, `app` est un titre de fenêtre (sous-chaîne
  visible), pas un nom d'exécutable — résoudre un alias y casserait le
  ciblage.
- **D5** `aidf:write`/`aidf:read` : nouvelles portées dédiées pour le
  harnais (FR-009), délivrance explicite — jamais dans
  `DEFAULT_REAL_USER_SCOPES`. Migration additive à la phase 3.
- **D6** Auto-évolution = fichiers de proposition sous `specs/` ou
  `.aidf/proposals/` + notification #09 — pas de branche, pas de
  commit automatique (principe VII : aucun commit/push sans demande).
- **D7** Le sidecar reste **sans notion de tenant/session** : toute la
  gouvernance vit dans la route Node (inchangé, défense en profondeur
  = allowlist d'actions + bornes structurelles).

## Hors périmètre (explicitement)

- Réécriture native des apps tierces (phase 2, sur audit — FR-007).
- UI d'édition des documents AIDF en phase 1 (FR-009 = phase 3).
- Auto-codage effectif (phase 4, conditionnée aux benchmarks 062).
- `os.ui.click`/`os.ui.scroll` (coordonnées = trop fragile, reporté).
- Session `os:execute` pour des comptes autres que le propriétaire
  (décision humaine à chaque octroi).

## Phasage (détail dans plan.md / tasks.md)

- **Phase 1 (cette implémentation)** : FR-002 inventaire + FR-003
  intents `os.window.list`/`os.ui.key` + alias `os.app.open` —
  chaîne complète catalogue → policy → route → sidecar → preuves.
- **Phase 2** : FR-006 lanceurs dock + couverture apps réelles.
- **Phase 3** : FR-009/FR-010 harnais AIDF embarqué (portées
  `aidf:*`, UI documents, gates productions).
- **Phase 4** : FR-011/012/013 auto-évolution bornée — **déclenchée
  uniquement sur preuve des talents 062**.
