# Kelyos Constitution

## Core Principles

### I. Atomicité des transitions d'état (NON-NEGOTIABLE)

Tout changement d'état de mission ou d'étape DOIT être une transition atomique
conditionnelle : `UPDATE ... WHERE state IN (états sources valides) RETURNING`,
jamais un read-modify-write. Chaque exécuteur s'identifie (`EXECUTOR_ID =
proc-{pid}-{ts}`) et le claim d'une étape est un mécanisme de verrou
optimiste. Les transitions MUST être idempotentes : une double écriture ou une
réception tardive ne doit jamais corrompre un état terminal.

*Rationale :* plusieurs exécuteurs et des redémarrages brutaux rendent toute
lecture-écriture non atomique sujette aux courses ; l'atomicité conditionnelle
a éliminé toutes les courses connues (validé par `race-atomicity.mjs`, 7/7).

### II. Reprise conservatrice après interruption

Au redémarrage, la réconciliation de démarrage DOIT passer en `blocked` toute
étape ou mission restée `running` dont l'exécuteur est absent ou différent,
après un seuil de péremption (5 min). Il EST INTERDIT de relancer
automatiquement une étape dont l'exécution est incertaine (effets possiblement
déjà produits). L'état `blocked` avec code machine (`stale_step_at_restart`)
est la seule issue acceptable ; la reprise est une décision humaine.

*Rationale :* le modèle d'exécution n'offre pas d'exactement-une-fois ;
rejouer une étape incertaine produirait des effets dupliqués.

### III. Isolation tenant et moindre privilège

Toute lecture/écriture kernel, store ou API DOIT être paramétrée par `tenantId`
au niveau de la requête (pas de filtre applicatif après coup). Un accès
inter-tenant DOIT répondre 404 (`not_found`) sans révéler l'existence de la
ressource. Chaque endpoint DOIT exiger le scope adéquat (ex. `SCOPE.missionRead`)
via le patron gouverné `runGuarded`/`resolveAuth`/`requireScope`.

*Rationale :* l'isolation par clause SQL est vérifiable et résiste aux oublis
applicatifs ; le 404 évite la fuite d'existence.

### IV. Exposition minimale des erreurs et des données

Les réponses API et l'affichage journal DOIT être assainies : code machine +
message tronqué (≤ 300 caractères), chemins absolus masqués (`[chemin]`).
Il EST INTERDIT d'exposer dans une réponse : résultats bruts d'étapes,
`executorId`, secrets, tokens, ou données d'un autre tenant.

*Rationale :* le journal est un outil de diagnostic, pas un canal de fuite ;
la surface de lecture minimale réduit le risque informationnel.

### V. Test-First et validation multi-couches (NON-NEGOTIABLE)

Aucune livraison sans passage vert des cinq portes : `tsc --noEmit`,
`vitest run`, `playwright test`, `race-atomicity.mjs`, `next build`. Les tests
de reprise après crash DOIVENT être automatisés et reproductibles, en
environnement isolé, avec données identifiables par préfixe et nettoyage
ciblé. Il EST INTERDIT d'utiliser des données de production pour des tests
destructeurs.

*Rationale :* chaque LOT a été validé par ce faisceau ; l'isolement + préfixe +
cleanup rend les E2E idempotents et non polluants.

### VI. Implémentation additive et préservation des acquis

Le travail d'un LOT NE DOIT jamais régresser les lots antérieurs (LOT 7–16
acquis). Les composants et conventions existants DOIVENT être réutilisés ;
toute nouvelle dépendance exige un besoin démontré. Les évolutions de schéma
ne passent QUE par des migrations Drizzle contrôlées (`drizzle/`), jamais par
migration en production pendant un LOT fonctionnel. Le périmètre est borné à
la spec du LOT : pas de re-audit général spontané, pas d'ouverture de nouvelle
phase, pas d'enchaînement automatique vers un autre LOT.

*Rationale :* la valeur du système réside dans l'accumulation validée ; les
régressions sur acquis coûtent plus cher que toute fonctionnalité nouvelle.

### VII. Discipline Git et Reporting probant

Commit, push, rebase, reset, déploiement et configuration de remote NE SONT
autorisés QUE sur demande explicite. Tant que le modèle de déploiement n'est
pas tranché (décision LOT 14 : C — blocage), aucun déploiement ne doit être
tenté.
Tout rapport de livraison n'utilise QUE les statuts : PROVEN,
CONTRACT-PROVEN, BLOCKED, NOT_PROVEN — chaque affirmation de conformité DOIT
être étayée par une commande exécutée ou un test nommable.

*Rationale :* l'historique et les remote sont la propriété de l'opérateur
humain ; un statut non probant équivaut à une faute d'audit.

## Contraintes de Sécurité et d'Infrastructure

- Stack imposée : Next.js 16 (App Router), React 19, TypeScript strict,
  Drizzle ORM + Neon (PostgreSQL), Zustand, Tailwind 4. Ce Next.js n'est pas
  celui des données d'entraînement : consulter `node_modules/next/dist/docs/`
  avant toute écriture de code (règle AGENTS.md).
- Aucun fichier `.env*` jamais tracé ; les secrets applicatifs sont chiffrés
  au repos (convention AC-6, AES-GCM + signature SigV4 maison, sans SDK AWS).
- En-têtes de sécurité HTTP stricts obligatoires (politique transport HTTPS ;
  confiance TLS éprouvée par les campagnes C).
- Serveur de développement en loopback uniquement (`127.0.0.1`), jamais
  `0.0.0.0`.
- Environnement d'exécution Windows PowerShell : `npx`/`.ps1` bloqués par la
  execution policy → invoquer les binaires via `node node_modules/...` et
  `powershell -ExecutionPolicy Bypass -File ...` pour les scripts spec-kit.
- Stockage objet S3 multi-bucket routé par chemin ; tests de nettoyage
  automatique (convention S3).

## Workflow de Développement et Portes de Qualité

- Chaîne SDD canonique : `/speckit.constitution` → `/speckit.specify` →
  `/speckit.clarify` (optionnel) → `/speckit.plan` → `/speckit.tasks` →
  `/speckit.analyze` (optionnel, garde de cohérence avant implémentation) →
  `/speckit.implement` → `/speckit.converge`.
- Portes de qualité avant toute déclaration de livraison (principe V) :
  `node node_modules/typescript/bin/tsc --noEmit` ;
  `node node_modules/vitest/vitest.mjs run` ;
  `node node_modules/@playwright/test/cli.js test` ;
  `node scripts/race-atomicity.mjs` ;
  `node node_modules/next/dist/bin/next build`.
- Tests E2E : authentification par test (ne pas partager le cookie de session
  via `beforeEach` — piège connu du fixture `request` de Playwright) ;
  données préfixées (ex. `LOT16-CRASH-`) et suppression en fin de scenario.
- Campagnes de sécurité (B : cockpit/résilience, C : sécurité transport)
  reconstituables par scripts nommés dans `scripts/`.

## Governance

Cette constitution prime sur toute autre pratique de développement du dépôt.
Spec Kit (`.specify/` + commandes `speckit.*` dans `.agent/workflows/`) est la
**source de vérité unique** de spécification, plans et tâches ; l'ancien
système `conductor/` est archivé en `archive/conductor/` en référence
historique seulement — aucun nouveau travail n'y est ajouté.

- **Amendement** : toute modification passe par `/speckit.constitution`,
  produit un Sync Impact Report en tête de fichier (à supprimer avant commit
  après revue humaine) et incrémente la version selon le semantic versioning :
  MAJOR = retrait/redéfinition incompatible d'un principe ; MINOR = nouveau
  principe ou extension material ; PATCH = clarification, formulation, typo.
- **Conformité** : `/speckit.analyze` vérifie la cohérence croisée
  constitution/spécification/plan/tâches ; toute revue de code DOIT contrôler
  les principes I–VII. Une divergence non résolue bloque la livraison
  (statut BLOCKED).
- **Guidance runtime** : `AGENTS.md` reste le guide d'exécution au quotidien ;
  en cas de conflit, la constitution gagne.
- **Dérogations** : aucune dérogation implicite. Un LOT qui ne peut respecter
  un principe DOIT le déclarer avec statut NOT_PROVEN/BLOCKED et proposer une
  remédiation ou un amendement explicite.

**Version**: 1.0.0 | **Ratified**: 2026-10-26 | **Last Amended**: 2026-10-26
