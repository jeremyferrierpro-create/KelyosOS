# Audit fonctionnel KelyOS — état réel du produit

**Date :** 28 octobre 2026 · **Méthode :** lecture de code + vérification à l'exécution (base Neon réelle, inventaire filesystem réel). **Périmètre :** frontend (fonctionnel uniquement — aucun examen design/couleurs/concept), backend/noyau, base de données, moteurs, skills, plan d'implémentation initial. **Aucune ligne de code applicatif n'a été modifiée par cet audit.**

**Niveaux de preuve employés :**
- `PROVEN` — démontré par du code présent dans le dépôt **et** exécuté/vérifié lors de cet audit.
- `PARTIAL` — le mécanisme existe mais son alimentation, ou sa portée, est incomplète.
- `NOT_PROVEN` — affirmé par la documentation/le catalogue, **introuvable dans le dépôt**.

---

## 1. Verdict en une phrase

Le diagnostic « coquille vide » est **moitié exact, moitié injuste**.

- **Ce qui est vide (PROVEN du diagnostic)** : la couche *métier agence* et la couche *cognition*. `projects`, `missions`, `artifacts`, `agent_logs`, `settings` contiennent **0 ligne**. Aucun planificateur LLM n'existe : le cerveau par défaut du cockpit est un générateur de phrases aléatoires ([`src/lib/simEngine.ts`](file:///d:/ALL_JARVIS/aria/src/lib/simEngine.ts)), et la voie gouvernée joue un **script de démonstration à 2 étapes codé en dur**.
- **Ce qui n'est pas vide (en porte à faux avec le diagnostic)** : le *squelette d'exécution gouvernée* est réel, persisté et éprouvé — 120 missions orchestrées, 74 étapes journalisées, 38 événements d'audit, 3 tenants, 502 sessions dans la base de production ; 11 outils serveur réels ; authentification Argon2id + HMAC ; orchestration DAG avec timeout, annulation et reprise contrôlée.

Autrement dit : **KelyOS a un système nerveux moteur fonctionnel, et pas de cerveau.** Ce n'est pas une maquette — c'est une infrastructure sans cognition ni données métier.

---

## 2. Frontend (fonctionnel)

