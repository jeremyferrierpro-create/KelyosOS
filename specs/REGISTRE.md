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
| Notes | À spécifier via /speckit.specify avant tout plan/tâches (FR-004) ; aucun contenu anticipé ; passera Type feature-sdd à la création de specs/002-… (R5). |
