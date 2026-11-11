# Feature 053 - Brain Ollama de bout en bout pour Kelyos

## Contexte

Kelyos dispose déjà d'un provider Ollama fonctionnel (`src/lib/planner/providers/ollama.ts`) et d'une route gouvernée (`/api/brain/ollama`). Cependant, les agents n'utilisent pas Ollama comme cerveau principal — ils utilisent WebLLM (qui échoue sur ce poste) ou la simulation.

Cette feature intègre Ollama comme cerveau principal pour **tous les usages** : conversation, code, outils et plans.

## Objectifs

1. **Conversation** : Les agents utilisent Ollama pour les conversations libres avec l'utilisateur
2. **Code** : Les agents utilisent Ollama (qwen2.5-coder:3b) pour générer du code
3. **Outils** : Les agents utilisent Ollama (qwen3:4b) pour les décisions d'outils
4. **Plans** : Le planner utilise Ollama (qwen3:1.7b) pour la décomposition de missions

## Exigences Fonctionnelles

### FR-001 : Brain Router unifié
- Un routeur de cerveau qui choisit automatiquement entre Ollama, OpenRouter et Simulation
- Priorité : Ollama → OpenRouter → Simulation
- Fallback automatique en cas d'échec
- Transparence : la source du cerveau est logguée

### FR-002 : Intégration conversation
- Les agents utilisent `routeBrain()` pour les conversations
- Rôle : `converse` → modèle `qwen3:1.7b`
- Gestion du contexte et de l'historique

### FR-003 : Intégration code
- Forge utilise `routeBrain()` avec rôle `code`
- Modèle : `qwen2.5-coder:3b`
- Génération de code et refactoring

### FR-004 : Intégration outils
- Les agents utilisent `routeBrain()` avec rôle `tools`
- Modèle : `qwen3:4b`
- Décisions d'exécution d'outils

### FR-005 : Intégration plans
- Le planner utilise `routeBrain()` pour la décomposition
- Modèle : `qwen3:1.7b` (converse)
- Plans structurés et cohérents

### FR-006 : Fallback OpenRouter
- Si Ollama est indisponible, basculer vers OpenRouter
- Si OpenRouter échoue, basculer vers Simulation
- Jamais de panne silencieuse

### FR-007 : Validation Ollama
- Vérifier que Ollama tourne au démarrage
- Vérifier que les modèles requis sont installés
- Message d'erreur explicite si Ollama est absent

### FR-008 : Monitoring et transparence
- Logger la source du cerveau pour chaque appel
- Afficher le modèle utilisé dans l'UI
- Compter les fallbacks pour diagnostic

## Exigences Non Fonctionnelles

### NFR-001 : Latence
- Réponse Ollama < 10s pour conversation simple
- Réponse code < 15s
- Timeout configurable (60s par défaut)

### NFR-002 : Fiabilité
- Fallback automatique sans intervention utilisateur
- Jamais de réponse vide sans explication
- Isolation tenant préservée

### NFR-003 : Sécurité
- Bouclage localhost uniquement pour Ollama
- Pas de fuite de données vers cloud sans consentement
- Clés API serveur-side uniquement

## Scénarios d'Usage

### US-001 : Conversation avec Atlas
**En tant qu'utilisateur**, je veux discuter avec Atlas en langage naturel
**Afin que** je puisse poser des questions et recevoir des réponses intelligentes

**Critères d'acceptation :**
- Atlas répond via Ollama (qwen3:1.7b)
- Réponse < 10s
- Historique conservé
- Si Ollama échoue → OpenRouter → Simulation

### US-002 : Forge génère du code
**En tant qu'utilisateur**, je veux que Forge écrive du code pour moi
**Afin que** je puisse obtenir des implémentations fonctionnelles

**Critères d'acceptation :**
- Forge utilise Ollama (qwen2.5-coder:3b)
- Code syntaxiquement correct
- Commentaires explicatifs
- Exécution possible

### US-003 : Sage prend une décision d'outil
**En tant qu'utilisateur**, je veux que Sage choisisse le bon outil
**Afin que** la mission s'exécute efficacement

**Critères d'acceptation :**
- Sage utilise Ollama (qwen3:4b)
- Outil sélectionné approprié
- Justification fournie
- Fallback si Ollama absent

### US-004 : Atlas décompose une mission
**En tant qu'utilisateur**, je veux qu'Atlas décompose ma demande en plan
**Afin que** les agents puissent collaborer efficacement

**Critères d'acceptation :**
- Atlas utilise Ollama (qwen3:1.7b)
- Plan structuré en sous-tâches
- Dépendances correctes
- Attribué aux bons agents

## Contraintes

1. **Gouvernance** : Toutes les routes doivent être gouvernées (`runGuarded`)
2. **Isolation tenant** : Le tenant est dérivé du serveur, jamais du client
3. **Pas de commit sans demande explicite** : Conformité Spec Kit
4. **Additivité** : Ne pas casser l'existant (simulation, WebLLM)
5. **Bouclage Ollama** : 127.0.0.1 uniquement, pas d'exposition réseau

## Hors Périmètre

- Fine-tuning des modèles Ollama
- Personnalisation des prompts par agent
- Interface de configuration Ollama dans Settings
- Optimisation des performances Ollama

## Dépendances

- Feature 006 (Planner Ollama) — PROVEN-LIVE
- Feature 051 (Voix Jarvis) — Pour l'intégration voix → cerveau
- Route `/api/brain/ollama` — Déjà implémentée
- Provider Ollama — Déjà implémenté

## Risques

1. **Latence Ollama** : Modèles locaux peuvent être lents sur CPU
   - Mitigation : Timeout configurable, fallback automatique

2. **Modèles manquants** : qwen2.5-coder:3b ou qwen3:4b non installés
   - Mitigation : Validation au démarrage, message d'erreur clair

3. **Complexité useKelyos.ts** : Fichier très large (~2000 lignes)
   - Mitigation : Tests complets, modifications chirurgicales

## Succès

Cette feature est réussie si :
1. Tous les agents utilisent Ollama comme cerveau principal
2. Fallback automatique fonctionne (Ollama → OpenRouter → Simulation)
3. Latence acceptable (< 10s conversation, < 15s code)
4. Tests passent (unitaires + intégration)
5. Transparence : source du cerveau visible

## Notes

- C'est **Kelyos**, pas Jarvis — nom du produit respecté
- Priorité : conversation et code d'abord, outils et plans ensuite
- OpenRouter reste disponible comme fallback cloud
- Simulation reste disponible comme dernier repli
