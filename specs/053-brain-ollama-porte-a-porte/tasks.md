# Tâches - Feature 053 Brain Ollama de bout en bout

## Phase 1 : Finalisation Brain Router

- [x] T001 : Créer module `src/lib/brainRouter.ts` avec routeBrain()
- [x] T002 : Implémenter fallback à 3 niveaux (Ollama → OpenRouter → Simulation)
- [ ] T003 : Tester brainRouter.ts avec mocks

## Phase 2 : Intégration dans useKelyos.ts

- [ ] T004 : Importer routeBrain dans useKelyos.ts
- [ ] T005 : Modifier think() pour utiliser routeBrain() avec rôle converse
- [ ] T006 : Modifier planMission() pour utiliser routeBrain() avec rôle converse
- [ ] T007 : Modifier executeSubtask() pour utiliser routeBrain() avec rôle approprié
- [ ] T008 : Ajouter logging de la source du cerveau

## Phase 3 : Validation Ollama

- [x] T009 : Créer script `scripts/validate-ollama.ts`
- [ ] T010 : Exécuter validate-ollama.ts et vérifier qwen3:1.7b
- [ ] T011 : Vérifier qwen3:4b (tools)
- [ ] T012 : Vérifier qwen2.5-coder:3b (code)
- [ ] T013 : Vérifier embeddings nomic-embed-text

## Phase 4 : Tests

- [ ] T014 : Créer `src/lib/brainRouter.test.ts` (tests unitaires)
- [ ] T015 : Créer `src/store/useKelyos.brain.test.ts` (tests d'intégration)
- [ ] T016 : Tester fallback Ollama → OpenRouter
- [ ] T017 : Tester fallback Ollama → OpenRouter → Simulation

## Phase 5 : Catalogue et documentation

- [ ] T018 : Mettre à jour `src/lib/catalogue/engines.ts` #19 Local LLM
- [ ] T019 : Ajouter preuves du Brain Router
- [ ] T020 : Documenter l'architecture dans docs/

## Phase 6 : Validation finale

- [ ] T021 : Exécuter tests unitaires
- [ ] T022 : Exécuter tests d'intégration
- [ ] T023 : Exécuter suite complète vitest
- [ ] T024 : Vérifier TypeScript (tsc --noEmit)
- [ ] T025 : Test manuel avec Ollama réel

## Notes

- Priorité : conversation et code d'abord
- Outils et plans ensuite
- OpenRouter reste disponible comme fallback cloud
- Simulation reste disponible comme dernier repli
- C'est Kelyos, pas Jarvis
