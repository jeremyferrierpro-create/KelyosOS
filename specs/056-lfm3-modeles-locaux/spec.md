# Spec — Modèles LFM-3 (Liquid AI) : admission, vision, audio mesuré

- **Unité** : `specs/056-lfm3-modeles-locaux` · chantier **C-129** · index **P080**
- **Admission** : 11/11/2026, sur demande du propriétaire (« étudie LFM3, puis dis-moi quoi faire »)
  et sur un premier jet produit par OpenCode dans le même arbre, **audité avant consignation**.
- **Nature** : cette spec est écrite **après mesure** — le code existe déjà dans l'arbre non
  commité ; elle consigne ce qui a été prouvé, pas ce qui a été promis.

## 1. Terrain mesuré (11/11/2026, Ollama 0.40.x, `127.0.0.1:11434`)

Modèles LFM-3 installés (`ollama list`) : `lfm3:1.7b` (1 Go), `lfm3-omni` (2 Go),
`hf.co/LiquidAI/LFM3-VL-2B-GGUF`, `hf.co/LiquidAI/LFM3-Audio-2B-GGUF`,
`hf.co/LiquidAI/LFM3-Omni-2B-GGUF` (1 Go chacun), plus `lfm2.5:8b/24b`.

Capacités déclarées (`/api/show`) : VL = `tools, thinking, completion, vision` ;
Audio = `+ audio` ; Omni = `+ vision, audio`.

### Spike audio — verdict mesuré

| Test | Résultat |
|---|---|
| `POST /api/chat` champ `audio` | **Champ silencieusement ignoré** (bug upstream ollama#19378) — réponse 200 sans avoir rien entendu |
| `POST /api/chat` champ `images` + WAV 16 kHz mono base64 | **STT fonctionne** : `juliette-16k.wav` (8,1 s) → transcription française correcte. LFM3-Audio **11,4 s**, LFM3-Omni **5,4 s** |
| Sortie audio (TTS) | **Non exposée** : la réponse `/api/chat` ne contient que du texte (`message.content`) — aucun champ audio en sortie |

### Spike vision — verdict mesuré

| Modèle | Image test | Résultat |
|---|---|---|
| `LFM3-VL-2B` (`think:false`) | PNG 64×64 rouge uni | Description correcte en **5,3 s** |
| `LFM3-Omni-2B` (`think:false`) | idem | « Un fond rouge uni. » en **5,0 s** |

## 2. Ce que le code livre (audit du diff, 11/11)

- `src/lib/planner/config.ts` : `KNOWN_OLLAMA_MODELS` (11 modèles mesurés), `OllamaModelRole`
  (`converse`/`tools`/`code`), `DEFAULT_ROLE_MODELS` (`lfm3:1.7b` / `qwen3:4b` /
  `qwen2.5-coder:3b`), `modelForRole()` env → défaut.
- `src/lib/planner/providers/ollama.ts` : `effectiveModel()` — surcharge explicite **validée
  contre la liste fermée** > rôle > genModel ; `generateText()` ajouté (conversation).
- `src/store/useOS.ts` : `BrainKind` étendu à `"ollama"`, `VOICE_MODEL_ROLES`,
  `KNOWN_OLLAMA_MODELS` miroir client, `voiceModels` + `voiceLayout` dans Settings.
- `src/lib/vision/chain.ts` : `VISION_MODEL_CANDIDATES` — LFM3-VL et LFM3-Omni **en tête**,
  avant llava/moondream ; `resolveVisionModel` prend le premier installé → describe/OCR
  passent de refus nommé à fonctionnel.
- `src/lib/vision/service.ts` : `/api/generate` + `images` + `think:false` — conforme au spike.

## 3. Exigences tenues

- **FR-001** — Liste fermée des modèles : un nom hors liste est refusé avant tout appel réseau.
- **FR-002** — Routage par rôle : conversation/outils/code ont des modèles dédiés, surchargeables
  par env (`OLLAMA_MODEL_<ROLE>`), jamais par saisie libre non validée.
- **FR-003** — Vision : premier candidat installé gagne ; aucun modèle → refus nommé
  `vision_model_unavailable` avec commande d'installation.
- **FR-004** — Audio LFM3 : le spike est **documenté** ; aucune intégration STT/TTS LFM3 n'est
  livrée (le champ `audio` est ignoré par Ollama ; la sortie audio n'existe pas dans l'API).
- **FR-005** — Embeddings inchangés : `nomic-embed-text` 768 dims, aucune migration pgvector.
- **FR-006** — Aucune régression : tsc EXIT 0, vitest planner+vision+store+voice+boot **294 verts**.

## 4. Décisions

- **D-1** `lfm3:1.7b` = cerveau de conversation par défaut (1 Go, rapide) ; `qwen3:4b` garde
  outils/planification, `qwen2.5-coder:3b` le code — le « LFM-3 3B/7B » des analyses externes
  **n'existe pas** dans Ollama.
- **D-2** Vision LFM3 **activée** : c'est le seul gain immédiat et prouvé (5 s/image).
- **D-3** STT LFM3 **non adopté** : faster-whisper via Speaches reste le primaire (moteur dédié,
  int8 CPU) ; LFM3-Audio via le champ `images` est une **piste documentée**, pas un remplacement.
- **D-4** TTS LFM3 **impossible aujourd'hui** : Ollama n'expose aucune sortie audio — Kokoro
  (Speaches) et NeuTTS restent les seuls TTS locaux.
- **D-5** Le spike est rejouable : scripts `/tmp/lfm3-spike*.py` (éphémères) — la méthode est
  consignée ici pour reproduction.

## 5. Hors périmètre (dit)

- Fine-tuning, quantization GGUF custom, vLLM.
- Sortie audio Ollama si upstream l'expose un jour (à re-spiker à chaque montée de version).
- Migration des embeddings vers un modèle LFM.