| Élément | Verdict | Réalité observée |
|---|---|---|
| 8 mini-apps montées ([`registry.tsx`](file:///d:/ALL_JARVIS/aria/src/components/apps/registry.tsx)) | `PROVEN` (montage) | Toutes rendues, toutes câblées au store |
| Assistant (texte) | `PARTIAL` | `sendChat` → `think()` : local (WebLLM) ou BYO-clé (OpenAI/Anthropic), **sinon retourne `null` et retombe sur `simEngine`** |
| Voice Orb (voix) | `PARTIAL` | Web Speech API du navigateur ([`voice.ts`](file:///d:/ALL_JARVIS/aria/src/lib/voice.ts)) → `sendChat` → TTS navigateur. `listen()` fixe **`rec.lang = "en-US"`** (l.87) : non piloteable en français. Dépend du navigateur (Chromium) et de la présence d'une clé (sinon réponse simulée) |
| Terminal | `PARTIAL` | Shell **factice** : commandes locales (`help`, `ls`, `cat` sur le store) + `js`→ exécution JS réelle, `py`→ CPython/WASM réel, `run`/`ask`→ délégation au store. N'est **pas** un shell système |
| Code | `PROVEN` (partiel) | Bouton exécution → `runGovernedCode` → outil serveur `code.execute` (VM sandboxée). **JavaScript uniquement** — le catalogue annonce Python |
| Agents | `PARTIAL` | 3 voies : `runMission` (sim/LLM), `runGovernedMission` (`system.info` démo), `runGovernedOrchestrated` (**plan codé en dur `system.info` → `system.info`**) |
| Dashboard / Catalogue | `PROVEN` | Lit le catalogue des 29 moteurs et le balayage d'intégrité |
| Files / Notes / Graph | `PARTIAL` | CRUD local (Zustand `persist` → localStorage) ; persistance serveur appelée mais table `artifacts` = 0 ligne |
| Settings (cerveau) | `PROVEN` | Sélecteur `simulated` / `local` / `api`, clé API stockée côté serveur chiffrée (AES-256-GCM), non conservée en clair dans le navigateur |

**Conclusion frontend :** la navigation, le pilotage clavier/souris/voix et les sortie d'exécution réelle existent. Ce qui manque n'est pas du code d'interface : c'est **une intention de produit** (aucune vue ne porte les objets agence — client, devis, projet, livrable, validation humaine).

---

## 3. Backend / noyau gouverné

**Réel et vérifié (`PROVEN`) :**
- Registre d'outils serveur : 11 outils effectivement enregistrés par [`buildDefaultRegistry()`](file:///d:/ALL_JARVIS/aria/src/lib/kernel/tools.ts#L185-L209) — `project.analyze`, `system.info`, `test.sleep` (non-prod), `code.execute`, `test.run`, `file.write`, `skill.load`, `doc.query`, `image.analyze`, `code.analyze`.
- exécution fail-closed : existence outil → autorisation → validation des arguments **avant** dispatch ; état terminal toujours persisté via CAS ([`execution.ts`](file:///d:/ALL_JARVIS/aria/src/lib/kernel/execution.ts)).
- Orchestration multi-étapes en DAG avec résolution de dépendances (`$ref:`), timeout par étape et global, annulation inter-processus par relecture DB, journal d'étapes, reprise contrôlée par mission enfant ([`orchestrator.ts`](file:///d:/ALL_JARVIS/aria/src/lib/kernel/orchestrator.ts), [`step-journal.ts`](file:///d:/ALL_JARVIS/aria/src/lib/kernel/step-journal.ts), [`continuation.ts`](file:///d:/ALL_JARVIS/aria/src/lib/kernel/continuation.ts)).
- Identité : tenants / principaux / sessions, hash Argon2id à préfixe versionné, jetons stockés sous forme HMAC-SHA256, scopes et isolation tenant.
- 32 routes API ; la voie `/api/chat` est un vrai proxy BYO-clé OpenAI/Anthropic.

**Absent (`NOT_PROVEN`) :**
- **Aucun LLM dans le noyau.** `grep openai|anthropic|ollama|llm` sur `src/lib/kernel/` ne renvoie que des commentaires et une raison de blocage. Le noyau est volontairement *brain-agnostic* (ADR-0001), mais **rien ne relie aujourd'hui la cognition à la gouvernance** : personne ne transforme un objectif utilisateur en `MissionDef`.
- **Le planificateur n'existe pas.** La voie pilotée depuis l'UI utilise 2 étapes `system.info` codées en dur ; la sélection de plan par LLM est explicitement marquée BLOCKED (décision D6).
- **Aucune file d'exécution** : l'orchestrateur est `in-memory`, porté par le cycle de vie du processus appelant. Une mission longue meurt avec la requête.
- **Aucun mécanisme de validation humaine** (approbation bloquante, file de revue, signature d'un point critique) : l'`approval-risk-engine` (#9) s'appuie sur des fichiers absents (cf. §6).

---

## 4. Base de données

Interrogation de la base Neon de production lors de l'audit :

```
agent_logs=0  artifacts=0  dwwm_chunks=0  dwwm_modules=11
kernel_credentials=0  kernel_identities=0  kernel_sessions=502
kernel_missions=15  kernel_mission_events=38
kernel_orchestrated_missions=120  kernel_orchestrated_mission_steps=74
kernel_principals=3  kernel_tenants=3
missions=0  projects=0  settings=0
EXTENSIONS : plpgsql, vector
```

- 16 tables, migrations appliquées, extension `vector` installée, index HNSW déclarés dans `drizzle/0001_cool_johnny_blaze.sql` → infrastructure `PROVEN`.
- **`dwwm_chunks = 0 ligne, 0 embedding** (cloud et local) : le RAG vectoriel est un schéma sans données. `doc.query` sert le référentiel DWWM **borné à 11 compétences, par filtrage de mots-clés** — pas de retrieval vectoriel.
- **Les tables `kernel_credentials` et `kernel_identities` sont vides** : l'authentification réelle est construite et testée, mais **aucun compte humain n'existe en base**.
- **Zéro donnée agence** : aucun projet, client, mission métier, artefact, log agent, ni réglage serveur.

---

## 5. Moteurs (29) et skills (37)

**Santé réelle du catalogue** (`implementationStatus` × 29) :

| État | Compte | Moteurs |
|---|---|---|
| PROVEN | 11 | operator-core, decision-engine, governance-socguard, identity-permissions, execution-observation-loop, workflow-persistent, approval-risk-engine, context-engine, tool-registry, api-integration-gateway, integrity-engine |
| IMPLEMENTED | 9 | observability-audit, planner-goal, agent-orchestrator, memory-second-brain, rag-knowledge, browser-dev-tools, artifact-document, **voice-engine**, vision-engine |
| SCAFFOLDED | 6 | project-workspace, local-llm, cloud-llm-gateway, crm-engine, erp-engine, production-engine |
| PLANNED | 3 | proactive-engine (#8), mail-integrations (#18), notification-event (#27) — `validationStatus: MISSING`, `evidence: []` |

**Skills :** l'inventaire est **vrai**. 37 répertoires dans `.agent/skills/`, chacun avec un `SKILL.md` substantiel (1,1 Ko à 23 Ko). Leur mode d'emploi est documentaire : `skill.load` renvoie du texte à un agent **en contexte**. Comme le produit n'a pas d'agent en contexte piloté par un LLM, **les 37 skills sont aujourd'hui inexploités en exécution réelle** (`PARTIAL`).

**Vocabulaire moteur à reprendre (audit interne du catalogue) :**
- `voice-engine` est `IMPLEMENTED` / **`NOT_PROVEN`** avec `skillRefs: []` — le seul moteur vocal du produit n'a aucune preuve d'exécution.
- `planner-goal`, `agent-orchestrator`, `memory-second-brain`, `context-engine`, `rag-knowledge` sont crédités `PROVEN`/`CONTRACT-PROVEN` alors que leurs fichiers de preuve sont hors dépôt (§6). Le statut à écrire serait `NOT_PROVEN` pour la partie cognitive.

---

## 6. Fait saillant : 34 références de preuve pointent hors du dépôt

Contrôle automatique : chaque chaîne de la field `evidence:` de [`engines.ts`](file:///d:/ALL_JARVIS/aria/src/lib/catalogue/engines.ts) qui ressemble à un fichier a été confrontée à l'arborescence réelle (`src/`, `e2e/`, `drizzle/`, `scripts/`).

**34 références sont absentes**, réparties sur **15 des 29 moteurs**, dont 5 portés `PROVEN`. Échantillon :

| Moteur (statut affiché) | Fichiers de preuve cités, introuvables |
|---|---|
| approval-risk-engine (**PROVEN**) | `governor/admission.ts`, `contracts/execution-authorization.ts`, `data/approvals.ts` |
| context-engine (**PROVEN**) | `context-resolver.ts`, `context-graph.ts`, `cognitive-context.ts` |
| observability-audit (IMPLEMENTED) | `attestation.ts`, `data/events.ts`, `execution-persistence.ts` |
| planner-goal (IMPLEMENTED) | `cognitive-planner.ts` |
| execution-observation-loop (**PROVEN**) | `execution-spine.ts`, `contracts/loop.ts` |
| memory-second-brain (IMPLEMENTED) | `memory-vertical.ts` |
| agent-orchestrator (IMPLEMENTED) | `orchestration.ts` |
| rag-knowledge (IMPLEMENTED) | pipeline `knowledge-{ingestion,chunking,embedding,retrieval,store,postgres-store,lifecycle}.ts` |
| local-llm (SCAFFOLDED) | `governor/providers/ollama.ts`, `inference-engine.ts`, `ai-engine.ts` |
| cloud-llm-gateway (SCAFFOLDED) | `gateway.ts`, `reservation.ts` |
| crm / erp / production (SCAFFOLDED) | `crm-vertical.ts`, `commercial-vertical.ts`, `production-vertical.ts` |
| artifact-document (IMPLEMENTED) | `document-vertical.ts`, `neon-object-storage.ts`, `contracts/artifact.ts` |
| project-workspace (SCAFFOLDED) | `project-vertical.ts`, `contracts/project.ts` |
| api-integration-gateway (**PROVEN**) | `server.ts` |
| voice-engine (IMPLEMENTED) | `voice-run-origin.ts` |

Ces fichiers appartenaient à l'ancienne base (le « legacy » / vNext `:4101`) **qui n'a jamais été migrée dans ce dépôt**. Le moteur `integrity-engine`, construit sur ce dépôt-ci, est le seul à avoir 5/5 références vérifiées.

**Conséquence : le dashboard affiche des taux d'opérationnalité qui ne sont pas défendables.** C'est le défaut d'intégrité le plus important trouvé par l'audit, et il touche directement la crédibilité de l'outil de pilotage.

**Outils fantômes :** le catalogue référence les outils `web_search` et `image_gen` (`tool-registry`, `execution-observation-loop`), mais ces deux outils **n'existent pas dans le registre serveur** — ils ne vivent que dans `runtime/tools.ts` (côté client) et dans un *fixture* de test. Un plan de mission gouverné qui les invoquerait échouerait en `unknown_tool`.

---

## 7. Écart avec la vision demandée

| Exigence | État | Ce qui manque précisément |
|---|---|---|
| Pilotage **voix** | `PARTIAL` | Langue `en-US` codée en dur ; pas de wake word ; pas de voix locale (STT/TTS hors navigateur) ; la voix dépend d'une clé pour ne pas mentir |
| Pilotage **texte** | `PARTIAL` | Confortable en petite conversation ; en mission, sans clé → sortie fabriquée |
| **Mini-apps embarquées** | `PROVEN` (contenant) / `NOT_PROVEN` (contenu agence) | Les 8 apps marchent ; aucune ne porte un objet métier d'agence |
| **Cognition autonome** (planifier, décider, itérer) | `NOT_PROVEN` | Aucun planificateur LLM, aucune boucle d'observation réelle, aucune file d'exécution |
| **Gestion de projet agence de bout en bout** | `NOT_PROVEN` | Modèle de données présent mais vide ; pas de cycle proposition → devis → production → livraison → facturation ; CRM/ERP/Prod/Workspace `SCAFFOLDED` |
| **Validation humaine sur points critiques** | `NOT_PROVEN` | Aucun flux d'approbation, aucune file d'attente humaine, aucune seuil de risque appliqué à une action concrète |
| **Connaissance / mémoire** (RAG) | `NOT_PROVEN` | 0 chunk, 0 embedding ; retrieval par mots-clés sur 11 compétences |
| **Intégrité des états affichés** | `PARTIAL` | Balayage réel, mais `evidence:` non vérifiée → sur-annonce systématique |

Le plan d'implémentation initial ([`docs/PLAN-ET-REGISTRE-MOTEURS-KELYOS.md`](file:///d:/ALL_JARVIS/aria/docs/PLAN-ET-REGISTRE-MOTEURS-KELYOS.md)) était **un plan de registre de moteurs**, pas un plan de produit : il ordonne 28 moteurs par profondeur technique et n'a jamais tracé le flux métier agence. C'est la raison structurelle pour laquelle 20 lots de gouvernance ont pu être livrés « PROVEN » sans que le produit devienne utilisable.

---

## 8. Feuille de route de transformation

Ordre proposé — chaque phase est une feature Spec Kit (`/speckit.specify` → inscription dans `specs/REGISTRE.md` → `/speckit.plan`), règle d'admission FR-004.

### Phase 1 — Vérité (prérequis absolu) — *1 cycle*
1. **Vérificateur d'épreuves** : contrôle automatique persistant qui échoue si une référence `evidence:` ne résout pas un fichier du dépôt (et déclare explicitement les preuves « legacy hors dépôt » comme catégorie à part).
2. **Reclassement honnête** : passer les 15 moteurs concernés à `NOT_PROVEN`/`LEGACY-EXTERNAL` pour les parties non migrées ; afficher le taux d'opérationnalité recalibré.
3. **Réserver les outils** : enregistrer `web_search` et `image_gen` comme outils serveur gouvernés réels, ou les retirer du catalogue.
   *Sortie attendue : le dashboard ne peut plus affirmer ce qui n'existe pas.*

### Phase 2 — Couche cognitive (le cerveau) — *le cœur du chantier*
4. **Découpler la décision de l'exécution** : introduire un **planificateur** qui reçoit un objectif + le catalogue d'outils et produit une `MissionDef` valide (JSON contre schéma), puis la fait valider par le pont catalogue avant dispatch.
   - Chemin recommandé par D6 : **Ollama local** (`qwen3:1.7b` + `nomic-embed-text`), avec repli BYO-clé ; le simulateur ne doit plus être atteignable depuis une voie gouvernée.
   - Contrainte : le noyau reste *brain-agnostic* (ADR-0001) — l'appel LLM vit dans une **brique de service** séparée (`src/lib/planner/`), pas dans le noyau.
5. **Boucle d'observation** : ré-injecter les sorties d'étapes réelles dans la décision suivante, avec plafond d'itérations et budget de tokens.
6. **File d'exécution persistante** : sortir l'orchestrateur du cycle requête → worker qui revendique les missions (`executor_id` existe déjà dans le schéma) et reprend après crash.
   *Sortie attendue : « prépare-moi une page de vente pour le client X » produit un plan réel, exécuté par des outils réels, journalisé.*

### Phase 3 — Agence (le métier) — *remplir les tables vides*
7. **Colonne vertébrale projet** : cycle `prospect → cadrage → proposition/devis → production → revue client → livraison → suivi`. Implémentation réelle des tables `projects` / `missions` / `artifacts` / `agent_logs` (le schéma existe déjà), avec UI dédiée dans les mini-apps.
8. **Moteurs métier** (`SCAFFOLDED` → `IMPLEMENTED`) : CRM (#14), ERP/devis-facturation (#15), Production (#16), Workspace (#23) — décision D2 (re-homing) déjà ratifiée.
9. **RAG effectif** : ingestion du référentiel (méthodo agence, DWWM, documents clients), chunking, **embedding réellement écrits dans `dwwm_chunks`**, retrieval vectoriel branché sur `doc.query`, citations.
10. **Mémoire longue durée** (#5) : persistance tenant-scopée des décisions et préférences, rappel branché sur le retrieval.

### Phase 4 — Autonomie gouvernée (les points critiques)
11. **Validation humaine** : moteur d'approbation réel — seuils de risque, actions exigeant signature humaine (publier, déployer, facturer, envoyer un mail, écrire un fichier hors périmètre), file d'attente dans l'UI, décision journalisée dans le `step-journal`, reprise contrôlée après approbation. C'est la condition de « totale autonomie sur validation humaine ».
12. **Proactivité** (#8), **mail** (#18), **notifications** (#27) : les trois `PLANNED` — réveil borné sur échéances et blocages, déclenchement d'une mission, proposition d'action.

### Phase 5 — Pilotage JARVIS
13. **Voix continue** : langue FR, Barge-in, wake word, pipeline STT/TTS local (choix des services à trancher), et **la voix pilote les commandes réelles** (ouvrir une app, lancer une mission, approuver un point critique) — pas seulement le chat.
14. **Commande vocationnelle multi-tours** : contexte persistant (`conversation_id` existe en base), anaphore, tâches longues suivies oralement.

---

## 9. Prochain pas proposé

Reprendre l'implémentation « à 100 % des moteurs » dans l'ordre du registre conduirait à reconstruire la couche qui affirme déjà à tort être prouvée. L'ordre défensif (Phase 1), puis cognitif (Phase 2), est le seul qui change l'usage du produit.

**À valider par toi :**
1. Ordre : **Phase 1 d'abord** (vérité du catalogue + outils fantômes), ou directement Phase 2 (planificateur) ?
2. Cerveau : **Ollama local** (D6 ratifiée, gratuit, hors ligne) ou BYO-clé cloud d'abord ?
3. Première verticale agence à rendre réellement opérationnelle : **prospection/devis**, **production de site**, ou **suivi livrables + validation humaine** ?

*(Cet audit est en lecture seule : aucun commit, aucune modification de code, aucune touche à l'interface.)*

---

## Addendum du 29 octobre 2026 — chiffres corrigés, affirmations dépassées

Cet audit reste valable sur son diagnostic de fond (infrastructure réelle, cognition et métier
à construire). Trois de ses chiffres et affirmations doivent être corrigés, avec la méthode qui
a produit la correction.

**1. §6 « 34 références de preuve pointent hors du dépôt » — chiffre surévalué par la méthode.**
Le contrôle d'alors comparait chaque chaîne `evidence:` à un chemin, y compris quand elle
désignait de la prose annotée (« `kernel/auth.test.ts` (181 tests) », « `src/lib/rag/*.test.ts
(unit)` », une phrase entière). Une nouvelle mesure, faite en distinguant quatre buckets
(chemin **exact** / fichier trouvé **sous un autre chemin** / **introuvable** / **prose** non
vérifiable), donne, sur les 111 preuves déclarées des 29 moteurs :

```
chemin exact résolu ............. 63
citation imprécise (nom seul) ... 15
introuvable dans le dépôt ....... 23
prose non vérifiable ............ 10
moteurs COMPLETE / PARTIELLE / SANS chemin exact : 13 / 4 / 12
```

**Conséquence la plus importante : aucun des 16 moteurs annoncés `PROVEN`/`PROVEN-LIVE` n'est
sans preuve exacte.** La phrase « dont 5 portés PROVEN » et l'exemple du §6
(« `context-engine` (**PROVEN**) : `context-resolver.ts`, `context-graph.ts`… introuvables »)
ne se vérifient plus : ces moteurs ont depuis été livrés avec leurs fichiers réels, et leurs
preuves citées résolvent. L'outil est reproduisible :
`node node_modules/tsx/dist/cli.mjs scripts/audit-catalogue-evidence.ts` ; matrice complète
dans [`docs/kelyos-transformation/REGISTRE-MOTEURS-MESURE.md`](kelyos-transformation/REGISTRE-MOTEURS-MESURE.md).
La conclusion de fond du §6 demeure valable pour les moteurs non prouvés : 23 références
fantômes, et **un** moteur (`#28 api-integration-gateway`) annonce `PROVEN` sans aucune preuve
résolue — c'est la seule sur-annonce de maturité restante.

**2. §3 « Le planificateur n'existe pas » — faux depuis la Feature 006 (P041).**
`src/lib/planner/` existe (fournisseur Ollama réel génération + embeddings, admission
fail-closed contre `buildDefaultRegistry()`, repli déterministe étiqueté) avec route gouvernée
`/api/planner/mission`, ses tests unitaires (`src/lib/planner/planner.test.ts`) et un E2E
Playwright (`e2e/planner-ollama.spec.ts`, 4/4 consigné en P041).
`#3 planner-goal` et `#19 local-llm` sont `PROVEN`/`PROVEN-LIVE`. La « Phase 2 — cerveau » du §8
est donc **engagée**, pas à faire ; reste la boucle d'observation et la file persistante (§8.5,
§8.6), qui ne sont pas prouvées.

**3. §2 et §5 — inventaires dépassés.** Les mini-apps montées sont **10** (et non 8) :
se sont ajoutées Espaces (P049-P050) et CRM (P051). Le schéma déclare **21** tables. Les lignes
§4 « `projects` = 0 », `artifacts` = 0 » Concernaient la voie *legacy* ; la voie gouvernée
`kernel_projects` est pleine et prouvée en vif (27/27), de même que la persistance
missions/artéfacts (34/34) et le CRM (67 assertions, 0 résidu). Les références fantômes
`project-vertical.ts` et `crm-vertical.ts`, citées en §6, ont été levées du catalogue.

**Point d'entrée actuel pour piloter :**
[`docs/kelyos-transformation/PLAN-IMPLEMENTATION-GLOBAL.md`](kelyos-transformation/PLAN-IMPLEMENTATION-GLOBAL.md)
(phases G1→G9 et première phase exécutable),
[`RISQUES-ET-BLOCAGES.md`](kelyos-transformation/RISQUES-ET-BLOCAGES.md) (R-01 à R-12),
[`AUDIT-SYSTEME-VOCAL.md`](kelyos-transformation/AUDIT-SYSTEME-VOCAL.md) (les 14 étapes),
[`SUIVI-COUVERTURE.md`](kelyos-transformation/SUIVI-COUVERTURE.md) (dénominateurs).

---

## Annexe — risque immédiat relevé

`git status` montre **36 fichiers modifiés et 44 chemins non suivis jamais commités** : les lots 17, 18, 20 et 23 (reprise contrôlée, authentification réelle `kernel_identities`/`kernel_credentials`, migrations `0011`/`0012`, machine à états, ratelimit, voie gouvernée du cockpit) ne vivent que dans l'arbre de travail. Le dernier commit poussé (`b4a5d2c`) ne contient que le travail Integrity Engine. Une perte de disque ou un `reset` mal placé détruirait plusieurs lots déclarés `PROVEN-LIVE` dans `specs/REGISTRE.md`. À traiter avant tout nouveau chantier (commit fractionné, sur ta demande explicite uniquement).
