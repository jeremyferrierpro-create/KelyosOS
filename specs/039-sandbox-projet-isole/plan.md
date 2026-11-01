# 039 · Plan d'implémentation — sandbox par projet

**Feature** : `specs/039-sandbox-projet-isole` · **Unité** : P063 · **Chantier** : C-118
**Spec** : `spec.md` (FR-001..FR-017, SC-001..SC-007, décisions D1..D7)
**Nature** : corrective et additive. Aucune portée nouvelle, aucune `AppId` nouvelle,
aucun comportement de `resolveWithinRoot` retiré.
**Gates** : `tsc` 0 · `eslint` 0 · vitest **≥ 2444 + 15** · E2E **1/1** · `verify-sandbox-live.ts` EXIT 0, résidu 0.

## 1. Fichiers touchés

| fichier | nature | rôle |
|---|---|---|
| `drizzle/0026_project_workspace.sql` | **créé** | `kernel_projects.workspace_root` (texte, nullable) + deux `CHECK`. Additif, aucune colonne modifiée |
| `src/lib/db/schema.ts` | modifié | **ajouté après coup** : `workspaceRoot: text(...)` + les deux `check()`. Le plan oubliait ce fichier ; sans lui, la colonne existe en base mais reste **inatteignable** par le modèle typé Drizzle (et par la route de provisionnement) — le dépôt tient `schema.ts` et le SQL **en vis-à-vis** (cf. commentaires des migrations 0015 et 0019) |
| `scripts/apply-0026.mjs` | **créé** | application idempotente + vérification structurelle (`100 % OK`, résidu 0) |
| `src/lib/workspace/root.ts` | **créé** | **module pur** : résolution, confinement, refus nommés. Aucune I/O, aucun `process.cwd()` |
| `src/lib/workspace/root.test.ts` | **créé** | **15** tests unitaires, **verts** dès le premier jet (`15 passed`) — dont un par refus nommé et le confinement |
| `src/lib/kernel/orchestrator.ts` | modifié | **corrigé le 31/10 (mesure)** : `OrchestratorDeps.root` est **déjà obligatoire** (`root: string`, L102) — le plan supposait à tort un `ExecutionContext.root?: string` optionnel qui **n'existe pas**. La vraie pièce manquante est l'**ancre** : `MissionDef` (L51) n'a **aucun** `projectId` → ajouté |
| `src/app/api/cockpit/missions/orchestrated/route.ts` | modifié | `OrchestratedMissionCreateSchema` n'a **aucun** `projectId` → ajouté (champ **optionnel nullable** pour rétro-compatibilité : une mission sans projet ne peut pas écrire, elle est refusée `project_root_missing`, pas exécutée sur `process.cwd()`) |
| `drizzle/0027_orchestrated_mission_project.sql` | **créé** | **additif** : colonne nullable `kernel_project_id` sur `kernel_orchestrated_missions` (référence `kernel_projects`, `onDelete: set null`) — la table **n'a aujourd'hui aucun lien projet** (mesuré : colonnes = tenant, principal, correlation, goal, state, declaration, report, error, idempotency, contract, executor, parent, conversation) |
| `src/lib/db/schema.ts` | modifié | `kernelProjectId` ajouté à `orchestratedMissions` (vis-à-vis du SQL 0027) |
| `scripts/apply-0027.mjs` | **créé** | application idempotente de `0027` + vérification structurelle (colonne + FK relues, résidu 0) |
| `src/lib/kernel/approval.ts` | modifié | `argsHash(tool, args, scope?)` : `scope` optionnel, **rétro-compatible** |
| `src/lib/kernel/config.ts` | modifié | **T007** : getter `workshopRoot()` (lit `KELYOS_WORKSHOP_ROOT`, fail-closed → `null` si absent/vide) |
| `src/lib/workspace/service.ts` | **créé** | **T007** : `resolveRootForMission(tenantId, projectId)` — la brique qui relie l'ancre au disque. Lit `workspace_root` du projet (scopé tenant), branche les sondes fs réelles, délègue la décision au module pur. **Aucun repli sur `process.cwd()`** |
| `src/lib/workspace/service.test.ts` | **créé** | **T007** : **7** refus nommés à la couche SOURCES/branchement (sans `projectId`, sans base, 0 ligne → `project_not_found`, `workshop_root_missing`, racine NULL, hors atelier, nominal confiné) |
| `scripts/verify-sandbox-t007-live.ts` | **créé** | **T007** : preuve LIVE Neon + vrai disque — résolution sur atelier hors dépôt, `file.write` confiné (dépôt à 0 octet), refus terminal 0 outil, cross-tenant, `project_not_owned`, résidu 0 |
| `src/lib/kernel/orchestrated-store.ts` | modifié | **T007** : les **2 sites de production** (`runOrchestratedMission`, `executeOrchestratedMission`) résolvent la racine via `resolveRootForMission` et la transmettent (`root: resolution.root`) — plus **jamais** `process.cwd()` ; refus = `failed` terminal nommé, 0 outil exécuté |
| `src/lib/kernel/tools-dev.ts` | modifié | `file.write` refuse sans `projectId` ; `code.execute`/`test.run` prennent `cwd` = racine résolue |
| **11** fichiers `*.test.ts` de `src/lib/kernel/` | modifiés | les **55** appels `process.cwd()` (comptés le 31/10 : `git grep -o` = 55 sur 11 fichiers, et **non** 9 comme l'écrivait le plan) passent une racine **temporaire** explicite |
| `src/app/api/projects/[id]/workspace/route.ts` | **créé** | `GET` état (lecture) + `POST` provisionnement (gouvernés) |
| `src/app/api/projects/[id]/workspace/route.test.ts` | **créé** | **16** tests de contrat HTTP (8 GET / 8 POST : 401/403/400/404-anti-énum, 4 états, 201/409/422, « dépôt jamais appelé » sur refus) |
| `src/lib/workspace/admin.ts` | **créé** | service **serveur-only** branché par les routes : `readWorkspaceState` (projette les 4 états honnêtes via le module pur + fs réel) + `provisionWorkspaceRoot` (réclamation **atomique** `UPDATE … IS NULL RETURNING`, mkdir **après** réclamation, rollback) |
| `src/lib/kernel/errors.ts` | modifié | **additif** : code `unprocessable` (**422**) + `KernelError.unprocessable` (refus sémantique Nommé, hors périmètre des routes existantes) |
| `src/lib/projects/workspace-input.ts` | **créé** | validation d'entrée pure + refus typés |
| `src/lib/projects/workspace-client.ts` | **créé** | parseur **pur** fail-fermé de la réponse |
| `src/lib/projects/workspace-view.ts` | **créé** | **module PUR** du modèle de rendu de l'atelier (`projectWorkspaceView(view,{canWrite})`) — la DÉCISION d'affichage du bouton, testée en node (le `vitest.config.ts` est `node`, pas de DOM) |
| `src/lib/projects/workspace-view.test.ts` | **créé** | **5** tests purs : `missing`+`write`→formulaire ; `missing`-`write`→aucun bouton +`hint` ; `provisioned`/`refused`/`unreadable`→aucun bouton |
| `src/lib/projects/workspaceClient.ts` | **créé** | client **navigateur** (`fetchWorkspaceState`, `provisionWorkspace`) — same-origin, aucun bearer manipulé, refus levé TEL QUEL, parsing fail-fermé |
| `src/components/apps/WorkspaceRootPanel.tsx` | **créé** | panneau additif : 4 états, aperçu du chemin, refus en clair |
| `src/components/apps/Workspaces.tsx` | modifié | **additif** : le panneau s'accroche sous la carte du projet (patron `ProductionSection`) |
| `scripts/verify-sandbox-live.ts` | **créé** | preuve live 2 tenants / 2 projets / 7 refus / dépôt à 0 octet |
| `e2e/workspace-root.spec.ts` | **créé** | SC-007 : état, provisionnement, second refus, 0 erreur console |

## 2. Modèle (migration 0026, additive)

```sql
ALTER TABLE "kernel_projects"
  ADD COLUMN IF NOT EXISTS "workspace_root" text;

ALTER TABLE "kernel_projects"
  ADD CONSTRAINT "kernel_projects_workspace_root_not_empty"
  CHECK ("workspace_root" IS NULL OR btrim("workspace_root") <> '');

ALTER TABLE "kernel_projects"
  ADD CONSTRAINT "kernel_projects_workspace_root_absolute"
  CHECK ("workspace_root" IS NULL
         OR "workspace_root" ~ '^([A-Za-z]:[\\/]|/)');
```

- **Aucune** colonne retirée, **aucune** ligne touchée : les 3 projets existants restent à `NULL`
  (état `absente`, honnête) — c'est la décision D4, pas un oubli de reprise.
- **Immutabilité par réclamation atomique**, pas par trigger : le provisionnement est un
  `UPDATE … WHERE workspace_root IS NULL RETURNING *`. Un second appel rend **0 ligne** →
  refus `already_provisioned`, sans verrou applicatif (patron P028/P030).

## 3. Module pur `src/lib/workspace/root.ts`

```ts
export type RootRefusal =
  | "workshop_root_missing" | "workshop_root_not_a_directory"
  | "project_root_missing" | "root_outside_workshop"
  | "root_not_a_directory" | "absolute_path_refused"
  | "traversal_refused"     | "reserved_path_refused";

export interface RootProbe {
  workshopRoot: string | null;      // config serveur
  declaredRoot: string | null;      // kernel_projects.workspace_root
  exists: (p: string) => boolean;   // injecté : le module ne touche pas au disque
  realpath: (p: string) => string;  // injecté : symlinks résolus
}

export function resolveProjectRoot(probe: RootProbe): { ok: true; root: string } | { ok: false; refusal: RootRefusal };
export function containment(root: string, candidate: string): "inside" | "outside";
```

Règles, dans cet ordre (premier refus gagne, il est **nommé**) :

1. `workshopRoot` nul ou non répertoire → `workshop_root_missing` / `workshop_root_not_a_directory`.
2. `declaredRoot` nul → `project_root_missing`.
3. chemin relatif → `absolute_path_refused` (une racine relative dépend d'où l'on parle).
4. `realpath(declaredRoot)` hors `realpath(workshopRoot)` → `root_outside_workshop`
   (comparaison après résolution, donc un lien symbolique ne passe pas).
5. existant mais pas répertoire → `root_not_a_directory`.
6. le relatif de `realpath(workshopRoot)` → `realpath(declaredRoot)` contient `..` → `traversal_refused`.
7. segment `node_modules` ou `.git` → `reserved_path_refused`.

Le module **ne lit ni l'environnement ni `process.cwd()`** : il reçoit `exists`/`realpath`
injectés. Le test peut donc éprouver les 7 refus **sans créer un seul dossier**.

## 4. Contexte d'exécution

> **Correction mesurée du 31/10** — le plan d'origine écrivait : « `ExecutionContext.root?: string`
> optionnel → devient obligatoire ». **Ce type n'existe pas** (`grep ExecutionContext src/` = 0)
> et `root` est **déjà** `root: string` (obligatoire) dans les trois porteurs réels
> (`ToolRunContext` `tools.ts` L31, `ExecuteDeps` `execution.ts` L46, `OrchestratorDeps`
> `orchestrator.ts` L102). Rendre `root` obligatoire = **no-op**. Le vrai bloqueur D-FK-06 est
> l'**absence d'ancre mission → projet** : `MissionDef` n'a pas de `projectId`, la table
> `kernel_orchestrated_missions` n'a pas de colonne projet, la route n'en reçoit pas — donc rien
> à partir de quoi résoudre une racine. La correction ci-dessous remplace la fausse étape.

```ts
// MissionDef — l'ancre naît ici
export interface MissionDef {
  id: string;
  goal: string;
  projectId?: string;    // NOUVEAU — nullable : une mission sans projet ne peut pas écrire
  steps: MissionStepDef[];
  // …inchangé
}
```

`orchestrated-store.ts` (L586, L684) : remplacer `root: process.cwd()` par l'appel de service
`resolveRootForMission(tenantId, projectId)`, qui lit `kernel_projects` (via la colonne
`kernel_project_id` de la mission, migration 0027) **avant** l'exécution et rend le refus au lieu
de lancer la mission. Un refus est **terminal** : `projectId` absent → `project_root_missing` ;
la mission échoue en nommant le refus, elle ne s'exécute **jamais** sur `process.cwd()`.

## 5. Approbation d'écriture (FR-009)

`argsHash(tool, args, scope?)` — `scope` devient `{ projectId }` pour `file.write` uniquement.
Sans `scope`, le hash est **identique** à aujourd'hui (rétro-compatibilité des preuves 008/055).
Une approbation dont le scope ne porte pas de `projectId` est **invalide** pour `file.write` :
elle est refusée, pas rejouée.

## 6. Routes (gouvernées, isolation par tenant)

| route | méthode | portée | rendu |
|---|---|---|---|
| `/api/projects/[id]/workspace` | `GET` | `project:read` | `{ state: "provisioned" \| "missing" \| "refused" \| "unreadable", root?, refusal? }` — chemin **affiché**, jamais un document, jamais un secret |
| `/api/projects/[id]/workspace` | `POST` | `project:write` | `{ ok: true, root }` · `409 already_provisioned` · `422` refus nommé · `404 project_not_found` (identique à un id inconnu) |

`runGuarded` + `baseContext` + tenant **du serveur**, jamais du corps. Aucune portée nouvelle :
le provisionnement écrit un champ de `kernel_projects`, domaine déjà couvert par `project:write`
(alternative « portée `workspace:write` » rejetée, §9).

## 7. Écran (additif, dans *Espaces*)

- Sous chaque carte de projet : une ligne d'état, quatre valeurs, **lues** au serveur.
- Bouton « Provisionner l'atelier » **seulement** si `project:write` et état `missing`.
- Dialogue : nom de dossier → **aperçu du chemin résolu** → confirmation → résultat ou **refus en clair**.
- Aucun `alert`, aucune valeur optimiste, aucun bouton qui échoue en 403.
- Ajout **dans** `Workspaces.tsx`, sans `AppId`, sans onglet retiré (FR-017).

## 8. Ordre d'exécution (10 étapes)

1. Migration `0026` + `apply-0026.mjs` (vérification structurelle, résidu 0) — **FAIT** le 31/10/2026 :
   `APPLY_EXIT=0`, **4 gardes éprouvées en base**, **2 chemins absolus relus**, **résidu 0**
   (3 lignes avant = 3 lignes après), 2ᵉ exécution `SKIP` `EXIT 0` ; `schema.ts` aligné ;
   `tsc` **EXIT 0**, `vitest` sur `workspace`+`catalogue`+`db` **127 passed / 0 échec**.
2. Module pur `root.ts` + **15** tests (8 refus nommés, confinement, cas nominal) — **FAIT** :
   `node vitest run src/lib/workspace/root.test.ts` → **15 passed**, `tsc --noEmit` → **EXIT 0**.
3. **Ancre mission → projet** (le vrai bloqueur, et **pas** un changement de type) :
   migration `0027` (`kernel_orchestrated_missions.kernel_project_id`, additive, nullable) +
   `MissionDef.projectId?` + champ `projectId` dans `OrchestratedMissionCreateSchema` +
   `schema.ts` aligné. **Attention** : un `root` **déjà** obligatoire et un `projectId`
   **optionnel** ne cassent **rien** au compilateur — la reprise des sites est un choix
   d'hygiène, pas une erreur de compilation forcée. — **FAIT** le 31/10/2026 : `0027` appliquée
   sur Neon (`APPLY_EXIT=0`, FK **éprouvée en base** : uuid bidon refusé / NULL accepté / uuid
   réel relu, **résidu 0**, 2ᵉ exécution `SKIP`) ; `schema.ts` aligné ; `createOrchestratedMission`
   persiste l'ancre avec **garde de tenant fail-closed** (`project_not_owned`) ; `MissionDef.projectId?`
   + champ UUID validé dans la route. `tsc` **EXIT 0**, `eslint` ciblé **EXIT 0**, `vitest kernel+
   workspace` **507 passed / 18 skipped / 0 échec**.
4. Reprise des **55** sites de test (`root: process.cwd()`) vers une racine **temporaire**
   (`mkdtemp`, nettoyage en `afterAll` par fichier) — changement **volontaire** de ce qu'ils passent,
   pas imposé par le type. **FAIT** le 31/10/2026 : helper `src/lib/kernel/test-root.ts`, **10**
   fichiers branchés, **51** sites `root:` → `TMP_ROOT` ; les `process.cwd()` restants sont
   uniquement les **lectures réelles du dépôt** (`tools-dev.test.ts`, `execution.test.ts`
   `project.analyze`/`runAnalyze`) — exception nommée. `tsc` **0**, `eslint` ciblé **0** (8 warnings
   préexistants), `vitest src/lib/kernel` **492 passed / 18 skipped / 0 échec**, suite complète
   **2466 passed / 0 échec**, `VITEST_EXIT=0`.
5. `resolveRootForMission(tenantId, projectId)` dans `orchestrated-store.ts` (L586, L684) : la
   racine est **lue depuis `kernel_projects`**, un `projectId` absent ou une racine non
   provisionnée est un **refus terminal** (`project_root_missing`) — plus **jamais** `process.cwd()`.
   — **FAIT** le 31/10/2026 : service `src/lib/workspace/service.ts` (`resolveRootForMission`,
   fail-closed, cross-tenant → `project_not_found`, délègue le fond au module pur `root.ts`) ;
   getter `workshopRoot()` dans `config.ts` (`KELYOS_WORKSHOP_ROOT`, `null` si absent — jamais de
   repli) ; **les deux sites** (`runOrchestratedMission`, `executeOrchestratedMission`) résolvent la
   racine **avant** le contrôleur, un refus passe la mission en `failed` en NOMMANT le refus et
   **n'exécute aucun outil** (`root: resolution.root`, plus `process.cwd()`). Preuves : tests de
   refus `workspace/service.test.ts` (**7** passés) + `orchestrated-store.test.ts` repris au contrat
   de refus terminal (**3** sites dont le `unknown_tool` N'EST PLUS atteint — la porte de racine est
   en amont du registre) ; les mécaniques de magasin (`async-execution`, `orchestrated-integration`,
   `step-journal-lot16`) conservées en simulant le **collègue** de résolution (le confinement est
   éprouvé ailleurs, pas contourné). Gates : `tsc` **EXIT 0**, `eslint` **EXIT 0** (3 avertissements
   préexistants non touchés), `vitest` complet **2466 passed / 22 skipped / 0 échec**. LIVE Neon
   `scripts/verify-sandbox-t007-live.ts` → **100 % OK** (atelier HORS dépôt, racine résolue sur le
   workspace, `file.write` confiné dans l'atelier et **0 octet dans le dépôt**, mission sans projet
   → `failed`/`project_root_missing` + **0 fichier écrit**, cross-tenant → `project_not_found`, ancre
   étrangère → `project_not_owned`, **résidu 0**) ; et **au navigateur comme un humain** : session
   opérateur autorisée → `POST` 202 → mission relue `state:"failed"`, `error.code:"project_root_missing"`,
   `kernelProjectId:null`, **aucun succès fabriqué**.
6. `argsHash` avec scope + refus d'approbation sans projet. — **FAIT** le 31/10/2026 :
   `argsHash(tool, args, scope?)` n'ajoute le segment `NUL + canonical(scope)` **que** si un
   `projectId` est porté → empreinte **identique** sinon (preuves 008/055) ; règle pure
   `approvalScopeForTool`/`toolRequiresProjectScope` (`file.write` uniquement) ; `ExecuteDeps.projectId?`
   replié dans l'empreinte de la garde (cross-projet / sans-projet → garde non franchie). `tsc` **0**,
   `eslint` ciblé **0**, `vitest src/lib/kernel` **503 passed / 18 skipped / 0 échec**, complet
   **2477 passed / 0 échec** (T008 : +7 purs + 4 liaison).
7. Routes `GET`/`POST` + module d'entrée pur + client pur. — **FAIT** le 31/10/2026 : modules
   purs T009 (`workspace-input.ts` + `workspace-client.ts`, **25** tests) **puis** routes T010/T011
   (`src/app/api/projects/[id]/workspace/route.ts` + service serveur `src/lib/workspace/admin.ts` +
   `route.test.ts` **16** tests). `GET` projette les 4 états (tenant de la session, anti-énum 404,
   `unreadable` nu) ; `POST` valide par la règle pure puis réclame **atomiquement** (201/409/422/404,
   0 écriture sur refus). Taxonomie **additive** : `KernelError.unprocessable` (422).
8. Panneau `WorkspaceRootPanel` dans `Workspaces.tsx`. — **FAIT** le 31/10/2026 : `WorkspaceRootPanel.tsx`
   (`"use client"`, additif, patron `ProductionSection`) lit la projection serveuse et rend le modèle
   PUR `workspace-view.ts::projectWorkspaceView` ; bouton **seulement** sur `missing` **ET** `project:write`
   (lu de `useSession`), sinon on DIT pourquoi ; refus affiché TEL QUEL. Accroche **additive** T013 : une
   import + une ligne `<WorkspaceRootPanel project={project} />` après le `<ProductionSection>` (aucune
   `AppId`, aucune navigation réécrite). La DÉCISION d'écran est testée en node (`workspace-view.test.ts`
   **5**) ; le rendu à l'écran est renvoyé à l'E2E T015. Gates T010-T013 : `tsc` **EXIT 0**, `eslint`
   ciblé 9 fichiers **EXIT 0**, suite complète **2523 passed / 22 skipped / 0 échec** (`VITEST_EXIT=0`,2502 +21), `next build` **EXIT 0** (route `/api/projects/[id]/workspace` enregistrée).
