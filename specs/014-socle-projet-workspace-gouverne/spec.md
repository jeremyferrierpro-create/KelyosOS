# Feature Specification : socle Projet/Workspace GOUVERNÉ

**Feature Branch**: `014-socle-projet-workspace-gouverne`
**Created**: 2026-10-28
**Status**: implémentée, testée, prouvée en live — **PROVEN-LIVE** (voir `specs/REGISTRE.md` § P049)
**Origine**: faille mesurée au point de situation de la feature 013 — `/api/projects` répondait à **tout visiteur**, alors que `useKelyos` en dépend pour rattacher missions et artefacts à un espace.

> **Note méthodologique (écart assumé).** L'implémentation a précédé ces artefacts : la demande
> portait sur la fermeture d'une faille réelle, et le premier geste imposé était la **mesure de
> l'état des migrations**. Cette spec a été écrite juste après, à partir des faits mesurés et du
> code livré — **aucun FR n'a été inventé pour justifier après coup** : chaque exigence décrit une
> garantie effectivement tenue par le code, et chacune est reliée à un test ou à une assertion live.
> Le plan et le modèle de données sont **repliés** dans les § Architecture et § Entités ci-dessous
> (pas de `plan.md`/`data-model.md` séparés pour cette feature).

## Contexte et terrain mesuré (2026-10-28)

| Mesure | Valeur constatée |
|--------|------------------|
| `GET /api/projects` sans cookie | **200** + tableau JSON de la table legacy `projects` |
| `POST /api/projects` sans cookie | **200**, création possible par n'importe qui |
| `DELETE /api/projects?id=…` sans cookie | **200**, suppression possible par n'importe qui |
| Portée exigée | **aucune** (`resolveAuth`/`requireScope` absents de la route) |
| Tenant | **aucune colonne** ; `projects.slug` unique **globalement** |
| Lignes dans `projects` | **0** |
| Journal Drizzle | **8 enregistrements**, 0 orphelin ; `0009`, `0010`, `0012` présents en base **sans** enregistrement |
| Tables publiques réelles | **19** |
| Bandeau de démarrage | « Schéma **14/15** » et « Migrations : Journal non trouvé » — **deux fausses alertes** |

