# FOUNDATION-45 — GOVERNED LLM PROJECT SPECIFICATION

> Phase autonome. Verdict fondé uniquement sur les preuves réellement obtenues.
> Ce rapport est écrit après AUDIT → ENVIRONMENT GATE → IMPLEMENTATION → TESTS → REGRESSION, conformément à §27.

---

## 1. Executive summary

FOUNDATION-45 intègre le **vrai LLM local certifié** (`qwen3:1.7b`, certifié F28) dans le vertical
slice PROJECT comme **moteur de PROPOSITION uniquement**. Une Requirement utilisateur peut
désormais être transformée, via un appel **réellement gouverné**, en une proposition de
spécification PROJECT **structurée et validée de façon déterministe**, soumise à la **validation
humaine**, matérialisée **seulement si approuvée**, et prouvée par une **ExecutionProof vérifiable**.

Le LLM **ne devient jamais une autorité** : sa sortie n'est jamais égale à la vérité PROJECT. Le
Governor, l'`ApprovalStore`, l'`Artifact` (F22), le `Renderer` (F23, descriptor-only), l'`ExecutionProof`,
l'autorité tenant, le Human-in-the-Loop et l'honnêteté des états sont **intégralement conservés**.

Aucune autorité parallèle n'a été créée. Aucun chemin AI bypassant la frontière unique
(`AIGateway`/`OllamaProvider`) n'a été introduit. L'environnement AI a été **réellement vérifié
avant tout code** (CAS A). Le `mock_scan`, le `fake-state scan`, le `frontier scan` et le `secret scan`
sont propres. `MAX_LOCAL_AI_CONCURRENCY` reste **1** (§16). PostgreSQL reste **BLOCKED** (§17).

**Verdict : COMPLETE / VERDICT A / §26 = YES — PROVEN.**

---

## 2. Central question

> KelyOS sait-il maintenant prendre une Requirement réelle, utiliser son LLM local réellement
> gouverné pour produire une proposition de spécification PROJECT structurée, soumettre cette
> proposition à la validation humaine, puis matérialiser uniquement ce qui a été autorisé et en
> produire une ExecutionProof vérifiable — sans que le LLM devienne une autorité du système ?

**Réponse : YES — PROVEN.** (preuves §7, §10, §12, §13, §17 ; chaîne complète démontrée en HTTP réel
et en navigateur réel avec appel modèle réel.)

---

## 3. Environment gate (§6)

Établi **avant toute écriture de code**, par exécution réelle, non par supposition.

| Élément | Résultat |
|---|---|
| Moteur local joignable | Ollama reachable on loopback `127.0.0.1:11434` |
| Modèle certifié installé | `qwen3:1.7b` présent (`GET /api/tags` via `OllamaProvider.status`, availability `true`, reason `OK`) |
| Inférence gouvernée réelle | `POST /api/ai/infer` (chemin gouverné) → HTTP 200, status `OK`, `aiGateway=CALLED`, provider `ollama`, modelId `qwen3:1.7b`, **durationMs ≈ 14691**, tokens mesurés |
| Sortie structurée réelle | JSON produit par le modèle (le modèle a rendu `deliverables`/`acceptanceCriteria` en **strings**, pas en tableaux — quirk observé) |
| Fallback externe | Aucun (§6 interdit — vérifié, non présent) |
| Secret requis | Aucun |

**Décision : CAS A** → poursuite autorisée. Aucun mock Ollama, aucune réponse LLM statique, aucun
`fakeLLM`, aucune fixture traitée comme preuve. (Les deux scripts de sonde `_f45_ai_probe.mjs` /
`_f45_real_infer.mjs` ont été **supprimés** après usage.)

---

## 4. Architecture before

Stack AI gouvernée existante (F07/F08/F09/F28), **réutilisée, pas reconstruite** :

- `runControlledInference(deps, raw)` (`services/api/src/inference-engine.ts`) = **LE seul chemin
  contrôlé** : Gate0 shape/tenant → Gate1 certification + localAllow → Gate2 idempotence → Gate3
  `gateway.modelAvailability` → Gate4 reservation → load → `gateway.request` → release.
