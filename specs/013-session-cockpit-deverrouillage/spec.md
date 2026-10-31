# Feature Specification: Déverrouillage P0 — session opérateur visible et missions réellement visibles

**Feature Branch**: `013-session-cockpit-deverrouillage`

**Created**: 2026-10-28

**Status**: Implemented (PROVEN-LIVE, hors connexion humaine réelle — compte opérateur à provisionner)

**ID registre** : P048-session-cockpit-deverrouillage · **Type** : feature-sdd · **Statut** : Implémenté · **PROVEN-LIVE** (2026-10-28) — sauf connexion humaine réelle, bloquée par l'absence de compte opérateur (`kernel_credentials` = 0), à provisionner avec les identifiants choisis par l'utilisateur.

**Input**: User description: « Commence par le déverrouillage P0 (session + visibilité des missions) comme première unité de travail Spec Kit. »

## Contexte et pourquoi maintenant

Le produit possède une chaîne d'authentification **réelle** côté serveur (Feature 005 : `POST /api/auth/login`, `login()` fail-closed, Argon2id, `kernel_sessions`, `provisionRealUser`) et une chaîne d'exécution gouvernée **prouvée** (LOT 7–20, missions orchestrées persistées en Neon). Pourtant, **à l'écran, rien de tout cela n'est atteignable**. Trois mesures prises en vif le 28/10/2026 sur `http://127.0.0.1:3100` établissent le blocage :

| mesure | résultat observé | conséquence |
|--------|------------------|-------------|
| `POST /api/session` | `403 forbidden` — « Mode démonstration désactivé (KELYOS_DEMO_ENABLED requis, hors production). » | la seule voie de session actuellement câblée dans l'UI est fermée |
| `GET /api/session` | `405 Method Not Allowed` | aucune route ne permet à l'interface de **lire** l'état de session |
| `GET /api/runtime/identity` | `401 unauthorized` — « Jeton d'accès requis. » | l'état d'identité n'est lisible qu'en cas de succès |
| `POST /api/auth/login` | `401 unauthorized` — « Identifiants invalides. » | la voie réelle **répond** (elle atteint la vérification), mais `kernel_credentials` contient **0 ligne** : aucun compte ne peut exister |
| `GET /api/cockpit/missions/orchestrated` | `401 unauthorized` | 155 missions orchestrées réellement persistées sont **invisibles** dans le Dashboard |

**Cause racine, en deux volets indépendants** :
1. **Aucune lecture d'état de session.** L'interface ne peut pas savoir « qui suis-je / suis-je connecté / la démo est-elle disponible et pourquoi pas ». Elle ne découvre son état qu'en essuyant un 401 sur une route métier, ce qui produit des messages morts (« Jeton d'accès requis. ») au lieu d'une action.
2. **Aucun compte opérateur provisionnable.** `provisionRealUser` existe et fonctionne, mais n'est exposé par aucun outil : le propriétaire du produit ne dispose d'aucun moyen de se créer un compte sans écrire de code.

Ce n'est **pas** un manque de code d'authentification : c'est un manque de **surface** (lecture d'état + provisionnement + rendu). La présente feature construit cette surface et **ne réimplémente aucune règle de sécurité** : elle consomme les primitives existantes (`login()`, `resolveAuth`, `provisionRealUser`, `revokeSession`) telles quelles.

**Contrainte d'architecture supérieure** : ADR-0001 (le noyau `src/lib/kernel/*` reste sans LLM) et ADR-0002 (voie gouvernée à effets réels). Aucune migration : `kernel_sessions`, `kernel_principals`, `kernel_identities`, `kernel_credentials`, `kernel_tenants` existent déjà. `runGovernedOrchestrated`, `state-machine.ts` et le journal d'étapes LOT 16 sont **hors périmètre et non modifiés** (non-régression).

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Je vois toujours où j'en suis et je peux entrer (Priority: P1)

En tant qu'opérateur de l'agence, je veux que la barre de menus m'indique **en permanence** mon état de session — non connecté, connecté en réel, connecté en démonstration — et me permette d'**entrer** par un formulaire de connexion réel, de **sortir** par une déconnexion révoquée côté serveur, ou d'**activer la démonstration** en sachant explicitement pourquoi elle est ou non disponible, afin de ne plus jamais rencontrer un cul-de-sac sans issue.

