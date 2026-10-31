# Plan : Feature 008 — Approbation humaine et garde d'écriture par palier de risque (PHASE MOTEUR 09)

> Conventions : `plan.md` compact (même style que Features 006/007 ; le dépôt ne produit pas le jeu complet `research.md`/`contracts/`/`quickstart.md`). Décisions d'architecture formalisées en **ADR-0005**. Aucun template Spec Kit disponible → artefact rédigé selon la convention réelle du dépôt. `data-model.md` fourni (nouvelle table + machine à états étendue).

## Approche

Le socle d'exécution réelle gouvernée existe et est prouvé : `executeMission` (`src/lib/kernel/execution.ts`) instancie le registre (`buildDefaultRegistry()`), enforce `requireScope`, valide les arguments contre le schéma propre à l'outil, puis **exécute réellement** l'outil sous deadline/annulation et enregistre un terminal honnête via le CAS de l'Operator Core (`operator.ts` + `missionstore.ts`). Le **risque est déjà porté par le contrat** (`ToolDefinition.risk ∈ {low,medium,high}`, `readOnly`).

Le **manquant** du #09 est le **portail d'approbation humaine des écritures sensibles** et l'**état `awaiting_approval`** qui va avec. On procède **additivement** et **sans LLM** (ADR-0001) :

1. Un **module pur** `src/lib/kernel/approval.ts` — classification déterministe `{risk → auto | require_approval}` et **empreinte d'invocation** `argsHash(tool, args)` (SHA-256 canonique bornée). Aucun I/O, testable sans base.
2. La **machine `MissionState`** (`mission.ts`) étendue de `awaiting_approval` (non terminal) ; **aucune transition existante modifiée**.
3. Une **table additive** `kernel_mission_approvals` (migration `0014`) + un **port d'accès** (`approvalstore.ts`, miroir du pattern `missionstore.ts` : adaptateur Neon + adaptateur mémoire + `null` si base non configurée).
4. Le **gate inséré dans `executeMission`** : après `requireScope` + validation d'arguments, **avant** `startMission` — si l'outil exige approbation et qu'aucune approbation **validement liée** (même empreinte, `approved`, non expirée) n'existe, la mission passe `queued → awaiting_approval`, une **demande `pending`** est persistée, et l'outil **n'est pas invoqué** (retour `awaiting_approval` honnête).
5. **Routes gouvernées de décision humaine** : `POST /api/missions/:id/approvals` (liste lecture) et `POST /api/missions/:id/approvals/:approvalId/decision` (approve/deny) — `resolveAuth` + `requireScope` + isolation tenant + **fail-closed expiration** + **première décision fait foi**. La **reprise reste humaine** : après approbation, l'appelant relance `execute` (qui traverse la garde car l'empreinte/approbation est valide) ; **aucun timer/worker** ne reprend.

## Architecture (brique #09)

| Fichier | Rôle | Contrat |
|---|---|---|
| `src/lib/kernel/approval.ts` | **Pur** : `riskRequiresApproval(risk)` (high→true) ; `gateForTool(tool)` → `{decision, reason}` ; `canonicalizeArgs(args)` (borné) ; `argsHash(tool, args)` = SHA-256 hex de `tool + "\0" + canonical(args)` ; constantes `APPROVAL_TTL_MS` (15 min défaut, `process.env` typé/borné). | **server-only** ; aucun LLM/provider ; **aucun** élargissement de scope ; ne devine aucune valeur absente. |
| `src/lib/db/schema.ts` (additif) | Ajout table `kernelMissionApprovals` (`kernel_mission_approvals`) : id, `tenant_id` FK→kernel_tenants cascade, `mission_id` FK→kernel_missions cascade, `correlation_id`, `tool`, `args_hash`, `risk`, `status`, `requested_by`, `decided_by`, `requested_at`, `decided_at`, `expires_at`. | Additif ; n'altère aucune table existante. |
| `src/lib/kernel/approvalstore.ts` | Port `ApprovalStore` + adaptateur Neon + adaptateur **mémoire** (`InMemoryApprovalStore`) + `defaultApprovalStore()` (null si base absente). CAS de décision sur `(id, tenant, status='pending')`. | `WHERE tenant_id` systématique ; ne révèle aucune existence inter-tenant (`getForTenant` null → not_found). |
| `src/lib/kernel/mission.ts` | `MissionState` += `awaiting_approval` ; `ALLOWED.queued += awaiting_approval` ; `awaiting_approval → {running, cancelled, failed}` ; événements += `approval_required`/`approved`/`denied`. | Terminalités existantes **inchangées** ; transitions existantes **non modifiées**. |
| `src/lib/kernel/execution.ts` | **Gate avant `startMission`** (détaillé infra). | Pre-dispatch (inconnu/invalide/hors scope) reste **avant** la garde ; haute priorité fail-closed. |
| `src/app/api/missions/[id]/approvals/route.ts` | `GET` lecture des approbations de la mission (scope lecture, tenant-isolé). | Assaini ; aucun contenu d'autrui. |
| `src/app/api/missions/[id]/approvals/[approvalId]/decision/route.ts` | `POST` `{ decision: "approve" \| "deny" }` (humain, scope écriture + tool:execute, tenant-isolé, fail-closed expiration). | **Jamais automatique** ; première décision fait foi ; n'élargit aucun scope. |

## Gate dans `executeMission` (séquence exacte)