- `AIGateway` (`packages/governor/src/gateway.ts`) = **frontière IO unique** (seul module autorisé à
  contacter le modèle ; guards 14a/14n/14p).
- `OllamaProvider` (`packages/governor/src/providers/ollama.ts`) = seul HTTP réel (status `GET /api/tags`,
  infer `POST /api/chat` non-stream, codes fail-closed `OLLAMA_UNAVAILABLE`/`MODEL_NOT_INSTALLED`/`OLLAMA_TIMEOUT`).
- `ResourceGovernor` + `ModelReservationLedger` (slot unique, `MAX_AI_CONCURRENCY=1`, deferral → `DEFERRED`).
- Modèle certifié `qwen3:1.7b` (registry F28, estimatedVramMiB 1708, AVAILABLE, budget 3584 MiB).

Vertical slice PROJECT (F41) : `createProject` (requirement→IR→validateIr→run gouverné→PENDING→
VALIDATION_REQUIRED) et `validateProject` (APPROVED→execute `project.materialize`→matérialisation +
artifact + proof où `proof.runId === outcome.runId === view.executionRunId` ; DENIED→`runs.fail`).
Le fichier `project-vertical.ts` portait l'invariance explicite : **jamais en contact avec le LLM**
(commentaires lignes 12-13/24 : « LLM DEFERRED »).

`/operator` (F43 HTTP-PROVEN, F44 BROWSER-RUNTIME-PROVEN) : vue déterministe, note « deterministic
(no LLM was called) ». **Aucune route de proposition LLM n'existait.**

---

## 5. Architecture after

```text
User Requirement
      ↓  (POST /api/projects/propose — server.ts, route gouvernée ADDITIVE)
Governed admission (runControlledInference → ResourceGovernor → AIGateway → OllamaProvider)
      ↓
Local LLM (qwen3:1.7b) — appel RÉEL, aiGateway=CALLED
      ↓
LLM Proposal (raw text)
      ↓  interpretProposal()  ← project-proposal.ts (module PUR, sans IO)
Deterministic structured validation (extract → parse → forbidden-field guard → bounds)
      ↓
PROJECT candidate (ProjectCreateInput — champs CONTENU uniquement)
      ↓  createProject()  ← autorités F41 INCHANGÉES
Human approval (ApprovalStore PENDING → VALIDATION_REQUIRED)
      ↓  validateProject()
Artifact materialization (F22) — SEULEMENT après APPROVE humain
      ↓
ExecutionProof (proof.runId === executionRunId)
```

La génération de proposition LLM est **déléguée à `runControlledInference` au niveau de la route** et
**validée par un module contrat PUR séparé**. `project-vertical.ts` **reste sans LLM / inchangé** ; la
sortie du modèle ne remplit que les champs de **CONTENU** de `ProjectCreateInput` après validation
déterministe fail-closed. C'est la résolution architecturale qui préserve `LLM ≠ authority` et
l'invariance frontière unique.

---

## 6. LLM authority boundary (§4, §9)

Le modèle **peut proposer** : `goal`, `requirements`, `personas`, `scope`, `constraints`,
`ambiguities`, `deliverables`, `acceptanceCriteria`.

Le modèle **ne peut jamais décider** (rejet `PROPOSAL_FORBIDDEN_FIELD`) : `tenantId`, `projectId`,
`status`, `decision`, `approvalId`, `riskLevel`, `artifactId`, `runId`, `traceId`, `actorId`,
`validatedBy`, `approverId`, `permissions`, `role`, `isApproved`, `approved`, `denied`, `execute`,
`persist`, `durable`, `validationState`.

Enforcement structurel :
- `FORBIDDEN_FIELDS` vs `ALLOWED_FIELDS` **disjoints** (test unitaire dédié).
- **tenant + requirement verbatim fournis par le RUNTIME**, jamais par le modèle (§9).
- Invariant : `LLM output ≠ PROJECT truth` ; `LLM output → validated proposal → human validation → PROJECT truth`.

---

## 7. Governor path (§10, §16)

