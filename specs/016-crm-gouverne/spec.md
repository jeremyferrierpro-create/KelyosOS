# Feature Specification : CRM gouverné (contacts, affaires, pipeline) + mini-application

**Feature Branch**: `016-crm-gouverne`
**Created**: 2026-10-29
**Status**: implémentée, testée, prouvée en live — **PROVEN-LIVE** (voir `specs/REGISTRE.md` § P051)
**Origine**: la chaîne de dépendances ordonne le CRM (moteur `#14`) juste après le socle Projet/Workspace (`#23`, feature 014), parce que sans tenant un CRM n'est qu'une coquille. Le déclencheur n'est donc pas une dette mais une **absence** : la mesure a établi que le moteur `#14` du catalogue était **entièrement fantôme**.

> **Note de numérotation (écart explicite).** La chaîne nomme cette unité « 015 ». Or `specs/015`
> est **déjà** la persistance gouvernée Missions/Artefacts (P050). Le CRM est donc la feature
> **016**, entrée au registre sous **P051**, et il s'appuie sur la migration **0017**. L'ordre de
> dépendance de la chaîne n'est pas modifié : le CRM vient toujours après le socle Projet.

> **Note méthodologique (écart assumé).** L'implémentation a précédé ces artefacts. Le premier
> geste imposé était la **mesure du terrain**, et c'est elle qui a commandé la suite. Chaque
> exigence ci-dessous décrit une garantie **effectivement tenue**, reliée à un test unitaire, à un
> contrat de route ou à une assertion live. Aucun FR n'a été inventé pour justifier après coup.

## Contexte et terrain mesuré (2026-10-29)

| Mesure | Valeur constatée |
|--------|------------------|
| Ce que le catalogue `#14` déclarait | `src/lib/crm/crm-vertical.ts`, `/api/crm/{clients,leads,pipeline}`, client `legacy /api/clients/*` |
| Ce qui existait réellement | **aucun** des trois fichiers de code ; **aucune** des quatre routes |
| Tables de la base | **19**, et **zéro** table de nature CRM |
| `kernel_tenants` / `kernel_principals` | **1** / **1** |
| Portées du principal réel | `identity:read`, `mission:read`, `mission:write`, `tool:execute`, `runtime:read`, `project:read`, `project:write` — **aucune** portée CRM |
| `kernel_projects` / `missions` / `artifacts` | **0** / **0** / **0** |
| Journal Drizzle | **10** avant la 0017, **11** après application |

**Constat** : le moteur `#14` était une **preuve fantôme d'inventaire** — un statut de catalogue
sans une ligne de code derrière. Laisser ce statut en place après livraison aurait été un mensonge
d'inventaire ; il est corrigé à la mesure (§ Registre).

**Décision de conception qui en découle** : le CRM est un **domaine métier à part entière**, avec
ses propres portées (`crm:read`, `crm:write`) plutôt que d'emprunter `mission:*`. Un opérateur peut
suivre des contacts sans piloter d'exécution, et l'inverse.

## User Scenarios

### US1 — Mes contacts appartiennent à mon espace (P1)

1. **Given** aucune session, **When** un client appelle `/api/crm/contacts`, **Then** `401` dans l'enveloppe gouvernée, **aucune** donnée.
2. **Given** une session sans `crm:read`, **When** il liste, **Then** `403`, le dépôt n'est jamais appelé.
3. **Given** une session avec `crm:read`, **When** il liste, **Then** `200`, uniquement les contacts **de son tenant**, du plus récent au plus ancien.
4. **Given** deux tenants A et B, **When** A crée un contact, **Then** B ne le voit **jamais** — y compris en filtrant par état.
5. **Given** un corps portant un `tenantId`, **When** il crée un contact, **Then** ce champ est **sans effet** : le contact naît dans le tenant de la session, et l'identifiant n'apparaît **nulle part** dans la réponse.

### US2 — Un même e-mail ne se duplique pas dans un espace, mais peut exister ailleurs (P1)

1. **Given** un contact portant `jean@acme.fr` dans A, **When** il crée un second contact avec le **même e-mail** dans A, **Then** `409` avec un motif lisible.
2. **Given** le même e-mail écrit avec une **casse différente**, **When** il crée, **Then** `409` aussi — la comparaison ignore la casse.
3. **Given** ce même e-mail dans le tenant B, **When** il crée, **Then** `200` : l'unicité est **par tenant**, pas globale.
4. **Given** un contact supprimé, **When** il recrée un contact avec le même e-mail, **Then** `200` : l'index ne laisse **aucune stèle**.

