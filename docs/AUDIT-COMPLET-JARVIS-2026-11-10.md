# Audit Complet Kelyos - État des Lieux et Vision
**Date:** 10 novembre 2026
**Objectif:** Audit du projet pour construire un outil IA 100% propriétaire et locale simulant une équipe de développement web complète

---

## 1. En quoi consiste le projet Kelyos

### Vision Originale
Kelyos est un **système d'exploitation IA dans le navigateur** avec une interface de type macOS. C'est un bureau web avec des fenêtres draggable, un dock, et un "cerveau multi-agent" qui exécute des missions.

### Architecture Actuelle
Le projet est construit sur:
- **Next.js 16** + **React 19** + **TypeScript 5**
- **Tailwind CSS v4** pour le design
- **Zustand** pour la gestion d'état
- **Neon PostgreSQL** comme base de données
- **Ollama** pour les modèles locaux (qwen3, gemma4, etc.)
- **Framer Motion** pour les animations

### Philosophie de Gouvernance
Le projet utilise:
- **Spec Kit** comme système de spécification canonique (toute unité de travail doit passer par `/speckit.specify` → `/speckit.plan` → `/speckit.tasks` → `/speckit.implement`)
- **AIDF** (AI Development Framework) pour la gouvernance du développement IA
- Une architecture **gouvernée** avec `runGuarded`, permissions, isolation par tenant
- Preuves **PROVEN-LIVE** exécutées contre Neon réel avec résidu zéro

---

## 2. Catalogue des Moteurs (Engines)

### Statut Global
- **29 moteurs** catalogués dans `src/lib/catalogue/engines.ts`
- **27 moteurs** sont `PROVEN` ou `PROVEN-LIVE`
- **4 moteurs** sont `IMPLEMENTED` (mail-integrations, api-integration-gateway, services-pricing, pipeline-suivi-echeances)
- **0 moteur** `NOT_PROVEN` après corrections

### Famille A - Noyau et Gouvernance (5 moteurs)

| ID | Moteur | Statut | Validation | Description |
|---|---|---|---|---|
| #1 | Operator Core | PROVEN | PROVEN-LIVE | Point d'entrée unique d'exécution gouvernée |
| #2 | Decision Engine | PROVEN | PROVEN-LIVE | Admission et classification des risques + explicabilité |
| #12 | Governance / SocGuard | PROVEN | PROVEN-LIVE | Politiques d'accès, rôles, scopes, cycle de vie autorisations |
| #26 | Identity / Permissions | PROVEN | PROVEN-LIVE | Gestion du principal, tenant, sessions authentifiées |
| #24 | Observability / Audit | PROVEN | PROVEN-LIVE | Reconstruction d'audit vérifiable de missions |

### Famille B - Cognition et Orchestration (5 moteurs)

| ID | Moteur | Statut | Validation | Description |
|---|---|---|---|---|
| #3 | Planner / Goal | PROVEN | PROVEN-LIVE | Décomposition de mission en plan structuré |
| #4 | Execution / Observation Loop | PROVEN | PROVEN-LIVE | Boucle d'exécution itérative avec observation |
| #7 | Workflow / Persistent Operator | PROVEN | PROVEN-LIVE | Continuité de conversation, persistance d'état |
| #8 | Proactive Engine | PROVEN | PROVEN-LIVE | Détection proactive d'échéances et blocages |
| #13 | Agent Orchestrator | PROVEN | PROVEN-LIVE | Coordination multi-agents avec DAG de sous-tâches |
| #9 | Approval / Risk Engine | PROVEN | PROVEN-LIVE | Évaluation du risque et approbation hiérarchisée |

### Famille C - Contexte, Connaissance et Mémoire (3 moteurs)

