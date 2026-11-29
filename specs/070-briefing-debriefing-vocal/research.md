# Research — specs/070 briefing & débriefing vocaux

Toutes les décisions ci-dessous sont fondées sur du code **mesuré** le
20/11/2026 (fichiers cités), pas sur des suppositions.

## R-1 — Persistance : nouvelle table `voice_briefings` (migration 0051)

**Decision** : table dédiée `voice_briefings` (tenant_id, principal_id,
kind, local_date, trigger, version, status, facts jsonb, sections jsonb,
spoken text, model, sources jsonb, created_at).

**Rationale** : le briefing est un **artefact métier** (historique par
jour exigé par clarify Q3, export PDF, consultation après énonciation) —
`voice_kv` est éphémère/session et `voice_memory_facts` est un coffre de
souvenirs (mauvais rangement sémantique). Une table propre donne
l'unicité auto par contrainte SQL (constitution I+III) et l'historique
requêtable.

**Alternatives écartées** : `voice_kv` (pas de schéma, pas d'historique,
par-session) ; `kernel_notifications` (pas de contenu structuré ni
re-lecture) ; fichiers locaux (hors tenant, hors sauvegarde Neon).

## R-2 — Dédup « 1er lancement du jour » : contrainte SQL, pas flag client

**Decision** : unicité partielle `UNIQUE (tenant_id, principal_id, kind,
local_date) WHERE trigger='auto'` — un briefing/débriefing **auto** par
kind et par jour, garanti en base même si deux onglets montent
`VoicePanel` en même temps. Les générations `force`/`manual`/`routine`
créent des versions supplémentaires (pas de contrainte).

**Rationale** : le bug actuel (`greetedRef` par montage) vient d'une
dédedup côté client ; la déplacer en base la rend structurelle et
testables (course couverte par contrainte, pas par verrou applicatif).

## R-3 — Sources : routes gouvernées existantes + extraction du helper

**Decision** : nouveau `src/lib/kernel/governed-route.ts` recevant
`callGovernedRoute`/`governedFetch` **extraits** de
`src/lib/routines/runner.ts` (import mis à jour, comportement inchangé) ;
le moteur briefing les réutilise avec `appAction()` pour les actions du
registre + chemins directs pour les routes sans action (`/api/atelier/projects`,
`/api/notifications`).

**Sources retenues (FR-001)** : `mail.list` (limit relevé), `calendar.list`,
`crm.pipeline.summary`, `erp.finance.summary`, `notif.list`,
`GET /api/atelier/projects` (compteurs), `voice_routine_runs` du jour +
approbations pendantes (pour le débriefing). Chaque source retourne
`{ok, data|error}` — jamais d'exception, jamais de SQL direct.

**Alternatives écartées** : réutiliser `composeBriefingText` tel quel (3
sources seulement — c'est le défaut) ; interroger Neon directement
(violerait III : isolation et gardes contournées).

## R-4 — Synthèse multi-appels bornée (FR-007)

**Decision** : `compose.ts` fait (a) un appel `converse` **par famille**
de sources (mails+notifs / agenda / agence CRM+ERP / atelier) recevant
uniquement les faits de sa famille, chacun avec la règle anti-invention
existante (« cite uniquement les données fournies ») ; (b) un appel
d'assemblage qui rédige le texte parlé final (5-8 phrases, aucun
markdown) à partir des sections déjà validées ; (c) validation zod +
secret-scan + bornes (`MAX_BRIEF_CHARS`).

**Rationale** : le prompt fourre-tout actuel (~3900 car.) est la source
des hallucinations ; des appels courts par famille réduisent le bruit et
isoleront les erreurs (une famille en échec = section « indisponible »
nommée, FR-009). Budget total : ~5 appels × ≤ 240 s max, en `Promise.all`
sur les familles.

**Mémoire** : les faits #05/#68 ne sont **pas** injectés dans les prompts
de briefing (corrige la récitation de souvenirs). Pour le débriefing, les
faits du jour (runs routines, approbations) viennent des sources, pas du
vecteur.

