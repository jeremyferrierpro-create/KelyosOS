-- specs/067 FR-002 : registre des voix EXTERNES (VoiceStudio) utilisables
-- par KelyOS. Chaque ligne = une voix clonée ou designée dans le service
-- local VoiceStudio (:3900), rattachée à UN tenant + UN principal —
-- jamais partagée, jamais globale. `voice_key` (« vs-<profileId> ») est
-- l'identifiant public présenté à /api/voice/speak et /api/voice/library.
-- `consent_basis` trace la base légale déclarée (own_voice = sa propre
-- voix, speaker_permission = voix d'autrui autorisée, NULL = design).
-- `status` : active | revoked — une voix révoquée ne synthétise plus et
-- son profil distant est supprimé (droit à l'effacement, FR-007).
create table if not exists voice_external_voices (
  id             uuid primary key default gen_random_uuid(),
  tenant_id      uuid not null,
  principal_id   uuid not null,
  provider       text not null default 'voicestudio'
                 check (provider = 'voicestudio'),
  voice_key      varchar(80) not null
                 check (voice_key ~ '^vs-[A-Za-z0-9_-]{4,64}$'),
  profile_id     varchar(64) not null,
  name           varchar(120) not null check (char_length(name) between 1 and 120),
  kind           text not null check (kind in ('clone','design')),
  language       varchar(16) not null default 'Auto',
  consent_basis  text check (consent_basis in ('own_voice','speaker_permission')),
  consent_text   varchar(500),
  status         text not null default 'active' check (status in ('active','revoked')),
  approval_id    uuid,
  created_at     timestamptz not null default now(),
  revoked_at     timestamptz
);
create unique index if not exists voice_external_voices_profile
  on voice_external_voices (tenant_id, provider, profile_id);
create index if not exists voice_external_voices_owner
  on voice_external_voices (tenant_id, principal_id, status);
