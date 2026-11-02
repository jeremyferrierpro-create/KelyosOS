# Tasks — Feature 010 (#02) : Decision Engine, explication + traçabilité fidèles

**Prérequis** : spec + plan + data-model validés ; #09 (P043) et #24 (P044) PROVEN-LIVE (consommés en lecture).
**Garde-fous** : ne **jamais** modifier `execution.ts`/`catalogue-bridge.ts`/`approval.ts`/`resolveForExecution`/`runGovernedOrchestrated`/`state-machine.ts` ; **aucune** migration ; **aucune** nouvelle dep npm ; lecture seule ; assainissement ; **AUCUN commit/push**.

## Phase 0 — Fondations pures

- [x] T001 — `src/lib/kernel/decision.ts` (PUR, `node:crypto` seul) : types (`DecisionOutcome`/`FactorCode`/`FactorStatus`/`AdmissionCode`/`ApprovalState`/`DecisionFactor`/`DecisionSignals`/`DecisionTrace`) ; `explainDecision(signals)` = facteurs ordonnés `engine_resolution→scope→risk_tier→approval` (un facteur non évalué → `n/a`, jamais omis) + **table de décision** (data-model) + motifs **assainis** (messages publics noyau, `clip`) ; `decisionTraceHash(...)` = SHA-256 canonique borné déterministe. **Aucune règle réinventée, aucun I/O, aucun LLM.**
- [x] T002 — `decision.test.ts` : table complète (admission denied→denied ; ok+low/med→allowed ; ok+high+approved→allowed ; +pending/none/expired→blocked ; +denied→denied) ; ordre canonique + `n/a` des facteurs non évalués ; **déterminisme** (mêmes signaux→même empreinte) + **sensibilité** (un status/code/reason altéré→empreinte différente) ; **assainissement** (le JSON rendu ne contient jamais `args`/`argsHash`/`requestedBy`/`decidedBy`/`tokenHash`) ; cas limites (risk absent→denied ; scopes `*`→`scope.pass` sans élargissement).

## Phase 1 — Couche fidèle (service)

- [x] T010 — `src/lib/kernel/decision-service.ts` : `explainToolDecision({ registry, auth, tool, missionId?, args?, approvals? }): Promise<DecisionTrace>`. **Délègue** l'admission à `validateToolExecution(tool, auth)` (capture `{engine}` vs `{error}`→`admissionCode`) ; scopes requis via `findEnginesForTool`/`resolveForExecution` → `scopesRequired`/`scopesMissing = required \ held` ; palier via `gateForTool` ; état approbation **uniquement** si `high` + `missionId` + `args` + `approvals` : `argsHash(tool,args)` (catch cycle → `none` fail-closed) puis `findValidApproved`→`approved`, sinon `listForMission` (tool+hash) → `pending`/`denied`/`expired`/`none`. Assemble `DecisionSignals` → délègue au **pur**. **Ne réécrit aucune règle, n'exécute aucun outil.**
- [x] T011 — `decision-service.test.ts` (offline : `InMemoryMissionStore` + `InMemoryApprovalStore` + `buildDefaultRegistry`) : `system.info`→`allowed` (low) ; `code.execute`→`allowed` (medium) ; `file.write` sans approbation→`blocked_awaiting_approval` ; `file.write` après `ensurePendingRequest`+`decide approve`→`allowed` ; principal **sans** `tool:execute` sur un outil catalogue→`denied` + `scopesMissing` ; outil inconnu→`denied`.
- [x] T012 — **test de fidélité SC-002** (même fichier) : pour chaque scénario, exécuter **aussi** `executeMission` (InMemory, root = cwd) et assert **coïncidence** issue-expliquée ↔ outcome-réel (`allowed`↔dispatch/`completed`, `blocked_awaiting_approval`↔`awaiting_approval`, `denied`↔throw/déni). **Aucune divergence tolérée.**

## Phase 2 — Voie gouvernée (API)

