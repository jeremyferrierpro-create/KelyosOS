# Contracts — Endpoints d'authentification réelle (feature 005)

**Plan** : [../plan.md](../plan.md) · **Data model** : [../data-model.md](../data-model.md) · **Research** : [../research.md](../research.md)

Contrats **d'interface cible** (conception). **Aucune route n'est créée ici.** Ces endpoints sont **additifs** et **n'affectent pas** `POST /api/session` (démo, inchangé — FR-004/021). Préfixe proposé `/api/auth/*`. Toutes les réponses suivent le patron gouverné : codes machine + message **borné ≤ 300, sans secret/jeton/PII** (principe IV) ; **fail-closed** si store/secret absents (503, FR-023).

## Conventions transverses
- **Identité** : aucune valeur client ne fait autorité (principal/tenant/scopes/statut **ignorés** — FR-003/012).
- **Anti-énumération** (R5) : réponses **identiques** que l'e-mail existe ou non ; temps lissé.
- **Cookie de session** : posé **uniquement** après vérification serveur réussie ; `HttpOnly`, `SameSite` (R7), `Path=/`, `Secure` par config serveur uniquement ; **porteur brut jamais** dans un corps/URL/log (FR-006/007).
- **Rate limiting** (R3) : par compte + IP sur register/login/forgot/reset ; verrou **temporaire**, jamais permanent.
- **CSRF** (R7) : `assertTrustedOrigin` + (Strict ou jeton anti-CSRF) sur POST d'état.

## POST /api/auth/register
- **In** : `{ email, password }` (mot de passe **≥ 12 caractères**, contrôlé contre les mots de passe compromis — B4).
- **Effet** : crée Principal (`status=pending`, rôle `member`, **sans** `tool:execute`/admin) + Identity + Credential(Argon2id) ; **émet un jeton `verify_email`** (hash, TTL ≈ 24 h) ; envoie via **Mailer** (abstraction R10).
- **Out** : `202` message générique (« si l'adresse est valide, une vérification a été envoyée ») ; **jamais** la présence/absence du compte.
- **Erreurs** : `429` (rate limit), `400` validation (mot de passe trop faible / exposé — message générique), `503` fail-closed.
- **Test** : un `pending` obtient **0** permission métier ; double-inscription même e-mail → même réponse générique.

## POST /api/auth/verify-email
- **In** : `{ token }` (brut, présenté par l'utilisateur).
- **Effet** : consomme le jeton **atomiquement** (usage unique, non expiré) → `status=active`.
- **Out** : `200` générique ; jeton invalide/expiré/déjà utilisé → `400` générique (pas de distinction divulgatrice).

## POST /api/auth/login
- **In** : `{ email, password }`.
- **Effet** : vérifie Argon2id (temps constant, rehash opportun si params montés) ; **statut `active` requis** ; **mint** d'une session **seulement après** succès → cookie. Aucun cookie sur échec (FR-002).
- **Out** : `204`/`200` sans secret + cookie `Set-Cookie` ; échec → `401` **générique identique** quel que soit le motif (compte inconnu / mauvais mdp / pending / disabled) — anti-énumération.
- **Erreurs** : `429` (verrou temporaire), `503` fail-closed.
- **Invariant** : identité valide **≠** tous les droits ; scopes proviennent du serveur (FR-016).

## POST /api/auth/logout
- **Effet** : révoque **la session courante** côté serveur (`UPDATE ... SET revoked_at WHERE tokenHash=? AND revoked_at IS NULL`, idempotent) ; purge le cookie ; **les missions persistées survivent** (FR-009).
- **Out** : `204` ; purge du cookie même si session déjà morte.

## POST /api/auth/forgot-password
- **In** : `{ email }`.
- **Effet** : **si** compte `active` → émet jeton `password_reset` (hash, usage unique, **un seul actif**, TTL ≈ 15–30 min) et envoie via Mailer ; invalide le jeton précédent.
- **Out** : `202` **toujours** le même message générique (existence non révélée).

## POST /api/auth/reset-password
- **In** : `{ token, newPassword }` (règles mdp B4).
- **Effet** : consomme le jeton atomiquement ; **remplace le Credential** (Argon2id, re-versionné) ; **révoque TOUTES les sessions** du principal (R6, via `idx_kernel_sessions_principal`, sans migration) ; journalise (PrivilegeJournal).
- **Out** : `200`/`204` générique ; jeton invalide/expiré → `400` générique.

## (Admin) attribution / retrait de privilèges — interne, autorisé serveur
- **Condition** : acteur porteur d'une autorisation d'administration **explicite** ; **journalisé** ; **auto-élévation interdite** (un principal ne modifie pas ses propres scopes) ; **garde du dernier admin actif** (transition atomique). Aucune **route publique** d'élévation.
- **Bootstrap 1er admin** : **non public**, via seed ponctuel idempotent (R12) — **pas** un endpoint.

## Matrice codes
| Code | Sens | Note |
|---|---|---|
| 200/202/204 | succès | message générique, cookie si applicable |
| 400 | requête invalide / jeton invalide | **générique**, non divulgateur |
| 401 | échec d'authentification | **identique** quel que soit le motif |
| 403 | incohérence d'identité (tenant) [EXISTANT] | jamais d'élévation |
| 404 | ressource inter-tenant [EXISTANT] | non-divulgation d'existence |
| 429 | rate limit / verrou temporaire | après backoff |
| 503 | fail-closed (store/secret absents) | aucune émission partielle |

**Statut** : contrats **cibles** de conception ; **non implémentés, non testés** à ce stade (LOT 33 = plan uniquement).
