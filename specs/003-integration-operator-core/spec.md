# Feature 003 — Intégration cockpit ↔ noyau orchestré gouverné (Operator Core)

**ID registre** : P034-lot-18-integration-operator-core · **Type** : feature-sdd · **Statut** : Terminée (LOT 19) — PROVEN sur serveur réel + Neon
**Moteur concerné** : Operator Core (`operator-core`, #1) — limitation unique à solder.

## User Story 1 — Une mission pilotée depuis le cockpit traverse le noyau gouverné

**En tant qu'**utilisateur du cockpit KelyOS, **je veux** lancer une mission multi-étapes dont
l'exécution réelle est **gouvernée** (auth/tenant, Tool Registry fail-closed, journal d'étapes,
verdicts LOT 17 : succès/échec/annulation-démontrée/timeout/incertain), **afin que** ce que je
voie dans l'interface soit l'exécution réelle persistée du kernel, et non une simulation.

**Acceptation**
- US1-AC1 — Le cockpit soumet une mission orchestrée **réelle** au kernel via les routes
  `/api/cockpit/missions/orchestrated` existantes (client same-origin + cookie HttpOnly ; jamais
  de bearer dans le bundle).
- US1-AC2 — L'UI rend, **sans jamais fabriquer de succès**, l'état réel de chaque étape lu dans le
  **journal d'étapes** (`getMissionStepJournal`), y compris les verdicts LOT 17 : `uncertain`,
  `cancelled`, `timed_out`, `blocked`, `failed`.
- US1-AC3 — Le repli **simulé reste licite** (ADR-0001) : il doit être **étiqueté** comme simulé
  et ne jamais masquer un échec réel par une sortie inventée (déjà garanti par `runGovernedMission`).
- US1-AC4 — Une annuation demandée depuis l'UI appelle `cancelOrchestratedMission` ; l'état final
  reflète la distinction LOT 17 (annulation démontrée ≠ issue incertaine).

## User Story 2 — Alignement du vocabulaire d'état client/serveur

- US2-AC1 — Le client cockpit (`cockpitClient.ts`) connaît **tous** les étapes d'étape émis par le
  moteur LOT 17, dont `uncertain`, et tous les états de mission terminaux (`blocked`, `timed_out`,
  `cancel_requested`). Une étape `uncertain` ne peut être rendue comme « succès ».

## Périmètre

**Inclus** : client gouverné multi-étapes (existe côté backend) → **couche de vue** pur testable +
**action de store** qui pilote le kernel réel + rendu honnête + alignement de types + test unitaire.
**Exclu (tâches à venir, non livrées ici)** : basculer `runMission` (agents heuristiques) comme
défaut ; planificateur LLM (`BLOCKED` D6) ; refonte UI complète ; tout commit/push.

## Contraintes

- Préserver les LOT 7–17 et les modifications non commitées ; **aucun commit/push/reset/déploiement**.
- Réutiliser les mécanismes existants ; **aucune dépendance nouvelle** ; **aucune migration DDL**.
- Ne pas déclarer le moteur opérationnel sur la seule base de contrats/stubs/simulés.
- Statuts : `PROVEN` / `CONTRACT-PROVEN` / `BLOCKED` / `NOT_PROVEN` uniquement.

## Critère de sortie de la feature

La voie gouvernée multi-étapes pilotée **depuis le cockpit** est `PROVEN` dès qu'un test e2e réel
(serveur + Neon) montre une mission orchestrée créée par l'UI, son journal d'étapes rendu, et un
verdict LOT 17 non-simulé observable. Tant que l'UI de pilotage (Agents) n'est pas branchée et
l'e2e non exécuté, le statut reste `CONTRACT-PROVEN` (backend) + couche livrée `UNIT-PASSED`.