9. `verify-sandbox-live.ts` (2 tenants, 2 projets, 7 refus, dépôt à 0 octet, résidu 0).
   — **FAIT** le 31/10/2026 : preuve LIVE Neon + vrai disque, **20/20 checks OK**, `PROOF_EXIT=0`,
   **résidu 0**. Les **7 refus nommés** obtenus **un par un** (SC-003) : `absolute_path_refused`,
   `traversal_refused`, `root_not_a_directory`, `root_outside_workshop`, `reserved_path_refused`
   (jugés par la résolution réelle `resolveProjectRoot` branchée sur `fs` vrai), `project_not_found`
   (cross-tenant ≡ id inventé) et `project_root_missing` (sans ancre / racine NULL). **STOCK** : la
   base **rejette** une racine relative à la persistance (contrainte `..._absolute`, defense en
   profondeur). **ISO** : `readWorkspaceState` d'un projet B depuis A = `found:false` (FR-006).
   **PRV** : provisionnement confiné sous l'atelier, relecture `provisioned`, second →
   `already_provisioned`, dossier non vide → `folder_not_empty` **0 octet** (FR-013). **ILL** :
   atelier absent → `unreadable`, **0 répertoire créé** (FR-014). **ZERO** : `src/` **485 fichiers
   avant = après** (SC-002). `tsc` **EXIT 0** ; `scripts/` hors collect eslint (preuves live).
