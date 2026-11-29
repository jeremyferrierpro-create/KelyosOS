# PLAN DE MIGRATION — vers « AGI métier » (KelyOS)

**Date** : 17/11/2026 · **Statut** : PROJET — issu de l'audit
comparatif OpenJarvis ↔ KelyOS (demande propriétaire).
**Principe directeur** : greffer les capacités d'apprentissage et
d'orchestration d'OpenJarvis **sous la gouvernance KelyOS** (#09,
isolation tenant, fail-closed) — jamais l'inverse.

> **Renumérotation 29/11/2026** : les numéros 069–072 du plan
> d'origine entraient en collision avec les features Spec Kit
> réellement admises depuis (069 atelier web, 070 briefing,
> 071 pipeline intentions, 072 actions dock). Les specs projetées
> du plan sont renumérotées **075–078**. La spec 068 (mémoire
> automatique) est **livrée** sous ce numéro — alignement conservé.

## État des lieux (rappel audit)

| Couche | KelyOS | OpenJarvis | Écart |
|---|---|---|---|
| Mémoire | 3 systèmes fragmentés, extraction manuelle | MemoryService auto + trust + threat scan | **spec 068 — LIVRÉE** |
| Traçage→apprentissage | `kernel_voice_turns` brut, pas de boucle | traces→mine→evolve→eval→LoRA | **spec 075** |
| Agents | 7 personas sans état | AgentManager SQLite (checkpoints, synthèse, ticks) | **spec 076** |
| Contexte long | recyclage B4 (pansement) | sessions/compression.py | **spec 077** |
| Interop | aucun | MCP client+server, A2A, connectors | **spec 078** |
| Routage modèles | brainRouter statique | learned_router + reward | plus tard (post-075) |
| Gouvernance | #09, scopes, tenant — **avantage décisif** | approval_store basique | conserver |

## Feuille de route

### Spec 068 — Mémoire automatique ✅ LIVRÉE (specs/068-memoire-automatique)
Extracteur post-tour, confiance/trust, rappel vectoriel, mémoire
des actions, consolidation — prouvée live les 18/11 (P092).
**Débloque tout le reste** : sans mémoire alimentée, traces et
agents n'ont rien à apprendre.

### Spec 075 — Traces & évaluation (PROJETÉE, non admise)
- TraceStore exploitable : consolider `kernel_voice_turns` +
  `capability_failures` + runs routines en entrepôt de traces
  requêtable (par intent, par agent, par issue).
- Benchmarks par capacité : intents vocaux, outils gouvernés,
  routines — harnais rejouable (`scripts/bench-*.ts` existaient,
  supprimés à la refonte — les réécrire sur le nouveau pipeline).
- **Gate** : c'est LE prérequis de la spec 065 phase 4
  (auto-évolution conditionnée benchmarks) — P4 reste bloquée
  tant que 075 n'est pas livrée.
- Pattern de référence : `openjarvis/traces/` + `evals/` +
  `learning/` (à studying, réimplémentation TS).

### Spec 076 — AgentManager persisté (PROJETÉE)
- Agents à état : checkpoints, reprise sur crash, mémoire de
  synthèse par agent, ticks planifiés — pour Atlas (orchestrateur)
  et Forge (ingénieur) en pilotes.
- Chaque action d'agent reste sous #09 ; l'agent propose, le
  principal dispose.
- Pattern : `openjarvis/agents/manager.py` (SQLite → Postgres
  ici, tables `agent_states`/`agent_checkpoints`).
- Alimente le groupe dock `ia` (actuellement vide — voir C1).

### Spec 077 — Compression de session (PROJETÉE)
- Résumé compact de l'historique vocal quand le contexte approche
  n_ctx (vs recyclage B4 qui repart de zéro).
- Réutilise l'extracteur 068 : le résumé EST une forme de mémoire
  épisodique.
- Pattern : `openjarvis/sessions/compression.py`.

### Spec 078 — Interopérabilité MCP (PROJETÉE)
- Client MCP : KelyOS consomme des serveurs d'outils externes
  (énorme écosystème) — sous #09, allowlist de serveurs.
- Serveur MCP : exposer les capacités gouvernées Kelyos.
- Pattern : `openjarvis/mcp/` (protocol, client, server, transport).

### Plus tard (non planifié)
- Router de modèles appris (complexité→modèle, reward) — après 075.
- Skill discovery / GEPA / DSPY- like prompt optimization —
  après 075+076, sous gate benchmark strict.
- A2A — quand des agents externes existeront.

## Dépendances

```
068 mémoire (LIVRÉE) ──► 075 traces/évals ──► 065 P4 auto-évolution (gate)
     │                      │
     └──► 077 compression (réutilise extracteur)
076 agents ──► 078 MCP (outils d'agents)
```

## Critères de sortie « AGI métier »

KelyOS est « AGI métier » quand, mesuré :
1. la mémoire s'alimente seule et se rappelle à bon escient (068 —
   partiellement prouvé : extraction/vecteur ✅, rappel mesuré ❌) ;
2. chaque capacité a un benchmark chiffré et rejouable (075) ;
3. au moins un agent à état pilote orchestre sous #09 (076) ;
4. les longues sessions ne perdent plus le contexte (077) ;
5. des outils externes s'ajoutent sans recoder KelyOS (078) ;
6. **et** la spec 065 phase 4 prouve qu'une évolution automatique
   n'est adoptée que si un benchmark la justifie.
