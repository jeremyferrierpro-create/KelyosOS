# Feature 005 — Authentification réelle de production (hors mode démo)

**ID registre** : P040-authentification-reelle-production · **Type** : feature-sdd · **Statut** : Clarifiée + planifiée + **décomposée en tâches** (session 2026-10-27) — **B1/B2/B4/B6 décidés par le propriétaire** ; **A/B/B4-bis/R8 RATIFIÉS par le propriétaire (LOT 34)** (dépassant ses choix explicites initiaux → désormais décisions propriétaires approuvées, non plus de simples propositions d'architecte) ; **`plan.md` + `tasks.md` produits** (`/speckit.tasks` exécuté, LOT 34) ; **B5 `NOT_PROVEN`** (bloquant pour l'activation en production). **Aucune implémentation** (`/speckit.implement` non lancé — gated portes V + B5).
**Créée** : 2026-10-27 · **Origine** : diagnostic LOT 25 (`KELYOS_AUTH_DESIGN.md` = conception non implémentée, P008)
**Entrée amont** : `specs/REGISTRE.md` P040. **Cette spec ne code rien** : elle spécifie des comportements observables et des critères d'acceptation testables.

## Contexte (constats établis, non réinventés)

Le diagnostic LOT 25 a établi, preuves à l'appui :

- Le **seul** parcours d'authentification disponible est **celui de la démonstration** : `POST /api/session` émet une session **uniquement** si `KELYOS_DEMO_ENABLED==="1"` **et** `NODE_ENV!=="production"` (garde fail-closed). En production, `demoEnabled()` refuse → **aucune session ne peut être mintée**.
- **Aucune vérification réelle de credential** n'existe (pas de table `credentials`/mot de passe/email/provider ; aucune dépendance d'authentification ; aucune page de connexion ; pas de middleware).
- Le **port de stockage d'identité est en lecture seule** (lookup de session/principal/tenant) — il ne sait pas **provisionner** une identité réelle.
- Le **noyau d'autorisation est déjà exploitable et réutilisable** : résolution serveur d'un porteur opaque → `(principal, tenant, scopes)` avec contrôle d'intégrité de tenant ; sessions à hash HMAC (porteur brut jamais persisté) ; cookie `HttpOnly` ; scopes ; cycle CAS et gouvernance des missions. **Authentifier n'est pas autoriser** : cette feature ajoute la **porte d'entrée** (preuve → session), pas un nouveau moteur d'autorisation.
- **L'authentification de production n'est PAS opérationnelle.** Elle ne doit être déclarée telle qu'après implémentation **et** validation réelle (hors périmètre de cette spec).

**Besoin utilisateur brut** : permettre à une personne (ou un service) **réellement identifiée** d'obtenir une session dont l'identité, le tenant et les portées sont **délivrés après vérification serveur** — et non supposés par un drapeau — tout en conservant integralement les garde-fous existants et la séparation stricte avec la démo.

## Clarifications

### Session 2026-10-27

<!-- Décisions explicites du propriétaire intégrées (arbitrages LOT 30/31). Les valeurs/paramètres chiffrés restent à concevoir au plan et ne sont PAS inventés ici. Questions A/B = arbitrages propriétaire supplémentaires, non résolus. -->

- Q : FR-005 — Quelle famille d'authentification ? → A : **Locale** (credentials gérés par Kelyos, vérifiés serveur, hachés **Argon2id**) — décision **B1** du propriétaire. Aucune délégation OIDC/OAuth.
- Q : FR-014 — Quel modèle de tenant ? → A : **Tenant unique multi-utilisateurs** ; le client ne choisit jamais son tenant — décision **B2**.
- Q : FR-024 — Politique de cycle de vie du compte ? → A : **Auto-inscription** ; **récupération de compte activée** ; **désactivation activée** ; **révocation globale des sessions activée** ; **Argon2id** ; **limitation progressive par compte et par IP** ; **mot de passe ≥ 12 caractères + contrôle des mots de passe compromis** ; **messagerie acceptée** — décision **B4**. Seuils/valeurs exacts = à définir en conception (non inventés).
- Q : B6 — Migration additive non destructive ? → A : **Préparation ultérieure autorisée uniquement** ; aucune migration créée ni appliquée dans ce LOT.
- Q : B5 — Infrastructure de production ? → A : **Non vérifiée** ; statut **`NOT_PROVEN`** maintenu, bloquant pour l'activation en production — **non résolu** par la clarification documentaire.
- **EN ATTENTE** (nouvelles questions nécessitant un arbitrage propriétaire, NON intégrées) : **A** — visibilité/isolation des données entre utilisateurs d'un même tenant ; **B** — rôles & privilèges élevés (rôle par défaut à l'auto-inscription, bootstrap du premier administrateur, source autoritative des scopes, anti-auto-élévation).

