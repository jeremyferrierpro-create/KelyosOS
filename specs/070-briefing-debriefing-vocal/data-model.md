# Data Model — specs/070 briefing & débriefing vocaux

## Table `voice_briefings` (migration `0051_voice_briefings.sql`)

```sql
CREATE TABLE voice_briefings (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     text NOT NULL REFERENCES kernel_tenants(id),
  principal_id  text NOT NULL REFERENCES kernel_principals(id),
  kind          text NOT NULL CHECK (kind IN ('briefing','debriefing')),
  local_date    date NOT NULL,               -- date locale serveur (le « jour »)
  trigger       text NOT NULL CHECK (trigger IN ('auto','manual','routine')),
  version       integer NOT NULL DEFAULT 1,  -- 1 = premier du jour+kind+trigger-auto
  status        text NOT NULL DEFAULT 'ready'
                CHECK (status IN ('generating','ready','failed')),
  facts         jsonb NOT NULL DEFAULT '{}'::jsonb,   -- faits collectés par source
  sections      jsonb NOT NULL DEFAULT '[]'::jsonb,   -- [{key,title,text,ok,error?}]
  spoken        text NOT NULL DEFAULT '',             -- texte oral final (borné)
  model         text NOT NULL DEFAULT '',             -- modèle converse utilisé
  sources       jsonb NOT NULL DEFAULT '[]'::jsonb,   -- [{key,label,ok,error?}]
  error         text,                                  -- raison bornée si failed
  created_at    timestamptz NOT NULL DEFAULT now(),
  finished_at   timestamptz
);
-- Dédup auto : UN seul briefing/débriefing automatique par jour et par kind.
CREATE UNIQUE INDEX voice_briefings_auto_dedup
  ON voice_briefings (tenant_id, principal_id, kind, local_date)
  WHERE trigger = 'auto';
CREATE INDEX voice_briefings_owner_day
  ON voice_briefings (tenant_id, principal_id, kind, local_date DESC);
```

**Règles** :
- `local_date` = date locale au moment de la génération (pas UTC).
- `version` : auto = toujours 1 (contrainte) ; manual/routine incrémentent
  `(max(version)+1)` pour (tenant,principal,kind,local_date) — historisé.
- `status='generating'` pendant la synthèse ; crash → reste `generating`,
  réconcilié en `failed` au prochain appel (pas de rejeu auto — principe II
  dans l'esprit : l'état est visible, la décision humaine).
- `facts`/`sections`/`sources` = JSONB validés par zod à l'écriture
  (formes fermées, tailles bornées : `MAX_FACTS_CHARS`, `MAX_SECTIONS=8`).
- Rétention : pas de purge automatique en v1 (volume dérisoire) ; purge
  manuelle ultérieure si besoin.

## Types TypeScript (`src/lib/briefing/types.ts`)

```ts
type BriefingKind = "briefing" | "debriefing";
type BriefingTrigger = "auto" | "manual" | "routine";
type BriefingStatus = "generating" | "ready" | "failed";

interface SourceReport { key: string; label: string; ok: boolean; error?: string }
interface BriefingSection { key: string; title: string; text: string; ok: boolean; error?: string }
interface BriefingRecord {
  id: string; kind: BriefingKind; localDate: string; trigger: BriefingTrigger;
  version: number; status: BriefingStatus; spoken: string;
  facts: Record<string, unknown>; sections: BriefingSection[];
  sources: SourceReport[]; model: string; error?: string;
  createdAt: string; finishedAt?: string;
}
```

## Clé de réglage (pas de table nouvelle)

`settings` existante : `voice.briefing_evening_cutoff` = `"18:00"`
(format HH:MM validé, défaut si absent). Lue par le service via
`/api/settings` côté client et par une lecture directe settings côté
route (helper `getSetting`).

## Entités réutilisées (aucune modification)

- `kernel_tenants`, `kernel_principals`, `kernel_sessions` — auth/scope.
- `kernel_notifications`, `voice_routine_runs`, `kernel_mission_approvals`
  — **lus** comme sources du débriefing (via routes gouvernées ou requêtes
  tenant-scopées du store existant, jamais de jointure libre).
- `APP_ACTIONS` — `mail.list`, `calendar.list`, `crm.pipeline.summary`,
  `erp.finance.summary`, `notif.list` déjà déclarés ; `atelier.*` et
  `/api/atelier/projects` appelés par chemin direct borné.
