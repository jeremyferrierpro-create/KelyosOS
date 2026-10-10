# STATE-02 — AUDIT FORENSIQUE, CONTRADICTOIRE ET DE RÉCONCILIATION DE STATE-01

> **Phase:** `STATE-02` · **Nature:** READ-ONLY / FORENSIC / **contradictory audit of `STATE-01`** · **CODE_CHANGE = 0 strictement**
> **Date:** 2026-10-05 · **Objet audité :** `docs/architecture/FOUNDATION-STATE-01-REPORT.md` + `kelyos_vnext_state_01.json`.
> **Question centrale :** « STATE-01 est-il une représentation **fiable, traçable et suffisamment complète** de l'écart entre projet initial / évolution réelle / état technique actuel / travail restant ? »
> **Méthode :** chaque affirmation majeure de STATE-01 a été **re-vérifiée contre le code actuel** (et non contre les rapports), via commandes strictement non mutatives (`ls`, `Get-Content`, `Select-String`/grep, `git` read-only). Aucun fichier source/test/config/rapport/skill/Git/base n'a été modifié. Deux seuls artefacts produits : ce `.md` + `kelyos_vnext_state_02.json`.

---

## 1. Executive Summary

STATE-01 est **globalement fiable**. Sa thèse centrale est **confirmée par le code** : il existe bien **deux arbres déconnectés** (produit legacy `OS2/` = repo git **actif** ; vNext racine = **non-git**, fondation gouvernée) ; l'épine d'exécution est bien **mono-autorité** ; **deux verticales réelles (PROJECT, DOCUMENT)** parcourent bien la chaîne complète `HTTP → IR → validation → governance → approval → Artifact → Renderer → serving → ExecutionProof` et sont servies par le serveur `node:http` unique sur le port **4101** ; `execution-spine.ts` est bien une **abstraction générique réellement justifiée** (capability-free, IO-free, une seule porte, garde `14ah` la prouvant, les deux consommatrices l'appellent) ; PostgreSQL durable est bien **BLOCKED à la demande** ; les autres plans IR sont bien **contract-only** ; les **34 guards** (14a→14ah) existent.

Cependant l'audit contradictoire relève **cinq corrections/omissions** qui empêchent le verdict A :

1. **SUR-interprétation comptable** — STATE-01 (prose) dit « ~9 plans IR CONTRACT-ONLY » alors que son propre JSON liste 6. Le nombre **correct** de plans de **capacité** sans consommatrice runtime **servie** est **6** (design, graph, voice, business, knowledge, loop) ; PROJECT + DOCUMENT sont les deux seuls câblés. Incohérence interne prose/JSON.
2. **SOUS-description de la surface runtime** — STATE-01 ne répertorie pas la large surface **gouvernée réellement servie** : `/api/orchestration/run` (F10), `/api/application/execute` (F05), `/api/intent`, `/api/tools`, `/api/runs` (+events/cancel), `/api/ai/{demand,models,infer,state}`, `/vnext/governor/{state,request}`. L'orchestration déterministe, l'exécution applicative et le routage d'intention sont **runtime-servis**, pas « contract-only ». STATE-01 les a fondus dans « governed AI inference ».
3. **Sur-interprétation de `loop`** — STATE-01 qualifie la development loop de « PARTIAL (contract-executed) ». En réalité `runGovernedDevelopmentLoop` n'est **appelée par aucune route ni consommatrice externe** ; seul `developmentLoopStages()` (un getter de vocabulaire) est lu par le HUD. Le bridge est **library-only, non servi** → statut = CONTRACT-ONLY (pas runtime).
4. **Cadre « blockers » relâché** — STATE-01 annonce « 6 BLOCKERS ». Re-classés (§14) : **0 blocker DUR**. PG = limitation **environnementale** (soft) ; modèle resident = limitation environnementale ; React@4150 = **décision d'architecture** (non-bloquant) ; live skill registration = **non bloquant** (agent-env) ; absence git vNext = **non bloquant** (observabilité) ; Agent absent = **choix de périmètre** (F54), non-bloquant.
5. **Recommandation à réordonner** — « PostgreSQL durable d'abord » est un **gate de preuve environnemental**, pas le travail architecturalement le plus scarce. STATE-01 dit lui-même « PG = externe/non-archi ». Le vrai besoin de **preuve** est une **2ᵉ famille de domaine** (verticale data/business-shaped) et/ou l'**Agent** ; PG se règle par re-provisionnement + relance de gardes existants. Verdict §23 : **PARTIALLY VALIDATED**.

Omission sécurité à signaler (§15) : `pool.ts` **ne configure pas explicitement TLS/ssl/channel-binding** — il délègue à la chaîne de connexion. Non revendiqué par STATE-01, donc pas une erreur, mais une **zone non couverte** → UNKNOWN.

**Verdict STATE-02 : `B — STATE-01 CONFIRMED WITH CORRECTIONS`.**

---

## 2. Audit Method

Ordre imposé §3 respecté : (1) STATE-01 → (2) structure réelle → (3) `.qoder/rules` → (4) `qoder-plugins/` → (5) doc actuelle → (6) doc historique → (7) rapports FOUNDATION → (8) contrats/archi → (9) code runtime → (10) tests/guards → (11) Git → (12) rapprochement. Principe §2 : `IMPLEMENTED≠PROVEN`, `CONTRACT-PROVEN≠runtime`, intention≠fonctionnalité, rapport≠preuve absolue. Chaque claim est re-testé dans le **code**, pas dans les rapports, dès que c'est observable.

## 3. Evidence Sources (toutes consultées)

- Code : `services/api/src/*.ts` (server 54 Ko, project-vertical, document-vertical, execution-spine, development-loop, orchestration, application-engine, inference-engine, ai-engine, execution-persistence, vertical-slice), `packages/{contracts,governor,data,tools,core,routing,runtime,security}/src`, `packages/data/src/postgres/pool.ts`.
- Tests : `tests/unit/architecture.test.mjs` (gardes 14x), `tests/integration/foundation-51-spine.test.mjs`, 76 fichiers `.test.mjs` (unit 37 / integration 15 / e2e 19 / database 5), 4 fichiers e2e Playwright.
- Git : `git rev-parse` (racine = non-repo), `git -C OS2 log` (legacy = repo **actif**).
- Config agent : `.qoder/rules/kelyos-vnext-operating-rules.md`, `qoder-plugins/kelyos-vnext-engineering/.qoder-plugin/plugin.json` + 15 `skills/`.
- Docs : STATE-01 (rapport+JSON), F52, F53, F54, F39, F40 ; `OS2/README.md`, `OS2/IDEA.md`.

---

## 4. STATE-01 Claims Audit (résumé — détail §18)

| Thèse STATE-01 | Vérification code | Verdict |
|---|---|---|
| Deux arbres ; vNext non-git | `git rev-parse` fatal à la racine | **CONFIRMED** |
| Legacy `OS2/` = git **actif** | `git -C OS2 log` → commits voice/recovery | **CONFIRMED** |
| Spine mono-autorité, port 4101 | `server.ts` L67 `API_PORT=4101`, L489 `createServer` unique | **CONFIRMED** |
| 2 verticales runtime-proven (mémoire) | routes `/api/{projects,documents}(+/propose,+/:id/artifact)` + approval/resolve | **CONFIRMED** |
| F51 = abstraction générique justifiée | `execution-spine.ts` capability-free + garde 14ah (c)+(d) | **CONFIRMED** |
| PG durable BLOCKED | aucune `DATABASE_URL` provisionnée (`ls .env*` vide à la racine) ; pg dans `pool.ts` | **CONFIRMED** |
| « ~9 plans IR CONTRACT-ONLY » | seul PROJECT+DOCUMENT ont une consommatrice **servie** → 6 contract-only | **OVERSTATED** |
| loop « PARTIAL (contract-executed) » | `runGovernedDevelopmentLoop` = 0 appel externe (non servi) | **OVERSTATED** |
| « 6 BLOCKERS » | re-classés = 0 dur | **OVERSTATED** |
| surface runtime = 2 verticales + AI | orchestration/application/intent/tools/runs **servis aussi** | **UNDERSTATED** |

---

## 5. Initial Vision Reconstruction

**CONFIRMÉE** (sources `OS2/README.md`, `OS2/IDEA.md`, git legacy actif). KelyOS pré-F0 = **cockpit d'agence mono-opérateur**, local, privacy-first, piloté par IA locale (Ollama) sur **Neon Postgres** : Commerce/CRM, Finance/ERP, Gestion de projet, Dev/GitHub, Design/Figma, Voice STT/TTS, mémoire + RAG (pgvector), e-facture PDF, agents multi-rôles. `IDEA.md` : « AGI Agence Digitale en développement web de bout en bout ». **Distinguer** : ce qui était *fonctionnel* (README table : CRM/PRJ/DEV « Fonctionnel de bout en bout sur Neon ») ≠ ce qui n'était que *mentionné* (Déploiement « bloqué par tokens », Figma « inactif sans FIGMA_TOKEN »). Vision confirmée = **produit**, pas fondation.

## 6. Initial Implementation Plan Reconstruction

Plan pré-F0 = **stories produit par module** (US-CRM/PRJ/DEV/DSN), jalons e-facture, voice Phase 13, benchmarks STT. **Aucun roadmap FOUNDATION formel pré-F0 retrouvé** → `INITIAL_FORMAL_ROADMAP = UNKNOWN` (et non `NONE`, conformément §6). Seule roadmap **formelle** vNext = **F40** (+ ADR UI OPTION C). STATE-01 avait déjà répondu « UNKNOWN » → **CONFIRMED**.

## 7. FOUNDATION Chronology

Re-vérifiée contre l'arborescence (65 `FOUNDATION-*.md`, 51 `kelyos_vnext_foundation_*.json`). La table de STATE-01 (§5) est **cohérente** avec les artefacts présents ; les phases F01→F51 + post-baseline F52/F53/F54 sont réelles. Trou confirmé : **pas de rapport/JSON `FOUNDATION-01`** (F01 implicite/bootstrap). F02 a un rapport sans JSON. → STATE-01 **CONFIRMED** sur la chronologie ; les verdicts par phase restent **dérivés des rapports** pour l'*exécution* (les chiffres de passe ne sont pas re-exécutés ici, cf. §23 STATE-01) = confiance **MEDIUM** sur le « pass » exact, **HIGH** sur « la phase + son résultat structurel existent ».

## 8. Architecture Evolution (transformation audit)

Les ruptures T1–T5 (produit→fondation ; fonctionnel→contrat/preuve ; IA-centrale→IA-subordonnée ; monolithe→verticales ; largeur→profondeur) + T6 (skills authoring ≠ runtime ; F54 Agent-avant-Skill) sont **confirmées** par le code : la frontière AI est unique (`gateway`/`providers/ollama`, gardes 14n/o/p), le LLM n'est jamais autorité (`intelligence.ts` : « an LLM is never its own validator »), l'IR a une racine unique (`14s`). **Préuve** : grep capability/agent/skill (§ STATE-02/§17 ci-dessous).

## 9. Current Architecture (exact)

Vérifié **directement** : paquet `contracts` = 14 modules IR ; `governor` = {governor,gateway,reservation,registry,lifecycle,admission,classifier,config,context-budget,providers} ; `data` = {port,store,runs,events,approvals,context,postgres/} ; `tools` = {registry,operator,executor,builtin,types}. Serveur `node:http` unique @4101, `zeroModelAtBoot`, allowlist statique. **Ajout à STATE-01** : routes servies réellement énumérées = `/api/health`, `/api/hud`, `/api/intent`, `/api/tools`, `/api/runs` (+ `/:id`, events, cancel), `/api/approvals/:id(+/resolve)`, `/api/application/execute`, `/api/orchestration/run`, `/api/ai/{demand,models,infer,state}`, `/api/projects(+/propose,/:id,/:id/artifact)`, `/api/documents(+/validate,/:id,/:id/artifact)`, `/vnext/governor/{state,request}`.

## 10. PROJECT & DOCUMENT Audit (les deux verticales, dans le code)

Chaînes réelles (par grep des appels d'autorité) :

| Étape | PROJECT (`project-vertical.ts`) | DOCUMENT (`document-vertical.ts`) | Autorité partagée |
|---|---|---|---|
| Entrée | requirement NL → `buildProjectIr` (L397) | octets PDF → `extractDocument`/`validateDocumentIr` | — |
| IR/validation | compose `validateIr` | compose `validateIr` | `validateIr` (racine unique) |
| Governance | `classifyRisk` → L3 (SENSITIVE) | idem | Governor/`classifyRisk` |
| Approval | `approvals.request` (L433) → `resolve` (L461/469) | idem | `ApprovalStore` |
| Execution | `operator.execute(PROJECT_TOOL_ID)` (L474) | `operator.execute(document…)`, `.execute` (L359/482) | `ToolPlaneOperator`→`ToolExecutor` |
| Artifact | `buildArtifact` (L250) | `buildArtifact` | F22 `buildArtifact` |
| Render | `renderArtifact` (L269) | `renderArtifact` | F23 `renderArtifact` |
| Serve | `GET /api/projects/:id/artifact` (server L1064) | `GET /api/documents/:id/artifact` (server L1165) | serveur unique |
| Proof | `deriveExecutionProof` (L492, L511) | `deriveExecutionProof` (L66, …) | `execution-spine.ts` (une seule) |

**Conclusion §10 :** STATE-01 ne sur-décrit **pas** « générique » là où c'est du glue : le générique = validateIr/Governor/Operator/Artifact/Renderer/Proof/DataStorePort/server ; le capability-specific = `buildProjectIr` vs `extractDocument`, tool ids, encodeurs. **CONFIRMED**, avec précision : les **corps d'orchestration** create/validate/get restent dupliqués (dette F51 assumée), non « générique ».

## 11. F51 Audit (execution spine)

**`execution-spine.ts` (71 L) inspecté intégralement.** Il n'importe **que** `@kelyos/data` (isTerminal, DataStorePort, TenantContext) + le type `ExecutionProof` ; ne construit **aucune** autorité ; ne connaît ni PROJECT, ni DOCUMENT, ni tool id ; lecture uniquement via `getRun`+`listEvents` (tenant-gated) ; fail-closed (`catch → null`). **Garde `14ah`** (architecture.test.mjs L997+) vérifiée ligne à ligne : elle prouve (a) capability-free + imports = `["@kelyos/contracts","@kelyos/data"]` exactement + IO-free + determinism + fail-closed ; (b) ne construit aucune autorité parallèle, ne re-déclare aucun contrat ; (c) **exactement une** définition `deriveExecutionProof` dans tout `services/api/src` ; (d) **les deux** consommatrices l'importent **et** l'appellent, et **aucune** ne garde `function proofFrom`. Le seul `proofFrom` restant dans le src est un **commentaire** (project-vertical L62), pas une fonction. Test dédié `tests/integration/foundation-51-spine.test.mjs` présent.

**Réponse à la question §11 :** F51 a **réellement créé une abstraction générique justifiée**, pas seulement déplacé du code : le prérequis « deux consommatrices réelles » est satisfait, la porte est capability-free et mono-définition prouvée par garde. Classification : **PROVEN (contract + guard + deux consumidores réels)**. STATE-01 **CONFIRMED**.

## 12. IR Capability Audit (recomptage §12)

Recomptage **dans le code** des plans de **capacité** avec consommatrice **servie** :

| IR plan | Contrat | Validation | Runtime servie | Tests | Served | ExecutionProof | Classification |
|---|--:|--:|--:|---|--:|--:|---|
| PROJECT | oui | validateIr | oui (routes) | oui | oui (`/:id/artifact`) | oui | RUNTIME-PROVEN (memory) |
| DOCUMENT | oui | validateIr | oui (routes) | oui | oui (`/:id/artifact`) | oui | RUNTIME-PROVEN (memory) |
| design | oui | oui | **non** | unit | non | non | CONTRACT-ONLY |
| graph | oui | oui | **non** | unit | non | non | CONTRACT-ONLY |
| voice | oui | oui | **non** | unit | non | non | CONTRACT-ONLY |
| business (CRM/ERP) | oui | oui | **non** | unit | non | non | CONTRACT-ONLY |
| knowledge (RAG) | oui | oui | **non** | unit | non | non | CONTRACT-ONLY |
| loop (development) | oui | oui | **non-servie** (bridge `runGovernedDevelopmentLoop` = 0 appel externe ; seul `developmentLoopStages` lu par HUD) | unit | non | non | CONTRACT-ONLY |

**Vrai chiffre = 6 plans CONTRACT-ONLY** (design, graph, voice, business, knowledge, loop) + 2 câblés. STATE-01 prose « ~9 » = **OVERSTATED** (son JSON « 6 » était correct → incohérence interne). Ne pas confondre `artifact`/`renderer`/`intelligence`/`context`/`validator` (infra/contrats transverses, pas des plans de capacité) avec des capacités.

## 13. Non-Implemented Capabilities Audit

| Capacité | VISION | CONTRACT | DESIGN | IMPLEMENTED | TESTED | PROVEN | BLOCKED | NOT IN SCOPE |
|---|--:|--:|--:|--:|--:|--:|--:|--:|
| CRM | oui (README) | oui (`business.ts`) | non | **non** | unit contrat | non | non | runtime hors scope |
| ERP/Finance | oui | oui (`business.ts`) | non | **non** | unit | non | non | — |
| Voice STT/TTS | oui | oui (`voice.ts`) | non | **non** | unit | non | non | — |
| RAG/knowledge | oui | oui (`knowledge.ts`) | non | **non** | unit | non | non | — |
| Figma/vision | oui | discriminant `ARTIFACT` + `design.ts` | non | **non** | unit | non | non | — |
| Agents autonomes | oui | **aucun** | comment only | **non** | — | non | non | **NOT IN SCOPE** (F54) |
| PC control | F40 | aucun | — | **non** | — | non | non | NOT IN SCOPE |
| self-evolution | F40 | aucun | — | **non** | — | non | non | NOT IN SCOPE |
| Skill runtime | F53/54 | **aucun** (`Skill`=0) | design F54 | **non** | — | non | non | NOT JUSTIFIED (F54 = D) |

**grep runtime** (STATE-02, `packages/*`+`services/api/src`) : `Skill`=0 ; `Agent`=2 (commentaires seam dans `intelligence.ts`) ; cohérent avec F54. La présence d'un skill/dossier/type ≠ implémentation. STATE-01 **CONFIRMED** (hors le détail « ~9 »).

## 14. Blockers Audit (re-classification)

| Élement STATE-01 | Bloque réellement la prochaine phase ? | Classe correcte |
|---|---|---|
| PG durable à la demande | **non** pour une nouvelle capacité ; bloque seulement la **classe de preuve** | **ENVIRONMENT LIMITATION** (soft) |
| Disponibilité modèle resident | non (chemin déterministe prouve le reste) | ENVIRONMENT LIMITATION (soft) |
| Décision React @4150 | non (choix) | **ARCHITECTURAL DECISION** |
| Live skill registration | non (runtime inchangé) | **NOT ACTUALLY BLOCKING** |
| Absence git vNext | non (forensics uniquement) | NOT ACTUALLY BLOCKING |
| Agent runtime absent | non (choix F54 délibéré) | **MISSING CAPABILITY / SCOPE CHOICE** |

**Réponse à la question §14 :** oui — un élément peut être **BLOCKED** sans être un blocker pour la **prochaine** phase. PG est `BLOCKED` (preuve durable) mais ne bloque pas la **construction** d'une 2ᵉ verticale sur le runtime mémoire. STATE-01 : **0 HARD BLOCKER** ; le « 6 blockers » est un **OVERSTATEMENT** de cadre (les causes internes/externes étaient déjà partiellement separées dans STATE-01 §13, d'où PARTIELLEMENT, pas INCORRECT).

## 15. PostgreSQL Audit (précision §15)

Inspecté dans le code :
- `DataStorePort` (unique, garde 14r) ; backend mémoire `store.ts` ; `PgDataStore` ; **`pool.ts` = SOUL** seam `pg` (grep : `from 'pg'`/`import("pg")` hors pool = **0**).
- **Connexion** : `createPgDriver` passe `connectionString: config.databaseUrl`, `max`, `idleTimeoutMillis`, `connectionTimeoutMillis`, `statement_timeout`. **Aucune option `ssl`/`tls`/channel-binding explicite** dans le code → la confidentialité du transport dépend de la chaîne de connexion (UNKNOWN ; non configurée en code).
- **RLS** : `withTenant()` exécute `SELECT set_config('app.tenant_id', $1, true)` (transaction-local) ; repositories mappés tenant-gated. Caveat historique F34 conservé (le rôle service Neon possède les tables → isolation garantie par le tenant-gate, defense-in-depth).
- **Migrations** : 0001–0006 présentes.
- **`DATABASE_URL`** : référencé dans le code (config/databaseUrl, pool, etc.) mais **aucune valeur provisionnée** à la racine vNext (`ls .env*` vide) → `DATABASE_NOT_CONFIGURED`, probe → BLOCKED.
- **Preuve durable** : exécutée **historiquement** sur Neon réel (F04B/F12/F34) ; **jamais ré-exécutée** pour PROJECT/DOCUMENT (F42 BLOCKED).

**Question §15 « PG = prochain travail obligatoire ou preuve infrastructurelle manquante ? »** → **preuve infrastructurelle manquante**, pas nouveau travail d'ingénierie : les primitives existent et ont été prouvées ; le blocage est **externe** (DB autorisée). Cela doit **réordonner** la reco STATE-01 (§23). Classification PG : **CONTRACT-PROVEN + TESTED + PROVEN(historique) + BLOCKED(on-demand today)**.

## 16. UI Audit

Existant réellement (`services/api/public`, servi par allowlist exacte @4101) : `home.html/css/js` (F38, orbe+horloge), `index.html`+`hud.*` (HUD/Control F36), `operator.html/css/js`+`project-operator.js` (opérateur PROJECT F43/F45), `design-system.css` (F37 tokens legacy), `state.js`. **HTTP-servi, vanilla, read-model only** ; le frontend **n'importe pas** `@kelyos/*`.

| Étiquette | Contenu |
|---|---|
| CURRENT_UI | home, HUD/control, operator (vanilla, statique) |
| PROVEN_UI | servi + rendu e2e (F36/F38/F44 screenshots ; 4 fichiers Playwright) |
| PRODUCT_UI | **aucun cockpit navigable** (pas de workflow métier derrière) |
| MISSING_UI | workflows CRM/ERP/planning, génération document, approvals board, Gantt/Kanban |
| ARCHITECTURAL_DECISION_REQUIRED | vanilla engagé **vs** Vite/React @4150 (ADR OPTION C jamais déclenché formellement) |

STATE-01 **CONFIRMED** (« shells honnêtes = symptôme fondation-sans-produit, non bug »). Précision ajoutée : l'operator UI PROJECT **existe et est servie** (STATE-01 l'a peu souligné).