### US3 — Une affaire ne se rattache qu'à un contact de son espace (P1)

1. **Given** une session avec `crm:write`, **When** il crée une affaire sur **son** contact, **Then** `200`, montant en **centimes entiers**, étape initiale « Nouveau », nom du contact **joint** dans la réponse.
2. **Given** un contact appartenant à **un autre tenant**, **When** il crée une affaire dessus, **Then** `404` — indistinct d'un contact inexistant.
3. **Given** une tentative d'écrire ce lien **en contournant le dépôt**, **Then** la **base** le refuse (clé étrangère composite).
4. **Given** un montant **flottant**, **When** il crée une affaire, **Then** `400` : l'argent n'est jamais un flottant.

### US4 — Le pipeline ne recule pas et ne se contredit pas (P1)

1. **Given** une affaire « Nouveau », **When** il la fait avancer, **Then** chaque avance légale est acceptée et **écrite** (`new → qualified → proposal → won`).
2. **Given** une affaire « Proposition », **When** il la fait **reculer** vers « Nouveau », **Then** `409` avec un motif lisible, et la valeur en base **reste** « Proposition ».
3. **Given** une affaire « Gagnée », **When** il tente de la rouvrir ou de la déclarer perdue, **Then** `409` : « Gagnée » est **terminale**.
4. **Given** une affaire gagnée, **Then** l'horodatage de clôture est **posé**, et celui de perte reste **nul**.
5. **Given** des affaires en **plusieurs devises**, **When** il lit le pipeline, **Then** le total n'additionne **jamais** deux devises : il ne porte que sur la devise **dominante**, et l'en-tête dit laquelle.
6. **Given** un nombre d'affaires, **When** il lit le pipeline, **Then** le montant **pondéré** est la somme des `montant × probabilité` de la seule devise dominante.

### US5 — Les données d'autrui sont indistinguables de l'inexistant (P1)

1. **Given** le contact de A, **When** B tente de le modifier, **Then** `404` — et le message est **identique** à celui d'un contact inexistant.
2. **Given** l'affaire de A, **When** B tente de la modifier, **Then** `404`.
3. **Given** l'affaire de A, **When** B liste ses affaires, **Then** liste **vide** ; la base ne porte **aucune** ligne écrite par B.

### US6 — Un contact chargé ne disparaît pas en silence (P1)

1. **Given** un contact portant **trois** affaires, **When** il demande la suppression, **Then** `409` avec le **compte réel** et l'alternative (« archiver, ou supprimer d'abord les affaires »).
2. **Given** ce contact, **When** ses affaires sont supprimées puis qu'il demande la suppression, **Then** `200`.
3. **Given** le client navigateur, **When** la suppression est refusée, **Then** le refus **lève** un code typé portant le compte — il ne rend jamais un succès.

### US7 — Le CRM est utilisable à l'écran (P1)

1. **Given** une session ouverte, **When** il ouvre l'application « CRM », **Then** il voit ses contacts (nom, société, e-mail, téléphone, état) ou une **liste vide honnête**.
2. **Given** un formulaire renseigné, **When** il valide, **Then** le contact apparaît sans rechargement ; une zone laissée vide vaut « pas de valeur », pas une erreur.
3. **Given** un contact, **When** il change son état, **Then** la modification passe par la route gouvernée et l'affichage se met à jour.
4. **Given** une affaire, **When** il ouvre son sélecteur d'étape, **Then** seules les étapes **légales** depuis l'étape courante sont proposées : un recul n'est pas offert, il est refusé par le serveur s'il est forcé.
5. **Given** un montant tapé « 1 250,50 », **When** il valide, **Then** il est converti en **centimes** et affiché de façon déterministe.
6. **Given** une suppression, **Then** une **confirmation en deux temps** est exigée.

## Edge Cases

