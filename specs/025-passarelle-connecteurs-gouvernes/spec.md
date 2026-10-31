# 025 · P061 — Les connecteurs sortent du dépôt sans quitter la garde

**Unité** : P061 (suite de G8/P059) · **Nature** : feature-sdd
**Entrée** : demande du propriétaire (29/10) reprise par le registre P058 : « les applications de
développement web sont absentes » et « 12 clés d'environnement lues par 0 ligne de `src/` ».
**Règle de lecture** : ce document ne cite que des faits **mesurés le 29/10/2026** sur ce dépôt.
Tout ce qui n'a pas été exécuté est écrit `NON EXÉCUTÉ`.

## 1. Terrain mesuré avant écriture (2026-10-29)

| mesure | valeur observée |
|---|---|
| Routes qui font un appel sortant **sans garde** | **3** : `src/app/api/chat/route.ts` (2 `fetch` : OpenAI, Anthropic), `src/app/api/search/route.ts` (3 `fetch` : Tavily, DuckDuckGo, Wikipedia), `src/app/api/image/route.ts` (1 `fetch` : Pollinations) |
| `middleware.ts` (garde globale) | **aucun** fichier dans le dépôt |
| `/api/chat` et la clé du serveur | la route accepte une clé **du navigateur** *ou* la clé **stockée côté serveur** (`settings`, table **globale** : `key` en clé primaire, `is_encrypted`, **aucune colonne tenant**) ; la route n'importe ni `runGuarded` ni `authenticatedContext` → **un appelant sans session peut dépenser la clé du serveur** |
| `fetch(` dans `src/lib` + `src/app/api` | **105** occurrences, **aucun** point de passage unique |
| `AbortSignal.timeout` (usage exécutable) | **0** — la seule occurrence du motif est la phrase de limitation du catalogue `#28` elle‑même, pas du code |
| Portées (`SCOPE`) | **18**, dont **aucune** pour un connecteur / une intégration sortante |
| Clés présentes mais lues par 0 ligne de `src/` | **11** : `GOOGLE_CLIENT_ID`, `GOOGLE_PROJECT_ID`, `GOOGLE_CLIENT_SECRET`, `FIGMA_TOKEN`, `SERPAPI_API_KEY`, `XAI_API_KEY`, `GROQ_API_KEY`, `GEMINI_API_KEY`, `OPENROUTER_API_KEY`, `SPOTIFY_MUSIQUE_URI`, `YOUTUBE_MUSIQUE_URL` — toutes **non vides** (longueurs mesurées 11 à 84) |
| Moteur `#20 cloud-llm-gateway` | `SCAFFOLDED` / `NOT_PROVEN` ; son unique conducteur cloud réel est `/api/chat` ; « routing, réservation, budget et fallback n'existent pas » (sa propre preuve) |
| Moteur `#28 api-integration-gateway` | `IMPLEMENTED` / `CONTRACT-PROVEN` ; sa limitation dit que la passerelle d'intégration **externe** n'est pas implémentée |
| `AppId` | **11** (`assistant`, `agents`, `dashboard`, `workspaces`, `crm`, `erp`, `code`, `terminal`, `files`, `notes`, `settings`) — **aucun** atelier, **aucun** connecteur |
| Clients qui appellent les voies ouvertes | `src/lib/runtime/realEngine.ts` → `/api/chat` (clé du navigateur) ; `src/lib/runtime/tools.ts` → `/api/search`, `/api/image` |

### 1.1 Ce que la mesure impose

1. **Le dépôt sort déjà sur Internet sans garde.** Ce n'est pas une fonctionnalité manquante :
   c'est une **voie ouverte**. La première livraison d'une unité « connecteurs » doit donc être une
   **serrure**, pas une porte de plus.
2. **Une clé sans consommateur est un mensonge de configuration.** Onze clés présentes, zéro usage :
   les ajouter à un écran ne les rendrait pas vraies, les **consommer** le ferait.
3. **Sans délai, un appel tiers tient un fil indéfiniment.** Zéro `AbortSignal.timeout` exécutable.
4. **Rien ne borne la sortie.** 105 `fetch(` sans point de passage unique, donc aucune liste
   d'hôtes, aucune taille maximale, aucun motif d'erreur commun.
