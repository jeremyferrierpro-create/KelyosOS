# FOUNDATION-16 — CERTIFICATION DU GOVERNOR & CONTRAT D'INTELLIGENCE

**Mission :** deux objectifs uniquement —
**A.** CERTIFIER le Governor LIVE (admission unique, no-bypass, single slot, fail-closed,
authorization séparée, idempotence, observabilité, rédaction, guards).
**B.** FORMALISER le contrat d'interface entre le runtime gouverné et les futurs
sous-systèmes d'intelligence KelyOS (AiRequest / AiResult / Kelyos IR / Provenance / ValidationResult).

**Périmètre strict :** aucune implémentation Vision / RAG / Agents / Voice / CRM / ERP /
Production / UI. Aucun modèle installé pour obtenir un PASS. Aucun provider cloud ajouté.

**Verdict :** `F16 — A : GOVERNOR CERTIFIED`
**STOP :** TRUE — aucune phase ultérieure engagée.

---

## CLASSIFICATION DES PREUVES

Niveaux utilisés dans ce rapport :
`PROVEN` (comportement réellement exercé et vérifié) · `MEASURED` (environnement réel mesuré) ·
`CONTRACT-PROVEN` (contrat formel validé déterministement, sans exécution runtime) ·
`BLOCKED` (ressource réellement absente, verdict honnête) · `NOT_PROVEN` (hors périmètre de preuve) ·
`UNKNOWN` (donnée non mesurée, jamais inventée).

---

## PHASE 0 — BASELINE (avant modification, §4)

| Élément | Résultat | Preuve |
|---|---|---|
| `tsc -b` | EXIT 0 | PROVEN |
| `npm test` (via `npm.cmd`, PowerShell, sans modification d'ExecutionPolicy) | 385 tests / 93 suites / 368 pass / 0 fail / 17 skipped | PROVEN |
| Cohérence avec F15 | identique | PROVEN |
| Legacy `OS2\OS2\.env` SHA256 | `C7EEAF90063A98AF00E1820D6DAAC43947E6B3A7BB8D3E08C3B62BB92585CF5C` (inchangé F15→F16) | MEASURED |

---

## PHASE 1 — §5 CERTIFICATION `MODEL_UNKNOWN` (audit réel, aucune modification de code)

Fonctions réellement auditées : `decideAdmission()` (admission.ts), `ResourceGovernor.decide()`
(governor.ts), `ModelRegistry` (registry.ts), politique modèle (`isLocalAllowed`/`localDenyReason`/
`certifyModel`), taxonomie d'erreurs (contracts ADMISSION_REASONS + OLLAMA_ERROR_CODES).

### Taxonomie effective — trois couches distinctes

| Code | Couche | Sémantique | Verdict |
|---|---|---|---|
| `MODEL_UNKNOWN` | admission (Governor) | modèle ABSENT du registre → aucune donnée déclarée (VRAM, fenêtre, certification) : la demande est explicitement REFUSÉE | DENY |
| `MODEL_FORBIDDEN_LOCAL` (≙ MODEL_NOT_ALLOWED) | admission | modèle CONNU mais interdit local (liste interdite ou EXTERNAL_ONLY) | DENY |
| `MODEL_TOO_LARGE` | admission | modèle CONNU mais au-dessus du budget local (< 3.5 GiB) ou du cap VRAM | DENY |
| `CONTEXT_TOO_LARGE` | admission | minimum requis au-dessus du plafond de fenêtre (décision, pas erreur de forme) | DENY |
| `FAIL_CLOSED` | admission | **verdict distinct** : budget structurellement invalide → la politique ne peut pas être évaluée du tout ; ne JAMAIS deviner | DENY INVALID_REQUEST (+admissionVerdict FAIL_CLOSED) |
| `MODEL_NOT_INSTALLED` | provider (OllamaProvider) | après admission : le modèle certifié n'est pas réellement installé sur le backend (404 / absent de /api/tags) | BLOCKED |
| `OLLAMA_UNAVAILABLE` / `OLLAMA_TIMEOUT` | provider | backend joignable/non joignable, mesure réseau réelle | BLOCKED |
| `MODEL_UNAVAILABLE` | — | N'EXISTE PAS par conception : l'indisponibilité d'exécution appartient au provider ; la disponibilité déclarée du registre reste `AVAILABLE/UNAVAILABLE/UNKNOWN` (F07, jamais inventée) | — |

### Justification — `MODEL_UNKNOWN` = DENY est architecturalement CORRECT (non modifié)

1. **Le registre est la seule autorité.** Un modèle inconnu ne fournit AUCUNE donnée
   d'admission ; la politique est donc évaluée et rends un refus explicite (`DENY`,
   `admissionReason=MODEL_UNKNOWN`), ce qui EST un comportement fail-closed (refus par défaut).
