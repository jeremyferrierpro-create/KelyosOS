# Plan — specs/066 routines & automatisations

> Spec : `spec.md` (8 FR, 5 SC). Inventaire mesuré ci-dessous.

## Inventaire réel (rien d'inventé)

| Brique | Existant | Usage pour 066 |
|---|---|---|
| Hook démarrage | `src/instrumentation.ts` `register()` (Next 16, nodejs) | ancre `at_launch` + démarrage du scheduler |
| Notifications | `kernel_notifications` (tenant+principal, dedupe_key, severity) + `src/lib/notifications/repository.ts` | canal de résultat des routines (FR-004) |
| Registre d'actions | `src/lib/apps/actions.ts` — intents read/write, chemins routes | la routine ne référence QUE des intents du catalogue (FR-003) |
| Exécution gouvernée | routes `/api/*` via `runGuarded`+scopes ; sessions `kernel_sessions` | exécution **en-process** : import du handler de route + `NextRequest` avec le cookie de session du principal |
| Sessions | `kernel_sessions` (bearer par principal) | la routine tourne **sous l'identité de son créateur** — jamais un admin |
| #09 | `createVoiceProposal` (client) + approvals store | writes de routines → notification « en attente », exécution seulement après consentement (FR-003) |
| Multi-tenant | `tenant_id`/`principal_id` partout | routines isolées par principal (SC-004) |

## Architecture

```
instrumentation.register()
  └─ routines.startScheduler()          // setInterval 60 s, in-process
       ├─ at_launch : routines enabled+trigger=at_launch non encore run aujourd'hui
       └─ schedule  : routines enabled, HH:MM atteint, pas de run aujourd'hui
            └─ runner.executeRoutine(routine)
                 ├─ intent read  → appel route en-process (session du principal)
                 │                  → résumé → kernel_notifications (dedupe)
                 ├─ intent write → notification « proposition en attente »
                 │                  SANS exécution (FR-003 — #09 requis)
                 └─ voice_routine_runs : une ligne par exécution (succès/échec/skip)
```

### Décisions techniques

- **D1 — Exécution en-process, pas de HTTP** : le runner importe le
  handler de la route (`GET`/`POST`) et lui passe un `NextRequest`
  construit avec le cookie de session actif du principal. Avantage :
  mêmes gardes (`runGuarded`, scopes, isolation) — zéro contournement.
  Si aucune session active → run `skipped:no_session` honnête.
- **D2 — Write = jamais exécuté par la routine** : la routine crée une
  notification `pending_approval` ; l'exécution réelle passe par le
  tunnel #09 existant (voix ou UI). Pas de deuxième moteur de consentement.
- **D3 — Scheduler in-process** : `setInterval` dans `instrumentation`
  (le process Next.js est long-vivant). Tick 60 s, déduplique par
  `(routine_id, date)` — un seul run/jour max par routine schedule.
  **Limite honnête** : si le serveur dort, les routines manquées ne sont
  PAS rattrapées (pas de cron OS) — v1 l'assume, noté dans spec.
- **D4 — Heure locale** : `schedule` = HH:MM heure locale du serveur
  (Windows = heure de Jérémy). Timezone DB = à documenter.
- **D5 — Params bornés** : `params` validé contre `action.params`
  (longueurs max du registre) — une routine ne peut pas porter de
  paramètre que la route n'accepterait pas.
- **D6 — Voix** : « crée une routine… » = parcours de clarification
  #09 (label, heure, intent catalogue) — jamais d'exécution à la
  création ; « liste/désactive mes routines » = `routine.list` read.

## Fichiers à créer

| Fichier | Rôle |
|---|---|
| `drizzle/0042_voice_routines.sql` | `voice_routines` + `voice_routine_runs` (tenant+principal, CHECK trigger/intent) |
| `src/lib/routines/store.ts` | CRUD routines + runs, scopé principal |
| `src/lib/routines/runner.ts` | tick scheduler, exécution en-process D1, notifications |
| `src/app/api/routines/route.ts` | GET/POST CRUD (`voice:read`/`voice:write`) |
| `src/app/api/routines/[id]/route.ts` | PATCH/DELETE |
| `src/instrumentation.ts` | + `startScheduler()` après reconciliations |
| `src/lib/apps/actions.ts` | + `routine.list` (read) |
| `VoicePanel.tsx` | patterns « crée une routine / liste mes routines » |
| `scripts/check-routines.ts` | preuve live : at_launch + schedule injecté + isolation |

## Phases

- **P1** Migration + store + routes CRUD + preuve isolation → base.
- **P2** Runner + scheduler + notifications + intents read réels
  (mail.list, calendar.list) → routines utiles dès le jour 1.
- **P3** Voix (création #09, listage) + UI minimale (section dans Dev
  ou dashboard) + audit runs consultable.

## Risques

- Session expirée du principal → `skipped` honnête (pas de crash).
- Route lourde (mail.list = IMAP) → timeout 30 s par run, borné.
- Double process Next.js (dev+prod) → risque de double exécution :
  `voice_routine_runs` a une contrainte unique `(routine_id, run_date)`
  — le second insert échoue proprement = dédup naturel.
- Secrets : les routines ne stockent JAMAIS de credential — params =
  ceux du catalogue uniquement.
