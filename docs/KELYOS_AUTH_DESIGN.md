# KELYOS — Conception de l'authentification utilisateur réelle

**Statut : DOCUMENT DE CONCEPTION — NON IMPLÉMENTÉ.**
Rédigé en Phase 4G (§7). L'authentification utilisateur réelle reste **hors périmètre d'implémentation** ; ce document prépare une décision future exploitable. Il ne décrit **aucune** connexion simulée et ne doit pas être lu comme une fonctionnalité livrée.

> La session de démonstration actuelle (`kelyos_session`, `cockpit-demo`) **n'est pas** une authentification utilisateur : son identité est imposée côté serveur et bornée ; elle ne prouve **pas** qui est l'appelant. Ce document explique comment passer d'une identité *imposée* à une identité *vérifiée*.

---

## 1. Besoin d'identité vérifiée

Aujourd'hui `resolveAuth()` transforme un porteur opaque en `(principal, tenant, scopes)` **uniquement** si une ligne `kernel_sessions` valide existe (hash HMAC connu, non expiré, non révoqué) et que le principal/tenant intégral est résolu. C'est une **frontière d'autorisation** saine, mais la *création* de la session repose sur un drapeau de démo, pas sur une preuve d'identité.

Le besoin réel : comment une **personne ou un service distinct** obtient-il un porteur dont l'identité, le tenant et les portées sont **délivrés après vérification**, et non supposés ? Sans cela :
- pas de séparation multi-utilisateurs au sein d'un tenant ;
- pas d'audit fiable d'un acteur humain réel ;
- la démo ne peut être ouverte hors d'un contexte strictement local/contrôlé.

## 2. Options d'architecture compatibles avec le dépôt

Le dépôt est **agnostique du cerveau** (`ADR 0001`) et Next.js 16 App Router ; `resolveAuth` est **transport-agnostique** (reçoit une valeur `Authorization`). Trois familles sont compatibles :

1. **Authentification locale propriétaire** — un store `kernel_*` étendu (credentials hachés, sessions existantes). Le contrôle reste dans le dépôt ; aucun service externe ; conforme à la philosophie « brain-agnostic ». Coût : gérer mots de passe, réinitialisation, vérouillage.
2. **Fournisseur externe OIDC/OAuth2** — délégation de l'identité à un fournisseur ; le dépôt ne consomme qu'un *jeton d'identité vérifié* et le mappe vers un principal/tenant. Coût : secrets client, URLs de redirection, horloge/jwks, **SMTP/invitations** hors périmètre actuel.
3. **Hybride** — OIDC pour l'identité humaine + jetons de service pour l'automatisation. Plus riche, plus de surface de décision.

Aucune option n'est retenue ici : c'est une **décision de propriétaire** (§10).

## 3. Rôle de la session serveur et du cookie

Indépendamment de l'option choisie, le motif existant doit être conservé et reste la bonne shape :

- l'identité est résolue **côté serveur** en base (`kernel_sessions`) ;
- le **porteur brut ne quitte jamais le serveur** hormis via le cookie `HttpOnly` (posé une seule fois à l'émission) ;
- seul `HMAC(KELYOS_RUNTIME_SECRET, token)` est persisté (fuite de base ≠ porteur utilisable) ;
- le cookie porte `HttpOnly`, `SameSite=Lax`, `Path=/`, `Max-Age` borné ; `Secure` n'est décidé **que** par une configuration **serveur explicite** — `KELYOS_COOKIE_SECURE` (déploiement HTTPS connu) ou un proxy de confiance déclaré via `KELYOS_TRUST_PROXY` — et **jamais** par `X-Forwarded-Proto` d'un client direct, car `req.nextUrl.protocol` est lui-même plié depuis cet en-tête par Next.js (durcissement Phase 4H) ;
- la **validation** (expiration + révocation) est déjà **serveur** dans `resolveAuth`.

La future connexion réelle **réutilise** ce cycle de vie ; elle ne change que **l'entrée** : `POST /api/session` deviendrait un callback vérifiant une preuve (credentials ou jeton d'identité) **avant** d'insérer une session, au lieu d'un simple drapeau.

## 4. Association principal ↔ tenant ↔ portées

- Le **tenant** doit être décidé côté serveur à partir de l'identité vérifiée (jamais fourni par le client) — le modèle `kernel_principals.tenantId` + le contrôle d'intégrité `resolveAuth` (incohérence → 403) le permettent déjà.
- Le **principal** est déduit de la revendication d'identité (subject local ou `sub` OIDC mappé).
- Les **portées** proviennent d'un rôle/référentiel serveur, avec le même principe de **moindre privilège** que `DEMO_SCOPES`. Aucune portée administrative implicite.
- La table de mappage identité↔principal est une **évolution de schéma** à discuter (une migration additive non destructive), **non** réalisée ici.

## 5. Isolation inter-tenant