2. **`FAIL_CLOSED` signifie autre chose** : l'impossibilité d'évaluer la politique elle-même
   (budget corrompu). Les fusionner détruirait le diagnostic et violerait l'exigence de
   raisons DISTINCTES de F14.
3. **Aucun chemin provider** : tests F16-01 prouvent gateway.calls=0 et infer=0.
4. **Cohérence vérifiée** : `certifyModel` refuse aussi par `MODEL_UNKNOWN_DENY` ; le fallback
   externe n'est possible qu'avec opt-in explicite complet (4 conditions).

**Incohérence démontrée : aucune. Code d'admission NON modifié** (conformité §5).

## PHASE 2 — §6/§7 GOVERNOR LIVE + NO-BYPASS — PROVEN

Chemin réellement tracé (F15 revérifié, statique + dynamique) :

`POST /api/ai/infer` → `runControlledInference` (gates 0-4) → `gateway.request` →
`governor.decide` → `decideAdmission` → `provider.infer` → `fetch` (boucle 11434 uniquement).

Recherches statiques exhaustives (tests F16-03/F16-04 + guards 14a/14n/14o/14p/14r + nouveau 14s) :

| Cible | Résultat |
|---|---|
| `fetch(` dans tous les roots src | SEULEMENT `gateway.ts` (aucun) + `providers/ollama.ts` (réseau réel) — 1 frontière |
| `11434` / endpoint modèle | gateway + provider + allowlist security uniquement |
| `this.provider.infer(` | point d'appel UNIQUE dans `gateway.request`, atteint seulement sur ALLOW |
| routes `/api/ai/load|unload|ollama|debug` | inexistantes — aucune route non gouvernée |
| server.ts / orchestration.ts / application-engine.ts / ai-engine.ts / executor.ts / operator.ts | aucun `.infer(`, aucun `fetch(`, aucune référence Ollama |
| autorités uniques | 1 `ResourceGovernor` + 1 `AIGateway` (runtime), 1 `ModelReservationLedger`, 1 `EventStore`, 1 `ToolRegistry` dans la composition root |
| `runControlledInference` / `runOrchestration` | exactement UNE définition chacun (14r) |

Interdictions §7 tenues : route→Ollama NON, tool→Ollama NON, orchestrator→Ollama NON,
agent→Ollama NON. Seul `Gateway → Provider → Ollama` existe. **Preuve : PROVEN.**

## PHASE 3 — §8 SINGLE SLOT — PROVEN

Séquence réellement testée (F16-05) : T1 admission → ALLOW (activeCount=1) ;
T2 seconde demande → DEFER GPU_BUSY, activeCount reste 1 (aucune double réservation,
aucune double exécution) ; T3 release → slot libre ; T4 nouvelle admission → ALLOW.
Garantie de release : `gateway.request` libère dans `finally` — prouvé : inférence en échec
(timeout) laisse activeCount=0 ; `ledger.execute` en erreur libère aussi (ERROR→RELEASE).

## PHASE 4 — §9 FAIL CLOSED — matrice complète — PROVEN

13 cas exercés (F16-06), chaque ligne = verdict + provider appelé ? + event + error code + état final :

| Cas | Verdict | Provider appelé | Error / reason | État final |
|---|---|---|---|---|
| modèle absent (non installé) | BLOCKED | NON (0) | MODEL_NOT_INSTALLED | run FAILED + event `ai.inference.failed` |
| modèle inconnu | DENY | NON (0) | MODEL_UNKNOWN | jamais le provider |
| modèle interdit | DENY | NON (0) | MODEL_FORBIDDEN_LOCAL | jamais le provider |
| Ollama indisponible | BLOCKED | NON (0) | OLLAMA_UNAVAILABLE | run FAILED, gate 3 |
| timeout | BLOCKED | OUI (1 seul), puis release | OLLAMA_TIMEOUT | run FAILED, slot libéré |
| budget invalide | FAIL_CLOSED→DENY | NON (0) | INVALID_REQUEST | admissionVerdict=FAIL_CLOSED |
| slot occupé | DEFER | NON (0) | GPU_BUSY | slot unique intact |
| tenant absent | DENIED | NON (0) | TENANT_MISSING | gate 0 |
| run absent | DENIED | NON (0) | INVALID_INPUT runId | gate 0 |
| traceId absent | DENIED | NON (0) | INVALID_INPUT traceId | gate 0 |
| authorization/opt-in absent (L3) | DENY | NON (0) | PRIVACY_GATE_DENY | porte externe fermée par défaut |
| provider inconnu (sans lifecycle) | BLOCKED | NON (0) | PROVIDER_UNSUPPORTED | honnête, jamais simulé |
| erreur lifecycle | release garanti | — | EXECUTION_ERROR | slot libéré (concurrency=0) |

