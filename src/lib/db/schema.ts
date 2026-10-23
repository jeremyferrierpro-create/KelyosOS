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
    title: varchar("150").notNull(),
    description: text("description"),
    criteria: text("criteria"),
    references: jsonb("references").$type<string[]>(), // Chemins de D:\FORMATION\
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("idx_dwwm_activity_type").on(table.activityType),
  ]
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
