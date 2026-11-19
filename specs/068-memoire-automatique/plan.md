# Plan — specs/068 mémoire automatique

## Architecture

```
Tour vocal/texte terminé
   │  (hook : enqueue, fire-and-forget — jamais await)
   ▼
MemoryExtractQueue (file bornée 256, drop+compteur si pleine)
   │  worker daemon (instrumentation.ts, pattern startRoutineScheduler)
   ▼
FactExtractor → POST /api/brain/ollama {role:"converse",
   system:"extraction JSON stricte", prompt: échange borné}
   │  parse validé (zod : ≤3 candidats, catégorie fermée, ≤200 car.)
   ▼
Filtres : injection-scan → trust (source externe ?) → sensitive ?
   │  sensitive ⇒ route #09 existante (memory.observe.remember)
   ▼
rememberFact({source}) → voice_memory_facts (dédup conservé)
```

## Décisions

- **D-1** : worker in-process (comme le scheduler routines), pas de
  sidecar — le cerveau est déjà `/api/brain/ollama` en loopback.
- **D-2** : extraction via le rôle `converse` existant (modèle
  `modelForRole`) — aucun nouveau provider ; le prompt impose le
  JSON, pas de function-calling nouveau.
- **D-3** : `trust` = nouvelle colonne (migration 0047) plutôt
  qu'encodage dans `source` — la confiance est un axe orthogonal à
  la provenance et sera requêtée par le rappel.
- **D-4** : faits `action` écrits par post-hook synchrone borné
  (try/catch, timeout 2 s) — pas par la file d'extraction (ils sont
  déjà structurés, pas besoin de LLM).
- **D-5** : rappel vectoriel en fallback-safe : si le store
  d'embeddings est indisponible → `recallFacts` lexical actuel.
  Jamais de régression de rappel.

## Phases

- **P1 — Socle** : migration 0047 (`trust`, contrainte `source`),
  file + worker + extracteur + filtres injection/confiance,
  hook post-tour. Preuve : SC-001/002/005.
- **P2 — Rappel vectoriel** : index embeddings des faits,
  `recallFacts` hybride. Preuve : SC-003/004.
- **P3 — Actions + consolidation** : post-hooks exécutions,
  job consolidation quotidien, compteurs/visibilité UI.
  Preuve : SC-006 + SC-008 (compteurs).

## Risques

- Boucle d'extraction sur réponses déjà issues de faits (récursion
 →fait) : borner à « faits NOUVEAUX uniquement » dans le prompt
  + dédup existant.
- Coût Ollama : file bornée + cooldown worker (max 1 extraction /
  5 s) — CPU seul, ne pas saturer.
- Fuite inter-tenant : tout scoped `(tenant_id, principal_id)`
  comme `rememberFact` — jamais d'ID client.