## PHASE 5 — §10 AUTHORIZATION — PROVEN (séparation tenue)

`ResourceGovernor` n'expose AUCUNE méthode d'autorisation (authorize/grant/permission absentes)
et n'émet JAMAIS de raison `PERMISSION_*` ; son vocabulaire est uniquement
ressource/admission. Le droit d'exécuter (`requiredPermissions` → `PERMISSION_DENIED`)
appartient au plan tools (`ToolExecutor`, F06). Aucune confusion de responsabilité.
La porte externe est un garde de confidentialité/consentement (opt-in 4 conditions),
pas une autorisation.

## PHASE 6 — §11 IDEMPOTENCE — PROVEN

Même requête + même clé + même tenant : première exécution OK (1 appel provider),
seconde → `replay:true`, `aiGateway:NOT_CALLED`, provider toujours à 1 appel,
`ExecutionProof` rejouée depuis les rows persistées. Clé dupliquée avec contenu
différent (dataClass varié) → `IDEMPOTENCY_CONFLICT`, zéro seconde exécution.
Provider calls / events / reservation / run / proof tous vérifiés.

## PHASE 7 — §12 OBSERVABILITÉ + RÉDACTION — PROVEN

Corrélation complète d'une exécution : traceId, runId, tenantId, model, provider
(`stub-f16`/`ollama`), decision (verdict + admissionVerdict/Reason), status,
events ordonnés (`ai.inference.requested → started → completed|failed`), ExecutionProof
finalized. Aucune clé de log ne contient : prompt (jamais persisté ni hashé —
`inferHash` exclut le prompt), API key/token/authorization (`sanitizeForLog` → `[REDACTED]`),
DATABASE_URL (jamais lu par governor/config/ollama config), secret (audit = hash SHA-256).
Test F16-10 : un prompt-sentinel n'apparaît nulle part dans result+proof sérialisés.

## PHASE 8 — §13 INFÉRENCE OLLAMA RÉELLE — MEASURED → BLOCKED (honnête)

Mesures réelles du 2026-10-03 (lecture seule, aucune installation) :

| Sonde | Résultat |
|---|---|
| `GET http://localhost:11434/api/tags` | HTTP 200 — **0 modèle installé** |
| `GET http://localhost:11434/api/ps` | HTTP 200 — 0 modèle chargé |

Aucun modèle CERTIFIED n'étant réellement disponible : verdict **BLOCKED /
MODEL_NOT_INSTALLED**. Aucun modèle installé pour fabriquer un PASS, aucune simulation.
Le test d'intégration F16 exercera UNE inférence réelle automatiquement si (et seulement si)
un modèle certifié est présent (motif honnête, jamais un faux PASS).
Conformément à §25, cela **ne dégrade pas** la certification du Governor : la porte
d'admission, la slot, le fail-closed et la frontière sont certifiés sans modèle.

## PHASE 9 — §14 PROVIDER EXTERNE — NOT_PROVEN (acceptable)

Vérifié sans créer de provider réel : contrat `ExternalAIProvider` existe ; opt-in explicite
4 conditions (allowCloudFallback ∧ explicitOptIn ∧ redacted ∧ dataClass∈{PUBLIC,INTERNAL}) ;
aucun fallback implicite (défaut = DENY `EXTERNAL_OPTIN_REQUIRED` / `PRIVACY_GATE_DENY`) ;
aucune escalade GPU depuis L3 ; le provider externe ne reçoit que `"[redacted]"` (jamais le
prompt) ; non-configuré → `EXTERNAL_PROVIDER_NOT_CONFIGURED`. Exécution cloud réelle :
**NOT_PROVEN** (aucun cloud installé — conformité §2).

## PHASE 10 — §15-§19 CONTRATS D'INTELLIGENCE — CONTRACT-PROVEN

Principe appliqué : **compléter plutôt que dupliquer** (aucun deuxième contrat équivalent).

