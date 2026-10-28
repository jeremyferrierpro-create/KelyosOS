# Plan : Feature 003 — Intégration cockpit ↔ noyau orchestré (Operator Core)

## Approche

Le backend d'orchestration gouvernée **multi-étapes** et ses routes `/api/cockpit/missions/orchestrated`
sont **déjà PROVEN** (LOT 7/12/13/15/16/17, e2e + Neon). Le client `cockpitClient.ts` expose déjà
`submitOrchestratedMission` / `createAndExecuteOrchestratedSync` / `getOrchestratedMission` /
`getMissionStepJournal` / `cancelOrchestratedMission`. Le **manquant** est la couche qui **pilote**
ces appels depuis le store cockpit et **rend honnêtement** l'étap journalisé (verdicts LOT 17).

On procède **additivement** (aucune refonte de `runMission`/simEngine, licite par ADR-0001) :

1. **Alignement de vocabulaire** (`cockpitClient.ts`) : `StepJournalState` += `uncertain` ;
   `OrchMissionState` couvre déjà `cancel_requested`/`blocked`/`timed_out`. Sans cela l'UI ne peut
   pas représenter les issues LOT 17.
2. **Couche de vue pure** (`src/lib/orchestratedView.ts`) : fonctions pures, testables sans réseau,
   qui mappent un `OrchestratedMissionDTO` + `StepJournalResult` en lignes Markdown **honnêtes**
   (jamais de succès inventé ; `uncertain` ≠ succès).
3. **Action de store** (`useKelyos.runGovernedOrchestrated`) : session démo → soumission d'un **plan
   déterministe** de outils réels **read-only** (ex. `system.info`, sans coût/réseau) → attente
   bornée de l'état terminal → relecture du journal → rendu via la couche de vue. Échec réel
   (`GovernedError`) rendu comme tel, jamais simulé.
4. **Boucle UI + e2e** (tâches à venir) : bouton de pilotage dans `Agents.tsx` + contrôle d'annulation ;
   spec Playwright réel (serveur + Neon) prouvant la voie pilotée.

## Décisions

- **Plan déterministe** pour la première tranche : évite la dépendance `BLOCKED` au LLM (#20/D6)
  tout en exerçant le **vrai** chemin gouverné (DAG, journal, verdicts). La sélection de plan par LLM
  reste une tâche ultérieure `BLOCKED`.
- **Outils read-only** uniquement (`system.info`) : pas d'effets externes ni de coût ; couvre
  l'orchestration multi-étapes + dépendances + journal.
- **Polling borné** : plafonds de temps/d'itérations explicites ; timeout → rendu `timed_out`/`uncertain`
  réel, pas d'invention.

## Risques & gardes

- Regression store/UI → **additif**, nouveaux symboles, `runMission` intact ; suite vitest existante
  (395) doit rester verte.
- Ne pas confondre `submit` (202 async) et rendu immédiat : attendre le terminal OU rendre l'état
  courant honnêtement.
- Strict : `credentials: "same-origin"`, aucun header d'autorisation dans le bundle (déjà le cas).