**Why this priority**: Sans cette tranche, aucune autre fonctionnalité protégée n'est atteignable : c'est la porte d'entrée du produit. Elle est indépendamment livrable et testable, et elle débloque à elle seule 155 missions déjà persistées.

**Independent Test**: Sur serveur réel avec `DATABASE_URL` actif et au moins un compte provisionné, ouvrir le cockpit : la barre de menus affiche « Non connecté » ; ouvrir le menu, saisir les identifiants, valider ; l'indicateur passe à l'identité résolue (libellé + tenant, badge « réel ») ; recharger la page : l'état est **relu** depuis le serveur et reste connecté ; se déconnecter : l'indicateur repasse à « Non connecté » et recharger la page ne rétablit **pas** la session (révocation serveur, pas seulement effacement du cookie).

**Acceptance Scenarios**:

1. **Given** un navigateur sans cookie de session, **When** il interroge l'état de session, **Then** le serveur répond `200` avec `authenticated: false`, `mode: "none"` et les capacités disponibles (`login`, `demo`) accompagnées de leur motif, **sans jamais** répondre `401` ni `405`.
2. **Given** un opérateur saisissant des identifiants valides, **When** il valide le formulaire, **Then** une session réelle est émise en cookie `HttpOnly` et l'indicateur affiche l'identité résolue ; **Then** toute réponse JSON reste **dépourvue** de jeton, de hachage ou de mot de passe.
3. **Given** un opérateur saisissant un mot de passe erroné, **When** il valide, **Then** l'interface affiche le message générique du serveur (« Identifiants invalides. ») sans confirmer l'existence du compte, et le champ mot de passe est vidé.
4. **Given** une session réelle active, **When** l'opérateur se déconnecte, **Then** la session est **révoquée en base** (pas seulement le cookie effacé), l'indicateur repasse à « Non connecté », et un rechargement de page ne rétablit pas l'accès.
5. **Given** le mode démonstration **désactivé** sur le serveur, **When** l'opérateur ouvre le menu de session, **Then** l'action de démonstration est présentée **indisponible avec le motif exact renvoyé par le serveur** (ici : `KELYOS_DEMO_ENABLED` requis, hors production), et l'interface ne propose pas une action qui échouera en silence.
6. **Given** une session expirée côté serveur, **When** l'interface relit son état, **Then** elle affiche « Non connecté » avec une mention d'expiration — jamais un état connecté fantôme.

---

### User Story 2 - Je vois mes missions réelles, sans invention (Priority: P2)

En tant qu'opérateur connecté, je veux que le Dashboard affiche **mes missions réellement persistées** — les missions orchestrées multi-étapes **et** les missions du noyau gouverné — avec, pour chaque panneau, un état honnête et distinct (non autorisé / indisponible / vide / données), afin de travailler sur des faits et non sur des compteurs simulés.

**Why this priority**: C'est l'objet même du déverrouillage : rendre visible un historique déjà existant (155 missions orchestrées, 19 missions gouvernementales mesurées). Sans elle, la session ne sert à rien ; mais elle est testable indépendamment de P3.

**Independent Test**: Avec une session valide portant le scope `mission:read`, ouvrir le Dashboard : le panneau « Missions orchestrées » liste les missions du tenant courant avec état et journal d'étapes dépliable ; le panneau « Missions gouvernées » liste les missions du noyau. Se déconnecter : les deux panneaux basculent en état « non autorisé » avec l'action de connexion, **sans** conserver de ligne fantôme.

**Acceptance Scenarios**:

1. **Given** une session valide avec `mission:read`, **When** le Dashboard se charge, **Then** chaque panneau affiche les missions **du tenant courant uniquement**, avec leur état réel et leur horodatage.
2. **Given** une session valide mais un tenant sans aucune mission, **When** le Dashboard se charge, **Then** le panneau affiche un état « vide » explicite — jamais un exemple, jamais un chiffre inventé.
3. **Given** une absence de session, **When** le Dashboard se charge, **Then** les panneaux affichent « non autorisé » avec un bouton d'accès à la session, **sans** requête métier en boucle ni message d'erreur brut.
4. **Given** une base indisponible (`503`) ou un scope manquant (`403`), **When** le Dashboard se charge, **Then** le panneau distingue explicitement **indisponible** de **non autorisé** et rend le code d'erreur machine, sans jamais afficher zéro mission comme si c'était la vérité.
5. **Given** un opérateur qui se connecte, **When** la session devient active, **Then** les deux panneaux se rechargent automatiquement sans rechargement de page complet.
6. **Given** un opérateur qui se déconnecte, **When** la session devient nulle, **Then** les deux panneaux repassent en « non autorisé » et **aucune** mission du tenant précédent ne reste affichée.

