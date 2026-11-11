# KelyOS — Plan directeur retrouvé & Registre des moteurs (LOT 18, consolidé LOT 21)

> Document de consolidation **dérivé**, non inventé. Chaque affirmation d'état renvoie à une
> source du dépôt. Échelle de preuve (constitution VII) : `PROVEN` · `CONTRACT-PROVEN` ·
> `BLOCKED` · `NOT_PROVEN`. « Simulation » (vitest mémoire) ≠ « exécution réelle » (serveur + Neon).
> Décisions de consolidation LOT 21 (catalogue 29–60, skills, frontend) : `docs/adr/0003` ;
> matrices en §6/§7.

## 0. Sources faisant autorité (aucune réinvention)

| Artefact | Rôle dans le plan |
|---|---|
| `KELYOS_PHASE_0_AUDIT.md` §E | **Le plan initial des 28 moteurs** : numéro historique (1–28), finalité, preuves chemin, statut d'époque, « ce qui manque ». |
| `src/lib/catalogue/engines.ts` | **Source de vérité runtime** des 28 moteurs (dérivée du §E + phases 4F→4M) : contrats E/S, dépendances, `toolRefs`, permissions, `implementationStatus`/`validationStatus`, limitations. |
| `src/lib/catalogue/types.ts` | Typage `EngineEntry`, maturité (PLANNED→PROVEN), validation (incl. `CONTRACT-PROVEN`, `NOT_PROVEN`). |
| `specs/REGISTRE.md` | Registre des **unités de travail** (phases/track/LOT 1–17) ; règle d'admission 17+ (FR-004 Spec Kit). |
| `docs/kelyos-transformation/REGISTRE-MOTEURS-MESURE.md` | **Ajout 29/10/2026 — matrice de couverture mesurée** : chaque chaîne `evidence:` du catalogue est confrontée au disque (`scripts/audit-catalogue-evidence.ts`). Ce document ne remplace ni le présent registre ni `engines.ts` ; il répond à une question que ni l'un ni l'autre ne traite : *la preuve citée existe-t-elle ?* Nombre de moteurs constaté : **29** (les « 28 » de la ligne 13 et 14 correspondent à l'état d'avant l'`integrity-engine`, seul moteur sans numéro d'héritage). |
| `docs/adr/0001`, `docs/adr/0002` | Cerveau **agnostique** (simulé = repli légitime, non un bug) ; **effets réels en mode simulé encadré**. |
| `docs/adr/0003` | Consolidation LOT 21 : catalogue 28 strict + matrice 29–60 (§6), modèle gouverné des skills, critères d'intégration frontend (§7), phasage. |
| `conductor/product-guidelines.md`, `README.md`, `ARCHITECTURE.md` | Vision produit (copilote agence web DWWM, OS navigateur). |

## 1. Plan directeur retrouvé (objectifs fonctionnels)

**Vision** : transformer le cockpit ARIA (Next.js « OS dans le navigateur ») en **KelyOS complet** —
un copilote/personnel + agence web qui pilote un projet de l'idée à la livraison, avec mémoire,
gouvernance (SocGuard), et 28 moteurs. (README, ARIA vision, §A du Phase 0.)

**Architecture décidée (Phase 0 §G — décisions D1–D7, à solder)** :
- **D1** — cockpit Next.js → **client d'intégration serveur** → **autorité d'exécution unique**.
  Dans ce dépôt, le « runtime gouverné » est le **kernel** (`src/lib/kernel/*` + routes
  `/api/cockpit/*`) : c'est lui qui applique auth/tenant/scope/risque/journal (ADR-0002).
- **D2** — les verticales (Vision/Voice/CRM/ERP/Production) doivent être **re-homed derrière
  l'edge gouverné**, sinon surface réduite.
- **D3** — une base autoritaire par type de donnée (ici **Neon** via Drizzle).
- **D4** — principal + tenant + session pour le cockpit (**livré** : kernel auth/sessions, PROVEN).
- **D5** — frontière d'exécution : les outils navigateur (JS/Python/image/search côté client)
  sont un **repli étiqueté**, à terme remplacés par le **Tool Registry gouverné**.
  **→ Bascule faite pour le shell de développement (Feature 020 / P055, 2026-10-29)** :
  `Terminal.tsx` dispatche **par défaut** la voie gouvernée (`runGovernedTool` → mission →
  `execute` → relecture journalisée), le repli navigateur devient un **opt-in étiqueté**
  `--local`. Preuve live **13 OK / 0 KO** sur Neon réel. La décision LOT 23 §8 (Code.tsx)
  n'est **pas** remise en cause par 020 : `Code.tsx` conserve sa double voie déjà séparée (FR-012).