| ID | Moteur | Statut | Validation | Description |
|---|---|---|---|---|
| #5 | Memory / Second Brain | PROVEN | PROVEN-LIVE | Mémoire persistante à long terme (couche fidèle consommatrice du RAG) |
| #6 | Context Engine | PROVEN | PROVEN-LIVE | Assemblage fidèle de contexte (linéaire V1) |
| #22 | RAG / Knowledge | PROVEN | PROVEN-LIVE | Pipeline RAG: ingestion, chunking, embedding, retrieval vectoriel |

### Famille D - Développement Logiciel (3 moteurs)

| ID | Moteur | Statut | Validation | Description |
|---|---|---|---|---|
| #21 | Tool Registry / Exec | PROVEN | PROVEN-LIVE | Registre des outils avec validation et exécution sandbox |
| #17 | Browser / Dev Tools | PROVEN | PROVEN-LIVE | Outils de développement: code execution, git, workspace |
| #23 | Project / Workspace | PROVEN | PROVEN-LIVE | Gestion des projets et espaces de travail |
| #25 | Artifact / Document | PROVEN | PROVEN-LIVE | Stockage et gestion des artefacts produits |

### Famille E - Multimodalité (2 moteurs)

| ID | Moteur | Statut | Validation | Description |
|---|---|---|---|---|
| #10 | Voice Engine | PROVEN | PROVEN-LIVE | Traitement vocal: STT, TTS, barge-in (implémenté 08/11/2026) |
| #11 | Vision Engine | PROVEN | PROVEN-LIVE | Analyse visuelle: reconnaissance, extraction, design IR |

### Famille F - Intégrations et Exploitation (2 moteurs)

| ID | Moteur | Statut | Validation | Description |
|---|---|---|---|---|
| #19 | Local LLM / Local Brain | PROVEN | PROVEN-LIVE | Exécution de modèles locaux (Ollama) |
| #20 | Cloud LLM Gateway | PROVEN | PROVEN-LIVE | Routeur d'inférence LOCAL D'ABORD |

### Moteurs Implémentés mais non validés (4)

| ID | Moteur | Statut | Limitations |
|---|---|---|---|
| #18 | Mail / Integrations | CONTRACT-PROVEN | Transport SMTP absent, aucune clé KELYOS_SMTP_* |
| #27 | Notification / Event | PROVEN-LIVE | Notifications livrées, mais parcours navigateur non photographié |
| #14 | CRM | PROVEN-LIVE | Complet, mais intégration avec chaîne de production partielle |
| #15 | ERP | PROVEN-LIVE | Complet, mais chaîne client→facture→livraison non fermée |

---

## 3. Catalogue des Applications

### Applications Actuelles (16 applications)

| AppId | Nom | Statut | Moteurs servis | Description |
|---|---|---|---|---|
| assistant | Kelyos | PARTIAL | #3 #6 #20 | Assistant principal, chat local |
| agents | Agents | PROVEN | #1 #4 #7 #9 #13 | Visualisation du graphe d'agents |
| dashboard | Dashboard | PROVEN | #0 #12 | Vue d'ensemble du système |
| workspaces | Espaces | PROVEN-LIVE | #23 #25 #16 | Gestion des projets et livrables |
| crm | CRM | PROVEN-LIVE | #14 | Gestion des contacts et prospects |
| erp | ERP (Facturation) | PROVEN-LIVE | #15 | Devis, factures, encaissements |
| code | Code Runner | PROVEN | #2 #24 #17 | Exécution de code JS/Python |
| terminal | Terminal | PROVEN-LIVE | #17 #21 | Interface shell pilotée |
| files | Files | PARTIAL | #22 #25 | Gestion des fichiers et artefacts |
| notes | Notes | PROVEN-LIVE | #5 #22 | Notes avec mémoire sémantique |
| calendar | Agenda | PARTIAL | - | Gestion d'agenda (non connecté) |
| settings | Settings | PROVEN | #19 #26 | Configuration du système |
| diagrammes | Diagrammes | PROVEN-LIVE | #25 | Atelier de modélisation Mermaid |
| maquettes | Maquettes | PROVEN-LIVE | #25 | Atelier de maquettage UI |
| mail | Mail | CONTRACT-PROVEN | #18 | Messagerie (envoi SMTP absent) |
| production | Production | PROVEN-LIVE | #16 | Suivi de production (livrables, temps) |

