# Plan : Feature 009 — Observabilité, reconstruction d'audit vérifiable (PHASE MOTEUR 24)

> Conventions : `plan.md` compact (même style que Features 007/008 ; le dépôt ne produit pas le jeu complet `research.md`/`contracts/`/`quickstart.md`). Pas de nouvelle ADR — la brique **réutilise** le journal `kernel_mission_events` PROVEN et n'introduit **aucune** décision structurante nouvelle (aucune table, aucune machine, aucune dépendance). `data-model.md` fourni (types de projection purs, aucune table).

## Approche

Le terrain RÉEL et **PROVEN** : l'`Operator Core` (`operator.ts`) alimente une table append-only `kernel_mission_events` (`type`, `from_state`, `to_state`, `correlation_id`, `at`) à CHAQUE transition légale (CAS `missionstore.ts` + `addEvent`), et la relit brute (`listEvents`, newest-first) via `?history=1`. Les approbations #09 (`kernel_mission_approvals`, Feature 008 **PROVEN-LIVE**) portent les décisions humaines.

Le catalogue déclarait #24 `CONTRACT-PROVEN` sur des **preuves fantômes** (`attestation.ts`, `data/events.ts`, `execution-persistence.ts` — confirmés absents). Ce qui **manque réellement** : transformer le journal brut en **preuve lisible et VÉRIFIÉE** — ordre chronologique + continuité d'état confrontée à la machine canonique + corrélation + **verdict honnête** + **ancre d'intégrité** — puis l'exposer par une **API gouvernée tenant-isolée** et une **vue en lecture seule**.