- [x] T020 — `src/app/api/runtime/decision/explain/route.ts` (bearer) + **T021** `src/app/api/cockpit/decision/explain/route.ts` (sessionBearer) : `force-dynamic` ; `baseContext`/`runGuarded` → `resolveAuth` → `requireScope(SCOPE.runtimeRead)` → parse corps `await req.json()` **borné** (`tool` string ≤ 80 ; `missionId?` ≤ 64 ; `args?` objet, **jamais** loggé/rendu) → `explainToolDecision(registry=buildDefaultRegistry(), auth, ..., approvals=defaultApprovalStore())` → `return { decision: trace }`. **POST mais STRICTEMENT read-only** (aucune mutation, aucune exécution, aucun élargissement).
- [x] T022 — `explain.route.test.ts` (handler, InMemory via injection si besoin, else mocks auth) : `runtime:read` requis → 403/401 sinon ; corps absent/invalide → `invalid_input` ; enveloppe `{ok:true,data.decision,correlationId}` ; **sortie assainie** (aucune `args`/`argsHash`/identifiants) ; démo : une réponse n'approuve/exécute rien.

## Phase 3 — Frontend sobre

- [x] T030 — `src/lib/decisionClient.ts` : types vue + `parseDecisionResponse` (**PURE**, exportée) — rejette toute forme inattendue (`AuditError`-like `DecisionError`), normalise issue/outcome/factor-code hors enum, **ne réinvente** jamais `args`/empreinte interne ; `fetchDecisionExplain(input)` = `POST /api/cockpit/decision/explain` `credentials:"same-origin"` (sans header Authorization, cookie HttpOnly).
- [x] T031 — `src/components/apps/DecisionExplainer.tsx` (client, **lecture seule**) : badges de facteurs (pass vert / fail rouge / n/a gris), issue, motif, `SHA-256` court ; `data-testid` decision-explainer/decision-outcome/decision-factor/decision-hash. `decisionClient.test.ts` (T030 tests pur, ≥ 4).
- [x] T032 — Intégration **additive** « dedans, pas autour » dans `src/components/apps/Code.tsx` : panneau `DecisionExplainer` **sous** le résultat gouverné (même place que `MissionAudit` #24), alimenté par l'outil de l'action gouvernée (lire `Code.tsx`/`useKelyos` au pas T032 pour brancher le `tool`/`missionId` **sans** modifier le store ni les types existants).

## Phase 4 — Portes

- [x] T040 — `node node_modules/typescript/bin/tsc --noEmit` → EXIT 0.
- [x] T041 — `vitest run` ciblé decision* → tout vert.
- [x] T042 — `vitest run` **suite COMPLÈTE** → 0 failed (non-régression #08/#09/#22/#24/LOT 17/orchestrated/operator) ; consigner le compte exact.

## Phase 5 — Preuve Neon réelle

- [x] T050 — `scripts/verify-decision-live.ts` (Neon réel, tenants éphémères A/B, cleanup cascade) : (a) `system.info` → `explainToolDecision` = `allowed`, empreinte déterministe (re-calcul identique) ; (b) `file.write` → créer mission + `executeMission` réel → `awaiting_approval` + `pending` en base → **expliquer = `blocked_awaiting_approval`** (facteur `approval=pending`) → `decide approve` → **expliquer = `allowed`** (facteur `approved`) — **recoupement fidélité** avec l'`outcome` réellement observé de `executeMission` ; (c) principal B **sans** le scope requis → `denied` + `scopesMissing` ; (d) **isolation** : expliquer la mission de A avec le contexte B → facteur `approval` **neutre** (aucune lecture inter-tenant, aucune existence révélée).
- [x] T051 — Lancer `node --env-file=.env.local node_modules/tsx/dist/cli.mjs scripts/verify-decision-live.ts` → **N PASS / 0 FAIL** ; consigner le compte. **Joué le 02/11/2026 : 18 PASS / 0 FAIL, `LIVE_EXIT=0`** (`log/v0-t051-decision-live.log`).

## Phase 6 — Convergence

- [x] T060 — `src/lib/catalogue/engines.ts` #02 `decision-engine` : **lever** les fantômes `governor/{admission,classifier}.ts` ; `evidence` = code réel (`decision.ts`/`decision-service.ts`/routes/view/tests/live) ; `implementationStatus` `PROVEN` ; `validationStatus` → **`PROVEN-LIVE`** (si T050 vert) ; `limitations` = empreinte ≠ signature à clé, SOCguard temps réel hors V1, Feature 010 non committée.
- [x] T061 — `specs/REGISTRE.md` P045 (index + bloc détail) → `Spécifié → Planifié → PROVEN-LIVE` avec **comptes réels** (tsc 0 · vitest N/0 · fidélité exécutée · live N/N) ; règle d'admission FR-004 respectée (P045 inscrit **avant** plan).

---

## Régularisation du 02/11/2026 — le format à cases arrive ici, les preuves sont re-mesurées

**Pourquoi cette section.** Le fichier s'écrivait `- **T0xx** — …` **sans case** : 17 étapes
existaient, **0** n'était mesurable. La conversion (`log/v0-check-010-012.mjs`, avant-images dans
`log/v0-backup/010-tasks.md`) ne coche **que** ce qui a été revérifié à l'œil et à la commande ce
jour. Sauvegardes de script : aucune case cochée par complaisance.

**Ce qui est réellement livré et revérifié le 02/11/2026** :

- **T001/T002** — `src/lib/kernel/decision.ts` : les 8 types déclarés sont présents (`DecisionOutcome`
  L21, `FactorCode` L22, `FactorStatus` L23, `AdmissionCode` L25, `ApprovalState` L26,
  `DecisionFactor` L28, `DecisionSignals` L42, `DecisionTrace` L56), `clip` L69,
  `decisionTraceHash` L79, `explainDecision` L101, `orderFactors` L214 — et **aucun import d'I/O**
  (`node:crypto` seul). `decision.test.ts` **17 tests verts** rejoués : table d'admission
  (L29/L38), paliers (L56/L63), les 4 états d'approbation (L73/L80), cas limites (L86/L92),
  ordre canonique (L100), **déterminisme** (L113) et **sensibilité** (L120), **assainissement**
  (L137 : « la trace JSON ne porte jamais args/argsHash/requestedBy/decidedBy/tokenHash »).
- **T010/T011/T012** — `decision-service.ts` **réappelle** les primitives du noyau et ne réécrit
  rien : `resolveForExecution`+`findEnginesForTool` (L22, utilisé L138), `argsHash`/`gateForTool`
  (L24, L53, L190), `findValidApproved` (L82) puis `listForMission` (L87-90). La **fidélité SC-002**
  est jouée, pas déclarée : `decision-service.test.ts` importe `executeMission` (L16), calcule
  l'`observedOutcome` réel (L80-82) et consigne la coïncidence dans un `describe` dédié (L140).
  **11 tests verts** rejoués.
- **T020+T021/T022** — les **deux** routes existent, toutes deux `force-dynamic` +
  `requireScope(SCOPE.runtimeRead)` (`runtime/.../route.ts` L12/L27 ; `cockpit/.../route.ts`
  L13/L26-27 avec `sessionBearer` L11). Le fichier de test s'appelle
  `src/app/api/runtime/decision/explain/route.test.ts` (et non `explain.route.test.ts` comme
  écrit au T022) : **7 tests verts** rejoués, couvrant 403 sans scope (L46), fail-closed 401/503
  (L52), `invalid_input` (L61), enveloppe + ordre des facteurs (L68), outil inconnu (L81),
  sortie assainie (L88), POST-only (L102).
- **T030/T031/T032** — `decisionClient.ts` + `decisionClient.test.ts` **7 tests verts** (≥4 exigés) ;
  `DecisionExplainer.tsx` porte les 4 `data-testid` nommés (L68/L91/L104/L120) ; intégration
  **additive** réelle dans `src/components/apps/Code.tsx` : import L7, rendu L270
  `<DecisionExplainer tool="code.execute" missionId={govOutcome.missionId} />` — le store n'est pas touché.
- **T040/T041/T042** — portes rejouées **aujourd'hui** :
  `node node_modules/typescript/bin/tsc --noEmit` **EXIT 0** (`log/v0-gate-tsc.log`, 0 octet de sortie) ;
  `vitest run` ciblé des 4 fichiers decision **42 passed / 0 failed** ; `vitest run` **suite complète**
  **2739 passed / 22 skipped / 0 failed**, `VITEST_EXIT=0`, 197 fichiers verts (`log/v0-vitest-full-2nov.log`).
  Non-régression #08/#09/#22/#24/LOT 17/orchestrated/operator tenue (même compte qu'avant la passe).
- **T050** — `scripts/verify-decision-live.ts` **existe (196 l.)** et porte bien les quatre preuves
  décrites, dont l'isolation (« [4] isolation : expliquer la mission de A avec le contexte B →
  approval neutre », L164-170) et le cleanup cascade (L183). La preuve live **jouée le 28/10/2026**
  est consignée au REGISTRE P045 (**18 PASS / 0 FAIL**).