- Session expirée ou révoquée → `401`, jamais un CRM vide présenté comme un fait.
- Filtre `status` ou `stage` inconnu → `invalid_input`, avant tout accès au dépôt.
- `limit` hors bornes (`0`, `999`) → `invalid_input`.
- Écriture **cross-site** → `403` **avant** résolution d'identité, et **rien** n'est créé.
- E-mail vide ou `null` → stocké `null`, **jamais** une chaîne vide qui entrerait en collision d'unicité.
- E-mail invalide → `invalid_input` (une saisie fautive n'est pas un e-mail).
- Date de clôture prévue au **jour inexistant** (`2026-02-30`) → `invalid_input`.
- Montant négatif ou au-delà de la borne → `invalid_input`.
- Mise à jour **vide** (aucun champ) → `invalid_input` : écrire une modification qui ne modifie rien ferait croire à un succès.
- Étape inconnue en base (impossible par `CHECK`) → affichée comme « Nouveau » plutôt que **faite disparaître** du pipeline.
- Affaire sur un espace d'un autre tenant → `404` ; espace inexistant → `404` indistinct.
- Deux créations simultanées du même e-mail → l'unicité est tranchée **par la base**, pas par une lecture préalable (aucune fenêtre de course).
- Action en cours → boutons désactivés, aucune double soumission.

## Requirements

**Fonctionnels**

- **FR-001** : les six verbes du domaine (`contacts` GET/POST/PATCH/DELETE, `deals` GET/POST/PATCH/DELETE, `pipeline` GET) exigent une session résolue serveur ; sans session → `401`, aucune donnée.
- **FR-002** : `GET` exige `crm:read`, les écritures `crm:write`. Les portées sont **propres au domaine**, et non empruntées à `mission:*`.
- **FR-003** : le tenant provient **exclusivement** de la session ; `mustParse` ne retient que le contrat, donc un `tenantId` client **n'existe pas** en aval et n'apparaît jamais dans une réponse.
- **FR-004** : toutes les lectures filtrent sur `tenant_id` ; index `(tenant_id, created_at)` sur les deux tables.
- **FR-005** : l'unicité de l'e-mail est **par tenant** et **insensible à la casse** ; un doublon → `409` ; un e-mail libre dans un autre tenant est accepté ; une suppression libère l'e-mail.
- **FR-006** : l'unicité est décidée **par la base** (index partiel), jamais par une lecture-puis-écriture.
- **FR-007** : une affaire ne peut référencer qu'un contact du **même tenant** ; ce lien est rendu **inreprésentable** par une clé étrangère composite `(tenant_id, contact_id)`.
- **FR-008** : le passage d'étape est décidé par une règle **pure** appliquée à la valeur **lue en base** ; un recul ou une ressortie d'affaire gagnée → `409` avec motif lisible (requête bien formée, **état** qui s'oppose — donc pas `400`).
- **FR-009** : les horodatages de clôture sont posés **par le serveur** selon l'étape ; une affaire gagnée porte `won_at` et **pas** `lost_at`, et réciproquement.
- **FR-010** : tout montant est un **entier de centimes** ; un flottant, un négatif ou un dépassement de borne → `invalid_input`. Devises bornées à une liste fermée.
- **FR-011** : la suppression d'un contact qui porte des affaires est **refusée** (`409`) avec le **compte réel** et le motif `has_deals` ; elle n'est jamais cascadée en silence.
- **FR-012** : un contact, une affaire ou un espace d'un autre tenant répond **`404`**, exactement comme un absent — même code, **même message**.
- **FR-013** : `pipeline` est **en lecture seule** : c'est une **projection**, pas une seconde source de vérité ; aucun verbe d'écriture n'existe sur cette route.
- **FR-014** : le pipeline ne **mélange jamais** deux devises : les totaux ne portent que sur la devise dominante, et l'en-tête l'énonce.
- **FR-015** : les écritures sont protégées par la garde d'origine, **avant** toute résolution d'identité.
- **FR-016** : pagination bornée (`1..100`, défaut `50`) ; filtres inconnus refusés avant tout accès au dépôt.
- **FR-017** : l'enveloppe gouvernée est respectée partout (`ok`, `data`/`error.code` + `message` + `details`, `correlationId`).
- **FR-018** : migration **additive et idempotente** ; aucun DDL destructif ; `_journal.json` non réécrit ; l'enregistrement du journal se fait par enregistrement, instruction par instruction.
- **FR-019** : le client navigateur ne manipule **aucun** bearer (cookie HttpOnly) ; un refus **lève** un code typé ; une ligne illisible fait échouer **tout** le lot.
- **FR-020** : les totaux affichés sont **recalculés** côté client par la **même** fonction pure que côté serveur : un total serveur faux ne peut pas être affiché tel quel.
- **FR-021** : le sélecteur d'étape ne propose que les transitions **légales** depuis l'étape courante ; le serveur refuse de toute façon.
- **FR-022** : l'apparence respecte les jetons existants, `role="alert"` pour les refus, `aria-live`, libellés `sr-only`, confirmation en deux temps pour toute suppression.
- **FR-023** : **aucune régression** de `runGovernedOrchestrated`, `state-machine.ts` ni du journal LOT 16 ; aucun commit, aucun push.

**Hors périmètre (déclaré)**

- ERP (devis/factures/commandes) — unité suivante de la chaîne, qui dépend de celle-ci.
- Import/export CSV, déduplication floue de contacts, fusions.
- Tâches, relances, e-mails (mail = moteur `#18`, non branché).
- Transfert d'affaire d'un contact à un autre au-delà du champ `contactId` déjà accepté en modification.
- Preuve **navigateur** du parcours CRM (voir § Limites).

## Entités

**Contact (dans le tenant)** — `id` (uuid), `tenant_id` (FK `kernel_tenants`, `ON DELETE CASCADE`, `NOT NULL`), `kernel_project_id` (FK `kernel_projects`, `ON DELETE SET NULL`, nullable — exposé sous `projectId`), `name` (≤150, requis), `company` (≤150), `email` (≤200), `phone` (≤40), `status` (`lead|prospect|client|archived`, `CHECK`, défaut `lead`), `notes`, `created_by` (FK `kernel_principals`, `ON DELETE SET NULL`), `created_at`, `updated_at`. Contraintes : `UNIQUE (tenant_id, id)` **nommée** (support de la clé composite fille), index partiel `UNIQUE (tenant_id, lower(email)) WHERE email IS NOT NULL`. Index `(tenant_id, created_at)`, `(tenant_id, status)`, `(tenant_id, kernel_project_id)`.

**Affaire (dans le tenant)** — `id` (uuid), `tenant_id` (FK `kernel_tenants`, `ON DELETE CASCADE`, `NOT NULL`), `kernel_project_id` (FK `kernel_projects`, `ON DELETE SET NULL`), `contact_id` (**requis**), `title` (≤200, requis), `amount_cents` (entier ≥ 0, défaut 0), `currency` (3 lettres majuscules, `CHECK`, défaut `EUR`), `stage` (`new|qualified|proposal|negotiation|won|lost`, `CHECK`, défaut `new`), `expected_close_date` (`date`, nullable), `notes`, `created_by`, `won_at`, `lost_at`, `created_at`, `updated_at`. Contraintes : `FOREIGN KEY (tenant_id, contact_id) → crm_contacts(tenant_id, id) ON DELETE CASCADE` **nommée**, `CHECK` de stage, de montant et de devise. Index `(tenant_id, created_at)`, `(tenant_id, stage)`, `(tenant_id, contact_id)`, `(tenant_id, kernel_project_id)`.

**Vue exposée au client** — contact : `id, projectId, name, company, email, phone, status, notes, createdAt, updatedAt`. Affaire : `id, projectId, contactId, contactName, title, amountCents, currency, stage, expectedCloseDate, notes, wonAt, lostAt, createdAt, updatedAt`. Pipeline : `columns[]` (étape, libellé, probabilité, affaires, total, pondéré), `outcomes[]` (gagnées, perdues), `openCount`, `openTotalCents`, `weightedTotalCents`, `wonCount`, `wonTotalCents`, `lostCount`, `currency`, `headline`. Rien d'autre — jamais `tenant_id`, jamais `created_by`.

## Architecture (repliée)

1. **Modules purs** — `src/lib/crm/pipeline.ts` : étapes, probabilités, `canTransition`/`allowedStagesFrom`, `formatAmountCents`/`parseAmountToCents`, `isIsoDate`, `buildPipelineView`. `src/lib/crm/crm-input.ts` : contrats Zod et normalisateurs (`normalizeEmail`, `normalizeOptionalText`, `normalizeIsoDate`). Aucune I/O : tout se teste sans base ni navigateur.
2. **Dépôt tenant-first** — `src/lib/crm/repository.ts` : le tenant est le **premier paramètre** de chaque fonction, si bien qu'une requête oubliée sans filtre **ne compile pas**. `projectInTenant` a été **mutualisé** dans `src/lib/projects/repository.ts` (une seule définition, réexportée pour ne pas casser les mocks existants).
3. **Routes gouvernées** — `src/app/api/crm/{contacts,deals,pipeline}/route.ts` : `baseContext` → `runGuarded`, `assertTrustedOrigin` sur les écritures, `resolveAuth(sessionBearer(req), defaultStore())`, `requireScope`, `mustParse`, `PaginationSchema`, validation UUID.
4. **Client navigateur** — `src/lib/crmClient.ts` : same-origin, cookie HttpOnly, décodage **strict** (un champ manquant fait échouer le lot), `CrmClientError` (`code`, `status`, `correlationId`, `details`), et `getCrmPipeline()` qui **recalcule** la vue avec `buildPipelineView`.
5. **Mini-application** — `src/components/apps/Crm.tsx` (onglets Contacts/Pipeline), enregistrée dans `src/lib/apps.ts` et `src/components/apps/registry.tsx`.

## Ce que la preuve live a corrigé (défaut réel)

La classification des erreurs PostgreSQL lisait le code `23505` **à la racine** de l'erreur. Or
Drizzle relance l'erreur du pilote Neon dans un `DrizzleQueryError` : le code vit sur `.cause`. Un
**doublon d'e-mail légitime rendait donc `500` au lieu de `409`**, et le détail du pilote partait
dans le journal.

- **Invisible pour les tests de route**, qui moquent le dépôt : le défaut était dans le dépôt.
- **Visible immédiatement en live**, parce que la preuve interroge un vrai `23505`.
- **Corrigé** par `pgErrorCode`, qui descend la chaîne `cause` (bornée à 4 niveaux) ; `23503` n'est
  **pas** confondu avec `23505`, et une erreur sans code **remonte telle quelle** (aucun refus
  inventé).
- **Verrouillé** par `src/lib/crm/repository.test.ts` (6 tests), qui reproduit la forme **emballée**
  observée en base.

## Success Criteria

- **SC-001** : les six verbes sans session → `401`, **0** donnée servie.
- **SC-002** : **0** fuite inter-tenant (lecture, écriture, modification, suppression, pipeline) — prouvé A↔B, plus deux portées témoins.
- **SC-003** : **0** `tenantId` client honoré ; **0** occurrence de `tenant_id`/`created_by` dans les sorties.
- **SC-004** : **0** lien cross-tenant possible, y compris **en contournant le dépôt** (refus `23503` mesuré).
- **SC-005** : **0** doublon d'e-mail dans un tenant, **0** blocage d'un e-mail légitime dans un autre, **0** stèle après suppression.
- **SC-006** : **0** recul d'étape accepté, **0** ressortie d'affaire gagnée, **0** horodatage contradictoire.
- **SC-007** : **0** mélange de devises dans un total.
- **SC-008** : **0** contact chargé supprimé en silence ; le compte d'affaires transmis est **exact**.
- **SC-009** : `tsc --noEmit` EXIT 0 ; suite complète **0 échec** — **1209 passés / 22 ignorés** (101 fichiers), dont **84** tests CRM.
- **SC-010** : preuve live sur base réelle : **67** assertions, **100 %** OK, **0** résidu de tenants de test.
- **SC-011** : le CRM est **utilisable à l'écran** : contacts (créer, éditer, changer d'état, supprimer) et pipeline (colonnes, totaux, avance d'étape).

## Assumptions

- Les portées `crm:read`/`crm:write` sont accordées aux principaux qui portaient déjà `project:write` (migration 0017 fait cet élargissement une fois, de façon idempotente).
- Le client navigateur est **same-origin** et dispose du cookie de session ; il n'existe pas de client tiers autorisé.
- La base mesurée ne portait **aucune** ligne CRM : aucune reprise de données, aucun rétro-remplissage n'était nécessaire, et la migration n'a donc rien réécrit du passé.
- Un contact « archivé » reste lisible : l'archive est un **état**, pas une suppression.

## Limites honnêtes

- Le chemin **authentifié** est prouvé **en process** contre la base réelle (Neon) avec de vrais cookies de session. La preuve **navigateur** du parcours CRM reste **NON_PROVEN** : c'est une preuve d'**écran** manquante, pas une preuve de code manquante. L'application est enregistrée et type-vérifiée, mais aucun écran n'a été capturé.
- La **course** entre deux créations simultanées du même e-mail n'est pas pilotée en test : elle est rendue **impossible à corrompre** par l'unicité en base (le second perdant reçoit `409`), ce qui est la propriété qui compte — mais aucune assertion ne chronomètre ce scénario.
- Le **transfert** d'une affaire vers un contact d'un **autre tenant** est refusé par la clé composite (`23503`, non converti en refus métier) : le dépôt l'empêche en amont (`404`), et la contrainte est le filet. Un appel direct au dépôt avec un `contactId` étranger rend donc `404`, jamais une erreur de base — c'est ce que prouve T-E.
- Le pipeline est une **projection** : il ne conserve aucun historique de franchissement d'étape. Le suivi temporel du pipeline demanderait une table de transitions, hors périmètre.
