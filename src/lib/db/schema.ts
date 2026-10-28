import {
  pgTable,
  uuid,
  varchar,
  text,
  integer,
  boolean,
  timestamp,
  jsonb,
  index,
  uniqueIndex,
  vector,
  type AnyPgColumn,
} from "drizzle-orm/pg-core";

// --- 1. PROJETS (Agence & Logiciel) ---
export const projects = pgTable(
  "projects",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    name: varchar("name", { length: 100 }).notNull(),
    slug: varchar("slug", { length: 100 }).notNull().unique(),
    description: text("description"),
    clientName: varchar("client_name", { length: 100 }),
    status: varchar("status", { length: 30 }).default("draft").notNull(), // draft | in_progress | paused | completed
    metadata: jsonb("metadata").$type<{
      budget?: number;
      deadline?: string;
      techStack?: string[];
      dwwmCompetencies?: string[];
    }>(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("idx_projects_status").on(table.status),
    index("idx_projects_created_at").on(table.createdAt),
  ]
);

// --- 2. MISSIONS (Orchestration multi-agents) ---
export const missions = pgTable(
  "missions",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    projectId: uuid("project_id").references(() => projects.id, { onDelete: "cascade" }),
    title: varchar("title", { length: 150 }).notNull(),
    goal: text("goal").notNull(),
    plan: jsonb("plan").$type<{
      subtasks: Array<{
        id: string;
        agentId: string;
        description: string;
        status: "pending" | "running" | "done" | "failed";
        output?: string;
        dependencies?: string[];
      }>;
    }>(),
    status: varchar("status", { length: 30 }).default("pending").notNull(), // pending | running | completed | failed
    currentAgent: varchar("current_agent", { length: 50 }),
    tokensUsed: integer("tokens_used").default(0),
    startedAt: timestamp("started_at", { withTimezone: true }),
    completedAt: timestamp("completed_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("idx_missions_project_id").on(table.projectId),
    index("idx_missions_status").on(table.status),
  ]
);

// --- 3. ARTEFACTS (Code, Specs, Livrables - Sauvegarde complète sans troncature) ---
export const artifacts = pgTable(
  "artifacts",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    projectId: uuid("project_id").references(() => projects.id, { onDelete: "cascade" }),
    missionId: uuid("mission_id").references(() => missions.id, { onDelete: "set null" }),
    title: varchar("title", { length: 255 }).notNull(),
    type: varchar("type", { length: 50 }).notNull(), // spec | code | design | test | doc | dwwm_deliverable
    filePath: varchar("file_path", { length: 255 }),
    content: text("content").notNull(), // Contenu Markdown / Code intégral (P0 Fix)
    version: integer("version").default(1).notNull(),
    checksum: varchar("checksum", { length: 64 }).notNull(), // SHA-256 integrity
    metadata: jsonb("metadata").$type<{
      tags?: string[];
      authorAgent?: string;
      language?: string;
      isVerified?: boolean;
      storageKey?: string;
      storageUrl?: string;
      storageBucket?: string;
    }>(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("idx_artifacts_project_id").on(table.projectId),
    index("idx_artifacts_mission_id").on(table.missionId),
    index("idx_artifacts_type").on(table.type),
  ]
);

// --- 4. LOGS DES AGENTS (Observabilité et traçabilité) ---
export const agentLogs = pgTable(
  "agent_logs",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    missionId: uuid("mission_id").references(() => missions.id, { onDelete: "cascade" }),
    agentId: varchar("agent_id", { length: 50 }).notNull(),
    actionType: varchar("action_type", { length: 30 }).notNull(), // thought | tool_call | tool_result | message
    payload: text("payload"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("idx_agent_logs_mission_id").on(table.missionId),
    index("idx_agent_logs_agent_id").on(table.agentId),
  ]
);

// --- 5. PARAMÈTRES ET SECRETS (Sécurisation P1) ---
export const settings = pgTable(
  "settings",
  {
    key: varchar("key", { length: 100 }).primaryKey(),
    value: text("value").notNull(),
    isEncrypted: boolean("is_encrypted").default(false).notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  }
);

// --- 6. MODULES DE FORMATION DWWM ---
export const dwwmModules = pgTable(
  "dwwm_modules",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    code: varchar("code", { length: 50 }).notNull().unique(), // AT1-C1, AT2-C3...
    activityType: varchar("activity_type", { length: 20 }).notNull(), // AT1_FRONT | AT2_BACK
    title: varchar("title", { length: 150 }).notNull(),
    description: text("description"),
    criteria: text("criteria"),
    references: jsonb("references").$type<string[]>(), // Chemins de D:\FORMATION\
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("idx_dwwm_activity_type").on(table.activityType),
  ]
);