---

### User Story 3 - Je peux créer mon compte sans écrire de code (Priority: P3)

En tant que propriétaire du produit, je veux une commande d'exploitation qui me crée un compte opérateur (tenant, principal humain, identité vérifiée, mot de passe Argon2id) en réutilisant le provisionnement existant, sans jamais afficher mon mot de passe, sans accepter d'exécution en production, et sans dupliquer un compte existant par accident.

**Why this priority**: Sans elle, P1 est inutilisable en pratique (aucun compte n'existe : `kernel_credentials` = 0). Elle est néanmoins indépendante : elle se prouve par un test d'intégration contre une base réelle, sans toucher l'interface.

**Independent Test**: Fournir e-mail, mot de passe (≥ 12 caractères), slug de tenant et libellé via l'environnement d'invocation ; exécuter la commande ; vérifier la création en base ; se connecter avec ces identifiants ; relancer la commande avec le même e-mail et vérifier qu'elle **refuse** en indiquant que le compte existe (et qu'elle ne crée pas de doublon).

**Acceptance Scenarios**:

1. **Given** une base réelle et un e-mail inconnu, **When** l'opérateur provisionne, **Then** un tenant non-démo, un principal humain `active`, une identité **vérifiée** et un justificatif Argon2id sont créés, et la sortie **n'affiche jamais** le mot de passe.
2. **Given** un e-mail déjà provisionné, **When** l'opérateur relance sans option explicite de rotation, **Then** la commande **échoue proprement** sans créer de second principal ni de seconde identité.
3. **Given** une rotation de mot de passe explicitement demandée, **When** l'opérateur la lance, **Then** le justificatif est remplacé aux paramètres courants et l'identité/tenant restent inchangés.
4. **Given** `NODE_ENV=production`, **When** la commande est lancée, **Then** elle refuse de s'exécuter.
5. **Given** un mot de passe de moins de 12 caractères, **When** l'opérateur provisionne, **Then** la commande refuse avec le minimum requis.
6. **Given** un élargissement de droits demandé explicitement (par exemple `mission:write`, `tool:execute`), **When** l'opérateur le déclare, **Then** les scopes sont appliqués **tels que déclarés côté serveur** et un avertissement explique que le défaut est le moindre privilège.

---

### Edge Cases

