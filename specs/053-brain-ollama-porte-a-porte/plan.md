# Plan d'Implémentation - Feature 053 Brain Ollama de bout en bout

## Vue d'ensemble

Intégrer Ollama comme cerveau principal pour tous les agents Kelyos (Atlas, Sage, Forge, Quill, Iris, Ledger, Echo) via un routeur de cerveau unifié qui priorise Ollama, puis OpenRouter, puis Simulation.

## Architecture

```
Agents (useKelyos.ts)
  ↓
Brain Router (src/lib/brainRouter.ts) — DÉJÀ CRÉÉ
  ↓
├─ 1. Ollama (PRIORITÉ) → /api/brain/ollama
│   - converse: qwen3:1.7b
│   - tools: qwen3:4b
│   - code: qwen2.5-coder:3b
│
├─ 2. OpenRouter (FALLBACK) → /api/chat
│   - deepseek/deepseek-v4.1-flash (défaut)
│
└─ 3. Simulation (DERNIER REPLI) → simEngine
```

## Étapes d'implémentation

### T001 : Finaliser Brain Router
**Fichier:** `src/lib/brainRouter.ts` (DÉJÀ CRÉÉ)
- ✅ Module créé avec routeBrain()
- ✅ Fallback à 3 niveaux implémenté
- ⏸️ Tester et valider

### T002 : Intégrer dans useKelyos.ts - think()
**Fichier:** `src/store/useKelyos.ts` (ligne ~390)
- Remplacer `localComplete()` par `routeBrain()`
- Ajouter rôle approprié (converse/tools/code)
- Logger la source du cerveau
- Gérer les erreurs avec fallback

### T003 : Intégrer dans useKelyos.ts - planMission()
**Fichier:** `src/store/useKelyos.ts` (ligne ~1030)
- Remplacer `simulateOutput()` par `routeBrain()` pour Atlas
- Utiliser rôle `converse`
- Conserver la structure de plan

### T004 : Intégrer dans useKelyos.ts - executeSubtask()
**Fichier:** `src/store/useKelyos.ts` (ligne ~1040)
- Remplacer `localComplete()` par `routeBrain()` pour chaque agent
- Rôle selon l'agent :
  - Forge → `code`
  - Sage, Ledger → `tools`
  - Autres → `converse`
- Conserver les outils spécifiques (runJs, searchWeb, etc.)

### T005 : Validation Ollama
**Fichier:** `scripts/validate-ollama.ts` (DÉJÀ CRÉÉ)
- ✅ Script créé
- ⏸️ Exécuter et valider
- Vérifier qwen3:1.7b, qwen3:4b, qwen2.5-coder:3b

### T006 : Tests unitaires
**Fichier:** `src/lib/brainRouter.test.ts` (À CRÉER)
- Test routage Ollama → succès
- Test routage Ollama → échec → OpenRouter
- Test routage Ollama → échec → OpenRouter → échec → Simulation
- Test fallback explicite

### T007 : Tests d'intégration
**Fichier:** `src/store/useKelyos.brain.test.ts` (À CRÉER)
- Test Atlas avec Brain Ollama
- Test Forge avec Brain Ollama (rôle code)
- Test fallback vers OpenRouter
- Test fallback vers Simulation

### T008 : Mise à jour catalogue
**Fichier:** `src/lib/catalogue/engines.ts` #19
- Mettre à jour le statut de Local LLM
- Ajouter preuves du Brain Router
- Documenter l'architecture

## Dépendances

- Feature 006 (Planner Ollama) — PROVEN-LIVE
- Feature 050 (Voix Q/R Ollama) — Implémentée
- Route `/api/brain/ollama` — Déjà implémentée
- Provider Ollama — Déjà implémenté

## Risques

1. **Latence Ollama** : Modèles locaux peuvent être lents
   - Mitigation : Timeout 60s, fallback automatique

2. **Complexité useKelyos.ts** : Fichier ~2000 lignes
   - Mitigation : Modifications chirurgicales, tests complets

3. **Modèles manquants** : qwen2.5-coder:3b ou qwen3:4b non installés
   - Mitigation : Validation au démarrage, message d'erreur clair

## Critères de succès

1. Tous les agents utilisent Ollama comme cerveau principal
2. Fallback automatique fonctionne (Ollama → OpenRouter → Simulation)
3. Latence acceptable (< 10s conversation, < 15s code)
4. Tests passent (unitaires + intégration)
5. Transparence : source du cerveau visible dans les logs

## Hors périmètre

- Fine-tuning des modèles Ollama
- Personnalisation des prompts par agent
- Interface de configuration Ollama dans Settings
- Optimisation des performances Ollama