// --- 7. CHUNKS + EMBEDDINGS DWWM (RAG, Track C) ---
// Les extensions Postgres (`vector`) et les index HNSW sont créés dans la
// migration SQL (non modélisables directement par Drizzle).
export const dwwmChunks = pgTable(
  "dwwm_chunks",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    moduleCode: varchar("module_code", { length: 50 }), // AT1-C1, AT2-C3, METHODOLOGY…
    sourcePath: varchar("source_path", { length: 512 }).notNull(), // chemin relatif à la source
    chunkIndex: integer("chunk_index").notNull(), // position du chunk dans le doc (0-based)
    chunkText: text("chunk_text").notNull(), // contenu du chunk (hygiène RGPD avant stockage)
    tokenCount: integer("token_count").default(0),
    // Volet cloud : OpenAI text-embedding-3-small (1536 dims). Null hors téléversement.
    embedding: vector("embedding", { dimensions: 1536 }),
    // Volet local : zéro dépendance clé API (512 dims). Null tant que le volet local n'est pas branché.
    embeddingLocal: vector("embedding_local", { dimensions: 512 }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    // Idempotence de la ré-ingestion : un chunk = (source, position).
    uniqueIndex("uq_dwwm_chunks_source_index").on(table.sourcePath, table.chunkIndex),
    index("idx_dwwm_chunks_module").on(table.moduleCode),
  ]
);

// --- 8. KELYOS KERNEL — FONDATION (Phase 1 : identité minimale + sessions) ---
// Tables ADDITIVES et isolées (préfixe kernel_*). Elles n'altèrent aucune table
// existante. tenant → principal → session : la plus petite identité permettant une
// authentification explicite, une autorisation vérifiable et une isolation des données.
export const kernelTenants = pgTable(
  "kernel_tenants",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    slug: varchar("slug", { length: 100 }).notNull().unique(),
    name: varchar("name", { length: 150 }).notNull(),
    isDemo: boolean("is_demo").default(false).notNull(), // données de démonstration identifiées
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index("idx_kernel_tenants_slug").on(table.slug)],
);

export const kernelPrincipals = pgTable(
  "kernel_principals",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => kernelTenants.id, { onDelete: "cascade" }),
    label: varchar("label", { length: 150 }).notNull(),
    kind: varchar("kind", { length: 10 }).default("human").notNull(), // human | agent
    scopes: text("scopes").array().notNull(), // grants : ["identity:read", ...]
    // ADDITIF (feature 005, B6) — statut de compte pour l'authentification réelle.
    // Défaut 'active' : non destructif pour les lignes existantes (démo/seed).
    // L'auto-inscription crée des comptes 'pending' (B4-bis) ; 'disabled' = désactivé.
    status: varchar("status", { length: 10 }).default("active").notNull(), // pending | active | disabled
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index("idx_kernel_principals_tenant").on(table.tenantId)],
);

export const kernelSessions = pgTable(
  "kernel_sessions",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    principalId: uuid("principal_id")
      .notNull()
      .references(() => kernelPrincipals.id, { onDelete: "cascade" }),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => kernelTenants.id, { onDelete: "cascade" }),
    // HMAC-SHA256(secret, token) en hexadécimal — le jeton brut n'est JAMAIS stocké.
    tokenHash: varchar("token_hash", { length: 64 }).notNull().unique(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
  },
  (table) => [
    index("idx_kernel_sessions_principal").on(table.principalId),
    uniqueIndex("uq_kernel_sessions_token_hash").on(table.tokenHash),
  ],
);

// --- 8b. KELYOS KERNEL — AUTHENTIFICATION RÉELLE (feature 005, US1) ---
// ADDITIF et isolé (préfixe kernel_*). Sépare l'attribut d'identification (e-mail)
// du principal, et le secret (hash Argon2id) du principal. N'altère aucune table
// existante ; l'identité et la session DÉMO restent sur le chemin inchangé.
export const kernelIdentities = pgTable(
  "kernel_identities",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    principalId: uuid("principal_id")
      .notNull()
      .references(() => kernelPrincipals.id, { onDelete: "cascade" }),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => kernelTenants.id, { onDelete: "cascade" }),
    // E-mail normalisé (basse casse + trim), unique — source d'identification serveur.
    email: varchar("email", { length: 320 }).notNull(),
    emailVerifiedAt: timestamp("email_verified_at", { withTimezone: true }), // B4-bis : null = non vérifié
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("uq_kernel_identities_email").on(table.email),
    index("idx_kernel_identities_principal").on(table.principalId),
  ],
);

