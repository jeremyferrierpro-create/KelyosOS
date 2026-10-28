# Plan — Feature 004 (PHASE MOTEUR 07, workflow-persistent)

## Approche

Réutiliser intégralement le chemin gouverné existant (LOT 6–17) : la reprise n'introduit
**aucune nouvelle machine à états** (SM1), aucun nouvel exécuteur, aucune route d'exécution
parallèle. Elle ajoute la brique manquante documentée du moteur #7 : la chaîne
**proposition → acceptation** de reprise, et la **filiation persistée**.

## Décisions techniques (dérivées des artefacts existants)

1. **DDL additive** `drizzle/0011_workflow_continuity.sql` : deux colonnes nullables sur
   `kernel_orchestrated_missions` (`parent_mission_id` uuid FK self `SET NULL`,
   `conversation_id` uuid) + index sur `conversation_id`. Idempotente
   (`IF NOT EXISTS`), appliquée statement-par-statement via un script dédié (précédent :
   `scripts/apply-0004.mjs`, contrainte Neon mono-statement).
2. **Module pur** `src/lib/kernel/continuation.ts` : calcule la proposition depuis
   `(mission, journalRows, overrides?)` — éligibilité = état terminal ∧ ≠ `succeeded` ;
   rejouées = étapes déclarées dont le journal n'est PAS `succeeded` (absent du journal ⇒
   jamais exécutée ⇒ rejouée, consigné tel quel) ; réutilisées = `succeeded` (preuves du
   parent, non re-exécutées) ; dépendances vers des étapes exclues = retirées et **consignées**
   (`droppedDependsOn`). Aucun I/O, testable en unitaire pur.
3. **Acceptation = soumission gouvernée** : la route POST construit le `MissionDef` enfant
   (replay + overrides opérateur validés par le même schéma Zod), passe par
   `submitOrchestratedMission` (validation + création `pending`) puis `runOrchestratedMission`
   (claim atomique `pending→running`, journal, verdicts). Signature étendue de façon additive :
   `lineage?: { parentMissionId, conversationId }`.
4. **Idempotence** : clé `continuation:<parentId>` par tenant → double acceptation retourne le
   même enfant, sans seconde exécution (claim atomique + `findByIdempotencyKey`).
5. **Conversation** : au moment de l'acceptation, `UPDATE … SET conversation_id = :parentId
   WHERE id = :parentId AND tenant_id = :t AND conversation_id IS NULL` (atomique,
   sans régression sur les lignes déjà filées), puis l'enfant porte `parent_mission_id = :parentId`,
   `conversation_id = conversationId`.
6. **Client + store + UI** : méthodes `getContinuationProposal` / `acceptContinuation` dans
   `cockpitClient.ts` (same-origin, cookie HttpOnly) ; actions store
   `proposeGovernedContinuation` / `acceptGovernedContinuation` (garde `activeMissionId` : pas
   d'acceptation pendant une mission en cours) ; Agents.tsx : bouton « Proposer une reprise »
   (mission orchestrée terminale non réussie avec `remoteId`) puis panneau proposition + bouton
   d'acceptation ; le rendu suit `orchestratedView` (jamais de succès fabriqué).

## Risques et garde-fous

- **Course terminaison/annulation** : l'acceptation relit la mission au moment du POST ; si
  l'état n'est plus éligible, `409 conflict` (relire, jamais deviner).
- **$ref vers une étape réutilisée** : un replay partiel peut casser les références
  `$ref:<step>.output` (l'étape réutilisée n'est pas ré-exécutée dans l'enfant). Telle quelle,
  l'orchestrateur échoue honnêtement (`REF_NOT_FOUND` → étape `FAILED`) ; la proposition le
  signale (`replaySteps` contenant des args `$ref` pendents). Corriger = override opérateur
  explicite (US1-AC5), jamais correction automatique.
- **Aucune relance automatique** : le kernel ne reprend jamais rien seul ; la reprise est
  précédée d'une lecture humaine de la proposition dans le cockpit.

## Preuve

- Unitaire simulé : `continuation.test.ts` (éligibilités, replay, dépendances retirées,
  overrides, journal manquant) + tests store (mock client) — couche **SIMULÉE**.
- E2E RÉEL (serveur + Neon, `e2e/lot20-continuation.spec.ts`) : parent déterministe `partial`
  (s1 `system.info` ✓, s2 outil inconnu ✗ → FAILED au dispatch, jamais au submit) → proposition
  fidèle → acceptation avec override → enfant `succeeded` → filiation relu via API → double
  acceptation idempotente → 409 sur parent `succeeded`/non terminal → 401/404 → nettoyage borné
  aux UUID collectés.
