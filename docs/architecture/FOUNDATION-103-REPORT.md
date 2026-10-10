# FOUNDATION-103 — PlanProposal → Acceptation explicite du plan → STOP

## 1. STATUT ET VERDICT

Phase : `FOUNDATION-103`. Statut : `COMPLETE`. Verdict : `A`. Décision : `REUSE`.
Aucun fichier de production créé ou modifié. Aucune nouvelle garde ajoutée.

## 2. FRONTIÈRE EXACTE AUDITÉE

`PlanProposal (F91) → Décision explicite → Plan accepté ou refusé (F92) → STOP`

La frontière s'arrête exactement au `AcceptedCognitivePlan` (ou au refus fail-closed).
F82 (matérialisation), F83 (autorisation), F84 (exécution), F85/F86 (résultat),
F87/F88 (continuation/acceptation), F89/F90 (réentrée) sont inspectés uniquement pour
confirmer qu'ils ne sont PAS franchis implicitement depuis F92.

## 3. DÉCISION

`REUSE` (Cas 1). Le mécanisme existant est conforme : F103 n'introduit aucune autorité
d'acceptation, aucun second moteur de décision, aucun nouveau contrat de plan accepté,
aucune garde redondante. Les tests ciblés ajoutent uniquement des incréments réellement
manquants ; la preuve live et la régression confirment la conformité.

## 4. AUTORITÉS INSPECTÉES (fichiers, symboles, types)

- Porte de contrat canonique : `acceptPlanProposal` — `packages/contracts/src/plan-acceptance.ts` L155 (F81). Reutilise `validatePlanProposal` (F60), `computeProposalHash`/`planProposalIdFor` (F60), `validateReasoningInput` (F79), `validateCognitiveObjective`/`computeObjectiveHash` (F74), `reasoningRequestObjectiveStatement` (F78), l'unique `hashContent` (F18). Aucune autorité de hachage ni validateur seconde.
- Couture runtime : `acceptPlanFromReasoning` — `services/api/src/plan-acceptance-boundary.ts` L46 (F81). Zéro LLM, zéro gateway, zéro runtime agent, zéro exécution ; le tenant autoritaire vient uniquement du principal authentifié ; délègue toute la validation/contrainte à la porte de contrat.
- Contrat du plan accepté : `AcceptedCognitivePlan` (`plan-acceptance.ts` L46) — représentation INERTE, version `f81.1`, `representation: "ACCEPTED_PLAN"`, steps = `PlannerStep` inertes (jamais `PlanStep` exécutable), AUCUN champ `goalId`/`limits`/autorisation/approbation/jeton d'exécution. Identité liée à la proposition (`proposalId`/`proposalHash`) + liaisons optionnelles `objectiveId`/`objectiveHash` (§11) et `reasoningInputId`/`requestId` (§12). Résultat `AcceptedCognitivePlanResult {ok, plan|null, errors}`.
- Amont : `planFromReasoningInput` → `proposeCognitivePlan` (F91/F80) produit le `PlanProposal`.
- Gardes : `14ap` (interne F81) + `14ba` (lien de frontière F91→F92).

## 5. DÉTERMINATIONS `EXISTING_*`

