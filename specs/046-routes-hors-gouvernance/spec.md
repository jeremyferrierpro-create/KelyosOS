# Feature Specification: Les trois routes sensibles cessent de répondre sans session ni portée

**Feature Branch**: `046-routes-hors-gouvernance`

**Created**: 2026-11-02

**Status**: Draft

**Input**: User description: « Fermer D-FK-02 / chantier C-102 : `/api/settings`,
`/api/storage` et `/api/dwwm` répondent **sans aucune session ni portée**, et deux
d'entre elles **écrivent**. Le propriétaire a ratifié le plan par vagues le 02/11/2026 :
Vague 1 = `specs/046` P070/C-102 — routes gouvernées, `e2e/settings-guard.spec.ts`,
**suppression** de `src/app/api/dwwm/route.ts` (arbitrage G7), portées catalogue sous
`runtime:read` déjà déclarée (arbitrage G6). »

## État des lieux mesuré (2026-11-02, lecture du dépôt — aucune valeur d'environnement lue)

Sonde `log/v1-probe-routes.mjs` (rejouée le jour de l'admission) sur `src/app/api/**/route.ts` :

| Mesure | Valeur |
|---|---|
| Fichiers `route.ts` | **72** |
| Gardés (`runGuarded`, ou `requireScope` + `resolveAuth`) | **60** |
| **Sans garde reconnue** | **12** |
| — dont **fossé d'accès** (aucune garde **et** pas de refus 401 sur `resolveAuth`) | **10** |
| — dont session **déjà exigée** (`resolveAuth` + 401) mais enveloppe non gouvernée | **2** (`/api/image`, `/api/search`) |

Cette décomposition est la mesure qui **fixe le périmètre de l'unité** : sur les **10** du fossé
d'accès, **3** sont les portes de la session (`auth/login`, `auth/logout`, `auth/register` —
les gating fermerait l'application) et **1** reste publique par contrainte d'acquis mesurée
(`runtime/diagnostic`, voir D-8). **Il reste 6 routes hors gouvernance d'accès à corriger** :
`settings`, `storage`, `dwwm`, `runtime/catalogue`, `runtime/catalogue/skills`,
`runtime/engines`. C'est ce que cette unité ferme — ni plus, ni moins.

Les **12** sans garde, avec méthodes et poids réels : `/api/auth/login` (POST, 72 l.),
`/api/auth/logout` (POST+DELETE, 61 l.), `/api/auth/register` (GET+POST, 193 l.) — les
trois **légitimement** publics (ce sont les portes d'entrée de la session) ; puis
`/api/dwwm` (GET+POST, **34 l.**), `/api/image` (GET, 78 l.), `/api/runtime/catalogue`
(GET, **40 l.**), `/api/runtime/catalogue/skills` (GET, **27 l.**),
`/api/runtime/diagnostic` (GET, **229 l.**), `/api/runtime/engines` (GET, **37 l.**),
`/api/search` (POST, 73 l.), `/api/settings` (GET+POST+DELETE, **95 l.**),
`/api/storage` (POST+GET+DELETE, **87 l.**).

Ce qui distingue le trio sensible, mesuré ligne à ligne :

- **`settings/route.ts`** : `POST` (**L42–79**) chiffre AES‑256‑GCM puis fait un **upsert**
  sur n'importe quelle `key` ; `DELETE` (**L82–94**) supprime n'importe quelle `key`. La
  table `settings` (**schema.ts L165–173**) a pour **clé primaire `key`** et **aucune colonne
  `tenant_id`** : ce qu'un visiteur écrit, **tous** les locataires le lisent. La chaîne de
  dommage est courte et réelle : `POST /api/settings {key: "secret.apikey.openai"}` →
  `resolveServerApiKey` (`src/lib/connectors/credentials.ts` **L48–58**) lit exactement cette
  clé (`apiKeySettingKey`) → `/api/chat` consomme la clé ainsi plantée. Un anonyme peut donc
  **déplacer le trafic API** de l'entreprise.
- **`storage/route.ts`** : `POST` (**L29–49**) écrit un objet à la `key` **et** au `bucket`
  fournis par le client ; `GET` (**L51–65**) rend un lien présigné **valide 900 s** pour une
  `key` arbitraire avec `bucket` **imposé par la query** (**L58**) ; `DELETE` (**L67–86**)
  supprime à la `key` arbitraire. Les branches d'erreur (**L45**, **L82**) renvoient
  `error.message` **brut**.
- **`dwwm/route.ts`** (34 l.) : `POST` accepte `body.path` — un **chemin du système de
  fichiers du serveur** — appelle `scanDwwmDirectory(customPath)` puis `syncDwwmToDatabase()`.
  **0** appelant dans `src/` (mesuré : la route n'est atteinte par aucun écran ni client).

Deux mesures de terrain bornent le périmètre, et elles sont écrites ici plutôt qu'au moment
du correctif :

1. **Contrainte d'acquis** : `e2e/ux-startup-boot.spec.ts` **L21** fait
   `request.get("/api/runtime/diagnostic")` **sans session** et attend **200** + flux NDJSON
   avec ≥ **8** vérifications dont `database` et `runtime` en `blocking: true` (**L33–46**).
   Gate-er `diagnostic` (ou `health`) **casse une preuve déjà verte**.
2. **Contrainte de client** : `src/lib/api.ts` **L24–56** — `getJSON`/`postJSON`/`delJSON`
   renvoient **`null` sur tout `!res.ok`**. Si la route se met à répondre 401/403 sans que le
   client soit repris, l'écran *Réglages* affichera un **inventaire vide** au lieu du refus :
   une garde silencieuse, c'est-à-dire un faux succès d'écran.

Et une contrainte de coût, assumée par le défaut : D‑FK‑02 fixe « **Aucune migration** ».
Or il n'existe **aucune table d'audit HTTP** : `kernel_mission_events` (**schema.ts L412**) et
`agent_logs` (**L148–162**) sont toutes deux **rattachées à une mission**. Le « journal d'audit
sur les tentatives refusées » (étape 4 de C‑102) ne peut donc pas, dans ce budget, devenir une
ligne en base — voir la décision **D‑6**.

## Clarifications

### Session 2026-11-02

- Q (arbitrage **G7**) : `/api/dwwm` — la borner ou la supprimer ? → **A** : **suppression**
  (ratifié le 02/11/2026, approuvé dans le plan de vagues). Base mesurée : **0** appelant dans
  `src/`, `body.path` arbitraire, écriture en base non attribuée. Les **données** DWWM
  (`dwwm_modules`, `dwwm_chunks` — schema.ts L176, L196) et le module de scan **restent** : la
  suppression porte sur la **route**, pas sur le corpus.
- Q (arbitrage **G6**) : les voies de catalogue runtime reçoivent-elles une **nouvelle**
  portée ? → **A** : **non** — la portée `runtime:read` est **déjà déclarée**
  (`SCOPE.runtimeRead`, types.ts **L57**) ; `SCOPE` compte **21** entrées mesurées ce jour, et
  créer une portée jumelle serait de la dette déguisée en sécurité.
- Q : `/api/search`, `/api/image` et `/api/chat` — même défaut, même correctif ? → **Non** :
  ces trois routes **sortent** sur Internet et leur choix est **déjà écrit et prouvé** par
  `specs/025`/P061 (« session obligatoire, délibérément **aucune** portée métier », consigné
  `src/app/api/search/route.ts`). Les rouvrir rouvrirait une unité close et prouvée.
- Q : `/api/auth/login|logout|register` figurant dans les 12 sans garde sont-ils un défaut ?
  → **Non** : ils **établissent** la session. Les gating = fermer l'application. Ils restent
  hors périmètre, avec épreuve de non-régression (ils continuent de répondre).
- Q : l'écran *Réglages* doit-il disparaître ? → **Non** : `Settings.tsx` **L712**
  (`fetchSettingsStatus`) et **L728** (`saveSecret`) sont des appelants **réels**. Le texte de
  D‑FK‑02 le dit (« il faut **garder** le chemin et le **border** ») ; la ligne 170/186 citée
  dans le défaut est aujourd'hui **712/728** (le fichier a grandi) — la mesure du jour prévaut.

## Decisions

- **D-1 — `settings` : border, ne pas retirer.** Session obligatoire + portées nouvelles
  `settings:read` (inventaire en lecture) et `settings:write` (pose et retrait d'un secret).
  Recommandation maintenue contre l'alternative « une seule portée » : la distinction
  lire/écrire est exactement ce qui empêche un profil de consultation de déplacer la clé API de
  l'entreprise.
- **D-2 — `settings` : fenêtre de clés fermée.** `POST`/`DELETE` n'acceptent que la famille de
  clés **réellement appelée** par l'écran, mesurée : `secret.apikey.openai` et
  `secret.apikey.anthropic` (une seule famille d'appelants, `Settings.tsx` L728 via
  `apiKeySettingKey`). Toute autre clé est **refusée en nommant la clé**, non silencieusement.
  Sans cette borne, la portée `settings:write` reste un droit d'écrire n'importe quelle clé
  **globale** — le défaut change de propriétaire, pas de nature.
- **D-3 — `storage` : le serveur est propriétaire du `bucket`.** La requête ne fournit plus
  qu'une `key` et une **catégorie** parmi les six déjà déclarées (`CategoryEnum`, route.ts
  L19) ; `resolveBucket(catégorie)` reste la seule source du bucket, et le paramètre `bucket`
  venu du client est **supprimé du contrat**. Recommandation : session obligatoire **et**
  portées `storage:read` (lien présigné) / `storage:write` (`POST`, `DELETE`), avec un lien
  présigné **borné** (900 s, valeur déjà mesurée, non allongée).
  **Alternative écartée, et pourquoi** : `/api/storage` a **0** appelant mesuré dans le dépôt
  (`getStorageUrl`, `src/lib/api.ts` L64–67, n'est appelé par **personne** — grep sur `src/`,
  `e2e/`, `scripts/`), et une voie **déjà gouvernée** atteint le même S3
  (`/api/artifacts` : `runGuarded` + `resolveAuth(sessionBearer)` + `requireScope(missionRead)`
  aux L67–70, et `putObject` L130 / `deleteObject` L171). La suppression serait donc tentante,
  comme pour `dwwm`. **Recommandation : border maintenant, ne pas supprimer dans cette
  unité** — la suppression de `dwwm` s'appuie sur un appelant **et** un effet (scan d'un chemin
  arbitraire puis écriture en base) ; ici l'équivalence avec `artifacts` est un **faisceau**,
  pas une preuve d'absence : un déploiement ou un script hors dépôt peut demander un lien
  présigné, et le texte de D‑FK‑02 pose précisément cette question (« si `storage` doit rester
  accessible au navigateur pour les liens signés ») sans y répondre. `dwwm`, lui, est supprimé
  sur deux faits convergents : **0** appelant HTTP mesuré dans le dépôt **et** la capacité
  survit **hors réseau** — `scripts/launch.ts` L31/L414 appelle `scanDwwmDirectory()` avec un
  chemin venu de `DWWM_FORMATION_PATH` (L411), donc d'un **opérateur qui lance le serveur**,
  jamais d'un corps de requête. Ce qui disparaît est exactement la porte anonyme, pas la
  fonction. La question `storage` est donc **reportée au propriétaire, chiffrée** :
  si aucun appelant n'apparaît après la vague, la suppression de `/api/storage` est une unité
  d'une ligne — pas un changement improvisé en cours de route.
- **D-4 — `dwwm` : suppression** de `src/app/api/dwwm/route.ts` (base : **0** appelant mesuré).
- **D-5 — catalogue runtime sous `runtime:read`**, sans portée nouvelle :
  `/api/runtime/catalogue` (40 l.), `/api/runtime/catalogue/skills` (27 l.) et
  `/api/runtime/engines` (37 l.). **`engines` cesse de faire du fail-open** : sa branche
  `catch` (L16–23) répond aujourd'hui **200** avec `authenticated: false` à un appelant
  **sans** session — donc une session invalide devient une réponse successes. La route passe
  en refus nommé.
- **D-6 — le « journal » des tentatives refusées est une trace corrélée, pas une table.**
  Chaque refus (401/403) rend le `correlationId` dans l'enveloppe (mécanisme déjà dans
  `runGuarded`/`fail`) et écrit **côté serveur** une ligne structurée `[governance]` nommant la
  route, le code de refus et cette corrélation — **jamais** le contenu de la requête ni un
  secret. Un historique **interrogeable en base** des refus HTTP est une capacité distincte
  (FR-004 d'admission : une unité propre, avec sa migration) ; cette unité ne fait pas croire
  qu'elle la livre.
- **D-7 — aucune portée nouvelle n'entre dans `DEFAULT_REAL_USER_SCOPES`** (règle **A3**,
  `identities.ts` L126, mesurée à 4 entrées). Elles se délivrent **au compte-gouttes** par
  `scripts/operator-account.ts --grant` (fonction `grantScopes` L114) — donc le budget
  D‑FK‑02 « aucune migration » est tenu : **pas de ligne en base touchée**, une portée
  accordée = un acte d'opérateur.
- **D-8 — `health` et `diagnostic` restent publiques** (contrainte d'acquis n° 1 ci-dessus),
  avec **épreuve anti-fuite** : leurs trames ne doivent contenir **ni** valeur
  d'environnement, **ni** chaîne de connexion, **ni** nom d'hôte, **ni** chemin interne. Le
  texte de `diagnostic/route.ts` (L12–13) **promet** déjà cette discipline ; cette unité en
  fait une **mesure**, pas une déclaration.
- **D-9 — le client est repris dans la même unité** (pas de follow-up) : `src/lib/api.ts`
  L24–56 ne rend plus `null` pour un **401/403** ; l'écran affiche le refus nommé. Sans ça, la
  garde est vraie côté serveur et **fausse à l'écran**, ce que le projet interdit (invariant :
  l'issue réelle est rendue telle quelle).

## User Scenarios & Testing *(mandatory)*

### User Story 1 — Les secrets de l'entreprise ne sont plus à la porte du visiteur (Priority: P1)

Un visiteur sans session ouvre `/api/settings` : il reçoit un refus (401), pas un inventaire
des clés de l'entreprise. Un opérateur authentifié **sans** la portée de lecture reçoit 403,
et n'apprend rien sur les clés existantes. Seul un porteur de `settings:write` peut poser ou
retirer une clé **de la famille autorisée**, et une telle écriture est refusée en nommant la
clé hors famille. L'écran *Réglages* continue de fonctionner, avec le **refus réel** affiché
comme refus.

**Why this priority**: c'est la chaîne de dommage mesurée la plus grave — table **sans
`tenant_id`**, écriture anonyme, et la clé écrite est **consommée** par `/api/chat`
(`credentials.ts` L48–58).

**Independent Test**: `e2e/settings-guard.spec.ts` — sans cookie : GET/POST/DELETE refusés ;
avec session sans portée : refus ; avec portée : inventaire sans **aucune** valeur, puis pose
d'un secret de test et retrait, résidu **0**.

**Acceptance Scenarios**:

1. **Given** aucune session, **When** `GET /api/settings`, **Then** **401** dans une enveloppe
   gouvernée portant un `correlationId`, et **aucune** clé de réglage n'est rendue.
2. **Given** une session sans `settings:read`, **When** le même appel, **Then** **403** et une
   réponse qui ne permet **pas** de dénombrer les clés (compte et inventaire sont refusés, pas
   tronqués).
3. **Given** un porteur de `settings:write`, **When** `POST {key: "secret.apikey.openai", …}`,
   **Then** la valeur est chiffrée (AES‑256‑GCM, inchangé) puis upsertée, et la réponse ne
   contient **jamais** la valeur ni son empreinte.
4. **Given** le même porteur, **When** `POST` sur une clé **hors** de la fenêtre (D-2),
   **Then** refus nommé citant la clé, **zéro** écriture en base.
5. **Given** l'écran *Réglages* (appelant réel, `Settings.tsx` L712/L728), **When** la session
   est absente ou sans portée, **Then** l'écran affiche **le refus** — jamais un inventaire
   vide rendu comme un succès.

---

### User Story 2 — Le stockage objet n'obéit plus au client (Priority: P2)

Un lien présigné se demande avec une `key` et une **catégorie** ; c'est le **serveur** qui
résout le bucket. Les écritures et suppressions exigent une session et la portée d'écriture.
Une erreur interne ne remonte plus en clair au navigateur.

**Why this priority**: même famille de trou (aucune session), effet immédiat et coûteux —
lecture de n'importe quel objet par lien présigné, écriture/suppression à `key` et `bucket`
arbitraires (route.ts L58, L73).

**Independent Test**: mêmes trois méthodes, sans session puis avec session à portée croisée,
plus la vérification que `?bucket=` **n'a plus d'effet**.

**Acceptance Scenarios**:

1. **Given** aucune session, **When** `GET/POST/DELETE /api/storage`, **Then** **401**, et
   **aucun** lien présigné n'est produit.
2. **Given** une session avec `storage:read` mais sans `storage:write`, **When** `POST`,
   **Then** **403** et **zéro** objet écrit (compté avant/après).
3. **Given** un `GET` gouverné, **When** la requête porte `?bucket=…`, **Then** la requête est
   **refusée en nommant le paramètre** (400) : le bucket n'est plus une donnée d'entrée. Le bucket
   rendu d'un appel valide est **uniquement** celui dérivé de la catégorie (`resolveBucket`).
4. **Given** une clé invalide ou un échec S3, **When** la réponse est produite, **Then** elle
   nomme le refus **sans** recopier `error.message` brut (L45, L82 aujourd'hui).
5. **Given** un lien présigné rendu, **When** on lit `expiresInSeconds`, **Then** **900**
   (valeur mesurée, non allongée par cette unité).

---

### User Story 3 — Le catalogue runtime se lit sous portée, sans fail-open (Priority: P3)

Les trois voies de catalogue (`catalogue`, `catalogue/skills`, `engines`) exigent une session
et la portée **`runtime:read`, déjà déclarée**. `engines` ne répond plus « 200 mais pas
authentifié » à un appelant sans session : le refus est un refus.

**Why this priority**: fuite d'information de structure (catalogue complet des moteurs,
couverture, validation) sans coût métier direct ; et une **promesse contredite par le code** —
le commentaire de `engines/route.ts` L5 dit « Authenticated: requires a valid session cookie »
alors que L16–23 **répond quand même**.

**Independent Test**: les trois GET sans session → refus ; avec session portant
`runtime:read` → payload identique à aujourd'hui (non-régression de `Catalogue.tsx` et du
E2E `ux-startup-boot`).

**Acceptance Scenarios**:

1. **Given** aucune session, **When** `GET /api/runtime/catalogue`, `/…/skills`,
   `/api/runtime/engines`, **Then** **401** gouverné sur les trois.
2. **Given** une session sans `runtime:read`, **When** le même appel, **Then** **403**.
3. **Given** une session avec `runtime:read`, **When** `GET /api/runtime/engines`, **Then** la
   réponse est **celle d'aujourd'hui** pour un authentifié, et **ne contient pas** le slug du
   tenant ni le label du principal hors ce que la vue consomme.
4. **Given** le E2E d'acquisition existant (`ux-startup-boot.spec.ts`), **When** la suite
   complète rejoue, **Then** **aucune** de ses assertions sur `diagnostic`/`health` ne
   régresse (D-8).

---

### User Story 4 — La route qui accepte un chemin de fichier disparaît (Priority: P4)

`/api/dwwm` n'existe plus. Le corpus DWWM (tables `dwwm_modules`/`dwwm_chunks`, module de
scan, écran qui l'affiche déjà par une voie gouvernée) reste intact.

**Why this priority**: le risque était réel (lecture d'un chemin arbitraire + écriture non
attribuée) mais l'appelant mesuré est **0** — la correction la plus sûre est le retrait, et
elle est peu coûteuse.

**Independent Test**: `GET`/`POST /api/dwwm` → **404** ; `vitest`, `tsc` et la suite E2E
rejoués sans nouveau rouge ; grep `dwwm` dans `src/` ne montre plus que les voies gouvernées.

**Acceptance Scenarios**:

1. **Given** le dépôt après la vague, **When** on appelle `/api/dwwm`, **Then** **404** et
   **aucun** `scanDwwmDirectory` déclenché par une requête HTTP.
2. **Given** le même dépôt, **When** on lit les données DWWM par la voie gouvernée existante,
   **Then** le comportement est inchangé.

---

### Edge Cases

- **Session valide mais expirée** : 401 avec le code de refus nommé, pas de 500.
- **Écriture sans `Origin` de confiance** : `assertTrustedOrigin` s'applique aux écritures des
  deux routes (patron mesuré `projects/route.ts` L38–70) → refus distinct du refus de portée.
- **Base non configurée** : le refus 401/403 est **antérieur** au test de disponibilité base
  (une garde ne se contourne pas par un environnement dégradé) ; le 503 « base indisponible »
  ne doit plus être atteignable par un anonyme.
- **`isS3Configured()` faux** : le 503 de `storage` (L9–17) nomme des **clés** d'environnement
  — noms, jamais valeurs ; il ne devient jamais un succès silencieux.
- **`isEncrypted` faux envoyé par le client** : la pose d'une valeur **en clair** dans
  `settings` est refusée pour la famille `secret.apikey.*` (le chiffrement n'est pas une
  option du client).
- **Deux tenants, un même réglage** : la table est **globale** (aucune colonne tenant, mesuré
  L165–173). Cette unité **borne l'accès** ; rendre `settings` **cloisonné par tenant** est une
  **migration** hors du budget de D-FK-02 et reste un défaut **nommé** (voir Limites).
- **Client intolérant réutilisé ailleurs** : si un autre écran consomme ces aides
  (`src/lib/api.ts`), l'épreuve de refus rendu s'applique à lui aussi.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: `GET`, `POST` et `DELETE` de `/api/settings` DOIVENT exiger une session résolue
  (`resolveAuth` sur `sessionBearer`) ; une requête non authentifiée reçoit **401** dans une
  enveloppe gouvernée avec `correlationId`.
- **FR-002**: La lecture de l'inventaire DOIT exiger `settings:read` ; la pose et le retrait
  DOIVENT exiger `settings:write` ; un principal authentifié sans la portée reçoit **403** sans
  aucune donnée de réglage dans la réponse.
- **FR-003**: `POST`/`DELETE` sur `/api/settings` DOIVENT refuser toute clé hors de la fenêtre
  de clés nommément (D-2), **sans** effet en base.
- **FR-004**: La réponse à une pose de secret NE DOIT contenir **ni** la valeur, **ni** un
  début de valeur, **ni** un empreinte réutilisable ; l'inventaire en lecture ne rend que
  (`key`, `encrypted`, `updatedAt`) comme aujourd'hui.
- **FR-005**: `POST`, `GET` et `DELETE` de `/api/storage` DOIVENT exiger une session, la
  lecture sous `storage:read` et les mutations sous `storage:write`.
- **FR-006**: Le bucket DOIT être résolu **uniquement** côté serveur (dérivation par catégorie,
  `resolveBucket`) ; un `bucket` fourni par la requête DOIT être **refusé en nommant le
  paramètre**, et non silencieusement ignoré — une porte qui « n'écoute pas » l'entrée du client
  laisse l'appelant croire à une cible qu'il n'a pas obtenue.
- **FR-007**: Les erreurs de `/api/storage` NE DOIVENT **plus** relâcher `error.message` brut ;
  le refus est typé et nommé.
- **FR-008**: `/api/runtime/catalogue`, `/api/runtime/catalogue/skills` et
  `/api/runtime/engines` DOIVENT exiger session + portée `runtime:read` **existante** ; aucune
  nouvelle portée de catalogue ne doit être créée.
- **FR-009**: `/api/runtime/engines` NE DOIT **pas** répondre 200 à un appelant non authentifié
  (suppression du fail-open mesuré L16–23) ; le commentaire de la route et son comportement
  doivent dire la même chose.
- **FR-010**: `src/app/api/dwwm/route.ts` DOIT être supprimé ; ni `scanDwwmDirectory` ni
  `syncDwwmToDatabase` ne doivent rester atteignables par une requête HTTP.
- **FR-011**: Chaque tentative refusée (401/403) sur `settings`, `storage` et les trois voies
  de catalogue DOIT produire, côté serveur, une ligne `[governance]` nommant route, code de
  refus et `correlationId` — et l'enveloppe rendue DOIT porter ce `correlationId`.
- **FR-012**: Les nouvelles portées (`settings:*`, `storage:*`) NE DOIVENT **pas** figurer dans
  `DEFAULT_REAL_USER_SCOPES` ; elles se délivrent par `scripts/operator-account.ts --grant`.
- **FR-013**: Les écritures des deux routes DOIVENT passer par `assertTrustedOrigin` (patron
  du domaine gouverné).
- **FR-014**: Le client (`src/lib/api.ts`) DOIT distinguer le **refus** (401/403) de
  l'**indisponibilité** : un refus est rendu à l'écran comme un refus, jamais comme un
  inventaire vide.
- **FR-015**: `/api/runtime/health` et `/api/runtime/diagnostic` DOIVENT rester accessibles
  sans session (contrainte d'acquis mesurée) **et** leurs trames doivent être prouvées sans
  fuite : aucune valeur d'environnement, aucune chaîne de connexion, aucun nom d'hôte, aucun
  chemin interne.
- **FR-016**: Les routes `/api/auth/login|logout|register`, `/api/chat`, `/api/search`,
  `/api/image` NE DOIVENT **pas** voir leur contrat modifié par cette unité (P061/025 close ;
  portes d'entrée de session légitimement publiques).
- **FR-017**: Toute **migration** est hors périmètre : `drizzle/meta/_journal.json` et les
  `drizzle/*.sql` DOIVENT sortir intacts de cette unité (budget D-FK-02).
- **FR-018**: Les gardes existantes (isolation tenant, 404 anti-énumération, empreinte
  d'approbation, enveloppe gouvernée) ne DOIVENT **pas** être affaiblies pour rendre un test
  vert.

### Key Entities

- **Réglage serveur** (`settings`, table **globale** sans tenant) : clé, valeur chiffrée ou
  non, date — inventaire seule projection autorisée au navigateur.
- **Objet de stockage** : `key` + catégorie dérivant le bucket côté serveur ; lien présigné
  d'une durée de 900 s.
- **Portée** : `settings:read`, `settings:write`, `storage:read`, `storage:write` (nouvelles),
  `runtime:read` (déjà déclarée) — acte d'opérateur pour les premières.
- **Refus gouverné** : couple (`code`, `correlationId`) rendu au client et tracé côté serveur.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: La sonde `log/v1-probe-routes.mjs` (version à deux niveaux, sortie archivée
  `log/v1-probe-routes.log`) rejouée après la vague rend un **fossé d'accès** de **10 → 4** :
  les 4 restants sont `auth/login`, `auth/logout`, `auth/register` (portes d'entrée de la
  session, FR-016) et `runtime/diagnostic` (public par D-8, avec épreuve anti-fuite) — chacun
  **justifié nommément**, et **aucune** de ces quatre n'écrit en base sans session.
- **SC-002**: `e2e/settings-guard.spec.ts` vert contre `:3777` réel : 401 sans session, 403
  sans portée, inventaire rendu avec la portée, pose + retrait d'un secret de test avec
  résidu **0** compté en base.
- **SC-003**: Une écriture **anonyme** sur `secret.apikey.openai` est impossible : la chaîne
  `POST /api/settings → resolveServerApiKey → /api/chat` est coupée à la première étape, prouvé
  par l'épreuve de refus.
- **SC-004**: `?bucket=` sur `/api/storage` (GET et DELETE) est **refusé nommément** (400) dans
  **100 %** des appels testés — la cible d'aucun objet n'est plus décidée par le client ; le
  bucket d'un appel valide est **toujours** celui dérivé de la catégorie.
- **SC-005**: `/api/dwwm` répond **404** sur `GET` et `POST` ; le fichier n'existe plus dans
  le dépôt.
- **SC-006**: Zéro régression : `tsc --noEmit`, `eslint`, `vitest run`, `next build` **EXIT 0**
  et comptes comparés au socle du 02/11 (**2739 passed / 22 skipped / 0 échec** ; E2E **81
  passed / 0 failed**) ; les suites `ux-startup-boot` et catalogue restent vertes.
- **SC-007**: Une tentative refusée laisse **une** trace serveur nommée, corrélée à
  l'enveloppe rendue (épreuve : lecture de la sortie du serveur pendant le E2E).
- **SC-008**: `drizzle/` et son journal **inchangés** (`git diff --stat -- drizzle/` vide) ;
  **aucune** ligne de `.env.local` lue ni affichée pendant les preuves.

## Limites assumées et dites (pas masquées)

1. `settings` reste **global** : un porteur de `settings:write` écrit pour **tous** les
   locataires. Le cloisonner demande une migration (colonne `tenant_id`) — hors du budget de
   D-FK-02, à admettre comme unité distincte si le propriétaire le veut.
2. Le « journal » des refus n'est **pas interrogeable en base** (D-6) : trace serveur +
   corrélation, pas historique.
3. `diagnostic` reste public et continue d'exécuter ses sondes de base à la demande ; la
   contrainte d'acquis (E2E L21) prime, et l'épreuve exigée est anti-fuite, pas d'accès.
4. La conformité d'un lien présigné **déjà délivré** au navigateur n'est pas rétractée par
   cette unité (fenêtre de 900 s, valeur mesurée).

## Assumptions

- Le plan par vagues ratifié le 02/11/2026 fixe G6 (portée existante) et G7 (suppression de
  `dwwm`) ; ces deux arbitrages ne sont pas rouverts ici.
- `runtime:read` est déclarée dans `SCOPE` mais sa **distribution** effective aux comptes
  d'opérateurs existants relève de l'acte d'opérateur (D-7) ; l'unité fournit la commande, pas
  un élargissement automatique.
- L'enveloppe gouvernée (`ok`/`fail`, `runGuarded`) est le format cible des routes borderes ;
  les écrans appelants sont repris en même temps (FR-014), sinon la garde est invisible.
- Environnement de preuve : serveur de dev sur `:3777`, base managée Neon, atelier démo semé
  (`KELYOS_DEMO_ENABLED="1"` pour les E2E) — règles de commande consignées dans
  `docs/GUIDE-PREUVES-KELYOS.md`.

## Done When

- [x] Spec inscrite au REGISTRE (**P070**) **avant** `/speckit.plan` (règle d'admission FR-004) et chantier C-102 rattaché à `specs/046` dans `CHANTIERS.md`. — *REGISTRE L144 (admission 02/11, avant plan) + journal L925 ; `CHANTIERS.md` L62 et § C-102 L218.*
- [x] `settings` : session + `settings:read`/`settings:write` + fenêtre de clés + réponse assainie (FR-001…FR-004). — *`src/app/api/settings/route.ts` GET/POST/DELETE sous `runGuarded` → `resolveAuth` → `requireScope` → `mustParse` → **fenêtre avant chiffrement et avant tout SQL** (`refuseWindow`, 422 + `setting_key_not_allowed` / `secret_must_be_encrypted`) ; inventaire `key/encrypted/updatedAt` seulement. `route.test.ts` **+ `write-keys.test.ts`** verts ; preuve live `verify-routes-governed-live.ts` L-B/L-C/L-D (**100 % OK**, table `settings` relue **identique** après écriture refusée) ; E2E `settings-guard` G1/G2/G3/G5.*
- [x] `storage` : session + `storage:read`/`storage:write` + bucket serveur + erreurs typées (FR-005…FR-007). — *`src/lib/storage/target.ts` (pur, `resolveBucket` injecté) + `route.ts` : `?bucket=` → **400 nommant `bucket`**, catégorie hors liste → 400 avec la liste, indisponibilité S3 → **503 après** la faute d'entrée et non à sa place, `expiresInSeconds: 900` **non allongé**. `target.test.ts` + `route.test.ts` verts ; preuve live L-D ; message brut `error.message` disparu (codes machine only).*
- [x] Catalogue runtime sous `runtime:read`, fail-open de `engines` supprimé (FR-008, FR-009). — *`catalogue`, `catalogue/skills`, `engines` sous session + portée ; `engines` ne répond plus 200 `authenticated:false` et ne rend plus `principal.label` ni `tenant.slug` ; payload inchangé pour un porteur (`toSkillView` conservé). `catalogue/route.test.ts` (5) + `skills/route.test.ts` + `engines/route.test.ts` verts ; E2E `lot23-catalogue-code` C1–C8 + J1–J4 rejoués **29/29** sur la voie authentifiée, **aucune** assertion C6 d'anti-fuite retirée.*
- [x] `src/app/api/dwwm/route.ts` supprimé, aucune voie HTTP vers le scan de chemin arbitraire (FR-010). — *Fichier **et** dossier retirés ; `scanDwwmDirectory`/`syncDwwmToDatabase` restent importés **uniquement** par `scripts/launch.ts` et `src/lib/dwwm/scanner.test.ts` (capacité opérateur hors réseau) ; pinnée dans `routes-governance.test.ts` ; preuve live L-E (404) ; `/api/dwwm` absent des routes compilées du `next build`.*
- [x] Portées nouvelles hors `DEFAULT_REAL_USER_SCOPES`, délivrées par `operator-account --grant` (FR-012) + commande consignée. — *`SCOPE` 21 → **25** (épinglé) ; épreuve négative que les 4 portées **n'entrent pas** dans le défaut (règle A3) dans `operator-account.test.ts` ; la commande `scripts/operator-account.ts --grant settings:read,settings:write` est **rendue à l'écran** sur 403 (`data-testid="settings-grant-command"`, E2E G2).*
- [x] Client `src/lib/api.ts` repris : refus rendu, pas inventaire vide (FR-014). — *`ApiResult`/`ApiError` avec `kind: "refusal" | "unavailable"`, plus aucun `null` ambigu ; `getStorageUrl` sans `bucket`. `src/lib/api.test.ts` **14 verts** (403 garde message + corrélation serveur et **aucun** `data`) ; `Settings.tsx` : bandeau `role="alert"` « Le serveur a refusé — rien n'a été lu ni écrit. » **hors** du bloc `brain === "api"`, rendu même sans jeton (E2E G1), et l'inventaire non rendu se dit comme tel.*
- [x] Tests unitaires par route : 401 sans session, 403 sans portée, refus nommé hors fenêtre de clés, bucket ignoré, anti-fuite des messages. — *13 fichiers rejoués pour le périmètre : **147 passed / 0 failed** (routes `settings`/`storage`/catalogue ×3, modules purs, `api.test.ts`, `routes-governance.test.ts` 6, `governance-trace.test.ts`, `operator-account`, `session`).*
- [x] `e2e/settings-guard.spec.ts` vert contre serveur + base réels, résidu 0 (SC-002, SC-003). — *G1–G5 **5 passed / 0 failed** contre `:3777` + Neon réels (aucune interception) ; pose live **jouée seulement si le slot de clé est libre** (amendement T026, dit à l'écran et au log), relue `isEncrypted` vrai, clair absent de la base et du DOM, retrait, **résidu SQL à 0** ; G5 : hors fenêtre → 422 citant la clé et **relecture SQL du non-résidu**.*
- [x] Sonde de garde rejouée (deux niveaux) : le **fossé d'accès** passe de **10** à **4**, et les 4 restants sont justifiés un par un (SC-001). — *`log/v1-probe-routes-final.log` : 71 `route.ts`, **65 gouvernées**, 6 dans la liste gelée ; fossé **10 → 4** = `auth/login` + `auth/logout` + `auth/register` (les **portes d'entrée** de la session — les border sur une portée interdirait de l'obtenir) et `runtime/diagnostic` (public **par contrainte mesurée** : `e2e/ux-startup-boot` L21 exige 200 sans session ; l'**épreuve anti-fuite** L-F est passée en preuve live, aucune valeur d'environnement ni chemin interne dans les trames). Les **2** sous session (`image`, `search`) restent l'acquis de `specs/025`/P061.*
- [x] `drizzle/` inchangé, aucune valeur d'environnement lue (FR-017, SC-008). — *`git diff --stat -- drizzle/` **vide** (aucune migration : le journal des refus est la trace `[governance]` corrélée, D-6) ; aucun script de preuve n'affiche une valeur — la sonde et le live-vérificateur ne nomment que des **noms** de variables et des longueurs ; `next build` et les E2E ne font pas apparaître de secret dans les rendus assertés (G1/C1/C6, L-F, L-G).*
- [x] Portes agrégées vertes et comptes comparés au socle du 02/11, D-FK-02 radié au REGISTRE avec les preuves en face de chaque exigence (SC-006). — *`tsc` **EXIT 0** · `eslint` **0 erreur / 46 warnings** · `vitest` **2826 passed / 22 skipped / 0 failed** · 4 fichiers d'intégration **22 passed** · `race-atomicity` **9 PASS / 0 FAIL** · `next build` **EXIT 0** (47 s) · `audit-catalogue-evidence` **0 violation** · E2E **86 passed / 0 failed** (socle 81 + 5 de cette vague) · preuve live **100 % OK**. Comptes et formes de commande dans `tasks.md` § « Portes jouées » ; **D-FK-02 radié** au `REGISTRE.md`.*