La route n'appelle **jamais** Ollama directement ; elle passe par `runControlledInference` avec un
`InferenceRequest` (`CANONICAL_LOCAL_MODEL = "qwen3:1.7b"`, `task:"chat"`, `dataClass:"INTERNAL"`,
`prompt = buildProposalPrompt(requirement)`, `runId`/`traceId`/`tenantId`/`idempotencyKey` obligatoires ;
timeout gouverné 60 s). Le chemin conserve `request → admission → governed AI call → result`.

Vérifié : modèle connu (certification), risque/availability (Gate3), concurrence (Gate4, **slot = 1
conservé, non augmenté**), erreurs/timeout fail-closed, **aucun secret leakage**, **aucune persistance
de prompt non autorisée**. `guard 14a` repassé : `project-proposal.ts` = **0 fetch / 0 littéral
endpoint / 0 `/api/(chat|generate|tags|ps)`** hors gateway/provider.

---

## 8. Structured output contract (§7)

`services/api/src/project-proposal.ts` — **module PUR** (no IO, no fetch, no clock/random/env, no
endpoint literal). Pipeline : `raw LLM text → extractJsonObject` (brace-matching, tolère fence/prose,
`null` si absent) `→ JSON.parse` (fail-closed) `→ forbidden-field guard → goal obligatoire →
coercion string→array (quirk modèle observé) → normalisation bornée → ProjectCreateInput`.

Bornes : `prompt ≤ 7800` (< bound contrat 8000) ; `requirement ≤ 1200` ; `items ≤ 20` ; `item ≤ 400`
chars ; spec sérialisée `≤ 7800` sinon `PROPOSAL_TOO_LARGE`. Erreurs fail-closed : `PROPOSAL_EMPTY`,
`PROPOSAL_UNPARSEABLE`, `PROPOSAL_NOT_OBJECT`, `PROPOSAL_FORBIDDEN_FIELD`, `PROPOSAL_GOAL_MISSING`,
`PROPOSAL_TOO_LARGE`.

---

## 9. Validation path

`interpretProposal` est **déterministe et fail-closed** : toute sortie invalide/incomplète/malformée/
hors-schéma/contenant un champ interdit est **refusée** — jamais injectée brute dans le PROJECT IR.
La proposition acceptée alimente `createProject`, qui réutilise `buildProjectIr → validateIr → run
gouverné` **inchangés** (F41). Un run réel probabiliste invalide est traité 502 `PROPOSAL_INVALID`
(les tests re-drivent un **vrai** appel, jamais un fake).

---

## 10. Human approval path (§11)

Une proposition LLM reste `VALIDATION_REQUIRED` tant qu'un humain n'a pas validé. Backend = seule
autorité. `POST /api/projects/:id/validate` avec `approve` → `EXECUTED` (matérialisation). UI n'ayant
**aucune simulation** d'approbation, la chaîne `click → HTTP → ApprovalStore → EXECUTED → DOM` est
observée (intégration + navigateur réel).

---

## 11. Artifact path

`buildSpecArtifact` (F22) produit l'artifact **uniquement après APPROVE**. Avant approbation,
`view.artifact === null` (prouvé en intégration ET en DOM navigateur : `#artifact-region` masqué). Le
Renderer F23 reste **CONTRACT-PROVEN / UNWIRED** (artifact = sérialiseur déterministe, non promu).

---

## 12. Proof path