10. `e2e/workspace-root.spec.ts` + gates complets + registres.
    — **E2E FAIT** le 31/10/2026 : `e2e/workspace-root.spec.ts`, Playwright RÉEL (serveur + Neon +
    disque), **1 passed / EXIT 0** en 7.7 s (SC-007). `missing` affiché → provisionnement **depuis
    l'écran** (two-step, cible nommée) → `provisionné` avec **chemin affiché** → formulaire disparu
    (second refus à l'écran) → **0** erreur console, **0** requête `/workspace` ≥ 400, résidu **0**.
    `tsc` **EXIT 0**, `eslint` ciblé **EXIT 0**. Reste pour clore la 10 : gates agrégés (T016),
    catalogue `#17` (T017), registres clôture (T018), réparation des **13** `eslint` préexistants
    (T019 / D-FK-10) qui bloquent le `eslint EXIT 0` dépôt entier.

## 9. Alternatives rejetées

| alternative | pourquoi rejetée |
|---|---|
| Variable d'environnement unique (`KELYOS_ROOT`) | une racine globale ne distingue pas deux projets : D1 exige **par projet** |
| Garder `process.cwd()` en repli | c'est le défaut lui-même ; FR-004 impose le refus de programmation |
| Nouvelle portée `workspace:write` | inflation de portées + migration de grants pour un champ du domaine projet ; `project:write` couvre déjà l'écriture de `kernel_projects` |
| Conteneur / `chroot` / VM | hors périmètre assumé (§7 de la spec) : ce serait une unité d'**isolement d'exécution**, pas de chemin |
| Stocker un chemin **relatif** | un relatif dépend du répertoire courant — exactement ce qu'on supprime |
| Deviner une racine pour les 3 projets existants | FR-014 et D4 : on provisionne, on ne devine pas |

## 10. Risques identifiés

| risque | parade |
|---|---|
| Les 55 sites de test cassent d'un coup | `root` obligatoire = erreur de compilation, pas une régression silencieuse ; reprise mécanique, un fichier à la fois |
| Casse Windows (lecteur, séparateurs, casse) | comparaisons après `realpath` + `path.relative`, jamais de comparaison de chaînes brutes |
| Boucle de lien symbolique | `realpath` injecté, une seule résolution, refus si le réel sort de l'atelier |
| CI sans racine d'atelier | les tests passent une racine **temporaire** ; aucun test ne dépend d'un dossier utilisateur |
| La preuve live écrit de vrais dossiers | racines créées sous un dossier temporaire nommé, supprimées à la fin, résidu compté et affiché |
| Régression des preuves 008/055 | `argsHash` sans scope rend le **même** hash qu'avant ; aucun test existant modifié sur ce point |

## 11. Ce que la clôture devra montrer

`tsc` EXIT 0 · `eslint` EXIT 0 · vitest **≥ 2459 verts / 0 échec** · E2E `workspace-root` **1/1** ·
`verify-sandbox-live.ts` **EXIT 0** avec 7 refus nommés, 2 tenants isolés, **0 octet** dans le
dépôt, résidu **0** · `REGISTRE.md` et `CHANTIERS.md` mis à jour · catalogue `#17` : limitation
réécrite (« sandbox = confinement de chemin servi par la racine du projet, pas d'isolement
d'exécution »).