## User Scenarios & Testing *(obligatoire)*

<!-- Histoires priorisées, chacune indépendamment testable (une seule = MVP à valeur). -->

### User Story 1 — Se connecter avec une identité réelle vérifiée (Priority: P1)

**En tant qu'**utilisateur réel doté d'une identité vérifiable, **je veux** me connecter hors mode démo et obtenir une session dont l'identité, le tenant et les portées sont décidés **côté serveur après vérification de ma preuve**, **afin que** j'accède aux opérations gouvernées sans jamais pouvoir imposer mon propre principal, mon tenant ni mes scopes.

**Pourquoi cette priorité** : c'est la valeur minimale — sans authentification réelle vérifiée, la production est inutilisable ; tout le reste (révocation, cycle de vie) en dépend.

**Test indépendant** : si seule cette histoire est livrée, un opérateur peut ouvrir l'application en production, saisir une preuve d'identité valide, et obtenir un accès gouverné borné aux portées attribuées serveur — démontrable sans les autres histoires.

**Acceptation** :
1. **Given** un utilisateur muni d'une preuve d'identité valide et d'un mapping serveur vers un principal/tenant, **When** il soumet sa preuve, **Then** le serveur **vérifie la preuve**, **puis uniquement** crée et persiste une session, et restitue l'identité via un cookie de session — jamais le porteur brut dans le corps, une URL ou un log.
2. **Given** une preuve **invalide, absente ou malformée**, **When** la soumission est tentée, **Then** **aucune** session n'est créée, **aucun** cookie n'est posé, et la réponse porte un message d'erreur **sans révéler** de secret ni de détail interne (message borné, code machine).
3. **Given** une authentification **réussie**, **When** le principal résolu ne porte qu'un sous-ensemble de portées, **Then** l'utilisateur n'obtient **que** ces portées — une identité valide ne confère **jamais** automatiquement tous les droits (en particulier `tool:execute` et les droits administratifs restent attribués serveur).
4. **Given** une requête de session, **When** le client tente de fournir lui-même un principal, un tenant ou des scopes, **Then** ces champs sont **ignorés** : l'identité provient exclusivement de la preuve vérifiée et du mapping serveur.

---

### User Story 2 — Expirez, déconnectez et révoquez (Priority: P1)

**En tant qu'**utilisateur authentifié (ou un administrateur), **je veux** qu'une session expire, que la déconnexion révoque la session courante, et qu'il existe une capacité de **révoquer toutes les sessions d'un principal**, **afin que** la perte d'un appareil ou un changement de credential prenne effet de façon fiable et serveur.

**Pourquoi cette priorité** : la révocation est un prérequis de sécurité de la session réelle ; sans elle, un compte compromis reste utilisable jusqu'à expiration.

**Test indépendant** : livrable et testable une fois l'US1 en place — vérifier qu'une session expirée/révoquée est refusée et que la révocation globale d'un principal coupe toutes ses sessions et aucune autre.

