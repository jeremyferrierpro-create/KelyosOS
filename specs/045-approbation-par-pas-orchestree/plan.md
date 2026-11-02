# Implementation Plan: Approbation humaine par pas dans le chemin orchestré (D-FK-11)

**Branch**: `045-approbation-par-pas-orchestree` | **Date**: 2026-11-01 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `specs/045-approbation-par-pas-orchestree/spec.md`

## Summary

Fermer **D-FK-11** : reproduire dans le dispatcher orchestré la garde d'approbation
humaine déjà prouvée sur le chemin mono-outil (`execution.ts` L149–208, specs/008/#055),
selon la forme **(a) « par pas »** ratifiée par le propriétaire le 01/11/2026. Chaque
étape dont l'outil est `high` (`riskRequiresApproval`) est précédée d'un contrôle
d'empreinte (`argsHash` outil + args résolus + projet + **stepId**) ; à défaut
d'approbation valide, une demande `pending` est persistée **liée à l'étape**, la mission
passe `running → awaiting_approval` (CAS), l'outil n'est **jamais** appelé, et la reprise
est une action **humaine explicite** (`resume`) qui recharge les résultats des étapes
réussies depuis le journal persisté.

## Technical Context

**Language/Version**: TypeScript 5.x strict, Next.js App Router (route handlers), Node 20+

**Primary Dependencies**: Drizzle ORM + `postgres` (Neon), zod (contrats), vitest (unitaires), Playwright (E2E)

**Storage**: PostgreSQL (Neon) — nouvelle table **additive** `kernel_orchestrated_mission_approvals` (migration `0029`) ; aucune table existante modifiée (principe VI)

**Testing**: vitest (purs + magasins en mémoire + routes avec dépendances simulées), scripts de preuve live (`scripts/verify-*.ts` sur Neon réel), Playwright E2E navigateur sur `localhost:3777`

**Target Platform**: application web Kelyos (cockpit), serveur `next dev`/`next start` single-process

**Project Type**: web application (Next.js + PostgreSQL)

**Constraints**: atomicité CAS (principe I), reprise conservatrice — jamais de relance
automatique (principe II), isolation tenant EN requête + 404 anti-énumération (principe III),
erreurs assainies ≤ 300 car., empreinte jamais exposée (principe IV), additif seulement
(principe VI), 5 portes agrégées (principe V)

**Scale/Scope**: 1 migration, ~8 modules modifiés/ajoutés côté noyau, 3 routes, 1 client
navigateur, 1 panneau UI, ~35–45 tests unitaires, 1 épreuve live, 1 spec E2E

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

| Principe | Vérification |
|----------|---------------|
| I — Atomicité | Toute transition d'état passe par `updateMissionState` (`UPDATE … WHERE state IN (sources) RETURNING`) et toute décision par CAS `pending → approved/denied`. Aucun SELECT-then-UPDATE. ✔ par design |
| II — Reprise conservatrice | `awaiting_approval` est un état **non terminal stable** : `reconcileStaleMissions` ne cible que `running`/`cancel_requested` (mesuré, orchestrated-store L828) ; la reprise est uniquement l'action humaine `resume`. ✔ |
| III — Isolation tenant | Toutes les nouvelles requêtes filtrent `tenant_id` ; routes = mission d'un autre tenant → 404 (`KernelError.notFound`, message identique à l'absent). ✔ |
| IV — Erreurs assainies | Projections des demandes **sans** `argsHash` ni args bruts (patron `sanitizeApproval` #008) ; messages ≤ 300 car. ✔ |
| V — Portes | `tsc --noEmit`, `eslint`, `vitest run`, `playwright` (ciblées + complète avec écarts dits), `race-atomicity.mjs`, `next build`. ✔ planifiées en clôture |
| VI — Additif seulement | Nouvelle table, nouveaux états dans les tables de transitions applicatives (aucune relaxation), nouveaux deps optionnels (`approvalGate?`), nouvelles routes. Le chemin mono-outil #008 et les plans sans outil `high` sont byte-à-byte inchangés. ✔ |
| VII — Commits | Aucun commit/push sans demande explicite du propriétaire. ✔ |

**Aucune violation — pas de Complexity Tracking.**

## Project Structure

### Documentation (this feature)

```text
specs/045-approbation-par-pas-orchestree/
├── spec.md
├── plan.md              # ce fichier
├── research.md          # Phase 0 — mesures et décisions techniques
├── data-model.md        # Phase 1 — table 0029 + entités
├── contracts/
│   └── approval-gate.md # Phase 1 — contrat de la garde par pas (états, CAS, routes)
├── quickstart.md        # Phase 1 — cérémonie de preuve
└── tasks.md             # Phase 2 (/speckit.tasks)
```

### Source Code (repository root)

```text
drizzle/
└── 0029_orchestrated_mission_approvals.sql   # NOUVEAU — table additive
scripts/
└── apply-0029.mjs                            # NOUVEAU — application idempotence + preuve FK en base
src/lib/kernel/
├── approval.ts                # MODIFIÉ additif — ApprovalScope.stepId?, orchestratedApprovalScope()
├── orchestrated-approval.ts   # NOUVEAU — module PUR : sanitize, vues, règles de décidabilité
├── orchestrated-approvalstore.ts # NOUVEAU — store des demandes orchestrées (postgres + mémoire, CAS première fait foi)
├── state-machine.ts           # MODIFIÉ additif — "awaiting_approval" (mission), "AWAITING_APPROVAL" (moteur), transitions
├── orchestrator.ts            # MODIFIÉ additif — deps.approvalGate?, pause dans la boucle, report.awaiting?
├── orchestrated-store.ts      # MODIFIÉ additif — gate câblé (run + sync), resumeOrchestratedMission, pré-remplissage
src/app/api/cockpit/missions/orchestrated/
├── [id]/approvals/route.ts                    # NOUVEAU — GET liste assainie (mission:read)
├── [id]/approvals/[approvalId]/decision/route.ts # NOUVEAU — POST approve|deny (mission:write + tool:execute, resumed:false)
└── [id]/resume/route.ts                       # NOUVEAU — POST reprise humaine (mission:write + tool:execute)
src/lib/
└── orchestratedApprovalClient.ts  # NOUVEAU — client navigateur pur fail-fermé (patron approvalClient.ts)
src/components/apps/
└── Agents.tsx                    # MODIFIÉ additif — panneau {demandes, Approuver, Refuser, Reprendre}
src/hooks (ou store client missions)
└── mapping d'état                # MODIFIÉ additif — "awaiting_approval" reconnu (GouvernedState côté client si besoin)
e2e/
└── orchestrated-approval.spec.ts # NOUVEAU — cérémonie navigateur approuver + rejeter
scripts/
└── verify-approval-orchestrated-live.ts # NOUVEAU — épreuve Neon (0 effet avant décision, pauses séquentielles)
```

**Structure Decision**: aucune nouvelle arborescence — chaque artefact se pose dans le
patron exact de son voisin (0029 à côté de 0028, store à côté d'`orchestrated-store.ts`,
route à côté de `[id]/cancel`, client à côté d'`approvalClient.ts`). C-124 est la
continuité de #008/#055 appliquée au second chemin d'exécution, pas un sous-produit.

## Phase 0 — Research (voir research.md pour les mesures complètes)

Décisions techniques, chacune adossée à une mesure du terrain :

1. **Table dédiée plutôt que réutilisation** : `kernel_mission_approvals.mission_id` porte
   une FK `→ kernel_missions` (mesuré `schema.ts` L594–596) ; y loger une mission
   orchestrée est structurellement impossible. → migration `0029` additive
   `kernel_orchestrated_mission_approvals` (FK `→ kernel_orchestrated_missions ON DELETE
   CASCADE`, colonne `step_id`, index unique **partiel** `WHERE status='pending'` sur
   `(tenant_id, mission_id, step_id, tool, args_hash)`), miroir du design éprouvé de `0014`.
2. **Empreinte par pas** : `ApprovalScope` gagne `stepId?: string` (additif). Le segment
   scope n'est ajouté à l'empreinte que si une clé est **définie** (propriété déjà prouvée
   008/055) → le chemin mono (scope `{projectId?}`) rend les mêmes octets ; l'empreinte
   orchestrée porte `{ projectId, stepId }` — deux pas `high` avec les mêmes args dans la
   même mission ont des empreintes **distinctes** (sémantique « par pas »).
3. **Insertion de la garde** : dans la boucle `orchestrateMission`, **après**
   `resolveArgs` (L493–509) et **avant** `deps.onStepStart` (L512). L'étape en attente
   reste `pending` au journal (jamais claimée, jamais complétée) — la reprise la
   rejouera depuis le journal sans écriture contradictoire avec `STEP_VALID_TRANSITIONS`.
4. **Dépendance injectée** : `OrchestratorDeps.approvalGate?(ctx) => Promise<"run" | "pause">`
   — l'orchestrateur reste sans I/O ; le câblage base/mémoire appartient à
   `orchestrated-store.ts` (patron `cancelCheck`, LOT 10). `priorResults?` additif pour la reprise.
5. **Signalement de la pause** : `MissionReport.overallState` gagne `"AWAITING_APPROVAL"`
   (additif, énumération TypeScript sans impact wire) et `report.awaiting?: { stepId, tool }`.
   La boucle `break` sans synthétiser les étapes restantes (elles restent `pending` au
   journal). La pause **n'écrit pas** de rapport partiel en base (SM6 rendrait le refus
   `incomplete_report` ; l'état awaiting est non terminal et le rapport sera écrit à la
   terminaison effective).
6. **États de mission** : `OrchMissionState` += `"awaiting_approval"` ; transitions :
   `running → {awaiting_approval}`, `awaiting_approval → {running, failed, cancel_requested}`,
   `cancel_requested → {awaiting_approval}` (course annulation/garde : la pause est
   admise depuis l'état observable). Sans CHECK en base (mesuré, `varchar(20)`), la table
   de transitions applicative reste l'autorité unique (SM1).
7. **Reprise humaine** : `resumeOrchestratedMission(auth, missionId)` — relit la
   déclaration (`kernel_orchestrated_missions.declaration` = `MissionDef` rejouable,
   mesuré), construit `priorResults` depuis `listStepJournal` (les `succeeded` portent
   `result` JSONB = la sortie de l'outil, mesuré `buildJournalHooks` L56–59 ; `$ref` lit
   `stepResult.output`, mesuré `resolveValue`), CAS `awaiting_approval → running`, puis
   `orchestrateMission(def, { priorResults, approvalGate, … })`. Les empreintes encore
   `pending`/`expired` repausent la mission (pause suivante) ; une décision `deny` a déjà
   terminé la mission en `failed` (pas de reprise possible).
8. **Fail-closed en mode mémoire** : comme #008, si la persistance des approbations est
   indisponible, un pas `high` est **refusé** (`KernelError.unavailable`, mission `failed`,
   message nommé) — jamais exécuté. Le store des demandes a une variante mémoire alignée
   sur `memoryStore` du magasin (utilisée par les tests et le fallback), le refus
   « indisponible » restant la règle du chemin **sans store**.
9. **Routes** : trois nouvelles routes gouvernées dans le patron exact des routes
   approvals mono (`assertTrustedOrigin` → `resolveAuth(sessionBearer)` → `requireScope`
   → appartenance mission+tenant → CAS → réponse assainie). `deny` = CAS `approved|denied`
   puis `updateMissionState(… "failed", { error: { code: "denied", … } })` **sans**
   rapport (SM6 ne s'applique pas en l'absence de patch.report — vérifié).
   `approve` ne déclenche rien, `resumed: false` contractuel.
10. **Surface navigateur** : panneau additif dans `Agents.tsx` (l'application orchestrée
    y vit ; invariants 11 et « effet écran nommé ») sur le patron des panneaux LOT 19/20 :
    quand la mission vue est `awaiting_approval` → liste des demandes (vue assainie,
    étapes, outil, risque, expiration), boutons Approuver / Refuser par demande, bouton
    Reprendre, issues rendues **telles quelles** (échec de décision jamais masqué).

## Phase 1 — Data Model & Contracts

- [data-model.md](./data-model.md) — table `0029`, entités, invariants d'index.
- [contracts/approval-gate.md](./contracts/approval-gate.md) — contrat d'états/transitions,
  réponses de routes, vocabulaire d'erreurs, propriétés testables (C1…C8).
- [quickstart.md](./quickstart.md) — comment rejouer la cérémonie de preuve.

## Phase 2 — Tasks

`tasks.md` (généré par `/speckit.tasks`) — phases : 0 setup/migration, 1 modules purs +
stores, 2 garde dans l'orchestrateur + resume, 3 routes, 4 client + UI, 5 preuves live +
E2E, 6 portes et registres.

## Complexity Tracking

> Aucune violation de constitution — section non remplie.
