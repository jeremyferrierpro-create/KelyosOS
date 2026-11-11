# Phase 2 - Cerveau IA - Spécification Brain Ollama pour Agents
**Date:** 10 novembre 2026
**Statut:** À spécifier

---

## 1. Analyse de l'Architecture Actuelle

### Ce qui existe déjà (✅)

1. **Provider Ollama complet** - `src/lib/planner/providers/ollama.ts`
   - `generateJson()` - Génération structurée
   - `generateText()` - Génération texte libre
   - `embed()` - Embeddings pour RAG
   - Configuration avec timeout, validation de modèles

2. **Route gouvernée Brain Ollama** - `src/app/api/brain/ollama/route.ts`
   - `POST /api/brain/ollama`
   - Gouvernée avec `mission:read`
   - Validation de modèles contre liste fermée
   - Bouclage localhost uniquement (127.0.0.1:11434)

3. **Configuration Ollama** - `src/lib/planner/config.ts`
   - Modèles connus: gemma4:e2b, qwen3:4b, qwen2.5-coder:3b, qwen3:1.7b, nomic-embed-text
   - Rôles: converse, tools, code
   - Bornes de timeout configurables

4. **Local Brain (WebLLM)** - `src/lib/runtime/localBrain.ts`
   - Llama 3.2 1B, Qwen 2.5 0.5B/1.5B via WebGPU
   - Utilisé par les agents mais **échoue** sur ce poste (WebGPU f16 refusé)

5. **Real Engine (API)** - `src/lib/realEngine.ts`
   - Proxy via `/api/chat` vers OpenAI/Anthropic
   - Sans crédits → non fonctionnel

6. **Sim Engine** - `src/lib/simEngine.ts`
   - Simulation déterministe
   - Actuellement utilisé par défaut quand les autres échouent

### Problème Identifié (❌)

**Les agents n'utilisent PAS le provider Ollama existant:**
- Les agents utilisent `simEngine.ts` (simulation) ou `localBrain.ts` (WebLLM)
- Les modèles Ollama servent la VOIX (`/api/voice/ask`), pas les AGENTS
- Pas de fallback vers OpenRouter configuré
- L'intégration agents → Ollama n'est pas câblée

---

## 2. Objectif de la Phase 2

**Faire en sorte que les agents utilisent le provider Ollama existant comme cerveau principal, avec fallback OpenRouter.**

### Architecture Cible

```
Agents (useKelyos.ts)
  ↓
Brain Router (NOUVEAU)
  ↓
├─ 1. Brain Ollama (PRIORITÉ) → /api/brain/ollama
│   - qwen3:1.7b pour conversation
│   - qwen3:4b pour outils
│   - qwen2.5-coder:3b pour code
│
├─ 2. OpenRouter (FALLBACK) → /api/chat (connecteurs)
│   - Seul fournisseur fonctionnel mesuré
│
└─ 3. Simulation (DERNIER REPLI)
    - simEngine.ts (déjà existe)
```

---

## 3. Spécification Technique

### 3.1 Brain Router (NOUVEAU)

**Fichier:** `src/lib/brainRouter.ts`

**Responsabilités:**
1. Router les demandes de cerveau vers la meilleure source disponible
2. Gérer les fallbacks automatiques
3. Logguer les échecs pour traçabilité
4. Retourner le modèle utilisé pour transparence

**Interface:**

```typescript
export interface BrainRequest {
  system: string;
  prompt: string;
  history?: ChatMessage[];
  role?: "converse" | "tools" | "code";
  explicitModel?: string;
}

export interface BrainResponse {
  text: string;
  model: string;
  source: "ollama" | "openrouter" | "simulation";
  fallbackUsed: boolean;
}

export async function routeBrain(request: BrainRequest): Promise<BrainResponse>
```

**Logique de routage:**

1. **Priorité 1: Ollama**
   - Appeler `/api/brain/ollama`
   - Si succès → retourner réponse
   - Si échec (timeout, unreachable) → passer à priorité 2

2. **Priorité 2: OpenRouter**
   - Appeler `/api/chat` avec provider "openrouter"
   - Si succès → retourner réponse
   - Si échec → passer à priorité 3

3. **Priorité 3: Simulation**
   - Appeler `simEngine.simulateOutput()`
   - Toujours réussir (déterministe)
   - Retourner avec `source: "simulation"`

### 3.2 Intégration dans useKelyos.ts

**Modifications dans `src/store/useKelyos.ts`:**

1. **Remplacer les appels directs:**
   - Remplacer `localComplete()` par `routeBrain()`
   - Remplacer `callReal()` par `routeBrain()`
   - Garder `simulateOutput()` comme dernier repli interne

2. **Nouvelle fonction `think()`:**

