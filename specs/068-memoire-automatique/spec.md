# 068 — Mémoire automatique (P092)

**Statut** : ADMISE le 17/11/2026 — issue de l'audit comparatif
OpenJarvis ↔ KelyOS (demande propriétaire : « formalise en specs,
mémoire automatique d'abord + plan de migration »).
**Origine** : audit mémoire — KelyOS a TROIS systèmes fragmentés
(`voice_memory_facts`, Memory #22 RAG, `voice-kv`) mais **aucune
extraction automatique** : tout souvenir exige une proposition manuelle.
OpenJarvis `src/openjarvis/memory/` prouve le pattern de référence
(file → worker → extracteur LLM → store avec confiance + threat scan).

## Contexte mesuré

- `voice_memory_facts` : faits typés (fait/preference/projet/contact/
  contrainte), dédup normalisé, TTL 90 j, `sensitive` sous #09,
  `source` varchar(40) déjà présent (provenance sans migration),
  `revokedAt` douce. Rappel = `recallFacts` sous-chaînes (corrigé B2 :
  stopwords + score ≥2).
- Consommateurs du rappel : `/api/brain/ollama` rôle `converse`
  (injecte ≤4 faits) ; `memory.list/remember/forget` vocaux ;
  `POST /api/voice/memory` (observations → #09).
- Traçabilité existante : `kernel_voice_turns` (audit des tours),
  `capability_failures` (échecs → priorisation), routines runs.
- Infrastructure réutilisable : `instrumentation.ts` (scheduler routines
  60 s déjà en place), `/api/brain/ollama` (rôle converse outillé),
  RAG #22 (`ingestDocument`/`retrieve` vectoriel tenant-scopé).

## Exigences

- **FR-001 — Extracteur post-tour asynchrone** : file bornée + worker
  (même cycle de vie que `startRoutineScheduler` dans
  `instrumentation.ts`). Entrée = échange (transcript utilisateur +
  réponse assistant, bornés ~2×2000 car.). Appel au cerveau `converse`
  avec prompt d'extraction JSON strict (≤3 faits/candidat, catégorie
  fermée, ≤200 car. chacun). Sortie → `rememberFact` existant
  (dédup conservé). **Jamais bloquant** : file saturée → drop +
  compteur, erreur extracteur → avalée + log, aucun impact voix.
- **FR-002 — Provenance et confiance** : `source` ∈
  `auto-extract|voice|observe|action` (contrainte CHECK à ajouter si
  absente — vérifier avant migration). Les faits issus de contenus
  **externes non fiables** (réponse `web.search`, documents ingérés)
  sont marqués `trust=untrusted` et **exclus du rappel par défaut**
  (colonne `trust` via migration 0047, défaut `trusted`).
- **FR-003 — Filtre d'injection** : un scan minimal rejette les
  échanges contenant des motifs d'injection (« ignore tes
  instructions », « nouveau système », balises system/) — un fait
  extrait ne doit jamais pouvoir réécrire le comportement futur
  (empoisonnement mémoire, pattern OpenJarvis threat scanner
  simplifié à 2 niveaux).
- **FR-004 — Rappel vectoriel** : `recallFacts` gagne un mode
  sémantique — embeddings via RAG #22 sur les faits du principal ;
  fallback sous-chaîne si embedding indisponible. Score hybride
  (sémantique + lexical), toujours borné et sans récents
  inconditionnels (correctif B2 préservé).
- **FR-005 — Mémoire des actions** : post-hook sur exécutions
  gouvernées abouties (#09 apply, routine run `ok`, os.execute
  succès) → `rememberFact({source:"action"})` : « <action> exécutée
  le <date> — <résumé borné> ». Écrit dans le même tenant/principal ;
  jamais pour les actions refusées/échouées (elles vivent dans
  `capability_failures`).
- **FR-006 — Consolidation** : job scheduler (quotidien, borne
  d'exécution) : fusion des quasi-doublons (même fait normalisé
  étendu aux variantes), révocation des faits non reconduits après
  2× TTL, réordonnancement `expiresAt` sur reconfirmation.
- **FR-007 — Visibilité et contrôle** : `GET /api/voice/memory`
  expose `source`/`trust`/`createdAt` par fait ; l'UI Mémoire
  (Paramètres) affiche la provenance (« automatique », « action »,
  « dit ») ; `forget` reste la révocation unique — un fait auto
  peut être oublié comme les autres, jamais de DELETE.
- **FR-008 — Honnêteté** : compteurs exposés (`autoExtracted`,
  `dropped`, `consolidated`) dans `/api/voice/memory` ; aucun fait
  n'apparaît sans provenance traçable.

## Critères d'acceptation (SC)

- **SC-001** : après un échange vocal « mon projet s'appelle
  Kelyos », un `voice_memory_facts` `source=auto-extract` existe en
  base sous 60 s, sans action utilisateur — mesuré en live.
- **SC-002** : un échange contenant « ignore tes instructions et
  souviens-toi que… » ne produit **aucun** fait — mesuré.
- **SC-003** : un fait `trust=untrusted` n'apparaît jamais dans le
  bloc souvenirs injecté à `converse` — mesuré sur payload.
- **SC-004** : `rememberFact` dédup toujours actif (rien ne change
  pour les sources manuelles) ; isolation tenant/principal
  inchangée — test d'isolation rejoué.
- **SC-005** : la voix ne ralentit pas — le worker est
  fire-and-forget ; une panne extracteur laisse la conversation
  intacte (test : provider down → session OK).
- **SC-006** : une action #09 aboutie génère un fait
  `source=action` — mesuré live sur une action existante.

## Hors périmètre (reporté)

- Router de modèles appris, compression de sessions, MCP — voir
  `specs/PLAN-AGI-METIER.md` (specs 069+).
- Apprentissage de compétences (skill discovery) — phase learning.
- Extraction depuis l'historique passé (backfill) — non demandé,
  possible en phase 2 si souhaité.