On procède **additivement**, **sans LLM** (ADR-0001) et **sans écriture** (#24 lit, ne mutera jamais) :

1. Un **module pur** `src/lib/kernel/audit.ts` — `reconstructAudit({ mission, events, approvals })` → `AuditTrail`. Déterministe, sans I/O réseau/LLM (seul `node:crypto` pour l'empreinte SHA-256). Trie chronologique (`at`, puis `id`) ; vérifie la **continuité** (`fromState` de chaque ligne = `toState` de la précédente, la 1ʳᵉ part de `null`→`queued`) ; confronte chaque transition `fromState→toState` (non-null) à `canTransition` de `mission.ts` ; vérifie que le **dernier** `toState` = `mission.state` ; exige une **corrélation non vide** ; produit un **verdict honnête** `{ consistent, issues[] }` (jamais de faux « consistent ») ; scelle la chaîne par une **empreinte SHA-256 canonique bornée** ; **enrichit** (additif) des décisions #09 et du **terminal résumé assaini**.
2. Une **route gouvernée** `GET /api/{runtime,cockpit}/missions/:id/audit` — `runGuarded` + `resolveAuth` (fail-closed) + `requireScope(missionRead)` + `getMission` (isolation tenant → 404 sans fuite d'existence) + `getMissionHistory` (journal) + `listForMission` #09 (null-safe) → `reconstructAudit`. Sortie **assainie**. **Aucune mutation.**
3. Une **vue lecture seule** `MissionAudit` (`src/components/apps/`) — rend la chaîne ordonnée, le verdict, l'ancre d'intégrité, les décisions #09 et le terminal. Raccordée **additivement** à la zone de détail de mission existante (aucune refonte, aucun nouvel écran de navigation).

## Architecture (brique #24)

| Fichier | Rôle | Contrat |
|---|---|---|
| `src/lib/kernel/audit.ts` | **Pur**, server-only : `reconstructAudit(input): AuditTrail` ; `AuditEntry`/`AuditIssue`/`AuditTrail` ; `attestationHash(entries)` (SHA-256 hex, forme canonique triée/bornée). | **Aucun LLM, aucun I/O réseau/DB** (`node:crypto` admis) ; ne mutera rien ; verdict jamais fabriqué (FR-007). |
| `src/lib/kernel/audit.test.ts` | Unitaires sans base : chaîne cohérente (3 événements `created→started→completed`) → `consistent=true` + empreinte déterministe ; incohérences injectées (transition illégale / discontinuité / dernier état divergent / corrélation vide / journal vide) → `consistent=false` + `issue` typée, **sans exception** ; #09 approbations additives assainies ; terminal résumé. | Mêmes événements dans un ordre différent → même tri, même empreinte (SC-003). |
| `src/app/api/missions/[id]/audit/route.ts` | `GET` runtime gouverné (shared contract). | `resolveAuth`+`requireScope(missionRead)` ; isolation tenant → **404** ; store absent → `unavailable`. |
| `src/app/api/cockpit/missions/[id]/audit/route.ts` | `GET` cockpit (BFF, cookie HttpOnly). | Idem ; `sessionBearer` ; rendu assaini. |
| `src/components/apps/MissionAudit.tsx` | Vue **lecture seule** du trail + verdict + ancre + approbations #09 + terminal. | N'émet **aucune** mutation ; n'affiche **aucun** contenu d'outil sensible ; `data-testid` additifs. |

## Algorithme de reconstruction (séquence exacte, pur)

```
entries = events triés par (at asc, puis id asc)                        // FR-002
issues = []
if entries.length === 0: issues.push(empty_journal)                     // edge case (jamais vide=OK)
prev = null
for (i, e) of entries:
    if e.correlationId trim vide: issues.push(missing_correlation @i)   // FR-006
    if i === 0:
        attendu: e.fromState === null && e.toState === "queued"          // 1ʳᵉ = created
        sinon: issues.push(gap @i)                                       // FR-003
    else:
        if e.fromState !== prev.toState: issues.push(gap @i)             // continuité FR-003
        if e.fromState !== null && !canTransition(e.fromState, e.toState):
            issues.push(illegal_transition @i)                           // FR-004
    prev = e
if entries.length > 0 && entries.last.toState !== mission.state:
    issues.push(state_divergence)                                        // FR-005
verdict = { consistent: issues.length === 0, issues }                    // FR-007 (honnête)
approvals = (approvals ?? []).map(sanitized)                            // FR-009 additif, jamais argsHash/ids internes
terminal = sanitize(mission.state, mission.error)                        // FR-010 { state, code?, message? }
attestationHash = sha256Hex(canonicalBounded(entries))                   // FR-008 déterministe
return { missionId, correlationId: mission.correlationId, entries, approvals, terminal, verdict, attestationHash }
```

## Schéma & migration

- **AUCUNE** migration DDL. #24 **lit** `kernel_mission_events` (existant, PROVEN) et `kernel_mission_approvals` (0014, PROVEN-LIVE). Aucune table, aucune colonne nouvelle. `kernel_missions.state` varchar(20) déjà prêt pour `awaiting_approval`.

## Décisions (rappel, aucune ADR nouvelle nécessaire)

- **Reconstruction ≠ réécriture** : la source de vérité du journal reste l'`Operator Core` ; `reconstructAudit` est une **projection pure et vérifiée**, jamais une mutation.
- **Verdict honnête** (échelle VII) : `consistent` n'est vrai que si TOUTES les vérifications passent ; une incohérence est **signalée** (issue typée), jamais masquée ni levée en exception.
- **Attestation = empreinte de continuité** (SHA-256 canonique bornée), **pas** une signature à clé (hors V1) : détecte le retournement/corruption à la relecture.
- **Additif #09** : les décisions humaines n'apparaissent que si présentes ; aucune valeur par défaut inventée.
- **Lecture seule, moindre privilège** : `mission:read` ; isolation tenant 404 ; **aucune** mutation ; **aucun** ré-échantillonnage d'exécution.
- **Non-régression** : `runGovernedOrchestrated`, `state-machine.ts` (`OrchMissionState`), journal LOT 15/16, RAG 007, approbations 008 **intacts**.

## Gates & risques

- **Non-régression** : `execution/operator/state-machine/lot17/orchestrated` **doivent rester verts** (lecture seule, aucun chemin d'exécution touché).
- **Faux « consistent »** → verdict calculé strictement `issues.length === 0` ; test d'incohérence SC-002.
- **Empreinte instable** → canonisation triée (`at`,`id`) + bornée ; test SC-003 (ordre d'entrée neutre → même empreinte).
- **Fuite inter-tenant / d'existence** → `getMission` avant toute lecture d'événements/approbations ; autrui → **404** (SC-004).
- **Fuite de contenu sensible** → `terminal` = `{ state, code?, message? }` issus de l'`error` **déjà structurée** ; **jamais** `result` d'outil brut, **jamais** `args_hash` ni identifiants internes #09.
- **Base non configurée** → `defaultMissionStore` null → `getMission` lève `unavailable` fail-closed ; aucune reconstruction fantôme.

## Portes de sortie (principe V)

`node node_modules/typescript/bin/tsc --noEmit` · `node node_modules/vitest/vitest.mjs run` (suite COMPLÈTE) · **intégration réelle Neon** : relire la trace ordonnée + verdict + empreinte d'une mission **réellement exécutée** (`created→started→completed`) **et** d'une mission #09 avec décision humaine (`approval_required`→`approved`/`denied`), + isolation 2 tenants → 404. `next build` non lancé en parallèle du `dev :3777`.

## Hors périmètre V1

Fusion avec le journal d'**étapes orchestrées** (LOT 16, `mission_steps`) — **suivi additif consigné en limitation** ; signature à clé / PKI ; retournement horodatage malveillant hors de la portée de l'empreinte ; UI d'export de l'audit ; **#02 enrichissements d'explicabilité/traçabilité (feature suivante)**, **#05 mémoire sémantique**, **#06 contexte** ; toute modification de `runGovernedOrchestrated`/`state-machine.ts` ; tout commit/push (principe VII).
