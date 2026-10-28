# Phase 0 Research — Authentification réelle (feature 005)

**Date** : 2026-10-27 · **Plan** : [plan.md](./plan.md) · **Spec** : [spec.md](./spec.md)

Chaque entrée : **Décision** / **Rationale** / **Alternatives considérées**. Les valeurs dépendantes de l'environnement sont marquées **à valider à l'implémentation** ; rien n'est affirmé comme déjà implémenté ou prouvé. Les décisions dépassant les choix explicites du propriétaire sont des **décisions de conception (architecte)**, ratifiables.

## R1 — Bibliothèque Argon2id et compatibilité runtime
- **Décision** : retenir une bibliothèque **serveur maintenue** de hachage Argon2id, **compatible avec le runtime Node de Next.js 16** ; candidat principal `@node-rs/argon2` (natif, largement utilisé). **À valider** en installation/CI **avant** de le fixer ; aucune dépendance ajoutée dans ce LOT.
- **Rationale** : WebCrypto (`token.ts`) fournit HMAC mais **pas** Argon2 ; B1/B4 imposent Argon2id côté serveur. Le runtime Windows/Node et la politique « invoquer via `node node_modules/...` » (constitution) exigent de vérifier la distribution native.
- **Alternatives** : `argon2` (node-gyp, build natif plus lourd) ; `hash-wasm` (Argon2id WASM, pur JS — repli si natif indisponible, coût plus élevé à paramètres égaux) ; **rejeté** : `bcrypt`/scrypt maison (B1 a retenu Argon2id).

