# Tasks — 067 voix clonées VoiceStudio

## Phase 1 — fondation

- [x] T001 Spec Kit 067 + registre P091
- [x] T002 Migration `drizzle/0046_voice_external_voices.sql` + `schema.ts`
      + `scripts/apply-0046.mjs` appliquée sur Neon (hash `294a7a14f6c8`)
- [x] T003 `src/lib/voice/voicestudio.ts` client (garde loopback, probe,
      profiles, create/consent/attest/synthesize/remove) + tests unitaires
- [x] T004 `src/lib/voice/external-voices.ts` DAO + tests

## Phase 2 — chaîne gouvernée

- [x] T005 `voices.ts` : `engine:"voicestudio"`, entrées `vs-*`
      synthétiques, gender `"unknown"` ; tests
- [x] T006 `/api/voice/speak` dispatch vs-* + `/api/voice/library`
      fusion voix externes + `status`/`profiles` GET
- [x] T007 `POST /api/voice/voicestudio/stage` (multipart borné, sha256,
      tmpdir OS, TTL 2 h, usage unique)
- [x] T008 `POST /api/voice/voicestudio/proposals` + `apply`
      (register / clone.create / design.create / revoke, argsHash,
      usage unique, nomination, attestAndVerify)

## Phase 3 — preuve

- [x] T009 `scripts/check-voicestudio.ts` live : **24/24 PASS** —
      attestation own_voice de « kelyos 1 » tracée dans VoiceStudio,
      register→speak WAV réel (335 Ko), isolation tenant (403), deny→409,
      rejeu approvalId→409, clone.create complet (stage→#09→profil VS→
      clone→speak→revoke→DELETE distant), voix révoquée→403.
      Evidence AIDF + REGISTRE P091.
- [x] T010 UI (FR-009/SC-005, ajouté 17/11) : `voicestudio-client.ts`
      (propose→decision→apply same-origin), `VoiceStudioPanel.tsx`
      dans Paramètres → Voix (inventaire profils + consentement réel,
      enregistrer Ma voix/Autorisée, révoquer, formulaires clone audio
      et design via /stage), genre « unknown » corrigé dans la
      bibliothèque. tsc EXIT 0, eslint 0 erreur.