export const kernelCredentials = pgTable(
  "kernel_credentials",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    principalId: uuid("principal_id")
      .notNull()
      .references(() => kernelPrincipals.id, { onDelete: "cascade" }),
    // Hash Argon2id à préfixe versionné ($argon2id$v=19$m=..,t=..,p=..). Le mot de passe
    // CLAIR n'est JAMAIS stocké. paramsVersion permet le re-hachage opportuniste (R2).
    passwordHash: varchar("password_hash", { length: 255 }).notNull(),
    paramsVersion: integer("params_version").default(1).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [uniqueIndex("uq_kernel_credentials_principal").on(table.principalId)],
);

// --- 9. KELYOS OPERATOR CORE — MISSIONS GOUVERNÉES (Phase 2) ---
// Tables ADDITIVES et isolées (préfixe kernel_*). Mission tenant-possédée avec un
// cycle de vie explicite (queued|running|completed|failed|cancelled), corrélation de
// bout en bout, clé d'idempotence optionnelle et journal d'événements append-only.
// Ces tables ne touchent pas à `missions` (utilisées par le cockpit existant).
export const kernelMissions = pgTable(
  "kernel_missions",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => kernelTenants.id, { onDelete: "cascade" }),
    principalId: uuid("principal_id")
      .notNull()
      .references(() => kernelPrincipals.id, { onDelete: "cascade" }),
    correlationId: varchar("correlation_id", { length: 64 }).notNull(),
    contractVersion: integer("contract_version").default(1).notNull(),
    request: text("request").notNull(),
    state: varchar("state", { length: 20 }).default("queued").notNull(), // queued|running|completed|failed|cancelled
    idempotencyKey: varchar("idempotency_key", { length: 200 }), // nullable ; unique par tenant quand fournie
    result: jsonb("result"), // résultat final s'il existe (null tant qu'aucun moteur ne l'a produit)
    error: jsonb("error").$type<{ code: string; message: string }>(), // erreur structurée non sensible
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    startedAt: timestamp("started_at", { withTimezone: true }),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
  },
  (table) => [
    index("idx_kernel_missions_tenant_state").on(table.tenantId, table.state),
    index("idx_kernel_missions_correlation").on(table.correlationId),
    // Idempotence : une même clé par tenant ne crée qu'une seule mission.
    uniqueIndex("uq_kernel_missions_tenant_key").on(table.tenantId, table.idempotencyKey),
  ],
);