- **T060/T061** — catalogue `src/lib/catalogue/engines.ts` `id: "decision-engine"` (L38) :
  `implementationStatus: "PROVEN"` + `validationStatus: "PROVEN-LIVE"` (relus ce jour) ;
  REGISTRE L117 (index) et § P045 L655 → **PROVEN-LIVE** avec les comptes, admission FR-004 consignée.

**Ce que j'ai écrit faux dans cette passe, et comment ça a été corrigé par mesure (pas par discussion) :**
une première note affirmait « `DATABASE_URL` absent de `.env.local` → preuve live non rejouable ».
**C'était faux**, et la cause est une erreur de sonde : je cherchais la clé avec
`grep -c "^DATABASE_URL="`, or la ligne 8 de `.env.local` commence par **une espace**
(` DATABASE_URL=`) — l'ancre `^` ne la voyait pas. La mesure correcte, **sans jamais afficher la
valeur** : `node --env-file=.env.local -e …` → `DATABASE_URL PRESENT (longueur 151)`, et
`require("dotenv").config({path:".env.local"})` idem. La deuxième erreur du même coup venait de la
**commande** : `npx tsx scripts/verify-*.ts` **ne charge pas** `.env.local` (le script alors se
refuse lui-même, `verify-decision-live.ts:76`) ; la forme exacte du T051 est
`node --env-file=.env.local node_modules/tsx/dist/cli.mjs scripts/verify-decision-live.ts`.

**Rejoué le 02/11/2026** avec la commande exacte du T051 : **18 PASS / 0 FAIL**, `LIVE_EXIT=0`,
journal `log/v0-t051-decision-live.log`, **cleanup** « fichiers de preuve + tenants éphémères
supprimés (cascade) » — le compte du 28/10 est **retrouvé à l'identique** (18/18) : ce n'est plus
seulement une consignation historique, c'est une preuve rejouée.

**Cases restantes ouvertes : aucune sur cette unité.** Les 17 étapes sont cochées et chacune a une
pruve nommée (soit rejouée ce jour, soit relue à la ligne de code ce jour). Un seul **résidu dit,
sans case dédiée** : la route `src/app/api/cockpit/decision/explain/route.ts` (T021) n'a **pas** de
fichier de test propre — les 7 tests du T022 importent `./route` du chemin `runtime`
(`route.test.ts` L10-11). La route cockpit est la même garde appliquée au cookie de session, mais
**aucune épreuve ne la nomme**. Résidu écrit ici pour que la passe d'audit catalogue
(`specs/041`/C‑120) ou la tranchée « routes gouvernées » (`specs/046`/C‑102) l'ait en face.
