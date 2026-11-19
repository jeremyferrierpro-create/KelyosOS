# Spec — Équipe d'agents de développement web (Kelyos)

- **Unité** : `specs/054-equipe-agents-dev-web` · chantier à inscrire · index à attribuer (P081)
- **Admission** : 11/11/2026, priorité déclarée du propriétaire : « Passer à la constitution de
  l'équipe d'agents » — une équipe d'IA de développement web capable de préparer des projets
  pour des clients nommés, de bout en bout.
- **Document de référence** : `docs/AUDIT-COMPLET-JARVIS-2026-11-10.md` et la base de
  connaissances AIDF sous `docs/vibecoding/`.

## 1. Existant mesuré (ne pas réinventer, modifier les prénoms des agents et concerver une parité homme / femme)

- **7 agents** déjà câblés : Atlas, Sage, Forge, Quill, Iris, Ledger, Echo — chacun avec un
  rôle dans `useKelyos`/`useOS`, routés par `brainRouter` (Ollama par rôle → OpenRouter → simulation).
- **16 applications** desktop, 89 routes gouvernées, CRM/ERP/Production joints.
- **Gouvernance** : `runGuarded`, isolation tenant, approbation #09, catalogue fermé d'outils.
- **Cerveaux** : Ollama `lfm3:1.7b` (converse), `qwen3:4b` (tools), `qwen2.5-coder:3b` (code),
  `lfm3-vl`/`lfm3-omni` (vision), `nomic-embed-text` (RAG), Speaches (voix STT/TTS).

## 2. Vision

Une équipe qui prend un brief client et produit : cadrage → spec → plan → implémentation →
relecture → devis/facturation → livraison, avec **validation humaine aux points d'engagement**.

## 3. Constitution de l'équipe — 17 agents en 3 cercles

### Cercle 1 — Livraison client (existe, à consolider)

| Agent | Rôle | Moteur dominant |
|---|---|---|
| Atlas | Orchestration des missions | converse |
| Quill | Rédaction (devis, CDC, docs) | converse |
| Ledger | Facturation, relances, échéancier | tools |
| Iris | Design, maquettes, UI | vision |

### Cercle 2 — Production logicielle (existe partiellement, à étendre)

| Agent | Rôle | Moteur dominant |
|---|---|---|
| Forge | Génération de code | code |
| Sage | Outils, intégrations, données | tools |

### Cercle 3 — Assurance & connaissance (à créer)

| Agent | Rôle proposé | Moteur dominant |
|---|---|---|
| Critic (QA) | Relecture de code/spec, tests, non-régression | code + tools |
| Archivist (AIDF) | Interroge `docs/vibecoding/`, cite les sources | converse + RAG |
| Scout (prospection) | Recherche clients, qualification | converse |
| Counsel (juridique léger) | CGV, mentions, conformité livrables | converse |
| Ops (déploiement) | Préparation mise en ligne, checklist livraison | tools |
| Data (analytique) | Métriques projet, rentabilité | tools |
| Sec (sécurité) | Revue des diffs, secrets, dépendances | code |
| Liaison (client) | Relances, points d'étape, PV | converse |

*Noms provisoires — la constitution définit les rôles, pas les libellés marketing.*

## 4. Exigences

- **FR-001** — Chaque agent a une **firme compétence** : un catalogue fermé d'outils qu'il peut
  proposer, jamais d'exécution hors `runGuarded`.
- **FR-002** — Les agents **délèguent** : un agent n'accomplit que son cercle ; le passage
  d'un livrable au suivant exige une transition nommée (brief→spec→plan→code→revue→devis).
- **FR-003** — L'AIDF est la **source de vérité documentaire** : Archivist cite les documents
  `docs/vibecoding/` ; aucun agent n'invente une méthode absente de la base.
- **FR-004** — Spécificité client : chaque projet est rattaché à un client/entreprise du CRM ;
  les livrables portent son nom ; l'ERP lit les mêmes données (jointures existantes).
- **FR-005** — Devis/factures : circuit existant (devis → acompte → échéancier → relances),
  aucune écriture sans approbation #09.
- **FR-006** — Le cerveau par rôle (P080) sert les agents : conversation→`lfm3:1.7b`,
  outils→`qwen3:4b`, code→`qwen2.5-coder:3b`, vision→`lfm3-vl`.
- **FR-007** — Ajout d'agent = nouvelle entrée de registre + spec, pas de modification des
  agents existants sans migration documentée.

## 5. Critères d'acceptation (premier incrément)

- **SC-001** — Un brief vocal ou texte « prépare un site vitrine pour client X » produit une
  mission orchestrée avec les étapes brief→spec→plan, chaque étape visible.
- **SC-002** — L'équipe cite au moins un document AIDF pertinent dans sa proposition.
- **SC-003** — Un devis brouillon est généré pour le client X, **sans écriture comptable**
  (proposition uniquement, approbation #09 pour tout acte).
- **SC-004** — Aucun agent ne contourne la gouvernance ; les refus sont nommés.

## 6. Phasage proposé

- **Phase A (cet incrément)** : constitution + registre d'agents + 1 parcours bout-en-bout
  (brief→spec→plan→devis brouillon) sur le cercle existant.
- **Phase B** : Cercle 3 — Critic + Archivist (QA et AIDF) en agents réels.
- **Phase C** : Ops/Liaison — livraison et relation client.
- **Phase D** : Data/Sec/Scout/Counsel selon besoin prouvé.

## 7. Hors périmètre (dit)

- Agents tournant 24/7 sans supervision (proactivité = P8 moteur, unité séparée).
- Exécution de code généré sans sandbox (C-118 : sandbox par projet, D1 « sans exception »).
- Remplacement des 7 agents existants — la constitution les intègre.

## 8. Décisions (tranchées par le propriétaire le 11/11/2026)

- **D-1** Les 10 nouveaux agents sont des **agents LLM autonomes complets** — registre propre,
  compétences fermées, pas de simples rôles empruntés.
- **D-2** **Nouveau schéma de nommage complet** pour toute l'équipe — les 7 noms actuels
  (Atlas, Sage, Forge, Quill, Iris, Ledger, Echo) seront rebaptisés dans un schéma cohérent ;
  le renommage couvre code, UI, tests et documentation (coût assumé).
- **D-3** La **Phase A commence par AIDF/Archivist** — la couche documentaire
  (`docs/vibecoding/`) est outillée et prouvée avant tout parcours client.
- **D-4** Conséquence de D-2 : le registre des agents devient une source unique de nommage ;
  la migration des noms est une tâche dédiée avec tests de non-régression.