## R2 — Paramètres Argon2id et versionnement
- **Décision** : cible **alignée OWASP Password Storage** — **m=19456 KiB, t=2, p=1** (minimum OWASP 2024-03) **ou** l'alternative **m=64 MiB, t=3, p=4** si le budget latency/mémoire du serveur le permet ; **à arbitrer/valider par mesure en environnement réel**. **Stocker un préfixe versionné** des paramètres avec le hash (ex. `$argon2id$v=19$m=..,t=..,p=..`) et appliquer un **re-hachage opportuniste** au login quand les paramètres sont relevés.
- **Rationale** : les valeurs doivent refléter la capacité mémoire/CPU réelle (contrainte d'environnement inconnue) ; le versionnement permet l'évolution sans invalider les mots de passe.
- **Alternatives** : paramètres fixes imposés sans mesure — **rejetés** (non justifiés dans l'environnement connu). *(Note : LOT 32 proposait m=64 MiB/t=3/p=4 ; raffiné ici contre le minimum OWASP courant.)*

## R3 — Limitation des tentatives (compte + IP)
- **Décision** : limitation **progressive** combinant (a) compteur **par compte** avec **verrou temporaire** à backoff exponentiel après N échecs, et (b) **leaky bucket par IP** ; **jamais de verrouillage permanent** (anti-DoS) ; escalade possible (CAPTCHA) après seuil. **Valeurs initiales de conception (à confirmer)** : N ≈ 5–10 échecs, fenêtres croissantes (≈ 1 min → 15 min → 1 h), plafond puis déblocage automatique. Compteur réinitialisé au succès. Journalisation **sans** révéler le compte existant.
- **Rationale** : protège du bourrage de credentials sans permettre l'attaque par épuisement/verrouillage d'un compte cible.
- **Alternatives** : verrou permanent sur N échecs — **rejeté** (DoS) ; limitation IP seule — **rejetée** (contournable, abuse NAT).

## R4 — Jetons de vérification e-mail et de récupération
- **Décision** : jetons à **haute entropie** (≥ 128 bits, via CSPRNG) ; **stockés sous forme de hash uniquement** (réutiliser le patron `token.ts` HMAC-SHA256 avec le secret de runtime) ; **usage unique** ; **TTL court** — vérification ≈ 24 h, récupération ≈ 15–30 min ; **un seul jeton actif par purpose** (la ré-émission **invalide** le précédent) ; invalidation à l'usage et au changement de mot de passe. Consommation = transition **atomique** (`UPDATE ... WHERE used_at IS NULL AND expires_at > now() RETURNING`, principe I).
- **Rationale** : limite la fenêtre d'abus ; le hash évite la divulgation en cas de fuite de base ; l'atomicité garantit l'usage unique.
- **Alternatives** : jetons en clair en base — **rejeté** ; JWT pour récupération — **rejeté** (révocation difficile).

## R5 — Anti-énumération de comptes
- **Décision** : réponses **identiques** (même code, message générique, temps de réponse lissé) pour e-mail existant/inexistant sur register / forgot-password / verify ; vérifications en **temps constant** ; ne jamais divulguer via message l'existence d'un compte. Envoi de récupération « si l'adresse existe » sans confirmation contraire.
- **Rationale** : la porte d'entrée réelle ne doit pas transformer l'API en oracle d'existence (cohérent principe IV).
- **Alternatives** : messages distincts « compte inexistant » — **rejeté** (fuite d'existence).

## R6 — Désactivation & sessions existantes
- **Décision** : la **désactivation** d'un principal **révoque toutes ses sessions** (opération applicative sur `kernel_sessions` WHERE principal_id = ? AND revoked_at IS NULL, via `idx_kernel_sessions_principal`, **sans migration**) et **interdit toute nouvelle émission** (statut vérifié avant mint) ; un compte `pending` (non vérifié) n'obtient **aucune permission métier**. Changement/récupération de mot de passe ⇒ **révocation globale** du principal.
- **Rationale** : un compte désactivé/compromis ne doit rester utilisable jusqu'à expiration (US2-AC4).
- **Alternatives** : bloquer seulement la nouvelle émission (sessions actives survivent) — **rejeté** par défaut (moins sûr) ; conserve l'option si le propriétaire le demande.

## R7 — CSRF, cookies et transport
- **Décision** : conserver `HttpOnly` ; évaluer **`SameSite=Strict`** pour la session authentifiée (ou `Lax` + **jeton anti-CSRF** / contrôle d'origine renforcé sur les POST d'état : register/login/logout/verify/reset) ; `Secure` décidé **uniquement** par config serveur explicite (jamais par en-tête client — `isSecureRequest`) ; réutiliser `assertTrustedOrigin`. Aucun état « connecté » côté client faisant autorité.
- **Rationale** : cookie-only bearer + origine = complément CSRF ; la porte réelle introduit de nouvelles mutations d'état → durcir le transport.
- **Alternatives** : `SameSite=Lax` sans protection additionnelle sur POST — possible mais retenu en **repli** si Strict casse un flux légitime.

## R8 — Durée & renouvellement de session réelle
- **Décision** : **ne pas** réutiliser le clamp démo [60 s, 30 min]. Politique de session réelle fondée sur le risque : proposition initiale **expiration ≈ 8 h** avec **expiration absolue ≈ 30 jours** et **renouvellement glissant** à activité (idle timeout), **à confirmer** ; révocation serveur à chaque opération gouvernée.
- **Rationale** : usage professionnel multi-utilisateurs ; arbitrage confort/risque. Valeur = **décision de conception à confirmer** (peut relever du propriétaire).
- **Alternatives** : pas de renouvellement (re-login strict) — plus sûr, moins ergonomique ; TTL démo — **rejeté** (borné démo).

## R9 — Journalisation de sécurité
- **Décision** : journaliser côté serveur les événements (inscription, connexion échouée/réussie, vérification, récupération, changement de mot de passe, **attribution/retrait de privilège**, désactivation, révocation globale) avec **corrélation** ; **message borné ≤ 300, aucune valeur sensible** (mot de passe, jeton, secret, e-mail en clair si non nécessaire) — principe IV ; journal de privilèges **append-only** (traçabilité non répudiable).
- **Rationale** : auditabilité sans canal de fuite.
- **Alternatives** : journalisation applicative brute — **rejeté** (risque IV).

## R10 — Abstraction de messagerie
- **Décision** : définie une **interface unique** (`Mailer.send(to, template, ctx)`) isolant le domaine du fournisseur ; **fournisseur injecté par configuration** après vérification de l'environnement opérationnel ; exigences : délivrabilité (SPF/DKIM/DMARC), **limitation des envois**, file/suppression en cas d'échec, gabarits **sans données sensibles**, secrets protégés (jamais en clair). **Aucun fournisseur choisi, aucune dépendance ajoutée dans ce LOT.**
- **Rationale** : B4 accepte la messagerie mais le fournisseur dépend de B5/exploitation.
- **Alternatives** : fournisseur codé en dur — **rejeté** (lock-in + B5 non prouvé).

## R11 — Forme du modèle de données (colonnes vs tables)
- **Décision** : **préférence** pour des **tables additivas dédiées** (`kernel_credentials`, `kernel_identities`, `kernel_auth_tokens`, `kernel_privilege_journal`) + **minimales colonnes** sur `kernel_principals` (statut, e-mail unique normalisé, vérifié), afin de **ne pas élargir** la table d'identité existante au-delà du nécessaire et de garder la démo intacte. **Détail tranché en Phase 1** (data-model.md).
- **Rationale** : additivité stricte (principe VI), isolation des préoccupations, migration non destructive.
- **Alternatives** : ajouter toutes les colonnes à `kernel_principals` — possible mais mélange identité minimale et substrat de credentials.

## R12 — Bootstrap du premier administrateur
- **Décision** : **provisionnement ponctuel, contrôlé, non public**, réutilisant le mécanisme de **seed** existant (`scripts/seed-kernel.ts`) **après vérification d'adéquation** ; **idempotent** ; **fermé après initialisation** (garde « premier admin déjà présent ») ; **aucune route publique d'élévation** ; **aucune adresse e-mail admin inventée** (fournie par l'opérateur au moment du déploiement). Anti-élévation : modifier les scopes exige une autorisation serveur explicite + journal.
- **Rationale** : évite « premier inscrit = admin » et toute porte d'auto-escalade.
- **Alternatives** : réclamation par e-mail désignée en config (one-time) — envisageable mais **rejeté** tant que messagerie/B5 non prouvés ; CLI/manuel — réservé ops.

## Ouvertures à confirmer à l'implémentation (non bloquantes pour le plan)
- Valeurs R2 (après mesure), R3 (seuils), R8 (TTL/renouvellement — peut être ratifié par le propriétaire), R7 (Strict vs Lax+jeton), R11 (forme définitive), choix fournisseur mailer (← B5).
- Inventaire complet des domaines de visibilité A3 (← Phase 1 / tâches).

**Toutes les « NEEDS CLARIFICATION » techniques du plan sont résolues ici au niveau conception ; les points dépendants de l'environnement sont explicitement marqués à valider, non affirmés acquis.**