```typescript
async function think(
  agentId: AgentId,
  prompt: string,
  role: "converse" | "tools" | "code" = "converse"
): Promise<string> {
  const agent = AGENTS[agentId];
  const system = agent.system;

  const response = await routeBrain({
    system,
    prompt,
    history: currentHistory,
    role,
  });

  // Loguer la source pour transparence
  console.log(`[Brain] ${agent.name} used ${response.source} (${response.model})`);

  return response.text;
}
```

### 3.3 Configuration OpenRouter

**Modifications dans `.env.local`:**

```bash
# OpenRouter (fallback)
OPENROUTER_API_KEY=sk-or-v1-...  # Clé existante (fonctionnelle)
OPENROUTER_MODEL=anthropic/claude-3.5-sonnet  # Ou autre modèle
```

**Nouveau connecteur dans `src/lib/connectors/`:**

Fichier: `src/lib/connectors/openrouter.ts`
- Implémenter le provider OpenRouter
- S'inspirer de la structure existante des connecteurs
- Intégrer dans le router existant (`src/lib/connectors/router.ts`)

### 3.4 Validation Ollama

**Script de validation:** `scripts/validate-ollama.ts`

```typescript
async function validateOllama() {
  // 1. Vérifier que Ollama tourne
  // 2. Vérifier que qwen3:1.7b est installé
  // 3. Tester une génération simple
  // 4. Tester les embeddings (nomic-embed-text)
  // 5. Mesurer la latence
}
```

---

## 4. Implémentation

### Étape 1: Brain Router (NOUVEAU)
- Créer `src/lib/brainRouter.ts`
- Implémenter logique de routage à 3 niveaux
- Tests unitaires pour chaque niveau

### Étape 2: Connecteur OpenRouter
- Créer `src/lib/connectors/openrouter.ts`
- Intégrer dans `src/lib/connectors/router.ts`
- Configurer modèle par défaut

### Étape 3: Intégration Agents
- Modifier `src/store/useKelyos.ts`
- Remplacer `localComplete()` par `routeBrain()`
- Ajouter logging de source

### Étape 4: Validation
- Créer `scripts/validate-ollama.ts`
- Tester Ollama qwen3:1.7b
- Tester fallback OpenRouter
- Tester simulation final

### Étape 5: Mise à jour Catalogue
- Mettre à jour `src/lib/catalogue/engines.ts` #19
- Ajouter preuves du Brain Router
- Documenter l'architecture

---

## 5. Tests

### Tests Unitaires

1. **brainRouter.test.ts**
   - Test routage Ollama → succès
   - Test routage Ollama → échec → OpenRouter
   - Test routage Ollama → échec → OpenRouter → échec → Simulation
   - Test fallback explicite

2. **openrouter.test.ts**
   - Test génération texte
   - Test gestion d'erreurs

### Tests d'Intégration

1. **validate-ollama-live.ts**
   - Connexion Ollama
   - Génération qwen3:1.7b
   - Embeddings nomic-embed-text
   - Latence mesurée

2. **agents-brain-integration.test.ts**
   - Atlas avec Brain Ollama
   - Sage avec Brain Ollama
   - Forge avec Brain Ollama
   - Fallback Ollama → OpenRouter

---

## 6. Risques et Atténuations

### Risque 1: Ollama ne tourne pas
**Atténuation:** Fallback automatique vers OpenRouter → Simulation

### Risque 2: OpenRouter sans crédits
**Atténuation:** Fallback automatique vers Simulation (toujours fonctionne)

### Risque 3: Latence Ollama trop élevée
**Atténuation:** Timeout configurable (60s par défaut) → Fallback

### Risque 4: Modèles Ollama absents
**Atténuation:** Validation au démarrage, message d'erreur explicite

---

## 7. Critères de Succès

1. ✅ Les agents utilisent Ollama quand disponible
2. ✅ Fallback automatique vers OpenRouter si Ollama échoue
3. ✅ Fallback automatique vers Simulation si tout échoue
4. ✅ Latence acceptable (< 10s pour réponse simple)
5. ✅ Transparence: source du cerveau visible dans UI
6. ✅ Tests unitaires et d'intégration passent
7. ✅ Documentation catalogue mise à jour

---

## 8. Livrables

1. `src/lib/brainRouter.ts` - Router de cerveau
2. `src/lib/connectors/openrouter.ts` - Connecteur OpenRouter
3. `src/store/useKelyos.ts` - Modifié (intégration brainRouter)
4. `scripts/validate-ollama.ts` - Script de validation
5. Tests unitaires brainRouter.test.ts
6. Tests d'intégration agents-brain-integration.test.ts
7. Documentation mise à jour

---

**Estimation:** 2-3 jours de travail