Déjà en place au niveau des lectures/écritures gouvernées : `auth.tenant` filtre les missions et une ressource d'un autre tenant est **404** (non « 403 », pour ne pas révéler l'existence). À maintenir comme invariant pour l'auth réelle : toute jointure/where doit rester borné par le tenant résolu serveur. Les campagnes P1/P2/C couvrent déjà ce refus inter-tenant.

## 6. Expiration, révocation, déconnexion

- **Expiration serveur** : `kernel_sessions.expiresAt` + contrôle `resolveAuth` (existant, testé). Aligner `Max-Age` du cookie ≤ TTL serveur.
- **Révocation ciblée** : `revokeDemoSession` marque `revokedAt` par `tokenHash` unique → ne touche **pas** les autres sessions (comportement multi-onglets documenté Phase 4F). Avoir une révocation **par principal** (toutes les sessions) sera nécessaire à la déconnexion globale / changement de mot de passe : à ajouter comme capacité distincte, non destructive.
- **Déconnexion** : `DELETE /api/session` (existant) révoque la session courante et purger le cookie. **Ne supprime pas** les `kernel_missions` persistées (les résultats réels survivent au logout) — in variant à conserver.
- **Anti-rejeu d'état périmé** : le client ne doit pas garder un « connecté » obsolète ; la relecture serveur (`rehydrateGoverned`) tolère l'absence de session sans fabriquer de succès.

## 7. Protections CSRF et exigences de transport

- `assertTrustedOrigin` (comparaison **stricte** `Origin`↔`Host`, refus `Sec-Fetch-Site: cross-site`) reste une garde **complémentaire**, jamais une identité.
- La frontière de **joignabilité** réelle vient du **binding** (Phase 4G : dev lié à `127.0.0.1`) et, en prod, du refus complet de l'émission. Une `Origin`/`Host` n'est **pas** une frontière réseau.
- `Secure` : actif seulement lorsque le **serveur observe** HTTPS. Derrière un reverse proxy TLS, la **frontière de confiance** (quelle IP/UDS est un proxy fiable, quel en-tête est autorisé) doit être **explicitement configurée** ; en l'absence de cette configuration, ne pas déduire HTTPS d'un en-tête client.

## 8. Gestion des erreurs et indisponibilité des dépendances

- Store/secret absents → **503 fail-closed** (déjà : `issueDemoSession`, `resolveAuth`, `hashToken`). Aucune émission partielle, aucun cookie si l'insertion a échoué.
- Timeout d'entrée/sortie → `withTimeout` (existant) ; ne jamais convertir une erreur/timeout en succès.
- En cas d'indisponibilité du fournisseur d'identité externe (option OIDC) : échec ferme, pas de repli sur la démo.

## 9. Tests de sécurité nécessaires avant toute implémentation

- Émission uniquement **après** preuve vérifiée ; **aucun** cookie si vérification/insertion échoue.
- Porteur brut jamais en base, dans le JSON, une URL, les logs ou les bundles (scan de bundle automatisé).
- Expiration serveur + révocation ciblée + (futures) révocation globale.
- Inter-tenant 404 sur toutes les routes gouvernées (lecture, exécution, cancel).
- BFF insensible à un `Authorization` étranger (cookie-only).
- Origin/Sec-Fetch hostiles/malformés/absents ; Host forgé refusé ; pas de confiance implicite `X-Forwarded-*`.
- Cours de menace d'élévation de privilège (scopes) et de vol de cookie (XSS → `HttpOnly` ; CSRF → garde origine + SameSite).
- Régression navigateur réelle (Campagne A) + campagnes P1/P2/P3/cockpit/résilience maintained vertes.

## 10. Choix exigeant une décision du propriétaire

1. **Familiale d'auth** : locale propriétaire vs OIDC/OAuth externe vs hybride.
2. Si externe : **quel fournisseur**, URLs de redirection, gestion des secrets client (vault ?), rotation.
3. **Modèle de tenant** : un tenant par utilisateur vs organisations multi-utilisateurs.
4. **Rôles/portées** : référentiel et qui les attribue.
5. **Cycle de mot de passe** (si local) : hachage (argon2/bcrypt), réinitialisation, verrouillage.
6. **Invitations / création de comptes** : nécessaires ou non ?
7. **Récupération de compte** : requise ou non ? implique SMTP → hors périmètre actuel.
8. **Reverse proxy / TLS** : la prod passera-t-elle par un proxy de confiance ? définir la frontière.
9. **Migration de schéma** additive pour le mappage identité↔principal : autoriser ou non (la Phase 4G interdit toute migration).

### Distinctions à garder explicites
- **Auth locale propriétaire** : identité gérée par Kelyos, aucun tiers.
- **Fournisseur OIDC/OAuth** : identité déléguée ; secrets + redirections + confiance du jeton d'identité à configurer.
- **Récupération de compte** : dépendance SMTP/tiers — à ne **pas** présumer nécessaire.
- **Invitations/création de comptes** : fonctionnalité organisationnelle distincte de l'authentification.

---

**Aucune de ces pistes n'est implémentée en Phase 4G.** Ce document constitue la base d'une phase future dédiée, après arbitrage des décisions §10.
