# Spec 064 — Coffre mémoire persistant + skills AIDF en base

> **Statut : ADMISE le 16/11/2026 — à spécifier → planifier.**
> Extraite de `specs/060-moteur-vocal-agentique` § Révision 16/11
> (FR-029, FR-030) : volume suffisant pour sa propre feature Spec Kit.
> Références : FR-029/030 de 060, `.aidf/` (AIDF.md, registry/skills.yaml),
> `src/lib/voice/voice-kv.ts` (mémoire session actuelle).

## Contexte et problème

Aujourd'hui la mémoire vocale est **session-only** (`voice-kv`, KV en
mémoire) : « souviens-toi que mon associé s'appelle Paul » est oublié à la
fermeture. Les skills AIDF vivent dans `.aidf/registry/skills.yaml` et
`.qoder/skills/` — **invisibles pour les modèles** (code, outils, vocal) :
aucun index requêtable, aucune métadonnée de statut, aucune gouvernance
d'usage.

## User stories

- **US1** En tant que dirigeant, je veux que Kelyos se souvienne de mes
  faits marquants d'une session à l'autre (« mon associé Paul », « le
  projet X est prioritaire »), isolés par tenant, pour ne pas tout
  répéter.
- **US2** En tant qu'agent de développement, je veux interroger les skills
  AIDF par intention (« comment tester une route gouvernée ? ») pour que
  les modèles de code reçoivent la bonne méthode au lieu d'improviser.
- **US3** En tant que responsable conformité, je veux que chaque souvenir
  et chaque skill exposé soit audité, révocable et borné, pour garder la
  maîtrise des données.

## Exigences fonctionnelles

### Coffre mémoire (FR-029 déclinée)

- **FR-001** Persistance : les faits saisis par `memory.remember` sont
  écrits en base, scopés **tenant + principal**, avec `created_at`,
  `source` (vocal/textuel/outil) et `expires_at` optionnel.
- **FR-002** Rappel : `memory.list`/`memory.recall` lisent le coffre du
  tenant courant ; injection bornée dans le prompt vocal (comme
  `kvPromptContext` aujourd'hui, plafonnée en caractères).
- **FR-003** Oubli : `memory.forget` supprime **ou** marque révoqué —
  traçable en audit, jamais de suppression silencieuse.
- **FR-004** Dédoublonnage : ré-injection d'un fait identique met à jour
  (`updated_at`) plutôt que dupliquer.
- **FR-005** Catégories bornées : `fait`, `préférence`, `projet`,
  `contact`, `contrainte` — toute autre valeur refusée à l'entrée.
- **FR-006** Consentement : un fait marqué `sensible` exige la confirmation
  #09 avant écriture (comme les écritures métier).

### Skills AIDF en base (FR-030 déclinée)

- **FR-007** Index : les skills de `.aidf/registry/skills.yaml` et
  `.qoder/skills/` sont importés en base — `id`, `name`, `description`,
  `path`, `status` (depuis le registre AIDF), `version`/`hash`,
  `allowed_roles` (converse/tools/code/vocal).
- **FR-008** Requête : `GET /api/skills/search?q=…` (scope `runtime:read`)
  retourne les skills pertinents, classés, bornés — pour les modèles de
  code et l'agent vocal.
- **FR-009** Fraîcheur : l'index est **reconstruit** à la demande
  (`POST /api/skills/reindex`, scope `tool:execute` + #09) et au boot si
  `skills.yaml` a changé (hash stocké).
- **FR-010** Garde : un skill `BLOCKED`/`OUTDATED` n'est jamais retourné
  par la recherche (statuts AIDF respectés — règle always-on 4).
- **FR-011** Traçabilité : chaque consultation est auditée (qui, quelle
  requête, quels skills rendus) ; aucune exécution de skill sans passer
  par le pipeline gouverné existant.

### Auto-apprentissage (ajout propriétaire du 16/11)

- **FR-012** « Se souvenir de tout » : portée élargie — faits, préférences,
  projets, contacts, **et faits issus des sessions de travail** (résultats
  d'actions #09, corrections utilisateur, patterns observés) — toujours
  borné par tenant+principal, catégories et consentement.
- **FR-013** Utilisation : les souvenirs sont **injectés dans le contexte**
  des modèles (prompt vocal, cerveau code/outils) — pas seulement listés.
- **FR-014** Auto-apprentissage : Kelyos propose des faits à mémoriser à
  partir de ce qu'il observe (« tu as corrigé X 3 fois — je le retiens ? »)
  — **toujours sur confirmation**, jamais d'apprentissage silencieux.
- **FR-015** Boucle d'amélioration : les échecs d'actions (refus #09,
  intents `declared`, erreurs routes) alimentent un journal exploitable
  pour prioriser les capacités manquantes — lu par les specs, pas
  d'auto-modification de code (voir spec 065 pour l'auto-évolution).

## Critères d'acceptation (SC)

- **SC-001** « souviens-toi que Paul est mon associé » → redémarrage →
  « qui est Paul ? » → réponse avec le fait, même tenant uniquement.
- **SC-002** Un second tenant ne voit **jamais** les faits du premier
  (test d'isolation sur base réelle).
- **SC-003** `memory.forget` → le fait n'apparaît plus ni dans le prompt
  ni dans `memory.list`, et l'audit porte la suppression.
- **SC-004** `GET /api/skills/search?q=route gouvernée` retourne les
  skills backend/test pertinents ; un skill OUTDATED n'apparaît jamais.
- **SC-005** Reindex idempotent : deux passages = même index, hash
  identique.
- **SC-006** tsc 0, vitest vert, aucune régression sur les 3 800+ tests
  existants ; preuves live consignées AIDF.
- **SC-007** Un fait appris en session N est injectable en session N+1
  (preuve live : souvenir → redémarrage → rappel).
- **SC-008** Aucune écriture mémoire sans confirmation quand le fait est
  `sensible` ou issu d'observation (FR-014).

## Décisions

- **D1** Coffre = tables dédiées (`voice_memory_facts`,
  `aidf_skills_index`) — PAS de réutilisation de `voice-kv` (session-only
  par conception) ni du RAG existant (finalité différente : faits courts
  structurés vs chunks documentaires).
- **D2** Skills = index **reconstruit**, jamais synchronisé bidirectionnel —
  `.aidf/` reste la source de vérité ; la base n'est qu'un cache requêtable.
- **D3** `memory.*` reste des intents du catalogue vocal existant — la
  persistance est un changement de **backend**, pas de contrat vocal.
- **D4** Hors périmètre : édition de skills depuis l'UI, partage de
  souvenirs entre utilisateurs d'un même tenant (v1 = principal seul),
  chiffrement au repos (dépend de la posture DB existante — à trancher
  en plan si requis).

## Hors périmètre (explicitement)

- UI de gestion du coffre (liste/révocation) — v1 = voix + API.
- Skills dans le catalogue vocal (ce sont des ressources pour les
  modèles de code/dév, pas des intents utilisateur).
- Migration des souvenirs session existants (ils meurent avec la
  session — pas de backfill).

## Questions ouvertes

- **OQ-1** Le coffre est-il par **principal** ou par **tenant** ?
  Proposition : principal (vie privée) + option tenant plus tard.
- **OQ-2** Rétention : TTL par défaut (proposition 90 jours glissants,
  révocable) ?
- **OQ-3** `aidf_skills_index` alimente-t-il aussi le RAG documentaire
  existant ou reste-t-il une table à part ?
