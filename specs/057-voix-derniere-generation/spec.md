# Spec — Voix dernière génération : conversationnelle, agentique, interrompue

- **Unité** : `specs/057-voix-derniere-generation` · chantier **C-131** · index **P082**
- **Admission** : 11/11/2026, demande littérale du propriétaire : « un vrai système
  conversationnel, agentique, que je peux couper en disant stop, tais-toi… capable de chercher
  les réponses dans la base de données et avec le LLM, capable d'exécuter des actions ».
  Avis externe (OpenCode) audité : autostart, streaming, tool-calling, voix naturelle —
  le diagnostic est retenu, la solution est **enrichir Speaches**, pas le réinventer.
- **Remplace** : la voix « chatbot des années 1980 » — réponse monolithique ~7-10 s,
  une seule voix Kokoro `ff_siwis`, pas d'interruption par la parole, agents invisibles.

## 1. Exigences

### Voix & écoute

- **FR-001** — **Autostart** : `launch.ts` démarre Speaches (`:8000`) si absent, attend
  `/health`, continue même si le service refuse (repli navigateur honnête) ;idem sidecar
  NeuTTS (`:8765`) en option non bloquante. Boot = scanner : chaque service sonde est
  **lu par le cerveau** (état injecté dans le contexte de conversation).
- **FR-002** — **Voix naturelles** : Piper FR (`fr_FR-siwis`, `fr_FR-gilles`, `fr_FR-tom`)
  via Speaches en complément de Kokoro ; choix de voix et débit (`speed` 0.85-1.1)
  dans Settings ; voix par défaut moins agressive (Kokoro `speed≈0.9` ou Piper siwis).
- **FR-003** — **Streaming phrase-par-phrase** : le cerveau répond en stream
  (`/api/chat` `stream:true`), le texte est découpé aux frontières de phrase, chaque
  phrase complète part en TTS **dès qu'elle est formée** — jamais d'attente du texte
  entier ; barge-in possible **pendant** la lecture.
- **FR-004** — **Interruption vocale** : « stop », « tais-toi », « silence », « attends »
  prononcés pendant `speaking` coupent la synthèse immédiatement (`stopLocalAudio` +
  flush du buffer de phrases) ; la commande est **reconnue localement** (matching
  normalisé, pas de LLM) ; toute autre parole devient la prochaine entrée (barge-in
  P060-ready).
- **FR-005** — **Anti-robot** : pause entre phrases (~120 ms), pas de lecture des
  marqueurs/markdown, tronquons les listes à l'oral, jamais de `[tool]` lu à voix haute.

### Cerveau & actions

- **FR-006** — **Réponses sourcées** : les questions factuelles passent par le RAG
  (`retrieve` #22) + `docs/vibecoding/` (AIDF) ; la réponse cite sa source
  (« d'après le document X ») ou dit « je ne sais pas » — jamais d'invention.
- **FR-007** — **Actions gouvernées** : la voix propose via le routeur d'intentions
  (P077) ; exécution uniquement après accord #09 ; « fais X » → proposition structurée
  affichée → « oui » vocal = décision explicite — jamais d'exécution silencieuse.
- **FR-008** — **Tool-calling** : le modèle du rôle `tools` est celui qui produit le
  JSON d'intention valide le plus souvent **à latence égale ou meilleure** (mesuré,
  pas décrété). Mesure du 12/11 (`scripts/bench-voice-router.ts`, 10 cas FR) :
  lfm2.5:8b / qwen3:4b / lfm3:1.7b / qwen3:1.7b → 5/10 corrects chacun (les 5 échecs
  sont des propositions `crm.contact.create` sur des non-intentions, absorbées par
  la grammaire et le catalogue fermé) ; `lfm3:1.7b` est ~2,7× plus rapide que
  `lfm2.5:8b` → rôle `tools` = `lfm3:1.7b` (`OLLAMA_MODEL_TOOLS` en réglage).
- **FR-009** — **Agents visibles** : les 7 agents + rôles de l'équipe apparaissent dans
  l'interface (dock ou fenêtre Agents) avec leur état (actif/occupe/inactif) — aujourd'hui
  « inexistants » à l'écran ; lecture seule de leur activité réelle.
- **FR-010** — **Humeur** (reporté à 058) : état émotionnel persisté — hors périmètre ici.

## 2. Critères d'acceptation

- **SC-001** — `kelyos.bat` → Speaches répond sur `:8000` sans intervention manuelle
  (log de démarrage nommé).
- **SC-002** — Question vocale → première phrase audible **< 3 s** après fin de parole
  (streaming), réponse complète lue phrase par phrase.
- **SC-003** — « tais-toi » pendant la lecture → silence < 500 ms, état `idle`/`listening`.
- **SC-004** — « crée un client X » → proposition affichée, **aucune écriture** avant « oui ».
- **SC-005** — Question sur l'AIDF → réponse citant le document source ou refus honnête.
- **SC-006** — Les agents sont visibles dans l'UI avec état réel.
- **SC-007** — tsc EXIT 0, vitest voix+planner+vision verts, E2E voix vert.

## 3. Hors périmètre (dit)

- ~~Mémoire d'humeur persistante, météo~~ — **livrés en avance le 12/11** dans cette
  même spec (demande propriétaire « exécute ce qui reste ») : `src/lib/voice/mood.ts`
  + `GET /api/voice/mood` + injection prompt ; connecteur `weather.openmeteo`
  (produit, sans clé) + `POST /api/weather` + adaptateur `weather-adapters.ts`.
- Renommage complet de l'équipe (décision D-2 de specs/054) — chantier séparé ;
  ici : roster visible + cartes agents (FR-009), pas de renommage.
- Wake word (« hey Kelyos ») — push-to-talk + mains libres opt-in (P060) seulement.
- Sortie audio native LFM3 — impossible via Ollama (mesuré P080).
- Écart consigné : le choix de voix vit dans l'orbe vocal (`voice-picker`), pas
  dans Settings — même fonction, endroit plus proche du geste.

## 4. Décisions

- **D-1** Speaches enrichi (Piper voices + chunking), pas de TTS maison.
- **D-2** Streaming = découpage phrase côté client, TTS par phrase — latence perçue ÷3.
- **D-3** Interruption = matching local des stop-words (zéro LLM, < 500 ms).
- **D-4** Agents visibles = lecture seule d'état réel — pas de simulation d'activité.
- **D-5** RAG + AIDF comme source factuelle ; le LLM reformule, ne remplace pas la source.