### Applications Prévues vs Réalité

| Application | Prévue | Réalité | Écart |
|---|---|---|---|
| Assistant | ✅ | ✅ Implémentée | PARTIAL - intention→mission gouvernée non reliée |
| Agents | ✅ | ✅ Implémentée | PROVEN - DAG piloté par planificateur non livré |
| Dashboard | ✅ | ✅ Implémentée | PROVEN |
| Espaces | ✅ | ✅ Implémentée | PROVEN-LIVE |
| CRM | ✅ | ✅ Implémentée | PROVEN-LIVE |
| ERP | ✅ | ✅ Implémentée | PROVEN-LIVE |
| Code Runner | ✅ | ✅ Implémentée | PROVEN - Python gouverné BLOCKED |
| Terminal | ✅ | ✅ Implémentée | PROVEN-LIVE |
| Files | ✅ | ✅ Implémentée | PARTIAL - ingestion fichiers non livrée |
| Notes | ✅ | ✅ Implémentée | PROVEN-LIVE |
| Agenda | ✅ | ✅ Implémentée | PARTIAL - non connecté aux données |
| Settings | ✅ | ✅ Implémentée | PROVEN |
| Diagrammes | ❌ Non prévue | ✅ Ajoutée | NOUVELLE - atelier de modélisation |
| Maquettes | ❌ Non prévue | ✅ Ajoutée | NOUVELLE - atelier de maquettage |
| Mail | ❌ Non prévue | ✅ Ajoutée | CONTRACT-PROVEN - transport absent |
| Production | ❌ Non prévue | ✅ Ajoutée | PROVEN-LIVE - hub production web |

### Applications Manquantes pour Vision Jarvis

Pour réaliser votre vision d'une équipe de développement web complète, il manque:

1. **Application "Recherche Client"** - Pipeline complet: prospect → qualification → contact
2. **Application "Génération Documents"** - Création automatique de documents Kelyos
3. **Application "Pipeline Projet"** - Brief → CDC → Maquette → Devis → Facture → Livraison
4. **Application "Relances"** - Automatisation des relances clients
5. **Application "Gestion Connaissances AIDF"** - Accès et utilisation des connaissances AIDF
6. **Application "Collaboration Équipe"** - Coordination entre agents spécialisés

---

## 4. Équipe d'Agents Actuelle

### 7 Agents Spécialisés Existantants

| Agent | Rôle | Spécialités | Description |
|---|---|---|---|
| 🜨 Kelyos | Orchestrator | planning, decomposition, routing, synthesis | Décompose les missions en sous-tâches et route le travail |
| 🔭 Paul | Researcher | research, comparison, synthesis, fact-finding | Rassemble les faits, compare les options |
| ⚙️ Sophia | Engineer | coding, architecture, debugging, refactoring | Conçoit des systèmes et écrit du code propre |
| ✒️ Joe | Writer | copywriting, docs, editing, storytelling | Transforme les idées en prose claire |
| 🎨 Iris | Designer | ui, ux, branding, visual systems | Conçoit les interfaces, palettes, ressenti |
| 📊 Matteo | Analyst | data, metrics, forecasting, modeling | Analyse les données et identifie les signaux |
| 🛡️ Aria | Critic / QA | review, qa, risk, red-teaming | Stress-teste le travail et trouve les défauts |

### Agents Manquants pour Vision Équipe Dev Web

Pour simuler une équipe de développement web complète, il manque:

1. **🎯 Chef de Projet** - Coordination des tâches, gestion du temps, allocation des ressources
2. **👤 Account Manager** - Relation client, prospection, qualification des leads
3. **📋 Business Analyst** - Analyse des besoins, rédaction des CDC, spécifications fonctionnelles
4. **🏗️ Architecte Backend** - Conception de l'architecture, choix technologiques, sécurité
5. **🎨 UX Designer** - Recherche utilisateur, wireframing, prototypage
6. **🧪 QA Engineer** - Tests unitaires, tests E2E, tests d'accessibilité
7. **🚀 DevOps Engineer** - CI/CD, déploiement, monitoring
8. **📝 Content Writer** - Rédaction de contenu SEO, documentation technique
9. **💰 Financial Manager** - Devis, facturation, gestion des acomptes
10. **🔍 Legal Specialist** - CGV, contrats, conformité RGPD

---

## 5. Connaissances AIDF Disponibles

### Corpus de Connaissances

Le projet dispose d'un corpus AIDF dans `docs/vibecoding/` avec:
- **Framework AIDF** - Gouvernance du développement IA
- **Knowledge baseline** - Best practices web dev, sécurité (OWASP), SQL, TypeScript
- **Curriculum Jeremy Ferrier** - Formation complète développeur web 2026 incluant certification CNIL/RGPD
- **Règles de développement** - Architecture, API, testing, UI/UX

### Intégration Actuelle

Les connaissances AIDF sont **indexées** mais **non intégrées** dans le moteur de décision de Kelyos. Les agents n'utilisent pas activement ce corpus pour prendre des décisions métier.

---

## 6. Chaîne de Production Client Actuelle

### Flux Existants

```
CRM (Contacts/Prospects)
  ↓
ERP (Devis → Facture → Encaissement)
  ↓
Production (Livrables, Temps, Avancement)
  ↓
Artefacts (Code, Documents, Schémas)
```

### Lacunes de la Chaîne

1. **Dev-Delivery incomplet** - Pipeline brief→CDC→maquette→devis→facture→livraison manque 4 items
2. **Pas de génération automatique** - Les documents Kelyos ne sont pas générés automatiquement
3. **Pas de relances** - Aucun système de relance client
4. **Pas de recherche prospect** - Aucun mécanisme de prospection active
5. **Pas de validation humaine intégrée** - Les étapes de validation ne sont pas connectées à la voix

---

## 7. Voix et Pilotage Actuel

### Capacités Vocales Implémentées

- ✅ **STT/TTS** via Web Speech API du navigateur
- ✅ **Barge-in** - Interruption de la synthèse vocale (implémenté 08/11/2026)
- ✅ **Grammaire fermée** - 9 intentions: mission.create, app.open, mail.*, help, unknown
- ✅ **Pilotage ARIA** - La voix crée des missions gouvernées et ouvre des applications
- ❌ **Moteur local** - Whisper/Kokoro non embarqués (dépend du navigateur)
- ❌ **Dialogue libre** - Refusé par conception (grammaire fermée)
- ❌ **Questions collectées** - Q/R répond mais ne collecte pas d'informations
- ❌ **Exécution vocale** - Refusée par conception (exécution = geste humain)

### Limitations pour Vision Jarvis

Pour un Jarvis comme dans les vidéos TikTok:
- ❌ **Omniprésence** - L'orbe n'est pas ambiant, nécessite un clic
- ❌ **Compréhension libre** - Grammaire fermée ne permet pas de dialogue naturel
- ❌ **Questions proactives** - Le système ne pose pas de questions quand il n'est pas sûr
- ❌ **Validation vocale** - Les approbations ne sont pas déclenchées par la voix
- ❌ **Voix humaine** - NeuTTS cloné mais non installé/lancé

---

## 8. État de l'Authentification et Session

### Infrastructure d'Authentification