5. **L'écran ne peut pas précéder la passerelle.** Construire un atelier sur les trois voies
   ouvertes reviendrait à meubler une pièce sans serrure.
6. **Le catalogue ne se relève pas par complaisance.** `#20` et `#28` ne deviennent pas
   `PROVEN-LIVE` parce qu'une clé a été lue.

## 2. Récits d'utilisation

### US1 — Un opérateur connecté obtient une réponse d'un fournisseur déclaré (priorité P1)

Depuis le cockpit, un opérateur **connecté** demande une recherche ou une complétion. Il obtient
soit un résultat borné et attribué à son fournisseur, soit une erreur typée. Aucune clé ne transite
par le navigateur : elle reste côté serveur, lue à l'appel.

**Critères d'acceptation**

1. Sans session, l'appel rend **401** avec le message du noyau, **avant** toute requête sortante.
2. Avec session mais sans la portée requise, l'appel rend **403** verbatim, **avant** toute sortie.
3. Avec session et portée, le résultat porte l'identifiant du connecteur, la durée mesurée et la
   taille reçue.

### US2 — Un appelant anonyme ne peut pas dépenser une clé du serveur (P1)

Le chemin le plus dangereux du dépôt aujourd'hui est refermé : une clé stockée pour le service
n'est plus consommable par un inconnu.

**Critères d'acceptation**

1. Une requête anonyme vers la voie de complétion rend **401** et le mouchard réseau prouve **zéro**
   connexion sortante.
2. Une clé fournie par le client est **refusée** pour les connecteurs : le serveur ne relaie jamais
   un secret d'appelant vers un tiers (refus explicite et dit, pas un échec silencieux).

### US3 — Un fournisseur sans clé est dit `BLOCKED` (P1)

**Critères d'acceptation**

1. Un connecteur configuré mais sans sa clé rend un état `blocked` qui **nomme la clé manquante**.
2. Aucun repli **silencieux** vers un autre fournisseur : le repli, s'il existe un jour, sera une
   décision écrite et visible.
3. Aucune requête sortante n'est émise dans ce cas (mesuré par mouchard).

### US4 — Ce qui n'est pas déclaré est inatteignable (P1)

**Critères d'acceptation**

1. Le client ne fournit **jamais** d'URL, ni d'en-tête, ni de méthode : seulement des paramètres
   déclarés et bornés (`query`, `max`, `langue`).
2. Un hôte absent de la table fermée n'est atteignable par aucune voie du dépôt (test de contrat).

### US5 — La garde ne devient pas un péage muet (P2)

**Critères d'acceptation**

1. Un délai dépassé rend `upstream_timeout` avec la durée déclarée du connecteur.
2. Une réponse plus grosse que la borne rend `upstream_too_large` ; un corps tronqué n'est **jamais**
   présenté comme complet.
3. Une erreur du fournisseur rend son statut et un motif **assaini** : ni clé, ni en-tête de requête.

### US6 — Une section « Connecteurs » dit l'état réel (P2)

Dans l'application **Réglages** (existante, aucun `AppId` nouveau), une section **additive** liste
les connecteurs déclarés avec trois états honnêtes : *configuré*, *bloqué (clé manquante nommée)*,
*non déclaré*. Elle n'expose aucun secret et ne lance aucun appel en s'affichant.

**Critères d'acceptation**

1. L'état affiché correspond à ce que rend le serveur (aucun état calculé dans le navigateur).
2. Aucune clé, aucun fragment de clé, aucune valeur d'environnement n'est présente dans le DOM ni
   dans `localStorage` (test).

## 3. Exigences fonctionnelles

- **FR-001** — Toute sortie vers un tiers passe par **un** point de passage (passerelle de
  connecteurs). Aucune route ne fait de `fetch` vers un hôte tiers hors de ce point. Vérifiable :
  test de contrat qui échoue si un `fetch(` apparaît hors passerelle dans `src/app/api`.
- **FR-002** — Les connecteurs sont **déclarés** dans une table **fermée** : identifiant, hôte,
  méthode, clé requise (nom seulement), délai, taille maximale, mode (lecture seule en v1).
