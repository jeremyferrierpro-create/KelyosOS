# ARIA — Audit & Plan Directeur : Copilote d'Agence Web (Pipeline DWWM) & AGI Personnelle

**Méthode :** workflow `build-cycle` (Phase 0 — Cadrage / Audit), appliquée au code réel du dépôt.
**Date :** 2026-10-23 · **Périmètre :** `d:\ALL_JARVIS\aria` + corpus `D:\FORMATION\` (DWWM)
**Verdict synthétique :** ARIA est une **interface OS excellente et un prototype agentique crédible**, mais elle est aujourd'hui **à ~30 % d'un vrai copilote d'agence**. La piste `core-engine-neon-launcher_20261023` est marquée *Completed ✅* or **5 de ses 6 accepter-criteria ne sont que partiellement ou incorrectement réalisés** (preuves ci-dessous). Le passage à « 100 % fonctionnel / DWWM comme pipeline / effets réels » exige 6 nouvelles pistes phasées décrites dans ce rapport.

---

## 1. État des lieux — écarts entre ce qui est *déclaré* et le *code réel*

La piste core est donnée comme terminée (RGAA 81,6 %, OWASP, RGPD validés, 27/27 tests). Les tests passent bien (vérifié : **27 passed**). Mais les tests ne couvrent **ni** la persistance Neon de bout en bout, **ni** l'intégration DWWM→agents. L'audit de code révèle les écarts suivants.

| # | Constat (preuve) | Sévérité | AC concerné |
|---|---|---|---|
| F1 | **La source de vérité reste `localStorage`.** `useAria.ts` persiste `files/missions/memory` via zustand→`localStorage`. Neon n'est alimenté qu'en *fire-and-forget* (`fetch("/api/artifacts")`, L521-537) et **jamais relu** : aucun `GET /api/...` n'hydrate le store au chargement. Les `missions` et `projects` ne sont **jamais envoyés au serveur**. | 🔴 P0 | AC 3 |
| F2 | **Le pipeline DWWM n'est pas câblé aux agents.** `queryDwwmKnowledge` / `scanDwwmDirectory` ne sont appelés **que** dans `/api/dwwm` et les tests. La boucle de mission (`runMission`) n'interroge **jamais** le référentiel DWWM. Le scanner fait du **matching de noms de fichiers par mot-clé** — il ne lit **pas** le contenu des cours, exercices et évaluations de `D:\FORMATION\`. | 🔴 P0 | AC 4 |
| F3 | **Le launcher ne migre pas.** `checkDatabaseAndMigrations()` (launch.ts L95-107) **affiche** « Schéma Drizzle prêt » mais **n'exécute aucune** `drizzle-kit migrate` et **ne teste aucune connexion** réelle. AC 1 (« exécute les migrations automatiques », « valide la connexion Neon ») est **faux en pratique**. | 🔴 P0 | AC 1 |
| F4 | **Le runtime agentique est simulé, pas réel.** Le plan de mission vient de `planMission()` (heuristiques codées en dur), l'appel d'outils est **scripté par agent** (`if sage → search`, `if forge → runJs`), pas piloté par le modèle. Pas de vrai DAG/ReAct dynamique ni de function-calling. | 🟠 P1 | hors-scope assumé |
| F5 | **Bug de schéma + RAG absent.** Migration générée : `CREATE TABLE "dwwm_modules" ("150" varchar ...)` — la colonne `title` s'appelle littéralement **`"150"`** (faute de frappe `varchar("150")` au lieu de `varchar("title",{length:150})`). `tech-stack.md` revendique **pgvector** pour RAG/mémoire : **aucune** colonne `embedding`/extension vectorielle n'existe. | 🟠 P1 | AC 2 |
| F6 | **Gestion des clés API à moitié faite.** `useOS.ts` `partialize` met `apiKey: ""` : la clé n'est **pas persistée** (donc perdue à chaque rechargement, ressaisie obligatoire) et **pas chiffrée côté serveur** non plus (table `settings` prévue mais inutilisée pour ça). Le « chiffrer/isoler côté serveur » de AC 3/P1 est **nominal**. | 🟠 P1 | AC 3 |
| F7 | **Effets réels confinés au navigateur.** `runJs` = Web Worker, `runPython` = Pyodide/WASM. Aucun accès serveur au système de fichiers, pas de scaffolding, build, test ni déploiement réels → ARIA **ne peut pas produire un livrable d'agence sur disque**. | 🟠 P1 | produit |
| F8 | **Copilote business/personnel non entamé.** Pas de CRM, chiffrage, devis, facturation, planning client. Seul le persona `Ledger` existe. (Sort of scope de la piste core, mais **à créer**.) | 🟡 P2 | produit |

**Ce qui est solide (à conserver) :** shell OS React de grande qualité (fenêtres, dock, spotlight, voix, 10 apps) ; abstraction *Brain-agnostic* (sim/api/local WebLLM) propre et extensible ; vraie recherche web et vrais artefacts ; 27 tests Vitest verts ; ADRs et audits (RGAA/OWASP/RGPD) présents ; schéma Drizzle bien indexé.

---

## 2. Ce que « 100 % » veut dire (critères d'acceptation du programme)

- **100 % fonctionnel** : toute donnée métier (projet, mission, artefact, mémoire, réglages) est **écrite ET relue** depuis Neon ; le launcher prépare réellement l'environnement (migration + healthcheck) ; les agents produisent des **effets réels** (code exécuté, fichiers générés, livrables audités).
- **100 % utilisable** : expérience « un clic » fiable (`aria.bat`), démarrage à froid qui restaure l'état depuis Neon, persistance multi-appareils, secret management sans ressaisie.
- **Vraie AGI personnelle évolutive/scalable/modulable** : runtime agentique **piloté par le modèle** (planifier → appeler des outils → observer → itérer), **mémoire longue** (RAG vectoriel), **corps de compétences extensible** (registry de tools/skills plugin), capable d'apprendre du corpus DWWM et de l'étendre.
- **Copilote d'agence DWWM** : chaque étape du cycle projet (idée → spec → design → code front/back → tests → sécurité/accessibilité/RGPD → livraison) est **exécutée par ARIA en s'appuyant sur les cours/exercices/évaluations `D:\FORMATION\`** comme pipeline et référentiel de conformité.

---

## 3. Architecture cible

```
 idea ─► [Atlas/planner LLM] ─► DAG de sous-tâches étiquetées AT1/AT2 (DWWM)
                                   │
        RAG DWWM (pgvector) ◄──────┤  retrieval des cours/exercices/attendus
                                   ▼
   [Agents ReAct: Sage·Forge·Iris·Quill·Ledger·Echo]  ── tools réels ──►
        web_search · query_dwmm · exec(server sandbox) · write_file(workspace)
        scaffold · run_tests · a11y_scan(RGAA) · sec_scan(OWASP) · rgpd_scan · deploy
                                   │
                        events ─► agent_logs (Neon) ─► UI replay + dashboard
                                   │
              artefacts (specs, code, tests, audits, devis, facture) ─► Neon + Files
