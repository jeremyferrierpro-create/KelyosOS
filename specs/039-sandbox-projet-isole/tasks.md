# 039 · Tâches — sandbox par projet

**Feature** : `specs/039-sandbox-projet-isole` · **Plan** : `plan.md` · **Chantier** : C-118
**Règle** : une tâche sans test n'est pas une tâche. Une garde sans test de refus n'existe pas.
**État** : `[ ]` à faire · `[x]` fait **avec preuve** citée en dessous.

## Phase P3 — Modèle

- [x] **T001** — `drizzle/0026_project_workspace.sql` : colonne `workspace_root`, `CHECK`
      non-vide, `CHECK` chemin absolu. Additive, idempotente.
      *Test* : `apply-0026.mjs` relit `information_schema` (colonne + 2 contraintes) et rend `100 % OK`, résidu 0.
      **Fait le 31/10/2026** — colonne relue (`text`, nullable) et les deux `CHECK` relus via
      `pg_get_constraintdef`. La vérification **éprouve les gardes en base** : 4 insertions refusées
      (`''`, `'   '`, `'atelier/projet'`, `'\Users\x'`) et 2 écritures **absolues relues à
      l'identique** (`C:\Users\…\0026`, `/srv/kelyos/atelier/0026`). Les refus passent par des blocs
      `DO $$ … EXCEPTION WHEN check_violation` : la sous-transaction annule la ligne, donc **résidu 0**
      compte et non promis (**3 lignes AVANT = 3 lignes APRÈS**). `APPLY_EXIT=0`.
- [x] **T002** — `scripts/apply-0026.mjs` : application idempotente, compteur de lignes touchées
      = **0** (aucun projet reprise), journal `DRIZZLE_MIGRATIONS` relu.
      *Test* : deux exécutions consécutives → même résultat, aucune erreur.
      **Fait le 31/10/2026** — 1ʳᵉ exécution : `APPLY … (3 statements)` puis `RECORDED hash=6d8f3c271a1c`,
      `VÉRIFICATION OK`, **EXIT 0** ; 2ᵉ exécution : `SKIP — déjà enregistrée. hash=6d8f3c271a1c`,
      mêmes gardes éprouvées, **EXIT 0**. Aucun backfill : les **3** projets existants restent à `NULL`
      (contrôle explicite dans le script, décision D4).

## Phase P4 — Serveur (module pur d'abord)