- **FR-003** — Chaque appel exige une **session** et une **portée** dédiée. Sans session : **401**
  verbatim. Sans portée : **403** verbatim. Dans les deux cas, **zéro** requête sortante.
- **FR-004** — Aucune clé n'est renvoyée au client, inscrite dans un message d'erreur, un journal
  ou un corps de réponse. Assainissement **testé** par motif.
- **FR-005** — Un connecteur dont la clé manque rend `blocked` + `missing: [NOM_DE_LA_CLÉ]`, avec
  un statut explicite et `retryable: false` (ce n'est pas une panne passagère).
- **FR-006** — Chaque appel porte un **délai réel** (celui du connecteur). Dépassement :
  `upstream_timeout`, durée nommée.
- **FR-007** — Toute réponse est **bornée** en octets. Dépassement : `upstream_too_large` ; aucune
  troncature silencieuse.
- **FR-008** — Une erreur upstream est rendue avec son **statut** et un **motif assaini** ; jamais
  le message brut d'un fournisseur, jamais un en-tête de la requête sortante.
- **FR-009** — Le client ne transmet que des **paramètres déclarés** et bornés : jamais d'URL,
  jamais d'en-tête, jamais de méthode, jamais de corps libre.
- **FR-010** — Chaque appel rend une **trace** lisible (connecteur, durée, statut, taille, corrélation)
  **sans secret** et **sans contenu** de la requête. La trace n'est **pas** persistée en v1 (D6).
- **FR-011** — Les **11** clés orphelines sont traitées dans cette unité : chacune soit a un
  consommateur prouvé, soit est inscrite au registre **avec sa raison** et l'unité qui la prendra.
- **FR-012** — Les **trois** voies ouvertes existantes (`/api/chat`, `/api/search`, `/api/image`)
  passent sous la garde, ou restent ouvertes avec une **justification écrite** au registre. Aucune
  troisième voie.
- **FR-013** — Le catalogue `#20` et `#28` est mis à jour **selon ce qui est prouvé** ; un statut ne
  se relève que si le critère du moteur est atteint.
- **FR-014** — Une clé fournie par le **client** est refusée sur le chemin connecteur : le serveur
  ne relaie pas un secret d'appelant vers un tiers.
- **FR-015** — Le client de connecteurs est **pur et fail-fermé** : il normalise, il ne fait jamais
  confiance à la forme reçue, il ne devine pas un succès.
- **FR-016** — La section « Connecteurs » de **Réglages** est **additive** : libellés français, trois
  états honnêtes, aucun secret, aucun appel au chargement.
- **FR-017** — Aucun `AppId` nouveau, aucune fenêtre nouvelle, aucun thème nouveau.
- **FR-018** — Les refus du noyau restent **verbatim** (code + message), jamais réécrits.
- **FR-019** — Aucun connecteur **mutant** en v1 : la table fermée ne déclare que de la lecture.
- **FR-020** — Un connecteur **non déclaré** ne peut pas être atteint par un identifiant forgé
  (test d'inconnu : refus sans sortie réseau).

## 4. Exigences non fonctionnelles

- **NFR-001 — Sûreté avant richesse** : aucune capacité nouvelle ne s'ouvre avant la fermeture de
  la voie qui existe déjà.
- **NFR-002 — Secrets** : les clés ne quittent jamais le serveur ; aucune n'est écrite dans un
  artefact, un journal de preuve ou le registre (seuls les **noms** sont cités).
- **NFR-003 — Sobriété réseau** : chaque preuve utilise l'appel **le moins intrusif** du fournisseur
  (lecture de métadonnées, `GET` sans donnée d'opérateur). Aucun prompt, aucun contenu d'entreprise
  n'est envoyé à un tiers par une preuve.
- **NFR-004 — Mesure** : toute affirmation chiffrée de cette unité porte une commande rejouable.
- **NFR-005 — Langue** : UI, commentaires, messages et artefacts en **français**.

## 5. Contrats et entités

| entité | rôle | champs (esquisse) |
|---|---|---|
| `ConnectorId` | identifiant **fermé** d'un connecteur déclaré | littéral issu d'une liste fermée |
| `ConnectorDeclaration` | ce qu'un connecteur a le droit de faire | `id`, `host`, `method`, `keyName`, `timeoutMs`, `maxBytes`, `mode: "read"` |
| `ConnectorRequest` | ce que le client a le droit de demander | `id`, paramètres **déclarés** (bornés), aucune URL |
| `ConnectorResult` | ce que le serveur rend | `status: "ok" \| "blocked" \| "refused" \| "upstream_error"`, `data` assainie, `trace` (durée, taille, corrélation) |
| `ConnectorBlocked` | le cas « pas de clé » | `missing: [keyName]`, `retryable: false`, motif français |
| `ProviderCredential` | d'où vient la clé | **serveur uniquement** : environnement ou `settings` chiffré ; jamais le client |

## 6. Décisions verrouillées (écrites avant plan)

- **D1 — Une serrure avant une porte.** La passerelle de connecteurs et la fermeture des trois
  voies ouvertes précèdent tout écran d'atelier. L'ordre inverse construirait sur la faille mesurée.
- **D2 — Liste fermée.** Un connecteur est un **littéral déclaré** ; ni URL, ni hôte, ni en-tête ne
  viennent du client. Ce qui n'est pas déclaré est inatteignable.
- **D3 — Clés serveur uniquement.** Le chemin connecteur lit la clé côté serveur (environnement ou
  `settings` chiffré) ; aucune clé d'appelant n'est relayée.
- **D4 — Le BYOK du chat change de statut, et c'est dit.** `/api/chat` refuse désormais la clé du
  navigateur et exige une session : une clé dans le navigateur est un secret exposé, et la clé
  serveur globale ne peut pas rester dépensable par un anonyme. C'est une **rupture assumée**, pas
  une régression : elle referme la voie mesurée en § 1.
- **D5 — Pas de simulation, pas de repli silencieux.** Fournisseur sans clé ⇒ `blocked` nommant la
  clé. Un repli éventuel sera une décision écrite (aucun repli en v1).
- **D6 — Aucune persistance des appels en v1.** Ni paramètres, ni réponses, ni journal en base : la
  trace est rendue et journalisée sans secret. Persister des requêtes d'opérateur serait un
  traitement non mandaté ; un besoin prouvé ouvrira sa propre unité.
- **D7 — Lecture seule.** Aucun connecteur mutant en v1 : envoyer, écrire, publier restent des
  gestes sous approbation humaine (le portail #09 existe, il n'est pas contourné ici).
- **D8 — Une portée dédiée `connector:read`** (`SCOPE` 18 → **19**). Lire une API tierce n'est ni
  exécuter un outil du noyau (`tool:execute`) ni lire un domaine métier : emprunter une portée
  existante brouillerait ce que chaque portée garantit.
- **D9 — Le catalogue ne s'embellit pas.** `#20` et `#28` ne sont relevés que si leurs propres
  critères sont atteints ; sinon leur limitation est corrigée, leur statut reste.
- **D10 — Aucun `AppId`, aucune fenêtre, aucune migration.** La section « Connecteurs » vit
  **dans** Réglages.

## 7. Critères de succès

- **SC-001** — Un opérateur connecté obtient une réponse d'un connecteur configuré en < 10 s, ou une
  erreur typée ; jamais un silence.
- **SC-002** — **100 %** des appels anonymes aux voies de connecteur rendent **401** et émettent
  **0** requête sortante (mesuré par mouchard).
- **SC-003** — Un fournisseur sans clé rend `blocked` **nommant la clé**, avec **0** requête sortante.
- **SC-004** — **0** occurrence d'une clé (ou d'un fragment de clé) dans les réponses HTTP, les
  journaux de preuve, le DOM et `localStorage`.
- **SC-005** — **0** route sortante hors passerelle (mesuré) après l'unité.
- **SC-006** — Les **11** clés orphelines sont soldées : consommateur prouvé **ou** raison écrite au
  registre (compte = 11, aucun oubli).
- **SC-007** — Le catalogue porte l'état réel de `#20` et `#28` après l'unité (relève **ou**
  limitation corrigée).

## 8. Preuves attendues (aucune n'est facultative)

1. **Unitaires purs** : table fermée (identifiant inconnu refusé), bornes de paramètres, assainissement
   des erreurs, extraction de la clé jamais renvoyée.
2. **Contrat de route** : 401 sans session, 403 sans portée, `blocked` sans clé, `upstream_timeout`
   simulé, `upstream_too_large`, refus d'une URL/hôte fourni par le client.
3. **Client pur** : normalisation fail-fermée, aucun succès deviné.
4. **Script live** : opérateur **réel**, mouchard `fetch` (compte exact des sorties), `blocked` sans
   clé sur un fournisseur choisi, appel **le moins intrusif** d'un fournisseur réellement configuré
   (`GET` de métadonnées ou liste de modèles — **aucun** prompt, **aucune** donnée d'entreprise),
   isolation entre deux tenants, **résidu 0**, et **aucune** clé dans la sortie du script.
5. **Preuve navigateur** : section « Connecteurs » dans Réglages — état réel rendu par le serveur,
   aucun secret dans le DOM ni `localStorage`, anonyme refusé.
6. **Test de contrat statique** : aucun `fetch` vers un hôte tiers hors passerelle.
7. **Portes** : `tsc --noEmit` EXIT 0 ; suite complète ≥ **2094** verts (socle P059, jamais cassé) ;
   `eslint` 0 erreur sur les fichiers touchés ; `audit-catalogue-evidence.ts` 0 violation.

## 9. Limites et hors-périmètre

- **Pas d'atelier de développement web** dans cette unité : la passerelle d'abord (D1). L'écran
  d'atelier viendra quand la serrure existe et sera sa propre unité.
- **Pas de connecteur mutant** (D7) : aucun envoi, aucune écriture, aucune publication.
- **Pas de flux OAuth** (Google : `GOOGLE_CLIENT_ID`/`SECRET`/`PROJECT_ID`) : un consentement
  OAuth déplace un humain, ce n'est pas une clé d'API — unité distincte.
- **`SPOTIFY_MUSIQUE_URI` et `YOUTUBE_MUSIQUE_URL` ne sont pas des secrets d'API** (mesuré : ce sont
  des URI) : ils ne fondent aucun connecteur ; ils restent documentés comme tels.
- **Pas de persistance** des appels (D6), donc **pas de coût par tenant** ni de budget historique en
  v1 : la mesure du coût demanderait une table, donc une unité.
- **Aucune preuve d'audio, d'image générée ni de vidéo** : hors périmètre.
- **`#11 vision`, `#20` cloud, `#28` intégration** ne sont pas « livrés » par cette unité ; seul ce
  qui est mesuré sera écrit.

## 10. Hypothèses et dépendances

- **A1** — Les clés présentes sur cette machine (`SERPAPI_API_KEY`, `GEMINI_API_KEY`, `GROQ_API_KEY`,
  `OPENROUTER_API_KEY`, `XAI_API_KEY`, `FIGMA_TOKEN`) autorisent des appels de **lecture** réels ; la
  preuve n'envoie **aucune** donnée d'opérateur (NFR-003).
- **A2** — Deux connecteurs suffisent à prouver le contrat en v1 : **recherche** (SerpAPI) et
  **complétion** (un fournisseur à clé, derrière `#20`). Les autres clés sont soldées par une raison
  écrite (FR-011), pas par un faux usage.
- **A3** — La portée `connector:read` est ajoutée à `SCOPE` (`18 → 19`) et **n'est PAS** ajoutée aux
  portées par défaut : `DEFAULT_REAL_USER_SCOPES` reste **quatre** portées de lecture
  (`identity:read`, `mission:read`, `notification:read`, `mail:read`), mesuré le 29/10/2026. Un
  opérateur la reçoit **explicitement** ; l'opérateur des preuves est provisionné avec elle. Le
  moindre privilège n'est pas déplacé par commodité, et aucune migration n'est donc requise (les
  portées sont des données de principal, pas un schéma).
- **A4** — Le quota consommé par les preuves est **négligeable** et assumé (un appel de métadonnées
  par fournisseur, plus une recherche courte) ; toute preuve qui consommerait davantage serait
  remplacée par un mouchard local.
- **A5** — Aucune migration : la section « Connecteurs » lit un état **calculé** au serveur, pas une
  table.
