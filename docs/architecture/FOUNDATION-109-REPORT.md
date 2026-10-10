# FOUNDATION-109 — RAPPORT D'AUDIT

## Projection F86 → invocation explicite de F87 → ContinuationProposal → STOP

- **Dépôt** : `C:\Users\jerem\Desktop\OS2`
- **Date d'exécution** : 2026-10-09
- **Rôle** : Lead Software Architect / Senior TypeScript Engineer / auditeur de frontière d'exécution
- **Démarche** : INSPECTION → ANALYSE → DÉCISION → TESTS → PREUVE → AUDIT → RAPPORT → STOP

---

## 1. Résumé exécutif

FOUNDATION-109 audit **exclusivement** la frontière `Projection F86 → invocation explicite de F87 →
ContinuationProposal ou refus contrôlé → STOP`. F87 (`proposeContinuationFromOutcome`) est une frontière de
**PROPOSITION uniquement** : elle n'admet sa source **que** en ré-invoquant le consommateur F86
(`consumeVerifiedExecutionOutcome`), applique une politique déterministe pure, et produit un objet `ContinuationProposal`
DÉRIVÉ, local, non persisté, marqué `notASourceOfTruth/notAccepted/notExecutable/notAuthorizing`.

**Décision : CAS 1 — REUSE.** La frontière est déjà entièrement implémentée, gardée (gardes d'architecture `14av`
interne F87 + `14bg` lien F86→F87) et couverte par les suites F87 (unitaire/intégration/base) et F98 (A–P sur une vraie
chaîne de production). **Aucun fichier de production créé ni modifié.** F88 (acceptation), F76 (objectif accepté), F89
(réentrée de raisonnement), le planificateur, F82/F83/F84 ne sont **pas** engagés.

Verdict : **COMPLETE / A / REUSE**, `STOP = YES`.

## 2. Frontière auditée

`Projection F86 → invocation explicite de F87 → ContinuationProposal ou refus contrôlé → STOP`.

F87 ne reçoit **pas** un objet projection en entrée. Son contrat réel (`ContinuationProposalParams`) est
`{ outcomeId, principal, traceId, intent? }` ; il **consomme d'abord** l'outcome via le Seam F86 pour obtenir la
projection sur laquelle il s'appuie. C'est le point §5.2 : « F87 consomme la projection F86 via une ré-invocation du
consommateur existant », non une lecture directe d'un objet projection.

## 3. Autorité canonique F87

- Seam de proposition : `services/api/src/continuation-proposal.ts :: proposeContinuationFromOutcome` (286 lignes).
- Porte d'admission : `services/api/src/outcome-consumption.ts :: consumeVerifiedExecutionOutcome` (F86) — seule voie d'admission.
- Source de vérité : `packages/contracts/src/execution-outcome.ts :: ExecutionOutcome` (F85), revalidée par `validateExecutionOutcome`.
- Objet produit : `ContinuationProposal` (representation `CONTINUATION_PROPOSAL`, version `f87.1`), DÉRIVÉ, non persisté, non autoritaire.
- Aval hors périmètre, jamais atteint : `acceptContinuationProposal` (F88), `acceptObjectiveProposal` (F76), `reenterAcceptedObjectiveForReasoning` (F89).

## 4. Échelle fail-closed (réelle, vérifiée)

1. non admis via F86 → `CONSUMPTION_REFUSED_*` (`admitted=false`, aucune proposition) ;
2. `principal` null → `AUTH_REQUIRED` (défensif, `admitted=false`) ;
3. `state !== VERIFIED_SUCCESS` ou `verified !== true` → `NO_CONTINUATION` / `SOURCE_NOT_VERIFIED_SUCCESS` (`admitted=true`) ;
4. absence d'intention explicite ou intention vide/malformée → `NO_CONTINUATION` / `NO_CONTINUATION_INTENT` (`admitted=true`) ;
5. sinon → `PROPOSED_CONTINUATION` (proposition dérivée, jamais acceptée).

Inertie : le DTO de résultat fixe `executionCalls/plannerCalls/llmCalls/agentRuns/toolExecutions/outcomeDelta` à 0 ;
aucune écriture en magasin ; la proposition n'est pas persistée.

## 5. Fichiers inspectés

- `services/api/src/continuation-proposal.ts` (lu intégralement, 286 L) ;
- `services/api/src/outcome-consumption.ts` (F86, projection source) ;
- `packages/contracts/src/execution-outcome.ts` (contrat F85 + `validateExecutionOutcome`) ;
- `tests/unit/foundation-87-continuation-proposal.test.mjs` (307 L), `tests/integration/foundation-87-*.test.mjs` (273 L), `tests/database/foundation-87-*.test.mjs` (185 L) ;
- `tests/unit/foundation-98-projection-to-proposal-boundary.test.mjs` (A–P, 329 L) ;
- `tests/unit/architecture.test.mjs` (gardes `14av`, `14bg`, `14aw`, `14bh`) ;
- `docs/architecture/FOUNDATION-108-REPORT.md`, `logs/p108_live_proof.json` (contexte) ;
- Aval ciblé (non lancé) : `services/api/src/continuation-acceptance.ts` (F88, existe, hors périmètre).