**Acceptation** :
1. **Given** une session dont le délai serveur est dépassé, **When** le porteur est présenté, **Then** l'accès est **refusé** (non authentifié) et le cookie est invalidable côté client sans fabriquer de succès.
2. **Given** une session révoquée, **When** le porteur est présenté, **Then** l'accès est **refusé**.
3. **Given** une déconnexion, **When** elle est demandée pour la session courante, **Then** cette session est marquée révoquée **côté serveur** et le cookie est purgé ; les missions déjà persistées survivent (la déconnexion n'efface pas les résultats réels).
4. **Given** une demande de **révocation globale d'un principal**, **When** elle est effectuée, **Then** **toutes** les sessions actives de ce principal sont révoquées et les sessions des **autres** principaux/tenants restent intactes.
5. **Given** une révocation partielle, **When** un principal possède plusieurs sessions, **Then** la révocation ciblée d'une session ne touche **pas** les autres (comportement multi-onglets préservé).

---

### User Story 3 — Refus ferme et isolation par défaut (Priority: P1)

**En tant qu'**opérateur de sécurité, **je veux** que tout accès non vérifié, expiré, révoqué, inter-tenant ou usurpé soit **refusé par défaut**, **afin que** l'authentification réelle n'élargisse jamais la surface d'attaque existante.

**Pourquoi cette priorité** : l'invariant fail-closed est non négociable (constitution III/IV/VII) ; il doit être prouvé dès la première livraison.

**Test indépendant** : rejouable dès l'US1 sans cycle de vie complet — vérifier les codes de refus et l'absence de fuite d'existence.

**Acceptation** :
1. **Given** une opération protégée, **When** aucune session valide n'est présentée, **Then** refus non authentifié.
2. **Given** un porteur valide d'un **autre tenant**, **When** il est utilisé sur une ressource d'un tenant différent, **Then** refus **sans révéler l'existence** de la ressource (404, jamais un 403 qui confirmerait l'existence).
3. **Given** un principal dont le tenant est incohérent avec celui de sa session, **When** il est résolu, **Then** refus (incohérence d'identité) — jamais d'élévation implicite.
4. **Given** une tentative d'accès à une opération exigeant une portée non attribuée, **When** elle est demandée, **Then** refus d'autorisation (la portée manquante n'est jamais déduite de la seule connexion).
5. **Given** une panne du stockage d'identité ou du secret de runtime, **When** une opération authentifiée/protégée est tentée, **Then** échec **fermé** (indisponible), aucune émission partielle, aucun cookie, aucun faux succès.

---

### User Story 4 — Approvisionnement et cycle de vie du compte (Priority: P2)

**En tant qu'**administrateur (ou futur utilisateur), **je veux** qu'un compte réel puisse être **créé de façon contrôlée** (auto-inscription, création administrative ou invitation — selon arbitrage) et **désactivé**, **afin que** l'accès réel soit rattaché à une identité provisioning maîtrisée plutôt qu'au drapeau de démo.

**Pourquoi cette priorité** : nécessaire pour des utilisateurs humains hors démo, mais son **modèle exact dépend de décisions du propriétaire** (B2 tenant, B4 cycle de vie) — donc spécifié ici de façon comportementale, arbitrage en attente.

**Test indépendant** : une fois la méthode d'approvisionnement retenue, prouver qu'un principal provisioning peut se connecter et qu'un compte désactivé ne peut plus ouvrir de nouvelle session (les sessions existantes suivent la politique retenue).

**Acceptation** :
1. **Given** une identité provisioning (mode à arbitrer), **When** un compte est créé, **Then** un mapping **serveur** identité vérifiée ↔ principal ↔ tenant est établi ; le client ne peut pas s'auto-attribuer un tenant.
2. **Given** un compte **désactivé/supprimé**, **When** une nouvelle connexion est tentée, **Then** elle est refusée ; la révocation de ses sessions suit la politique retenue (par défaut : refus de nouvelle émission).
3. **Given** un changement de credential sensible (le cas échéant, si authentification locale), **When** il est effectué, **Then** il déclenche la **révocation globale** des sessions du principal (lien US2-AC4).

---

### User Story 5 — Séparation stricte démo ↔ réel (Priority: P3)

**En tant qu'**opérateur, **je veux** que la session de démonstration conserve son comportement actuel **et** qu'aucune voie de contournement n'existe entre démo et authentification réelle, **afin que** `KELYOS_DEMO_ENABLED=1` ne soit jamais confondu avec une authentification de production.

**Pourquoi cette priorité** : préserve les acquis (constitution VI) et empêche l'escalade par la porte démo.

**Test indépendant** : vérifier qu'en production la démo refuse et qu'aucun parcours réel ne dépend du flag de démo.

**Acceptation** :
1. **Given** `NODE_ENV=production`, **When** `KELYOS_DEMO_ENABLED=1`, **Then** l'émission de session démo **reste refusée** (fail-closed, inchangé).
2. **Given** l'authentification réelle en place, **When** elle fonctionne, **Then** elle ne repose **sur aucun** drapeau de démo ; identités démo et réelles coexistent sans intersection de privilèges.
3. **Given** une session démo (portées moindres), **When** elle est utilisée, **Then** elle ne peut en aucun cas obtenir les droits d'une session réelle, ni l'inverse par confusion.

---

### Edge Cases

- Preuve vérifiée mais **aucun mapping** identité↔principal/tenant : refus (pas de création implicite de tenant), message sans fuite interne.
- Mapping **ambigu** (une identité ↔ plusieurs principaux) : comportement défini par la politique retenue (arbitrage B2/B4) — sinon refus conservateur.
- Session expirée **pendant** une opération gouvernée en cours : régie par les invariants de mission existants (la session morte ne fabrique pas de succès).
- Secret de rotation/absent, base indisponible, fournisseur d'identité externe injoignable : **échec fermé**, jamais de repli sur la démo.
- Cookie absent/expiré côté client : relecture serveur tolérant l'absence de session, sans état « connecté » obsolète.
- Tenter la connexion **en production** sans fournisseur/mapping configuré : refus explicite (la démo n'est pas une porte de secours).

## Requirements *(obligatoire)*

### Functional Requirements

**Authentification**
- **FR-001** : System MUST allow a real user (or service) to establish an authenticated session **outside demo mode**, by presenting a proof of identity verified **server-side**.
- **FR-002** : System MUST create and persist a session **only after** the identity proof is successfully verified; a failed or absent verification MUST result in **no session and no session cookie**.
- **FR-003** : System MUST decide the associated principal, tenant and scopes **entirely server-side** from the verified identity and its mapping; client-supplied principal/tenant/scope values MUST be ignored.
- **FR-004** : The real authentication pathway MUST NOT depend on, and MUST NOT be reachable through, the demo flag (`KELYOS_DEMO_ENABLED`).
- **FR-005** : System MUST authenticate users via **local (proprietary) authentication** — Kelyos-owned credentials verified server-side and hashed with **Argon2id** (owner decision B1). No external identity provider is consumed; OIDC/OAuth delegation is explicitly **out of scope** for this feature.

**Session**
- **FR-006** : System MUST reuse the existing server-verified session lifecycle (opaque bearer resolved by HMAC hash, raw token never persisted/logged/in-JSON) for real sessions, subject to validating compatibility with the chosen flow.
- **FR-007** : System MUST carry the session to the browser via an `HttpOnly` cookie with the existing transport protections (bounded expiry, `SameSite`, `Path=/`, `Secure` decided only by explicit server config, never by a client header).
- **FR-008** : System MUST enforce server-side session expiration and revocation at every guarded operation.
- **FR-009** : Users MUST be able to log out, revoking the current session server-side while persisted mission results survive.
- **FR-010** : System MUST provide a capability to revoke **all** sessions of a principal (global revocation), distinct from and non-destructive of targeted single-session revocation.

**Identité & tenant**
- **FR-011** : System MUST bind a verified identity to exactly one principal and one tenant via a server-side mapping, refusing when the mapping is missing or inconsistent.
- **FR-012** : A client MUST NOT be able to impose its principal, tenant, or scopes.
- **FR-013** : The system MUST isolate tenants so that cross-tenant access is refused **without revealing existence** (404), on every governed route (read, execute, cancel, continuation).
- **FR-014** : System MUST adopt a **single-tenant, multi-user** model (owner decision B2): all real users belong to one organizational boundary, and a client MUST NEVER choose its tenant. (Isolation *between users sharing the same tenant* is a distinct policy — see open question A; it is **not** assumed or decided here.)

**Gouvernance (autorisation distincte de l'authentification)**
- **FR-015** : Real authentication MUST feed the **existing** governed kernel unchanged (server-side bearer resolution, scope requirement, mission governance CAS) without adding a parallel authorization mechanism.
- **FR-016** : System MUST NOT auto-elevate privileges on login; scopes come from a server-side role/reference with a least-privilege default.
- **FR-017** : Sensitive operations MUST remain subject to the existing risk, approval and per-tool permission controls; a valid identity alone MUST NOT bypass them.
- **FR-018** : System MUST apply an unknown-or-unattributed permission as **denied by default**.

**Mode démo**
- **FR-019** : The demo session MUST keep its current behavior and least-privilege scopes.
- **FR-020** : The demo gate MUST remain fail-closed and disabled in production.
- **FR-021** : There MUST be **no bypass path** between demo mode and real authentication in either direction.

**Erreurs & secrets**
- **FR-022** : Authentication and session error responses MUST NOT disclose secrets, tokens, internal paths, or existence of foreign-tenant resources (bounded machine code + truncated message).
- **FR-023** : System MUST fail closed (unavailable) when the identity store or the runtime secret is missing, performing no partial emission and setting no cookie.

**Cycle de vie du compte**
- **FR-024** : System MUST implement the account lifecycle policy set by the owner (decision B4): **self-registration (auto-inscription)** enabled; **account recovery** enabled (email-based; messaging dependency accepted); **account deactivation** enabled; **global revocation of a principal's sessions** enabled (realizable **without** a schema migration via the existing `idx_kernel_sessions_principal`); passwords stored via **Argon2id**; **progressive attempt rate-limiting per account and per IP**; passwords **≥ 12 characters** and **checked against known-breached passwords**. Exact numeric thresholds and fine mechanisms (recovery-token TTL/single-use/invalidation, lockout windows, Argon2id parameter set, whether email verification is required before activation) are **to be designed at planning** and reflect open questions A/B — **not** assumed here.

### Key Entities *(la feature manipule des données d'identité)*

- **VerifiedIdentity** : preuve d'identité vérifiée côté serveur (**subject local** — credentials Kelyos, décision B1) ; attribut clé : un identifiant stable **distinct du principal**, jamais fourni par le client.
- **IdentityMapping** : association serveur VerifiedIdentity ↔ principal ↔ **tenant unique** (B2) ; source des rôles/portées = **question B ouverte** ; évolution de schéma **additive** (B6 autorisée en préparation uniquement, **non réalisée ici**).
- **Principal** : acteur (humain) portant des scopes attribués serveur ; existant.
- **Tenant** : frontière d'isolation ; existant ; modèle **décidé = tenant unique multi-utilisateurs** (B2).
- **Session** : porteur à hash HMAC, expiration, révocation ciblée et (future) globale ; existante, cycle réutilisé.

## Success Criteria *(obligatoire — mesurable, agnostique techniquement)*

- **SC-001** : Un utilisateur réel vérifié obtient un accès gouverné en production **sans** que le mode démo soit activé ; 0 connexion réussie ne dépend du drapeau de démo.
- **SC-002** : **100 %** des tentatives présentant une preuve invalide/absente/expirée/révoquée reçoivent un refus, et **0** cookie n'est posé sans vérification serveure réussie.
- **SC-003** : Un utilisateur ne peut, par aucune requête, se faire attribuer un principal, un tenant ou une portée non accordés serveur : **0** élévation par requête client observée dans les tests.
- **SC-004** : Tout accès inter-tenant non autorisé est refusé **sans fuite d'existence** sur **toutes** les routes gouvernées (lecture/exécution/annulation/reprise).
- **SC-005** : Après révocation globale d'un principal, **toutes** ses sessions sont refusées et **aucune** session d'un autre principal/tenant n'est affectée.
- **SC-006** : Aucune réponse d'authentification/session ni aucun bundle client ne divulgue de secret, de porteur brut ou de chemin interne (vérifié par scan automatisé).
- **SC-007** : Le mode démo reste refusé en production et les parcours démo existants ne régressent pas (non-régression prouvée).
- **SC-008** : Un opérateur complet sa première connexion réelle en moins de 2 minutes une fois son compte provisionné (métrique d'expérience, hors arbitrage fournisseur).

## Assumptions

- **Réutilisation, pas de parallèle** : la feature étend la **porte d'entrée** du cycle session existant ; elle ne réécrit pas la résolution d'autorisation, les cookies, le HMAC, ni la gouvernance des missions (acquis LOT 7–24 à préserver, principe VI).
- **Hypothesis (par défaut raisonnable)** : l'identité réelle s'appuie sur un secret de runtime et un stockage d'identité déjà configurés ; en l'absence de l'un ou l'autre, refus fail-closed (déjà le comportement).
- Le porteur brut ne quitte jamais le serveur sauf via le cookie `HttpOnly` à l'émission (invariant Phase 4 conservé).
- `Secure` reste décidé **uniquement** par une configuration serveur explicite (déploiement HTTPS connu ou proxy de confiance déclaré), **jamais** par un en-tête client — dépendance à la topologie réelle (B5, non vérifiée).
- Toute évolution de base passe **exclusivement** par une migration Drizzle **additive** contrôlée, autorisée explicitement (B6) — **aucune** migration dans la phase de spécification.
- **Aucun fournisseur, compte, secret ou politique fictif** n'est présumé réel.

## Critères de test (couches séparées — ne pas confondre preuve simulée et réelle)

<!-- Chaque couche est identifiée ; les tests simulés ne constituent PAS, seuls, une preuve de fonctionnement prod. -->

- **Unitaires simulées (mémoire, hors-ligne)** : résolution d'un porteur valide → principal/tenant/scopes ; refus sans preuve, sur preuve invalide/malformée, session expirée/révoquée, incohérence de tenant (403), portée manquante (403), secret/store absents (503 fail-closed) ; portées moindres à l'émission ; garde fail-closed démo en production ; `Secure` non déduit d'un en-tête client. **Ces tests utilisent un stockage simulé → level UNIT-PASSED, jamais PROVEN-LIVE.**
- **Intégration avec stockage RÉEL** : émission **seulement après** preuve vérifiée ; porteur brut jamais en base/JSON/URL/log ; expiration + révocation ciblée + **globale** par principal observées en base réelle ; refus inter-tenant 404 sur les routes gouvernées réelles ; BFF insensible à un `Authorization` étranger. **PROVEN uniquement sur infrastructure réelle nommée.**
- **E2E navigateur réel** : connexion réelle → accès gouverné → déconnexion → refus post-révocation ; non-régression du parcours démo ; production sans flag → démo refusée. Réutiliser les campagnes existantes (cockpit/résilience/sécurité transport) et les garder vertes.
- **Anti-fuite de bundle** : scan automatisé prouvant l'absence de secret/porteur dans les bundles client.

## Décisions du propriétaire (intégrées) et questions ouvertes

<!-- Session 2026-10-27 : B1/B2/B4/B6 décidés explicitement (voir Clarifications) ; B5 reste NOT_PROVEN ; A/B = nouveaux arbitrages propriétaire requis, NON inventés ici. -->

**B1 — Famille d'authentification** (FR-005) — **DÉCIDÉ par le propriétaire : authentification LOCALE** (credentials gérés par Kelyos, vérifiés serveur, hachés Argon2id). Aucune délégation OIDC/OAuth dans cette feature.

**B2 — Modèle de tenant** (FR-014) — **DÉCIDÉ : tenant unique multi-utilisateurs.** Invariant maintenu : le client ne choisit **jamais** son tenant. (Frontière *entre utilisateurs du même tenant* = question A ouverte.)

**B3 — Source des permissions** — invariants **déjà établis par le dépôt** et non bloquants : auth ≠ autorisation ; scopes attribués serveur ; identité valide ≠ tous les droits ; permission inconnue = refus. **Résolu par les principes en vigueur.**

**B4 — Cycle de vie du compte** (FR-024) — **DÉCIDÉ : auto-inscription ; récupération activée ; désactivation activée ; révocation globale activée ; Argon2id ; limitation progressive par compte + IP ; mot de passe ≥ 12 caractères + contrôle des fuites ; messagerie acceptée.** Seuils/valeurs exacts et mécanismes fins = **à concevoir au plan** (non décidés ici).

**B5 — Infrastructure & secrets** — **STATUT INCHANGÉ : `NOT_PROVEN`.** La clarification documentaire **ne résout pas** B5. Terminaison TLS, reverse proxy, réécriture `X-Forwarded-Proto`, protection contre l'accès direct, cookie `Secure`, stockage/rotation des secrets : **à établir par preuves opérationnelles** avant toute activation en production. `KELYOS_TRUST_PROXY` n'est pas une frontière autonome.

**B6 — Évolution de la base** — **DÉCIDÉ : préparation ultérieure d'une migration additive non destructive AUTORISÉE** (table de credentials — car B1 local — et mapping identité↔principal↔tenant). **Aucune migration créée ni appliquée ici.** Une autorisation de préparation **ne vaut pas** autorisation d'application.

### Questions tranchées au niveau conception puis RATIFIÉES par le propriétaire (LOT 33 conception → LOT 34 ratification)

<!-- Conçues par l'architecte au LOT 33 (dépassant les choix explicites du propriétaire) puis RATIFIÉES par le propriétaire le 2026-10-27 (LOT 34 : « JE valide »). Ces points sont désormais des décisions propriétaires approuvées, pas de simples propositions. -->

**A — Visibilité intra-tenant** → **retenu : modèle mixte A3 à moindre privilège** (données partagées par nature accessibles aux acteurs autorisés du tenant ; données personnelles/privées visibles par leur propriétaire et ayants droit explicites ; **absence de règle = refus**, jamais ouverture implicite ; isolation inter-tenant existante maintenue et non suffisante). Inventaire des domaines à produire au plan.

**B — Rôles et privilèges** → **retenu** : rôle par défaut minimal à l'auto-inscription (**sans `tool:execute` ni privilège admin**) ; scopes autoritaires **serveur persistés** ; **auto-élévation interdite** ; attribution/retrait protégés par autorisation serveur **journalisée** ; **garde du dernier administrateur actif** ; **le premier inscrit ne devient jamais admin automatiquement** ; bootstrap = **provisionnement ponctuel, contrôlé, non public** (réutilisation du seed existant après vérification d'adéquation ; aucune e-mail admin inventée).

**B4-bis — Vérification d'e-mail** → **retenu : vérification obligatoire avant activation métier complète** (auto-inscription maintenue ; message de vérification possible mais **aucune permission métier avant validation**) ; réponses limitant l'énumération, jeton à expiration/usage unique, limitation des envois, renvois sûrs.

## Périmètre

**Inclus (spécification seulement)** : comportements observables d'authentification réelle, session, identité/tenant, gouvernance, mode démo, critères de test par couche, exposition des arbitrages.

**Exclu (hors de cette feature et de ce LOT)** : **toute implémentation** ; page de connexion ; modification des routes de session ; ajout de tables/migrations ; installation d'un fournisseur ou d'une bibliothèque ; création d'utilisateurs réels ; bascule du mode d'exécution gouverné par défaut ; déblocage de Python gouverné ; modification du cockpit/Dock/navigation ; refonte des 28 moteurs. Ces opérations exigent une **décision explicite après arbitrage** des bloquants.

## Critère de sortie de la feature

La spec est clarifiée pour **B1/B2/B4/B6** et **A/B/B4-bis tranchés au niveau conception (LOT 33)** ; `plan.md` est produit. **`/speckit.plan` ne vaut pas implémentation.** `B5` demeure un prérequis **opérationnel** (non documentaire) pour l'activation en production. **Aucune authentification de production n'est déclarée opérationnelle.**
