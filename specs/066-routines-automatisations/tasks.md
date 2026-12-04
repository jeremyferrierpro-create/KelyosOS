# Tasks — specs/066 routines & automatisations

## P1 — Socle données ✅
- [x] T001 migration `0042_voice_routines.sql` (voice_routines + voice_routine_runs, dédup unique routine/date) — appliquée Neon `69b1bb0356f3`
- [x] T002 migration `0043` kinds `routine_result`/`routine_approval_pending` + entity `voice_routine` — appliquée `e9948ab100e2`
- [x] T003 schéma drizzle `voiceRoutines`/`voiceRoutineRuns`
- [x] T004 `src/lib/routines/store.ts` — CRUD owner-scoped, due/launch queries, recordRun idempotent, notifyRoutineResult

## P2 — Exécution ✅
- [x] T005 `src/lib/routines/runner.ts` — mintSession→cookie→route gouvernée (mêmes gardes), write→notification #09 jamais exécuté, scheduler 60 s + at_launch non bloquant
- [x] T006 `/api/routines` GET/POST + `/api/routines/[id]` PATCH/DELETE (`voice:read`/`voice:write`, catalogue validé)
- [x] T007 hook `instrumentation.ts` → `startRoutineScheduler()`

## P3 — Voix + briefing ✅ (partiel honnête)
- [x] T008 intents vocaux : « crée une routine… à 7h / au lancement », « mes routines » ; phrases planifiées ne sont plus des souvenirs
- [x] T009 persona clone (spec 066 FR-009) + prompts système
- [x] T010 **briefing de lancement** (FR-010..012) — `composeBriefingText` (mail.list×5 + pipeline + agenda → cerveau converse) + `GET /api/voice/briefing` + greeting auto au montage VoicePanel + pseudo-action `briefing.daily` (routine/schedule/at_launch) — **prouvé live 6,4 s** : réponse honnête « pas de boîte mail connectée »
- [x] T011 UI routines — `RoutinesSection` dans le Dashboard (groupe Pilotage) : liste owner-scoped, exécution `runNow`, activation/désactivation, suppression ; notices 401/403 honnêtes. Création toujours vocale.
- [x] T012 preuve live : API+runner prouvés (12/12 check-routines.ts) ; **scheduler prouvé au boot** — `voice_routine_runs` montre des runs `at_launch` `status=ok` à 13:54, 16:41, 16:56 et 17:41 le 29/11 (timestamps = redémarrages réels du serveur ; `atLaunchDone` une fois/process, tick 15 s + intervalle 60 s dans runner.ts:93-109, câblé instrumentation.ts:32)