| Propriété | Valeur | Preuve |
|---|---|---|
| `EXISTING_PLAN_PROPOSAL_CONTRACT` | YES | `PlanProposal` F60 (`packages/contracts/src/planner.ts`), validé par `validatePlanProposal` ; produit par `planFromReasoningInput` (F92 unit/int). |
| `EXISTING_SINGLE_PLAN_ACCEPTANCE_AUTHORITY` | YES | garde `14ba` : exactement UN export `acceptPlanProposal` (contracts) et UN export `acceptPlanFromReasoning` (api) ; `NEW_AUTHORITY=0`. |
| `EXISTING_EXPLICIT_ACCEPTANCE_DECISION` | YES | l'acceptation n'existe QUE par un appel explicite à la porte/couture ; `14ba` prouve qu'aucun module de production ne l'invoque (consommateurs hors couture = []). |
| `EXISTING_EXPLICIT_REJECTION_DECISION` | YES (qualifiée) | le contrat n'exprime PAS un enum REJECT séparé : le refus est le résultat fail-closed `{ok:false, plan:null, errors}` (porte) et la non-soumission laisse la proposition inchangée (F92 B/K ; F103 unit 3). Conforme à une frontière non exécutable. |
| `EXISTING_NO_AUTOMATIC_ACCEPTANCE` | YES | `14ba` (aucun consommateur runtime, aucune route HTTP) + F92 integration B (proposition non soumise = zéro mouvement) + F103 unit 3 (objet byte-identique). |
| `EXISTING_PROPOSAL_VALIDATION` | YES | réutilisation `validatePlanProposal` (F60) en porte L181 ; refus structurels couverts F81 B/G/H/I/J. |
| `EXISTING_PLAN_OBJECTIVE_CONSISTENCY` | YES | `PLAN_OBJECTIVE_STATEMENT_MISMATCH` (L212, F81 F2), `PLAN_OBJECTIVE_BINDING_MISMATCH` (L223, F81 E). |
| `EXISTING_PLAN_IDENTITY_PRESERVATION` | YES | `proposalId`/`proposalHash` reportés verbatim (L234-235) ; recompute intégrité L186-190 ; F92 A/J, F103 int 1. |
| `EXISTING_PROVENANCE_PRESERVATION` | YES | `provenance: p.provenance` reportée verbatim (L252) ; F92 J ; refus `PLANNER_MISSING_PROVENANCE` F81 J. |
| `EXISTING_TENANT_BOUNDARY` | YES | tenant autoritaire = principal/caller uniquement (jamais LLM) ; `TENANT_INVALID`/`PLAN_TENANT_MISMATCH` (L168/176) ; F81 D, F92 G, F103 int 2. |
| `EXISTING_FAIL_CLOSED_INVALID_PROPOSAL` | YES | `plan:null` sur tout rejet (L164) ; F92 E/P, F81 B/G/H/I. |
| `EXISTING_FAIL_CLOSED_MISSING_DECISION` | YES | `PLAN_PROPOSAL_ABSENT` (L172) et `AUTH_REQUIRED` (couture L49) ; F92 D/H, F81 L, F103 int 2. |
| `EXISTING_REFUSAL_SEMANTICS` | YES | codes canoniques `CODE: message` distincts, jamais fondus dans un succès ; F92 P (scan des codes). |
| `EXISTING_ACCEPTED_PLAN_CONTRACT` | YES | `AcceptedCognitivePlan` INERT version `f81.1`, aucune champ d'exécution/autorisation (L46-79) ; F81 K, F103 unit 1. |
| `EXISTING_NO_PARALLEL_ACCEPTANCE_AUTHORITY` | YES | `14ba` : `newSeams=[]`, `newContracts=[]`, `dupSymbols=[]`. |
| `EXISTING_NO_IMPLICIT_CANDIDATE_MATERIALIZATION` | YES | `14ba` (aucune porte F82) ; F92 M/L ; F103 int 1 (delta `executions=0`, `runs=0`) ; la couture n'importe aucun module F82. |
| `EXISTING_NO_IMPLICIT_AUTHORIZATION` | YES | `14ba` (aucune autorisation/approbation) ; `approvals_delta=0` (F92 int A, F103 int 1) ; aucun champ `authorization` sur le plan accepté. |
| `EXISTING_NO_IMPLICIT_EXECUTION` | YES | `14ba` (aucun runAgent/ToolExecutor) ; `runs/executions=0`, `llm_inferences=0` à l'acceptation (F103 live proof). |
| `EXISTING_F91_TO_F92_COMPATIBILITY` | YES | la porte accepte le `PlanProposal` réel produit par `planFromReasoningInput` via `availableToolIds` + réintégration F60 (F92 int chaîne réelle, F103 int 1). |
| `EXISTING_F92_TEST_COVERAGE` | YES | F81 unit (A–N), F92 unit (A–P), F92 integration (chaîne réelle F84→F91→F92 + branche LLM réelle gated) + incrément F103. |
| `EXISTING_ARCHITECTURE_GUARD` | YES | `14ap` + `14ba` protègent la propriété ; 62 gardes passent. |
| `EXISTING_LIVE_PROOF_CAPABILITY` | YES (partielle) | `logs/p103_live_proof.json` verdict `PASS` sur authorities réelles + runtime réel ; la génération par le modèle LLM réel reste `NOT_INSTRUMENTED` (Ollama indisponible). |

