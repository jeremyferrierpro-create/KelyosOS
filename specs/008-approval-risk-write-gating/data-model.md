# Data Model : Feature 008 — Approbation humaine par palier de risque (#09)

> Additif strict. Aucune table ni transition existante modifiée. Formalisé par **ADR-0005**. Voir aussi `specs/002-lot-17-fiabilite/contracts/state-machine.md` (autorité `OrchMissionState`, **non touchée ici**).

## 1. Machine à états de la voie d'exécution — `MissionState` (étendue)

États : `queued | running | awaiting_approval | completed | failed | cancelled`
Terminaux (immuables, inchangés) : `completed | failed | cancelled`

Transitions (**`awaiting_approval` ajouté ; aucune transition existante modifiée**) :

| from → to | statut | déclencheur |
|---|---|---|
| `queued → running` | **existant** | outil low/medium (auto) ou high déjà approuvé (premier appel direct) |
| `queued → cancelled` | **existant** | annulation humaine avant exécution |
| `queued → awaiting_approval` | **NOUVEAU** | garde : outil high sans approbation valide (aucune exécution) |
| `awaiting_approval → running` | **NOUVEAU** | reprise **humaine** après approbation (re-exécution via `execute`) |
| `awaiting_approval → cancelled` | **NOUVEAU** | refus/annulation humaine |
| `awaiting_approval → failed` | **NOUVEAU** | refus humain terminal / expiration traitée comme refus |
| `running → {completed, failed, cancelled}` | **existant** | inchangé |

**Aucune reprise automatique** : rien ne fait sortir de `awaiting_approval` sans action humaine explicite puis un nouvel appel d'exécution (déterminisme préservé, SC-005).

Journal d'événements (`kernel_mission_events.type`) : ajout de `approval_required`, `approved`, `denied` aux types existants (`created`, `started`, `cancelled`, `completed`, `failed`). Append-only ; l'état courant de la mission reste la source de vérité (le journal ne le remplace pas).

## 2. Nouvelle table `kernel_mission_approvals` (additive — migration `0014`)

| colonne | type | contrainte | sens |
|---|---|---|---|
| `id` | uuid | PK, default random | identifiant d'approbation |
| `tenant_id` | uuid | **NOT NULL**, FK → `kernel_tenants.id` ON DELETE CASCADE | isolation (toujours du contexte serveur) |
| `mission_id` | uuid | **NOT NULL**, FK → `kernel_missions.id` ON DELETE CASCADE | mission gouvernée concernée |
| `correlation_id` | varchar(64) | NOT NULL | corrélation bout-en-bout |
| `tool` | varchar(80) | NOT NULL | identifiant d'outil (ex. `file.write`) |
| `args_hash` | varchar(64) | NOT NULL | SHA-256 (hex) de la forme canonique bornée de `tool + "\0" + canonical(args)` — lie l'approbation à l'invocation exacte |
| `risk` | varchar(10) | NOT NULL | palier figé à la demande (`low`/`medium`/`high`) |
| `status` | varchar(12) | NOT NULL, CHECK ∈ {`pending`,`approved`,`denied`,`expired`} | cycle de vie de la décision |
| `requested_by` | uuid | NOT NULL, FK → `kernel_principals.id` ON DELETE CASCADE | principal demandeur (exécution initiale) |
| `decided_by` | uuid | NULL, FK → `kernel_principals.id` ON DELETE SET NULL | humain ayant décidé (null tant que pending) |
| `requested_at` | timestamptz | NOT NULL, default now | horodatage demande |
| `decided_at` | timestamptz | NULL | horodatage décision |
| `expires_at` | timestamptz | NOT NULL | échéance fail-closed (V1 défaut 15 min ; configurable) |

**Index / clés :**
- `INDEX (tenant_id, mission_id)` — lecture par tenant/mission.
- `INDEX (mission_id, status)` — lookup des demandes/approbations par mission.
- **Index unique partiel** `uq_approvals_pending_fingerprint` ON `(mission_id, tool, args_hash)` `WHERE status = 'pending'` — **une seule demande en attente** par empreinte (anti-accumulation, FR idempotence).

**Invariant de sécurité :** une approbation **ne vaut** pour la garde que si `status='approved'` **ET** `expires_at > now()` **ET** `args_hash` **égal** à celui de l'invocation courante. Toute autre combinaison laisse l'outil high-risk **non exécuté**.

## 3. Cycle de vie d'une approbation

```
(execute high-risk, no valid approval)
        → INSERT status='pending', expires_at=now+TTL           [mission → awaiting_approval]
(humain approve, même tenant, scopes requis, non expiré, status='pending')
        → CAS status='pending' → 'approved', decided_by, decided_at   [première décision fait foi]
(humain deny, mêmes conditions)
        → CAS status='pending' → 'denied'  [mission → failed/cancelled ; outil jamais invoqué]
(re-execute même (tool,args) après 'approved' non expiré)
        → garde traversée → mission running → outil réellement exécuté UNE fois
(re-execute args différents / approbation expirée / 'denied')
        → garde NON traversée → nouvelle demande 'pending' ou refus ; outil non exécuté
```

## 4. Port d'accès `ApprovalStore` (miroir du pattern `missionstore.ts`)

- `ensurePendingRequest({ tenantId, missionId, correlationId, tool, argsHash, risk, requestedBy, expiresAt }) → ApprovalRecord` (idempotent via l'index unique partiel : retourne la demande `pending` existante si presente).
- `findValidApproved(tenantId, missionId, tool, argsHash, now) → ApprovalRecord | null` (`status='approved' AND expires_at > now AND args_hash = $`).
- `decide({ id, tenantId, decision, decidedBy, now }) → ApprovalRecord` (CAS sur `status='pending'` + `WHERE tenant_id` ; `conflict` si déjà décidée ; `not_found` si autre tenant / absente ; `expired` refusé).
- `listForMission(tenantId, missionId) → ApprovalRecord[]` (lecture assainie).
- Adaptateurs : **Neon** (`postgresApprovalStore`) et **mémoire** (`InMemoryApprovalStore`, tests offline déterministes) ; `defaultApprovalStore()` = Neon si `isDatabaseConfigured()`, sinon `null` (route fail-closed `unavailable`).

## 5. Enregistrement assaini exposé aux routes (client-safe)

`{ id, missionId, tool, status, risk, requestedAt, decidedAt, expiresAt, argsHash (6 premiers car. + «…» pour usage d'indexation uniquement) }` — **jamais** le contenu des arguments, **jamais** de secret, **jamais** de détail d'un autre tenant.