```

Principes : **read-through persistence** (Neon = source de vérité, `localStorage` = cache), **function-calling** natif sur toutes les brains, **outillage DWWM comme 1ᵉʳ citoyen** (les agents *doivent* requêter le référentiel), **effets serveur sandbox** pour produire de vrais livrables, **registry de skills** pour la modularité.

---

## 4. Plan directeur — 6 pistes (Tracks) phasées

> Ordonnancement recommandé : **P0 → P1 → P2** (les effets réels et le DWCM pipeline dépendent d'abord d'une persistance et d'un runtime solides). Chaque piste = une track Conductor avec spec/plan/audits, validée par les 3 PAUSE du build-cycle.

### 🅰️ Track A — « Persistance vraie » (P0) — *corrige F1, F3, F6*
- **A1** Hydratation read-through : au boot, `GET /api/projects|missions|artifacts` peuple le store ; `localStorage` devient un cache offline.
- **A2** Sync complète et fiable : `useAria` envoie **projects + missions + artifacts** (avec `projectId`/`missionId` aujourd'hui absents) ; file d'attente offline + rejeu ; liens d'intégrité FK.
- **A3** Launcher réel : exécuter `drizzle-kit migrate`, **test de connexion** (requête `SELECT 1`), échec explicite si `DATABASE_URL` invalide ; séparation d'**environnements Neon** (dev / prod).
- **A4** Secrets : clé API stockée **chiffrée** côté serveur (table `settings`, `isEncrypted`), plus de ressaisie ; proxy `/api/chat` lit la clé serveur.

### 🅱️ Track B — « Runtime agentique réel » (P0/P1) — *corrige F4*
- **B1** Remplacer `planMission()` codé en dur par **planification LLM** → DAG typé avec dépendances, streamé.
- **B2** Boucle **ReAct + function-calling** : chaque agent choisit ses outils via schémas JSON ; fallback simulé conservé si pas de brain.
- **B3** **Journaliser** les events dans `agent_logs` (Neon) → replay de mission + observabilité.
- **B4** Streaming réel depuis les brains (API + local), annulation/timeout, gestion d'erreurs.

### 🅲 Track C — « DWWM = Pipeline d'agence » (P1) — *corrige F2, F5* ⭐ *cœur de la demande*
- **C1** **Ingestion de contenu** : lire le vrai corpus `D:\FORMATION\` (MODULES/{html_css, JAVASCRIPT, PHP, SQL, DOCKER, GIT, CAHIER DES CHARGES, CNIL_RGPD, PROJET FIL ROUGE…}, `Evaluations/`, `DP/competences_apprises/`) → chunking → **embeddings pgvector** (table `knowledge_items`).
- **C2** **Outil `query_dwmm`** exposé à *tous* les agents (retrieval sémantique des cours/attendus/critères) injecté dans leurs prompts.
- **C3** **Cartographie compétence ↔ tâche** : les 11 compétences canoniques (AT1-C1..C5, AT2-C1..C5, MET-C1) deviennent des **gabarits de sous-tâches** ; Atlas planifie un projet *à travers* les activités-types DWWM.
- **C4** **Livrables types par activité** : maquette + intégration (AT1), BDD/MLD + API + auth (AT2), cahier des charges/chiffrage (MET) — générés et **auto-audités** contre les critères DWWM.
- **C5** **Corriger le bug `"150"`** (colonne `title`) + régénérer la migration ; activer l'extension `vector`.

### 🅳 Track D — « Effets réels / Dev Harness » (P1) — *corrige F7*
- **D1** Exécution **serveur sandbox** (container/worker isolé) pour Node/Python — séparer du sandbox navigateur.
- **D2** **Outils de production** : `scaffold_project`, `write_file` (workspace réel), `run_tests`, `build`, `deploy` (adapteurs Vercel/Neon) → ARIA produit un livrable vérifiable.
- **D3** **Scans intégrés au pipeline** : RGAA (`rgaa`), OWASP (`sec_scan`), RGPD (`rgpd_scan`) exécutés comme étapes Echo → artefacts d'audit.

### 🅴 Track E — « Copilote Business & Personnel » (P2) — *corrige F8*
- **E1** Modèles Neon : `clients`, `quotes`/`devis`, `invoices`, `time_entries`, `tasks`.
- **E2** Agents métier : chiffrage (Ledger + gabarits DWWM), génération de devis/facture, relances, CRM léger.
- **E3** **Mémoire long-terme personnelle** (RAG sur notes/historique) → assistant personnel évolutif ; app Notes branchée sur Neon.

### 🅵 Track F — « Scalable & Modulable » (P2)
- **F1** **Registry de tools/skills** (plugin) : ajouter une capacité sans toucher au runtime ; activer le vault de skills `keep.txt`.
- **F2** **Multi-projets** isolés, workspaces, quotas.
- **F3** Config par environnement, feature-flags brains, observabilité/coût tokens.

---

## 5. Mapping build-cycle ↔ pipeline agence DWWM

| Phase build-cycle | Rôle ARIA | Compétence DWWM | Artefact produit |
|---|---|---|---|
| 0 Cadrage | Atlas + Quill | MET-C1 | Spec + brief validés |
| 1 Conception | Iris + Forge + Sage (`query_dwmm`) | AT1-C2, AT2-C1 | Arch, MCD/MLD, design system |
| 2 Planification | Atlas (DAG étiqueté AT1/AT2) | MET-C1 | Track Conductor |
| 3 Implémentation | Forge/Iris/Quill + tools réels | AT1-C3/C4, AT2-C2/C3/C4 | Code + tests (exécutés) |
| 4 Scans (RGAA/Sécu/RGPD) | Echo + scanners (Track D) | AT1-C5, AT2-C5 | Audits + PAUSE humaine |
| 5 Livraison | Outils deploy (Track D) | AT2-C3 | Livrable + doc + facturation (E) |

---

## 6. Estimation, séquence & risques

- **Séquence :** A (socle) → C (pipeline DWWM) → B (runtime) → D (effets) → E (business) → F (modularité). A et C sont les **prérequis** de toute la promesse « agence ».
- **Effort indicatif :** A ≈ 1 semaine · C ≈ 2 semaines · B ≈ 2 semaines · D ≈ 2 semaines · E ≈ 1–2 semaines · F ≈ ongoing. (ordres de grandeur, à affiner par track).
- **Risques / points d'attention :**
  - **RGPD** : `projects.clientName` + mémoire personnelle = données sensibles → registre, chiffrement, durées de conservation (la piste core a un rgpd-audit mais la réalité serveur doit suivre).
  - **Sécurité effets réels** : l'exécution serveur de code généré est la surface d'attaque n°1 → isolation stricte, sans secrets d'env, quotas (cf. `security-audit.md`).
  - **Coût/latence** : function-calling multi-agents = tokens ; prévoir fallback local/simulé et cache.
  - **Qualité d'ingestion DWWM** : formats hétérogènes (pdf/docx/html) → pipeline d'extraction robuste requis pour que le RAG serve vraiment.

---

## 7. Actions immédiates « quick wins » (semaine 1)

1. Corriger `varchar("150")` → `varchar("title",{ length: 150 })` + régénérer la migration (F5).
2. Dans le launcher : appeler réellement `drizzle-kit migrate` + `SELECT 1` de healthcheck (F3).
3. Hydrater le store au boot via `GET /api/artifacts|missions|projects` (F1, le plus visible).
4. Envoyer `projectId`/`missionId` dans le POST `/api/artifacts` (F1).
5. Exposer `query_dwmm` comme **vrai outil** dans `runMission` et l'injecter aux prompts agents (F2 — débloque la promesse DWWM).

---

## 8. Conclusion honnête sur « 100 % / vraie AGI »

Le socle (UI, abstraction brain, tools, Neon, tests) est **réel et de bonne qualité** ; la promesse « copilote d'agence bout-en-bout guidé par DWWM » est **architecturalement tracée mais non implémentée** : persistance de vérité, runtime piloté par modèle, ingestion/ RAG du corpus DWWM, effets serveurs et modules business sont à construire (Tracks A–F). Le terme « AGI » doit se comprendre comme **« copilote agentique personnel évolutif »** (planification + outils + mémoire + compétences extensibles), objectif atteignable par itérations — pas comme une intelligence générale autonome. En suivant les 6 pistes dans l'ordre, ARIA devient **utilisable de bout en bout sur de vrais projets DWWM**.

*Prochaine étape suggérée : ouvrir la **Track A** via `conductor-new-track` (spec + plan phasé), puis valider les 3 PAUSE (RGAA / sécurité / RGPD) du build-cycle avant merge.*
