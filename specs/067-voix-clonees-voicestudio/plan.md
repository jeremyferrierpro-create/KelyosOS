# Plan — 067 voix clonées VoiceStudio

## Approche

VoiceStudio = service externe local (AGPL-3.0, jamais importé). KelyOS
ajoute une **frontière de fournisseur** calquée sur `tts.ts` (sidecar
Piper) : un client HTTP loopback-only + un registre tenant-scopé + des
routes gouvernées #09 au patron `aidf.doc.*`.

```
VoiceStudio :3900                KelyOS
┌──────────────────┐   /v1/audio/speech   ┌─────────────────────────┐
│ omnivoice        │ ◄─────────────────── │ /api/voice/speak        │
│ /profiles …      │ ◄─────────────────── │ voicestudio.ts (client) │
└──────────────────┘                     │ external-voices.ts (DB) │
        ▲                                └─────────────────────────┘
        │ multipart/JSON                       ▲
        │                                    │ approvalId #09
   stage → proposals → decision → apply ──────┘
```

## Composants

1. **Migration 0046** `voice_external_voices` + `schema.ts` — registre
   par (tenant, principal), `voice_key vs-<profileId>`, statut,
   consentement, approval_id.
2. **`lib/voice/voicestudio.ts`** — client : garde loopback sur l'URL,
   `probe`, `listProfiles`, `getProfile`, `createProfile` (FormData),
   `recordConsent`, `attest`, `synthesize` (WAV), `removeProfile`.
   Erreurs typées `VoiceStudioError{kind}` — jamais de repli silencieux.
3. **`lib/voice/external-voices.ts`** — DAO drizzle : register (upsert
   par profile), find active par voice_key, list, revoke.
4. **`lib/voice/voices.ts`** — `voiceById` reconnaît `vs-<id>` → entrée
   synthétique `engine:"voicestudio"` (gender `"unknown"` ajouté à
   l'union) ; `resolveVoiceId` la conserve.
5. **Routes** `/api/voice/voicestudio/` : `status` (GET), `profiles`
   (GET), `stage` (POST multipart borné), `proposals` (POST → #09),
   `apply` (POST approvalId unique). `speak` + `library` dispatcheurs.
6. **Preuve** `scripts/check-voicestudio.ts` live + tests unitaires.

## Risques

- **Latence CPU** : première synthèse charge le modèle (minutes) ;
  timeout speak 120 s, library affiche `available` sans garantir la
  latence — honnête.
- **Audio stagé** = donnée personnelle transitoire : dossier
  `data/voicestudio-stage/`, sha256 vérifié à l'apply, supprimé à
  l'usage ; TTL implicite par rejeu refusé (hash figé à la proposition).
- **AGPL** : aucun code importé, aucun binaire recopié — HTTP seul.
- **Consentement** : `speaker_permission` autorisé mais tracé
  (basis + principal + date) — jamais `own_voice` par défaut.