## 6. MODIFICATIONS RÉALISÉES ET JUSTIFICATION

Aucune modification de production (décision REUSE, Cas 1). Aucun nouveau contrat,
symbole ou autorité. Ajouts restreints aux tests/gardes/rapports :

- Tests créés : `tests/unit/foundation-103-proposal-to-acceptance.test.mjs` (4 cas, incrément réellement manquant : branche NON-LIÉE de la porte où aucune objective/reasoning-input n'est fournie → plan accepté inertes aux identités de liaison `null`, prouve que la liaison AJOUTE de l'identité à l'empreinte, l'acceptation-explicite-seule, et le déterminisme non-lié) ; `tests/integration/foundation-103-proposal-to-acceptance.test.mjs` (2 cas, proposition RÉELLE F91 acceptée liée/non-liée avec deltas d'acceptation nuls + refus sûr tenant étranger/principal absent).
- Gardes modifiées : aucune. Preuves/rapports : `logs/p103_live_proof.json`, ce rapport, `docs/architecture/kelyos_vnext_foundation_103.json`.

## 7. TESTS CIBLÉS ET RÉSULTATS EXACTS

- Baseline (avant tout ajout) : F81 unit + F92 unit = 32 tests / 32 pass / 0 fail ; F92 integration = 7 tests / 6 pass / 0 fail / 1 skipped (`modelAvailable=false`) ; architecture = 62/62 pass.
- F103 unit : 4 / 4 pass / 0 fail.
- F103 integration : 2 / 2 pass / 0 fail / 0 skipped (branche LLM réelle déléguée à F92, non dupliquée).

## 8. GARDES ET COMPILATION

- Garde d'architecture : `14ap` (interne F81) + `14ba` (lien F91→F92) couvrent déjà l'autorité unique, l'absence d'acceptation implicite/auto, le plan accepté inertes non-autorisant et l'absence de porte F82/F83/F84. Aucune nouvelle garde (ajouter en une serait la redondance prohibée par §5-E). Suite architecture : 62 / 62 pass.
- `tsc -b` : exit 0 (aucune erreur), avant et après.

## 9. RÉGRESSION GLOBALE

- Suite unitaire complète : 1709 tests / 1706 pass / 0 fail / 0 cancelled / 3 skipped (+4 = F103 unit).
- Suite d'intégration complète : 675 tests / 611 pass / 5 fail / 59 skipped (+2 = F103 integration, tous passants).

## 10. PREUVE LIVE ET LIMITES

`logs/p103_live_proof.json` (verdict `PASS`) : `PlanProposal` réel (F90→F79→F91/F80) →
décision explicite → `AcceptedCognitivePlan` lié (couture) et non-lié (porte) → refus sûr
(tenant étranger) → STOP. Deltas d'acceptation tous `OBSERVED_ZERO` :
`{agent_runs:0, tool_executions:0, approvals:0, tenants:0, events:0, llm_inferences:0,
governed_gateway_calls:0}` ; `no_execution_surface_escapes=true`.

Limite : la PROPOSITION réelle issue du modèle LLM n'a pas été générée dans cet
environnement (Ollama `qwen3:1.7b` injoignable, `real_model_available=false`). La décision
d'acceptation est indépendante du modèle et est prouvée contre une proposition réellement
produite via un fournisseur enregistreur étiqueté (mock identifié) — la branche LLM réelle
du suite F92 integration est `skipped`, jamais un `PASS` artificiel.

## 11. EFFETS OBSERVÉS ET INSTRUMENTATION MANQUANTE

Compteurs runtime directs disponibles : `store.counts()` (tenants/runs/events/approvals/
executions) et `runtime.gateway.calls` (LLM) → `OBSERVED_ZERO` pendant l'acceptation. Aucune
contre-instrumentation runtime dédiée à F92 (acceptations, materialisations candidates) →
`NOT_INSTRUMENTED` ; compensé par `STRUCTURALLY_PROVEN` (garde `14ba` : aucun consommateur,
aucune route) et `BEHAVIORALLY_PROVEN` (scénario : refus/non-soumission = aucun plan accepté).

## 12. ÉCHECS HÉRITÉS, NOUVEAUX ÉCHECS, LIMITES ENVIRONNEMENTALES

- Nouveaux échecs : 0.
- Échecs hérités : 5, tous Ollama — `boot.test.mjs` (ECONNREFUSED `:11434`) et
  `foundation-45-ai.test.mjs` (`OLLAMA_UNAVAILABLE` / `fetch failed`). Identiques en nombre
  et en identité aux baselines F101/F102. Aucun fichier F9x/F10x parmi les échecs.
- Limite environnementale : backend Ollama absent → branche LLM réelle `skipped`.

## 13. ÉTAT GIT

`.git` présent ; 0 commit ; 0 fichier suivi ; 39 entrées non suivies dans l'arbre de
travail. `GIT_AUDIT = BLOCKED`. Aucun commit artificiel créé ; les dates de modification ne
tiennent pas lieu de diff. Séparation : production 0/0 ; tests +2 fichiers ; gardes 0 ;
preuves/rapports +3 (`p103_live_proof.json`, rapport, JSON).

## 14. INVARIANTS GARANTIS

Une seule autorité d'acceptation canonique ; décision explicite obligatoire ; aucune
acceptation automatique ; aucune proposition invalide acceptée ; identité et provenance
préservées ; validation du tenant par l'autorité existante ; aucun contournement des
contrats canoniques ; aucun candidat F82 matérialisé ; aucune autorisation F83 / exécution
F84 ; aucun effet persistant inattendu ; aucun mock présenté comme preuve live ; aucun
échec masqué ; aucune modification de production sans non-conformité démontrée ; aucun
élargissement de périmètre.

## 15. RISQUES OU TRAVAUX RESTANTS

- Génération de `PlanProposal` par un modèle LLM réel puis acceptation : non instrumentée ici (Ollama indisponible) ; à revalider sur un environnement avec modèle accessible (déjà couverte structurellement par F92 int R1 gated).
- Le contrat n'expose pas de décision « REJECT » explicite typée : choix délibéré d'une frontière non exécutable (le refus = résultat fail-closed). Si un flux produit exigeait un jeton de refus auditable, cela relèverait d'une future fondation, hors périmètre F103.
- Audit Git bloqué (dépôt sans commit) — indépendant de F103.

## 16. VERDICT FINAL ET PROCHAINE FRONTIÈRE

`FOUNDATION-103 = COMPLETE`, `VERDICT = A`, `DECISION = REUSE`. La frontière
`PlanProposal → Décision explicite → Plan accepté/refusé → STOP` est conforme : autorité
d'acceptation unique, explicite et fail-closed (`acceptPlanProposal` +
`acceptPlanFromReasoning`), sans acceptation implicite ni déclenchement de F82/F83/F84,
gardée par `14ap`/`14ba` et couverte par F81/F92, complétée par l'incrément F103.

Prochaine frontière proposée (NON ENGAGÉE) : `FOUNDATION-104` — `Plan accepté (F92) →
Matérialisation du candidat d'exécution (F82/F93) → STOP`.
