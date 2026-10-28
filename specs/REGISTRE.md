# Registre des phases — Kelyos
<!-- source de vérité : specs/REGISTRE.md ; gouvernance : .specify/memory/constitution.md v1.0.0 -->

## Règle d'admission 17+

À compter de la phase 17, toute unité de travail DOIT être créée comme
feature Spec Kit (FR-004 : /speckit.specify → plan → tasks → implement) puis
liée à ce registre avant /speckit.plan. Cycle de vie : À spécifier →
Spécifié → Planifié → En cours → Livré (rétrogradation BLOCKED si porte de
qualité manquante — data-model.md de la feature 001).

**Légende des statuts (échelle VII)** : PROVEN (preuve exécutée nommable) ·
CONTRACT-PROVEN (artefact contractuel présent, exécution non revécue) ·
BLOCKED (bloqué délibérément) · NOT_PROVEN (faute de preuve vérifiable).
Les nuances (« Terminée », « Done »…) vivent dans Notes, jamais dans Statut.

## Index

| id | alias principaux | type | statut | feature |
|----|------------------|------|--------|---------|
| P001-phase-0-audit | PHASE_0_AUDIT | phase-doc | CONTRACT-PROVEN | — |
| P002-phase-1-foundation | PHASE_1 | phase-doc | CONTRACT-PROVEN | — |
| P003-phase-2-operator-core | PHASE_2 | phase-doc | CONTRACT-PROVEN | — |
| P004-phase-3-execution-engine | PHASE_3 | phase-doc | CONTRACT-PROVEN | — |
| P005-phase-4-governed-cockpit | PHASE_4 | phase-doc | CONTRACT-PROVEN | — |
| P006-phase-4-step-a-audit | PHASE_4_AUDIT | phase-doc | CONTRACT-PROVEN | — |
| P007-phase-4-step-b-decision | PHASE_4_DECISION | phase-doc | CONTRACT-PROVEN | — |
| P008-auth-design | AUTH_DESIGN | phase-doc | CONTRACT-PROVEN | — |
| P009-phase-4f-consolidation | PHASE_4F | phase-doc | CONTRACT-PROVEN | — |
| P010-phase-4g-final | PHASE_4G | phase-doc | CONTRACT-PROVEN | — |
| P011-phase-4h-final | PHASE_4H | phase-doc | CONTRACT-PROVEN | — |
| P012-phase-4i-final | PHASE_4I | phase-doc | CONTRACT-PROVEN | — |
| P013-phase-4j-final | PHASE_4J | phase-doc | CONTRACT-PROVEN | — |
| P014-phase-4k-final | PHASE_4K | phase-doc | CONTRACT-PROVEN | — |
| P015-phase-4l-report | PHASE_4L | phase-doc | CONTRACT-PROVEN | — |
| P016-phase-4m | PHASE_4M | phase-doc | CONTRACT-PROVEN | — |
| P017-core-engine-neon-launcher | track core-engine-neon-launcher_20261023 | track | CONTRACT-PROVEN | — |
| P018-neon-persistence-full | track neon-persistence-full_20261023 | track | CONTRACT-PROVEN | — |
| P019-rag-dwwm-pgvector | track rag-dwwm-pgvector_20261023 | track | CONTRACT-PROVEN | — |
| P020-lot-5 | LOT 5 | lot | NOT_PROVEN | — |
| P021-lot-6 | LOT 6 | lot | NOT_PROVEN | — |
| P022-lot-7-orchestrateur-gouverne | LOT 7 | lot | CONTRACT-PROVEN | — |
| P023-lot-8 | LOT 8 | lot | NOT_PROVEN | — |
| P024-lot-9 | LOT 9 | lot | NOT_PROVEN | — |
| P025-lot-10 | LOT 10 | lot | NOT_PROVEN | — |
| P026-lot-11 | LOT 11 | lot | NOT_PROVEN | — |
| P027-lot-12 | LOT 12 | lot | NOT_PROVEN | — |
| P028-lot-13-fiabilite-async | LOT 13 | lot | PROVEN | — |
| P029-lot-14-porte-deploiement | LOT 14 | lot | BLOCKED | — |
| P030-lot-15-journal-async | LOT 15 | lot | PROVEN | — |
| P031-lot-16-journal-integration-dashboard | LOT 16 | lot | PROVEN | specs/001 (post-livraison) |
| P032-phase-17-a-specifier | Phase 17 | lot | NOT_PROVEN | — |
| P033-lot-17-fiabilite-moteur | LOT 17 | feature-sdd | PROVEN | specs/002-lot-17-fiabilite |
| P034-lot-18-integration-operator-core | LOT 18–19 · specs/003 | feature-sdd | PROVEN | specs/003-integration-operator-core |
| P035-phase-moteur-07-workflow-persistent | PHASE MOTEUR 07 · specs/004 | feature-sdd | PROVEN | specs/004-workflow-persistent-operator |
| P036-consolidation-catalogue-lot-21 | LOT 21 · ADR-0003 | phase-doc | CONTRACT-PROVEN | — (unité documentaire/structurelle, sans /speckit.plan) |
| P037-integration-frontend-catalogue-lot-22 | LOT 22 · intégration frontend catalogue | lot | PROVEN-LIVE | — (raccordement UX aux contrats runtime/gouvernés existants, sans /speckit.plan ; **E2E Playwright validé LOT 23/P038**, défaut skills 404 découvert + corrigé) |
| P038-validation-e2e-lot-22-decision-code-lot-23 | LOT 23 · validation E2E + décision mode Code | lot | PROVEN-LIVE | — (validation navigateur des parcours LOT 22 + correction d'un défaut réel + décision §8 bascule ; sans /speckit.plan) |
| P039-assainissement-routage-catalogue-lot-24 | LOT 24 · assainissement routage + verrouillage contrats API | lot | PROVEN-LIVE | — (maintenance ciblée : suppression branche morte skills + contrats route testés ; sans /speckit.plan) |
| P040-authentification-reelle-production | LOT 25 · 26 · 30–34 · AUTH_DESIGN · specs/005 | feature-sdd | CONTRACT-PROVEN | specs/005-real-production-auth — **spec clarifiée (3 marqueurs levés, session 2026-10-27), A/B/B4-bis/R8 RATIFIÉS par le propriétaire (LOT 34), `plan.md` + `research.md`/`data-model.md`/`quickstart.md`/`contracts/` + `tasks.md` (`/speckit.tasks` exécuté LOT 34, 55 tâches) produits ; B5 `NOT_PROVEN` ; auth NON implémentée — `/speckit.implement` non lancé (gated portes V + B5)** |

## Équivalences (FR-008)

| alias | → id registre | note |
|-------|---------------|------|
| PHASE_1 / PHASE_2 / PHASE_3 | P002 / P003 / P004 | sujets recoupés par la track P018 (persistance Neon de bout en bout) |
| commit a905d22 (feat launcher) | P017 | scripts/launch.ts + kelyos.bat livrés sous la track core-engine |
| commit c5aef28 (feat dwwm) | P019 | scanner + index de connaissances ; divergence de statut signalée (voir Notes P019) |
| commit ba77600 | P028 / P030 / P031 (+ contenus P022–P027) | batch LOT 7–16 : 325 fichiers ; preuves unitaires rattachées par fichiers de test nommés |
| commit 675d1c8 | régie par P031→chaîne SDD | constitution v1.0.0 (artefact de gouvernance, pas une unité de travail) |
| drizzle/0004_orchestrated_missions.sql | P022 | persistance missions orchestrées (ère LOT 7) |
| drizzle/0009_executor_id.sql | P028 | identification exécuteur (LOT 13) |
| drizzle/0010_mission_steps_journal.sql | P030 | journal d'étapes (LOT 15) |

## Entrées

### P001-phase-0-audit — Phase 0 : audit de réconciliation (lecture seule)
| champ | valeur |
|-------|--------|
| Alias | PHASE_0_AUDIT |
| Type | phase-doc |
| Statut | CONTRACT-PROVEN |
| Sources | `KELYOS_PHASE_0_AUDIT.md` |
| Portes | n/a (audit de lecture seule, aucun code livré) |
| Feature | — |
| Notes | Audit initial non destructif du dépôt ; méthode réutilisée comme protocole de lecture obligatoire ultérieur. |

### P002-phase-1-foundation — Phase 1 : fondation technique et frontière de sécurité
| champ | valeur |
|-------|--------|
| Alias | PHASE_1 |
| Type | phase-doc |
| Statut | CONTRACT-PROVEN |
| Sources | `KELYOS_PHASE_1.md` |
| Portes | n/a (rapport de phase d'époque) |
| Feature | — |
| Notes | Fondation technique ; frontière de sécurité posée (validateurs, stockage artifacts). |

### P003-phase-2-operator-core — Phase 2 : Operator Core et cycle de vie des missions
| champ | valeur |
|-------|--------|
| Alias | PHASE_2 |
| Type | phase-doc |
| Statut | CONTRACT-PROVEN |
| Sources | `KELYOS_PHASE_2.md` , `drizzle/0002_kernel_foundation.sql` |
| Portes | n/a |
| Feature | — |
| Notes | Cycle de vie des missions kernel ; migrations fondation corrélées. |

### P004-phase-3-execution-engine — Phase 3 : premier moteur d'exécution réel
| champ | valeur |
|-------|--------|
| Alias | PHASE_3 |
| Type | phase-doc |
| Statut | CONTRACT-PROVEN |
| Sources | `KELYOS_PHASE_3_EXECUTION.md` , `src/lib/realEngine.ts` |
| Portes | n/a |
| Feature | — |
| Notes | Effets réels en mode simulé encadré (ADR-0002) ; moteur d'exécution initial. |

### P005-phase-4-governed-cockpit — Phase 4 : cockpit gouverné (session démo, BFF, exécution réelle)
| champ | valeur |
|-------|--------|
| Alias | PHASE_4 |
| Type | phase-doc |
| Statut | CONTRACT-PROVEN |
| Sources | `KELYOS_PHASE_4.md` , `src/app/api/cockpit/missions/route.ts` |
| Portes | n/a |
| Feature | — |
| Notes | Séparation cockpit/kernel ; patrons runGuarded/resolveAuth/requireScope. |

### P006-phase-4-step-a-audit — Phase 4 · Étape A : audit & réconciliation non destructive
| champ | valeur |
|-------|--------|
| Alias | PHASE_4_AUDIT |
| Type | phase-doc |
| Statut | CONTRACT-PROVEN |
| Sources | `KELYOS_PHASE_4_AUDIT.md` |
| Portes | n/a |
| Feature | — |
| Notes | Audit de périmètre phase 4 avant décision d'identité. |

### P007-phase-4-step-b-decision — Phase 4 · Étape B : décision identité / session (arrêt obligatoire)
| champ | valeur |
|-------|--------|
| Alias | PHASE_4_DECISION |
| Type | phase-doc |
| Statut | CONTRACT-PROVEN |
| Sources | `KELYOS_PHASE_4_DECISION.md` , `KELYOS_AUTH_DESIGN.md` |
| Portes | n/a |
| Feature | — |
| Notes | Arrêt obligatoire documenté sur l'ambiguïté modèle — précédent pour la règle LOT 14/deployment. |

### P008-auth-design — Conception de l'authentification utilisateur réelle
| champ | valeur |
|-------|--------|
| Alias | AUTH_DESIGN |
| Type | phase-doc |
| Statut | CONTRACT-PROVEN |
| Sources | `KELYOS_AUTH_DESIGN.md` |
| Portes | n/a |
| Feature | — |
| Notes | Design d'auth réelle ; bloque le périmètre auth tant que non implémenté (convention auth blockage). |

### P009-phase-4f-consolidation — Phase 4F : rapport de consolidation
| champ | valeur |
|-------|--------|
| Alias | PHASE_4F |
| Type | phase-doc |
| Statut | CONTRACT-PROVEN |
| Sources | `KELYOS_PHASE_4F.md` |
| Portes | n/a |
| Feature | — |

### P010-phase-4g-final — Phase 4G : rapport final
| champ | valeur |
|-------|--------|
| Alias | PHASE_4G |
| Type | phase-doc |
| Statut | CONTRACT-PROVEN |
| Sources | `KELYOS_PHASE_4G.md` |
| Portes | n/a |
| Feature | — |

### P011-phase-4h-final — Phase 4H : rapport final
| champ | valeur |
|-------|--------|
| Alias | PHASE_4H |
| Type | phase-doc |
| Statut | CONTRACT-PROVEN |
| Sources | `KELYOS_PHASE_4H.md` |
| Portes | n/a |
| Feature | — |

### P012-phase-4i-final — Phase 4I : rapport final
| champ | valeur |
|-------|--------|
| Alias | PHASE_4I |
| Type | phase-doc |
| Statut | CONTRACT-PROVEN |
| Sources | `KELYOS_PHASE_4I.md` |
| Portes | n/a |
| Feature | — |

### P013-phase-4j-final — Phase 4J : rapport final
| champ | valeur |
|-------|--------|
| Alias | PHASE_4J |
| Type | phase-doc |
| Statut | CONTRACT-PROVEN |
| Sources | `KELYOS_PHASE_4J.md` |
| Portes | n/a |
| Feature | — |

### P014-phase-4k-final — Phase 4K : rapport final
| champ | valeur |
|-------|--------|
| Alias | PHASE_4K |
| Type | phase-doc |
| Statut | CONTRACT-PROVEN |
| Sources | `KELYOS_PHASE_4K.md` , `next.config.ts` |
| Portes | n/a |
| Feature | — |
| Notes | Renforcement headers de sécurité transport (commit c200b43 ultérieur sur la même ligne). |

### P015-phase-4l-report — Phase 4L : rapport
| champ | valeur |
|-------|--------|
| Alias | PHASE_4L |
| Type | phase-doc |
| Statut | CONTRACT-PROVEN |
| Sources | `KELYOS_PHASE_4L.md` |
| Portes | n/a |
| Feature | — |

### P016-phase-4m — Phase 4M
| champ | valeur |
|-------|--------|
| Alias | PHASE_4M |
| Type | phase-doc |
| Statut | CONTRACT-PROVEN |
| Sources | `KELYOS_PHASE_4M.md` |
| Portes | n/a |
| Feature | — |

### P017-core-engine-neon-launcher — Track : Core Engine, Neon DB & Unified Launcher
| champ | valeur |
|-------|--------|
| Alias | core-engine-neon-launcher_20261023 |
| Type | track |
| Statut | CONTRACT-PROVEN |
| Sources | `archive/conductor/tracks/core-engine-neon-launcher_20261023/index.md` , `scripts/launch.ts` , `kelyos.bat` |
| Portes | n/a (track 2026-10-23, antérieure au faisceau LOT 13–16) |
| Feature | — |
| Notes | Track cochée [x] dans la registry archivée ; launcher unifié livré (commit a905d22). Audits rgaa/rgpd/security joints dans le dossier de track. |

### P018-neon-persistence-full — Track : Persistance Neon de bout en bout
| champ | valeur |
|-------|--------|
| Alias | neon-persistence-full_20261023 |
| Type | track |
| Statut | CONTRACT-PROVEN |
| Sources | `archive/conductor/tracks/neon-persistence-full_20261023/index.md` , `drizzle/0000_init.sql` , `drizzle/0001_cool_johnny_blaze.sql` |
| Portes | n/a |
| Feature | — |
| Notes | Track cochée [x] ; read-through, S3 objet, secrets AC-6 chiffrés — validée à l'époque contre Neon réel (rapport de track). |

### P019-rag-dwwm-pgvector — Track : RAG DWWM — corpus de cours comme mémoire vivante (pgvector)
| champ | valeur |
|-------|--------|
| Alias | rag-dwwm-pgvector_20261023 |
| Type | track |
| Statut | CONTRACT-PROVEN |
| Sources | `archive/conductor/tracks/rag-dwwm-pgvector_20261023/index.md` , `src/lib/dwwm/scanner.ts` , `scripts/verify-pgvector.ts` |
| Portes | n/a |
| Feature | — |
| Notes | DIVERGENCE : case non cochée [ ] dans archive/conductor/tracks.md alors que le code est livré (commit c5aef28 feat dwwm, scanner + API de requête). Rétrogradation en PROVEN seulement après relue de la divergence (politique D4). |

### P020-lot-5 — LOT 5 (périmètre non reconsolidé)
| champ | valeur |
|-------|--------|
| Alias | LOT 5 |
| Type | lot |
| Statut | NOT_PROVEN |
| Sources | `archive/conductor/index.md` |
| Portes | non |
| Feature | — |
| Notes | Unité de session antérieure à la reprise de contexte ; spec unitaire non archivée, preuve unitaire à relier si l'opérateur la fournit. |

### P021-lot-6 — LOT 6 (périmètre non reconsolidé)
| champ | valeur |
|-------|--------|
| Alias | LOT 6 |
| Type | lot |
| Statut | NOT_PROVEN |
| Sources | `archive/conductor/index.md` |
| Portes | non |
| Feature | — |
| Notes | Idem P020. |

### P022-lot-7-orchestrateur-gouverne — LOT 7 : orchestrateur multi-étapes gouverné
| champ | valeur |
|-------|--------|
| Alias | LOT 7 |
| Type | lot |
| Statut | CONTRACT-PROVEN |
| Sources | `drizzle/0004_orchestrated_missions.sql` , `src/app/api/cockpit/missions/orchestrated/route.ts` |
| Portes | n/a (attributs unitaires fondus dans le batch ba77600) |
| Feature | — |
| Notes | Orchestration multi-étapes gouvernée (kernel orchestré) ; preuve unitaire = schéma + routes orchestrées présents et testés in fine par le faisceau 13–16. |

### P023-lot-8 — LOT 8 (périmètre non reconsolidé)
| champ | valeur |
|-------|--------|
| Alias | LOT 8 |
| Type | lot |
| Statut | NOT_PROVEN |
| Sources | `archive/conductor/index.md` |
| Portes | non |
| Feature | — |
| Notes | Contenu connu par mémoire de session seulement ; preuve à relier. |

### P024-lot-9 — LOT 9 (périmètre non reconsolidé)
| champ | valeur |
|-------|--------|
| Alias | LOT 9 |
| Type | lot |
| Statut | NOT_PROVEN |
| Sources | `archive/conductor/index.md` |
| Portes | non |
| Feature | — |

### P025-lot-10 — LOT 10 (périmètre non reconsolidé — campagne sécurité transport)
| champ | valeur |
|-------|--------|
| Alias | LOT 10 |
| Type | lot |
| Statut | NOT_PROVEN |
| Sources | `scripts/tls-client-4j.mjs` , `scripts/tls-server-4j.mjs` |
| Portes | non |
| Feature | — |
| Notes | Les scripts TLS existent (preuves plausibles) mais l'attribution unitaire LOT 10 n'est pas établie nommément ; à relier. |

### P026-lot-11 — LOT 11 (périmètre non reconsolidé)
| champ | valeur |
|-------|--------|
| Alias | LOT 11 |
| Type | lot |
| Statut | NOT_PROVEN |
| Sources | `archive/conductor/index.md` |
| Portes | non |
| Feature | — |

### P027-lot-12 — LOT 12 (périmètre non reconsolidé — API tenant/kernel)
| champ | valeur |
|-------|--------|
| Alias | LOT 12 |
| Type | lot |
| Statut | NOT_PROVEN |
| Sources | `archive/conductor/index.md` |
| Portes | non |
| Feature | — |

### P028-lot-13-fiabilite-async — LOT 13 : exécution async fiable, réconciliation atomique, identification exécuteur
| champ | valeur |
|-------|--------|
| Alias | LOT 13 |
| Type | lot |
| Statut | PROVEN |
| Sources | `drizzle/0009_executor_id.sql` , `src/lib/kernel/orchestrated-store.ts` , `scripts/race-atomicity.mjs` , `src/lib/kernel/reliability.test.ts` |
| Portes | tsc:oui(0) vitest:oui(355) playwright:oui(20) atomicite:oui(7/7) build:oui(EXIT 0) |
| Feature | — |
| Notes | EXECUTOR_ID + claim atomique + seuil 5 min ; batch ba77600. |

### P029-lot-14-porte-deploiement — LOT 14 : porte de déploiement (résolution C)
| champ | valeur |
|-------|--------|
| Alias | LOT 14 |
| Type | lot |
| Statut | BLOCKED |
| Sources | `KELYOS_PHASE_4_DECISION.md` , `.github/workflows/deploy-pages.yml` |
| Portes | non (aucune implémentation délibérée) |
| Feature | — |
| Notes | Résolution C : ambiguïté de modèle de déploiement → blocage explicite ; aucun déploiement tant que non tranché (constitution VII). Le workflow deploy-pages.yml est en contradiction avec le backend persistant (finding audit 2026-10-26) — à solder par une future feature. |

### P030-lot-15-journal-async — LOT 15 : journal d'étapes côté async
| champ | valeur |
|-------|--------|
| Alias | LOT 15 |
| Type | lot |
| Statut | PROVEN |
| Sources | `drizzle/0010_mission_steps_journal.sql` , `src/lib/kernel/step-journal.ts` , `src/lib/kernel/orchestrated-integration.test.ts` |
| Portes | tsc:oui(0) vitest:oui(355) playwright:oui(20) atomicite:oui(7/7) build:oui(EXIT 0) |
| Feature | — |
| Notes | Hooks onStepStart/onStepComplete ; transitions atomiques du journal ; batch ba77600. |

### P031-lot-16-journal-integration-dashboard — LOT 16 : journal — intégration complète & visibilité Dashboard
| champ | valeur |
|-------|--------|
| Alias | LOT 16 |
| Type | lot |
| Statut | PROVEN |
| Sources | `src/lib/kernel/step-journal.ts` , `src/app/api/cockpit/missions/orchestrated/route.ts` , `src/components/apps/Dashboard.tsx` , `src/lib/kernel/step-journal-lot16.test.ts` , `e2e/journal-steps.spec.ts` , `scripts/journal-crash-recovery.mjs` , `src/instrumentation.ts` |
| Portes | tsc:oui(0) vitest:oui(355/22 fichiers) playwright:oui(20) atomicite:oui(7/7) build:oui(EXIT 0) + crash-recovery:oui(10/10) |
| Feature | — |
| Notes | Chemin sync + async unifiés (buildJournalHooks), API lecture tenant-scoped, vue assainie, reprise après crash automatisée. Route steps: src/app/api/cockpit/missions/orchestrated/[id]/steps/route.ts (cité sans backticks : crochets non compatibles git-pathspec). |

### P032-phase-17-a-specifier — Phase 17 (à spécifier)
| champ | valeur |
|-------|--------|
| Alias | Phase 17 |
| Type | lot |
| Statut | NOT_PROVEN |
| Sources | `specs/001-migration-registre-des/spec.md` |
| Portes | non |
| Feature | — |
| Notes | Émancipée : la phase 17 est ouverte comme feature Spec Kit 002 (LOT 17, voir P033). Cette entrée reste l'emplacement historique de la règle d'admission. |

### P033-lot-17-fiabilite-moteur — LOT 17 : fiabilité opérationnelle du moteur de missions
| champ | valeur |
|-------|--------|
| Alias | LOT 17 · specs/002 |
| Type | feature-sdd |
| Statut | PROVEN |
| Sources | `src/lib/kernel/state-machine.ts` , `src/lib/kernel/state-machine.rules.test.ts` , `src/lib/kernel/asyncutil.ts` , `src/lib/kernel/orchestrator.ts` , `src/lib/kernel/orchestrated-store.ts` , `src/lib/kernel/step-journal.ts` , `src/lib/kernel/lot17-reliability.test.ts` , `src/instrumentation.ts` , `e2e/lot17-cancel-timeout.spec.ts` , `scripts/race-atomicity.mjs` , `scripts/journal-crash-recovery.mjs` , `scripts/reconcile-incoherence-real.ts` |
| Portes | tsc:oui(0) vitest:oui(406/26 fichiers, SIMULÉ mémoire) playwright:oui(24, serveur réel+Neon) atomicite:oui(9/9, Neon RÉEL) crash-recovery:oui(12/12, Neon RÉEL) reconcile-real:oui(11/11, Neon RÉEL) build:oui(EXIT 0) |
| Feature | specs/002-lot-17-fiabilite |
| Notes | Autorité de transition unique (state-machine) ; état journal `uncertain` + verdicts moteur CANCELLED/UNCERTAIN ; `withTimeoutTracked` distingue échec/annulation démontrés vs issue inconnue ; `tool.timeoutMs` borné au dispatch ; garde `incomplete_report` (FR-004/SM6) + compteur `lateWritesRejected` ; réconciliation conservatrice mission↔journal. LOT 18 §1 : l'item auparavant NOT_PROVEN (`reconcileIncoherentMissions` non observé sur Neon) est passé **PROVEN** — `scripts/reconcile-incoherence-real.ts` exécute la VRAIE fonction sur Neon (11 PASS : terminal+étapes ouvertes→uncertain/blocked, succeeded préservé, running-all-terminal→blocked `journal_mismatch`, cancel→cancelled, idempotence 2ᵉ passe=0, écriture tardive `already_terminal`+compteur, nettoyage borné aux 4 lignes de test). Aucune migration DDL (varchar 20 accueil `uncertain`, PROVEN sur Neon T8), aucune dépendance nouvelle, aucun retry auto. AUCUN commit (principe VII). |

### P034-lot-18-integration-operator-core — LOT 18–19 : clôture réconciliation LOT 17 + trajectoire KelyOS + intégration Operator Core pilotée depuis le cockpit
| champ | valeur |
|-------|--------|
| Alias | LOT 18–19 · specs/003 |
| Type | feature-sdd |
| Statut | PROVEN (clôturée LOT 19) |
| Sources | `docs/PLAN-ET-REGISTRE-MOTEURS-KELYOS.md` , `scripts/reconcile-incoherence-real.ts` , `specs/003-integration-operator-core/{spec,plan,tasks}.md` , `src/lib/cockpitClient.ts` , `src/lib/orchestratedView.ts` , `src/lib/orchestratedView.test.ts` , `src/store/useKelyos.ts` , `src/store/useKelyos.orchestrated.test.ts` , `src/components/apps/Agents.tsx` , `src/lib/types.ts` , `e2e/lot18-operator-core.spec.ts` |
| Portes | LOT 19 (clôture) : tsc:oui(0) · vitest:oui(411/26 fichiers, couche SIMULÉE) · playwright:oui(29/29 dont 5 nouveaux LOT19, SERVEUR RÉEL loopback + Neon RÉEL) · next build:oui(EXIT 0). LOT 18 : reconcile-real:oui(11/11, Neon RÉEL). |
| Feature | specs/003-integration-operator-core |
| Notes | §1 : preuve RÉELLE `reconcileIncoherentMissions` sur Neon (clôture du NOT_PROVEN LOT 17) — **PROVEN**. §2/§3 : plan directeur retrouvé + registre des 28 moteurs. §4 : moteur sélectionné = **Operator Core (#1)**. Tranches T001–T005 (LOT 18) : alignement client `uncertain`, couche de vue pure `orchestratedView`, action store `runGovernedOrchestrated`. T006 (LOT 19) : UI cockpit — bouton « Orchestré » (`orchestrated-launch`), bouton « Annuler » (`orchestrated-cancel`, absent si mission terminale/non remote), bannière d'issue d'annulation `aria-live` reflétant l'issue RÉELLE du kernel (acceptée/refusée + code), garde anti double-soumission dans le store, flag `orchestrated` ; `runMission`/simEngine intacts (ADR-0001). T007 (LOT 19) : `e2e/lot18-operator-core.spec.ts` exécuté sur serveur réel + Neon — 5/5 scénarios PROUVÉS : A mission gouvernée créée par le cockpit (vrai id kernel, plan read-only 2×system.info, journal d'étapes réel rendu, statut affiché == statut persisté, exactement 1 mission créée) ; B annulation transmise au backend avec issue réelle reflétée + invariant d'honnêteté (non-succès jamais rendu comme succès) ; C échec de transport → « échec réel », aucune sortie simulée substituée ; D 401 fail-closed + 404 sans fuite d'existence ; E mission terminale → garde UI + 409 conflict backend. Déviation assumée : le verdict `cancelled` en vol n'est pas forcé (course plan démo rapide vs clic, races LOT 17 déjà PROVEN par E16/E17) — ce qui est prouvé ici c'est que l'issue réelle, quelle qu'elle soit, est fidèlement rendue. Nettoyage strictement borné aux UUID de test collectés (missions + steps). Operator Core cockpit = **PROVEN**, feature 003 **clôturée**. AUCUN commit. |

### P035-phase-moteur-07-workflow-persistent — PHASE MOTEUR 07 : Workflow / Persistent Operator — reprise contrôlée de missions gouvernées
| champ | valeur |
|-------|--------|
| Alias | PHASE MOTEUR 07 · specs/004 |
| Type | feature-sdd |
| Statut | PROVEN (clôturée LOT 20) — moteur #7 `workflow-persistent` PROVEN-LIVE dans le catalogue |
| Sources | `docs/PLAN-ET-REGISTRE-MOTEURS-KELYOS.md` §5 (nomenclature 28 phases) , `KELYOS_PHASE_0_AUDIT.md` §E #7 , `src/lib/catalogue/engines.ts` (`workflow-persistent`) , `specs/004-workflow-persistent-operator/{spec,plan,tasks}.md` , `drizzle/0011_workflow_continuity.sql` + `scripts/apply-0011.mjs` (appliqué sur Neon, hash `edfbe03e1cef`) , `src/lib/kernel/continuation{,-service}.test.ts` , `src/lib/kernel/orchestrated-store.ts` (lineage + stampConversation) , `src/app/api/cockpit/missions/orchestrated/[id]/continuation/route.ts` , `src/lib/cockpitClient.ts` , `src/store/useKelyos.ts` + `useKelyos.continuation.test.ts` , `src/components/apps/Agents.tsx` , `e2e/lot20-continuation.spec.ts` |
| Portes | LOT 20 (clôture) : tsc:oui(0) · vitest:oui(442/29 fichiers, couche SIMULÉE) · playwright:oui(**5/5 SERVEUR RÉEL loopback:3777 + Neon RÉEL**, e2e/lot20-continuation) · next build:oui(EXIT 0). Migration 0011 réellement appliquée + colonnes vérifiées. |
| Feature | specs/004-workflow-persistent-operator |
| Notes | **Sélection par dépendances documentées** (non par ordre ni facilité de test) : dépendance unique #1 Operator Core passée PROVEN-LIVE (LOT 19) ; blocage §E initial « Postgres de durabilité actif » levé de fait (Neon actif, éprouvé LOT 7–15–16/17) ; #7 est lui-même bloquant amont de #8 Proactive et #27 Notification. Périmètre : chaîne proposition→acceptation de reprise (calculée uniquement depuis mission + journal persistés), filiation `parent_mission_id`/`conversation_id` additive (migration 0011), AUCUNE relance automatique (gouvernance LOT 13/17), aucune nouvelle machine à états (SM1), moteur simulé intact (ADR-0001). Phases BLOCKED non retenues : 03/08/10/11/18/19/20/22/27 (D6/D7 non tranchées — exigent un arbitrage du décideur, pas une hypothèse). **Clôture LOT 20** : chaîne proposition→acceptation livrée et prouvée en réel (reprise = mission enfant via le même submit gouverné, idempotence `continuation:<parent>`, overrides opérateur seuls corrections admises, lignée 0011 relue en base). Restreint : pas de reprise in-memory d'un run en cours, pas d'éditeur d'overrides dans l'UI cockpit (API seule), pas d'API de lecture par conversation — points limitants consignés dans `engines.ts`, à intégrer dans une phase ultérieure si les dépendances le justifient. Prochaine phase déblocable recommandée (§5) : 24 (reconstruction d'audit UI), puis 02/09. |

### P036-consolidation-catalogue-lot-21 — LOT 21 : consolidation du catalogue (moteurs 29–60, skills `.qoder`, critères frontend, phasage)
| champ | valeur |
|-------|--------|
| Alias | LOT 21 · ADR-0003 · MISSION CONSOLIDATION CATALOGUE |
| Type | phase-doc (documentaire + structurelle ; **sans /speckit.plan** : aucune capacité logicielle nouvelle spécifiée — la règle FR-004 d'admission feature s'applique avant /speckit.plan, et la prochaine phase d'implémentation (24) naîtra en feature 005) |
| Statut | CONTRACT-PROVEN (vérifications exécutées ; aucune capacité déclarée opérationnelle) |
| Sources | `docs/adr/0003-catalogue-consolide-moteurs-skills.md` (décisions D-CAT-1..4) , `docs/PLAN-ET-REGISTRE-MOTEURS-KELYOS.md` §2 (lignes #1/#7 actualisées), §4, §5 (07 clôturée), **§6 matrice 29–60** (32 candidats : 0 moteur autonome, 15 CAPACITÉ, 6 SKILL, 2 FRONTEND, 1 SERVICE PARTAGÉ, 3 DOUBLON, 4 candidats différés), **§7 critères d'intégration frontend** (10 points évalués sur la voie orchestrée ; écarts consignés : `/api/runtime/engines` et `/api/runtime/catalogue/skills` sans consommateur UI) , `src/lib/catalogue/engines.ts` (28 historiques conservés, renumérotation INTERDITE et non faite) , `src/lib/catalogue/validate.ts` (contrôle 5b de symétrie engineRefs⇔skillRefs, WARNING `ASYMMETRIC_REF`) , `src/lib/catalogue/types.ts` (type de l'issue) , `src/lib/catalogue/skills.ts` (en-tête : `.qoder/skills` ≡ `.agent/skills`, statut ressources de développement non fiables) , `scripts/verify-skill-inventory.mjs` (contrôle étendu : miroir `.qoder/skills` inclus) |
| Portes | tsc:oui(0) · vitest:oui(**443/29 fichiers**, +1 test symétrie ; catalogue.test.ts seul : 52/52) · verify-skill-inventory:oui(EXIT 0, 37=37=37, qoderDiff vide) · eslint fichiers modifiés:préexistant uniquement (3 erreurs `any` + 2 warnings dans du code antérieur à LOT 21, non touché — règle VI additive) · playwright:non relancé (aucun changement de comportement runtime des routes ; échelle VII : ne pas redéclarer PROVEN-LIVE ce qui ne court pas — les preuves LOT 19/20 restent celles des moteurs #1/#7) |
| Feature | — (unité documentaire ; la prochaine feature sera specs/005 = PHASE MOTEUR 24) |
| Notes | Périmètre : inspection complète avant modification (git 42 entrées préservées, AUCUN commit) ; catalogue runtime gardé strictement à 28 (aucune ligne 29–60 ajoutée — pas de moteurs fictifs, ADR-0003 D-CAT-1) ; skills réellement trouvés : 37 (`.agent/skills` = `.qoder/skills`, 33 dans keep.txt) ; modèle gouverné des skills borné en 9 étapes avec **étape 7 (journalisation d'utilisation) explicitement NON IMPLÉMENTÉE / NOT_PROVEN** ; critères frontend définis ET évalués (écart vérifié : écrans moteur/skills absents → travaux consignés phases 24/12) ; symétrie des relations moteur↔skill réparée dans les données (20 asymétries trouvées par audit → 0) et encodée comme contrôle runtime. 28 moteurs historiques : identifiants, numéros 1–28, responsabilités et dépendances **inchangés**. |

### P037-integration-frontend-catalogue-lot-22 — LOT 22 : intégration fonctionnelle des moteurs/skills dans le cockpit EXISTANT, sans refonte
| champ | valeur |
|-------|--------|
| Alias | LOT 22 · intégration frontend catalogue |
| Type | lot (raccordement UX aux contrats runtime/gouvernés déjà livrés ; **sans /speckit.plan** — aucune capacité logicielle nouvelle spécifiée, intégration dans des apps existantes) |
| Statut | PROVEN-LIVE — livré LOT 22 en CONTRACT-PROVEN/UNIT-PASSED, puis **validé en navigation réelle par LOT 23 (P038)** : Playwright 12/12 contre le backend RÉEL (Next dev + Neon), parcours Moteurs/Skills et voie gouvernée JS exécutés pour de vrai. L'E2E a **révélé un défaut réel invisible en unit** (les tests LOT 22 mockaient `fetch`) : `/api/runtime/catalogue/skills` renvoyait 404 (chemin imbriqué non routé par l'App Router, `case` mort dans le `switch` de `catalogue/route.ts`) — corrigé en LOT 23. La voie gouvernée de Code.tsx réutilise le contrat mission PROVEN-LIVE (LOT 19/20) et son câblage UI est désormais PROVEN-LIVE (J1 succès réel, J2 erreur réelle, J3 Python BLOCKED, J4 401). |
| Sources | `src/lib/catalogueClient.ts` (nouveau — fetch + assainissement + filtres purs, browser-safe) , `src/components/apps/CatalogueSection.tsx` (nouveau — intégré DANS le Dashboard, pas d'app/nav nouvelle) , `src/lib/kernel/catalogue-bridge.ts` (extension **additive** de `EngineStatusSummary` : description/responsibilities/dependencies/limitations) , `src/components/apps/Dashboard.tsx` (`<CatalogueSection />` après `<OrchestratedSection />`) , `src/components/apps/Code.tsx` (voie gouvernée JS « Run (gouverné) », Python gouverné BLOCKED, voie locale préservée) , `src/store/useKelyos.ts` (`runGovernedCode` + `GovernedCodeOutcome` + `interpretCodeResult`) , `src/lib/catalogueClient.test.ts` (19 tests) , `src/store/useKelyos.code.test.ts` (6 tests) , `src/lib/catalogue/catalogue.test.ts` (+2 tests : champs display getEngineSummaries ; aucun legacyNumber > 28) |
| Portes | tsc:oui(0) · vitest:oui(**470/31 fichiers**, +27 tests / +2 fichiers vs LOT 21 ; couche SIMULÉE mémoire) · eslint:ciblé(0 sur les 9 fichiers LOT 22 ; les 3 erreurs `any` + 1 warning `backEngines` signalées restent du code LOT 2/préexistant non touché — règle VI additive) · verify-skill-inventory:oui(EXIT 0, 37=37=37, qoderDiff vide) · playwright:**non relancé par LOT 22** (parcours UI NOT_PROVEN-LIVE à la livraison ; on ne redéclare pas PROVEN-LIVE ce qui ne court pas — échelle VII). **Relancé et VERT par LOT 23/P038 : 12/12 contre backend réel → parcours désormais PROVEN-LIVE.** |
| Feature | — (raccordement UX ; règle d'admission FR-004 non déclenchée : aucune feature nouvelle spécifiée) |
| Notes | **Principe directeur respecté** : le cockpit existant est enrichi « dedans », jamais reconstruit autour des moteurs. Aucun nouvel écran de monitoring, aucune entrée de navigation nouvelle, layout/routes/contracts/interactions préexistants intacts. Matrice d'intégration produite AVANT tout changement frontend (§5 de la demande). Portée limitée sélectionnée : (A) consultation catalogue → **Case B** ajouté au Dashboard existant (« System Dashboard / live view », précédent `OrchestratedSection` LOT 7) ; (B) Code.tsx → **Case A** la voix gouvernée existe déjà (mission PROVEN-LIVE), on y raccorde une action JS optionnelle sans arracher le sandbox navigateur. D-CAT-1 respecté : candidats 29–60 JAMAIS présentés comme moteurs runtime (caption explicite + test). D-CAT-2 respecté : skills = ressources de développement, aucun droit propre, jamais exécutés par cette vue, étape 7 non revendiquée. SÉCURITÉ : la route skills renvoie `path`/`scripts`/`provenance` → le sanitizer `toSkillView` NE les copie PAS et la vue ne les rend JAMAIS (prouvé par test : JSON de SkillView sans `.agent/skills`, `/home/user`, chemins ni scripts). Honnêteté : 3 verdicts gouvernés distincts (succès / erreur runtime / refus) séparés du résultat local ; Python gouverné explicitement BLOCKED (outil `code.execute` JS-only), non simulé. Inspection avant modification : HEAD 587effd, 48 entrées LOT 21 préservées, AUCUN commit/push/reset/deploy (principe VII + §13). |

### P038-validation-e2e-lot-22-decision-code-lot-23 — LOT 23 : validation E2E Playwright des intégrations LOT 22 + décision sur le mode d'exécution de Code.tsx
| champ | valeur |
|-------|--------|
| Alias | LOT 23 · validation E2E + décision mode Code |
| Type | lot (validation navigateur + correction ciblée d'un défaut réel + décision documentée ; **sans /speckit.plan** — aucune capacité nouvelle, vérification bout-en-bout de LOT 22) |
| Statut | **PROVEN-LIVE** — les 12 scenarios Playwright (C1–C8 catalogue, J1–J4 gouverné) sont passés contre le backend RÉEL (Next dev :3777 + Neon, session démo KELYOS_DEMO_ENABLED=1). Décision §8 = **BASCULE REFUSÉE — PRÉREQUIS NON SATISFAITS** (la voie gouvernée exige une session démo fail-closed hors production, non disponible pour un utilisateur final ; basculer par défaut régresserait l'exécution pour tous et casserait Python → cf. section Décision). |
| Sources | `src/app/api/runtime/catalogue/skills/route.ts` (**nouveau** — corrige la 404 : chemin imbriqué réellement routé, payload assaini via `toSkillView` = défense en profondeur à la frontière réseau) , `src/app/api/runtime/catalogue/skills/route.test.ts` (**nouveau** — 2 tests de régression : endpoint résout 200 + aucun `path`/`scripts`/`provenance` ne fuit ; verrou node contre le retour de la 404) , `e2e/lot23-catalogue-code.spec.ts` (**nouveau** — 12 tests C1–C8/J1–J4, backend réel, séparation explicite preuves réseau vs interceptions) , `src/components/apps/CatalogueSection.tsx` (ajouts **additifs** data-testid : catalogue-section/engine-status-caption/skill-status-caption/engine-card/skill-card, zéro changement visuel) , `src/components/apps/Code.tsx` (ajout **additif** data-testid `code-console` sur le conteneur de sortie) |
| Portes | tsc:oui(0) · vitest:oui(**472/32 fichiers** = 470 LOT 22 + 2 régression skills route) · eslint:ciblé(0 erreur sur les 5 fichiers LOT 23 ; 1 warning `_context` non utilisé dans le helper openCockpit — paramètre volontairement préfixé `_`, convention « inutilisé », non bloquant `eslint` sans `--max-warnings`) · verify-skill-inventory:non relancé (aucune modification de l'inventaire ; 37 inchangé) · playwright:**OUI, 12/12 VERT** contre `http://localhost:3777` (backend réel + Neon + session démo). Preuves sans interception : C1/C5 (GET engines/skills 200 réels), C6 (frontière API + DOM sans fuite), J1 (succès gouverné : marqueur console + `42` valeur d'achèvement + id de mission rendus depuis le serveur), J2 (throw serveur réel → verdict erreur, aucun faux succès), J3 (Python gouverné disabled), J4 (POST mission sans session → 401). C8 = interception d'une 500 pour tester la robustesse front → **explicitement NON preuve backend**. |
| Feature | — (validation/correction ; règle d'admission FR-004 non déclenchée : aucune feature nouvelle spécifiée) |
| Défauts | **D-1 (réel, corrigé)** : `/api/runtime/catalogue/skills` → 404 sur le serveur vivant. Cause racine : l'App Router ne route PAS un chemin imbriqué via un unique `route.ts` ; le `case "skills"` du `switch(segment)` dans `catalogue/route.ts` est du **code mort**. Les tests unitaires LOT 22 mockaient `fetch` → incapables de le voir. Correction minimale : ajout de la vraie route `skills/route.ts` (sanitizer `toSkillView`, défense en profondeur) + verrou unitaire de régression. Le `switch` trompeur de `catalogue/route.ts` est laissé en place (hors périmètre minimal) mais documenté comme non fonctionnel pour les sous-chemins. **D-2 (auteur de test, corrigé)** : J1 utilisait `return 21 * 2;` au niveau supérieur → SyntaxError dans `vm.Script.runInContext` (le noyau renvoie la valeur d'achèvement de la dernière EXPRESSION, contrairement à la voie locale qui enveloppe en Function). Corrigé en `console.log(marker); 21 * 2;` — assertion renforcée, pas affaiblie. |
| Décision (§8) | **BASCULE REFUSÉE — PRÉREQUIS NON SATISFAITS.** Les critères d'exécution réelle sont pourtant satisfaits (J1 nominal PROVEN-LIVE, session/scope/gouvernance vérifiés J1+J4, erreurs/refus couverts J2+J4, résultats = réponses réelles, non-régression C2 verte). MAIS le critère « aucune régression significative de Code » **échoue pour un passage par défaut** : la voie gouvernée dépend d'une session démo mintée uniquement si `KELYOS_DEMO_ENABLED==="1"` et `NODE_ENV!=="production"` (`/api/session` fail-closed 403 sinon, `config.demoEnabled()`). Rendre gouverné le bouton par défaut casserait l'exécution pour tout utilisateur non authentifié/production (401 à la création de mission) et régresserait Python (aucune voie serveur → BLOCKED). Neutraliser cette garde pour passer vert est INTERDIT (§6/§12). La voie gouvernée JS reste donc un **opt-in explicite** (bouton « Run (gouverné) », état LOT 22 validé), le mode local restant le défaut universel. Réversible, non destructif. |
| Limites persistantes | (a) L'E2E gouverné suppose un serveur de dev avec `KELYOS_DEMO_ENABLED=1` ; le serveur d'origine de l'utilisateur (:3000) a été **arrêté avec consentement** et n'a pas été relancé (Next 16 : un seul `next dev` par dossier). (b) Aucun test de production par défaut gouverné (impossible : la session démo est volontairement fail-closed hors dev). (c) `switch(segment)` de `catalogue/route.ts` reste du code mort pour les sous-chemins (nettoyage non fait, hors périmètre). (d) verify-skill-inventory non relancé (inventaire intouché). |
| Notes | Principe directeur respecté : validation et correction ciblée, PAS de refonte du cockpit ni nouvelle architecture. Aucune route/permission/contrat élargi pour passer vert ; les assertions sont renforcées (J1) ou inchangées. data-testid purement additifs (aucun impact visuel, aucun `ul li`/`.font-mono` générique figé). Échelle VII appliquée : rien de déclaré PROVEN-LIVE sans exécution réelle ; C8 étiqueté non-backend ; Python jamais inféré depuis JS. Inspection avant modification : HEAD 587effd, **62 entrées non commitées** préservées, AUCUN commit/push/rebase/reset/deploy (§12). |

### P039-assainissement-routage-catalogue-lot-24 — LOT 24 : assainissement du routage catalogue et verrouillage des contrats API
| champ | valeur |
|-------|--------|
| Alias | LOT 24 · assainissement routage + verrouillage contrats API |
| Type | lot (unité de maintenance ciblée ; **sans /speckit.plan** — aucune capacité nouvelle, suppression d'ambiguïté de routage + verrous contractuels) |
| Statut | **PROVEN-LIVE** — correction locale vérifiée au navigateur contre le backend RÉEL : le spec E2E LOT 23 rejoué à l'identique sur le serveur `:3777` (hot-reload du correctif) → **12/12 VERT**, parcours catalogue (C1–C8) et exécution gouvernée optionnelle (J1–J4) intacts. Contrat des routes verrouillé par 12 tests unitaires/contrat (node) verts ; suite complète **482/34**, tsc **0**, eslint **0**. |
| Diagnostic | Confirmé : `catalogue/route.ts` n'est atteignable que pour le chemin EXACT `/api/runtime/catalogue` (App Router ne route pas un sous-chemin via un `route.ts` parent) ; `segment = pathname.split("/").pop()` y vaut toujours `"catalogue"` → **branch `default` (rapport de couverture)** uniquement. Les cas `engines`/`skills`/`crossref`/`validate` sont donc **inaccessibles**. La branche `skills` était de surcroît **redondante ET non assainie** (elle renvoyait `SKILLS` brut, avec `path`/`scripts`/`provenance`) alors qu'une route dédiée vivante `catalogue/skills/route.ts` (payload via `toSkillView`) est l'unique source de vérité → ambiguïté de routage + fuite latente. Grep : **0 consommateur HTTP** du chemin nu ni des sous-branches mortes. |
| Sources | `src/app/api/runtime/catalogue/route.ts` (modification : suppression **uniquement** de `case "skills"` morte + import `SKILLS` devenu inutile + docstring corrigée ; `default`/couverture et behaviour existants conservés ; branches `engines`/`crossref`/`validate` laissées en place, mortes mais sans route concurrente ni fuite de champs sensibles → observation hors périmètre explicite §4) , `src/app/api/runtime/catalogue/skills/route.ts` (INCHANGÉ — route dédiée préservée) , `src/app/api/runtime/catalogue/skills/route.test.ts` (extension : +2 tests — alignement count=37 sur l'inventaire, contrat « seule GET exposée ») , `src/app/api/runtime/engines/route.test.ts` (**nouveau** — 5 tests : frontière HTTP `/api/runtime/engines`, 200 non-auth, 28 moteurs, schéma compatible, statuts non surélevés (enum), aucune fuite `path`/`scripts`/`provenance`/`secret`, seule GET exposée) , `src/app/api/runtime/catalogue/route.test.ts` (**nouveau** — 3 tests : `/api/runtime/catalogue`→couverture 28/37, un pathname `.../skills` ne renvoie PLUS de liste brute mais retombe sur `default` sans fuite, seule GET exposée) |
| Portes | tsc:oui(0) · vitest:oui(**482/34 fichiers** = 472 LOT 23 + 10 tests LOT 24 : 5 engines route + 3 catalogue route + 2 skills) · eslint:ciblé(0 sur les 5 fichiers LOT 24 : route.ts modifié + 3 fichiers de test + skills route inchangé) · verify-skill-inventory:non relancé (inventaire intouché — 37 confirmé par le nouveau test `count`) · playwright:**OUI, 12/12 VERT** contre `http://localhost:3777` RÉEL (backend réutilisé, **aucun serveur arrêté ni démarré ici** — le process démo LOT 23 était encore vivant, PID 22056 ; hot-reload du correctif vérifié). Live probe : `/api/runtime/catalogue/skills`→200 count=37 assaini, `/api/runtime/catalogue`→200 (couverture), `/api/runtime/engines`→200. |
| Feature | — (maintenance ; règle d'admission FR-004 non déclenchée : aucune feature nouvelle spécifiée) |
| Décision (§8) | Clôture de la limite (c) du LOT 23/P038 (« `switch(segment)`… code mort… nettoyage non fait ») **pour la branche skills uniquement**, là où l'ambiguïté était réelle (route concurrente + fuite potentielle). Les branches `engines`/`crossref`/`validate` restent mortes mais **sans route concurrente ni exposition de champs sensibles** : leur suppression élargirait le périmètre au-delà de §4 (« supprimer uniquement la branche morte skills ») et touche au « comportement des routes réellement desservies » défendu par §2 → **volontairement NON touchées, documentées**. Aucune bascule du mode gouverné (décision LOT 23 « REFUSÉE » conservée intégralement), aucun déblocage Python, aucun élargissement d'authentification/scope/gouvernance. |
| Limites persistantes | (a) Les branches `engines`/`crossref`/`validate` de `catalogue/route.ts` restent du code inatteignable (hors périmètre LOT 24, documenté). (b) La docstring de ce fichier continue d'annoncer `/api/runtime/catalogue/engines` (également non routé) — laissée pour ne pas élargir le changement ; la note LOT 24 en en-tête explicite la règle de routage réelle. (c) Le serveur démo `:3777` reste le seul lancé (originaire LOT 23) ; `:3000` de l'utilisateur demeure arrêté. (d) Les tests unitaires route utilisent la branche non-authenticifiée de `/api/runtime/engines` (fail-closed avant DB) — la branche authentifiée (scopes) reste prouvée en E2E, pas en unit node. |
| Notes | Critère de sortie atteint : routage sans ambiguïté inutile (source de vérité skills unique), contrats catalogue couverts par des tests pertinents à la frontière HTTP, sanitisation active (prouvée en unit + E2E C6 + probe live), tests verts, 62→65 entrées préexistantes préservées, **AUCUN commit/push/reset/rebase/deploy**. Principe : correction minimale, preuves reproductibles, zéro régression, zéro extension de périmètre. HEAD `587effd` conservé. |

### P040-authentification-reelle-production — Authentification réelle de production (spécifiée LOT 26 · clarifiée LOT 31 · arbitrée/design LOT 30–33 · planifiée LOT 33 · ratifiée + décomposée LOT 34)
| champ | valeur |
|-------|--------|
| Alias | LOT 25 · LOT 26 · AUTH_DESIGN · specs/005 |
| Type | feature-sdd (née via `/speckit.specify` LOT 26 · `/speckit.clarify` LOT 31 · `/speckit.plan` LOT 33 · **`/speckit.tasks` LOT 34 → `tasks.md`** ; `/speckit.analyze`/`implement` **non lancés** — `implement` gated portes V + B5 prouvé) |
| Statut | **CONTRACT-PROVEN** (artefacts contractuels présents — spec **clarifiée** + checklist + **plan + recherche + modèle de données + quickstart + contrats + `tasks.md`** écrits ; **aucune capacité déclarée opérationnelle** — échelle VII : l'authentification de production reste NOT_PROVEN/ABSENTE, seul le parcours démo est prouvé ; **B5 `NOT_PROVEN`** ; `/speckit.tasks` **fait (LOT 34)**, `/speckit.analyze`/`implement` **non lancés**) |
| Sources | `specs/005-real-production-auth/spec.md` (5 user stories, FR-001..FR-024, SC-001..SC-008, couches de test séparées ; **clarifiée session 2026-10-27 : 3 marqueurs `[NEEDS CLARIFICATION]` levés** → B1 locale / B2 tenant unique / B4 cycle de vie ; A/B/B4-bis enregistrés comme décisions de conception LOT 33) , `specs/005-real-production-auth/plan.md` + `research.md` + `data-model.md` + `quickstart.md` + `contracts/` (**nouveaux — LOT 33 `/speckit.plan`**) , `specs/005-real-production-auth/checklists/requirements.md` (item « no NEEDS CLARIFICATION » **désormais coché** — marqueurs levés par décision propriétaire, non par déduction) , `KELYOS_AUTH_DESIGN.md` (conception amont P008, non implémentée) , `docs/adr/0001`,`0002` , diagnostic LOT 25 , `specs/005-real-production-auth/tasks.md` (**nouveau — LOT 34 `/speckit.tasks`** : 55 tâches, 8 phases, organisé par US1..US5, MVP=US1, tests obligatoires, gate B5 en T054) |
| Portes | **N/A — spécification puis plan, aucun code applicatif touché.** Aucun `tsc`/`vitest`/`playwright`/`build` relancé (aucune modification runtime) ; les suites LOT 24 (482/34) restent la référence. Le plan ajoute des **jalons de portes** (V) à exécuter lors de l'implémentation future, pas maintenant. |
| Feature | specs/005-real-production-auth |
| Décision | **Propriétaire (acquis, LOT 30)** : B1 **locale** · B2 **tenant unique multi-utilisateurs** · B4 auto-inscription + récupération + désactivation + révocation globale + Argon2id + limitation compte/IP + mdp ≥12 + contrôle fuites + messagerie acceptée · B6 **préparation additive autorisée** (non appliquée). **Architecture (LOT 33 conception → RATIFIÉ par le propriétaire LOT 34, 2026-10-27 « JE valide »)** : A = **visibilité intra-tenant mixte A3 à moindre privilège (défaut = refus)** ; B = **rôle minimal sans `tool:execute`/admin, bootstrap admin non public, garde du dernier admin, anti-auto-élévation** ; B4-bis = **vérification e-mail obligatoire avant activation métier** ; R8 = **TTL session réelle ≈ 8 h / absolue 30 j / glissant** (distinct du clamp démo). **B5 = `NOT_PROVEN`** (infra/topologie/secrets non prouvés — bloque l'activation prod). **B3** résolu par les principes en vigueur. **Décisions moteur (LOT 34, hors feature 005)** : **D6 = inférence LOCALE via Ollama** (`ollama list` : `qwen3:1.7b` génération + `nomic-embed-text` embeddings — débloque RAG #22/planner #3/local LLM #19) ; **D7 = accord** pour spécifier Proactive #8 / Mail #18 / Notification #27 ; **D2 = re-homing CRM/ERP/Production/Workspace** approuvé (→ inventaire visibilité A3 T049). |
| Notes | Origine : diagnostic LOT 25 (constat : seul le parcours démo existe ; pas de vérification de credential ; port d'identité en lecture seule ; pas de table credentials/mapping ; noyau d'autorisation/HMAC/HttpOnly/scopes/gouvernance **réutilisables** ; auth prod NON opérationnelle). La spec **spécifie sans imposer d'architecture** dépendante de décisions non prises ; réutilisation explicite du cycle session + `resolveAuth`/`requireScope`/`executeMission` comme **contraintes**, pas comme implémentation. **Conformité §2 LOT 26** : AUCUN commit/push/reset/rebase/deploy ; cockpit/Dock/nav intacts ; mode gouverné non basculé ; Python non débloqué ; aucune dépendance ni table ni migration créée ; `auth.ts`/`session.ts`/`store.ts`/`cookies.ts`/`config.ts`/`execution.ts` **non modifiés** ; `.env` jamais lu ni recopié ; 65 entrées préexistantes préservées. **Note d'identifiant** : `005` était *recommandé* (non créé) pour PHASE MOTEUR 24 dans les notes P036/P037 ; LOT 26 §5 demandant l'ID disponible, `005` (next sequential, aucune collision de répertoire) est employé pour l'auth ; moteur 24 glissera à `006`. **Réconciliation LOT 33** : cette entrée décrivait encore l'état pré-clarification (bloquants ouverts, 3 marqueurs) alors que la spec était déjà clarifiée (divergence signalée par le LOT 32) ; elle est mise en cohérence ici — **spécification clarifiée / décisions de conception / plan** désormais distingués de l'**implémentation future** (non faite). `/speckit.plan` **exécuté** (LOT 33) ; `/speckit.tasks`/`analyze`/`implement` **non lancés**. HEAD `587effd` conservé ; aucune dépendance/migration/code touché ; `.env` jamais lu. |