- **D6** — politique local/cloud (Ollama / clés) — **non tranchée**, bloque les moteurs d'inférence.
- **D7** — moteurs absents à **construire** : Proactive (#8), Notification/Event (#27), Mail (#18).
  → **Les trois sont construits** (unités 021 et 022, 29/10/2026). `#27` et `#8` sont
  `PROVEN`/`PROVEN-LIVE` (`scripts/verify-notifications-live.ts` 14 OK/0 KO) ; `#18` est
  `IMPLEMENTED`/**`CONTRACT-PROVEN`** (`scripts/verify-mail-live.ts` 33 OK/0 KO) : la boîte d'envoi,
  la déduplication, la décision humaine et la péremption sont prouvées, et l'**absence** de
  fournisseur est **persistée** (`blocked` + `smtp_not_configured`) au lieu d'être simulée.
  Plus aucun moteur du catalogue n'est `PLANNED`.

**Avancement consolidé** : les LOT 7→17 ont bâti et **prouvé** le noyau d'orchestration gouverné
dans le dépôt (missions multi-étapes, persistance Neon, journal d'étapes, fiabilité/annulation/
timeout/incertitude). Le **travail cognitif/métier** (planificateur réel, inférence, verticales)
demeure `CONTRACT-PROVEN`/`BLOCKED`, et les moteurs « à construire » sont `NOT_PROVEN`.

### 1.1 Informations manquantes / non documentées (à ne PAS combler par hypothèse)

Ce que le dépôt **ne définit pas** et qui empêche de déclarer un moteur opérationnel :
- **Périmètre fonctionnel précis par moteur absent** : le §E donne une finalité + un « manque »,
  mais pas de cahier de charges d'acceptation pour Proactive, Notification, Mail (D7). → à spécifier.
  **Levée pour les trois moteurs** : `specs/021-reveil-proactif-notifications/spec.md` porte 6 US,
  FR-001..FR-017, SC-001..SC-008 et un § Décisions **tranché par la mesure** (réveil à la demande
  borné, jamais planifié ; le retard reste dérivé ; `delivery_failed` reste un contrat **non
  exercé**), et `specs/022-mail-gouverne/spec.md` porte le compte-rendu de mail gouverné avec son
  **critère d'acceptation à deux branches** (envoi réel **ou** contrat isolé + `BLOCKED` assumé).
  Il ne reste **aucun** moteur sans cahier des charges d'acceptation.
- **D6 non tranchée** : aucun moteur d'inférence (Local/Cloud LLM, #19/#20) ne peut être `PROVEN`
  sans fournisseur actif (coût/clé/latence). Ce n'est **pas** une hypothèse à lever seul.
- **Frontière d'autorité de donnée (D3)** : aucune règle écrite de réconciliation entre
  l'état cockpit (Zustand persist) et le kernel (Neon). Actuellement le cockpit **duplique** puis
  relit ; pas d'autorité unique formelle.
- **Critères d'acceptation UI** des verticales (CRM/ERP/Production) : routes legacy citées, mais
  contrat vNext/`?sync` non figé.

> Hypothèses **explicitement marquées comme telles** (non documentées) : « le kernel est l'autorité
> unique D1 dans CE dépôt » (les routes `/api/cockpit` le laissent penser, aucun doc ne l'affirme
> nommément) ; « la table `dwwm_chunks` vide doit accueillir le RAG » (scaffolding, §F.3).

## 2. Registre des 28 moteurs — état RÉEL dans le dépôt

Légende maturité : `PROVEN` (démontré) · `IMPLEMENTED` (logique réelle, intégration incomplète) ·
`SCAFFOLDED` (contrats présents) · `PLANNED` (à construire). Validation : `PROVEN-LIVE` (e2e/Neon
réels) · `UNIT-PASSED` · `CONTRACT-PROVEN` · `NOT_PROVEN` · `MISSING`.

### Famille A — Noyau & gouvernance

| # | Moteur (id) | Finalité | Interfaces/outils | Dépend | État (impl / valid) | Travaux restants → critères |
|--|--|--|--|--|--|--|
| 1 | Operator Core (`operator-core`) | Entrée unique d'exécution gouvernée : mission→contrats→dispatch outils→état terminal | `ExecuteInput`→`ExecutionResult` ; `system.info`,`project.analyze` | tool-registry, governance, identity | **PROVEN** / **PROVEN-LIVE** (noyau **et** cockpit, LOT 19 — feature 003 clôturée) | Critère atteint : e2e réel serveur+Neon d'une mission pilotée depuis l'UI avec journal/verdicts LOT 17 (`e2e/lot18-operator-core.spec.ts` 5/5). Reste : voie vNext :4101 hors périmètre du dépôt. |
| 2 | Decision Engine (`decision-engine`) | Admission + classification de risque, fail-closed | `AdmissionRequest`→`AdmissionResult` | governance-socguard | PROVEN / UNIT-PASSED | Explicabilité/traçabilité enrichies. Critère : sortie d'admission auditable par action. |
| 12 | Governance / SocGuard (`governance-socguard`) | Politiques, rôles/scopes, réservation, cycle de vie | `GovernanceRequest`→`Decision` | identity-permissions | PROVEN / UNIT-PASSED | Uniformiser avec l'ancien système. Critère : un seul chemin de décision. |
| 26 | Identity / Permissions (`identity-permissions`) | Principal/tenant/session, fail-closed | `BearerToken`→`AuthContext` | — | PROVEN / **PROVEN-LIVE** | (isolation tenant prouvée). Critère : maintenu. |
| 24 | Observability / Audit (`observability-audit`) | Journal d'événements, attestations, reconstruction | `EventRecord`→`AuditTrail` ; `runtime:read` | operator-core | IMPLEMENTED / CONTRACT-PROVEN | **Reconstruction depuis l'UI absente**. Critère : relire un audit ordonné d'une mission réelle via API + vue. (Dépend de #1 pour l'entrée). |
| 9 | Approval / Risk (`approval-risk-engine`) | Évaluation risque + approbation hiérarchisée | `ActionRequest`→`ApprovalResult` | governance, decision | PROVEN / UNIT-PASSED | Risque branché sur **actions sensibles d'écriture** (read-only prouvé). Critère : gate sur `file.write`/`code.execute`. |
| 21 | Tool Registry / Exec (`tool-registry`) | Registre outils + validation contrat + fail-closed inconnu | `ToolCall`→`ToolResult` ; 11 outils | governance, identity | PROVEN / **PROVEN-LIVE** | Sortie d'outil **observée depuis le cockpit** = NOT_PROVEN. Critère : couverture par #1. |

### Famille B — Cognition & orchestration

| # | Moteur (id) | Finalité | Dépend | État | Travaux → critères |
|--|--|--|--|--|--|
| 3 | Planner / Goal (`planner-goal`) | Décomposer une mission en DAG de sous-tâches + routage | cloud-llm-gateway | IMPLEMENTED / CONTRACT-PROVEN | Plan ancré sur LLM réel `BLOCKED` (D6). Repli : plan **déterministe** gouverné prouvable maintenant. |
| 4 | Execution / Observation Loop (`execution-observation-loop`) | Boucle déterministe + observation + réentrée ; 9 outils | operator-core, planner | **PROVEN** / PROVEN-LIVE | Retry/itération autonome **volontairement absents** (choix gouverné, §LOT 17). |
| 7 | Workflow / Persistent Operator (`workflow-persistent`) | Continuité, persistance d'état, reprise | operator-core | **PROVEN** / **PROVEN-LIVE** (LOT 20 — feature 004 clôturée) | Critère atteint : reprise contrôlée prouvée en réel (`e2e/lot20-continuation.spec.ts` 5/5, filiation 0011). Reste : pas de reprise in-memory d'un run en cours, pas d'éditeur d'overrides dans l'UI, pas d'API de lecture par conversation. |
| 8 | Proactive Engine (`proactive-engine`) | Détection échéances/blocages, réveil borné | notification, workflow | **PROVEN** / **PROVEN-LIVE** (unité 021) | Critère **atteint** : une échéance ERP, un livrable bloqué ou une demande d'approbation sont **dérivés** du dépôt déjà écrit, **persistés**, **dédupliqués** et **éteints** quand le fait disparaît — preuve live 14 OK/0 KO sur Neon. Reste : **aucun scheduler** (réveil à la demande, mesuré), et aucune exécution automatique **par construction**. |
| 13 | Agent Orchestrator (`agent-orchestrator`) | Coordination multi-agents (DAG, dispatch, agrégation) | planner | IMPLEMENTED / CONTRACT-PROVEN | DAG dynamique PARTIAL ; cockpit⇄runtime NOT_PROVEN (→ #1). |

### Famille C — Contexte, connaissance, mémoire

| # | Moteur (id) | Finalité | Dépend | État | Travaux → critères |
|--|--|--|--|--|--|
| 5 | Memory / Second Brain (`memory-second-brain`) | Mémoire long terme, rappel, consolidation | — | IMPLEMENTED / CONTRACT-PROVEN | Rappel **sémantique** dépend RAG #22. |
| 6 | Context Engine (`context-engine`) | Graphe/selection de contexte, fenêtrage | memory | PROVEN / UNIT-PASSED | Remplacer concaténations ad hoc d'ARIA (en cours). |
| 22 | RAG / Knowledge (`rag-knowledge`) | Ingestion→chunking→embedding→pgvector→retrieval | context, tool-registry | IMPLEMENTED / UNIT-PASSED | **Index vectoriel `BLOCKED`** : provider embeddings inactif. `doc.query` = référentiel DWWM builtin non vectoriel (PARTIAL). |

### Famille D — Développement logiciel

| # | Moteur (id) | Finalité | Dépend | État | Travaux → critères |
|--|--|--|--|--|--|
| 17 | Browser / Dev Tools (`browser-dev-tools`) | Code exec, git, workspace, scaffolding (5 outils) | tool-registry, operator | **PROVEN / PROVEN-LIVE** (Feature 020, 2026-10-29) | **Bascule D5 faite et mesurée** : 6 commandes du shell résolvent un outil **enregistré** (`buildDefaultRegistry()`, 10 outils) avec `risk`/`readOnly` identiques, exécution **réelle**, résultat **journalisé et relu** ; repli navigateur = opt-in `--local` étiqueté ; Python gouverné `BLOCKED` (non simulé). Portées corrigées : `tool:execute` **et** `mission:write` **et** `mission:read`. Reste : pas d'orchestration multi-étapes dans le shell, `git` non promis, preuve navigateur (écran capturé) hors périmètre. |
| 23 | Project / Workspace (`project-workspace`) | Cycle de vie projets/espaces, livrables | identity | SCAFFOLDED / CONTRACT-PROVEN | Workspace implicite unique ; **UI cockpit MISSING**. |
| 25 | Artifact / Document (`artifact-document`) | Stockage artefacts + intégrité SHA-256 | project, tool-registry | IMPLEMENTED / CONTRACT-PROVEN | Aller-retour objet **`BLOCKED`** (creds S3/upload réels non démontrés en session). |

### Famille E — Multimodalité

| # | Moteur (id) | Finalité | Dépend | État | Travaux → critères |
|--|--|--|--|--|--|
| 10 | Voice Engine (`voice-engine`) | STT/TTS/barge-in | cloud-llm, local-llm | IMPLEMENTED / **NOT_PROVEN** | Services locaux + micro/HP requis ; barge-in non trouvé. **USER-PROVEN REQUIRED**. |
| 11 | Vision Engine (`vision-engine`) | Analyse image/OCR/design IR | cloud-llm, artifact | IMPLEMENTED / UNIT-PASSED | Route Vision gouvernée absente ; OCR/vision sémantique `BLOCKED` (modèle). `image.analyze` = métadonnées seules. |

### Famille F — Intégrations & exploitation

| # | Moteur (id) | Finalité | Dépend | État | Travaux → critères |
|--|--|--|--|--|--|
| 19 | Local LLM / Brain (`local-llm`) | Inférence locale (Ollama) | cloud-llm | SCAFFOLDED / CONTRACT-PROVEN | **`BLOCKED`** : service Ollama + modèles non vérifiés sur cible (D6). |
| 20 | Cloud LLM Gateway / Router (`cloud-llm-gateway`) | Passerelle LLM cloud + routing/réservation/fallback | governance | SCAFFOLDED / CONTRACT-PROVEN | **`BLOCKED`** : clés + e2e payant non exécuté (D6). **Goulot cognitif** (#3/#13/#10/#11/#19 en dépendent). |
| 14 | CRM Engine (`crm-engine`) | Prospects/pipeline/contacts | identity, project | SCAFFOLDED / CONTRACT-PROVEN | Passer sous edge gouverné (D2). |
| 15 | ERP Engine (`erp-engine`) | Factures/devis/commandes/finance | crm, identity | SCAFFOLDED / CONTRACT-PROVEN | Réconciliation vNext↔legacy sous gouvernance. |
| 16 | Production Engine (`production-engine`) | Livrables/temps/progression | project, artifact | SCAFFOLDED / CONTRACT-PROVEN | Progression sur données réelles = PARTIAL. |
| 18 | Mail / Integrations (`mail-integrations`) | Boîte d'envoi gouvernée : compose, décide, confronte au transport | identity, erp, crm | **IMPLEMENTED** / **CONTRACT-PROVEN** (unité 022) | Critère **tenu par sa seconde branche** : `kernel_mail_outbox` (0021, 10 `CHECK` dont `expires_at > created_at`, index unique **partiel** de déduplication, 2 FK composites), 3 routes gouvernées (`api/mail`), 6 modules purs + dépôt tenant-first, `mailClient` pur, vue additive, preuve live 33 OK/0 KO. Reste : **aucun** transport (l'expédition écrit `blocked`), aucune réception, aucune pièce jointe, aucun renvoi automatique, `provider_unavailable` jamais observé en vif. |
| 27 | Notification / Event (`notification-event`) | Notif. autonome : déclencheurs/échéances | observability, workflow | **PROVEN** / **PROVEN-LIVE** (unité 021) | Critère **atteint** : `kernel_notifications` (0020), déduplication par index unique **partiel**, cycle lue/écartée/révoquée, 2 routes gouvernées, client pur, preuve live 14 OK/0 KO. Reste : **aucune livraison sortante** (ni mail, ni push) — 022 a livré la **file** d'envoi gouvernée de `#18`, pas un transport ; `delivery_failed` reste un contrat **non exercé**. |
| 28 | API / Integration Gateway (`api-integration-gateway`) | Passerelle unifiée : auth edge, erreurs, timeout | identity, governance | PROVEN / CONTRACT-PROVEN | Config CORS client cockpit à définir. |

## 3. Fondations transversales (déjà portées par les exigences, non réinventées)

- **Orchestration** — kernel orchestrator multi-étapes gouverné (LOT 6/7) : **PROVEN**.
- **Gouvernance/permissions** — auth/tenant/scope/risque/approbation : **PROVEN** (unit) + sessions **PROVEN-LIVE**.
- **Mémoire/données** — Neon + Drizzle ; journal d'étapes (LOT 15/16) : **PROVEN** ; RAG vectoriel `BLOCKED`.
- **Outils** — Tool Registry fail-closed : **PROVEN** ; sortie cockpit dépend de #1.
- **Observabilité** — journal/attestations présents ; **reconstruction UI MISSING** (#24).
- **Interface** — cockpit Next.js « OS navigateur » ; la voie gouvernée réelle y est **partiellement** branchée (#1 limitation).
- **Déploiement** — **`BLOCKED`** (LOT 14/P029 : contradiction `deploy-pages.yml` vs backend persistant, à solder).

## 4. Synthèse de maturité

- **24 moteurs PROVEN en maturité** (mesure du 29/10 après unité 022 : `implementationStatus` =
  PROVEN **24**, IMPLEMENTED **4**, SCAFFOLDED **1**, PLANNED **0** sur 29). Validation mesurée :
  **`PROVEN-LIVE` 23** (dont `#27` notification), **`CONTRACT-PROVEN` 2** (`#18` mail, `#28` passerelle
  HTTP — la logique est prouvée, pas une intégration réelle de bout en bout : aucun transport pour
  `#18`, aucun client CORS défini pour `#28`), **`UNIT-PASSED` 2** (`#12`, `#11`), **`NOT_PROVEN` 2**
  (`#10`, `#20`).
- **4 IMPLEMENTED** mais intégration cockpit/observabilité non démontrée : `#10` voix, `#11` vision,
  `#18` mail (contrat seul, aucun transport), `#28` passerelle HTTP.
- **1 SCAFFOLDED** `#20` cloud-llm-gateway, `BLOCKED` par D6 (fournisseur d'inférence).
- **0 moteur réellement absent** : Mail (#18) est **sorti de cette liste** en unité 022, comme
  Proactive (#8) et Notification (#27) en unité 021. Voice/Vision restent **non gouvernés** côté vNext.

**Re-mesure du 04/11/2026 (après les deux actes de base) — la synthèse de 29/10 reste lisible avec sa date, elle
est corrigée en place et non effacée (invariant 14).** Audit rejoué (`log/v8-audit-apres-12.log`) : **31** moteurs
(dont `#29` services-pricing et `#30` pipeline-suivi-echeances, entrés en vague 2) · **223** preuves déclarées ·
**209** chemins exacts · **0** imprécise · **0** introuvable · `total : 0` violation d'invariant. Statuts de
validation mesurés : **`PROVEN-LIVE` 27**, **`CONTRACT-PROVEN` 1** (`#18` mail — aucun transport), **`UNIT-PASSED` 1**
(`#11` vision — modèle non choisi), **`SCAFFOLDED`/`NOT_PROVEN`** pour `#10` voix et `#20` cloud (décision **D6**
de fournisseur, non prise par le propriétaire). Trois lignes bougent depuis le 29/10, chacune **par une preuve
jouée, pas par une décision de l'agent** : `#28` `CONTRACT-PROVEN` → **`PROVEN-LIVE`** (C-104/C-106 — passerelle
livrée-prouvée, tranche 0) ; `#29` et `#30` `UNIT-PASSED` → **`PROVEN-LIVE`** (actes **W1** et **D-1** du
propriétaire, 04/11, preuves live **22** et **30** assertions à **0 rouge**) ; `#12` `UNIT-PASSED` →
**`PROVEN-LIVE`** sur les deux preuves **préexistantes** jouées ce jour : `scripts/verify-approval-live.ts`
**14 PASS / 0 FAIL** (`log/v8-verify-approval-live.log`) et `scripts/verify-routes-governed-live.ts`
**72 assertions `OK`, `RÉSULTAT : 100 % OK (0 pas dit non jouable)`, résidu zéro**
(`log/v8-verify-routes-governed-live.log`) — et, comme pour `#06` en son temps, **la responsabilité que la preuve
ne couvre pas est retirée de la liste plutôt que traînée sous un statut « exécuté »** : « réservation de
ressources » reste **non implémentée** (aucun `ReservationLedger`, mesure feature 017) et la limitation le dit.
**Ce que la verte n'achète pas** : `#10`, `#11`, `#18`, `#20` **ne sont pas** relevés — ils butent sur un
fournisseur, un modèle ou un transport que **le propriétaire n'a pas nommés**, et un statut ne se décrète pas
pour remplir une colonne.

Ce n'est **pas** « 28 moteurs terminés ». Les deux plus forts déblocages par moteur déjà prouvé
ont été exécutés : l'**intégration cockpit↔noyau (#1, LOT 19)** a converti la limitation
`NOT_PROVEN` du cockpit en preuve `PROVEN-LIVE`, et la **reprise persistée (#7, LOT 20)**
s'appuie dessus. Le prochain déblocage sans dépendance externe est la **reconstruction
d'audit depuis l'UI (#24)** : elle rend observables les sorties réelles de presque tous les
autres moteurs, sans dépendance payante/externe.

## 5. Nomenclature des phases moteur (arrêtée le 27/10/2026 — post-LOT 20, consolidée LOT 21)

Une **phase moteur** = un moteur principal du plan initial (`KELYOS_PHASE_0_AUDIT.md` §E,
numéros 1–28 conservés comme `legacyNumber` dans `src/lib/catalogue/engines.ts`). Les fondations
transversales indispensables sont intégrées à la phase qui en a besoin. Les spécifications
Spec Kit existantes mapping : feature **003** = PHASE MOTEUR 01 (clôturée PROVEN, LOT 19) ;
feature **004** = PHASE MOTEUR 07 (`workflow-persistent`, clôturée **PROVEN-LIVE** LOT 20 —
`e2e/lot20-continuation.spec.ts` 5/5 sur serveur réel + Neon). Sélection toujours conduite
**par dépendances documentées** (jamais par ordre ni facilité de test) ; la consolidation
LOT 21 confirme le classement des candidats 29–60 en §6 et n'ouvre **aucune** phase
spécialisée supplémentaire (ADR-0003 D-CAT-4).

| Phase | Moteur (nom exact §E) | id catalogue | Dépend (bloquants) | Statut d'entrée de phase |
|--|--|--|--|--|
| PHASE MOTEUR 01 | Operator Core | `operator-core` | — (fondations #12/#21/#26 prouvées) | **PROVEN** (noyau + cockpit, LOT 19) — **clôturée** |
| PHASE MOTEUR 02 | Decision Engine | `decision-engine` | #12 | PROVEN (admission) — reste : explicabilité/traçabilité enrichies |
| PHASE MOTEUR 03 | Planner / Goal | `planner-goal` | #20 (D6 **ratifiée**) | **PROVEN-LIVE** (Feature 006 : `src/lib/planner` + route `/api/planner/mission`, cerveau Ollama local produit un plan gouverné admis fail-closed, exécuté par la voie orchestrée #01 — e2e `e2e/planner-ollama.spec.ts` 4/4 sur serveur réel+Ollama). Reste : branchement sur une commande UI cockpit explicite (additif, volontairement non fait — ne régresse pas la voie déterministe prouvée LOT 19/20) |
| PHASE MOTEUR 04 | Execution / Observation Loop | `execution-observation-loop` | #1, #3 | PROVEN-LIVE (boucle + journal persistant LOT 15/16) |
| PHASE MOTEUR 05 | Memory / Second Brain | `memory-second-brain` | — (rappel sémantique → #22) | IMPLEMENTED / CONTRACT-PROVEN |
| PHASE MOTEUR 06 | Context Engine | `context-engine` | #5 | PROVEN (unit) |
| PHASE MOTEUR 07 | Workflow / Persistent Operator | `workflow-persistent` | #1 | **PROVEN-LIVE** (feature 004, LOT 20) — **clôturée** |
| PHASE MOTEUR 08 | Proactive Engine | `proactive-engine` | #27, #7 | **PROVEN-LIVE** (unité 021 / `specs/021`) — le réveil est déterministe et borné, **sans scheduler** ; reste à en faire une **cadence** si le produit en décide un jour (D7 résiduel) |
| PHASE MOTEUR 09 | Approval / Risk Engine | `approval-risk-engine` | #12, #2 | PROVEN (read-only) — reste : gate sur outils d'écriture |
| PHASE MOTEUR 10 | Voice Engine | `voice-engine` | #20, #19 | BLOCKED / USER-PROVEN REQUIRED (services locaux + matériel) |
| PHASE MOTEUR 11 | Vision Engine | `vision-engine` | #20, #25 | PARTIAL — OCR/vision sémantique BLOCKED (modèle) |
| PHASE MOTEUR 12 | Governance / SocGuard | `governance-socguard` | #26 | PROVEN (unit) |
| PHASE MOTEUR 13 | Agent Orchestrator | `agent-orchestrator` | #3 | IMPLEMENTED — cockpit⇄runtime couvert par #01 ; DAG dynamique PARTIAL |
| PHASE MOTEUR 14 | CRM Engine | `crm-engine` | #26, #23 | SCAFFOLDED — re-homing sous edge gouverné (D2) |
| PHASE MOTEUR 15 | ERP Engine | `erp-engine` | #14, #26 | SCAFFOLDED |
| PHASE MOTEUR 16 | Production Engine | `production-engine` | #23, #25 | SCAFFOLDED |
| PHASE MOTEUR 17 | Browser / Dev Tools | `browser-dev-tools` | #21, #1 | **PROVEN-LIVE** — bascule D5 **livrée** par Feature 020 (2026-10-29) : `specs/020-bascule-outils-dev-gouvernes`, `scripts/verify-devtools-live.ts` 13 OK/0 KO |
| PHASE MOTEUR 18 | Mail / intégrations | `mail-integrations` | #26, #15, #14 | **CONTRACT-PROVEN** — unité 022 (`specs/022-mail-gouverne`, 2026-10-29) : exigences écrites, contrat `MailTransport` **isolé**, composition/déduplication/décision humaine/péremption dérivée **prouvées en vif** (33 OK/0 KO) ; l'expédition écrit `blocked` + `smtp_not_configured` — le fournisseur reste **absent, jamais simulé** |
| PHASE MOTEUR 19 | Local LLM / Local Brain | `local-llm` | #20 (D6 **ratifiée**) | **PROVEN** (Feature 006 : `src/lib/planner/providers/ollama.ts` — fournisseur local RÉEL exécuté dans le dépôt, génération JSON + embeddings `nomic-embed-text` 768 dims, testé en unitaire ET en vif via l'e2e planificateur ; remplace la référence fantôme). Reste : consommation effective des embeddings par le RAG #22 (phase séparée) |
| PHASE MOTEUR 20 | Cloud LLM Gateway / Model Router | `cloud-llm-gateway` | #12 (D6) | BLOCKED — clés/coût ; goulot cognitif de #03/#10/#11/#13/#19 |
| PHASE MOTEUR 21 | Tool Registry / Exec | `tool-registry` | #12, #26 | PROVEN-LIVE |
| PHASE MOTEUR 22 | RAG / Knowledge | `rag-knowledge` | #6, #21 (+ embeddings) | PARTIAL — index vectoriel BLOCKED (provider inactif) |
| PHASE MOTEUR 23 | Project / Workspace | `project-workspace` | #26 | SCAFFOLDED — UI cockpit MISSING |
| PHASE MOTEUR 24 | Observability / Audit | `observability-audit` | #1 | IMPLEMENTED — reconstruction depuis l'UI restante |
| PHASE MOTEUR 25 | Artifact / Document | `artifact-document` | #23, #21 (+ S3) | PARTIAL — aller-retour objet à re-prouver |
| PHASE MOTEUR 26 | Identity / Permissions | `identity-permissions` | — | PROVEN-LIVE |
| PHASE MOTEUR 27 | Notification / Event | `notification-event` | #24, #7 | **PROVEN-LIVE** (unité 021) — persistance gouvernée et cycle de vie prouvés ; la **diffusion** (mail/push/webhook) reste hors périmètre (unité 022) |
| PHASE MOTEUR 28 | API / Integration Gateway | `api-integration-gateway` | #26, #12 | PROVEN (vNext) — hors périmètre dépôt aria, CORS à définir |

**Règle de sélection des prochaines phases** (dérivée de l'état réel ci-dessus) : une phase
déblocable = toutes ses dépendances sont `PROVEN`/`PROVEN-LIVE` **et** aucun de ses blocages n'est
externe non tranché (D6/D7) sans décision du décideur. État : **01 et 07 sont clôturées**
(LOT 19/20, PROVEN-LIVE). Ordre de déblocage recommandé : **24** (reconstruction d'audit depuis
l'UI — dépend #1, prouvé ; convertit aussi les sorties des autres moteurs en preuves
observables), puis **02/09** (enrichissements gouvernance — dépendent #12/#2 prouvés ; le
gate d'écriture de 09 conditionne l'ouverture des phases de développement 17/21), puis
**05/06** (mémoire/contexte réels). **Mise à jour Feature 006 (2026-10-28) : D6 étant
ratifiée et le service Ollama vérifié, les phases 03 et 19 sont passées `PROVEN`/`PROVEN-LIVE`
et sortent de la liste bloquée.** Les phases
08, 10, 11, 18, 20, 22, 27 restent **BLOCKED/faute de décision documentée** (D6 résiduelle/cloud, D7/provider) —
les spécifier exige un arbitrage du décideur, pas une hypothèse de l'implémenteur.

## 6. Catalogue consolidé — candidats spécialisés 29–60 (matrice de non-duplication, LOT 21)

Décision d'architecture : **ADR-0003 D-CAT-1**. Le catalogue runtime (`engines.ts`) reste
strictement les 28 historiques ; ce tableau est la trace de l'étude des 32 candidats.
Statuts : `CAPACITÉ` (dévolue à un moteur hôte existant) · `SKILL` (ressource de
développement `.agent/skills`, sans droit propre) · `SERVICE PARTAGÉ` (mécanisme transverse)
· `FRONTEND` (flux d'écran appelant plusieurs moteurs) · `MOTEUR AUTONOME CANDIDAT`
(responsabilité métier distincte **et** prérequis externe non tranché — n'ouvre pas une
phase, attend une décision D2/D6/D7 du décideur). **Aucun candidat n'est retenu comme
moteur autonome aujourd'hui.**

Preuves d'inventaire vérifiées localement : `.qoder/skills` ≡ `.agent/skills` (mêmes 37
répertoires) ; `scripts/verify-skill-inventory.mjs` ; `SKILLS` = 37 entrées, 33 dans
`.qoder/keep.txt`.

| N° | Candidat | Statut | Hôte / mécanisme | Justification (état réel du dépôt) |
|--|--|--|--|--|
| 29 | Requirements & Specification | CAPACITÉ | #3 Planner/Goal + #25 Artifact | La production de spec est un artefact documenté + une entrée de planif ; Spec Kit régit déjà le « quoi » ; pas d'autorité ni d'outil distinct. |
| 30 | UX Research & Journey | FRONTEND + SKILL | `ui-ux-designer`, `design-system-selector` (reliés #11) | Recherche utilisateur = procédure LLM + restitution dans les écrans projet ; pas de données ni permissions propres. |
| 31 | UI & Design System | SKILL → CAPACITÉ #17 | `tailwind-design-system`, `design-system-selector` ; `postcss.config.mjs` réel | Le dépôt possède déjà la pile design system ; la « génération de système » est un savoir-faire, pas un sous-système. |
| 32 | Figma & Prototyping | MOTEUR AUTONOME CANDIDAT (différé) | #28 API Gateway (futur connecteur) | Dépend d'une API tierce + comptes non documentés ; devient une intégration du gateway, pas un moteur, tant que le fournisseur n'est pas décidé. |
| 33 | Software Architecture | SKILL | `backend-architect`, `database-architect` | Expertise de conseil sans boucle d'exécution propre ; les décisions vivent dans `docs/adr/`. |
| 34 | Frontend Development | CAPACITÉ #17 | `browser-dev-tools` (`file.write`, `code.execute`) + skills TS/Next | Outils et boucle d'exécution existants (`tool-registry` PROVEN-LIVE) ; écran `Code.tsx` présent (double voie séparée, D5). Depuis 020, le **shell** (`Terminal.tsx`) pilote la voie gouvernée **par défaut**. |
| 35 | Backend & API Development | CAPACITÉ #17/#21 + SKILL | `api-design-principles`, `nodejs-backend-patterns` | idem 34 ; la conception d'API est documentée par skill. |
| 36 | Database Engineering | SKILL → CAPACITÉ #22/#23 | `postgresql`, `sql-optimization-patterns`, `database-admin` ; Drizzle/Neon réels | Le schéma et les migrations sont un atelier, pas un moteur ; l'accès données passe l'autorité kernel (#3 D3). |
| 37 | Code Generation & Refactoring | CAPACITÉ #17/#4 | forge `run_js`, `execution-observation-loop` PROVEN-LIVE | Existe (ADR-0002 effets réels) ; reste à basculer sous voie gouvernée #1 (critère phase 17). |
| 38 | Code Review & Maintenance | SKILL + CAPACITÉ #9/#24 | `CodeReview`/review gouvernée par `approval-risk-engine` | réviser = jugement + trace d'audit ; pas d'autorité d'exécution nouvelle. |
| 39 | QA & Test Automation | CAPACITÉ #17 | `test.run` (outil rattaché au catalogue), `e2e-testing-patterns`, `unit-testing-test-generate` ; `vitest`+Playwright réels | La machine à tests existe et tourne ; l'automatisation additionnelle est du skill. |
| 40 | Application Security | CAPACITÉ #12/#9 + SKILL | `governance-socguard`, `approval-risk-engine` (PROVEN) ; 8 skills sécurité (keep list) | déjà prouvé en admission/gouvernance ; l'audit SAST est procédure (`sast-configuration` dans `ci.yml`). |
| 41 | Accessibility | SKILL + DOCUMENTATION #25 | skills RGAA/WCAG/screen-reader ; `docs/declaration-accessibilite.md` | production = audit documenté ; pas de runtime dédié. |
| 42 | Performance & Web Vitals | MOTEUR AUTONOME CANDIDAT (différé) | hôte naturel #24 Observability | exige un collecteur de métriques réelles (CrUX/Lighthouse service) non configuré → prérequis externe, pas de phase. |
| 43 | SEO & Content Optimization | CAPACITÉ #22/#25 | corpus DWWM builtin (`doc.query`) | sans API données réelles, c'est de la rédaction guidée par connaissance existante. |
| 44 | Media & Asset Production | CAPACITÉ #25/#11 | route `/api/image` réelle, `AsyncImage`, artefacts SHA-256 | producteur d'actifs déjà présent ; l'extension « campagne média » est un workflow UI. |
| 45 | Technical Documentation | CAPACITÉ #25 | `mermaid-expert`, `/api/artifacts` | la génération de doc est une sortie d'artefact. |
| 46 | Business Document | CAPACITÉ #25 + #15 (devis/factures) | ERP scaffoldé (`erp-engine`) | les documents métier sont des artefacts ; la verticale ERP attend son re-homing D2. |
| 47 | DevOps & Release | CAPACITÉ #16 | `production-engine` (SCAFFOLDED), `.github/workflows` | la chaîne existe (CI + porte déploiement P029 `BLOCKED` — contradiction à solder, décision décideur). |
| 48 | External Integration | DOUBLON assumé → #28 | `api-integration-gateway` | c'est la définition même du #28 ; écarté pour éviter un jumeau. |
| 49 | Runtime Diagnostics & Recovery | CAPACITÉ #24 | réconciliation/crash recovery **prouvés** (`reconcile-incoherence-real.ts` 11/11, journal LOT 15/16) | la reprise existe côté kernel ; la détection d'**échéance/blocage** est livrée (021 : #27+#8), mais la détection d'**anomalies runtime** reste travail de la phase 24. |
| 50 | Estimation & Quotation | CAPACITÉ #15 | ERP (devis) | même domaine métier que l'ERP ; pas de responsabilité distincte. |
| 51 | Scheduling & Capacity | CAPACITÉ #8/#27 (futurs) | Proactive/Notification sont **livrés** (021) ; la **cadence** (`scheduler + file`) reste absente | le réveil prouvé est **à la demande** : planifier exige une infrastructure que le dépôt n'a pas, et le prompt déclencheur n'en promet pas — suit la phase 08/27, pas une phase propre. |
| 52 | Client Portal & Collaboration | MOTEUR AUTONOME CANDIDAT (différé) | extension #26 (principal « client ») + #23 multi-workspaces | exige un modèle d'identité multi-tenant-client non documenté (D4 étendu) ; décision décideur requise. |
| 53 | Business Analytics | CAPACITÉ #24 | étendues de requêtes sur les tables kernel | analytics = lecture journalisée sur les données verticales (#14–16) ; rien d'exécutoire de neuf. |
| 54 | Support & Incident | CAPACITÉ #18 | Mail **`CONTRACT-PROVEN`** (022) : l'**émission** est gouvernée, la **réception** reste absente | un ticketing exige un canal de **réception** : #18 livre une boîte d'**envoi** bornée et décidée, pas la lecture d'une boîte entrante (ni IMAP ni webhook entrant) ; la coquille n'est donc levée qu'à moitié. |
| 55 | Skill Management | SERVICE PARTAGÉ (déjà en cours) | `src/lib/catalogue/` : `SKILLS` (37) + `validateSkillLoad` + `/api/runtime/catalogue/skills` | c'est une compilation de services catalogue existants ; reste la **journalisation d'utilisation** (étape 7, `NOT_PROVEN`) à livrer en capacité #12/#24 — voir ADR-0003 D-CAT-2. |
| 56 | Prompt & Model Evaluation | MOTEUR AUTONOME CANDIDAT (différé) | #20 Cloud LLM Gateway | évaluer des prompts exige une activité LLM réelle mesurable → `BLOCKED` D6 (aucune consommation de crédits en mission de consolidation). |
| 57 | OCR & Document Intelligence | DOUBLON → #11 | `vision-engine` (OCR déjà consigné `BLOCKED` modèle) | le candidat et son blocage sont exactement ceux du #11 ; fusion. |
| 58 | Speech & Real-Time | DOUBLON → #10 | `voice-engine` (`NOT_PROVEN`, USER-PROVEN REQUIRED) | idem ; fusion, le blocage matériel/service reste celui du #10. |
| 59 | Visual Design & Screenshot-to-UI | CAPACITÉ #11 | `vision-engine` + `ui-ux-designer` ; screenshots `public/screenshots/` réels | analyse image → consigne design = boucle vision existante ; l'écran « capture→UI » est une fonction frontend. |
| 60 | Localization & Translation | CAPACITÉ #25 | génération de variantes d'artefacts | traduction = production documentaire ; pas de données ni droit propres. |

**Lecture** : 0 moteur autonome ajouté · 15 `CAPACITÉ` · 6 `SKILL` (ou SKILL→CAPACITÉ) ·
2 `FRONTEND` · 1 `SERVICE PARTAGÉ` · 3 `DOUBLON` fusionnés (#48→#28, #57→#11, #58→#10) ·
4 `MOTEUR AUTONOME CANDIDAT` différés par prérequis externe/décision (32, 42, 52, 56).
Les blocages consignés ici empêchent toute déclaration `PROVEN` pour ces capacités ; ils
ne bloquent pas le travail autonome des phases hôtes.

## 7. Critères d'intégration frontend — définition + évaluation sur l'existant (LOT 21)

Contrat d'audit (ADR-0003 D-CAT-3), appliqué aux capacités réellement branchées.
Une capacité n'est « intégrée » que si les 10 points sont vérifiés sur parcours utilisateur ;
sinon elle reste `CONTRACT-PROVEN` (API) ou `MISSING` (pas de parcours).

| # | Critère | Voie orchestrée gouvernée (Agents.tsx / Dashboard.tsx) | Écart vérifié à corriger |
|--|--|--|--|
| 1 | Entrée utilisateur identifiable | OUI — lancement « Orchestré » (`orchestrated-launch`), reprise (`orchestrated-continuation`) | — |
| 2 | Appel à une API/contrat backend existant | OUI — `cockpitClient` → `/api/cockpit/missions/orchestrated*` | — |
| 3 | Passage par l'autorité d'exécution gouvernée | OUI — submit kernel 202 + fire-and-forget, SM1 unique | — |
| 4 | Identité/tenant/scope/permissions vérifiés | OUI — session HttpOnly, `requireScope`, fail-closed 401 (prouvé e2e LOT 19/20) | — |
| 5 | États de chargement/progression | PARTIEL — statut pollé + journal rendu ; pas de progression par étape en direct | étape par étape : afficher l'avancement depuis le journal (phase 24) |
| 6 | Erreurs/annulation/résultats incertains | OUI — verdicts LOT 17 rendus verbatim, garde anti-double-soumission, 409/401 affichés | — |
| 7 | Présentation des résultats réellement renvoyés | OUI — principe d'honnêteté testé (non-succès jamais rendu succès) | — |
| 8 | Persistance historique/artefacts | OUI — Neon + journal d'étapes relus côté client | — |
| 9 | Tests adaptés au risque | OUI — unit + store + e2e réel (lot18/lot20 5/5) | — |
| 10 | Aucune donnée sensible exposée | OUI — enveloppes d'erreur sans fuite d'existence (404), aucun secret en UI | — |

**Écart LOT 21 → raccordé LOT 22 (P037) → VALIDÉ E2E LOT 23 (P038, PROVEN-LIVE)** : les trois
consommateurs UI manquants ont été raccordés **dans le cockpit existant, sans refonte** (matrice
d'intégration §5 LOT 22 produite avant tout changement frontend), puis **revécus en navigation
réelle par LOT 23** (Playwright 12/12 contre backend RÉEL + Neon + session démo) :
- `/api/runtime/engines` — **désormais consommé** par `CatalogueSection.tsx` intégré
  DANS `Dashboard.tsx` (onglet « Moteurs », recherche + filtres, ton honnête par statut).
  Contrat **étendu de façon additive** (`EngineStatusSummary` : description/responsibilities/
  dependencies/limitations, sans secret ni chemin). Consommation réelle vérifiée par tests
  unitaires (`catalogueClient.test.ts`, 19) **puis revécue en Playwright par LOT 23**
  (C1 charge réelle + GET 200, C2 non-régression nav, C3/C4 recherche+filtres) →
  parcours UI **PROVEN-LIVE**. Candidats 29–60 exclus
  (caption explicite + test `legacyNumber > 28` absent) — D-CAT-1 respecté.
- `/api/runtime/catalogue/skills` — **désormais consommé** (onglet « Skills » de la même
  section). `toSkillView` **assainit** : `path`/`scripts`/`provenance` NE sortent pas de la
  route vers la vue (prouvé en test). Skills présentés comme ressources de développement
  sans droits propres, **jamais exécutés** par cette vue ; l'étape 7 (journalisation) reste
  `NOT_PROVEN` et n'est pas revendiquée — D-CAT-2 respecté.
  **⚠ Défaut réel découvert en LOT 23 :** l'endpoint `/api/runtime/catalogue/skills`
  renvoyait **404 sur le serveur vivant** — le sous-chemin n'existait que comme `case` mort
  dans le `switch` de `catalogue/route.ts` (l'App Router ne route pas un chemin imbriqué via
  un unique `route.ts`) ; les unit LOT 22 mockaient `fetch` et ne pouvaient le voir. Corrigé
  par une **vraie route** `skills/route.ts` (+ verrou unitaire de régression `route.test.ts`) ;
  le sanitizer `toSkillView` est réappliqué **à la frontière API** (défense en profondeur).
  C5 (chargement réel) + C6 (aucune fuite DOM/API) **PROVEN-LIVE** en LOT 23.
- `Code.tsx` (D5) — une **voie gouvernée optionnelle** (« Run (gouverné) ») raccordée à
  l'outil réel `code.execute` via le contrat mission PROVEN-LIVE (`ensureDemoSession →
  createGovernedMission → executeGovernedMission → readGovernedMission`, `runGovernedCode`
  dans le store). La **voie navigateur locale est préservée** (non arrachée) ; les deux
  sorts sont rendus distincts (en-tête « Output · gouverné (noyau) » vs « local (navigateur) »,
  3 verdicts succès/erreur runtime/refus). Périmètre **JavaScript uniquement** : l'outil
  serveur est JS-only → **voie gouvernée Python = BLOCKED**, explicitement non simulée.
  Câblage UI `UNIT-PASSED` (`useKelyos.code.test.ts`, 6) **puis revécu en Playwright par
  LOT 23 → parcours gouverné PROVEN-LIVE** : J1 succès nominal RÉEL (marqueur `console.log` +
  valeur d'achèvement `42` + id de mission rendus depuis le serveur, `vm.Script` = dernière
  EXPRESSION, pas de `return` top-level), J2 erreur runtime RÉELLE (throw serveur → verdict
  erreur, aucun faux succès), J3 Python gouverné **BLOCKED** (bouton disabled), J4 exécution
  sans session → **401** (scope non contournable).
  **Décision LOT 23 §8 — bascule du mode gouverné EN DÉFAUT : REFUSÉE (prérequis non
  satisfaits).** L'exécution gouvernée est prouvée, mais elle dépend d'une session démo
  fail-closed hors production (`KELYOS_DEMO_ENABLED`) indisponible pour un utilisateur final ;
  la rendre défaut casserait l'exécution des non-authentifiés et régresserait Python. Neutraliser
  cette garde pour passer vert est interdit. Le gouverné JS **reste un opt-in explicite** ; le
  mode local demeure le défaut universel. Réversible, non destructif.

Règle conservée : **pas une page par moteur** — l'intégration se fait dans un onglet du
Dashboard existant et dans l'app Code existante, jamais par un nouvel écran/une nouvelle
entrée de navigation. #12/#21/#26/#28 n'ont toujours pas d'écran propre et n'en ont pas
besoin ; plusieurs moteurs servent un même flux (mission → journal → reprise).