- **Cookie présent mais session révoquée/expirée** : l'état doit être `authenticated: false` — la lecture d'état ne doit jamais fabriquer un acteur ; le cookie résiduel doit être signalé comme tel (nettoyage proposé), jamais interprété.
- **Secret runtime absent** (`KELYOS_RUNTIME_SECRET`) : la session réelle est **impossible** ; l'état doit l'exposer comme capacité indisponible (`login: false` + motif), pas comme erreur 500.
- **Base absente** (`DATABASE_URL` manquant) : idem — `available: false` avec motif, jamais un crash de la barre de menus.
- **Double soumission du formulaire** : une seule requête de connexion doit partir ; le bouton se désactive pendant l'attente.
- **Connexion pendant qu'une session démo est active** : la nouvelle session réelle **remplace** le cookie ; aucun mélange d'identités, aucun accès aux missions du tenant démo.
- **Déconnexion alors qu'aucune session n'existe** : idempotente, `200`, indicateur reste « Non connecté ».
- **Deux onglets** : la déconnexion dans l'un doit être observée dans l'autre au prochain sondage d'état (pas de session fantôme locale).
- **Tenant démo** : jamais connectable par mot de passe (règle `isLoginable` existante) ; l'état ne doit jamais présenter le tenant démo comme un compte réel.
- **Très grand historique** : le panneau doit rester borné (limite d'affichage) et indiquer qu'il est tronqué plutôt que de tout charger.
- **Échec réseau pendant la lecture d'état** : l'indicateur affiche « état inconnu » (distinct de « non connecté ») pour ne pas mentir.

## Requirements *(mandatory)*

### Functional Requirements

**Lecture d'état de session**

- **FR-001**: Le système MUST exposer une lecture d'état de session accessible **sans** session valide, répondant toujours `200` avec une enveloppe gouvernée standard (`ok`, `correlationId`), et **jamais** `401`, `405` ou `403` du seul fait de l'absence de session.
- **FR-002**: L'état renvoyé MUST contenir au minimum : `authenticated`, `mode` (`real` | `demo` | `none`), et — lorsque authentifié — le libellé et la nature du principal, le slug et le caractère démo du tenant, les scopes effectifs, et l'expiration de session.
- **FR-003**: L'état MUST exposer les **capacités** d'entrée avec leur motif : connexion réelle disponible ou non, démonstration disponible ou non, et pour chaque indisponibilité le motif exact et actionnable fourni par le serveur.
- **FR-004**: La lecture d'état MUST être strictement dépourvue de matière secrète : aucun jeton brut, aucun hachage de jeton, aucun mot de passe, aucune valeur de cookie. Elle MUST ne jamais émettre, rafraîchir ni révoquer de session (lecture seule, idempotente).
- **FR-005**: Une session expirée, révoquée ou irrésolue MUST être présentée comme `authenticated: false`, avec mention d'expiration/révocation, jamais comme un acteur valide.

**Entrée et sortie côté interface**

- **FR-006**: La barre de menus MUST afficher en permanence un contrôle de session reflétant l'état serveur (connecté réel / connecté démo / non connecté / état inconnu), distinct visuellement et textuellement.
- **FR-007**: Le contrôle de session MUST permettre une connexion réelle par e-mail et mot de passe via la route de connexion existante, et une déconnexion réelle via la route de déconnexion existante.
- **FR-008**: La déconnexion MUST être une **révocation serveur** (la session persistée devient inutilisable) et pas seulement l'effacement du cookie côté client.
- **FR-009**: L'activation de la démonstration MUST rester une action explicite ; lorsqu'elle est indisponible, le contrôle MUST l'afficher **désactivée avec son motif** et ne MUST pas lancer une requête vouée à l'échec.
- **FR-010**: L'interface MUST ne stocker aucun mot de passe, aucun jeton et aucune matière secrète dans le stockage navigateur ; le champ mot de passe MUST être vidé après chaque tentative.
- **FR-011**: Une tentative échouée MUST afficher le message générique du serveur tel quel (aucune reformulation qui confirmerait l'existence d'un compte) et MUST être annoncée aux technologies d'assistance (`aria-live`).
- **FR-012**: Une connexion ou une déconnexion MUST propager l'invalidation de l'état aux consommateurs (panneaux de missions) sans rechargement complet de page.
- **FR-013**: Le formulaire MUST respecter le minimum de mot de passe de 12 caractères côté saisie, sans se substituer à la validation serveur.

**Visibilité des missions**

- **FR-014**: Le Dashboard MUST présenter, en panneaux distincts, les missions **orchestrées** et les missions du **noyau gouverné** du tenant courant, en consommant les routes gouvernées existantes.
- **FR-015**: Chaque panneau MUST distinguer explicitement quatre états : `non autorisé` (aucune session / scope manquant), `indisponible` (base ou dépendance absente), `vide` (zéro mission réelle), `données`.
- **FR-016**: Aucun panneau MUST afficher de mission, de compteur ou d'exemple non issus d'une réponse serveur réelle ; en cas d'échec, le code machine de l'erreur MUST être rendu, non masqué.
- **FR-017**: L'état `vide` MUST être distingué de l'état `indisponible` : « aucune mission » n'est jamais déduit d'un échec.
- **FR-018**: Le panneau orchestré MUST conserver la lecture du journal d'étapes par mission (capacité LOT 16 existante) et ne MUST pas la modifier.
- **FR-019**: L'affichage MUST être borné (limite explicite) et MUST indiquer une troncature quand le nombre de missions dépasse la limite affichée.
- **FR-020**: L'isolation tenant MUST être garantie par le serveur : aucune mission d'un tenant ne MUST apparaître après un changement de session, même via un cache client résiduel.

**Provisionnement opérateur**

- **FR-021**: Le système MUST fournir un outil d'exploitation de provisionnement construisant compte et identifiants **exclusivement** sur les primitives existantes, sans réimplémenter de règle d'authentification ni ajouter de table.
- **FR-022**: L'outil MUST refuser de s'exécuter en production et MUST refuser un mot de passe de moins de 12 caractères.
- **FR-023**: L'outil MUST n'afficher, ne journaliser et ne transmettre **aucune** matière secrète (mot de passe, jeton, hachage) ; l'entrée du mot de passe MUST éviter l'historique de commandes.
- **FR-024**: L'outil MUST être sans effet sur un compte existant par défaut ; toute rotation de mot de passe MUST exiger une option explicite.
- **FR-025**: L'outil MUST appliquer par défaut le moindre privilège existant et MUST n'élargir les scopes que sur déclaration explicite, accompagnée d'un avertissement.

**Non-régression et honnêteté**

- **FR-026**: La présente feature MUST ne modifier ni `runGovernedOrchestrated`, ni la machine à états, ni le journal d'étapes LOT 16, ni le comportement de la voie démo existante (hors lecture).
- **FR-027**: Aucune migration de schéma MUST être introduite : les tables d'identité, de principal, de session et de mission existent.
- **FR-028**: Toute indisponibilité MUST être rendue comme un **état** explicite et non comme un succès dégradé ; aucun message ne MUST affirmer une réussite non vérifiée.

### Key Entities *(include if data)*

- **État de session** : vue **projetée** et assainie de la session courante — authenticité, mode (`real`/`demo`/`none`), identité affichable (libellé, nature), tenant (slug, caractère démo), scopes, expiration ; plus les **capacités** d'entrée et leurs motifs. Aucune matière secrète. Dérivée, jamais persistée.
- **Capacité d'entrée** : couple `disponible` + `motif` décrivant si la connexion réelle et la démonstration sont utilisables, et pourquoi elles ne le sont pas. Dérivée de la configuration serveur, jamais du client.
- **Compte opérateur** : ensemble tenant non-démo + principal humain + identité vérifiée + justificatif Argon2id, tel que déjà modélisé par les tables du noyau. Créé par l'outil d'exploitation, jamais par auto-inscription publique.
- **Mission** : entité déjà persistée par les deux systèmes d'exécution (orchestrée multi-étapes ; noyau gouverné). La feature ne la modifie pas, elle la **rend visible** avec son état, son horodatage et son journal d'étapes.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: Depuis un démarrage à froid avec **zéro** identifiant en base, un opérateur atteint une session authentifiée et des missions visibles en **moins de 3 minutes**, sans modifier de fichier de code.
- **SC-002**: La lecture d'état de session répond `200` de façon **déterministe** dans les quatre situations mesurées (aucun cookie, cookie valide, cookie expiré, cookie révoqué) — et `0` réponse `401`/`405` imputable à l'absence de session.
- **SC-003**: Avec une session valide, les panneaux de missions rendent l'historique réel du tenant (au moins les 155 missions orchestrées mesurées) et **0** mission fabriquée.
- **SC-004**: La déconnexion réduit à `0` le nombre de sessions actives de ce principal, et les panneaux repassent en « non autorisé » en un cycle de sondage.
- **SC-005**: Le message cul-de-sac « Jeton d'accès requis. » n'est plus jamais présenté comme état d'écran sans action proposée ; il ne subsiste que comme code d'erreur API dans une réponse serveur.
- **SC-006**: L'outil de provisionnement affiche `0` occurrence de matière secrète dans sa sortie sur 3 exécutions consécutives (création, refus de doublon, rotation).
- **SC-007**: Les portes de qualité sont vertes : typage strict sans erreur, suite de tests complète sans échec, et preuve live contre la base réelle avec **tous** les cas de la colonne « Independent Test » rejoués et journalisés.

## Assumptions

- La base Neon réelle reste la source de vérité et demeure accessible ; en son absence, les états `indisponible` sont la réponse attendue, pas un contournement.
- La Feature 005 (authentification réelle) est **réutilisée telle quelle** : ses règles (`isLoginable`, moindre privilège, message générique, limitation de débit) ne sont ni redéfinies ni assouplies par cette feature.
- Le secret runtime (`KELYOS_RUNTIME_SECRET`) est une précondition d'exploitation ; son absence est un état explicite, pas un bug à masquer.
- Le mode démonstration **reste** un confort de développement à drapeau explicite : cette feature ne l'active pas d'office et ne dépend pas de lui pour démontrer son succès.
- L'opérateur est unique dans cette étape (« mon outil de travail ») ; la gestion multi-utilisateurs, l'invitation par e-mail et la récupération de mot de passe sont **hors périmètre**.
- Les moteurs et mini-applications métiers (étapes suivantes de la feuille de route) ne sont pas traités ici : cette feature ne fait que rendre l'écosystème **atteignable**.