```
getMission (tenant) → tool exist? → catalogue check → requireScope → validateArgs (→ args canonique)
   → if riskRequiresApproval(tool.risk):
         h = argsHash(tool.id, args)
         ap = approvals.findValidApproved(missionId, tenant, tool.id, h)   // approved && expires_at>now
         if not ap:
             pending = approvals.ensurePendingRequest(...)                  // unique (mission,tool,args,pending)
             mission CAS queued→awaiting_approval  (+ event approval_required)
             return { outcome: "awaiting_approval", approvalRequired: true, approval: sanitize(pending) }  // OUTIL JAMAIS INVOQUÉ
         else:
             mission CAS awaiting_approval→running (reprise humaine) puis exécution NORMALE   // ou queued→running si appel direct approuvé
   → else (low/medium) : comportement ACTUEL STRICTEMENT INCHANGÉ (startMission → run → recordTerminal)
```

Note : une mission peut arriver en `queued` (première tentative) **ou** en `awaiting_approval` (reprise après approbation). La garde accepte les deux sources vers `running` ; les outils low/medium ne passent **jamais** par `awaiting_approval`.

## Schéma & migration

- `drizzle/0014_mission_approvals.sql` (**additive**) : `CREATE TABLE kernel_mission_approvals (...)` ; `FK tenant_id → kernel_tenants ON DELETE CASCADE` ; `FK mission_id → kernel_missions ON DELETE CASCADE` ; `INDEX (tenant_id, mission_id)` ; `INDEX (mission_id, status)` ; **index unique partiel** `WHERE status='pending'` sur `(mission_id, tool, args_hash)` (unicité de la demande en attente, anti-accumulation) ; `CHECK status IN ('pending','approved','denied','expired')` ; `--> statement-breakpoint` entre instructions, une statement par aller-retour (contrainte Neon).
- **Enregistrer** dans `scripts/apply-migrations.mjs` (`MIGRATIONS`, `applyNow`) — l'applicateur hash-idempotent l'exécute séquentiellement.
- `kernel_missions.state` (varchar(20), sans CHECK) : **aucune migration** nécessaire pour `awaiting_approval` (16 car.).

## Décisions (rappel ADR-0005)

- **Portail sur la voie d'exécution réelle** (`executeMission`), **pas** sur `runGovernedOrchestrated` (intacte) ni `OrchMissionState`/`state-machine.ts` (LOT 17, hors périmètre).
- **Posture par palier de risque** fondée sur `ToolDefinition.risk` (**générique**, pas une liste d'ids codée) : low/medium auto, high → humaine. Seul `file.write` est high aujourd'hui → **non-régression** des autres outils.
- **`awaiting_approval` additif** à `MissionState` ; reprise **humaine uniquement** (aucun automatisme) — déterminisme + consentement.
- **Approbation liée à l'empreinte** `(tool, args_hash)` : anti-rejeu ; args modifiés → nouvelle approbation.
- **Persistance durable additive** (`kernel_mission_approvals`, migration `0014`) ; **expiration fail-closed** ; **première décision fait foi** (CAS).
- **Aucun élargissement de scope** : `requireScope` reste la seule frontière à la demande comme à la reprise.

## Gates & risques

- **Non-régression** : `execution.test.ts`, `operator.test.ts`, `lot17-reliability.test.ts`, `state-machine*.test.ts` **doivent rester verts** ; `runGovernedOrchestrated` intact (SC-007).
- **Fausse exécution d'écriture** → garde **avant** `startMission`, `file.write` **jamais** invoqué sans approbation valide (SC-001/003). Test dédié : `execute(file.write)` → fichier absent sur disque, mission `awaiting_approval`.
- **Reprise automatique involontaire** → **aucun** timer/worker/poller ; test : après mise en attente sans décision, re-probing → toujours `awaiting_approval`, 0 exécution (SC-005).
- **Fuite/reprise inter-tenant** → `getForTenant`/CAS `WHERE tenant_id` ; décision sur autrui → `not_found`, aucun changement d'état (SC-004).
- **Élargissement de permissions** → `requireScope` conservé sur les deux routes ; approbation valide + scope insuffisant → refus (SC-006).
- **Empreinte ambiguë** → canonicalisation bornée ; non sérialisable/trop volumineux → refus fail-closed (pas d'approbation sur empreinte douteuse).
- **Base non configurée** → `defaultStore`/`defaultMissionStore`/`defaultApprovalStore` null → `unavailable` fail-closed ; aucune approbation fantôme accordée.
- **Déclaration honnête** : #09 `PROVEN`/`PROVEN-LIVE` **uniquement** sur intégration **base réelle Neon** (pending→approve→`file.write` réellement écrit une fois ; deny/expiration → 0 écriture ; isolation 2 tenants). Les mocks **ne prouvent** ni la persistance ni la non-exécution.

## Portes de sortie (principe V)

`node node_modules/typescript/bin/tsc --noEmit` · `node node_modules/vitest/vitest.mjs run` · **intégration réelle** `approval.integration.test.ts` (`describe.skipIf` sans DB) contre **Neon actif** · application migration `0014` vérifiée sur base de dev/test. (Suite Playwright dédiée non exigée V1 — UI de file exclue ; routes gouvernées couvertes par unit + intégration réelle + non-régression. `next build` non lancé en parallèle du `dev :3777`.)

## Hors périmètre V1

UI de file d'approbation, multi-signataires, seuils dynamiques par contenu d'argument, rôles distincts demandeur/approbateur, **enrichissement d'explicabilité/traçabilité (#02, feature suivante)**, **toute modification de `runGovernedOrchestrated`/`state-machine.ts`**, tout commit/push (principe VII).
