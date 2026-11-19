# Spec 061 — Voix agentique v2 : oreille, cerveau par rôle, outils

> **Statut : RÉ-ADMise le 16/11/2026 — reconstruction après perte.**
> Le fichier original a été perdu ; ce document est **reconstruit depuis
> les faits consignés** (CHANTIERS C-134/C-136 du 15/11, entrée REGISTRE
> P085). Toute exigence non traçable est marquée `[NEEDS CLARIFICATION]`.
> Une partie du périmètre a depuis été **absorbé par specs/060** (STT-first,
> catalogue, handlers) — les recouvrements sont signalés, pas dupliqués.

## Contexte (mesuré le 15/11)

Audit navigateur réel : transport vocal prouvé, mais cascade morte faute
de transcription amont ; `brain.answer`/`data.query`/`app.open` absents du
catalogue ; LFM3-Audio répondait seul → hors-sujet. Décision propriétaire :
**Option C hybride** — LFM3-Audio oreille+bouche, STT local Speaches,
`/api/brain/ollama` par rôle, catalogue d'outils étendu.

## Exigences (reconstruites)

- **FR-001** STT local Speaches en Docker (`kelyos-speaches`, **:8001** —
  :8000 occupé par Laragon PHP), faster-whisper FR, route gouvernée
  `/api/voice/transcribe`. ✅ **Livré et prouvé** (C-134).
- **FR-002** Accumulation PCM par utterance → transcription → cascade
  (#09 → mémoire → resolveLocal). ✅ Livré (C-134) ; **refondu ensuite en
  STT-first complet dans specs/060** (le modèle audio ne répond plus qu'en
  repli).
- **FR-003** Handlers `chat.local`, `system.info`, `brain.answer`
  (→ `/api/brain/ollama` rôle converse), `app.open`, `data.query`
  (3 domaines GET gouvernés). ✅ Livrés (C-134).
- **FR-004** Capacités session (`session.update`) reflétant le catalogue.
  ✅ Livré — **renforcé le 16/11** : capacités désormais dérivées du
  catalogue (T065 de 060).
- **FR-005** Benchmark converse : `lfm3:1.7b` gardé, `qwen3:1.7b` repli
  documenté, `qwen3:4b`/`gemma4` écartés (VRAM), `lfm2.5:8b` hors budget.
  ✅ Mesuré (`bench-converse.ts`).
- **FR-006** `[NEEDS CLARIFICATION]` T010–T013 (consentement « oui » vocal
  complet, voix/accent TTS, exercise live des tools par le modèle, suite)
  — **reprendre depuis specs/060 tasks.md** qui fait foi pour la suite.

## État réel au 16/11

**L'essentiel est implémenté** — et dépassé : la spec 060 a reconstruit
proprement le pipeline (STT-first), le catalogue dérivé des apps et les
handlers métier. Cette spec reste ouverte pour : preuve live des outils
par le modèle, consentement vocal #09 complet, choix TTS/voix.
**Ne pas planifier de double implémentation** — reprendre `specs/060`.