## 6. Modifications et justification

**Aucune.** CAS 1 REUSE : aucune non-conformité démontrée. Le rapport §5.2 confirme que F87 n'admet sa source que par
le consommateur F86 existant, ne re-valide/ne re-hashe/ne re-clôture rien, exige une intention explicite et un plancher
sémantique `VERIFIED_SUCCESS`, et ne franchit jamais F88/F76/F89.

## 7. Matrice des décisions

Vingt-quatre propriétés `EXISTING_*` auditées (statut + fichier + symbole + preuve + limite) sont consignées dans
`docs/architecture/kelyos_vnext_foundation_109.json`. Aucune propriété n'est présumée acquise ; les « PROVEN »
reposent sur le code/les gardes, les « TESTED » sur les suites citées, les « CONTRACT-PROVEN » sur les types réels.
Aucun nom de matrice n'a été déclaré acquis par un simple commentaire.

## 8. Tests ciblés (Phase D)

Les tests existants s'exécutent d'abord (bande 117/117 unitaire ; 24/20 pass/4 skip intégration). Les **incréments
réellement manquants** ajoutés par F109, tous non redondants avec F98 (qui passe par la PORTE F83
`authorizeExecutionCandidate`) :

1. **Handoff SEAM F108 → F109** : proposer depuis un outcome produit par le SEAM non-lié `authorizeCandidate`
   (objectiveId/objectiveHash nuls — branche F105→F108) ; la proposition porte cette provenance sans objectif gouverné.
2. **PROPOSÉ ≠ ACCEPTÉ comme fait de compteur** + **plancher d'autonomie** à la frontière : un `VERIFIED_SUCCESS` de
   seam SANS intention → `NO_CONTINUATION` ; un `NOT_VERIFIED` de seam → `SOURCE_NOT_VERIFIED_SUCCESS` ; chaque refus
   déplace ZÉRO compteur.
3. **Scan STOP** sur le fichier de test ET sur la source de production F87 (n'importe/n'invoque jamais F88/F76/F89).

Fichiers ajoutés :
- `tests/unit/foundation-109-projection-to-continuation-proposal.test.mjs` — 3 tests, **3/3 PASS** ;
- `tests/integration/foundation-109-projection-to-continuation-proposal.test.mjs` — 2 tests, **2/2 PASS**.

## 9. Gardes d'architecture (Phase E)

**NO NEW GUARD.** Réutilisation de `14av` (surface interne F87 : seam F86-only, zéro exécution/LLM/planner, plancher
sémantique, PROPOSÉ≠ACCEPTÉ, pas de boucle/persistance, deps étroites, DTO zéro, NEW_CONTRACT=0) et `14bg` (lien
frontière F86→F87 : passe-intégrité VERBATIM, exigence d'intention explicite, jamais d'auto-appel F88, entrée canonique
unique, aucune route HTTP). Registre : 62 gardes, dernière `14bj`, prochaine libre `14bk`. Suite d'architecture : **62/62**.

## 10. Compilation et régression (Phase G)

- `tsc -b` : **exit 0**.
- Bande unitaire ciblée (F86/F87/F97/F98/F107/F108/F109 + arch) : **120/120/0** (+3).
- Bande d'intégration ciblée : **26 tests / 22 pass / 0 fail / 4 skip** (+2 pass).
- **Unitaire complète** : 1 726 tests / **1 723 pass** / 0 fail / 3 ignorés (vs F108 : +3 total / +3 pass).
- **Intégration complète** : 689 tests / **625 pass** / **5 échecs** / 59 ignorés (vs F108 : +2 total / +2 pass / échecs inchangés).

Les **5 échecs hérités** ont été réexaminés et reconfirmés comme préexistants, tous dus à l'indisponibilité d'Ollama sur
`localhost:11434` : `boot.test.mjs:15` (ECONNREFUSED ::1:11434 / 127.0.0.1:11434) et `foundation-45-ai.test.mjs:66/100/122/136`
(AI_UNAVAILABLE / OLLAMA_UNAVAILABLE, chemin réel piloté par la disponibilité). **0 nouveau échec.** Aucun fichier F109 dans la liste.
La suite complète n'est **pas** déclarée verte : les 5 échecs persistent.

## 11. Preuve d'exécution (Phase F)

`logs/p109_live_proof.json` — **P109_VERDICT = PASS**, borné à F86→F87, arrêt avant F88.

