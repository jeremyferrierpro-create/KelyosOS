# Feature Specification: Cerveau IA 100% local et propriétaire (052)

**Feature Branch**: aucune création de branche autorisée
**Created**: 2026-11-10
**Status**: Draft (phase 2 de l'audit — spécification initiale)
**Input**: User description: "Phase 2 de l'audit : construire un outil IA 100% propriétaire et local simulant une équipe de développement web complète. Kelyos ne comprend pas les demandes, les interfaces doivent refléter les moteurs réels, le dock doit afficher des espaces (gestion, projet, IA, outils, pilotage, système) avec apps au survol, le Boot Integrity Engine doit refléter les moteurs réellement implémentés avec vraies valeurs et mesures. Actuellement Kelyos n'utilise pas les modeles locaux pour comprendre (WebLLM echoue, API cloud sans credits, simulation par defaut)."

## 0. Terrain mesuré AVANT d'écrire (lecture seule)

| # | Fait mesuré | Source | Conséquence pour l'unité |
|---|---|---|---|
| 1 | Ollama vivant `127.0.0.1:11434`, 4 modèles : `gemma4:e2b`, `qwen3:4b`, `qwen2.5-coder:3b`, `qwen3:1.7b` | `curl /api/tags` (10/11/2026) | Le socle local existe ; l'unité le branche, ne l'installe pas |
| 2 | `createOllamaProvider` (generateJson/generateText/embed) existe, `fetchImpl` injectable | `src/lib/planner/providers/ollama.ts` | Brique à réutiliser pour le cerveau agents, pas à réécrire |
| 3 | `think()` : `local` = WebLLM navigateur (échoue ici, `null` → simulation), `api` = clé cloud, `ollama` = route `/api/brain/ollama` (051 US4, lecture seule, refus nommé) | `src/store/useKelyos.ts:395-418`, `src/app/api/brain/ollama/route.ts` | Le mode `ollama` existe mais n'est pas le défaut ; sans session la route rend 401 |
| 4 | Sans session : `/api/voice/ask`, `/api/voice/propose`, `/api/brain/ollama` → 401 `Jeton d'accès requis` | curl 10/11/2026 | « Kelyos ne comprend pas » = pas de session, pas un modèle cassé |
| 5 | Boot : 31 moteurs affichés avec maturité·validation réelles (`27 PROVEN + 4 IMPLEMENTED`) | `/api/runtime/diagnostic` 10/11/2026 | Déjà honnête ; l'unité ajoute durée minimale + lisibilité, pas de nouvelles valeurs inventées |
| 6 | Catalogue : 16 apps au registre, dock 6 espaces (Gestion/Projet/IA/Outils/Pilotage/Système) | `src/lib/apps.ts`, `src/components/os/Dock.tsx` | Déjà refondu ; l'unité verrouille la non-régression, ne re-refond pas |
| 7 | Sidecar TTS `:8765` : `/health` 503 sans `HF_TOKEN` (processus stale), modèle + codec gated (401/403 sans accès) | curl + logs 10/11/2026 | L'audio local dépend d'un acte HF + relance avec token, hors code |
| 8 | Registre gouverné : 26 outils, `crm.contact.create` présent | `buildDefaultRegistry()` 10/11/2026 | Le pont voix→action existe ; l'unité l'étend au cerveau agents, pas une 2ᵉ voie |

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Kelyos comprend via Ollama local, sans cloud (Priority: P1)

L'utilisateur ouvre Kelyos avec une session valide, choisit « Ollama (serveur local) » comme cerveau, et dit « crée un client pour le projet X » ou tape une demande à un agent. Kelyos comprend via `qwen3:4b` local (liste fermée, bouclage uniquement), propose une action structurée validée zod contre le catalogue fermé, pose les questions manquantes (≤ 5), puis exécute via le registre gouverné + approbation #09. Aucune clé cloud requise, aucun repli silencieux vers la simulation.

**Why this priority**: C'est le grief n°1 (« Kelyos ne comprend pas ») et le cœur du 100% local : sans cela, tout le reste est décor.

**Independent Test**: Session réelle + Brain=Ollama ; couper le réseau cloud (ou vider les clés) → Kelyos répond quand même via Ollama ; Ollama éteint → refus nommé `BRAIN_UNREACHABLE`, jamais de simulation maquillée.

**Acceptance Scenarios**:
1. **Given** session valide + Brain Ollama + Ollama vivant, **When** l'utilisateur demande « crée un client X », **Then** une proposition `crm.contact.create` s'affiche en < 10 s, modèle nommé.
2. **Given** Ollama éteint, **When** un agent est invoqué, **Then** refus nommé à l'écran, 0 simulation silencieuse.
3. **Given** aucune clé cloud configurée, **When** un agent travaille, **Then** le parcours aboutit via Ollama seul (preuve d'indépendance cloud).

### User Story 2 - Boot lisible qui reflète les moteurs réellement implémentés (Priority: P1)

Au démarrage, le Boot Integrity Engine affiche chaque moteur avec ses vraies valeurs (maturité · validation · raison issues du catalogue + registre réel), la tuile voix fusionne capture + synthèse + sidecar TTS + modèles Ollama, et l'écran reste lisible au minimum 3 s (BOOT_MIN_MS) même si le scan est instantané. Aucune valeur inventée.

**Why this priority**: Demande explicite (« mettre à jour le BIOS/Boot pour qu'il reflète les moteurs réellement implémentés avec les vraies valeurs et mesures »).

**Independent Test**: Recharger avec cache chaud → Boot visible ≥ 3 s ; chaque tuile moteur affiche `PROVEN · PROVEN-LIVE` ou `IMPLEMENTED · CONTRACT-PROVEN` conformes au catalogue ; sidecar KO → tuile voix `warn` explicite.

**Acceptance Scenarios**:
1. **Given** cache chaud, **When** le bureau démarre, **Then** le Boot reste affiché ≥ 3 s (poignée jamais avancée).
2. **Given** catalogue à 31 moteurs, **When** le scan finit, **Then** 31 tuiles avec maturité·validation réelles, 0 tuile décorative.
3. **Given** sidecar TTS éteint, **When** le Boot sonde, **Then** tuile voix `warn` « sidecar injoignable (repli assumé) », pas `ok` mensonger.

### User Story 3 - Dock espaces-first : espaces affichés, apps au survol, clic ouvre (Priority: P1)

Le Dock affiche en premier les 6 espaces (Gestion, Projet, IA, Outils, Pilotage, Système) colorés, les applications apparaissent au survol de l'espace (menu vertical, chaque app garde sa couleur), disparaissent quand la souris quitte, et un clic sur une application l'ouvre. Les 16 apps restent lançables (compat E2E via sélecteurs existants).

**Why this priority**: Demande explicite (« le menu du dock doit afficher en premier des espaces, au survol les applications, au clic l'application s'ouvre ») + capture montrant un dock gris non cliquable.

**Independent Test**: Survol Gestion → menu CRM/ERP/Mail/Agenda visible ; clic CRM → fenêtre CRM ouverte ; souris ailleurs → menu fermé. E2E navigation-parcours 4/4 verts (compat `data-dock-item`).

**Acceptance Scenarios**:
1. **Given** bureau affiché, **When** la souris survole « Gestion », **Then** le menu liste CRM/ERP/Mail/Agenda avec leurs couleurs.
2. **Given** menu ouvert, **When** clic sur CRM, **Then** la fenêtre CRM s'ouvre et le menu se ferme.
3. **Given** souris hors espace + menu, **When** 140 ms écoulées, **Then** le menu disparaît (anti-flicker, pas de fermeture instantanée qui empêche le clic).

### User Story 4 - Équipe dev web : agents + apps reliés aux moteurs réels (Priority: P2)

Les agents existants (7) et les applications (16) affichent le moteur qui les sert réellement (outil du registre, modèle nommé) ; les manques (10 agents métier, 5-6 apps pipeline) sont nommés comme `PLANNED`, jamais simulés. AIDF reste indexée sans être vendue comme intégrée.

**Why this priority**: Vision « équipe de développement web complète » : d'abord dire ce qui sert quoi, avant d'inventer de nouveaux agents.

**Independent Test**: Fiche agent/app → moteur + outil + modèle nommés et résolus dans le registre ; agent sans moteur → statut `PLANNED` affiché, pas de réponse simulée maquillée.

**Acceptance Scenarios**:
1. **Given** la fiche d'un agent, **When** affichée, **Then** moteur/outil/modèle nommés et vérifiables au registre.
2. **Given** un besoin sans moteur (ex. SMTP réel), **When** demandé, **Then** refus `CONTRACT-PROVEN` nommé, pas de faux envoi.

### Edge Cases

- Ollama avec un seul modèle installé → la liste fermée n'affiche que lui ; modèle absent = refus, pas de substitution silencieuse.
- Boot avec serveur injoignable → tuiles `unavailable`/`fail` honnêtes, pas de scan simulé ; la poignée vers le bureau reste bloquée sur panne bloquante.
- Dock tactile (pas de survol) → clic sur l'espace ouvre/ferme le menu (bascule), jamais de menu inaccessible.
- Session expirée en cours de parcours Jarvis → refus `AUTH_LOST` nommé, proposition conservée, pas de relance auto.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: Le cerveau agents par défaut sur ce poste DOIT être Ollama local (liste fermée `KNOWN_OLLAMA_MODELS`, bouclage `127.0.0.1:11434` uniquement) ; aucun appel cloud sans repli local tenté d'abord.
- **FR-002**: Sans session valide, toute voie gouvernée (voice/propose, brain/ollama, voice/ask) DOIT rendre 401 `Jeton d'accès requis` avec consigne de connexion — jamais une incompréhension maquillée en « le modèle ne comprend pas ».
- **FR-003**: Le Boot DOIT rester lisible au minimum 3 s (`BOOT_MIN_MS`), poignée vers le bureau jamais avancée.
- **FR-004**: Chaque tuile moteur du Boot DOIT afficher maturité · validation · raison réelles (catalogue + registre résolu), jamais de libellé décoratif.
- **FR-005**: La tuile voix DOIT fusionner capture + synthèse + sidecar TTS (`GET /health`) + inventaire Ollama (`/api/tags`) : `ok` seulement si tout est joignable, sinon `warn`/`unavailable` nommé.
- **FR-006**: Le Dock DOIT afficher les 6 espaces en premier (Gestion, Projet, IA, Outils, Pilotage, Système), colorés aux couleurs initiales ; les apps apparaissent AU SURVOL (menu vertical), disparaissent au départ souris (anti-flicker ~140 ms), et un clic ouvre l'application.
- **FR-007**: Les 16 `data-dock-item` DOIVENT rester résolvables par les E2E existants (compat navigation-parcours, 30+ specs) — aucun sélecteur renommé sans migration des specs.
- **FR-008**: Tout refus (routeur injoignable, modèle hors liste, Ollama éteint, sidecar KO, session absente) DOIT être nommé à l'écran avec le code machine, jamais un repli silencieux vers la simulation.
- **FR-009**: Aucune clé `.env.local` ne DOIT être affichée ou tracée (noms/longueurs/codes HTTP uniquement) ; aucun commit/push sans demande explicite.
- **FR-010**: L'état P11/preuve live reste SUSPENDU à l'acte daté du propriétaire (garde `EXIT=2`, 0 écriture) tant que l'acte n'est pas accordé.

### Key Entities

- **Cerveau actif**: `simulated` (défaut sûr) | `ollama` (serveur local, liste fermée) | `local` (WebLLM navigateur) | `api` (clé cloud) ; un seul actif, nommé à l'écran.
- **Tuile Boot**: id + label + statut réel + `value` (maturité/compteur) + `detail` (validation · raison / sidecar + modèles) ; jamais de valeur devinée.
- **Espace Dock**: id + label + couleur + icon + apps (sous-ensemble du registre central) ; menu au survol, clic = ouverture.
- **Proposition Jarvis**: outil du catalogue fermé + args zod + état + questions ≤ 5 + décision #09 ; éphémère, sans tenant (injecté serveur).

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: Avec session + Brain Ollama, « crée un client pour le projet X » aboutit via Ollama seul (0 appel cloud) en < 30 s, modèle nommé dans la trace.
- **SC-002**: Boot visible ≥ 3 s même en cache chaud ; 31 tuiles moteurs avec valeurs réelles ; voix `warn` nommé si sidecar KO.
- **SC-003**: Survol de chaque espace → menu de ses apps affiché en < 200 ms, clic → fenêtre ouverte, départ souris → menu fermé ; E2E navigation-parcours 4/4 verts.
- **SC-004**: Ollama éteint → `BRAIN_UNREACHABLE` nommé, 0 simulation silencieuse ; sans session → 401 + consigne, jamais « incompréhension ».
- **SC-005**: Portes : tsc 0, eslint 0 erreur, lot ciblé vert, E2E voix 9/9 + navigation 4/4, build 89 routes, G6 `total : 0`.
- **SC-006**: P11 suspendue (garde `EXIT=2`, 0 écriture) tant que l'acte daté n'est pas accordé ; totaux sonde inchangés sauf écarts attribués.

## Assumptions

- Ollama tourne sur `127.0.0.1:11434` avec les 4 modèles mesurés ; la liste fermée vient de `KNOWN_OLLAMA_MODELS`, jamais d'un nom libre.
- Le dev du propriétaire (`localhost:3777`, PID non touché) sert le build courant ; un vieux build explique un écran non à jour → recharger/relancer avant de conclure.
- Le sidecar TTS tourne avec `HF_TOKEN` (2ᵉ modèle `neucodec` gated : accès HF requis, repli navigateur actif sinon).
- Session réelle requise pour toute voie gouvernée ; la démo (`KELYOS_DEMO_ENABLED=1`) ne couvre que les E2E.
- Aucun commit/push, aucune valeur `.env.local` affichée, aucune écriture base réelle sans acte daté (principes VII/constitution).