- ✅ **Voies auth** - `/api/auth/login`, `/api/auth/register`, `/api/auth/logout`
- ✅ **Comptes réels** - 10 comptes opérateurs en base, dont "Jérémy" avec portées complètes
- ✅ **Isolation tenant** - Complète, prouvée par tests
- ❌ **Session par défaut** - Mode démonstration désactivé en production
- ❌ **Parcours connecté** - Non vérifié dans l'audit (mot de passe requis)

### Impact sur l'Expérience Utilisateur

Sans session connectée:
- 401 sur toutes les routes API
- Applications vides (CRM, ERP, Production, Files)
- Dashboard vide
- Apparence "rien ne fonctionne" alors que le code est sain

---

## 9. État du Cerveau IA

### Fournisseurs Configurés

| Fournisseur | Statut | Notes |
|---|---|---|
| OpenAI | ❌ Sans crédits | Non fonctionnel |
| Anthropic | ❌ Sans crédits | Non fonctionnel |
| Gemini | ❌ Modèles 404 | Retirés |
| Groq | ❌ Modèles 404 | Retirés |
| xAI | ❌ Clé invalide | Non fonctionnel |
| OpenRouter | ✅ OK | Seul fournisseur fonctionnel |
| Ollama | ✅ Revendiqué | qwen3:1.7b sur 127.0.0.1:11434 |
| WebLLM | ❌ Échec WebGPU f16 | Retombe en simulation |

### Problème Principal

Le **cerveau des agents** (Brain: Simulated/Local/API key) n'a **pas de mode "Brain = Ollama"**. Les modèles Ollama servent la voix, pas les agents. Les agents utilisent:
- WebLLM navigateur (échoue ici)
- API cloud (sans crédits)
- Simulation (réponse déterministe)

---

## 10. Problèmes Identifiés

### Problèmes Techniques

1. **3 tests rouges** - Gardes non mises à jour (15→16 apps, 30→31 migrations)
2. **787 fichiers non commités** - Arbre non consolidé
3. **Registres en retard** - 12 apps documentées vs 16 réelles, 78 voies vs 87
4. **Mode démo désactivé** - Rend le système inutilisable sans session
5. **Portées incomplètes** - Compte Jérémy sans `settings:*` ni `connector:read`

### Problèmes Fonctionnels

1. **Chaîne client→facture→livraison non fermée** - 4 items manquants dans dev-delivery
2. **Pas de génération automatique de documents** - Tout doit être fait manuellement
3. **Pas de relances** - Aucun système de suivi client proactif
4. **Voix non conversationnelle** - Grammaire fermée empêche dialogue naturel
5. **Questions non collectées** - Le système ne pose pas de questions quand incertain

### Problèmes Architecturaux

1. **Brain Ollama absent** - Les agents ne peuvent pas utiliser les modèles locaux
2. **Pont voix→outils manquant** - La voix ne peut pas déclencher d'actions complexes
3. **AIDF non intégré** - Le corpus de connaissances n'est pas utilisé par les agents
4. **Équipe agents incomplète** - 7 agents vs 10+ nécessaires pour équipe dev web
5. **Applications manquantes** - Recherche client, génération docs, pipeline projet

---

## 11. Recommandations pour Vision Jarvis

### Priorité 1 - Débloquer l'Expérience Utilisateur

1. **Ouvrir une session** - Se connecter avec le compte Jérémy ou activer `KELYOS_DEMO_ENABLED=1`
2. **Réparer les 3 gardes rouges** - Étendre additivement (15→16, 30→31, écrire provenance 0034)
3. **Accorder les portées manquantes** - `settings:read,settings:write,connector:read`

### Priorité 2 - Activer le Cerveau IA

1. **Implémenter Brain Ollama** - Spécifier et construire le mode "Brain = Ollama" pour les agents
2. **Installer/valider Ollama** - S'assurer que qwen3 fonctionne correctement
3. **Configurer OpenRouter** - Utiliser le seul fournisseur fonctionnel comme repli

### Priorité 3 - Étendre la Voix