- chaîne réelle : `authorizeCandidate` (seam non-lié) → `executeAuthorizedExecution` (SUCCEEDED, vérifié) →
  `closeVerifiedExecutionOutcome` (VERIFIED_SUCCESS) → `consumeVerifiedExecutionOutcome` (projection admise) →
  `proposeContinuationFromOutcome` avec intention explicite → **PROPOSED_CONTINUATION**.
- passe-intégrité VERBATIM : `sourceOutcomeHash` = hash de l'outcome (non recalculé) ; `objectiveHash` non gouverné (nul/vide, branche seam).
- `PROPOSED ≠ ACCEPTED` : `proposalState=PROPOSED`, `accepted=false`, `executable=false`, `authorizing=false`.
- deltas de compteurs autour de l'appel explicite F87 : runs/executions/approvals/events/gateway **OBSERVED_ZERO** (0).
- plancher d'autonomie : sans intention → `NO_CONTINUATION` / `NO_CONTINUATION_INTENT`, aucune proposition.
- isolation tenant : principal étranger refusé (`admitted=false`).
- scan STOP sur la source F87 : propre (`stopClean=true`).

Classifications honnêtes : `OBSERVED_ZERO`, `STRUCTURALLY_PROVEN` (DTO zéro littéral), `BEHAVIORALLY_PROVEN` (compteurs
plats). Aucun compteur d'acceptation de continuation n'est instrumenté ; l'absence de F88 est donc prouvée par le scan
d'imports de la source + le garde d'entrée unique + les compteurs plats, **non** par un compteur fictif. Génération réelle
par LLM : `NOT_INSTRUMENTED` (cette frontière est ZÉRO-LLM ; l'indisponibilité d'Ollama lui est étrangère).

## 12. État Git

`GIT_AUDIT = BLOCKED` : dépôt présent mais **0 commit** (pas de HEAD), **0 fichier suivi**, **46 lignes non suivies**.
Aucun diff historique exploitable. Aucun commit fabriqué. La piste de traçabilité reste limitée (les fichiers ajoutés
dans des répertoires déjà non suivis se collapsent dans `git status --porcelain`).

## 13. Risques résiduels

- Aucun compteur dédié d'acceptation de continuation n'est instrumenté : la non-invocation de F88 repose sur des preuves
  structurelles (scan d'imports, garde d'entrée unique) et comportementales (compteurs plats), ce qui est suffisant pour
  cette frontière mais reste une limite d'instrumentation.
- La `ContinuationProposal` est locale et non persistée par conception ; sa persistance éventuelle est hors périmètre et
  reconstructible depuis l'outcome.

## 14. Verdict final

```
FOUNDATION-109
STATUS = COMPLETE
VERDICT = A
DECISION = REUSE (CAS 1)
FRONTIER = Projection F86 -> invocation explicite de F87 -> ContinuationProposal ou refus controle -> STOP
CANONICAL_AUTHORITY = proposeContinuationFromOutcome (services/api/src/continuation-proposal.ts), admissible uniquement via consumeVerifiedExecutionOutcome (F86)
PRODUCTION_FILES_CREATED = 0
PRODUCTION_FILES_MODIFIED = 0
TARGETED_UNIT_TESTS = 3/3 PASS
TARGETED_INTEGRATION_TESTS = 2/2 PASS
ARCHITECTURE_GUARD = NO NEW GUARD (reuses 14av + 14bg); arch 62/62
TSC_BUILD = exit 0
FULL_UNIT_REGRESSION = 1726 tests / 1723 pass / 0 fail / 3 skip (+3)
FULL_INTEGRATION_REGRESSION = 689 tests / 625 pass / 5 fail / 59 skip (+2 pass, fail unchanged)
INHERITED_FAILURES = 5 (boot:15 ECONNREFUSED :11434 ; foundation-45-ai:66/100/122/136 AI_UNAVAILABLE/OLLAMA_UNAVAILABLE) — reverified
NEW_FAILURES = 0
LIVE_PROOF = logs/p109_live_proof.json PASS (deltas 0, hash carried verbatim, PROPOSED!=ACCEPTED, stopClean)
REAL_MODEL_GENERATION = NOT_INSTRUMENTED (frontier ZERO-LLM)
GIT_AUDIT = BLOCKED (0 commit / 0 tracked / 46 untracked)
F88_ENGAGED = NO
F76_ENGAGED = NO
F89_ENGAGED = NO
PLANNER_ENGAGED = NO
EXECUTION_ENGAGED = NO
NEXT_FOUNDATION = FOUNDATION-110 NON ENGAGEE
STOP = YES
```

## 15. Point d'arrêt

Conformément à §15, la phase s'arrête **immédiatement après la proposition F87** (ou son refus contrôlé). F88, F76, F89,
le planificateur, F82, F83 et F84 ne sont pas engagés. FOUNDATION-110 n'est pas engagée. Une validation explicite est
requise avant toute phase suivante.