| § | Contrat | Forme retenue |
|---|---|---|
| 15 | `AiRequest` | **`AIRequest` existante complétée** (champs OPTIONNELS additifs) : runId, context (références seules), privacyPolicy, requestedMode (AUTO/LOCAL_ONLY/EXTERNAL_ALLOWED — intention, jamais autorité), modelPreference (hint — ne peut pas overturner l'admission), resourceRequirements (ne peut que TIGHTER). `prompt` ≙ input transient (déjà prouvé). |
| 16 | `AiResult` | **Nouveau** dans `packages/contracts/src/intelligence.ts` : requestId, traceId, runId, provider, model, modelVersion, mode, status(OK/PARTIAL/REFUSED/ERROR), output, usage, latencyMs, confidence, warnings, provenance. Responsabilité = résultat MODÈLE ; distinct de `ApplicationResult` (métier) et de `ExecutionProof` (forensique) — le champ `proof` n'existe PAS dans AiResult. |
| 17 | `KelyosIr` | Racine SEULEMENT (pas de Vision IR) : irVersion, irType (TEXT/EMBEDDING/STRUCTURED/TOOL_CALL/OTHER), sourceIds, provider, model, modelVersion, createdAt, confidence, validationStatus, payload. Provider-agnostic, sérialisable (walk structurel strict — fonctions/symbols/cycles REJETÉS), validable SANS LLM. |
| 18 | `Provenance` | source, provider, model, modelVersion, promptVersion, irVersion, validatorVersion, createdAt, confidence. Inconnu = sentinel `"UNKNOWN"` / `null` — `makeProvenance` ne remplit JAMAIS par une invention. |
| 19 | `ValidationResult` | **complété additivement** : `ok` (≙ valid), `errors`, + `warnings?`, `repairs?`, `confidence?`, `validatorVersion?`. Validateurs F16 déterministes, versionnés (`f16.1`). Le LLM n'est jamais son propre validateur : les validators sont des fonctions pures, sync, sans IO (guard 14s). |

## PHASE 11 — §20 ARCHITECTURE CIBLE

La chaîne cible est maintenant formalisée sans être prématurément implantée :
USER → CORE → **AI REQUEST (AIRequest)** → AI DEMAND (AiDemand) → **GOVERNOR (decideAdmission)** →
AI GATEWAY → PROVIDER → MODEL → **AI RESULT** → **KELYOS IR** → **VALIDATOR (ValidationResult)** →
ARTIFACT / EXECUTION. Les maillons future (Vision/RAG/Agents) devront brancher sur les
contrats F16 — pas sur une autorité parallèle (guard 14s).

## PHASE 12 — §21 GUARDS

Existantset réutilisés (vérifiés verts) : provider/gateway/governor bypass (14a/14n/14o/14p),
seule reservation ledger (14o), seul ToolRegistry/EventStore (14l), single runtimes (14r).
**Nouveau guard ajouté (seul nécessaire) :** `14s` — le module intelligence (AiResult/KelyosIr/
Provenance/validateurs) est PURE : aucun fetch/Ollama/gateway/gouvernor, ne déclare AUCUNE
seconde autorité IR/résultat hors `@kelyos/contracts`, et ne peut donc pas déclencher une
exécution d'artefact par LLM. Aucun guard artificiel créé.

## PHASE 13 — §22/§23 TESTS + RÉGRESSION

Fichiers : `tests/unit/foundation-16.test.mjs` (F16-01…F16-16, 50 tests, provider stub injecté,
zéro réseau), `tests/integration/foundation-16.test.mjs` (mesure Ollama RÉELLE, 3 tests),
`tests/unit/architecture.test.mjs` (+guard 14s).

| Métrique | F15 baseline | F16 final | Delta |
|---|---|---|---|
| tsc -b | EXIT 0 | EXIT 0 | ∅ |
| tests | 385 | **439** | +54 |
| suites | 93 | **110** | +17 |
| pass | 368 | **422** | +54 |
| fail | 0 | **0** | ∅ |
| skipped | 17 | 17 | ∅ |

**Aucune régression.** Les 2 corrections trouvées pendant le développement des tests sont dans
les tests eux-mêmes (le cas de conflit idempotence utilisait un modèle non certifié ; et le
validateur de sérialisabilité a été renforcé — walk structurel strict au lieu de
`JSON.stringify` silencieux), et dans le code de contrat (validatorVersion string).

---

## VERDICT FINAL — F16 — A : GOVERNOR CERTIFIED

Critères §25 A : Governor unique ✔ · admission unique ✔ · no bypass ✔ · single slot ✔ ·
fail closed ✔ · authorization séparée ✔ · idempotence ✔ · observabilité ✔ · rédaction ✔ ·
guards ✔ · contrats IA définis ✔ · tsc vert ✔ · tests verts ✔ · aucune régression ✔ ·
Ollama réelle = BLOCKED/MODEL_NOT_INSTALLED (autorisé, ne dégrade pas la certification).

**LIMITATIONS (honnêtes) :**
- Inférence Ollama réelle : **BLOCKED** — 0 modèle installé (mesuré).
- Provider externe réel : **NOT_PROVEN** — aucun cloud installé (choix de conformité).
- VRAM mesurée à l'exécution : **UNKNOWN** (`measuredVramMiB` reste honnête ; estimations ≠ mesures).
- `modelVersion` des modèles du registre : **UNKNOWN** (jamais inventé).

**Legacy `OS2\OS2` : INTACT** (aucune écriture, .env SHA256 inchangé).

**STOP : TRUE.**
