# Phase 1 — Data Model: demandes d'approbation orchestrées (045)

**Date**: 2026-11-01 · Migration `0029` **strictement additive** (principe VI).
Aucune table existante modifiée. Miroir vérifié du design de `0014` (prouvé 008/#055).

## Table `kernel_orchestrated_mission_approvals`

| colonne | type | contraintes | rôle |
|---------|------|-------------|------|
| `id` | uuid | PK, `gen_random_uuid()` | identifiant de la demande |
| `tenant_id` | uuid | NOT NULL, FK `kernel_tenants` `ON DELETE CASCADE` | isolation (principe III) |
| `mission_id` | uuid | NOT NULL, FK **`kernel_orchestrated_missions`** `ON DELETE CASCADE` | rattachement à la mission orchestrée — la FK mono (`kernel_missions`) est structurellement inutilisable (R2) |
| `step_id` | varchar(80) | NOT NULL | **le pas** visé (sémantique « par pas », forme (a) ratifiée) |
| `correlation_id` | varchar(64) | NOT NULL | trace de la requête qui a suspendu |
| `tool` | varchar(80) | NOT NULL | outil enregistré (ex. `file.write`) |
| `args_hash` | varchar(64) | NOT NULL | empreinte sha256 hex (outil + args **résolus** + scope `{projectId, stepId}`) — **jamais servie aux clients** (principe IV) |
| `risk` | varchar(10) | NOT NULL | palier_registry au moment de la demande (`high` en pratique) |
| `status` | varchar(12) | NOT NULL DEFAULT `'pending'`, `CHECK IN ('pending','approved','denied','expired')` | cycle de vie de la décision |
| `requested_by` | uuid | NOT NULL, FK `kernel_principals` `ON DELETE CASCADE` | principal dont l'exécution a suspendu |
| `decided_by` | uuid | FK `kernel_principals` `ON DELETE SET NULL` | humain qui a décidé |
| `requested_at` | timestamptz | NOT NULL DEFAULT now() | horodatage demande |
| `decided_at` | timestamptz | nullable | horodatage décision (première fait foi) |
| `expires_at` | timestamptz | NOT NULL | fin de validité (TTL #008 : défaut 15 min, borné 1 min–24 h) |

**Index** :

```sql
CREATE INDEX "idx_orch_approvals_tenant_mission" ON "kernel_orchestrated_mission_approvals"
  USING btree ("tenant_id","mission_id");
CREATE INDEX "idx_orch_approvals_mission_status" ON "kernel_orchestrated_mission_approvals"
  USING btree ("mission_id","status");
-- Idempotence par empreinte de PAS : une seule demande pending par
-- (mission, step, tool, empreinte) — miroir exact de uq_approvals_pending_fingerprint (0014).
CREATE UNIQUE INDEX "uq_orch_approvals_pending_fingerprint" ON "kernel_orchestrated_mission_approvals"
  USING btree ("mission_id","step_id","tool","args_hash") WHERE "status" = 'pending';
```

## Entités et invariants

- **Demande d'approbation orchestrée** — invariants :
  1. `status` ne sort jamais de `pending` : le passage à `approved|denied` est un CAS
     (`UPDATE … WHERE id = … AND status = 'pending' RETURNING`) — la **première** décision
     fait foi, une seconde est refusée (`conflict`), jamais fusionnée.
  2. Une demande `pending` dont `expires_at < now` est **refusée à la décision** et
     rendue comme `expired` (dérivation en lecture, pas une écriture d'état — contrat
     #008 : l'expiration n'est jamais une approval).
  3. `args_hash` n'apparaît dans **aucune** projection client (vue assainie : `id`,
     `missionId`, `stepId`, `tool`, `risk`, `status`, `requestedAt`, `decidedAt`,
     `expiresAt`).
  4. Une demande ne quitte jamais son tenant : toute lecture/décision filtre
     `tenant_id` **dans la requête**.
- **Mission orchestrée en attente** — `state = 'awaiting_approval'` :
  - éphémère côté journal : l'étape en attente reste `pending` au journal d'étapes
    (aucune écriture d'état d'étape nouvelle — la pause précède le claim) ;
  - source de transition unique : `running` (et `cancel_requested` en course
    d'annulation) ; sortie uniquement **humaine** : `resume` (→ `running`) ou
    décision `deny` (→ `failed`, `error.code = 'denied'`) ;
  - la réconciliation au démarrage ne la touche pas (ne cible que `running`/
    `cancel_requested`, mesuré R3).
- **Empreinte de pas** — `sha256hex(canonical(tool) + NUL + canonical(args résolus) +
  NUL + canonical({ projectId?, stepId }))` ; le segment scope n'existe que si une clé
  est définie (rétro-compat octets #008 prouvé). Deux pas `high` aux mêmes args dans la
  même mission ⇒ empreintes **différentes** (le `stepId` les distingue) ⇒ décisions
  indépendantes.

## Ce que la migration ne fait PAS

- aucun `CHECK` ajouté sur `kernel_orchestrated_missions.state` (la base ne gouvernait
  pas les transitions, l'applicatif reste l'autorité — SM1) ;
- aucune colonne ajoutée à une table existante ;
- aucun backfill, aucune politique de rétention (les demandes restent traçées, la
  mission terminée les emporte par `ON DELETE CASCADE` comme #008).