**Cause racine** : la table `projects` date d'avant le noyau gouverné (tenants, portées, sessions).
La route est restée telle quelle pendant que le reste du runtime basculait sur `runGuarded`, si bien
que le seul objet *structurant* du produit (l'espace de travail) était le seul **non protégé**.

## User Scenarios

### US1 — Un opérateur ouvre son espace sans voir ceux des autres (P1)

1. **Given** aucune session, **When** un client appelle `GET /api/projects`, **Then** `401` dans l'enveloppe gouvernée, **aucune** donnée.
2. **Given** une session valide mais sans `project:read`, **When** il liste, **Then** `403`, et le dépôt n'est jamais appelé.
3. **Given** une session valide avec `project:read`, **When** il liste, **Then** `200`, uniquement les projets du tenant de sa session.
4. **Given** deux tenants A et B, **When** A crée un projet, **Then** B ne le voit **jamais**.

### US2 — Créer un espace est idempotent et ne laisse pas le client choisir sa clé (P1)

1. **Given** une session avec `project:write`, **When** il crée « Workspace KelyOS », **Then** `200`, `created:true`, et le slug est **dérivé** (`workspace-kelyos`).
2. **Given** un `slug` fourni par le client, **When** il crée, **Then** ce slug est **sans effet**.
3. **Given** un `tenantId` fourni par le client, **When** il crée, **Then** il est **sans effet** : le projet va dans le tenant de la session.
4. **Given** le même nom déjà créé, **When** il recrée, **Then** `created:false` et **le même identifiant**.

### US3 — Supprimer sans pouvoir sonder les autres espaces (P2)

1. **Given** un identifiant de projet d'un **autre** tenant, **When** il supprime, **Then** `404`.
2. **Given** un identifiant **inexistant**, **When** il supprime, **Then** `404` — **indistinguable**.
3. **Given** son propre projet, **When** il supprime, **Then** `200` et la liste redevient vide.

## Edge Cases

- Session lisible mais expirée ou révoquée → `401`, jamais un espace vide trompeur.
- Corps non-JSON ou nom vide → `invalid_input` **avant** toute écriture.
- `limit` hors bornes (`0`, `999`) → `invalid_input`.
- Requête d'écriture **cross-site** → `403` **avant** résolution d'identité.
- Nom entièrement non latin → slug de repli `projet`, jamais un slug vide.
- Collision de slug entre deux noms différents → suffixes `-2`…`-20`, puis refus explicite.
- Changement de session dans le navigateur → le cache du projet par défaut **change de clé** (jamais de réutilisation inter-tenant).
- Runtime injoignable → le client **lève** (`network`) ; l'appelant dégrade et le **journalise**.

## Requirements

**Fonctionnels**

- **FR-001** : les trois verbes exigent une session résolue serveur ; sans session → `401`.
- **FR-002** : `GET` exige `project:read`, `POST`/`DELETE` exigent `project:write`.
- **FR-003** : le tenant provient **exclusivement** de la session ; aucun chemin de lecture du corps.
- **FR-004** : le slug est **dérivé** du nom côté serveur ; le slug client n'est pas une entrée.
- **FR-005** : unicité `(tenant_id, slug)` tenue par la **base**, pas par le code appelant.
- **FR-006** : la création est **idempotente** sur le nom — même nom, même identifiant, `created:false`.
- **FR-007** : suppression **indistinguable** entre « autre tenant » et « inexistant » (`404`).
- **FR-008** : les écritures sont protégées par la garde d'origine, **avant** toute résolution.
- **FR-009** : la sortie est une **projection explicite** : jamais `tenant_id`, jamais `created_by`.
- **FR-010** : toute réponse porte l'enveloppe gouvernée (`ok`, `data`/`error.code`, `correlationId`).
- **FR-011** : migration **additive et idempotente** uniquement ; aucun DDL destructif ; le journal reste la trace des fichiers.
- **FR-012** : le client navigateur ne manipule **aucun** bearer (cookie HttpOnly) et **lève** sur refus.
- **FR-013** : le tableau de bord de démarrage reflète l'état **réel** (tables et journal), sans fausse alerte.

**Hors périmètre (déclaré)**

- Interface de gestion des projets dans l'OS (le workspace est consommé par les missions, pas encore éditable à l'écran).
- Gouvernance des routes **legacy** `/api/missions` et `/api/artifacts` — même famille de faille, **non refermée ici**.
- Réparation du journal Drizzle pour `0009`/`0010`/`0012` (antérieur, laissé en l'état).
- Cascade de suppression vers missions/artefacts.

## Entités

**Projet (dans le tenant)** — `id` (uuid), `tenant_id` (FK `kernel_tenants`, `ON DELETE CASCADE`), `slug` (≤100), `name` (≤150), `description` (≤2000), `status` (`active`|`archived`), `created_by` (FK `kernel_principals`, `ON DELETE SET NULL`), `created_at`, `updated_at`. Contrainte `UNIQUE (tenant_id, slug)`. Deux index : `(tenant_id)` et `(tenant_id, created_at)`.

**Vue exposée au client** — `id`, `slug`, `name`, `description`, `status`, `createdAt`, `updatedAt`. Rien d'autre.

## Success Criteria

- **SC-001** : `GET`/`POST`/`DELETE` sans session → `401`, **0** donnée servie.
- **SC-002** : **0** fuite inter-tenant sur la création, la liste et la suppression (prouvé A↔B↔C).
- **SC-003** : **0** slug choisi par le client ; **0** `tenantId` dans une réponse.
- **SC-004** : deux créations du même nom → **1** ligne en base, **1** identifiant rendu.
- **SC-005** : `tsc --noEmit` EXIT 0 ; suite complète **0 échec**.
- **SC-006** : preuve live sur base réelle : **100 %** des assertions, **0** résidu de tenants de test.
- **SC-007** : le bandeau de démarrage affiche l'état réel (mesuré : `19/19`, `9`), plus aucune fausse alerte.

## Assumptions

- Les portées `project:read`/`project:write` sont accordées **en base** aux principaux qui portent déjà `mission:write` (aucun élargissement arbitraire ; retrait possible par simple mise à jour du tableau `scopes`).
- Le client navigateur est **same-origin** et dispose du cookie de session ; il n'existe pas de client tiers autorisé.
- Le tenant de démonstration n'a pas de projets ; la logique n'a donc pas été exercée en mode démo (démo désactivée en exploitation).