- [x] **T003** — `src/lib/workspace/root.ts` : `RootRefusal`, `resolveProjectRoot`, `containment`.
      Aucune I/O, `exists`/`realpath` **injectés**.
      *Test* : cas nominal (racine dans l'atelier) rend le chemin résolu.
      **Fait le 31/10/2026** — `root.test.ts` : `rend la racine résolue et son chemin relatif`,
      `accepte la racine mère elle-même (relatif « . »)`.
- [x] **T004** — Les **8** refus, un test chacun : `workshop_root_missing`,
      `workshop_root_not_a_directory`, `project_root_missing`, `absolute_path_refused`,
      `root_outside_workshop` (dont **lien symbolique** sortant), `root_not_a_directory`,
      `traversal_refused`, `reserved_path_refused` (`node_modules`, `.git`).
      *Test* : **8** codes exacts, **ZÉRO** dossier créé.
      **Fait le 31/10/2026** — `node vitest run src/lib/workspace/root.test.ts` → **15 passed / 0 failed**
      (2 nominal, 11 refus, 2 `containment`), `tsc --noEmit` → **EXIT 0**. Le nombre de tests est
      **relevé**, pas annoncé : 15 et non 9.
- [x] **T005** — **Ancre mission → projet** (la prémisse d'origine « `ExecutionContext.root` : `root?` →
      `root` » était **fausse**, corrigée le 31/10 : `root` est **déjà** `string` obligatoire dans
      `ToolRunContext`/`ExecuteDeps`/`OrchestratorDeps`, et `ExecutionContext` **n'existe pas**).
      Le vrai bloqueur : `MissionDef` + `OrchestratedMissionCreateSchema` +
      `kernel_orchestrated_missions` **n'ont aucun lien projet**. Livraison : migration **`0027`**
      (colonne nullable `kernel_project_id`, `onDelete: set null`) + `MissionDef.projectId?` +
      champ `projectId` (UUID validé) dans le schéma de route + `schema.ts` aligné +
      `apply-0027.mjs` + **persistance garde d'appartenance tenant** dans `createOrchestratedMission`.
      *Test* : `apply-0027.mjs` relit `information_schema` (colonne `uuid` nullable), `pg_constraint`
      (FK → `kernel_projects`, validée) et `pg_indexes`, puis **éprouve la FK en base** : uuid bidon
      **refusé** (`foreign_key_violation`), NULL **accepté**, uuid réel **écrit puis relu** ;
      **résidu 0** (0 AVANT = 0 APRÈS), 2ᵉ exécution `SKIP`, `APPLY_EXIT=0`. La **garde de tenant**
      (`project_not_owned`, la FK ne vérifiant que l'existence) est éprouvée **en live au T014**
      (2 tenants) — un `projectId` d'un autre tenant **refuse la création**, non stocké.
      **Fait le 31/10/2026** — `tsc --noEmit` **EXIT 0** ; `eslint` ciblé **EXIT 0** (1 warning
      `sql` préexistant, hors périmètre) ; `vitest src/lib/kernel src/lib/workspace` **507 passed /
      18 skipped / 0 échec**, `VITEST_EXIT=0`.
- [x] **T006** — Reprise des **55** sites de test de `src/lib/kernel/` avec racine temporaire
      (`mkdtemp` + `rm`).
      *Test* : la suite `src/lib/kernel` reste verte, **0** `process.cwd()` restant en dehors des
      tests de lecture du dépôt.
      **Fait le 31/10/2026** — helper `src/lib/kernel/test-root.ts` (`makeTempRoot()` =
      `mkdtempSync(join(tmpdir(),"kelyos-t006-"))`, `removeTempRoot()` = `rmSync` récursif) ;
      **10 fichiers** branchés (import + `const TMP_ROOT = makeTempRoot()` + `afterAll(() =>
      removeTempRoot(TMP_ROOT))` — `afterAll` et non `afterEach`, nettoyage une fois par fichier).
      **51 sites** `root: process.cwd()` → `root: TMP_ROOT`. Les **`process.cwd()` restants** sont
      exactement les **lectures réelles du dépôt** (exception nommée par la tâche) :
      `tools-dev.test.ts:26` (lecture source), `execution.test.ts` `project.analyze` sur `src`
      (L117) + borne de lecture fs `runAnalyze` (L426/L437) — annotés « exempté T006, n'écrit rien ».
      Les outils `fs` réels (`file.write`/`code.execute`/`test.run`) ne sont jamais appelés sur la
      racine dans ces sites (outils factices/compteurs ou `system.info` en lecture seule).
      `tsc --noEmit` **EXIT 0** ; `eslint` ciblé 11 fichiers **EXIT 0** (0 erreur, 8 warnings
      préexistants non liés) ; `vitest src/lib/kernel` **492 passed / 18 skipped / 0 échec** ;
      suite complète **2466 passed / 22 skipped / 0 échec**, `VITEST_EXIT=0`.
- [x] **T007** — `orchestrated-store.ts` L586 et L684 : racine résolue par
      `resolveRootForMission(tenantId, projectId)`, refus **terminal**.
      *Test* : projet sans racine → la mission échoue **en nommant** `project_root_missing` ;
      **0** outil exécuté (compteur d'appels du registre).
      **Fait le 31/10/2026** — service `src/lib/workspace/service.ts` (`resolveRootForMission`,
      fail-closed : pas de `projectId` → `project_root_missing` ; sans base → `project_root_missing` ;
      lookup `kernel_projects` scopé tenant, 0 ligne → `project_not_found` ; sinon délègue au pur
      `resolveProjectRoot` avec les sondes fs réelles) + getter `workshopRoot()` dans `config.ts`.
      **Les deux sites** (`runOrchestratedMission` et `executeOrchestratedMission`) résolvent la racine
      **avant** d'enregistrer le contrôleur ; un refus passe la mission en `failed` en NOMMANT le refus
      (`refusalToMissionError`) et **retourne sans exécuter** — `root: resolution.root` remplace les
      deux `root: process.cwd()`. « 0 outil exécuté » est prouvé par `report === null` (une exécution,
      même en échec, écrit toujours un rapport) et, en live, par l'absence de tout fichier écrit.
      *Preuves* : `workspace/service.test.ts` **7 passés** ; `orchestrated-store.test.ts` repris au
      refus terminal (les 3 anciens « execute via store » deviennent refus nommés ; le cas
      `unknown_tool` n'atteint **plus** le registre — la porte de racine est en amont) ; les mécaniques
      de magasin (`async-execution`, `orchestrated-integration`, `step-journal-lot16`) **conservées** en
      simulant le collègue de résolution (le confinement est éprouvé ailleurs, pas contourné).
      Gates : `tsc` **EXIT 0**, `eslint` ciblé **EXIT 0** (3 avertissements préexistants non touchés),
      `vitest` **2466 passed / 22 skipped / 0 échec** (vs 2459 avant : +7 service, 3 repris).
      LIVE Neon `scripts/verify-sandbox-t007-live.ts` **100 % OK / EXIT 0** : atelier **hors dépôt**,
      racine résolue = `workspace_root` du projet, `file.write` **confiné dans l'atelier** et **aucun
      `confine.txt` au `process.cwd()`**, mission sans projet → `failed`/`project_root_missing` +
      **0 fichier écrit nulle part**, cross-tenant → `project_not_found`, ancre étrangère →
      `project_not_owned`, **résidu 0** (2 tenants supprimés). **Au navigateur comme un humain** :
      connexion d'un opérateur portant `tool:execute`+`mission:write` → clic « Orchestré » → `POST` 202
      → mission relue `state:"failed"`, `error.code:"project_root_missing"`, `kernelProjectId:null`,
      « Aucune sortie simulée n'est substituée à l'issue réelle » — **aucun succès fabriqué**.
- [x] **T008** — `argsHash(tool, args, scope?)` rétro-compatible + refus d'approbation sans
      `projectId` pour `file.write`.
      *Test* : hash **identique** à l'ancien sans `scope` ; approbation sans projet → refus ;
      approbation d'un autre projet → refus.
      **Fait le 31/10/2026** — module pur `src/lib/kernel/approval.ts` : `argsHash` accepte un
      3ᵉ paramètre **optionnel** `scope?: ApprovalScope` ; il n'ajoute le segment
      `NUL + canonical(scope)` **que** si le scope porte au moins une clé définie — sinon
      l'empreinte est **strictement identique** à aujourd'hui (preuves 008/055 non touchées).
      Règle pure ajoutée : `toolRequiresProjectScope` (vrai pour `file.write` **uniquement**) et
      `approvalScopeForTool(toolId, projectId)` → `{ projectId }` seulement pour `file.write`
      **avec** un `projectId`, sinon `undefined`. `src/lib/kernel/execution.ts` : `ExecuteDeps`
      gagne un `projectId?` **optionnel** ; la garde haute risque calcule `scope =
      approvalScopeForTool(tool.id, deps.projectId)` puis `argsHash(tool.id, args, scope)` —
      une approbation d'un AUTRE projet ou SANS projet ne **rejoue** donc pas l'empreinte
      (mismatch → `findValidApproved` null → nouvelle demande, 0 écriture). **Rétro-compat
      préservée** : `projectId` absent → pas de scope → empreinte historique.
      *Tests* : `approval.test.ts` **+7** (identique sans/`{}`/`{projectId:undefined}` ;
      distinct avec `projectId` ; deux projets distincts distincts ; déterminisme ; règle pure)
      + nouveau `approval-project-scope.test.ts` **4** (reprise même projet → franchie/1 écriture ;
      autre projet → garde non franchie/0 écriture/2 demandes ; sans projet → refus/0 écriture ;
      rétro-compat sans `projectId` → franchie). Gates : `tsc --noEmit` **EXIT 0** ; `eslint` ciblé
      **EXIT 0** (0 erreur, 0 warning) ; `vitest src/lib/kernel` **503 passed / 18 skipped / 0 échec**
      (492 +11) ; suite complète **2477 passed / 22 skipped / 0 échec**, `VITEST_EXIT=0`.
      **Fait découvert consigné** (hors périmètre T008, non corrigé ici) : l'exécution
      **orchestrée** ne passe **pas** par la garde `argsHash` (chemin `executeMission` seulement),
      et les routes d'exécution directe `cockpit`/`runtime` `/missions/[id]/execute` passent
      encore `root: process.cwd()` sans `projectId` — la liaison est **posée** (le module la
      permet), sa **généralisation** relève des preuves live T014.
- [x] **T009** — `src/lib/projects/workspace-input.ts` + `workspace-client.ts` : validation
      d'entrée pure et parseur **fail-fermé**.
      *Test* : réponse inconnue / partielle / mal typée → état `unreadable`, jamais un `provisioned` supposé.
      **Fait le 31/10/2026** — deux modules ** Purs**, aucune I/O, aucun `process.cwd()`, aucune
      lecture d'environnement. `workspace-input.ts` : `validateWorkspaceFolderName(raw)` n'accepte
      qu'un **segment unique**, relatif, non réservé, borné (`WORKSPACE_FOLDER_MAX` = 128) et rend un
      **refus nommé** parmi `folder_name_missing` / `folder_name_absolute` / `folder_name_traversal` /
      `folder_name_reserved` (`node_modules`, `.git`, insensible à la casse) / `folder_name_invalid`
      (caractères illégaux Windows + contrôles) — premier refus gagne. `WorkspaceProvisionInputSchema`
      (zod) + `parseProvisionBody(body)` rejettent une enveloppe non-objet **sans jamais deviner** une
      racine ; le `projectId` vient du chemin d'URL, pas du corps. `workspace-client.ts` : les **quatre**
      états servis `WORKSPACE_STATES` = `provisioned`/`missing`/`refused`/`unreadable` ; `parseWorkspaceState`
      **ne lève jamais** — une valeur non-objet, une clé interdite (`findForbiddenKeys`), un `state` inconnu
      ou une **contradiction** (`provisioned` sans chemin, `refused` sans motif, `missing` portant un chemin)
      rend `unreadable`, **jamais** un `provisioned` supposé. `parseProvisionSuccess` rend `null` sur forme
      inattendue ; `canProvision` n'est vrai **que** sur `missing` (FR-017 : aucun bouton d'écriture sinon) ;
      `workspaceStatusLabel` rend le **motif nommé tel quel** (FR-016).
      *Tests* : `workspace-input.test.ts` **10** + `workspace-client.test.ts` **15** = **25** (relevés,
      pas annoncés). Gates : `tsc --noEmit` **EXIT 0** ; `eslint` ciblé 4 fichiers **EXIT 0** ; `vitest
      src/lib/projects` **62 passed / 0 échec** (5 fichiers) ; suite complète **2502 passed / 22 skipped /
      0 échec**, `VITEST_EXIT=0` (2477 +25). Brique **en amont** des routes T010/T011 et de l'écran T012/T013 —
      aucun effet écran à ce stade (pas de route ni de composant branchés).

## Phase P4 — Routes

- [x] **T010** — `GET /api/projects/[id]/workspace` (`project:read`, `runGuarded`, tenant du serveur).
      *Test* : 401 sans session · 403 sans portée · projet d'un autre tenant → `404`
      **identique** à un id inconnu (anti-énumération) · 200 avec `state` exact.
      **Fait le 31/10/2026** — `src/app/api/projects/[id]/workspace/route.ts` (`GET`) calqué sur
      `/api/projects` : `baseContext`+`runGuarded`, `resolveAuth`→`requireScope(projectRead)`, tenant
      pris de la SESSION (`auth.tenant.id`), jamais du corps. La projection d'état délègue au service
      serveur `src/lib/workspace/admin.ts::readWorkspaceState` (base scopée `id`**ET**`tenant_id`,
      lookup 0 ligne → `{found:false}` → **le MÊME `404`** pour id inconnu et projet d'un autre tenant,
      FR-006). Les **quatre** états sont projetés tels que lus ; `unreadable` est rendu **NU** (ni
      `reason` interne, ni racine). `id` non-UUID → `400` (entrée malformée, pas un signal d'existence).
      *Preuves* : `route.test.ts` **16** (8 GET : 401/403/400/404-anti-énum + les 4 états dont `unreadable`
      sans fuite) ; `requireScope` et la projection `admin` sont mockés à la FRONTIÈRE, la garde reste RÉELLE.
- [x] **T011** — `POST /api/projects/[id]/workspace` (`project:write`) : provisionnement atomique
      `UPDATE … WHERE workspace_root IS NULL RETURNING *`.
      *Test* : premier appel 201 · second appel **409** `already_provisioned` · dossier existant non vide → **422** nommé ·
      chemin hors atelier → **422** `root_outside_workshop` · **0** ligne modifiée dans les cas refusés.
      **Fait le 31/10/2026** — `POST` même fichier de route : `assertTrustedOrigin` AVANT résolution
      (cross-site → 403, dépôt jamais touché), `requireScope(projectWrite)`, `id` non-UUID → 400, corps
      validé par la règle **pure** `parseProvisionBody` (un `folderName` absolu/traversée/réservé → **422**
      porteur du `refusal` exact, dépôt jamais appelé). L'écriture vit dans
      `admin.ts::provisionWorkspaceRoot` : ordre STRICT — tout refus survient **avant** tout écrit ;
      réclamation **atomique** `UPDATE kernel_projects SET workspace_root = candidat WHERE id AND tenant
      AND workspace_root IS NULL RETURNING` (0 ligne = concurrent gagné → `already_provisioned`, jamais
      DEUX écritures) ; le `mkdir` n'intervient qu'**après** réclamation réussie, roulé en arrière si échec.
      Ajout **additif** à la taxonomie : `KernelError.unprocessable` (**422**, `code:"unprocessable"`).
      *Preuves* : `route.test.ts` (8 POST : 403-origine/403-portée/400-id/422-input-invalid-sans-écriture/
      **201**+en-tête corrélation/**409** already/**422** folder_not_empty/**404**) ; assertions « dépôt jamais
      appelé » sur chaque refus = la propriété « 0 écriture sur refus », pas une intention.

## Phase P5 — Écran

- [x] **T012** — `WorkspaceRootPanel.tsx` : 4 états **lus** (`provisioned`/`missing`/`refused`/`unreadable`),
      chemin affiché, bouton conditionné par la portée, refus en clair.
      *Test* : composant — état `missing` → **aucun** bouton d'écriture ; état `unreadable` → message, pas de bouton.
      **Fait le 31/10/2026** — panneau additif `"use client"`, calqué sur `ProductionSection`. Il **ne déduit
      jamais** un état : il LIT la projection serveuse (`workspaceClient.ts::fetchWorkspaceState` →
      `parseWorkspaceState`, fail-fermé) et rend le modèle calculé par la fonction **PURE**
      `workspace-view.ts::projectWorkspaceView(view,{canWrite})`. Le bouton n'apparaît **que** sur `missing`
      **ET** portée `project:write` (lue de `useSession` → `state.scopes`) ; sinon on **DIT** pourquoi il est
      absent. Un succès relit l'état RÉEL, un refus (409/422) affiche le motif serveur **TEL QUEL**
      (`displayServerMessage`), provisionnement en **deux étapes** (confirmation nommant la cible).
      *Note d'infrastructure* : le `vitest.config.ts` est en environnement `node` (pas de DOM, `@testing-library/react`
      absent, `.test.tsx` non collecté). La DÉCISION d'affichage vit donc dans le module PUR
      `workspace-view.ts`, testée en node ; le comportement à l'écran est renvoyé à l'**E2E T015**.
      *Preuves* : `workspace-view.test.ts` **5** (`missing`+write→formulaire ; `missing`-write→aucun bouton
      +`hint` nommant `project:write` ; `provisioned`/`refused`/`unreadable`→**aucun** bouton, motif nommé visible).
- [x] **T013** — Accroche **additive** dans `Workspaces.tsx` (patron `ProductionSection`), sans
      `AppId` nouvelle ni onglet retiré.
      *Test* : le parcours des espaces existant reste intact (test de non-régression existant).
      **Fait le 31/10/2026** — **une** import + **une** ligne de rendu `<WorkspaceRootPanel project={project} />`
      insérées immédiatement après le `<ProductionSection>` existant (aucune `AppId`, aucun `case` de registry,
      aucune navigation réécrite, FR-017). Non-régression : la suite existante des espaces reste verte
      (`route.test.ts` `/api/projects` inchangé, suite complète reprise ci-dessous).

## Phase P7 — Preuves

- [x] **T014** — `scripts/verify-sandbox-live.ts` : 2 tenants / 2 projets / 2 racines, écriture
      approuvée confinée, **7 refus nommés** en vif, **dépôt Kelyos à 0 octet** (compteur avant/après),
      Isolation B invisible depuis A, résidu **0**.
      **Fait le 31/10/2026** — preuve LIVE Neon + vrai disque, **20/20 checks OK**, `PROOF_EXIT=0`,
      **résidu 0** (2 tenants/projets/sessions/identités + atelier supprimés, `0/0` relus).
      Les **7 refus nommés** sont obtenus **un par un** (SC-003) : `absolute_path_refused` (R1),
      `traversal_refused` (R2, chaîne brute qui garde le `..` — `path.join` l'aurait effacé),
      `root_not_a_directory` (R3, fichier), `root_outside_workshop` (R4, dossier réel hors atelier),
      `reserved_path_refused` (R5, `atelier\node_modules`), `project_not_found` (R6 : cross-tenant ≡
      id inventé, **pas de fuite d'existence**), `project_root_missing` (R7 : sans ancre et racine NULL).
      R1–R5 jugés par la **résolution réelle** (`resolveProjectRoot` branché sur `fs` vrai) ; la base en
      AJOUTE une (**STOCK** : une racine relative est **rejetée à la persistance** par la contrainte
      `kernel_projects_workspace_root_absolute`, defense en profondeur). **ISO** : `readWorkspaceState`
      d'un projet B depuis A = `found:false`, identique à un id inconnu (FR-006). **PRV** : provisionnement
      confiné `alpha` → dossier **SOUS l'atelier**, relecture `provisioned` ; second → `already_provisioned`
      (FR-008) ; dossier préexistant non vide → `folder_not_empty` **0 octet écrit** (FR-013, contenu et
      listing vérifiés). **ILL** : racine mère absente → `unreadable`, **aucun répertoire créé** (FR-014).
      **ZERO** : `src/` = **485 fichiers avant = après** (le dépôt Kelyos reçoit 0 octet, SC-002).
      Gates : `tsc --noEmit` **EXIT 0** ; `eslint` = fichier hors collect (`scripts/` ignoré par la config,
      comme les autres preuves live), garde portées par `tsc`.
- [x] **T015** — `e2e/workspace-root.spec.ts` (SC-007) : état affiché → provisionnement → état
      `provisionnée` avec chemin → second provisionnement refusé à l'écran → **0** erreur console.
      **Fait le 31/10/2026** — E2E Playwright RÉEL (serveur :3777 + Neon + disque), **1 passed / EXIT 0**
      en 7.7 s. Aucune simulation : un VRAI opérateur (portées serveur `project:read`+`project:write`,
      provisionné via `provisionRealUser`) et un VRAI projet `kernel_projects` sans racine ; le
      navigateur est authentifié par le cookie d'une vraie `POST /api/auth/login`.
      Scène : le panneau lit `« Atelier non provisionné. »` (state lu, pas deviné) ; le bouton est
      **désactivé** tant que la cible n'est pas nommée ; saisie du dossier → `Provisionner` → **confirmation
      explicite qui nomme la cible** (FR-016) → `Confirmer` → `POST` 201 → l'état repasse à
      `« Atelier provisionné — <chemin> »` avec le **chemin affiché** (FR-015) ; le **formulaire a disparu**
      une fois provisionné (`canProvision` vrai seulement sur `missing`) → second provisionnement
      **improposable à l'écran**. Cohérence **écran ↔ disque** vérifiée : le dossier existe sous la
      racine mère. SC-007 chiffré : **0** erreur console (`console`+`pageerror`), **0** requête
      `/workspace` ≥ 400. Résidu **0** (`afterAll` : tenant/projet/session/créden/identité/principal +
      dossier atelier supprimés).
      *Note d'infrastructure* : tables du schéma importées depuis `../src/lib/db/schema` (le ré-export
      `export *` de `db` n'est pas enumerable en import dynamique — interop CJS).
- [x] **T016** — Gates complets : `tsc` EXIT 0 · `eslint` EXIT 0 · vitest **≥ 2459 / 0 échec** ·
      E2E **1/1** · `evidence.test.ts` **0** violation.
      **Fait le 31/10/2026** — relevant agrégé à la clôture, commandes exactes : `node
      node_modules/typescript/bin/tsc --noEmit` → **TSC_EXIT=0** ; `node node_modules/eslint/bin/eslint.js`
      dépôt entier → **0 erreur / 47 warnings** préexistants, `ESLINT_EXIT=0` (vert grâce à T019, **aucun**
      `eslint-disable`) ; `node node_modules/vitest/vitest.mjs run` → **2523 passed / 22 skipped / 0 échec**,
      `VITEST_EXIT=0` (≥ 2459) ; `evidence.test.ts` (9 tests, dans les 2523) → **aucune violation** d'invariant
      de preuve ; E2E `node node_modules/@playwright/test/cli.js test workspace-root` → **1 passed /
      PW_EXIT=0** (8.3 s, serveur à la demande :3777, résidu 0 nettoyé en `afterAll`).
- [x] **T017** — Catalogue `#17` : limitation réécrite (« confinement de chemin servi par la racine du
      projet ; pas d'isolement d'exécution »). Aucun statut relevé au passage.
      **Fait le 31/10/2026** — 4ᵉ limitation ajoutée à l'entrée `browser-dev-tools` (`legacyNumber: 17`,
      `src/lib/catalogue/engines.ts`) : `file.write`/`code.execute`/`test.run` racinent sur la **racine du
      projet** (atelier confiné sous `KELYOS_WORKSHOP_ROOT`), `process.cwd()` n'est **plus** une racine,
      un projet sans racine → `project_root_missing` ; c'est un **confinement de chemin**, **pas** un
      **isolement d'exécution** (aucun conteneur/chroot/VM, §7). `implementationStatus`/`validationStatus`
      **non touchés**. *Test* : `tsc --noEmit` **EXIT 0** ; `vitest run src/lib/catalogue` **109 passed /
      0 échec** dont `evidence.test.ts` **9 tests** et `I1+I3a+I3b` **aucune violation** (`VITEST_EXIT=0`).
- [x] **T018** — Registres : `REGISTRE.md` (P063 → livré, chiffres réels) et `CHANTIERS.md`
      (C-118 → `LIVRÉ-PROUVÉ`, ligne de journal datée).
      **BLOQUÉE le 31/10/2026** (voir ci-dessous), **FAITE le 31/10/2026** après T020.
      La vérification avant clôture avait découvert **2 sites supplémentaires** hors du périmètre
      mesuré de §1 : `api/cockpit/missions/[id]/execute` + `api/runtime/missions/[id]/execute`
      passaient encore `root: process.cwd()` au chemin **direct**, et `kernel_missions` n'avait
      **aucune** ancre projet → défaut formalisé **D-FK-12**, clôture refusée, **fork au
      propriétaire** ratifié (« Confine[r] dans 039 (T020) » + « Atelier de démo explicite »).
      T020 ayant confiné ces 2 sites (preuve ci-dessous), la règle §8 (« un troisième site
      découvert rouvre le chantier ») est **satisfaite sur les 4 sites de production mesurés**
      (2 orchestrés + 2 directs) : la clôture `LIVRÉ-PROUVÉ` est **désormais autorisée**.
      *Test d'acquittement* : `grep root: process.cwd() src/app/api/**` → **0** (vérifié le
      31/10/2026 : le littéral a disparu des 2 routes ; le `process.cwd()` restant n'est que le
      repli **lecture dépôt** hors capacité FR-007, exemption T006). Registres passés à
      `LIVRÉE–PROUVÉE` / D-FK-12 **FERMÉ** / C-118 `LIVRÉ-PROUVÉ` + ligne de journal datée.
- [x] **T020** — Confier le chemin d'exécution **direct** (D-FK-12, **fork au propriétaire**) : ramener
      `039` de « 2 sites orchestrés » à « **tous** les sites de production ». Requires (a) décision produit
      sur la mission directe **sans projet** qui écrit (démo/`contract-parity`/devtools : refuser
      `project_root_missing`, ou provisionner une racine de démo explicite) ; (b) migration **`0028`**
      `kernel_missions.kernel_project_id` (nullable, FK `set null`) + champ `projectId` au contrat de
      création directe ; (c) les 2 routes résolvent via `resolveRootForMission` et **refusent** au lieu de
      `process.cwd()`. *Test* : preuve live étendue — un `file.write` approuvé par `POST /api/cockpit/
      missions/[id]/execute` atterrit dans l'atelier du projet, dépôt `src/` à **0 octet** ; les missions
      directes sans projet sont **refusées** ; suite inchangée, `tsc`/`eslint` **EXIT 0**.
      **Fait le 31/10/2026** — **fourchette propriétaire ratifiée** : (a) « Atelier de démo explicite »
      (mission sans projet qui écrit → **refus nommé** `project_root_missing` au chemin direct ; et pour
      la démo navigateur, un **atelier de démo** réel provisionné au seed, ancré explicitement, jamais un
      repli silencieux D3) ; (b) migration **`0028`** (`kernel_missions.kernel_project_id` uuid nullable,
      FK `ON DELETE SET NULL`, index `(tenant_id, kernel_project_id)`), `schema.ts` aligné,
      `MissionRecord.projectId` + `NewMissionInput.projectId?` + `RawMission.kernelProjectId` +
      `InsertMissionArgs.projectId` + les 2 adaptateurs (postgres + in-memory) ; contrat de création
      `MissionCreateSchema` accepte `projectId` + **garde d'appartenance tenant** (`projectInTenant` →
      `project_not_owned`) aux 2 routes de création ; (c) module `src/lib/kernel/direct-root.ts`
      (`requiresProjectRoot` = discriminant **FR-007** `{file.write, code.execute, test.run}` délégué au
      module pur partagé `capability-tools.ts`, et `resolveConfinedRootOrRefuse` qui LIT la mission
      (tenant-scopée) puis résout via `resolveRootForMission` et **lève** `unprocessable` Nommé AVANT
      dispatch — la machine interdit `queued → failed`, donc la mission reste `queued`, 0 outil, 0 octet) ;
      les 2 routes branchent la garde et passent `projectId` au moteur (liaison d'approbation **SC-005**).
      L'atelier de **démo** : service `src/lib/workspace/demo-atelier.ts` (`seedDemoAtelier` au seed,
      `resolveDemoAtelier` en lecture), endpoint `GET /api/cockpit/demo-atelier` (gated `mission:write`,
      réservé `tenant.isDemo`), `useKelyos` ancre les flux de démo capability sur l'atelier.
      *Preuves* : `apply-0028.mjs` relit colonne/FK/index, **éprouve la FK** (uuid bidon refusé, NULL
      accepté, uuid réel relu), **résidu 0**, 2ᵉ exécution `SKIP`, `APPLY_EXIT=0` ;
      `direct-root.test.ts` **5** (discriminant FR-007 vs lectures ; `unprocessable` portant
      `project_root_missing` AVANT dispatch ; mission scopée tenant ; transmission racine+ancre SC-005) ;
      `useKelyos.devtools.test.ts` repris (mock `getDemoAtelier` + couverture ancrage atelier) ;
      LIVE Neon+disque `scripts/verify-sandbox-t020-live.ts` **100 % OK / EXIT 0 / résidu 0** :
      **D0** ancre persiste & se relit (`projectId` = projet A ; sans ancre → `null`) ; **D1**
      `file.write` **approuvé** (cérémonie 008 réelle pending→approve→reprise) atterrit **DANS**
      `workspace_root` du projet A, **RIEN** à `process.cwd()`, `src/` = **490 fichiers avant = après**
      (SC-002) ; **D2** mission **sans atelier** + capacité → `unprocessable` portant
      `project_root_missing`, mission reste **`queued`**, **0 octet** écrit nulle part ; **D3** cross-tenant
      → `not_found` ; **D4** empreinte scopée projet ≠ empreinte hors scope (SC-005) ; **D5** lectures dépôt
      non confinées ; **ACC** les 2 routes ne contiennent plus `root: process.cwd()`. Gates agrégés : `tsc`
      **EXIT 0**, `eslint` **0 erreur / 47 warnings** préexistants **EXIT 0**, `vitest` **2531 passed /
      22 skipped / 0 échec** `VITEST_EXIT=0`, E2E `workspace-root` **1 passed / EXIT 0**.
- [x] **T019** — Réparer les **13** erreurs `eslint` **préexistantes** (défaut **D-FK-10**) : 10 ×
      `@typescript-eslint/no-explicit-any` (`api/company/lookup/route.test.ts`, `api/company/route.test.ts`,
      `kernel/async-execution.test.ts`, `rag/ingest.test.ts`, `rag/retrieve.test.ts`) et 3 ×
      `react/no-unescaped-entities` (`components/apps/Agents.tsx` L425/L427,
      `components/apps/CatalogueSection.tsx` L174).
      *Test* : `node node_modules/eslint/bin/eslint.js` → **EXIT 0** sur le dépôt entier, et
      **aucune** suppression de règle (`eslint-disable` n'est pas une réparation) ; suite `vitest`
      inchangée après reprise des types.
      **Fait le 31/10/2026** — réparation **par les types**, pas par muselage : les 5 fichiers de test
      reprennent leurs `any` (`Envelope` complet sur `jsonOf` pour les 2 routes, `as unknown as
      AuthContext[...]` pour les 4 casts de `async-execution.test.ts`, `Record<string, unknown>[]`/
      `{ tenantId: string }[]` pour `ingest`/`retrieve`) ; les 3 apostrophes sont échappées en
      `&apos;`. **Aucun** `eslint-disable` ajouté. Preuve mesurée : `eslint` dépôt entier →
      **0 erreur / 47 warnings** préexistants, `ESLINT_EXIT=0` ; `tsc --noEmit` → **EXIT 0** ;
      `vitest run` → **2523 passed / 22 skipped / 0 failed**, `VITEST_EXIT=0` (suite inchangée).

## Ce que la clôture ne pourra pas dire

- « les agents ne peuvent rien casser » — ils peuvent casser **leur projet** ;
- « la sandbox protège le système » — elle délimite un dossier, pas une machine ;
- « le défaut est corrigé partout » — **4** sites de production mesurés (2 orchestrés T007 +
  2 directs T020), pas une promesse d'exhaustivité ; un site découvert plus tard rouvrirait le
  chantier (§8).
