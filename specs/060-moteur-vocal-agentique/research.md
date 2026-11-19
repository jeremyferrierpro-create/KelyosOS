# Research — moteur vocal LFM3 (Phase 0)

**Date** : 2026-11-13 · **Spec** : `specs/060-moteur-vocal-agentique/spec.md`

## Question pivot

Comment servir LFM3-Audio-2B/Omni avec **entrée et sortie audio réelles** hors
Ollama, dans le budget 5 Go VRAM, avec streaming ?

## Faits vérifiés (sources web + dépôt)

### 1. Ollama — voie fermée pour l'audio (mesuré + doc)

- Mesure specs/056 (13/11) : `/api/chat` ignore le champ `audio`, STT possible
  via `images` (5,4–11,4 s), **aucune sortie audio** exposée.
- HF model card : Ollama ≥ v0.40.12 expose l'**entrée** audio, pas la sortie.
- → Ollama sert le cerveau texte (`lfm3:1.7b`, `qwen3:1.7b`) ; **jamais** le
  moteur vocal.

### 2. llama.cpp — voie ouverte, native, temps réel ✅

- **llama.cpp b11960 (v0.8.0)+** : support GGUF LFM3-Audio-2B + LFM3-Omni-2B.
- **`llama serve` + endpoint `/v1/realtime` (WebSocket, API compatible OpenAI
  Realtime)** — mergé le 28/10/2026 (PR ggml-org/llama.cpp#31269) : streaming
  audio bidirectionnel, ASR live, **tool calling**, `output_modalities`
  (`text`/`audio`/`audio+text` interleaved), 19 locales dont **français**.
- Client de référence : `examples/realtime_client.py` (`pip install
  "openai[realtime]"`).
- Commande : `llama serve -hf LiquidAI/LFM3-Audio-2B-GGUF:Q4_K_M --port 8080`.
- Correctness vérifiée par les auteurs contre les implémentations HF de
  référence ; smoke-tests F32/Q8_0/Q4_0 sur Mac et **CUDA**.
- ⚠️ Endpoint jeune (~2 semaines) — fbugs possibles ; mitigé par version
  épinglée et tests de non-régression.

### 3. Alternatives évaluées

| Voie | Verdict |
|---|---|
| Ollama `lfm3-audio` | ❌ pas de sortie audio (mesuré) |
| ONNX Runtime (LiquidAI/LFM3-Audio-2B-ONNX) | ⚠️ q4f16 GPU 2,09 Go / fp16 4,3 Go — mais ONNX Runtime CUDA sur Pascal P2000 non garanti ; à garder en repli si llama.cpp CUDA échoue |
| Transformers + torch | ⚠️ bf16 ≈ 4 Go+ VRAM, Python lourd, pas de serveur realtime clé-en-main — dernier recours |
| mistral.rs | ⚠️ support LFM3-Audio HTTP (ASR/TTS/chat, streaming PCM16) — alternative sérieuse si llama.cpp pose problème |
| LFM Open License v1.0 | ⚠️ licence propriétaire LiquidAI — vérifier clause usage commercial (Kelyos = produit propriétaire) avant tout engagement |

### 4. Budget VRAM (P2000 5120 Mio, 1697 utilisés au 13/11)

| Rôle | Modèle | VRAM estimée | Chargement |
|---|---|---|---|
| Voix & interaction | LFM3-Audio-2B-GGUF Q4_K_M (~1,3 Go) ou Q8 (~2 Go) | ~1,3–2 Go | permanent GPU |
| Cerveau & délégation | `qwen3:1.7b` ou `lfm3:1.7b` | ~1,4 Go | permanent GPU |
| Mémoire/RAG | `nomic-embed-text` | ~0,3 Go | permanent CPU/GPU |
| Code & automatisation | `qwen2.5-coder:3b` | ~1,9 Go | à la demande + éviction |
| **Total permanent** | | **≈ 3,0–3,7 Go** | marge ~1,3–2 Go pour UI/pics |

⚠️ LFM3-Audio **inclut le tool calling** — la délégation peut passer par son
propre mécanisme d'outils tout en restant bridée par le catalogue gouverné
Kelyos (jamais d'outil non déclaré).

## Risques ouverts

- **R-1** : maturité de `/v1/realtime` (2 semaines) — spike bloquant en phase
  planning/implementation T001.
- **R-2** : latence réelle non mesurée sur P2000 (Pascal, CUDA ancien) —
  critères SC-001/002 à prouver, sinon repli CPU partiel ou quantization.
- **R-3** : licence LFM Open License v1.0 — clause produit propriétaire à
  vérifier (action humaine).
- **R-4** : Silero VAD — le endpoint realtime gère peut-être la détection de
  tour côté serveur ; sinon VAD client (worklet) en complément.
- **R-5** : voix FR de LFM3-Audio — qualité à évaluer en spike (18 locales
  dont français, mais timbre à valider « digne d'un secrétaire »).

## Recommandation

Architecture cible : **`llama-server` b11960+ dédié** servant
LFM3-Audio-2B-GGUF en `/v1/realtime` WebSocket ← → Kelyos (Next.js proxy +
UI audio). Cerveau texte = Ollama (`qwen3:1.7b`/`lfm3:1.7b`). Tool calls LFM3
reçus → traduits en propositions gouvernées #09 → kernel. Spike T001 mesure
latence réelle avant tout code produit.

## Résultats du spike T001–T004 — mesurés le 13/11/2026 ✅

**Runtime** : llama.cpp `b12360` binaires officiels Windows **Vulkan x64**
(`llama-b12360-bin-win-vulkan-x64.zip`), `llama-server.exe` lancé en local.
Device détecté : `Vulkan0: Quadro P2000 (5223 MiB, 4461 MiB free)`.
Pas de CUDA sur Pascal — Vulkan est le backend retenu.

**Modèle** : `LiquidAI/LFM3-Audio-2B-GGUF:Q4_K_M` (≈ 1,09 Go),
projecteur audio chargé, `/v1/models` expose `multimodal`, input
`text`+`audio`, output `text`+`audio`. Chargement à froid ≈ **40 s**
(une fois par lancement du serveur).

**Endpoint realtime** : WebSocket `ws://127.0.0.1:8080/v1/realtime` —
confirmé fonctionnel sur b12360 (la doc README du tag b12360 le décrit :
session realtime, `input_audio_buffer.append` PCM16, `output_modalities`,
tools, `response.cancel`). Client de test :
`scripts/spike-lfm3-realtime.py`, `scripts/spike-lfm3-tools.py`.

| Mesure | Résultat | Seuil spec | Verdict |
|---|---|---|---|
| Connexion WS | 71–95 ms | — | ✅ |
| Input audio | PCM16 mono **16 kHz** streamé par chunks 200 ms | — | ✅ |
| Output audio | PCM16 mono **24 kHz** (`response.output_audio.delta`) | — | ✅ |
| **1er chunk audio (à chaud)** | **375 ms** après fin d'envoi | SC-001 < 3 s | ✅ |
| 1er chunk audio (à froid, 1ʳᵉ inférence) | 5,15 s | — | ⚠️ warmup serveur |
| Durée réponse | ~8 s audio pour question 8 s | — | ✅ |
| Réponse texte+audio | FR cohérent (« Dans les zones rurales où… énergie solaire… ») | — | ✅ (qualité timbre : écoute propriétaire requise) |
| **VRAM pic** | **3 091 / 5 120 MiB** serveur+inférence | budget ~1,4 Go permanent | ✅ marge ~2 Go |
| **Tool calling** | `function_call` `get_weather` + `call_id` émis, args JSON streamés | FR-007 | ✅ |
| **Interruption** | `response.cancel` → `response.done status=cancelled` en **~109 ms** | FR-011 barge-in | ✅ (côté protocole ; VAD client reste à faire) |
| GPU util pendant génération | ~10 % | — | ✅ |

**Constats**
- Le endpoint répond **exactement** au schéma OpenAI Realtime — pas de
  réinvention de protocole côté Kelyos.
- Mode `output_modalities: ["text","audio"]` : le texte arrive en entier
  avant l'audio (interleaved au niveau item, pas token-par-token) — le
  proxy devra streamer les deltas audio dès réception.
- `response.cancel` arrête la génération serveur en ~100 ms — le barge-in
  vocal se fait donc : VAD client (Silero) → stop envoi micro +
  `input_audio_buffer.clear`/`response.cancel` + flush haut-parleur.
- Avertissements serveur : pas d'API key, CORS `*` — **interdit en
  production** ; le proxy Kelyos (T014) portera l'auth et le binding
  loopback.
- Bogue Windows : échec de création de symlink (privilège) → mode
  dégradé, sans impact fonctionnel constaté.
- Audio de sortie sauvegardé : `samples/spike-reply.wav` (24 kHz PCM16→WAV)
  pour écoute qualité FR par le propriétaire (R-5).

**Verdict spike : GO** — latence à chaud très en dessous du seuil,
VRAM dans le budget, tool calling et interruption prouvés. Poursuite des
phases 1–4. Reste à vérifier par le propriétaire : timbre/qualité de la
voix FR (`samples/spike-reply.wav`) et licence LFM (R-3, acte humain).

---

## Référence Jarvis — audit du 14/11/2026 (autorisé par le propriétaire)

Source inspectée (lecture seule) : `C:\Users\jerem\AppData\Local\Programs\
TechEnClair\Jarvis\_internal\` — application PyInstaller (frontend `dist/`
HTML/JS + workers Python + catalogues JSON). Utilisée comme référence
visuelle et fonctionnelle pour l'interface vocale Kelyos (US6).

### Ce que Jarvis fait et que Kelyos n'a pas encore

| Capacité Jarvis | Détail observé | Statut côté Kelyos |
|---|---|---|
| **Sous-titres HUD** | `user-speech-hud` : transcription utilisateur en ambre « VOUS › » avec curseur clignotant, au-dessus ; `subtitle-hud` : réponse en cyan avec curseur + méta « DECRYPTING_RESPONSE… », en dessous — les deux posés directement sur le fond, sans carte | Partiellement prévu (zone sous orbe T051) — **à enrichir** : transcription utilisateur séparée de la réponse, curseur, libellé d'état |
| **Horloge HUD** | `orb-clock-hud` : heure + date + CPU/RAM autour de l'horloge, style HUD | Heure/date prévues (FR-018) — **CPU/RAM → indicateurs moteur honnêtes** (llama/Ollama/VRAM, FR-010/011) dans la zone de résultat |
| **Mot de réveil** | `wake_word` configurable (défaut « jarvis »), envoys `session.update` | Absent — Kelyos = écoute continue VAD + PTT ; **wake word optionnelle** à spécifier (edge case spec existant) |
| **Compagnon 3D** | `companion.html` : robot Three.js draggable (`#robot`), canal Qt WebChannel | Absent — candidat P3 optionnel (hors noyau vocal) |
| **États moteur visibles** | `connection-badge` (reconnexion/déconnecté), `status-text`, `model-status-text` | Prévu honnêtement (FR-010/011) — à afficher dans la zone de résultat, pas en console |
| **Styles d'orbe** | `settings-orb-style`, `jarvis_saved_orb_style`, orbe associé au fond d'écran | Kelyos a déjà `OrbsSection` + catalogue `src/lib/orbs/` — **association orbe↔wallpaper** à étudier |
| **Moteurs TTS locaux au choix** | Piper, Chatterbox FR, Nemotron/Canary/Parakeet ASR — install/test/samples dans Réglages | Kelyos = LFM3 realtime ; le repli cascade (FR-014/011) couvre le besoin — **non retenu pour l'instant** |
| **Catalogue connecteurs MCP** | `mcp_catalog.json` : ~14 connecteurs (Gmail, Todoist, Notion, GitHub, Home Assistant, n8n, Brave, filesystem, Playwright…) avec aide d'installation | Kelyos a son catalogue fermé kernel — **déjà couvert**, pas de duplication |
| **Mode Professeur** | `professor/system_prompt.txt` : contrat JSON pédagogique (segments, tableau déclaratif, indices Socrate) | Hors périmètre produit Kelyos — **non retenu** |
| **Appairage mobile, météo/thermostat HUD, panel commandes, annonces Gmail, lyrics** | Fonctionnalités produit Jarvis hors voix | Hors périmètre spec 060 — à évaluer dans leurs propres specs si souhaité |

### Enseignements appliqués à la spec 060

- La transcription utilisateur et la réponse sont **deux flux distincts**
  au-dessus/en dessous de l'orbe — pas un transcript unique (FR-019 → US6).
- L'état de traitement est un **libellé discret** (« réflexion… »,
  « décryptage… ») intégré à la zone de statut, pas une console (FR-019/020).
- Les indicateurs système (moteurs, VRAM) restent **honnêtes et discrets**
  dans la zone de résultat — jamais de faux « connecté » (FR-010, SC-006).
- Le dock et ses fonctions restent **intacts et fonctionnels**, seulement
  réorientés en vertical à gauche (précision propriétaire du 14/11).
