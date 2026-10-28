# Feature 004 — Workflow / Persistent Operator : reprise contrôlée de missions gouvernées

**ID registre** : P035-phase-moteur-07-workflow-persistent · **Type** : feature-sdd · **Statut** : Terminée (LOT 20) — **PROVEN-LIVE** sur serveur réel + Neon (`e2e/lot20-continuation.spec.ts` 5/5, 27 oct. 2026 ; portes tsc/vitest 442/build vertes — voir `tasks.md` « Résultats RÉELS »)
**Moteur concerné** : Workflow / Persistent Operator (`workflow-persistent`, #7) — blocage §E initial
(« Postgres de durabilité actif ») levé de fait : Neon actif, persistance éprouvée LOT 7–17.
**Phase** : PHASE MOTEUR 07 (nomenclature `docs/PLAN-ET-REGISTRE-MOTEURS-KELYOS.md` §5).

## Contexte dépendances (documenté, non réinventé)

- Dépendance unique du catalogue : `operator-core` (#1) — **PROVEN** cockpit+kernel depuis LOT 19.
- `workflow-persistent` est lui-même dépendance bloquante de `proactive-engine` (#8) et
  `notification-event` (#27) : la reprise contrôlée est une fondation de ces phases ultérieures.
- Responsabilités documentées (§E + `engines.ts`) : conversation continuity, state persistence,
  continuation proposal, resumable execution. La persistance d'état **existe déjà** (missions
  orchestrées + journal + transitions atomiques LOT 7–17) : ne pas la réimplémenter.
- Ce qui manque réellement : la **chaîne proposition → acceptation de reprise** et la
  **continuité** (lien filiation parent↔enfant + fil de conversation).

## User Story 1 — Reprise contrôlée d'une mission terminale non réussie

**En tant qu'**opérateur du cockpit, **je veux** qu'une mission orchestrée terminale dont l'issue
n'est pas un succès complet (`partial`, `failed`, `blocked`, `timed_out`, `cancelled`) me soit
restituée avec une **proposition de reprise calculée uniquement depuis les preuves persistées**
(journal d'étapes : étapes déjà `succeeded` réutilisées comme preuve, étapes non réussies à
rejouer), et que je puisse **accepter explicitement** cette reprise, **afin que** l'exécution
reprise reste gouvernée (auth/tenant/scope/registry/journal) sans relance automatique.

**Acceptation**
- US1-AC1 — `GET /api/cockpit/missions/orchestrated/:id/continuation` (session, scope
  `mission:read`, tenant-scopé, 404 sans fuite d'existence) retourne une proposition {éligible,
  raison, étapes à rejouer, étapes réutilisées avec leur état journal, dépendances retirées} —
  dérivée **uniquement** de la mission + du journal persistés. Jamais d'invention.
- US1-AC2 — Une mission `succeeded` ou non terminale (`pending/running/cancel_requested`) est
  **inéligible** : la proposition le dit avec un motif explicite ; `POST` → `409 conflict`.
- US1-AC3 — `POST .../continuation` (scopes `mission:write` + `tool:execute`, origine de confiance)
  crée une **mission enfant** via le même chemin gouverné `submitOrchestratedMission` (validation
  du plan, 202 asynchrone, journal, verdicts LOT 17) — aucune route d'exécution parallèle.
- US1-AC4 — L'idempotence (clé `continuation:<parent>`, unique par tenant) garantit qu'une
  double acceptation ne crée **qu'une** mission enfant ; la seconde requête retourne l'enfant
  existant, sans relance automatique (règle gouvernance LOT 13/17).
- US1-AC5 — Le corps de la reprise peut porter des **correctifs fournis par l'opérateur**
  (`overrides` : outil/args d'étapes désignés) — validés par les mêmes schémas ; le kernel ne
  corrige et n'invente **rien** de lui-même.
- US1-AC6 — Rapport de l'enfant et statut affichés dans le cockpit = état réel relu du kernel ;
  un résultat `partial`/`failed`/`uncertain` de la reprise n'est jamais rendu comme un succès.

## User Story 2 — Continuité de conversation (filiation persistée)

- US2-AC1 — Tables additives : `parent_mission_id` (FK self, `ON DELETE SET NULL`) et
  `conversation_id` sur `kernel_orchestrated_missions` ; migration `0011` idempotente, aucun
  backfill destructif, colonnes nullables (missions existantes inchangées).
- US2-AC2 — À la première acceptation, le parent sans conversation reçoit
  `conversation_id = parent.id` (UPDATE conditionnel atomique `WHERE conversation_id IS NULL`),
  l'enfant porte `parent_mission_id` et le `conversation_id` du fil ; relus API et UI affichent
  la filiation réelle, rien de fabriqué.

## Périmètre

**Inclus** : module pur `continuation.ts` (calcul de proposition, sans I/O), routes GET/POST
continuation, filiation DB additive, méthodes client cockpit, actions store
`proposeGovernedContinuation` / `acceptGovernedContinuation` (garde anti double-acceptation),
bouton « reprise » dans Agents.tsx pour mission orchestrée terminale non réussie, tests unitaires
(simulés) + suite e2e RÉELLE serveur+Neon.
**Exclu** : relance automatique au redémarrage (interdite par la gouvernance LOT 13/17 — la reprise est
toujours une décision humaine explicite) ; reprise de missions simulées `runMission` (moteur
historique intact, ADR-0001) ; persistance du plan par LLM (#3, BLOCKED D6) ; scheduler (#8/#27,
D7 non tranchée) ; UI « historique de conversation » complète (tranche suivante de la phase).

## Contraintes

- Préserver les LOT 7–19 et toutes les modifications non commitées ; **aucun commit/push**.
- Réutiliser state-machine (SM1 : pas de nouvelle table de transitions), transitions atomiques
  existantes, Tool Registry fail-closed, isolation tenant, session HttpOnly same-origin.
- DDL : uniquement `0011` additive et idempotente (colonnes nullables + FK + index).
- Aucune dépendance nouvelle.
- Ne pas déclarer le moteur opérationnel sur la seule base de tests simulés : statut `PROVEN`
  exigé sur serveur réel + Neon pour la chaîne proposition→acceptation.

## Critère de sortie de la feature

`workflow-persistent` passe `INTEGRATED` puis `PROVEN` (validation `PROVEN-LIVE`) lorsque :
1. un test e2e réel (serveur + Neon) montre parent `partial` → proposition éligible fidèle au
   journal → acceptation → enfant créé, filiation persistée (`parent_mission_id`,
   `conversation_id`), enfant mené à un terminal lu honnêtement ;
2. l'idempotence de double acceptation est prouvée en réel (une seule mission enfant) ;
3. inéligibilité (`succeeded`, non terminal) et refus 409 sont prouvés en réel ;
4. auth fail-closed (401/404) maintenue sur les nouvelles routes ;
5. `tsc --noEmit`, `vitest run`, suite Playwright complète et `next build` verts.
Tant que l'e2e réel n'est pas exécuté : statut `CONTRACT-PROVEN` maximum.
