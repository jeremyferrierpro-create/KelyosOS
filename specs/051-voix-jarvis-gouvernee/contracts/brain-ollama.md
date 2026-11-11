# Contrat — POST /api/brain/ollama (lecture seule, gouverné)

Garde : `runGuarded` + `assertTrustedOrigin` + `resolveAuth` + `requireScope(SCOPE.missionRead)`.
Bouclage `127.0.0.1:11434` uniquement ; modèle validé contre `KNOWN_OLLAMA_MODELS
(src/lib/planner/config.ts:23-29)` — un nom libre est refusé, jamais transmis.

## Requête

```json
{ "system": "…", "prompt": "…", "history": [], "model": "qwen3:1.7b", "role": "converse" }
```

`model` optionnel : défaut = résolution de rôle existante (`OLLAMA_MODEL_<ROLE>` →
`OLLAMA_GEN_MODEL` → défaut, `config.ts:78-83`) ; `role` ∈ `converse|tools|code`.

## Réponse 200

```json
{ "text": "…", "model": "qwen3:1.7b", "source": "ollama" }
```

Le modèle réellement utilisé est **nommé** (traçabilité exigée par US4).

## Erreurs

503 `{ "code": "brain-unreachable" }` Ollama éteint (le client l'affiche, aucun repli
silencieux — FR-009) · 400 modèle hors liste · 401/403 garde standard.

## Client

`think()` (`useKelyos.ts:371`) : branche `settings.brain === "ollama"` → cette route ;
échec → sentinelle `BRAIN_UNREACHABLE` rendue à l'écran (pas `null` → simulation).