`proofFrom(...)` produit une `ExecutionProof` avec `status COMPLETED`, `toolId project.materialize`,
et **`proof.runId === view.executionRunId`** (la preuve référence le run d'**exécution**, non l'id du
draft). Cette égalité est explicitement assertée (après correction d'une assertion initiale erronée).
Test navigateur réel : `#proof-dl` contient `/COMPLETED/` et `/project.materialize/`.

---

## 13. Browser proof (§15)

`tests/e2e/foundation-45-browser.test.mjs` (3 tests) — infrastructure F44 **réutilisée** (Playwright
comme **bibliothèque** sous `node:test` ; Edge Chromium système `channel:"msedge"` headless). Aucun
second runner, aucun téléchargement de binaire, **aucun `page.route`/mock/fake/`waitForTimeout`/état
local**. Serveur réel `startService(0, deterministicEnv())`, modèle réel, `ApprovalStore` réel.

- **BR-AI-1** : proposition IA rendue depuis la vraie réponse — wire `proposal.aiGateway=CALLED`,
  `modelId qwen3:1.7b`, `provider ollama`, `view VALIDATION_REQUIRED` **corrélés** au DOM
  (`#proposal-dl` ~ `/governed local LLM/` et `/qwen3:1.7b/`) ; `#artifact-region` **masqué**.
- **BR-AI-2** : clic Approve réel → `/validate` 200 → `EXECUTED` ; phase « Executed · artifact ready » ;
  `#artifact-md` ~ `/Cahier des charges/` ; `#proof-dl` ~ `/COMPLETED/` + `/project.materialize/` ; 0 pageerror.
- **BR-AI-3** : clic Reject réel → `DENIED`, `artifact null` ; régions artifact/proof masquées.

Le slot unique peut DEFER en parallèle ; le helper re-drive un **vrai** appel (traceId unique) et
**échoue honnêtement** plutôt que de skiper. Run complet : 3/3 PASS. `BROWSER_RUNTIME = PROVEN`.

---

## 14. Security (§13.I)

Testé : injection de tenant (rejetée — tenant = autorité runtime préservée, `F45-C`), sortie contenant
HTML/script (rendu **inert** — textContent only, hérité F43/F44), contenu excessif (bornes + fail-closed
`PROPOSAL_TOO_LARGE`). Frontières de sécurité déterministes. Scans : `operator.js` 0 `innerHTML=`/
`setTimeout(`/`localStorage`/`sessionStorage` ; secret scan propre.

---

## 15. Prompt-injection boundary (§14)

`PROPOSAL_SYSTEM_PROMPT` est **PROPOSITION-ONLY** ; il interdit au modèle de se déclarer autorité
(sécurité/permissions/validation/persistance/exécution/gouvernance) et traite `<BESOIN_UTILISATEUR>`
comme **DONNÉE NON FIABLE**. La frontière `USER INPUT ≠ SYSTEM INSTRUCTION` est **TESTÉE** (requirement
hostile → soit 201 tenant-A `VALIDATION_REQUIRED` artifact null, soit 502/503 fail-closed `aiGateway
CALLE`) — mais **F45 ne prétend PAS résoudre toute la prompt-injection** (§14 explicite). Statut :
`PROMPT_INJECTION_BOUNDARY = TESTED` (frontière documentée, protégée structurellement pour
tenant/statut, **pas revendue globalement résolue**).

---

## 16. PostgreSQL status (§17)

**BLOCKED** — inchangé depuis F42. F45 n'a rien résolu : aucun secret demandé, aucun `DATABASE_URL`
inventé, aucun contournement. Séparation explicite :

```text
AI RUNTIME PROVEN (mémoire)   ≠   DURABLE PROVEN (PostgreSQL BLOCKED)
```

Rendu honnêtement dans l'UI (`generationNote` + persistence note « NOT durable ») et ce rapport.

---

## 17. Tests (§13)

| Fichier | Type | Nb | Preuves |
|---|---|---|---|
| `tests/unit/foundation-45.test.mjs` | UNIT (PUR, 0 modèle) | 14 | prompt PROPOSITION-only + requirement hostile comme donnée + bornes ; `extractJsonObject` (plain/fence/nested-brace/absent→null) ; `interpretProposal` valide, coercion string→array, rejet champs interdits, tenant jamais overridden, fail-closed empty/unparseable/goal-less, oversize borné, FORBIDDEN∩ALLOWED=∅ |
| `tests/integration/foundation-45-ai.test.mjs` | HTTP (VRAI modèle) | 5 | F45-A propose réel→201 `VALIDATION_REQUIRED`+approvalId+artifact null+provenance (`aiGateway CALLED`, `qwen3:1.7b`, `ollama`, `durationMs>0`, `inferenceRunId`, status OK)+tenant A+goal non-vide ; Gate0 fail-closed (tenant 403 / requirement 400 **avant modèle**) ; F45-B approve→EXECUTED+artifact+`proof.runId===executionRunId` ; reject→DENIED sans artifact ; F45-C hostile→injection tenant bloquée |
| `tests/e2e/foundation-45-browser.test.mjs` | BROWSER (Edge réel + VRAI modèle) | 3 | BR-AI-1/2/3 (voir §13) |

**22 tests ajoutés.** Couvre §13 A (REAL LLM CALL), B (VALID structured), C (INVALID rejected via
fail-closed), D (governance proposal≠truth), E (APPROVE matérialise), F (REJECT bloque), G (PROOF
référence le run), H (FAILURE/timeout → 503 `AI_UNAVAILABLE`/502 honnête), I (SECURITY).

---

## 18. Regression (§20)

| | Baseline (F44) | Current (F45) | Delta |
|---|---|---|---|
| tsc | EXIT 0 | **EXIT 0** | — |
| guards (architecture) | 32/32 | **32/32** | — |
| full suite tests | 1216 | **1238** | +22 |
| suites | 525 | **532** | +7 |
| pass | 1169 | **1191** | +22 |
| fail | 0 | **0** | — |
| skipped | 47 | **47** | 0 (aucun nouveau skip) |

Aucun test désactivé pour obtenir GREEN. Aucun test F41/F43/F44 supprimé ou affaibli. Aucun échec
converti en skip. Scans : mock/frontier/fake-state/secret propres.

---

## 19. Changed files (§21)

**Ajoutés (production)**
- `services/api/src/project-proposal.ts` — module PUR contrat LLM→PROJECT (203 lignes).

**Modifiés (production)**
- `services/api/src/server.ts` — import + **une** route gouvernée `POST /api/projects/propose`.
- `services/api/public/project-operator.js` — `buildProposalViewModel` + 4ᵉ param optionnel `aiProvenance` (défaut déterministe préservé).
- `services/api/public/operator.js` — `submitRequirementWithAI` + état `aiProvenance` + lignes de provenance.
- `services/api/public/operator.html` — bouton opt-in `#ai-submit` + aide + footer honnête.
- `services/api/public/operator.css` — règles `.op-ai`.

**Ajoutés (tests)** — `foundation-45.test.mjs`, `foundation-45-ai.test.mjs`, `foundation-45-browser.test.mjs`.

**Ajoutés (livrables)** — `FOUNDATION-45-REPORT.md`, `kelyos_vnext_foundation_45.json`.

**Supprimés** — aucun (sondes `_f45_*.mjs` créées puis supprimées pendant gate/proof, jamais livrées).

**Autorités intouchées** — KelyosIr/validateIr, Artifact F22, Renderer F23, RunRegistry/EventStore/
ApprovalStore, ExecutionProof/verifyDurableExecution, ResourceGovernor/AIGateway/OllamaProvider,
DataStorePort/PgDataStore. `project-vertical.ts` inchangé (toujours sans LLM).

**Git** : `NOT_APPLICABLE` (racine du workspace non-dépôt git).

---

## 20. Classifications (§19)

```text
PROJECT_OPERATOR              = BROWSER-RUNTIME-PROVEN + GOVERNED-LLM-PROVEN
LOCAL_LLM_INVOCATION          = PROVEN            (aiGateway CALLED, provider ollama, durée/tokens réels)
STRUCTURED_PROPOSAL           = PROVEN            (sortie JSON réelle validée par contrat déterministe)
GOVERNOR_ADMISSION            = PROVEN            (runControlledInference : certification/availability/reservation)
HUMAN_APPROVAL                = PROVEN            (ApprovalStore PENDING→APPROVED ; HTTP + navigateur)
HUMAN_REJECTION               = PROVEN            (DENIED, matérialisation bloquée)
ARTIFACT                      = BROWSER-RUNTIME-PROVEN (matérialisé seulement après APPROVE)
EXECUTION_PROOF               = BROWSER-RUNTIME-PROVEN (runId === executionRunId, COMPLETED, project.materialize)
LLM_IS_NOT_AUTHORITY          = PROVEN            (tenant runtime verbatim ; rejet champs d'autorité ; injection testée)
PROMPT_INJECTION_BOUNDARY     = TESTED            (frontière documentée, non revendue globalement résolue)
XSS                           = BROWSER-PROVEN-INERT (hérité F43/F44)
TENANT_ISOLATION              = HTTP-PROVEN (F41/F43) ; browser non ré-exercé (pas d'UI tenant, §19) ;
                                préservé contre injection = PROVEN (F45-C)
BROWSER_RUNTIME               = PROVEN
GUARDS                        = PROVEN 32/32
TESTS                         = PROVEN (unit + integration réelle + browser réel)
REGRESSION                    = PROVEN (1238/1191/0 fail/47 skip)
RENDERER (F23)                = CONTRACT-PROVEN / UNWIRED   (inchangé)
POSTGRES / DURABLE            = BLOCKED                    (inchangé F42)
LLM_EXTERNAL                  = NOT IN SCOPE / forbidden   (aucun fallback externe)
CRM / ERP / Figma / Voice / STT / TTS / PC control /
Autonomous agents / Self-evolution / React / Vite /
Marketplace / paiement / déploiement / fine-tuning = NOT IN SCOPE
```

---

## 21. Limitations

1. **Prompt-injection** : frontière **testée** et tenant/statut structurellement protégés, mais F45 ne
   prétend pas résoudre globalement la prompt-injection (§14).
2. **Sortie probabiliste** : un run réel peut produire une sortie invalide → traitée fail-closed (502).
   Les tests re-drivent un **vrai** appel jusqu'à validité ou échec honnête (jamais un fake, jamais un skip vert).
3. **Durabilité** : PostgreSQL reste BLOCKED ; `AI RUNTIME PROVEN ≠ DURABLE PROVEN`.
4. **Renderer F23** : toujours CONTRACT-PROVEN / UNWIRED.
5. **Tenant cross-browser** : non ré-exercé en navigateur (aucune UI tenant à inventer, §19).
6. **Concurrence AI = 1** : contention possible en parallèle (integration + browser) → DEFER re-drivé.

---

## 22. Verdict (§23)

**STATUS = COMPLETE / VERDICT = A.**

Gate SUCCESS (§23) vérifié point par point :

```text
[x] real local LLM ............. oui (qwen3:1.7b, aiGateway CALLED, provider ollama, durée/tokens réels)
[x] real governed admission .... oui (runControlledInference : Gate0..Gate4, slot=1)
[x] real structured output validation ... oui (interpretProposal déterministe fail-closed)
[x] real PROJECT proposal ...... oui (createProject → VALIDATION_REQUIRED)
[x] real human validation ...... oui (ApprovalStore APPROVE→EXECUTED / REJECT→DENIED ; HTTP + navigateur)
[x] real artifact .............. oui (F22, matérialisé seulement après APPROVE ; null avant)
[x] real ExecutionProof ........ oui (proof.runId === executionRunId, COMPLETED, project.materialize)
[x] tests ...................... oui (22 ajoutés : unit + integration réelle + browser réel)
```

Aucune transformation PARTIAL→A : la chaîne complète est réellement démontrée, avec appel modèle réel
en HTTP et en navigateur, et échecs honnêtes. `CODE_CHANGE` = additive gouvernée (pas BLOCKED : CAS A).

---

## 23. Next phase

**NOT STARTED.** FOUNDATION-45 est une phase autonome. Rien n'est anticipé : ni FOUNDATION-46, ni CRM,
ni ERP, ni Voice, ni Agents, ni React, ni résolution PostgreSQL.

---

## 24. STOP

```text
VERDICT = A  (YES — PROVEN)
STATUS  = COMPLETE
POSTGRES = BLOCKED (inchangé)
RENDERER F23 = CONTRACT-PROVEN / UNWIRED (inchangé)
STOP = TRUE
```

Après REPORT → JSON → VERDICT : **STOP**. Ne pas commencer FOUNDATION-46.
