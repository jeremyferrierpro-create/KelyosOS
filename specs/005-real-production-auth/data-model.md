# Phase 1 Data Model — Authentification réelle (feature 005)

**Date** : 2026-10-27 · **Plan** : [plan.md](./plan.md) · **Research** : [research.md](./research.md)

Modèle **logique**. **Aucun SQL, aucune migration, aucune colonne n'est créée** — ce document décrit l'existant **vérifié** et les **extensions additives prévues** (B6, préparation uniquement). Les ajouts sont marqués **[ADDITIF]** ; l'existant est marqué **[EXISTANT, prouvé]** avec preuve. Additivité stricte (principe VI) : les tables `kernel_*` n'altèrent pas l'identité démo.

## État vérifié de l'existant
- `kernel_tenants` [EXISTANT] — `id, slug(unique), name, isDemo, createdAt` (`schema.ts:180`).
- `kernel_principals` [EXISTANT] — `id, tenantId(FK cascade), label, kind(human|agent), scopes(text[]), createdAt` (`schema.ts:192`). **Aucune** colonne e-mail/mot de passe/statut/rôle.
- `kernel_sessions` [EXISTANT] — `id, principalId(FK), tenantId(FK), tokenHash(varchar64 unique), createdAt, expiresAt, revokedAt` ; **`idx_kernel_sessions_principal`** (`schema.ts:224`) → révocation globale **sans migration**.
- Autorisation [EXISTANT] — `hasScope(principal, scope)` = source unique (`types.ts:65`) ; `SCOPE` = chaînes simples, **aucun** scope admin/gestion (`types.ts:56`).

## Entités

### Tenant  [EXISTANT]
Frontière d'isolation. **Modèle retenu : tenant unique multi-utilisateurs** (B2). `isDemo` distingue la démo. Inchangé.

### Principal  [EXISTANT + additives]
Acteur humain portant des scopes **attribués serveur**.
- existant : id, tenantId, label, kind, scopes[], createdAt.
- **[ADDITIF]** statut de compte : `status ∈ {pending, active, disabled}` (défaut à l'inscription = `pending` — B4-bis).
- **[ADDITIF]** e-mail de contact : normalisé (basse casse + trim), **unique** au sein du tenant, + `emailVerifiedAt` (nullable).
- Validation : le client ne fournit **jamais** tenant, role, scopes, ni statut ; un `pending` n'a **aucune** permission métier.

### Identity  **[ADDITIF]** — identifiant de connexion ↔ principal
`kernel_identities` : `id, principalId(FK), email(unique normalisée), createdAt`. Sépare l'attribut d'identification du principal (principe : identifiant distinct du principal, cf. spec Key Entities). Mapping **1 identité ↔ 1 principal** ; refus si absent/ambigu (FR-011).

### Credential  **[ADDITIF]** — secret local (Argon2id)
`kernel_credentials` : `id, principalId(FK, unique), passwordHash (préfixe versionné Argon2id — R2), paramsVersion, createdAt, updatedAt`. Un seul enregistrement actif par principal. Le mot de passe **clair n'est jamais** persisté/loggé. Changement ⇒ **révocation globale** (R6).

### Session  [EXISTANT]
Porteur opaque, hash HMAC (`token.ts`), expiration, révocation ciblée et **globale** (via index). Réutilisée sans réécriture (FR-006/007/008/009/010).

### AuthToken  **[ADDITIF]** — vérification e-mail & récupération
`kernel_auth_tokens` : `id, principalId(FK), purpose ∈ {verify_email, password_reset}, tokenHash (unique), expiresAt, usedAt(nullable), createdAt, invalidatedAt(nullable)`. Usage unique atomique ; **un seul actif par (principal, purpose)** (la ré-émission invalide le précédent) ; TTL (R4). Le jeton **brut n'est jamais** persisté.

### Role / Scope source  **[ADDITIF — conception]**
Source **autoritaire serveur** des privilèges. Deux formes possibles (arbitrée à l'implémentation) :
- (a) **dérivé des scopes** existants (`kernel_principals.scopes`) **plus** un rôle persisté minimal `role ∈ {member, admin}` ; ou
- (b) table `kernel_principal_roles(principalId, role, grantedBy, grantedAt)` append-with-history.
Règles : rôle **par défaut = member** sans `tool:execute` ni admin (B) ; **aucune** écriture client ; attribution/retrait = opération autorisée serveur **journalisée** ; **garde du dernier admin actif** (principe I, transition atomique) ; **auto-élévation interdite**. *(Le modèle exact reste une décision de conception.)*

### PrivilegeJournal  **[ADDITIF]** — traçabilité
`kernel_privilege_journal` : `id, principalId(affected), actorId, action ∈ {grant, revoke, role_change, disable, enable, bootstrap_admin}, detail(sanitized), correlationId, createdAt` — **append-only** (R9, principe IV : borné, sans secret).

## Relations
```
Tenant 1 ── * Principal
Principal 1 ── 1 Identity      (email unique)
Principal 1 ── 1 Credential    (passwordHash)
Principal 1 ── * Session       (idx_kernel_sessions_principal)
Principal 1 ── * AuthToken     (usage unique, par purpose)
Principal 1 ── * PrivilegeJournal
Principal * ── 1 Tenant        ; Mission (kernel_missions) tenant+principal scopés [EXISTANT]
```

## Transitions d'état (compte)
```
(inscription) → pending --(vérif. e-mail)--> active --(désactivation)--> disabled
pending --(non vérifié / expiration)--> [bloqué : aucune permission métier]
active/disabled --(réactivation autorisée)--> active
```
À chaque entrée en `disabled` **ou** changement/récupération de mot de passe depuis `active` ⇒ **révocation globale** des sessions du principal (R6). Toutes les transitions = `UPDATE ... WHERE <prédicat d'état source> RETURNING` (principe I, idempotent).

## Contraintes d'intégrité & unicité (à encoder en migration additive)
- `kernel_identities.email` : **unique** (normalisée) dans le tenant.
- `kernel_credentials.principalId` : **unique**.
- `kernel_auth_tokens.tokenHash` : **unique** ; partiel « un actif par (principal, purpose) » via invalidation.
- `kernel_sessions.tokenHash` : unique [EXISTANT].
- FK cascade cohérentes avec l'existant (ne pas casser le cycle démo).
- **Garde « ≥ 1 admin actif »** : invariante applicative vérifiée atomiquement avant demotion/disable du dernier admin.

## Compatibilité / non-régression
- Tables additivas préfixées `kernel_*` ; **aucune** modification destructive des colonnes existantes.
- Identité et session **démo** inchangées (FR-019/020/021 ; `isDemo`, `DEMO_SCOPES` moindres).
- Rollback : chaque migration additive prévue réversible ; test de **non-régression** des parcours démo + campagnes B/C exigé.
- **Migration préparée uniquement** (B6) — ni créée ni appliquée dans ce LOT.

## Inventaire de visibilité (A3 — à compléter avant implémentation)
Chaque ressource gouvernée déclare une règle de visibilité **au niveau requête** ; **défaut = refus**. À inventorier : missions (`kernel_missions`), pièces jointes / S3, exports, journaux d'activité, recherches/listes, et domaines métier CRM/ERP/production. Les règles sont précisées dans [contracts/visibility-rules.md](./contracts/visibility-rules.md).