## R-5 — Déclenchement et routes

**Decision** :
- `GET /api/voice/briefings/today?kind=` → dernier artefact du jour
  (ou `null`) — lecture `voice:read`.
- `POST /api/voice/briefings` `{kind, force?}` → génère/persiste ;
  `force=true` contourne la dédup auto ; `trigger` = `auto` si appelé
  par le montage sans force, `manual` si `force`, `routine` si appelé
  par le runner — `voice:write`.
- `GET /api/voice/briefings?from=&to=` → historique (métadonnées) ;
  `GET /api/voice/briefings/[id]` → détail ; `GET …/[id]/pdf` → PDF —
  `voice:read`.
- `GET /api/voice/briefing` (existant) devient un **wrapper** sur le
  service : compose si absent, sinon retourne le texte du jour —
  compat ascendante (VoicePanel actuel, routines).

**Déclencheur client** (`VoicePanel`, à la place du `greetedRef`
actuel) : une fois `principalLabel` connu → `GET today` pour les deux
kinds → si briefing absent → `POST` (trigger auto) → `speakLocal` +
ouvre l'overlay ; si maintenant ≥ cutoff ET débriefing absent → idem.
**Une seule émission automatique par lancement** : briefing prioritaire
sur débriefing (si les deux manquent, le débriefing attend le lancement
suivant — règle documentée, pas de double speech de 2 min).

**Heure de coupure** : clé `voice.briefing_evening_cutoff` (défaut
`"18:00"`) dans la table `settings` existante (lue via `/api/settings`,
cache process 60 s) — configurable sans migration.

## R-6 — Overlay dédié (clarify Q1)

**Decision** : `BriefingOverlay.tsx` — composant fixed plein écran
légèrement rétrogradé (pas une `AppId`, pas dans `APPS`/`APP_MAP`,
re-render indépendant du dock). Store zustand `useBriefing`
(`open`, `currentId`, `history[]`). Ré-ouverture : icône « Briefing »
dans `MenuBar`/`VoiceControls` + intent vocal `briefing.read`.
Sections affichées = payload `sections` persisté (faits + texte) —
l'overlay n'appelle jamais le LLM, elle lit la base.

**Rationale** : clarify a tranché « overlay transitoire » ; ne pas
toucher `APPS` évite les gardes de surface dock (`ecran-*-surface.test.ts`)
et les 15 apps existantes.

## R-7 — PDF : patron `atelier/pdf.ts` généralisé

**Decision** : `src/lib/briefing/pdf.ts` reprend la chaîne
markdown→HTML sûr→`page.pdf()` A4 avec le **même gabarit KelyOS**
(logos, CSS, mentions) — duplication assumée du gabarit plutôt que
refactor d'`atelier/pdf.ts` (qui dépend de `Brief`/`prd_projects`) ;
cache LRU 20 comme l'original. Le body PDF = le texte structuré du
briefing converti en sections markdown (les faits sources listés en
annexe « Sources consultées »).

## R-8 — Routine `briefing.daily` unifiée (SC-007)

**Decision** : `runBriefingRoutine` appelle
`service.getOrCreateBriefing("briefing", {trigger:"routine"})` puis
notifie `spoken`. `composeBriefingText` (exportée, utilisée par
l'ancienne route) devient un wrapper `service.compose(kind)` sans
persistance — la route `/api/voice/briefing` continue de fonctionner.

## Risques identifiés

- **Latence LLM** : 5 appels séquentiels/parallèles → paralléliser les
  familles (R-4) ; si Ollama absent → sections « LLM indisponible » +
  briefing **factuel** (listes brutes) plutôt qu'échec total —
  honnêteté FR-009.
- **Taille du prompt `converse`** : `plannerConfig` borne déjà ;
  compresser les faits (pick de champs, comme `composeBriefingText`
  actuel) avant injection.
- **Timezone** : `local_date` calculée en heure locale serveur
  (Windows, TZ système) — documenter ; pas de UTC pour « le jour ».