export const kernelMissionEvents = pgTable(
  "kernel_mission_events",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    missionId: uuid("mission_id")
      .notNull()
      .references(() => kernelMissions.id, { onDelete: "cascade" }),
    type: varchar("type", { length: 20 }).notNull(), // created|started|cancelled|completed|failed
    fromState: varchar("from_state", { length: 20 }),
    toState: varchar("to_state", { length: 20 }).notNull(),
    correlationId: varchar("correlation_id", { length: 64 }).notNull(),
    at: timestamp("at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index("idx_kernel_mission_events_mission").on(table.missionId, table.at)],
);

export type Project = typeof projects.$inferSelect;
export type NewProject = typeof projects.$inferInsert;
export type Mission = typeof missions.$inferSelect;
export type NewMission = typeof missions.$inferInsert;
export type Artifact = typeof artifacts.$inferSelect;
export type NewArtifact = typeof artifacts.$inferInsert;
export type AgentLog = typeof agentLogs.$inferSelect;
export type Setting = typeof settings.$inferSelect;
export type DwwmModule = typeof dwwmModules.$inferSelect;
export type DwwmChunk = typeof dwwmChunks.$inferSelect;
export type NewDwwmChunk = typeof dwwmChunks.$inferInsert;
export type KernelMission = typeof kernelMissions.$inferSelect;
export type NewKernelMission = typeof kernelMissions.$inferInsert;
export type KernelMissionEvent = typeof kernelMissionEvents.$inferSelect;

// --- 10. KELYOS LOT 7 — MISSIONS ORCHESTRÉES MULTI-ÉTAPES ---
// Table additive pour la persistance des missions orchestrées (LOT 6).
// Stocke la déclaration, l'état, le rapport et les preuves.
export const orchestratedMissions = pgTable(
  "kernel_orchestrated_missions",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => kernelTenants.id, { onDelete: "cascade" }),
    principalId: uuid("principal_id")
      .notNull()
      .references(() => kernelPrincipals.id, { onDelete: "cascade" }),
    correlationId: varchar("correlation_id", { length: 64 }).notNull(),
    /** Objectif déclaré par l'appelant. */
    goal: text("goal").notNull(),
    /** État global : pending|running|succeeded|partial|failed|blocked|timed_out|cancelled. */
    state: varchar("state", { length: 20 }).default("pending").notNull(),
    /** Déclaration JSONB de la mission (MissionDef sans limites). */
    declaration: jsonb("declaration").$type<Record<string, unknown>>().notNull(),
    /** Rapport JSONB produit par l'orchestrateur après exécution. */
    report: jsonb("report").$type<Record<string, unknown>>(),
    /** Erreur structurée non sensible si échec. */
    error: jsonb("error").$type<{ code: string; message: string }>(),
    /** Clé d'idempotence optionnelle (unique par tenant). */
    idempotencyKey: varchar("idempotency_key", { length: 200 }),
    /** Version du contrat (pour évolution future). */
    contractVersion: integer("contract_version").default(1).notNull(),
    /** LOT 13: Identifiant du processus exécuteur (pour réconciliation fiable). */
    executorId: varchar("executor_id", { length: 64 }),
    /** Feature 004 (#7) — Reprise contrôlée : mission parent dont celle-ci est l'enfant. */
    parentMissionId: uuid("parent_mission_id").references(
      (): AnyPgColumn => orchestratedMissions.id,
      { onDelete: "set null" },
    ),
    /** Feature 004 (#7) — Fil de conversation (assigné au parent à la première reprise). */
    conversationId: uuid("conversation_id"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    startedAt: timestamp("started_at", { withTimezone: true }),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("idx_orch_missions_tenant_state").on(table.tenantId, table.state),
    index("idx_orch_missions_correlation").on(table.correlationId),
    index("idx_orch_missions_created").on(table.createdAt),
    index("idx_orch_missions_parent").on(table.parentMissionId),
    index("idx_orch_missions_conversation").on(table.conversationId),
    uniqueIndex("uq_orch_missions_tenant_key").on(table.tenantId, table.idempotencyKey),
  ],
);

export type OrchestratedMission = typeof orchestratedMissions.$inferSelect;
export type NewOrchestratedMission = typeof orchestratedMissions.$inferInsert;

// --- 11. KELYOS LOT 15 — JOURNAL D'EXÉCUTION PAR ÉTAPE ---
// Table additive pour le persisting step-level journal.
// Chaque enregistrement représente l'état durable d'une étape d'une mission orchestrée.
export const orchestratedMissionSteps = pgTable(
  "kernel_orchestrated_mission_steps",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    missionId: uuid("mission_id")
      .notNull()
      .references(() => orchestratedMissions.id, { onDelete: "cascade" }),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => kernelTenants.id, { onDelete: "cascade" }),
    /** Identifiant stable de l'étape dans la déclaration de mission. */
    stepId: varchar("step_id", { length: 80 }).notNull(),
    /** Outil invoqué (redundant pour lecture directe sans jointure). */
    tool: varchar("tool", { length: 80 }).notNull(),
    /** État persistant : pending|running|succeeded|failed|blocked|cancelled. */
    state: varchar("state", { length: 20 }).default("pending").notNull(),
    /** Exécuteur qui a revendiqué cette étape. */
    executorId: varchar("executor_id", { length: 64 }),
    /** Résultat sérialisé de l'outil (sans secrets). */
    result: jsonb("result"),
    /** Erreur structurée (code + message non sensible). */
    error: jsonb("error").$type<{ code: string; message: string }>(),
    startedAt: timestamp("started_at", { withTimezone: true }),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("uq_orch_steps_mission_step").on(table.missionId, table.stepId),
    index("idx_orch_steps_tenant").on(table.tenantId),
    index("idx_orch_steps_state").on(table.missionId, table.state),
  ],
);

export type OrchestratedMissionStep = typeof orchestratedMissionSteps.$inferSelect;
export type NewOrchestratedMissionStep = typeof orchestratedMissionSteps.$inferInsert;