## 17. Skills / `.qoder` Audit (disk ≠ active)

Vérifié :
- `.qoder/rules/kelyos-vnext-operating-rules.md` → **présent** et **actif** (règle projet Qoder ; c'est le livrable durable F53). **CONFIRMED.**
- `qoder-plugins/kelyos-vnext-engineering/.qoder-plugin/plugin.json` → **présent** ; 15 `skills/*/SKILL.md` **sur disque**.
- **Enregistré/actif dans Qoder ?** **NON** — F53 §7 l'établit honnêtement : `qodercli` absent, pas de rechargement IDE observable → **registration = NOT PERFORMED / UNKNOWN**. Les 15 skills ne sont **pas** des slash-commandes invoquables dans la session courante (les seules actives sont better-harness/canvas/create-plugin/create-skill/create-subagent/vercel-deploy).
- **Ce que Qoder peut réellement invoquer** ici = seulement ses skills plugin natifs ; **pas** le bundle projet.

→ Correction mineure STATE-01 : son §5/§22 parle d'« exposer les skills » comme blocker ; c'est exact mais **disk ≠ active** doit être dit sans ambiguïté. STATE-01 l'avait dit (SKILL = UNAVAILABLE) → **CONFIRMED**.

## 18. STATE-01 Claims Audit (table complète)

| Affirmation STATE-01 | Preuve trouvée | Classification | Correct ? | Correction |
|---|---|---|---|---|
| 2 arbres, vNext non-git | `git rev-parse` fatal | PROVEN | ✅ CONFIRMED | — |
| legacy git **actif** | `git -C OS2 log` | PROVEN | ✅ CONFIRMED | — |
| port 4101, createServer unique | server.ts L67/L489 | PROVEN | ✅ CONFIRMED | — |
| pg only in pool | grep `from 'pg'` hors pool = 0 | PROVEN | ✅ CONFIRMED | — |
| 34 guards 14a→14ah (comptés) | grep 34 uniques | PROVEN (count) | ✅ CONFIRMED | préciser : *count* grep ; *pass* = rapports F53/F54 (non re-exécuté ici) |
| 2 verticales runtime-proven (memory) | routes + appels autorités | PROVEN | ✅ CONFIRMED | +l'operator UI PROJECT est servie |
| F51 abstraction générique | execution-spine.ts + garde 14ah | PROVEN | ✅ CONFIRMED | — |
| PG durable BLOCKED | `ls .env*` vide ; probe | BLOCKED | ✅ CONFIRMED | — |
| « ~9 IR plans CONTRACT-ONLY » | recomptage = 6 | — | ⚠️ OVERSTATED | dire **6** (+ loop bridge non servi) |
| loop « PARTIAL (contract-executed) » | `runGovernedDevelopmentLoop` 0 appel | — | ⚠️ OVERSTATED | CONTRACT-ONLY (library, non-servi) |
| « 6 BLOCKERS » | re-classif = 0 dur | — | ⚠️ OVERSTATED | 0 hard ; env/décision/scope |
| surface runtime ≈ AI-infer + 2 verticales | orchestration/application/intent/tools/runs servis | — | ⚠️ UNDERSTATED | enumerer la surface gouvernée servie |
| reco : PG d'abord, puis 3ᵉ verticale | PG = gate env | — | ⚠️ PARTIALLY VALIDATED | réordonner (preuve durable || 2ᵉ famille) |
| Skills non exposés à Qoder | F53 §7 | UNKNOWN(active) | ✅ CONFIRMED | — |
| roadmap pré-F0 formel = UNKNOWN | aucun doc | UNKNOWN | ✅ CONFIRMED | — |
| TLS/channel-binding | absent du code | — | (omis) | NON couvert par STATE-01 ; flag UNKNOWN |

## 19. STATE-01 Omissions

1. **Surface runtime servie sous-énumérée** : orchestration déterministe (F10), application execution (F05), intent routing, tools listing, runs/events/cancel, governor state/request. Ce sont des capacités **runtime-servies** (pas seulement « AI inference »). → STATE-01 a décrit le **couloir vertical** mais pas le **couloir horizontal gouverné** déjà opérationnel.
2. **Statut HTTP du development loop** : bridge `runGovernedDevelopmentLoop` non routé (only vocabulary getter). Non dit.
3. **TLS/channel-binding du pool** : non discuté (aucune preuve de transport chiffré en code).
4. **Operator UI PROJECT servie** (F43/F45) à peine mentionnée.
5. **Garde `14ah` décrite mais pas démontée** : sa puissance (imports exacts + 1 définition + 2 consommateurs + zéro proofFrom) est la **vraie** preuve anti-duplication — méritait d'être citée comme preuve, pas juste listée.
6. **Nomenclature des routes `/vnext/governor/*`** (legacy-alias) omise.

## 20. Reconciled Cartography (7 niveaux)

- **N1 Vision** : OS IA local pilotant une agence web/dev, mono-opérateur, privacy-first.
- **N2 Produit cible** : cockpit avec workflows CRM/ERP/projets/docs/voice + agents gouvernés. **Non atteint.**
- **N3 Architecture cible** : IR racine unique + Governor + Approval + Tool plane + Artifact/Renderer + ExecutionProof + DataStore + verticales multiples. **Partiellement atteinte.**
- **N4 Architecture construite** : toutes les autorités génériques + AI/inference/orchestration/application/intent/tools **servis** + **2 verticales** (PROJECT/DOCUMENT). Frontend vanilla read-model. Migrations 0001–0006.
- **N5 Runtime prouvé** : gouvernance, frontière AI unique, inférence gouvernée (F28/34 historique), orchestration déterministe, application exec, approval, artifact/render, `deriveExecutionProof`, 2 verticales — **sur le store MÉMOIRE**. Browser-proven : opérateur PROJECT (F44).
- **N6 Contractuel non-runtime** : design, graph, voice, business, knowledge, loop (6) + Skill/Agent runtime (absent, F54).
- **N7 Travail restant** : preuve durable PG (gate env) ; 2ᵉ famille de domaine (data/business-shaped) ; Agent/AgentProfile ; auth réelle + multi-tenant (le tenant = champ requête, pas login) ; génération de document (vs extract/render) ; cockpit UI navigable ; puis CRM/ERP/Voice/RAG/Figma runtime.

## 21. Initial → Current → Remaining Matrix

| Domaine | Vision initiale | Plan initial | Réalité actuelle | Niveau preuve | Écart | Travail restant |
|---|---|---|---|---|---|---|
| Governance | aucune | — | Governor sole door, risk L0–L4 | PROVEN | +nouveauté | — |
| IR | non | — | KelyosIr racine unique | CONTRACT-PROVEN | +nouveauté | câbler plus de plans |
| PROJECT | Projects module | US-PRJ | verticale servie mémoire | RUNTIME-PROVEN(memory) | durable BLOCKED | preuve PG |
| DOCUMENT | docs/e-facture | jalons | verticale servie mémoire | RUNTIME-PROVEN(memory) | extract/render≠génération | génération doc |
| CRM | fonctionnel Neon | US-CRM | contrat seul (`business.ts`) | CONTRACT-ONLY | total | runtime+3ᵉ verticale |
| ERP | fonctionnel | — | contrat seul | CONTRACT-ONLY | total | runtime |
| Production | déploiement | — | UNKNOWN / NOT FOUND | UNKNOWN | total | — |
| Voice | multi-moteur | Phase 13 | contrat seul (`voice.ts`) | CONTRACT-ONLY | total | runtime |
| RAG | pgvector | — | contrat seul (`knowledge.ts`) | CONTRACT-ONLY | total | runtime |
| Agents | 7 rôles | — | **aucun** (`Agent`=comment) | NOT IN SCOPE | total | Agent host (F54) |
| UI | cockpit 1070 L | — | shells vanilla servis | RUNTIME-PROVEN(served) | produit absent | cockpit+ADR UI |
| Auth | token API | — | tenant=request field | NOT IN SCOPE | login réel | auth |
| Multi-tenant | non (mono) | — | RLS/tenant-gate code | CONTRACT-PROVEN | usage réel | auth+tenancy |
| PostgreSQL | Neon réel | — | primitives ; durable BLOCKED | PROVEN(hist)/BLOCKED(now) | on-demand | re-provision |
| Skills | n/a | n/a | 15 sur disque, non actifs | CONTRACT-PROVEN(disk) | active | registration |
| Deployment | Vercel/Render | — | aucun | NOT IN SCOPE | total | — |
| Security | token auth | — | fail-closed/sanitize/XSS | TESTED | TLS/transport | harden |
| Proof | aucune | — | ExecutionProof unique | PROVEN | durable | preuve PG |

## 22. Centre de gravité réel

- **WHAT IT WAS** : cockpit agence IA-local **produit** (CRM/ERP/voice/RAG sur Neon), fonctionnel.
- **WHAT IT BECAME** : redémarrage **from-scratch** en **fondation d'exécution gouvernée** (vNext), discipline contrat/preuve mono-autorité.
- **WHAT IT IS NOW** : une **plateforme/runtime gouverné par capacités**, avec couloir horizontal (AI/orchestration/application) **servi** + **deux** verticales prouvées **en mémoire** — **ni** un ERP, **ni** un framework générique, **ni** un runtime agents. Un **fondation à 2 échantillons**.
- **WHAT IT COULD BECOME** : soit un **produit multi-vertical gouverné**, soit une **fondation durable de production** — décision **ouverte**, non tranchée par STATE-01 (correct).

## 23. STATE-01 Recommendation Audit

| Reco STATE-01 | Dépendances | Valeur archi | Valeur produit | Risque | Coût | Vraie nature | Verdict |
|---|---|---|---|---|---|---|---|
| 1. PG durable d'abord | env externe | faible (preuve, pas capacité) | nulle | sur-investir l'infra | bas (re-provision) | **gate de preuve** | **PARTIALLY VALIDATED** (utile mais pas « le travail ») |
| 2. 3ᵉ verticale business-shaped | aucune (mémoire suffit) | **élevée** (teste la généricité non prouvée) | moyenne | dette si trop tôt | moyen | vrai besoin de preuve | **VALIDATED** |
| 3. Décision UI | humaine | moyenne | **élevée** | dérive fondation-sans-produit | moyen | décision | **VALIDATED / REQUIRES DECISION** |
| 4. Agent/AgentProfile | besoin d'exécution réel | **élevée** (F54 prerequis) | élevée | framework prématuré si sans besoin | élevé | prérequis | **VALIDATED** |
| 5. Produit | 1–4 | — | élevée | — | — | — | **VALIDATED (LATER)** |

Correction de séquence : STATE-01 met PG **strictement avant** la 2ᵉ verticale. Preuve : les verticales sont déjà **prouvées en mémoire** ; PG est un **gate environnemental parallèle**, pas un prérequis de construction. Roadmap corrigée : **(2ᵉ verticale ∥ re-provision PG)** comme prochaine action à plus haute valeur ; l'UI et l'Agent ensuite. **Reco globale = PARTIALLY VALIDATED.**

## 24. Reconciled Roadmap (dérivée des preuves)

```
PROVEN           : gouvernance, frontière AI unique, approval, tool plane, artifact,
                   renderer, deriveExecutionProof (1 door), orchestration déterministe,
                   application exec, intent/tools/runs (servis), 2 verticales (MÉMOIRE)
CONTRACT-ONLY    : design, graph, voice, business, knowledge, loop  (6)
BLOCKED(ENV)     : PostgreSQL durable on-demand ; disponibilité modèle
DECISION         : React@4150 vs vanilla ; (Agent vs Skill — F54 tranche : Agent d'abord)
READY            : 2ᵉ verticale data/business-shaped (sur mémoire) ; re-provision PG
NEXT             : (2ᵉ verticale ∥ PG) puis Agent ; décision UI
LATER/DEFERRED   : CRM/ERP/Voice/RAG/Figma runtime ; génération document ; cockpit UI
CONDITIONAL      : Skill runtime (seulement après Agent) ; marketplace/registry
```
Chaque item : WHY/DEPENDENCY/EVIDENCE dans §10–§16. Rien de spécifiquement « FOUNDATION-55 » n'est décrété.

## 25. Final Architectural Question

> « Continuer comme plateforme/runtime gouverné autour de capacités verticales, ou changement de paradigme ? »

**`CONTINUE CURRENT TRAJECTORY WITH CORRECTIONS`.** Preuve : le pattern mono-autorité est réellement générique (execution-spine capability-free + garde), la frontière AI/orchestration/application est **servie**, deux familles *shape* partagent la porte. Aucun reset architectural n'est justifié. **Corrections** = (a) arrêter de sur-compter les contract-only (~6), (b) reconnaître la surface horizontale déjà servie, (c) ne pas traiter PG comme blocker dur, (d) attaquer une 2ᵉ **famille de domaine** (pas une 3ᵉ spec/document), (e) trancher l'UI. Le risque dominant reste **product-drift** (socle parfait comme fin en soi).

## 26. Confidence Assessment

| Domaine | Confiance | Pourquoi |
|---|---|---|
| Vision initiale | HIGH | README/IDEA/git legacy lus |
| Roadmap historique | MEDIUM | rapports présents ; pass non re-exécuté ici |
| FOUNDATION history | MEDIUM-HIGH | artefacts 02–54 vérifiés ; F01 trou UNKNOWN |
| Architecture actuelle | HIGH | code inspecté directement |
| Runtime | HIGH | routes + appels autorités grep |
| PostgreSQL | HIGH | pool/config/probe inspectés |
| UI | HIGH | fichiers servis + e2e Playwright |
| Skills | HIGH | disk vérifié ; active = UNKNOWN (honnête) |
| Capabilities | HIGH | recomptage contract-only dans le code |
| Remaining work | MEDIUM | dépend de décisions humaines |

## 27. Unknowns

1. Valeur `pass` exacte des ~1291 tests / 47 skips (STATE-01 et ici = grep counts + rapports, pas de re-exécution complète).
2. Roadmap formel pré-F0 (aucun document).
3. TLS/channel-binding effectif du transport Neon (non configuré en code).
4. Slash-discovery live du bundle skills (non enregistré).
5. Deltas ligne-par-ligne par phase (pas de git vNext).
6. Décision UI React@4150 (ouverte).
7. Contenu profond `projet_kelyos.md` (~13 683 L) non intégralement audité.

## 28. Final Verdict

**`B — STATE-01 CONFIRMED WITH CORRECTIONS`.** La cartographie STATE-01 est une **base architecturale fiable** : sa thèse (deux arbres ; produit→fondation gouvernée ; spine mono-autorité générique réellement prouvée ; 2 verticales runtime-proven mémoire ; PG durable BLOCKED ; plans IR restants contract-only ; 34 guards ; UI honnête ; skills disk≠active) est **confirmée dans le code**. Cinq corrections/omissions (comptage ~9→6 ; statut loop ; re-classement « 6 blockers »→0 dur ; surface runtime horizontale sous-décrite ; ré-ordonnancement de la reco PG ; TLS non couvert) en infirment la forme chiffrée ponctuelle mais **pas le fond**. Ni `A` (erreurs numériques + omissions réelles), ni `C` (les pans importants tiennent), ni `D`/`BLOCKED` (preuves disponibles et majoritairement conformes).

---

```text
STATE-02
STATUS                 = COMPLETE
VERDICT                = B — STATE-01 CONFIRMED WITH CORRECTIONS
INITIAL_VISION         = cockpit agence IA-local mono-opérateur (CONFIRMÉ via README/IDEA/git legacy actif)
INITIAL_PLAN           = stories produit par module ; roadmap formelle pré-F0 = UNKNOWN (CONFIRMÉ)
FOUNDATION_HISTORY     = F01→F51 + F52/F53/F54 ; cohérent avec les artefacts (confiance MEDIUM-HIGH)
CURRENT_ARCHITECTURE   = spine mono-autorité + couloir horizontal servi + 2 verticales (CONFIRMÉ, port 4101)
RUNTIME_PROVEN         = gouvernance/AI/orchestration/application/2 verticales + execution-spine — MÉMOIRE (CONFIRMÉ)
CONTRACT_ONLY          = 6 (design,graph,voice,business,knowledge,loop) — correction STATE-01 « ~9 »
BLOCKED                = PG durable on-demand (ENV, soft) ; modèle resident (ENV) — 0 HARD BLOCKER (correction)
MISSING                = preuve durable ; 2ᵉ famille de domaine ; Agent ; auth+multi-tenant ; génération doc ; cockpit UI
STATE01_CORRECTIONS    = 5 (~9→6 ; loop non-servi ; « 6 blockers »→0 dur ; surface horizontale sous-décrite ; reco PG ré-ordonnée)
STATE01_OMISSIONS      = TLS/channel-binding ; routes orchestration/application/intent/tools/runs ; operator UI PROJECT ; garde 14ah=démo preuve
RECONCILED_NEXT_DECISION= (2ᵉ verticale data/business-shaped ∥ re-provision PG), puis Agent, puis trancher UI — PG seul n'est PAS le travail
EVIDENCE_COVERAGE      = ÉLEVÉE (code direct pour les claims centraux) ; MOYENNE (pass tests, par phase)
CONFIDENCE             = HIGH (global)
CODE_CHANGE            = 0
STOP                   = TRUE
```

**STOP.** Aucune STATE-03, aucune implémentation, aucune résolution PG, aucune 3ᵉ verticale, aucun Agent runtime, aucune modification skill/Qoder/UI/CRM/ERP/code.
