# Quickstart — Validation de l'authentification réelle (feature 005)

**Plan** : [./plan.md](./plan.md) · **Spec** : [./spec.md](./spec.md) · **Data model** : [./data-model.md](./data-model.md) · **Contracts** : [./contracts/](./contracts/)

> Guide de **validation cible**. **Non exécutable à ce stade** : rien n'est implémenté (LOT 33 = plan uniquement). Ce document pré-formatte les scénarios de preuve à rejouer **après** implémentation. Il **n'inclut pas** de code d'implémentation, de migration ni de corps de services (règle du workflow plan).

## Prérequis (au moment de l'implémentation)
- Base **réelle** (Neon) configurée + migrations **additives appliquées** (préparées en B6, alors seulement).
- **Secret de runtime** présent (≥ 32 ; fail-closed sinon).
- Dépendance **Argon2id validée en runtime** (R1) et **Mailer** configuré (fournisseur injecté, R10).
- Environnement de test **isolé**, données **préfixées** (ex. `LOT-AUTH-`) et **nettoyage ciblé** (principe V) ; **jamais** de données de production pour des tests destructeurs.
- **B5 prouvé** pour toute validation en production (cf. §Validation opérationnelle) — sinon statuts limités à UNIT-PASSED/PROVEN-sur-infra-nommée, **pas** de conformité prod déclarée.

## Portes obligatoires (principe V)
```
node node_modules/typescript/bin/tsc --noEmit
node node_modules/vitest/vitest.mjs run
node node_modules/@playwright/test/cli.js test
node scripts/race-atomicity.mjs
node node_modules/next/dist/bin/next build
```

## Scénarios de validation (cibles d'acceptation)
1. **Circuit nominal réel (hors démo)** : register(`pending`, rôle `member`) → verify-email(`active`) → login → accès gouverné borné aux **scopes serveur** → logout → refus post-révocation. Attendu : **0** connexion dépendant de `KELYOS_DEMO_ENABLED` (SC-001/FR-004).
2. **Preuve invalide** : login sans compte / mauvais mdp / compte `pending` / `disabled` → **401 générique identique**, **aucun cookie** (SC-002/FR-002/R5).
3. **Moindre privilège / anti-élévation** : un inscrit auto ne peut ni s'attribuer un scope/tenant ni appeler une opération à portée non accordée (SC-003/FR-012/016/018).
4. **Isolation inter-tenant** : porteur d'un autre tenant sur ressource étrangère → **404 sans fuite d'existence**, sur lecture/exécution/annulation/reprise (SC-004/FR-013).
5. **Révocation globale** : reset-password **ou** désactivation ⇒ **toutes** les sessions du principal refusées, **aucune** autre affectée ; vérifier via `idx_kernel_sessions_principal`, **sans migration** (SC-005/FR-010/R6).
6. **Jetons** : usage unique (re-consommation refusée), expiration appliquée, ré-émission invalide l'ancien (R4) ; consommation **atomique** (race test).
7. **Rate limiting** : bourrage → **429 / verrou temporaire**, déblocage après backoff, **pas** de verrou permanent (R3).
8. **Non-régression démo** : en `NODE_ENV=production`, `KELYOS_DEMO_ENABLED=1` **reste refusé** ; parcours démo existants verts (SC-007/FR-019/020/021).
9. **Anti-fuite bundle** : scan automatisé prouvant l'absence de secret/porteur/PII dans les bundles client (SC-006/FR-022).
10. **Visibilité intra-tenant (A3)** : un pair du même tenant ne voit **pas** la ressource privée (lecture/liste/recherche/export/pièce jointe) ; un **grant explicite** ouvre puis un retrait referme (contracts/visibility-rules.md).

## Validation opérationnelle (B5 — NOT_PROVEN → à prouver)
- Terminaison TLS : sonde HTTPS + en-têtes.
- Reverse proxy & `X-Forwarded-Proto` : **test d'en-tête spoofé** + vérification de réécriture ; confirmer que l'app n'est **pas** joignable directement depuis Internet.
- Cookie `Secure` sur HTTPS : vérification `Set-Cookie` (décidé par config, jamais par en-tête client).
- Secrets : stockage / accès restreint / rotation (sans en exposer les valeurs).
- Config **fail-closed** : absence de secret/store → 503, aucune émission partielle.

## Résultat attendu / échelle VII
- Chaque scénario vert **sur l'infrastructure réelle nommée** → **PROVEN** pour la capacité concernée.
- Les tests **simulés** (InMemoryKernelStore) seuls → **UNIT-PASSED**, **jamais** PROVEN-LIVE.
- **Sans B5 prouvé** : **aucune** activation/ conformité de production déclarée ; statut global de l'auth réel = **NOT_PROVEN** tant que non implémenté et non validé.

**Rappel de statut** : à l'issue du LOT 33, **aucun** de ces scénarios n'a été exécuté (aucun code). Le quickstart définit **comment** prouver, pas **que** c'est prouvé.
