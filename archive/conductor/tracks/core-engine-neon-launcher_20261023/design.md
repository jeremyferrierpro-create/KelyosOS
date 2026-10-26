# Dossier de Conception Technique — Phase 1
## Piste : `core-engine-neon-launcher_20261023`

**Date :** 2026-10-23  
**Statut :** En revue d'architecture (Phase 1 — Build Cycle)  
**Auteurs :** Backend Architect & Database Architect  

---

## 1. Choix du Paradigme Visuel & Design System (`design-system-selector`)

Conformément à la règle de la skill `design-system-selector` (jamais plus de 2 paradigmes combinés) :
* **Paradigme 1 : Apple Human Interface Guidelines (Desktop OS)** — Conserve et sublime l'identité native d'ARIA (bureau macOS, dock, barre de menu supérieure, fenêtres flottantes avec gestion de focus et z-index).
* **Paradigme 2 : Bento Grid sobre (Flat 2.0 / Dark Mode)** — Utilisé à l'intérieur des fenêtres applicatives (Projets Agence, Explorateur d'artefacts, Moniteur de base de données Neon) pour maximiser la densité d'information, la lisibilité et la compacité des données sans rupture cognitive.
* **Tokens DTCG** : Couleurs HSL sémantiques Tailwind CSS 4, rayon de courbure unifié (`rounded-2xl` pour l'OS, `rounded-lg` pour les composants internes), typographie Inter / SF Pro.

---

## 2. Modèle de Données Neon PostgreSQL (`database-architect` & `postgresql`)

### 2.1 Schéma Relationnel et Types
La base de données Neon PostgreSQL héberge l'ensemble des données critiques. Plus aucune donnée structurelle ni aucun artefact sensible ne réside exclusivement dans le `localStorage`.

```mermaid
erDiagram
    PROJECTS ||--o{ MISSIONS : contains
    PROJECTS ||--o{ ARTIFACTS : owns
    PROJECTS ||--o{ DWWM_COMPETENCIES : implements
    MISSIONS ||--o{ ARTIFACTS : produces
    MISSIONS ||--o{ AGENT_LOGS : records

    PROJECTS {
        uuid id PK
        varchar(100) name
        varchar(100) slug UK
        text description
        varchar(50) client_name
        varchar(30) status "draft | in_progress | paused | completed"
        jsonb metadata "budget, deadlines, tech_stack"
        timestamp created_at
        timestamp updated_at
    }

    MISSIONS {
        uuid id PK
        uuid project_id FK
        varchar(150) title
        text goal
        jsonb plan "subtasks graph, dependencies"
        varchar(30) status "pending | running | completed | failed"
        varchar(50) current_agent
        integer tokens_used
        timestamp started_at
        timestamp completed_at
        timestamp created_at
        timestamp updated_at
    }

    ARTIFACTS {
        uuid id PK
        uuid project_id FK
        uuid mission_id FK
        varchar(255) title
        varchar(50) type "spec | code | design | test | doc | dwwm_deliverable"
        varchar(255) file_path
        text content "Full Markdown / Code - Non tronqué"
        integer version
        varchar(64) checksum "SHA-256 integrity check"
        jsonb metadata "tags, author_agent, validation_status"
        timestamp created_at
        timestamp updated_at
    }

    AGENT_LOGS {
        uuid id PK
        uuid mission_id FK
        varchar(50) agent_id "atlas | forge | sage | iris | echo | aura | lyra"
        varchar(30) action_type "thought | tool_call | tool_result | message"
        text payload
        timestamp created_at
    }

    SETTINGS {
        varchar(100) key PK
        text value
        boolean is_encrypted
        timestamp updated_at
    }

    DWWM_MODULES {
        uuid id PK
        varchar(50) code UK "AT1-C1 | AT2-C3"
        varchar(20) activity_type "AT1_FRONT | AT2_BACK"
        varchar(150) title
        text description
        text criteria
        jsonb references "paths in D:/FORMATION/"
        timestamp created_at
    }
```

### 2.2 Stratégie d'Indexation & Intégrité
1. **Clés primaires :** Type `uuid` généré côté serveur (`gen_random_uuid()`) pour éviter les collisions et faciliter la scalabilité.
2. **Index de performance (B-Tree) :**
   - `idx_artifacts_mission_id` sur `artifacts(mission_id)`.
   - `idx_artifacts_project_id` sur `artifacts(project_id)`.
   - `idx_missions_project_id` sur `missions(project_id)`.
   - `idx_agent_logs_mission_id` sur `agent_logs(mission_id)`.
3. **Contrôle d'intégrité (Check & Checksum) :**
   - `checksum` SHA-256 calculé à chaque enregistrement d'artefact pour garantir qu'aucune section n'est altérée ou tronquée lors des sauvegardes (résolution définitive du risque P0).
4. **Trigger d'horodatage :** Trigger automatique sur `updated_at = NOW()` sur toutes les tables mutables.

---

## 3. Architecture des Services & API (`backend-architect`)

### 3.1 Frontières de Service & Endpoints REST
L'API REST interne d'ARIA utilise les Route Handlers de Next.js 16 (`src/app/api/...`) avec validation Zod systématique.

```mermaid
graph TD
    subgraph Client ["Client Browser (Desktop OS)"]
        UI_STORE[Zustand Store : useAria / useOS]
    end

    subgraph API_Layer ["API Layer (Next.js 16 Route Handlers)"]
        VALIDATOR[Zod Validation Schemas]
        AUTH_GUARD[Local Session / Security Guard]
        PRJ_EP["/api/projects"]
        MIS_EP["/api/missions"]
        ART_EP["/api/artifacts"]
        SET_EP["/api/settings"]
        DWWM_EP["/api/dwwm/scan"]
    end

    subgraph Service_Layer ["Core Services"]
        PRJ_SVC[Project Service]
        MIS_SVC[Mission Orchestrator Service]
        ART_SVC[Artifact Repository Service]
        CRYPTO_SVC[Encryption Service (AES-256-GCM)]
        DWWM_SVC[DWWM Knowledge Scanner]
    end

    subgraph Data_Layer ["Neon PostgreSQL"]
        DRIZZLE[Drizzle ORM Engine]
        NEON_DB[(Neon Cloud DB)]
    end

    UI_STORE <-->|JSON Typed Requests| VALIDATOR
    VALIDATOR --> AUTH_GUARD
    AUTH_GUARD --> PRJ_EP & MIS_EP & ART_EP & SET_EP & DWWM_EP
    PRJ_EP --> PRJ_SVC
    MIS_EP --> MIS_SVC
    ART_EP --> ART_SVC
    SET_EP --> CRYPTO_SVC
    DWWM_EP --> DWWM_SVC
    PRJ_SVC & MIS_SVC & ART_SVC & CRYPTO_SVC & DWWM_SVC --> DRIZZLE
    DRIZZLE <-->|Connection Pool / WebSocket| NEON_DB
```

### 3.2 Matrice des Routes API
| Méthode | Route | Rôle | Payload Entrant (Zod) | Réponse |
|---|---|---|---|---|
| `GET` | `/api/projects` | Liste des projets agence | Query: `?status=...` | `Array<Project>` |
| `POST` | `/api/projects` | Créer un nouveau projet | `ProjectCreateSchema` | `Project` (201) |
| `GET` | `/api/missions?projectId=...` | Récupérer les missions d'un projet | Query: `projectId` (UUID) | `Array<Mission>` |
| `POST` | `/api/missions` | Démarrer / enregistrer une mission | `MissionCreateSchema` | `Mission` (201) |
| `GET` | `/api/artifacts/:id` | Récupérer le contenu complet d'un artefact | Param: `id` (UUID) | `Artifact` |
| `POST` | `/api/artifacts` | Sauvegarder un artefact (texte intégral) | `ArtifactSaveSchema` | `Artifact` (201) |
| `GET` | `/api/settings` | Paramètres sans exposer les secrets | - | `SafeSettings` |
| `POST` | `/api/settings` | Mettre à jour une clé API (chiffrée) | `SettingUpdateSchema` | `{ success: true }` |
| `POST` | `/api/dwwm/scan` | Déclencher l'indexation de `D:\FORMATION\` | `ScanRequestSchema` | `ScanReport` |

---

## 4. Diagramme de Séquence : Cycle Anti-Troncature d'Artefact (`mermaid-expert`)

Ce flux résout spécifiquement le bug critique P0 documenté dans le rapport d'audit (`src/store/useAria.ts:501-503`) :

```mermaid
sequenceDiagram
    autonumber
    actor Dev as Développeur / Agent
    participant Atlas as Atlas (Orchestrateur)
    participant Forge as Forge (Code Agent)
    participant Store as useAria (Store Zustand)
    participant API as Route POST /api/artifacts
    participant DB as Neon DB (Drizzle)

    Dev->>Atlas: Lancer mission (ex: "Créer composant Navbar")
    Atlas->>Forge: Exécuter sous-tâche de code
    Forge-->>Atlas: Code complet + Markdown produit
    Note over Atlas,Forge: Aucune troncature ni template vide intermédiaire
    Atlas->>Store: dispatch(setArtifactContent(fullContent))
    Store->>API: POST /api/artifacts { missionId, title, content, type }
    API->>API: Valider Zod (content non vide, min 1 char)
    API->>API: Calculer SHA-256(content)
    API->>DB: INSERT INTO artifacts (title, content, checksum, version)
    DB-->>API: 201 Created (Artifact UUID)
    API-->>Store: Confirmation persistée avec ID et Checksum
    Store-->>Dev: Artefact accessible dans l'app Fichiers (100% complet)
```

---

## 5. Architecture du Programme de Lancement Unifié (`aria.bat` / `launch.ts`)

```mermaid
flowchart TD
    START([Double-clic aria.bat]) --> RUN_TSX[Exécution tsx scripts/launch.ts]
    RUN_TSX --> CHECK_NODE{Node.js >= 20 ?}
    CHECK_NODE -- Non --> ERR_NODE[Afficher erreur et lien de téléchargement]
    CHECK_NODE -- Oui --> CHECK_ENV{Fichier .env.local existe ?}
    
    CHECK_ENV -- Non --> WIZARD_ENV[Assistant interactif de configuration de clés]
    WIZARD_ENV --> SAVE_ENV[Écriture de .env.local]
    SAVE_ENV --> TEST_DB
    
    CHECK_ENV -- Oui --> TEST_DB{Test connexion Neon DATABASE_URL}
    TEST_DB -- Échec --> RETRY_DB[Alerte connexion & option mode offline]
    TEST_DB -- Succès --> MIGRATE[drizzle-kit migrate : Vérif et application schéma]
    
    MIGRATE --> SCAN_DWWM{Dossier D:/FORMATION/ accessible ?}
    SCAN_DWWM -- Oui --> DWWM_OK[Détection modules DWWM prête]
    SCAN_DWWM -- Non --> DWWM_WARN[Avertissement : chemin formation non monté]
    
    DWWM_OK --> START_DEV[Démarrage Next.js dev server :3000]
    DWWM_WARN --> START_DEV
    
    START_DEV --> WAIT_PORT[Attente disponibilité http://localhost:3000]
    WAIT_PORT --> OPEN_BROWSER[Ouverture auto du navigateur par défaut]
    OPEN_BROWSER --> READY([ARIA opérationnel & prêt à l'emploi])
```

---

## 6. Synthèse des Garanties de Qualité & Sécurité
1. **Zéro secret dans `localStorage`** : Seul un identifiant de session ou token opaque est conservé côté client si nécessaire ; toutes les clés API sont chiffrées en base ou dans `.env.local`.
2. **Atomicité des sauvegardes** : Les transactions Drizzle assurent qu'une mission n'est validée que si tous ses artefacts sont fidèlement persistés.
3. **Conformité au Build Cycle** : Cette architecture respecte les règles de découplage, de typage strict et prépare le terrain pour les audits de conformité de la Phase 4.