1. **Installer NeuTTS** - `pip install neutts` + lancer sidecar (port 8765)
2. **Orbe ambiant** - Spécifier orbe omniprésent + routeur intentions
3. **Boucle de questions** - Système pour poser des questions quand incertain
4. **Approbation vocale** - Déclencher les approbations #9 depuis la voix

### Priorité 4 - Construire l'Équipe d'Agents

1. **Spécifier les 10 agents manquants** - Chef de projet, Account Manager, Business Analyst, etc.
2. **Intégrer AIDF** - Connecter le corpus de connaissances aux agents
3. **Workflows d'équipe** - Coordination entre agents pour projets dev web
4. **Validation humaine** - Points de décision humaine dans le workflow

### Priorité 5 - Applications Manquantes

1. **Recherche Client** - Pipeline prospect→qualification→contact
2. **Génération Documents** - Création automatique documents Kelyos
3. **Pipeline Projet** - Brief→CDC→Maquette→Devis→Facture→Livraison
4. **Relances** - Automatisation relances clients
5. **Gestion Connaissances** - Interface AIDF pour les agents

### Priorité 6 - Fermer la Chaîne de Production

1. **Compléter dev-delivery** - Ajouter les 4 items manquants
2. **Intégrer AIDF** - Utiliser les connaissances pour générer les documents
3. **Workflow de validation** - Points de décision humaine à chaque étape
4. **Relances automatiques** - Basées sur les échéances et statuts

---

## 12. Feuille de Route Proposée

### Phase 1 - Stabilisation (1-2 jours)
- Réparer les 3 gardes rouges
- Ouvrir une session et valider le parcours connecté
- Consolider l'arbre (commit des 787 fichiers)
- Mettre les registres à jour (16 apps, 87 voies)

### Phase 2 - Cerveau IA (2-3 jours)
- Spécifier et implémenter Brain Ollama
- Valider Ollama qwen3
- Configurer OpenRouter comme repli
- Tester les agents avec cerveau local

### Phase 3 - Voix Améliorée (3-4 jours)
- Installer et lancer NeuTTS
- Spécifier orbe ambiant
- Implémenter boucle de questions
- Connecter approbations vocales

### Phase 4 - Équipe d'Agents (5-7 jours)
- Spécifier les 10 agents manquants
- Intégrer AIDF aux agents
- Construire workflows d'équipe
- Implémenter validation humaine

### Phase 5 - Applications (7-10 jours)
- Application Recherche Client
- Application Génération Documents
- Application Pipeline Projet
- Application Relances
- Application Gestion Connaissances

### Phase 6 - Chaîne de Production (5-7 jours)
- Compléter dev-delivery
- Intégrer AIDF pour génération documents
- Workflow de validation
- Relances automatiques

**Total estimé: 23-33 jours de travail**

---

## 13. Conclusion

Kelyos est **un système sophistiqué avec une architecture solide**, mais il souffre de:

1. **Décalage entre code et expérience** - Le code fonctionne mais l'utilisateur ne le voit pas (session, cerveau IA)
2. **Vision incomplète** - Les agents existent mais ne forment pas une équipe de développement web complète
3. **Outils manquants** - Les applications pour la chaîne de production client sont partielles
4. **Connaissances non utilisées** - Le corpus AIDF existe mais n'est pas intégré aux agents

Pour réaliser votre vision d'un Jarvis qui agit comme une équipe de développement web complète, il faut:
- ✅ Stabiliser et consolider ce qui existe
- ✅ Activer le cerveau IA avec Ollama
- ✅ Étendre la voix pour être plus naturelle
- ✅ Construire les 10 agents manquants
- ✅ Créer les 5 applications manquantes
- ✅ Intégrer AIDF comme source de connaissances
- ✅ Fermer la chaîne de production client

La fondation est solide. Il manque la couche "équipe de développement" et l'intégration des connaissances métier.
