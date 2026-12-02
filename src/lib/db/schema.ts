import {
  pgTable,
  uuid,
  varchar,
  char,
  text,
  integer,
  bigint,
  smallint,
  boolean,
  timestamp,
  date,
  jsonb,
  index,
  uniqueIndex,
  unique,
  foreignKey,
  primaryKey,
  vector,
  check,
  type AnyPgColumn,
} from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";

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
    // Feature 015 — colonne LEGACY (pré-tenant), gelée : elle pointe vers la table
    // `projects` d'avant la gouvernance et n'est plus jamais écrite par les routes
    // gouvernées. Elle est conservée telle quelle (aucun passé réécrit) ; le lien
    // de workspace vit dans `kernelProjectId`.
    projectId: uuid("project_id").references(() => projects.id, { onDelete: "cascade" }),
    // Feature 015 — propriétaire de la ligne : clé d'isolation de toutes les lectures.
    tenantId: uuid("tenant_id").references(() => kernelTenants.id, { onDelete: "cascade" }),
    // Feature 015 — lien gouverné vers le Projet/Workspace (feature 014).
    kernelProjectId: uuid("kernel_project_id").references(() => kernelProjects.id, {
      onDelete: "cascade",
    }),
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
    index("idx_missions_tenant_created").on(table.tenantId, table.createdAt),
    index("idx_missions_tenant_project").on(table.tenantId, table.kernelProjectId),
  ]
);

// --- 3. ARTEFACTS (Code, Specs, Livrables - Sauvegarde complète sans troncature) ---
export const artifacts = pgTable(
  "artifacts",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    // Colonne LEGACY gelée, voir `missions.projectId`.
    projectId: uuid("project_id").references(() => projects.id, { onDelete: "cascade" }),
    missionId: uuid("mission_id").references(() => missions.id, { onDelete: "set null" }),
    // Feature 015 — propriétaire + lien de workspace gouverné. `NOT NULL` : mesuré en base
    // (`information_schema.columns.is_nullable = 'NO'`), la migration 0016 ayant posé
    // `SET NOT NULL` faute de ligne orpheline. Le miroir Drizzle disait `nullable` ; la preuve
    // live 0019 l'a prise en défaut (23502). Corrigé ici, vérifié en T-G de
    // `scripts/verify-production-live.ts` — une colonne dont le type ment se contredit plus tard.
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => kernelTenants.id, { onDelete: "cascade" }),
    kernelProjectId: uuid("kernel_project_id").references(() => kernelProjects.id, {
      onDelete: "cascade",
    }),
    title: varchar("title", { length: 255 }).notNull(),
    type: varchar("type", { length: 50 }).notNull(), // spec | code | design | test | doc | dwwm_deliverable | diagram | schema_model (030 T016, additif ; aucun CHECK en base, la frontière est dans `validators`)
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
    index("idx_artifacts_tenant_created").on(table.tenantId, table.createdAt),
    index("idx_artifacts_tenant_mission").on(table.tenantId, table.missionId),
    // Feature 019 — CIBLE de clés étrangères composites. La clé primaire est mono-colonne,
    // et PostgreSQL refuse une FK composite sur une cible non couverte par un index unique :
    // sans elle, `(tenant_id, artifact_id)` ne peut pas être posée et la preuve de livraison
    // d'un livrable pourrait pointer l'artefact d'un AUTRE tenant. `tenant_id` est NOT NULL
    // (mesuré) : tout artefact a un propriétaire, donc tout artefact satisfait la clé composite
    // de SON tenant — et un artefact d'un autre tenant ne la satisfait jamais.
    uniqueIndex("artifacts_tenant_id_unique").on(table.tenantId, table.id),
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

// --- 6bis. CATALOGUE MODULES DWWM (specs/062 / migration 0039) ---
// Référentiel des 21 modules de formation (D:\FORMATION\MODULES) reliés
// aux compétences canoniques et aux apps candidates de la suite dev web.
// tenant_id NULL = référentiel global ; une ligne par tenant possible.
export const dwwmModuleCatalog = pgTable(
  "dwwm_module_catalog",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id").references(() => kernelTenants.id, { onDelete: "cascade" }),
    moduleSlug: varchar("module_slug", { length: 60 }).notNull(),
    title: varchar("title", { length: 150 }).notNull(),
    domain: varchar("domain", { length: 40 }).notNull(),
    fileCount: integer("file_count").default(0).notNull(),
    competencyCodes: text("competency_codes").array().notNull().default([]),
    appCandidate: varchar("app_candidate", { length: 40 }),
    priority: integer("priority").default(3).notNull(),
    ingestedAt: timestamp("ingested_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("idx_dwwm_module_catalog_domain").on(table.domain),
    index("idx_dwwm_module_catalog_priority").on(table.priority),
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
    // --- Identité légale du VENDEUR (feature 027 / migration 0022) ---
    // Toutes NULLABLES, et c'est la règle, pas un relâchement : aucune ligne existante n'est
    // invalidée et surtout AUCUNE valeur par défaut fiscale n'est inventée. Absence =
    // refus nommé à l'émission (`seller_identity_incomplete`), jamais un repli sur « FR ».
    legalName: varchar("legal_name", { length: 200 }),
    legalForm: varchar("legal_form", { length: 80 }),
    addressLine1: varchar("address_line1", { length: 200 }),
    addressLine2: varchar("address_line2", { length: 200 }),
    postalCode: varchar("postal_code", { length: 20 }),
    city: varchar("city", { length: 120 }),
    countryCode: varchar("country_code", { length: 2 }),
    siren: varchar("siren", { length: 9 }),
    siret: varchar("siret", { length: 14 }),
    vatNumber: varchar("vat_number", { length: 20 }),
    rcs: varchar("rcs", { length: 120 }),
    capitalCents: bigint("capital_cents", { mode: "number" }),
    capitalCurrency: varchar("capital_currency", { length: 3 }),
    iban: varchar("iban", { length: 34 }),
    bic: varchar("bic", { length: 11 }),
    // NULL = « pas encore déclaré » : `false` est une déclaration, pas un défaut.
    vatOnDebits: boolean("vat_on_debits"),
    locale: varchar("locale", { length: 10 }),
    email: varchar("email", { length: 200 }),
    phone: varchar("phone", { length: 40 }),
    website: varchar("website", { length: 200 }),
    // Drapeau qui voyage jusqu'au XML et au PDF : une facture de test ne doit jamais
    // pouvoir passer pour une vraie chez une plateforme agréée.
    isTestData: boolean("is_test_data").default(false).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("idx_kernel_tenants_slug").on(table.slug),
    check(
      "kernel_tenants_country_code_chk",
      sql`${table.countryCode} IS NULL OR ${table.countryCode} ~ '^[A-Z]{2}$'`,
    ),
    check("kernel_tenants_siren_chk", sql`${table.siren} IS NULL OR ${table.siren} ~ '^[0-9]{9}$'`),
    check(
      "kernel_tenants_siret_chk",
      sql`${table.siret} IS NULL OR ${table.siret} ~ '^[0-9]{14}$'`,
    ),
    check(
      "kernel_tenants_capital_chk",
      sql`${table.capitalCents} IS NULL OR ${table.capitalCents} >= 0`,
    ),
  ],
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
  (table) => [
    index("idx_kernel_principals_tenant").on(table.tenantId),
    // Feature 021 — CIBLE de la clé étrangère composite `kernel_notifications_principal_fk`.
    // Comme en 0019 pour `kernel_projects` : la clé primaire est mono-colonne et PostgreSQL
    // refuse une FK composite sur une cible non couverte par un index unique. Sans cet index,
    // « le destinataire est un principal DE CE tenant » ne serait qu'une convention du code.
    // Posé en migration 0020 (additif : un index nouveau, aucune colonne touchée).
    uniqueIndex("kernel_principals_tenant_id_unique").on(table.tenantId, table.id),
  ],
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
    // Feature 039 (C-118, D-FK-12) — ANCRE mission DIRECTE → projet (miroir de 0027 pour
    // l'orchestré). NULLABLE exprès : une mission héritée ou sans projet continue de
    // s'insérer, mais une écriture capability (FR-007 : file.write/code.execute/test.run) lui
    // est REFUSÉE à la route (`resolveRootForMission` → `project_root_missing`). `ON DELETE
    // SET NULL` : supprimer un projet préserve l'historique de ses missions (valeur de preuve).
    kernelProjectId: uuid("kernel_project_id").references(() => kernelProjects.id, {
      onDelete: "set null",
    }),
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
    index("idx_kernel_missions_tenant_project").on(table.tenantId, table.kernelProjectId),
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
    // Feature 039 (C-118) — ANCRE mission → projet. NULLABLE exprès : une mission héritée ou
    // sans projet continue de s'insérer, mais une écriture lui est REFUSÉE (résolue plus haut
    // par `resolveRootForMission` → `project_root_missing`). `ON DELETE SET NULL` : supprimer
    // un projet préserve l'historique de ses missions (valeur de preuve), l'ancre devient NULL.
    kernelProjectId: uuid("kernel_project_id").references(() => kernelProjects.id, {
      onDelete: "set null",
    }),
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
    // Feature 039 (C-118) — jointure tenant→projet pour la résolution de racine (migration 0027).
    index("idx_orch_missions_tenant_project").on(table.tenantId, table.kernelProjectId),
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

// --- 11b. KELYOS FEATURE 045 — APPROBATION HUMAINE PAR PAS DU CHEMIN ORCHISTRÉ (D-FK-11) ---
// Table ADDITIVE et isolée, miroir vérifié de `kernel_mission_approvals` (0014, #008/#055)
// élargie du `step_id` : la forme ratifiée par le propriétaire (01/11, arbitrage 2) est
// l'approbation **par pas** dans le dispatcher orchestré. La FK mission de la table mono
// (`→ kernel_missions`) rendait toute réutilisation structurellement impossible — mesuré
// `schema.ts` (missionId → kernelMissions). L'index UNIQUE PARTIEL (`WHERE status='pending'`
// sur mission/step/tool/args_hash) vit en SQL brut dans la migration `0029` (non généré
// par Drizzle), comme celui de 0014.
export const kernelOrchestratedMissionApprovals = pgTable(
  "kernel_orchestrated_mission_approvals",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => kernelTenants.id, { onDelete: "cascade" }),
    missionId: uuid("mission_id")
      .notNull()
      .references(() => orchestratedMissions.id, { onDelete: "cascade" }),
    /** Identifiant stable du pas dans la déclaration — l'unité d'approbation est le PAS. */
    stepId: varchar("step_id", { length: 80 }).notNull(),
    correlationId: varchar("correlation_id", { length: 64 }).notNull(),
    tool: varchar("tool", { length: 80 }).notNull(),
    /** Empreinte sha256 (outil + args résolus + scope {projectId, stepId}) — JAMAIS servie. */
    argsHash: varchar("args_hash", { length: 64 }).notNull(),
    risk: varchar("risk", { length: 10 }).notNull(),
    status: varchar("status", { length: 12 }).default("pending").notNull(), // pending | approved | denied | expired
    requestedBy: uuid("requested_by")
      .notNull()
      .references(() => kernelPrincipals.id, { onDelete: "cascade" }),
    decidedBy: uuid("decided_by").references(() => kernelPrincipals.id, { onDelete: "set null" }),
    requestedAt: timestamp("requested_at", { withTimezone: true }).defaultNow().notNull(),
    decidedAt: timestamp("decided_at", { withTimezone: true }),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  },
  (table) => [
    check(
      "kernel_orchestrated_mission_approvals_status_chk",
      sql`${table.status} IN ('pending', 'approved', 'denied', 'expired')`,
    ),
    index("idx_orch_approvals_tenant_mission").on(table.tenantId, table.missionId),
    index("idx_orch_approvals_mission_status").on(table.missionId, table.status),
  ],
);

export type KernelOrchestratedMissionApproval = typeof kernelOrchestratedMissionApprovals.$inferSelect;
export type NewKernelOrchestratedMissionApproval = typeof kernelOrchestratedMissionApprovals.$inferInsert;

// --- 12. KELYOS FEATURE 007 — RAG GOUVERNÉ (PHASE MOTEUR 22) ---
// Table ADDITIVE dédiée, **sans altérer** `dwwm_chunks` (données pédagogiques
// préservées). L'extension `vector` et l'index HNSW cosine vivent dans la
// migration SQL `0013_rag_chunks.sql` (non modélisables par Drizzle — ADR-0004).
// Le `tenant_id` porte l'isolation (filtre EN requête, jamais après coup).
export const ragChunks = pgTable(
  "rag_chunks",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => kernelTenants.id, { onDelete: "cascade" }),
    documentId: uuid("document_id").notNull(),
    source: text("source").notNull(), // provenance (chemin/URI/étiquette fourni à l'ingestion)
    chunkIndex: integer("chunk_index").notNull(), // position déterministe du fragment (0-based)
    text: text("text").notNull(),
    // embedding nomic-embed-text — dimension VERROUILLÉE à 768 (mesure réelle, T001).
    embedding: vector("embedding", { dimensions: 768 }),
    embeddingModel: varchar("embedding_model", { length: 100 }).notNull(),
    embeddingDimension: integer("embedding_dimension").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    // Idempotence de réingestion : un fragment = (tenant, document, position).
    uniqueIndex("uq_rag_chunks_tenant_doc_index").on(table.tenantId, table.documentId, table.chunkIndex),
    index("idx_rag_chunks_tenant").on(table.tenantId),
    index("idx_rag_chunks_doc").on(table.tenantId, table.documentId),
  ],
);

export type RagChunk = typeof ragChunks.$inferSelect;
export type NewRagChunk = typeof ragChunks.$inferInsert;

// --- 13. KELYOS FEATURE 008 — APPROBATIONS GOUVERNÉES PAR PALIER DE RISQUE (MOTEUR #09) ---
// Table ADDITIVE et isolée (préfixe kernel_*). N'altère aucune table existante
// (ADR-0005). La garde d'écriture high-risk (`file.write`) persiste ici ses demandes
// et décisions humaines. `tenant_id` porte l'isolation ; l'index UNIQUE PARTIEL
// (`WHERE status='pending'` sur mission/tool/args_hash) empêche l'accumulation de
// demandes — il vit en SQL brut dans la migration `0014` (non généré par Drizzle).
export const kernelMissionApprovals = pgTable(
  "kernel_mission_approvals",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => kernelTenants.id, { onDelete: "cascade" }),
    missionId: uuid("mission_id")
      .notNull()
      .references(() => kernelMissions.id, { onDelete: "cascade" }),
    correlationId: varchar("correlation_id", { length: 64 }).notNull(),
    tool: varchar("tool", { length: 80 }).notNull(),
    argsHash: varchar("args_hash", { length: 64 }).notNull(),
    risk: varchar("risk", { length: 10 }).notNull(),
    status: varchar("status", { length: 12 }).default("pending").notNull(), // pending | approved | denied | expired
    requestedBy: uuid("requested_by")
      .notNull()
      .references(() => kernelPrincipals.id, { onDelete: "cascade" }),
    decidedBy: uuid("decided_by").references(() => kernelPrincipals.id, { onDelete: "set null" }),
    requestedAt: timestamp("requested_at", { withTimezone: true }).defaultNow().notNull(),
    decidedAt: timestamp("decided_at", { withTimezone: true }),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    executedAt: timestamp("executed_at", { withTimezone: true }), // T032 : consommation unique
  },
  (table) => [
    check(
      "kernel_mission_approvals_status_chk",
      sql`${table.status} IN ('pending', 'approved', 'denied', 'expired')`,
    ),
    index("idx_approvals_tenant_mission").on(table.tenantId, table.missionId),
    index("idx_approvals_mission_status").on(table.missionId, table.status),
  ],
);

export type KernelMissionApproval = typeof kernelMissionApprovals.$inferSelect;
export type NewKernelMissionApproval = typeof kernelMissionApprovals.$inferInsert;

// --- SOCLE PROJET / WORKSPACE GOUVERNÉ (feature 014, migration 0015) ---
//
// Contenant de premier niveau RÉELLEMENT isolé par tenant. La table historique
// `projects` (plus haut) reste en place mais n'est plus exposée par l'API : elle ne
// portait ni tenant ni session, et son slug était unique GLOBALEMENT.
//
// Unicité portée par (tenant_id, slug) : deux espaces distincts peuvent nommer leur
// projet de la même façon sans se marcher dessus, et aucun slug ne traverse un tenant.
export const kernelProjects = pgTable(
  "kernel_projects",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => kernelTenants.id, { onDelete: "cascade" }),
    slug: varchar("slug", { length: 100 }).notNull(),
    name: varchar("name", { length: 150 }).notNull(),
    description: text("description"),
    status: varchar("status", { length: 30 }).default("active").notNull(), // active | archived
    // Feature 039 — C-118 (migration 0026). Racine absolue de l'atelier du projet. `null` =
    // atelier **non provisionné** (décision D4) : c'est un état honnête, pas une valeur à
    // deviner. La résolution et les refus sont dans `src/lib/workspace/root.ts` ; l'écriture
    // se fait par réclamation atomique (`UPDATE … WHERE workspace_root IS NULL`), jamais par
    // trigger. Une racine **relative** serait refusée en base : elle dépendrait du répertoire
    // courant, exactement ce que cette unité supprime (`root: process.cwd()`, D-FK-06).
    workspaceRoot: text("workspace_root"),
    // Auteur : null si le principal est supprimé — l'espace survit à son créateur.
    createdBy: uuid("created_by").references(() => kernelPrincipals.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("kernel_projects_tenant_slug_unique").on(table.tenantId, table.slug),
    // Feature 019 — CIBLE de clés étrangères composites. La clé primaire est mono-colonne,
    // et PostgreSQL refuse une FK composite sur une cible non couverte par un index unique
    // : sans elle, `(tenant_id, kernel_project_id)` ne peut pas être posée et l'isolation
    // ne serait plus qu'une convention du code. Posé en migration 0019 (additif).
    uniqueIndex("kernel_projects_tenant_id_unique").on(table.tenantId, table.id),
    index("idx_kernel_projects_tenant").on(table.tenantId),
    index("idx_kernel_projects_tenant_created").on(table.tenantId, table.createdAt),
    check(
      "kernel_projects_workspace_root_not_empty",
      sql`${table.workspaceRoot} IS NULL OR btrim(${table.workspaceRoot}) <> ''`,
    ),
    check(
      "kernel_projects_workspace_root_absolute",
      sql`${table.workspaceRoot} IS NULL OR ${table.workspaceRoot} ~ '^([A-Za-z]:[\\/]|/)'`,
    ),
  ],
);

export type KernelProject = typeof kernelProjects.$inferSelect;
export type NewKernelProject = typeof kernelProjects.$inferInsert;

// --- RÉFÉRENTIELS PAYS (feature 027, migration 0022) ---
//
// Ces trois tables remplacent des constantes qui étaient DANS le code et qui n'étaient vraies
// qu'en France : `TAX_RATES_BPS = [0, 550, 1000, 2000]`, un `CHECK` identique en base, et une
// unité mineure de 2 supposée partout (« toute monnaie est un entier de centimes »).
//
// Elles sont GLOBALES (aucune n'a de `tenant_id`) : un taux belge ne dépend pas du client qui
// facture, il dépend de la loi belge. Un pack sans `source_url` ne peut pas exister.
export const refCurrencies = pgTable(
  "ref_currencies",
  {
    code: varchar("code", { length: 3 }).primaryKey(),
    // Code numérique ISO 4217 en TEXTE : un entier perdrait le zéro de `036`.
    numericCode: varchar("numeric_code", { length: 3 }).notNull().unique(),
    // L'unité mineure est la DONNÉE qui manquait : 2 pour l'euro, 0 pour le yen, 3 pour le dinar.
    minorUnit: smallint("minor_unit").notNull(),
    symbol: varchar("symbol", { length: 8 }),
    nameEn: varchar("name_en", { length: 60 }).notNull(),
  },
  (table) => [
    check("ref_currencies_code_chk", sql`${table.code} ~ '^[A-Z]{3}$'`),
    check("ref_currencies_numeric_chk", sql`${table.numericCode} ~ '^[0-9]{3}$'`),
    check("ref_currencies_minor_chk", sql`${table.minorUnit} BETWEEN 0 AND 3`),
  ],
);

export type RefCurrency = typeof refCurrencies.$inferSelect;

export const refCountryPacks = pgTable(
  "ref_country_packs",
  {
    countryCode: varchar("country_code", { length: 2 }).primaryKey(),
    currency: varchar("currency", { length: 3 })
      .notNull()
      .references(() => refCurrencies.code),
    locale: varchar("locale", { length: 10 }).notNull(),
    // Régime de facturation électronique tel que la loi du pays l'impose aujourd'hui.
    eInvoicingRegime: varchar("e_invoicing_regime", { length: 40 }).notNull(),
    // Sérialisations admises (EN 16931 déclinée en CII/Factur-X et UBL/Peppol).
    formats: text("formats").array().notNull(),
    // Le format IMPOSÉ PAR LA LOI, quand il en existe un. NULL = aucun format imposé : le motif
    // `DE`/`FA` s'applique alors comme convention PRODUIT, pas comme règle légale.
    numberingPattern: text("numbering_pattern"),
    numberingNote: text("numbering_note"),
    defaultDocumentTypeCode: varchar("default_document_type_code", { length: 3 })
      .default("380")
      .notNull(),
    // complete | partial | absent — seul `complete` autorise l'émission.
    status: varchar("status", { length: 10 }).default("absent").notNull(),
    // NOT NULL, et ce n'est pas décoratif : un pack sans source est une affirmation sans preuve.
    sourceUrl: text("source_url").notNull(),
    verifiedOn: date("verified_on", { mode: "string" }).notNull(),
    effectiveFrom: date("effective_from", { mode: "string" }),
    effectiveTo: date("effective_to", { mode: "string" }),
  },
  (table) => [
    check("ref_country_packs_country_chk", sql`${table.countryCode} ~ '^[A-Z]{2}$'`),
    check("ref_country_packs_status_chk", sql`${table.status} IN ('complete', 'partial', 'absent')`),
    check("ref_country_packs_formats_chk", sql`array_length(${table.formats}, 1) >= 1`),
    check(
      "ref_country_packs_source_chk",
      sql`${table.sourceUrl} LIKE 'https://%' AND char_length(${table.sourceUrl}) >= 20`,
    ),
  ],
);

export type RefCountryPack = typeof refCountryPacks.$inferSelect;

export const refTaxRates = pgTable(
  "ref_tax_rates",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    countryCode: varchar("country_code", { length: 2 })
      .notNull()
      .references(() => refCountryPacks.countryCode, { onDelete: "cascade" }),
    // standard | reduced_1 | reduced_2 | super_reduced | zero | parking — la FORME légale du
    // taux (directive 2006/112/CE, art. 97 et 98), pas son nombre.
    kind: varchar("kind", { length: 15 }).notNull(),
    rateBps: integer("rate_bps").notNull(),
    label: varchar("label", { length: 80 }).notNull(),
    // On n'affirme JAMAIS « ce taux existe depuis telle date » : on affirme « au 30/10/2026, ce
    // taux est en vigueur ». Une réforme crée une NOUVELLE ligne et ferme l'ancienne.
    effectiveFrom: date("effective_from", { mode: "string" }).notNull(),
    effectiveTo: date("effective_to", { mode: "string" }),
    sourceUrl: text("source_url").notNull(),
    verifiedOn: date("verified_on", { mode: "string" }).notNull(),
  },
  (table) => [
    index("idx_ref_tax_rates_country_kind").on(
      table.countryCode,
      table.kind,
      table.effectiveFrom,
    ),
    unique("ref_tax_rates_unique").on(table.countryCode, table.kind, table.effectiveFrom),
    check(
      "ref_tax_rates_kind_chk",
      sql`${table.kind} IN ('standard', 'reduced_1', 'reduced_2', 'super_reduced', 'zero', 'parking')`,
    ),
    // Bornes EUROPÉENNES : c'est ce qui remplace le `CHECK` français `IN (0, 550, 1000, 2000)`
    // sans relâcher la contrainte. « parking < taux normal » compare DEUX lignes : un `CHECK` ne
    // voit pas les autres lignes, cette relation est vérifiée par `isLegalRate()` (module pur).
    check(
      "ref_tax_rates_bounds_chk",
      sql`(${table.kind} = 'standard' AND ${table.rateBps} >= 1500)
        OR (${table.kind} = 'super_reduced' AND ${table.rateBps} >= 0 AND ${table.rateBps} < 500)
        OR (${table.kind} = 'zero' AND ${table.rateBps} = 0)
        OR (${table.kind} = 'parking' AND ${table.rateBps} >= 1200)
        OR (${table.kind} IN ('reduced_1', 'reduced_2') AND ${table.rateBps} > 0 AND ${table.rateBps} < 1500)`,
    ),
    check("ref_tax_rates_rate_chk", sql`${table.rateBps} BETWEEN 0 AND 5000`),
    check("ref_tax_rates_label_chk", sql`char_length(btrim(${table.label})) BETWEEN 1 AND 80`),
    check("ref_tax_rates_source_chk", sql`${table.sourceUrl} LIKE 'https://%'`),
  ],
);

export type RefTaxRate = typeof refTaxRates.$inferSelect;

// --- RÉFÉRENTIEL DES UNITÉS DE MESURE (feature 027 / migration 0025, additif) ---
//
// BT-130 (`unitCode`) n'avait AUCUNE table pour en dire le sens. UN/ECE Recommandation 20 : une
// référence GLOBALE (aucun `tenant_id`, comme `ref_*` 0022) — un `KGM` ne dépend pas du client qui
// facture. La FK d'`erp_document_lines.unit_code` juge en base qu'un code est RÉEL, pas en écran.
export const refUnitCodes = pgTable(
  "ref_unit_codes",
  {
    code: varchar("code", { length: 3 }).primaryKey(),
    name: varchar("name", { length: 120 }).notNull(),
    category: varchar("category", { length: 40 }),
    sourceUrl: text("source_url").notNull(),
  },
  (table) => [
    check("ref_unit_codes_code_chk", sql`${table.code} ~ '^[A-Z0-9]{2,3}$'`),
    check("ref_unit_codes_name_chk", sql`char_length(btrim(${table.name})) BETWEEN 1 AND 120`),
    check("ref_unit_codes_source_chk", sql`${table.sourceUrl} LIKE 'https://%'`),
  ],
);

export type RefUnitCode = typeof refUnitCodes.$inferSelect;

// --- CRM GOUVERNÉ (feature 016, migration 0017) ---
//
// Contacts/prospects et affaires commerciales, isolés par tenant comme `kernel_projects`.
// Deux choix structurels valent d'être lus avant de modifier ce bloc :
//   * la clé étrangère de `crm_deals` vers `crm_contacts` est COMPOSITE
//     (tenant_id, contact_id) — une affaire ne peut pas référencer le contact d'un
//     autre tenant, même si le code se trompait ;
//   * `amount_cents` est un ENTIER de centimes : de l'argent ne se stocke pas en
//     flottant, et le formatage se fait à l'affichage (`lib/crm/pipeline.ts`).
export const crmContacts = pgTable(
  "crm_contacts",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => kernelTenants.id, { onDelete: "cascade" }),
    // Espace de travail de rattachement : facultatif, un prospect peut précéder l'espace.
    kernelProjectId: uuid("kernel_project_id").references(() => kernelProjects.id, {
      onDelete: "set null",
    }),
    name: varchar("name", { length: 150 }).notNull(),
    company: varchar("company", { length: 150 }),
    // --- Qualité de la partie (feature 027 / migration 0022) ---
    // `partyType` est NULLABLE À DESSEIN : les contacts déjà en base n'ont pas de type
    // déclaré, et les marquer `company` par défaut inventerait un fait (un contact peut
    // être un particulier). NULL = « non qualifié » → refus `buyer_party_type_missing`
    // à l'émission. Le remplissage se fait à la saisie, jamais par migration.
    partyType: varchar("party_type", { length: 20 }), // individual | company
    firstName: varchar("first_name", { length: 80 }),
    lastName: varchar("last_name", { length: 80 }),
    civility: varchar("civility", { length: 20 }), // mr | mrs | other
    legalForm: varchar("legal_form", { length: 80 }),
    email: varchar("email", { length: 200 }),
    phone: varchar("phone", { length: 40 }),
    // --- Adresse électronique + contact de la partie (migration 0025 / FR-034) ---
    // BT-34/BT-49 (schéma + valeur), BT-41/42/43 (contact). Nullables : propagées au gel à l'émission.
    electronicAddressScheme: varchar("electronic_address_scheme", { length: 20 }),
    electronicAddressValue: varchar("electronic_address_value", { length: 255 }),
    contactName: varchar("contact_name", { length: 150 }),
    contactPhone: varchar("contact_phone", { length: 40 }),
    contactEmail: varchar("contact_email", { length: 200 }),
    status: varchar("status", { length: 30 }).default("lead").notNull(), // lead | prospect | client | archived
    notes: text("notes"),
    // Auteur : null si le principal est supprimé — le contact survit à son créateur.
    createdBy: uuid("created_by").references(() => kernelPrincipals.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    // Cible de la FK composite de `crm_deals` : (tenant_id, id) est déjà unique du fait
    // de la clé primaire, mais PostgreSQL exige une contrainte NOMMÉE pour la référencer.
    unique("crm_contacts_tenant_id_unique").on(table.tenantId, table.id),
    // Un e-mail unique PAR TENANT, et seulement s'il existe : deux entreprises distinctes
    // peuvent porter le même contact ; plusieurs prospects sans e-mail coexistent.
    uniqueIndex("crm_contacts_tenant_email_unique")
      .on(table.tenantId, sql`lower(${table.email})`)
      .where(sql`${table.email} IS NOT NULL`),
    index("idx_crm_contacts_tenant_created").on(table.tenantId, table.createdAt),
    index("idx_crm_contacts_tenant_status").on(table.tenantId, table.status),
    index("idx_crm_contacts_tenant_project").on(table.tenantId, table.kernelProjectId),
    check(
      "crm_contacts_status_chk",
      sql`${table.status} IN ('lead', 'prospect', 'client', 'archived')`,
    ),
    check(
      "crm_contacts_party_type_chk",
      sql`${table.partyType} IS NULL OR ${table.partyType} IN ('individual', 'company')`,
    ),
    check(
      "crm_contacts_civility_chk",
      sql`${table.civility} IS NULL OR ${table.civility} IN ('mr', 'mrs', 'other')`,
    ),
    check(
      "crm_contacts_electronic_pair_chk",
      sql`(${table.electronicAddressScheme} IS NULL AND ${table.electronicAddressValue} IS NULL)
        OR (${table.electronicAddressScheme} IS NOT NULL AND char_length(btrim(${table.electronicAddressValue})) >= 1)`,
    ),
    check("crm_contacts_email_shape_chk", sql`${table.contactEmail} IS NULL OR ${table.contactEmail} ~ '@'`),
  ],
);

export type CrmContact = typeof crmContacts.$inferSelect;
export type NewCrmContact = typeof crmContacts.$inferInsert;

// --- PARTIE ACHETEUSE : identifiants et adresses en LIGNES (feature 027, migration 0022) ---
//
// Pourquoi pas des colonnes `siren`, `vat_number`, `address` sur `crm_contacts` ?
//   * un client peut porter PLUSIEURS identifiants (SIREN, TVA intracommunautaire) et deux
//     numéros du même schéma n'ont pas de sens — d'où une ligne par identifiant ;
//   * un client belge n'a pas de SIREN : trois colonnes françaises seraient fausses ailleurs ;
//   * facturation et livraison diffèrent, et un client a plusieurs adresses.
// Le schéma DIT à quoi obéit un numéro (`scheme`), donc comment le valider : la validation de
// FORME vit dans un module pur (`src/lib/crm/party.ts`), la base ne juge que la non-vacuité.
export const crmPartyTaxIds = pgTable(
  "crm_party_tax_ids",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => kernelTenants.id, { onDelete: "cascade" }),
    contactId: uuid("contact_id").notNull(),
    scheme: varchar("scheme", { length: 20 }).notNull(), // FR_SIREN | FR_SIRET | EU_VAT | OTHER
    value: varchar("value", { length: 40 }).notNull(),
    countryCode: varchar("country_code", { length: 2 }),
    isPrimary: boolean("is_primary").default(false).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    // La propriété de ligne est tenue EN BASE : un identifiant accroché au contact d'un voisin
    // est inreprésentable, même si le code se trompait (même forme que `crm_deals_contact_fk`).
    foreignKey({
      name: "crm_party_tax_ids_contact_fk",
      columns: [table.tenantId, table.contactId],
      foreignColumns: [crmContacts.tenantId, crmContacts.id],
    }).onDelete("cascade"),
    unique("crm_party_tax_ids_scheme_unique").on(table.tenantId, table.contactId, table.scheme),
    unique("crm_party_tax_ids_tenant_id_unique").on(table.tenantId, table.id),
    index("idx_crm_party_tax_ids_tenant_contact").on(table.tenantId, table.contactId),
    check(
      "crm_party_tax_ids_scheme_chk",
      sql`${table.scheme} IN ('FR_SIREN', 'FR_SIRET', 'EU_VAT', 'OTHER')`,
    ),
    check(
      "crm_party_tax_ids_value_chk",
      sql`char_length(btrim(${table.value})) BETWEEN 1 AND 40`,
    ),
    check(
      "crm_party_tax_ids_country_chk",
      sql`${table.countryCode} IS NULL OR ${table.countryCode} ~ '^[A-Z]{2}$'`,
    ),
  ],
);

export type CrmPartyTaxId = typeof crmPartyTaxIds.$inferSelect;
export type NewCrmPartyTaxId = typeof crmPartyTaxIds.$inferInsert;

export const crmPartyAddresses = pgTable(
  "crm_party_addresses",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => kernelTenants.id, { onDelete: "cascade" }),
    contactId: uuid("contact_id").notNull(),
    role: varchar("role", { length: 10 }).notNull(), // billing | delivery | other
    line1: varchar("line1", { length: 200 }).notNull(),
    line2: varchar("line2", { length: 200 }),
    postalCode: varchar("postal_code", { length: 20 }),
    city: varchar("city", { length: 120 }),
    // NOT NULL : une adresse sans pays n'est pas facturable, et un code postal français ne
    // permet pas de déduire le pays d'une facture belge.
    countryCode: varchar("country_code", { length: 2 }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    foreignKey({
      name: "crm_party_addresses_contact_fk",
      columns: [table.tenantId, table.contactId],
      foreignColumns: [crmContacts.tenantId, crmContacts.id],
    }).onDelete("cascade"),
    unique("crm_party_addresses_tenant_id_unique").on(table.tenantId, table.id),
    // UNE SEULE adresse de facturation : deux adresses de facturation, c'est deux factures
    // possibles pour le même document. Index PARTIEL : `delivery` et `other` restent multiples.
    uniqueIndex("crm_party_addresses_billing_unique")
      .on(table.tenantId, table.contactId)
      .where(sql`${table.role} = 'billing'`),
    index("idx_crm_party_addresses_tenant_contact").on(table.tenantId, table.contactId, table.role),
    check("crm_party_addresses_role_chk", sql`${table.role} IN ('billing', 'delivery', 'other')`),
    check(
      "crm_party_addresses_line1_chk",
      sql`char_length(btrim(${table.line1})) BETWEEN 1 AND 200`,
    ),
    check("crm_party_addresses_country_chk", sql`${table.countryCode} ~ '^[A-Z]{2}$'`),
  ],
);

export type CrmPartyAddress = typeof crmPartyAddresses.$inferSelect;
export type NewCrmPartyAddress = typeof crmPartyAddresses.$inferInsert;

export const crmDeals = pgTable(
  "crm_deals",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => kernelTenants.id, { onDelete: "cascade" }),
    kernelProjectId: uuid("kernel_project_id").references(() => kernelProjects.id, {
      onDelete: "set null",
    }),
    contactId: uuid("contact_id").notNull(),
    title: varchar("title", { length: 200 }).notNull(),
    amountCents: integer("amount_cents").default(0).notNull(),
    currency: varchar("currency", { length: 3 }).default("EUR").notNull(),
    stage: varchar("stage", { length: 30 }).default("new").notNull(), // new | qualified | proposal | negotiation | won | lost
    expectedCloseDate: date("expected_close_date", { mode: "string" }),
    notes: text("notes"),
    createdBy: uuid("created_by").references(() => kernelPrincipals.id, { onDelete: "set null" }),
    // Horodatages de sortie : remplis par le dépôt au passage en won/lost, effacés au retour.
    wonAt: timestamp("won_at", { withTimezone: true }),
    lostAt: timestamp("lost_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    // Index **unique** (et non contrainte) posé par `0031:54` et rejoué par `0032` sous le même nom avec
    // `IF NOT EXISTS` : il porte la cible de la FK composite `erp_price_versions_deal_fk` (0031) puis
    // de `crm_followups_deal_fk` (0032). Les deux actes sont ainsi indépendants de leur ordre.
    uniqueIndex("crm_deals_tenant_id_unique_index").on(table.tenantId, table.id),
    foreignKey({
      name: "crm_deals_contact_fk",
      columns: [table.tenantId, table.contactId],
      foreignColumns: [crmContacts.tenantId, crmContacts.id],
    }).onDelete("cascade"),
    index("idx_crm_deals_tenant_created").on(table.tenantId, table.createdAt),
    index("idx_crm_deals_tenant_stage").on(table.tenantId, table.stage),
    index("idx_crm_deals_tenant_contact").on(table.tenantId, table.contactId),
    index("idx_crm_deals_tenant_project").on(table.tenantId, table.kernelProjectId),
    check(
      "crm_deals_stage_chk",
      sql`${table.stage} IN ('new', 'qualified', 'proposal', 'negotiation', 'relance_1', 'relance_2', 'relance_3', 'won', 'lost', 'dead')`,
    ),
    check("crm_deals_amount_chk", sql`${table.amountCents} >= 0`),
    check("crm_deals_currency_chk", sql`${table.currency} ~ '^[A-Z]{3}$'`),
  ],
);

export type CrmDeal = typeof crmDeals.$inferSelect;
export type NewCrmDeal = typeof crmDeals.$inferInsert;

// --- ERP GOUVERNÉ (feature 018, migration 0018) ---
//
// Devis, factures, lignes et encaissements d'un tenant. Quatre choix structurels,
// tous Vérifiés en base par `scripts/apply-0018.mjs` :
//   * toute clé étrangère est COMPOSITE `(tenant_id, …)` — un document ne peut pas
//     pointer le contact d'autrui, ni une ligne le document d'autrui ;
//   * la monnaie est un ENTIER de centimes, la quantité un ENTIER de centièmes, le
//     taux de TVA en points de base : aucun flottant n'entre dans un total ;
//   * `CHECK (total_cents = subtotal_cents + tax_cents)` rend un document dont le
//     total contredit ses composantes Inreprésentable, et le `CHECK` d'arrondi écrit
//     la règle `half-up` côté base, pas seulement côté application ;
//   * les règles de suppression sont comptables : RESTRICT sur le contact et sur les
//     règlements (une facture encaissée ne disparaît pas), SET NULL sur le devis
//     d'origine (une trace, pas une dépendance).
export const erpDocuments = pgTable(
  "erp_documents",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => kernelTenants.id, { onDelete: "cascade" }),
    kernelProjectId: uuid("kernel_project_id").references(() => kernelProjects.id, {
      onDelete: "set null",
    }),
    // NOT NULL : un document commercial sans client n'est pas opposable.
    contactId: uuid("contact_id").notNull(),
    kind: varchar("kind", { length: 10 }).notNull(), // quote | invoice
    // Attribué par la séquence du tenant (`erp_number_sequences`), jamais par le client.
    number: varchar("number", { length: 40 }).notNull(),
    // Le STATUT est le cycle commercial. L'état de règlement et le retard sont DÉRIVÉS
    // (`lib/erp/schedule.ts`) : les stockerait figerait un mensonge dès le lendemain.
    status: varchar("status", { length: 20 }).default("draft").notNull(),
    currency: varchar("currency", { length: 3 }).default("EUR").notNull(),
    issuedOn: date("issued_on", { mode: "string" }).notNull(),
    dueOn: date("due_on", { mode: "string" }),
    paymentTermDays: integer("payment_term_days").default(30).notNull(),
    // La clé étrangère COMPOSITE de cette colonne vers `erp_documents (tenant_id, id)`
    // (`erp_documents_source_quote_fk`) existe dans la migration 0018 et est VÉRIFIÉE en base par
    // `apply-0018.mjs`. Elle n'est PAS déclarée ici : une table qui se référence elle-même dans
    // son propre initialiseur tombe sous l'inférence circulaire de TypeScript (TS7022).
    // FORME RÉELLE EN BASE, relue le 03/11 : `ON DELETE SET NULL ("source_quote_id")` — la
    // qualification par colonne est l'objet de `drizzle/0030_fk_set_null_columns.sql` (feature
    // 047) : le `SET NULL` non qualifié de 0018 nullifiait aussi `tenant_id` et faisait échouer
    // la suppression du devis en `23502`, ce qui contredisait la promesse « le devis d'origine
    // est une trace, pas une dépendance ». La base reste l'autorité de l'intégrité ; le dépôt
    // passe par `convertQuote`, qui ne fabrique que des devis `accepted` DU MÊME tenant.
    sourceQuoteId: uuid("source_quote_id"),
    // Recalculés par le dépôt depuis les lignes à chaque écriture ; une valeur
    // transmise par un client n'est jamais lue (FR-004).
    subtotalCents: integer("subtotal_cents").default(0).notNull(),
    taxCents: integer("tax_cents").default(0).notNull(),
    totalCents: integer("total_cents").default(0).notNull(),
    notes: text("notes"),
    createdBy: uuid("created_by").references(() => kernelPrincipals.id, { onDelete: "set null" }),
    // Mentions documentaires Factur-X / EN 16931 (migration 0024)
    operationNature: varchar("operation_nature", { length: 10 }),
    documentTypeCode: varchar("document_type_code", { length: 3 }).default("380").notNull(),
    paymentMeansCode: varchar("payment_means_code", { length: 3 }),
    buyerReference: varchar("buyer_reference", { length: 120 }),
    sellerCountryCode: varchar("seller_country_code", { length: 2 }),
    language: varchar("language", { length: 10 }),
    // --- Livraison, paiement, conditions, pénalités (migration 0025 / FR-032, FR-033) ---
    // Toutes nullables : un brouillon peut être partiel ; la garde d'émission juge la complétude,
    // pas la base. Aucun DEFAULT fiscal : ni date, ni taux, ni montant inventés.
    deliveryDate: date("delivery_date", { mode: "string" }),
    deliveryPeriodStart: date("delivery_period_start", { mode: "string" }),
    deliveryPeriodEnd: date("delivery_period_end", { mode: "string" }),
    paymentTerms: text("payment_terms"),
    discountTermsBps: integer("discount_terms_bps"),
    discountDueDate: date("discount_due_date", { mode: "string" }),
    latePaymentInterestBps: integer("late_payment_interest_bps"),
    latePenaltyFlatCents: integer("late_penalty_flat_cents"),
    latePenaltyPercentBps: integer("late_penalty_percent_bps"),
    paymentReference: varchar("payment_reference", { length: 120 }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    unique("erp_documents_tenant_id_unique").on(table.tenantId, table.id),
    // Un numéro ne se rejoue pas dans un tenant : filet contre deux allocations
    // concurrentes qui se croiraient séparées.
    uniqueIndex("erp_documents_tenant_number_unique").on(table.tenantId, table.number),
    // Un devis ne se convertit qu'une fois (index PARTIEL : les factures émises sans
    // devis, qui sont la normale, n'entrent pas dans la contrainte).
    uniqueIndex("erp_documents_tenant_source_quote_unique")
      .on(table.tenantId, table.sourceQuoteId)
      .where(sql`${table.sourceQuoteId} IS NOT NULL`),
    foreignKey({
      name: "erp_documents_contact_fk",
      columns: [table.tenantId, table.contactId],
      foreignColumns: [crmContacts.tenantId, crmContacts.id],
    }).onDelete("restrict"),
    index("idx_erp_documents_tenant_kind_status").on(table.tenantId, table.kind, table.status),
    index("idx_erp_documents_tenant_issued").on(table.tenantId, table.issuedOn),
    index("idx_erp_documents_tenant_contact").on(table.tenantId, table.contactId),
    check("erp_documents_kind_chk", sql`${table.kind} IN ('quote', 'invoice')`),
    check(
      "erp_documents_kind_status_chk",
      sql`(${table.kind} = 'quote' AND ${table.status} IN ('draft', 'sent', 'accepted', 'refused', 'cancelled'))
        OR (${table.kind} = 'invoice' AND ${table.status} IN ('draft', 'sent', 'cancelled'))`,
    ),
    check("erp_documents_currency_chk", sql`${table.currency} ~ '^[A-Z]{3}$'`),
    check("erp_documents_number_chk", sql`${table.number} ~ '^(DE|FA)-[0-9]{4}-[0-9]{4,6}$'`),
    check(
      "erp_documents_totals_chk",
      sql`${table.subtotalCents} >= 0 AND ${table.taxCents} >= 0 AND ${table.totalCents} >= 0 AND ${table.totalCents} = ${table.subtotalCents} + ${table.taxCents}`,
    ),
    check("erp_documents_term_chk", sql`${table.paymentTermDays} BETWEEN 0 AND 365`),
    check("erp_documents_dates_chk", sql`${table.dueOn} IS NULL OR ${table.dueOn} >= ${table.issuedOn}`),
    check("erp_documents_operation_nature_chk", sql`${table.operationNature} IS NULL OR ${table.operationNature} IN ('goods', 'services', 'mixed')`),
    check("erp_documents_seller_country_chk", sql`${table.sellerCountryCode} IS NULL OR ${table.sellerCountryCode} ~ '^[A-Z]{2}$'`),
    check("erp_documents_type_code_chk", sql`${table.documentTypeCode} ~ '^[0-9]{3}$'`),
    // Bornes 0025 (points de base entiers, monnaie entière) — les mêmes limites que le module pur.
    check("erp_documents_discount_bps_chk", sql`${table.discountTermsBps} IS NULL OR ${table.discountTermsBps} BETWEEN 0 AND 10000`),
    check("erp_documents_late_interest_chk", sql`${table.latePaymentInterestBps} IS NULL OR ${table.latePaymentInterestBps} BETWEEN 0 AND 10000`),
    check("erp_documents_late_penalty_flat_chk", sql`${table.latePenaltyFlatCents} IS NULL OR (${table.latePenaltyFlatCents} >= 0 AND ${table.latePenaltyFlatCents} <= 1000000000)`),
    check("erp_documents_late_penalty_percent_chk", sql`${table.latePenaltyPercentBps} IS NULL OR ${table.latePenaltyPercentBps} BETWEEN 0 AND 10000`),
    check(
      "erp_documents_delivery_period_chk",
      sql`(${table.deliveryPeriodStart} IS NULL AND ${table.deliveryPeriodEnd} IS NULL)
        OR (${table.deliveryPeriodStart} IS NOT NULL AND ${table.deliveryPeriodEnd} IS NOT NULL
            AND ${table.deliveryPeriodEnd} >= ${table.deliveryPeriodStart})`,
    ),
  ],
);

export type ErpDocument = typeof erpDocuments.$inferSelect;
export type NewErpDocument = typeof erpDocuments.$inferInsert;

export const erpDocumentLines = pgTable(
  "erp_document_lines",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => kernelTenants.id, { onDelete: "cascade" }),
    documentId: uuid("document_id").notNull(),
    position: integer("position").default(1).notNull(),
    description: varchar("description", { length: 500 }).notNull(),
    // « 1,5 » devient 150 : un entier de centièmes, pas un flottant binaire.
    quantityHundredths: integer("quantity_hundredths").notNull(),
    unitPriceCents: integer("unit_price_cents").notNull(),
    // Points de base : 550 = 5,5 %. Liste AUTORISÉE (risque fiscal, pas une liberté).
    taxBps: integer("tax_bps").default(2000).notNull(),
    // FK vers le référentiel des taux sourcés (0024 — remplace le CHECK hexagonal)
    taxRateId: uuid("tax_rate_id"),
    lineTotalCents: integer("line_total_cents").default(0).notNull(),
    // --- Article normé + unité de mesure (migration 0025 / FR-030, FR-031) ---
    // `description` RESTE (historique, jamais effacé) ; `itemName` porte le BT-153 canonique.
    itemName: varchar("item_name", { length: 200 }),
    itemDescription: varchar("item_description", { length: 500 }),
    sellerItemId: varchar("seller_item_id", { length: 80 }),
    buyerItemId: varchar("buyer_item_id", { length: 80 }),
    gtin: varchar("gtin", { length: 14 }),
    originCountryCode: varchar("origin_country_code", { length: 2 }),
    grossWeightGrams: integer("gross_weight_grams"),
    netWeightGrams: integer("net_weight_grams"),
    // BT-130 : référencé dans `ref_unit_codes` (code RÉEL ou absent ; jamais un `UNIT` inventé).
    unitCode: varchar("unit_code", { length: 3 }),
    // 0031 / FR-007 : **trace** de la prestation d'origine. Jamais un chemin de résolution de prix (D-5).
    // Sa FK composite `erp_document_lines_service_fk` n'existe que dans `drizzle/0031` § 11 : la cible
    // `erpServices` est déclarée plus bas et `drizzle-orm` exige la colonne cible immédiatement.
    serviceId: uuid("service_id"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    unique("erp_document_lines_tenant_document_unique").on(table.tenantId, table.id),
    unique("erp_document_lines_position_unique").on(table.tenantId, table.documentId, table.position),
    foreignKey({
      name: "erp_document_lines_document_fk",
      columns: [table.tenantId, table.documentId],
      foreignColumns: [erpDocuments.tenantId, erpDocuments.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "erp_document_lines_tax_rate_fk",
      columns: [table.taxRateId],
      foreignColumns: [refTaxRates.id],
    }).onDelete("restrict"),
    foreignKey({
      name: "erp_document_lines_unit_code_fk",
      columns: [table.unitCode],
      foreignColumns: [refUnitCodes.code],
    }).onDelete("restrict"),
    index("idx_erp_document_lines_document_position").on(table.tenantId, table.documentId, table.position),
    index("idx_erp_document_lines_tax_rate").on(table.taxRateId),
    check("erp_document_lines_description_chk", sql`char_length(${table.description}) BETWEEN 1 AND 500`),
    check("erp_document_lines_position_chk", sql`${table.position} >= 1`),
    check("erp_document_lines_quantity_chk", sql`${table.quantityHundredths} > 0`),
    check("erp_document_lines_price_chk", sql`${table.unitPriceCents} >= 0`),
    check("erp_document_lines_total_chk", sql`${table.lineTotalCents} >= 0`),
    // Demi-supériorité écrite en arithmétique entière. Le `::bigint` évite tout
    // débordement par multiplication intermédiaire.
    check(
      "erp_document_lines_rounding_chk",
      sql`${table.lineTotalCents} = FLOOR((${table.quantityHundredths}::bigint * ${table.unitPriceCents} + 50) / 100)::integer`,
    ),
    // Bornes article 0025.
    check("erp_document_lines_item_name_chk", sql`${table.itemName} IS NULL OR char_length(btrim(${table.itemName})) BETWEEN 1 AND 200`),
    check("erp_document_lines_gtin_chk", sql`${table.gtin} IS NULL OR ${table.gtin} ~ '^[0-9]{8,14}$'`),
    check("erp_document_lines_origin_country_chk", sql`${table.originCountryCode} IS NULL OR ${table.originCountryCode} ~ '^[A-Z]{2}$'`),
    check(
      "erp_document_lines_weight_chk",
      sql`(${table.grossWeightGrams} IS NULL OR ${table.grossWeightGrams} >= 0)
        AND (${table.netWeightGrams} IS NULL OR ${table.netWeightGrams} >= 0)
        AND (${table.grossWeightGrams} IS NULL OR ${table.netWeightGrams} IS NULL OR ${table.grossWeightGrams} >= ${table.netWeightGrams})`,
    ),
  ],
);

export type ErpDocumentLine = typeof erpDocumentLines.$inferSelect;
export type NewErpDocumentLine = typeof erpDocumentLines.$inferInsert;

export const erpDocumentInstallments = pgTable(
  "erp_document_installments",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => kernelTenants.id, { onDelete: "cascade" }),
    documentId: uuid("document_id").notNull(),
    label: varchar("label", { length: 120 }).notNull(),
    position: integer("position").notNull(),
    shareBps: integer("share_bps"),
    amountCents: integer("amount_cents"),
    triggerCode: varchar("trigger_code", { length: 20 }).default("date").notNull(),
    dueAfterDays: integer("due_after_days"),
    dueOn: date("due_on", { mode: "string" }),
    sourceTermsCode: varchar("source_terms_code", { length: 30 }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    unique("erp_document_installments_tenant_id_unique").on(table.tenantId, table.id),
    unique("erp_document_installments_document_position_unique").on(
      table.tenantId,
      table.documentId,
      table.position,
    ),
    foreignKey({
      name: "erp_document_installments_document_fk",
      columns: [table.tenantId, table.documentId],
      foreignColumns: [erpDocuments.tenantId, erpDocuments.id],
    }).onDelete("cascade"),
    check(
      "erp_document_installments_trigger_chk",
      sql`${table.triggerCode} IN ('on_acceptance', 'on_delivery', 'date')`,
    ),
    check(
      "erp_document_installments_kind_chk",
      sql`(${table.shareBps} IS NULL AND ${table.amountCents} IS NOT NULL)
        OR (${table.shareBps} IS NOT NULL AND ${table.amountCents} IS NULL)`,
    ),
    check("erp_document_installments_share_chk", sql`${table.shareBps} IS NULL OR ${table.shareBps} BETWEEN 1 AND 10000`),
    check("erp_document_installments_amount_chk", sql`${table.amountCents} IS NULL OR ${table.amountCents} > 0`),
    check("erp_document_installments_position_chk", sql`${table.position} >= 1`),
    check("erp_document_installments_label_chk", sql`char_length(${table.label}) BETWEEN 1 AND 120`),
    check(
      "erp_document_installments_due_days_chk",
      sql`${table.dueAfterDays} IS NULL OR ${table.dueAfterDays} BETWEEN 0 AND 3650`,
    ),
    check(
      "erp_document_installments_date_chk",
      sql`(${table.triggerCode} = 'date' AND ${table.dueOn} IS NOT NULL AND ${table.dueAfterDays} IS NULL)
        OR (${table.triggerCode} <> 'date' AND ${table.dueOn} IS NULL AND ${table.dueAfterDays} IS NOT NULL)`,
    ),
  ],
);

export type CrmFollowup = typeof crmFollowups.$inferSelect;
export type NewCrmFollowup = typeof crmFollowups.$inferInsert;
export type ErpDocumentInstallment = typeof erpDocumentInstallments.$inferSelect;
export type NewErpDocumentInstallment = typeof erpDocumentInstallments.$inferInsert;

export const erpPayments = pgTable(
  "erp_payments",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => kernelTenants.id, { onDelete: "cascade" }),
    documentId: uuid("document_id").notNull(),
    // Feature 044 (0032) : le rattachement **descend** d'un cran — un règlement peut pointer l'échéance
    // qu'il solde. Nullable : les encaissements nés avant cette migration gardent leur lien au document.
    installmentId: uuid("installment_id"),
    amountCents: integer("amount_cents").notNull(),
    method: varchar("method", { length: 20 }).default("transfer").notNull(),
    reference: varchar("reference", { length: 120 }),
    // Date d'encaissement, pas horodatage d'écriture : un règlement enregistré
    // aujourd'hui pour le mois passé doit se lire à sa date comptable.
    paidOn: date("paid_on", { mode: "string" }).notNull(),
    createdBy: uuid("created_by").references(() => kernelPrincipals.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    unique("erp_payments_tenant_id_unique").on(table.tenantId, table.id),
    foreignKey({
      name: "erp_payments_document_fk",
      columns: [table.tenantId, table.documentId],
      foreignColumns: [erpDocuments.tenantId, erpDocuments.id],
    }).onDelete("restrict"),
    // `RESTRICT` et non `SET NULL` : un encaissement constaté garde la trace de ce qu'il a réglé.
    // Le DDL de `0032` reste l'autorité (invariant 12) ; ce miroir sert à croiser les noms, pas à engendrer le SQL.
    foreignKey({
      name: "erp_payments_installment_fk",
      columns: [table.tenantId, table.installmentId],
      foreignColumns: [erpDocumentInstallments.tenantId, erpDocumentInstallments.id],
    }).onDelete("restrict"),
    index("idx_erp_payments_tenant_document").on(table.tenantId, table.documentId),
    index("idx_erp_payments_tenant_paid_on").on(table.tenantId, table.paidOn),
    index("idx_erp_payments_tenant_installment")
      .on(table.tenantId, table.installmentId)
      .where(sql`${table.installmentId} IS NOT NULL`),
    check("erp_payments_amount_chk", sql`${table.amountCents} > 0`),
    check(
      "erp_payments_method_chk",
      sql`${table.method} IN ('card', 'transfer', 'cheque', 'cash', 'other')`,
    ),
  ],
);

export type ErpPayment = typeof erpPayments.$inferSelect;
export type NewErpPayment = typeof erpPayments.$inferInsert;

// Séquence PAR TENANT, PAR TYPE ET PAR ANNÉE : la règle légale française
// (`DE-2026-0001`, reprise à 1 en janvier), et deux tenants n'ont rien à se disputer.
export const erpNumberSequences = pgTable(
  "erp_number_sequences",
  {
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => kernelTenants.id, { onDelete: "cascade" }),
    kind: varchar("kind", { length: 10 }).notNull(),
    year: integer("year").notNull(),
    // Prochaine valeur à distribuer. L'allocation est un seul `UPSERT … RETURNING`
    // atomique : deux créations concurrentes ne peuvent pas lire la même valeur.
    nextValue: integer("next_value").default(1).notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.tenantId, table.kind, table.year], name: "erp_number_sequences_pkey" }),
    check("erp_number_sequences_kind_chk", sql`${table.kind} IN ('quote', 'invoice')`),
    check("erp_number_sequences_year_chk", sql`${table.year} BETWEEN 2000 AND 2999`),
    check("erp_number_sequences_value_chk", sql`${table.nextValue} >= 1`),
  ],
);

export type ErpNumberSequence = typeof erpNumberSequences.$inferSelect;
export type NewErpNumberSequence = typeof erpNumberSequences.$inferInsert;

// --- GEL DES PARTIES AU MOMENT DE L'ÉMISSION (feature 027 / migration 0024) ---
// Un document émis relit ce qu'il ÉTAIT, pas ce que le contact EST devenu.
export const erpDocumentParties = pgTable(
  "erp_document_parties",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => kernelTenants.id, { onDelete: "cascade" }),
    documentId: uuid("document_id").notNull(),
    role: varchar("role", { length: 10 }).notNull(),
    name: varchar("name", { length: 200 }).notNull(),
    legalForm: varchar("legal_form", { length: 80 }),
    taxScheme: varchar("tax_scheme", { length: 20 }),
    taxValue: varchar("tax_value", { length: 20 }),
    line1: varchar("line1", { length: 200 }),
    line2: varchar("line2", { length: 200 }),
    postalCode: varchar("postal_code", { length: 20 }),
    city: varchar("city", { length: 120 }),
    countryCode: varchar("country_code", { length: 2 }),
    // --- Élargissement du gel (migration 0025 / FR-032..FR-034) ---
    // Courriel/téléphone/contact + adresse électronique + identifiant d'enregistrement (BT-30),
    // propagés depuis `crm_contacts`. Les trois colonnes bancaires ne sont portées QUE par le
    // rôle `payee` (IBAN/BIC/nom, BT-81/82) — jamais par un autre rôle.
    email: varchar("email", { length: 200 }),
    phone: varchar("phone", { length: 40 }),
    contactName: varchar("contact_name", { length: 150 }),
    electronicScheme: varchar("electronic_scheme", { length: 20 }),
    electronicValue: varchar("electronic_value", { length: 255 }),
    legalOrgId: varchar("legal_org_id", { length: 80 }),
    iban: varchar("iban", { length: 34 }),
    bic: varchar("bic", { length: 11 }),
    accountName: varchar("account_name", { length: 200 }),
    frozenAt: timestamp("frozen_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    unique("erp_document_parties_tenant_id_unique").on(table.tenantId, table.id),
    unique("erp_document_parties_document_unique").on(table.tenantId, table.documentId, table.role),
    foreignKey({
      name: "erp_document_parties_document_fk",
      columns: [table.tenantId, table.documentId],
      foreignColumns: [erpDocuments.tenantId, erpDocuments.id],
    }).onDelete("cascade"),
    check("erp_document_parties_role_chk", sql`${table.role} IN ('seller', 'buyer', 'ship_to', 'payee', 'tax_representative')`),
    check("erp_document_parties_country_chk", sql`${table.countryCode} IS NULL OR ${table.countryCode} ~ '^[A-Z]{2}$'`),
  ],
);

export type ErpDocumentParty = typeof erpDocumentParties.$inferSelect;
export type NewErpDocumentParty = typeof erpDocumentParties.$inferInsert;

// --- DOCUMENTS REÇUS (cycle entrant, feature 027 / migration 0024) ---
export const erpInboundDocuments = pgTable(
  "erp_inbound_documents",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => kernelTenants.id, { onDelete: "cascade" }),
    issuerName: varchar("issuer_name", { length: 200 }).notNull(),
    issuerTaxId: varchar("issuer_tax_id", { length: 20 }),
    number: varchar("number", { length: 40 }).notNull(),
    issuedOn: date("issued_on", { mode: "string" }).notNull(),
    currency: varchar("currency", { length: 3 }).notNull(),
    totalCents: integer("total_cents").notNull(),
    fileSha256: char("file_sha256", { length: 64 }).notNull(),
    format: varchar("format", { length: 10 }).notNull(),
    status: varchar("status", { length: 20 }).default("received").notNull(),
    receivedAt: timestamp("received_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    unique("erp_inbound_documents_sha_unique").on(table.tenantId, table.fileSha256),
    check("erp_inbound_documents_currency_chk", sql`${table.currency} ~ '^[A-Z]{3}$'`),
    check("erp_inbound_documents_total_chk", sql`${table.totalCents} >= 0`),
    check("erp_inbound_documents_format_chk", sql`${table.format} IN ('cii', 'ubl', 'pdf')`),
    check("erp_inbound_documents_status_chk", sql`${table.status} IN ('received', 'parsed', 'rejected')`),
    index("idx_erp_inbound_documents_tenant_received").on(table.tenantId, table.receivedAt),
  ],
);

export type ErpInboundDocument = typeof erpInboundDocuments.$inferSelect;
export type NewErpInboundDocument = typeof erpInboundDocuments.$inferInsert;

// --- SOCLE SÉMANTIQUE EN 16931 COMPLET (feature 027 additif, migration 0025) ---
//
// Les termes d'affaires que la norme porte et que la base n'avait pas : références documentaires
// (BG-13..), remises/surtaxes (BG-20/21/27), découpage TVA persisté (BG-23), attributs d'article
// (BG-32) et pièces jointes (BG-24). Discipline constante : chaque table porte `tenant_id NOT NULL`
// et une FK COMPOSITE `(tenant_id, parent)` ; les montants restent des entiers bornés ; le breakdown
// n'est écrit QUE par le serveur.
export const erpDocumentReferences = pgTable(
  "erp_document_references",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => kernelTenants.id, { onDelete: "cascade" }),
    documentId: uuid("document_id").notNull(),
    kind: varchar("kind", { length: 30 }).notNull(),
    value: varchar("value", { length: 150 }).notNull(),
    uri: varchar("uri", { length: 500 }),
  },
  (table) => [
    unique("erp_document_references_tenant_id_unique").on(table.tenantId, table.id),
    foreignKey({
      name: "erp_document_references_document_fk",
      columns: [table.tenantId, table.documentId],
      foreignColumns: [erpDocuments.tenantId, erpDocuments.id],
    }).onDelete("cascade"),
    index("idx_erp_doc_refs_tenant_document").on(table.tenantId, table.documentId, table.kind),
    check(
      "erp_document_references_kind_chk",
      sql`${table.kind} IN ('order', 'order_response', 'contract', 'sales_order', 'project', 'tender', 'accounting_reference', 'delivery_note', 'receipt', 'previous_invoice')`,
    ),
    check("erp_document_references_value_chk", sql`char_length(btrim(${table.value})) BETWEEN 1 AND 150`),
  ],
);

export type ErpDocumentReference = typeof erpDocumentReferences.$inferSelect;
export type NewErpDocumentReference = typeof erpDocumentReferences.$inferInsert;

/** Schéma commun des remises/surtaxes (document et ligne) — Facteur commun, deux tables. */
const ALLOWANCE_KINDS = sql`('allowance', 'charge')`;
const VAT_CATEGORY_LIST = sql`('S', 'Z', 'E', 'AE', 'K', 'G', 'O', 'L', 'M')`;

export const erpDocumentAllowances = pgTable(
  "erp_document_allowances",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => kernelTenants.id, { onDelete: "cascade" }),
    documentId: uuid("document_id").notNull(),
    kind: varchar("kind", { length: 10 }).notNull(),
    reasonCode: varchar("reason_code", { length: 3 }),
    reasonText: varchar("reason_text", { length: 150 }),
    amountCents: integer("amount_cents"),
    percentageBps: integer("percentage_bps"),
    taxBps: integer("tax_bps"),
    taxCategory: varchar("tax_category", { length: 2 }),
  },
  (table) => [
    unique("erp_doc_allowances_tenant_id_unique").on(table.tenantId, table.id),
    foreignKey({
      name: "erp_doc_allowances_document_fk",
      columns: [table.tenantId, table.documentId],
      foreignColumns: [erpDocuments.tenantId, erpDocuments.id],
    }).onDelete("cascade"),
    index("idx_erp_doc_allowances_tenant_document").on(table.tenantId, table.documentId, table.kind),
    check("erp_doc_allowances_kind_chk", sql`${table.kind} IN ${ALLOWANCE_KINDS}`),
    // Exactement une des deux formes de base : un montant EN TIERS OU un pourcentage, jamais les deux,
    // jamais aucun.
    check(
      "erp_doc_allowances_base_chk",
      sql`(((${table.amountCents} IS NOT NULL)::int) + ((${table.percentageBps} IS NOT NULL)::int)) = 1`,
    ),
    check("erp_doc_allowances_amount_chk", sql`${table.amountCents} IS NULL OR (${table.amountCents} >= 0 AND ${table.amountCents} <= 1000000000)`),
    check("erp_doc_allowances_percent_chk", sql`${table.percentageBps} IS NULL OR ${table.percentageBps} BETWEEN 0 AND 10000`),
    check("erp_doc_allowances_tax_bps_chk", sql`${table.taxBps} IS NULL OR (${table.taxBps} >= 0 AND ${table.taxBps} <= 10000)`),
    check("erp_doc_allowances_tax_cat_chk", sql`${table.taxCategory} IS NULL OR ${table.taxCategory} IN ${VAT_CATEGORY_LIST}`),
    check("erp_doc_allowances_reason_code_chk", sql`${table.reasonCode} IS NULL OR ${table.reasonCode} ~ '^[0-9A-Z]{1,3}$'`),
  ],
);

export type ErpDocumentAllowance = typeof erpDocumentAllowances.$inferSelect;
export type NewErpDocumentAllowance = typeof erpDocumentAllowances.$inferInsert;

export const erpLineAllowances = pgTable(
  "erp_line_allowances",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => kernelTenants.id, { onDelete: "cascade" }),
    lineId: uuid("line_id").notNull(),
    kind: varchar("kind", { length: 10 }).notNull(),
    reasonCode: varchar("reason_code", { length: 3 }),
    reasonText: varchar("reason_text", { length: 150 }),
    amountCents: integer("amount_cents"),
    percentageBps: integer("percentage_bps"),
    taxBps: integer("tax_bps"),
    taxCategory: varchar("tax_category", { length: 2 }),
  },
  (table) => [
    unique("erp_line_allowances_tenant_id_unique").on(table.tenantId, table.id),
    foreignKey({
      name: "erp_line_allowances_line_fk",
      columns: [table.tenantId, table.lineId],
      foreignColumns: [erpDocumentLines.tenantId, erpDocumentLines.id],
    }).onDelete("cascade"),
    index("idx_erp_line_allowances_tenant_line").on(table.tenantId, table.lineId, table.kind),
    check("erp_line_allowances_kind_chk", sql`${table.kind} IN ${ALLOWANCE_KINDS}`),
    check(
      "erp_line_allowances_base_chk",
      sql`(((${table.amountCents} IS NOT NULL)::int) + ((${table.percentageBps} IS NOT NULL)::int)) = 1`,
    ),
    check("erp_line_allowances_amount_chk", sql`${table.amountCents} IS NULL OR (${table.amountCents} >= 0 AND ${table.amountCents} <= 1000000000)`),
    check("erp_line_allowances_percent_chk", sql`${table.percentageBps} IS NULL OR ${table.percentageBps} BETWEEN 0 AND 10000`),
    check("erp_line_allowances_tax_bps_chk", sql`${table.taxBps} IS NULL OR (${table.taxBps} >= 0 AND ${table.taxBps} <= 10000)`),
    check("erp_line_allowances_tax_cat_chk", sql`${table.taxCategory} IS NULL OR ${table.taxCategory} IN ${VAT_CATEGORY_LIST}`),
  ],
);

export type ErpLineAllowance = typeof erpLineAllowances.$inferSelect;
export type NewErpLineAllowance = typeof erpLineAllowances.$inferInsert;

/** Découpage TVA par (catégorie, taux), RECALCULÉ SERVEUR à l'émission — jamais déclaré par le client. */
export const erpDocumentTaxBreakdown = pgTable(
  "erp_document_tax_breakdown",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => kernelTenants.id, { onDelete: "cascade" }),
    documentId: uuid("document_id").notNull(),
    vatCategory: varchar("vat_category", { length: 2 }).notNull(),
    taxBps: integer("tax_bps").notNull(),
    taxableBaseCents: integer("taxable_base_cents").notNull(),
    taxAmountCents: integer("tax_amount_cents").notNull(),
  },
  (table) => [
    unique("erp_doc_tax_breakdown_unique").on(table.tenantId, table.documentId, table.vatCategory, table.taxBps),
    unique("erp_doc_tax_breakdown_tenant_id_unique").on(table.tenantId, table.id),
    foreignKey({
      name: "erp_doc_tax_breakdown_document_fk",
      columns: [table.tenantId, table.documentId],
      foreignColumns: [erpDocuments.tenantId, erpDocuments.id],
    }).onDelete("cascade"),
    index("idx_erp_doc_tax_breakdown_tenant_document").on(table.tenantId, table.documentId),
    check("erp_doc_tax_breakdown_cat_chk", sql`${table.vatCategory} IN ${VAT_CATEGORY_LIST}`),
    check("erp_doc_tax_breakdown_bps_chk", sql`${table.taxBps} >= 0 AND ${table.taxBps} <= 10000`),
    check("erp_doc_tax_breakdown_base_chk", sql`${table.taxableBaseCents} >= 0 AND ${table.taxableBaseCents} <= 1000000000`),
    check("erp_doc_tax_breakdown_amount_chk", sql`${table.taxAmountCents} >= 0 AND ${table.taxAmountCents} <= 1000000000`),
  ],
);

export type ErpDocumentTaxBreakdownRow = typeof erpDocumentTaxBreakdown.$inferSelect;
export type NewErpDocumentTaxBreakdown = typeof erpDocumentTaxBreakdown.$inferInsert;

/** Attributs d'article additionnels (BT-159..163) — clé/valeur, schéma non figé. */
export const erpLineAttributes = pgTable(
  "erp_line_attributes",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => kernelTenants.id, { onDelete: "cascade" }),
    lineId: uuid("line_id").notNull(),
    name: varchar("name", { length: 120 }).notNull(),
    value: varchar("value", { length: 250 }).notNull(),
    attributeSetId: varchar("attribute_set_id", { length: 80 }),
    typeCode: varchar("type_code", { length: 20 }),
  },
  (table) => [
    unique("erp_line_attributes_tenant_id_unique").on(table.tenantId, table.id),
    foreignKey({
      name: "erp_line_attributes_line_fk",
      columns: [table.tenantId, table.lineId],
      foreignColumns: [erpDocumentLines.tenantId, erpDocumentLines.id],
    }).onDelete("cascade"),
    index("idx_erp_line_attributes_tenant_line").on(table.tenantId, table.lineId),
    check("erp_line_attributes_name_chk", sql`char_length(btrim(${table.name})) BETWEEN 1 AND 120`),
    check("erp_line_attributes_value_chk", sql`char_length(btrim(${table.value})) BETWEEN 1 AND 250`),
  ],
);

export type ErpLineAttribute = typeof erpLineAttributes.$inferSelect;
export type NewErpLineAttribute = typeof erpLineAttributes.$inferInsert;

/** Pièces jointes (BG-24) — le binaire RÉFÉRENCE un `artifacts` du même tenant (#25), AUCUNE table de stockage neuve. */
export const erpDocumentAttachments = pgTable(
  "erp_document_attachments",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => kernelTenants.id, { onDelete: "cascade" }),
    documentId: uuid("document_id").notNull(),
    code: varchar("code", { length: 3 }),
    filename: varchar("filename", { length: 250 }).notNull(),
    description: varchar("description", { length: 250 }),
    mimeType: varchar("mime_type", { length: 100 }),
    artifactId: uuid("artifact_id"),
    sha256: char("sha256", { length: 64 }),
  },
  (table) => [
    unique("erp_document_attachments_tenant_id_unique").on(table.tenantId, table.id),
    foreignKey({
      name: "erp_document_attachments_document_fk",
      columns: [table.tenantId, table.documentId],
      foreignColumns: [erpDocuments.tenantId, erpDocuments.id],
    }).onDelete("cascade"),
    // Pièce jointe = RÉFÉRENCE à l'artefact (`specs/027`), pas copie : elle lui survit.
    // FORME RÉELLE EN BASE, relue le 03/11 : `ON DELETE SET NULL ("artifact_id")`
    // (`drizzle/0030_fk_set_null_columns.sql`, feature 047). La qualification par colonne est
    // hors de portée de `drizzle-orm` (`onDelete` ne prend qu'une action), donc le miroir déclare
    // `set null` — la variante non qualifiée, mesurée cassante (`23502` sur `tenant_id`) — et le
    // filet est `src/lib/db/migrations/fk-set-null.test.ts`. Voir le commentaire jumeau de
    // `prd_deliverables_artifact_fk`.
    foreignKey({
      name: "erp_document_attachments_artifact_fk",
      columns: [table.tenantId, table.artifactId],
      foreignColumns: [artifacts.tenantId, artifacts.id],
    }).onDelete("set null"),
    index("idx_erp_doc_attachments_tenant_document").on(table.tenantId, table.documentId),
    check("erp_document_attachments_filename_chk", sql`char_length(btrim(${table.filename})) BETWEEN 1 AND 250`),
    check("erp_document_attachments_code_chk", sql`${table.code} IS NULL OR ${table.code} ~ '^[0-9A-Z]{1,3}$'`),
    check("erp_document_attachments_sha_chk", sql`${table.sha256} IS NULL OR ${table.sha256} ~ '^[0-9a-f]{64}$'`),
  ],
);

export type ErpDocumentAttachment = typeof erpDocumentAttachments.$inferSelect;
export type NewErpDocumentAttachment = typeof erpDocumentAttachments.$inferInsert;

// --- PRODUCTION GOUVERNÉE (feature 019, migration 0019) ---
//
// Livrables, temps passé et historique d'états, adossés au socle Projets (#23, P049) et
// aux Artefacts (#25, P050). Trois choix structurels valent d'être lus avant modification :
//   * l'AVANCEMENT n'est pas une colonne : il se déduit des états des livrables à la
//     lecture (`lib/production/progress.ts`). Stocker un pourcentage, c'en écrire un qui
//     ment dès qu'un livrable reprend ;
//   * le temps est un ENTIER de minutes (`minutes_int`, borné [1, 1440]) : même discipline
//     que les centimes de l'ERP — un flottant dans un cumul est un cumul qui ne se
//     reconstitue pas à l'identique ;
//   * les clés étrangères sont COMPOSITES, et celle du temps sur un livrable porte TROIS
//     colonnes `(tenant_id, kernel_project_id, deliverable_id)` : une entrée de temps ne
//     peut pas pointer le livrable d'un AUTRE projet, même dans son propre tenant.
export const prdDeliverables = pgTable(
  "prd_deliverables",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => kernelTenants.id, { onDelete: "cascade" }),
    // NOT NULL : un livrable n'existe que rattaché à un espace gouverné. La production est
    // une vue du travail d'un espace, pas un registre flottant.
    kernelProjectId: uuid("kernel_project_id").notNull(),
    title: varchar("title", { length: 200 }).notNull(),
    // Le CYCLE est la seule vérité d'état stockée ici.
    state: varchar("state", { length: 20 }).default("todo").notNull(), // todo | doing | done | blocked
    dueOn: date("due_on", { mode: "string" }),
    // Preuve de livraison facultative, contrainte au MÊME tenant par la clé composite
    // `prd_deliverables_artifact_fk` déclarée ci-dessous et VÉRIFIÉE en base par
    // `scripts/apply-0019.mjs`.
    artifactId: uuid("artifact_id"),
    note: text("note"),
    createdBy: uuid("created_by").references(() => kernelPrincipals.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    // Deux promesses distinctes, donc deux cibles : `(tenant_id, id)` pour l'historique
    // d'états, `(tenant_id, kernel_project_id, id)` pour la cohérence du temps rattaché.
    unique("prd_deliverables_tenant_id_unique").on(table.tenantId, table.id),
    unique("prd_deliverables_tenant_project_id_unique").on(table.tenantId, table.kernelProjectId, table.id),
    foreignKey({
      name: "prd_deliverables_project_fk",
      columns: [table.tenantId, table.kernelProjectId],
      foreignColumns: [kernelProjects.tenantId, kernelProjects.id],
    }).onDelete("cascade"),
    // Preuve de livraison du MÊME tenant, et elle survit au nettoyage du stockage : `SET
    // NULL`, pas `CASCADE` (FR-006 / US4.3).
    // FORME RÉELLE EN BASE, mesurée le 03/11 : `ON DELETE SET NULL ("artifact_id")` — l'action
    // est qualifiée COLONNE PAR COLONNE (`drizzle/0030_fk_set_null_columns.sql`, feature 047).
    // `drizzle-orm` 0.45.4 ne sait pas l'exprimer : `onDelete(action)` prend une action, jamais
    // une liste de colonnes. Écrire ici `.onDelete("set null")` est donc la seule forme que le
    // miroir peut dire, et c'est la variante MESURÉE CASSANTE si un `db:generate` la recréait
    // telle quelle : le `SET NULL` non qualifié nullifie aussi `tenant_id` (`NOT NULL`) et fait
    // échouer la suppression de l'artefact en `23502`. Le filet est `src/lib/db/migrations/
    // fk-set-null.test.ts`, qui rend rouge toute migration nouvelle portant cette forme ;
    // l'autorité du DDL reste `drizzle/`, pas ce fichier.
    foreignKey({
      name: "prd_deliverables_artifact_fk",
      columns: [table.tenantId, table.artifactId],
      foreignColumns: [artifacts.tenantId, artifacts.id],
    }).onDelete("set null"),
    index("idx_prd_deliverables_tenant_project_state").on(table.tenantId, table.kernelProjectId, table.state),
    // Index PARTIEL : une échéance n'existe que pour ceux qui en portent une.
    index("idx_prd_deliverables_tenant_due")
      .on(table.tenantId, table.dueOn)
      .where(sql`${table.dueOn} IS NOT NULL`),
    index("idx_prd_deliverables_tenant_artifact")
      .on(table.tenantId, table.artifactId)
      .where(sql`${table.artifactId} IS NOT NULL`),
    check(
      "prd_deliverables_state_chk",
      sql`${table.state} IN ('todo', 'doing', 'done', 'blocked')`,
    ),
    check("prd_deliverables_title_chk", sql`char_length(${table.title}) BETWEEN 1 AND 200`),
  ],
);

export type PrdDeliverable = typeof prdDeliverables.$inferSelect;
export type NewPrdDeliverable = typeof prdDeliverables.$inferInsert;

export const prdTimeEntries = pgTable(
  "prd_time_entries",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => kernelTenants.id, { onDelete: "cascade" }),
    kernelProjectId: uuid("kernel_project_id").notNull(),
    // Facultatif : une entrée se compte sur le projet sans nommer de livrable. `MATCH
    // SIMPLE` laisse la FK trio inappliquée dès qu'une colonne est NULL — c'est ce qui rend
    // l'entrée « au projet seul » possible sans relâcher la cohérence des autres.
    deliverableId: uuid("deliverable_id"),
    minutesInt: integer("minutes_int").notNull(),
    // Date de relevé et non horodatage d'écriture : une heure passée hier se relit à sa date.
    loggedOn: date("logged_on", { mode: "string" }).notNull(),
    note: varchar("note", { length: 500 }),
    createdBy: uuid("created_by").references(() => kernelPrincipals.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    unique("prd_time_entries_tenant_id_unique").on(table.tenantId, table.id),
    foreignKey({
      name: "prd_time_entries_project_fk",
      columns: [table.tenantId, table.kernelProjectId],
      foreignColumns: [kernelProjects.tenantId, kernelProjects.id],
    }).onDelete("cascade"),
    // LA contrainte qui distingue une isolation dite d'une isolation tenue.
    foreignKey({
      name: "prd_time_entries_deliverable_fk",
      columns: [table.tenantId, table.kernelProjectId, table.deliverableId],
      foreignColumns: [prdDeliverables.tenantId, prdDeliverables.kernelProjectId, prdDeliverables.id],
    }).onDelete("cascade"),
    index("idx_prd_time_entries_tenant_project").on(table.tenantId, table.kernelProjectId),
    index("idx_prd_time_entries_tenant_logged_on").on(table.tenantId, table.loggedOn),
    index("idx_prd_time_entries_tenant_deliverable")
      .on(table.tenantId, table.deliverableId)
      .where(sql`${table.deliverableId} IS NOT NULL`),
    // Durée nulle = écriture qui ne compte rien ; durée > une journée = saisie erronée.
    check("prd_time_entries_minutes_chk", sql`${table.minutesInt} BETWEEN 1 AND 1440`),
    check(
      "prd_time_entries_note_chk",
      sql`${table.note} IS NULL OR char_length(${table.note}) BETWEEN 1 AND 500`,
    ),
  ],
);

export type PrdTimeEntry = typeof prdTimeEntries.$inferSelect;
export type NewPrdTimeEntry = typeof prdTimeEntries.$inferInsert;

// Historique d'états HORODATÉ : la trace de qui a fait passer quoi, et quand. `from_state`
// est NULL pour l'événement de création — un livrable qui naît ne vient de nulle part.
export const prdDeliverableEvents = pgTable(
  "prd_deliverable_events",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => kernelTenants.id, { onDelete: "cascade" }),
    deliverableId: uuid("deliverable_id").notNull(),
    fromState: varchar("from_state", { length: 20 }),
    toState: varchar("to_state", { length: 20 }).notNull(),
    at: timestamp("at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    foreignKey({
      name: "prd_deliverable_events_deliverable_fk",
      columns: [table.tenantId, table.deliverableId],
      foreignColumns: [prdDeliverables.tenantId, prdDeliverables.id],
    }).onDelete("cascade"),
    index("idx_prd_deliverable_events_tenant_deliverable").on(table.tenantId, table.deliverableId, table.at),
    check(
      "prd_deliverable_events_from_state_chk",
      sql`${table.fromState} IS NULL OR ${table.fromState} IN ('todo', 'doing', 'done', 'blocked')`,
    ),
    check(
      "prd_deliverable_events_to_state_chk",
      sql`${table.toState} IN ('todo', 'doing', 'done', 'blocked')`,
    ),
  ],
);

export type PrdDeliverableEvent = typeof prdDeliverableEvents.$inferSelect;
export type NewPrdDeliverableEvent = typeof prdDeliverableEvents.$inferInsert;

// --- RÉVEIL BORNÉ (feature 021 / P056, migration 0020) ---
//
// Une seule table, et elle ne persiste qu'UNE chose : le fait d'avoir signalé. Les échéances,
// retards et blocages signalés vivent dans leurs domaines (`erp_documents`, `prd_deliverables`,
// `crm_deals`, `kernel_missions`, `kernel_mission_approvals`, `kernel_orchestrated_missions`)
// et se relisent par leurs dépôts gouvernés ; les recopier ici serait créer une seconde autorité
// qui ment dès que la source bouge. `as_of` date le JOUR du jugement, pas un montant.
//
// UNE DIVERGENCE ASSUMÉE, et elle est écrite pour ne pas être découverte : l'action réelle en
// base est `ON DELETE SET NULL (project_id)` — précision COLONNE PAR COLONNE. `drizzle-orm`
// 0.45.4 ne sait pas l'exprimer : `onDelete(action)` ne prend qu'un seul action et aucune liste
// de colonnes (`node_modules/drizzle-orm/pg-core/foreign-keys.d.ts`, `UpdateDeleteAction`).
// Écrire ici `.onDelete("set null")` serait donc déclarer la variante MESURÉE CASSANTE : le
// `SET NULL` non qualifié nullifie aussi `tenant_id` (NOT NULL) et fait échouer la suppression
// de l'espace en `23502` — ce qui rétrograderait une capacité déjà `PROVEN-LIVE` (P049). La FK
// est donc déclarée SANS action dans le miroir, et `drizzle/0020_notifications.sql` reste
// l'autorité du DDL. L'écart est verrouillé par `scripts/apply-0020.mjs`, qui relit
// `pg_get_constraintdef` en base, et par la mesure `scripts/tmp-probe-pg.mjs` (sonde A).
export const kernelNotifications = pgTable(
  "kernel_notifications",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => kernelTenants.id, { onDelete: "cascade" }),
    // Destinataire RÉSOLU SERVEUR, jamais transmis par un client. Sa propriété de ligne est
    // tenue en base par `kernel_notifications_principal_fk` ci-dessous. Pas de `.references()`
    // mono-colonne ici : la promesse composite la rend caduque, et deux FK sur la même colonne
    // sont deux chemins de suppression — donc deux occasions de se contredire.
    principalId: uuid("principal_id").notNull(),
    kind: varchar("kind", { length: 40 }).notNull(), // liste fermée : `lib/notifications/limits.ts`
    // Clé d'idempotence : `domaine:objet:kind`. Deux scans sur le même état ne créent qu'une
    // alerte ; la clé est LIBÉRÉE quand l'alerte est éteinte (index partiel ci-dessous).
    dedupeKey: varchar("dedupe_key", { length: 160 }).notNull(),
    title: varchar("title", { length: 200 }).notNull(),
    body: text("body"),
    severity: varchar("severity", { length: 10 }).default("info").notNull(), // info | warning | urgent
    entityKind: varchar("entity_kind", { length: 20 }).notNull(),
    // L'objet signalé, SANS clé étrangère : six natures ne peuvent pas partager une cible. Le
    // scan suivant juge la disparition de la ligne et pose `revoked_at`.
    entityId: uuid("entity_id").notNull(),
    // Deep-link optionnel vers l'espace de travail.
    projectId: uuid("project_id"),
    // Le JOUR sur lequel le retard a été jugé, en `date` et non en horodatage : un chiffre
    // dérivé se relit relativement à un jour, pas à une seconde.
    asOf: date("as_of", { mode: "string" }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    readAt: timestamp("read_at", { withTimezone: true }),
    dismissedAt: timestamp("dismissed_at", { withTimezone: true }),
    // Extinction de l'ALERTE (l'objet n'est plus dans l'état signalé), à distinguer de
    // `dismissedAt` qui est un geste humain. Rien n'est effacé : une révocation reste datée.
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
  },
  (table) => [
    unique("kernel_notifications_tenant_id_unique").on(table.tenantId, table.id),
    foreignKey({
      name: "kernel_notifications_principal_fk",
      columns: [table.tenantId, table.principalId],
      foreignColumns: [kernelPrincipals.tenantId, kernelPrincipals.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "kernel_notifications_project_fk",
      columns: [table.tenantId, table.projectId],
      foreignColumns: [kernelProjects.tenantId, kernelProjects.id],
    }),
    // LA promesse du réveil borné : une seule alerte VIVANTE par clé et par tenant. Index
    // unique PARTIEL — la base refuse une `CONSTRAINT … UNIQUE … WHERE` (`42601`, mesuré),
    // seul un index accepte le prédicat. Il arbitre le `ON CONFLICT … DO NOTHING` du dépôt.
    uniqueIndex("kernel_notifications_dedupe_active_unique")
      .on(table.tenantId, table.dedupeKey)
      .where(sql`${table.revokedAt} IS NULL`),
    index("idx_kernel_notifications_tenant_created").on(table.tenantId, sql`${table.createdAt} DESC`),
    index("idx_kernel_notifications_tenant_principal_active")
      .on(table.tenantId, table.principalId, table.readAt)
      .where(sql`${table.revokedAt} IS NULL`),
    index("idx_kernel_notifications_tenant_entity").on(table.tenantId, table.entityKind, table.entityId),
    check(
      "kernel_notifications_kind_chk",
      sql`${table.kind} IN ('invoice_overdue', 'invoice_due_soon', 'deliverable_overdue', 'deliverable_due_soon', 'deliverable_blocked', 'approval_pending', 'approval_expiring', 'mission_awaiting_approval', 'orchestrated_blocked', 'orchestrated_timed_out', 'deal_expected_close', 'followup_due', 'installment_due')`,
    ),
    check("kernel_notifications_severity_chk", sql`${table.severity} IN ('info', 'warning', 'urgent')`),
    check(
      "kernel_notifications_entity_kind_chk",
      sql`${table.entityKind} IN ('document', 'deliverable', 'mission', 'approval', 'orchestrated', 'deal', 'followup', 'installment')`,
    ),
    check("kernel_notifications_title_chk", sql`char_length(${table.title}) BETWEEN 1 AND 200`),
    check(
      "kernel_notifications_body_chk",
      sql`${table.body} IS NULL OR char_length(${table.body}) BETWEEN 1 AND 500`,
    ),
    // Un écartement qui PRÉCÈDE la première lecture dit que l'alerte a été jugée sans être
    // lue — licite (balayage). L'inverse reconstituerait un récit faux du geste humain.
    check(
      "kernel_notifications_cycle_chk",
      sql`${table.dismissedAt} IS NULL OR ${table.readAt} IS NULL OR ${table.dismissedAt} >= ${table.readAt}`,
    ),
  ],
);

export type KernelNotification = typeof kernelNotifications.$inferSelect;
export type NewKernelNotification = typeof kernelNotifications.$inferInsert;

// --- AUDIT DES TOURS VOCAUX (feature 060 / T024, FR-012, migration 0036) ---
//
// Journal append-only des tours vocaux : MÉTADONNÉES du tour (kind, intent,
// décision, champ, latence) + `excerpt` = transcription CLIPPÉE à 160 car.
// L'audio n'est JAMAIS persisté (pas de blob). `session_ref` est une
// corrélation vers la session vocale éphémère — volontairement SANS clé
// étrangère : les sessions vivent en mémoire et meurent avec le processus.
// Isolation (tenant_id, principal_id) : même FK composite que
// `kernel_notifications` — « le tour appartient à un principal DE CE tenant »
// est une contrainte de base, pas une convention du code.
export const kernelVoiceTurns = pgTable(
  "kernel_voice_turns",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id").notNull(),
    principalId: uuid("principal_id").notNull(),
    sessionRef: varchar("session_ref", { length: 64 }),
    seq: integer("seq"),
    kind: varchar("kind", { length: 24 }).notNull(), // utterance|tool_call|clarification|consent|error|brief
    intent: varchar("intent", { length: 80 }),
    decision: varchar("decision", { length: 24 }),
    field: varchar("field", { length: 64 }),
    excerpt: varchar("excerpt", { length: 160 }),
    latencyMs: integer("latency_ms"),
    at: timestamp("at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    foreignKey({
      name: "kernel_voice_turns_principal_fk",
      columns: [table.tenantId, table.principalId],
      foreignColumns: [kernelPrincipals.tenantId, kernelPrincipals.id],
    }).onDelete("cascade"),
    index("idx_kernel_voice_turns_tenant_at").on(table.tenantId, sql`${table.at} DESC`),
    index("idx_kernel_voice_turns_tenant_principal").on(table.tenantId, table.principalId, sql`${table.at} DESC`),
    index("idx_kernel_voice_turns_session").on(table.tenantId, table.sessionRef),
    check(
      "kernel_voice_turns_kind_chk",
      sql`${table.kind} IN ('utterance', 'tool_call', 'clarification', 'consent', 'error', 'brief')`,
    ),
    check("kernel_voice_turns_excerpt_chk", sql`${table.excerpt} IS NULL OR char_length(${table.excerpt}) BETWEEN 1 AND 160`),
    check("kernel_voice_turns_latency_chk", sql`${table.latencyMs} IS NULL OR ${table.latencyMs} >= 0`),
  ],
);

export type KernelVoiceTurn = typeof kernelVoiceTurns.$inferSelect;
export type NewKernelVoiceTurn = typeof kernelVoiceTurns.$inferInsert;

// --- MAIL GOUVERNÉ (feature 022 / P057, migration 0021) ---
//
// La boîte d'envoi : une demande de message, la décision humaine qui l'autorise, et le refus
// motivé quand aucun fournisseur ne peut partir. Quatre choix se lisent avant de modifier ce bloc :
//
//   * la liste des états est FERMÉE et ne contient NI `sent` NI `failed` : ces états supposent un
//     fournisseur. Les déclarer en base serait une promesse qu'aucune ligne ne pourrait tenir
//     (mandat §11.3). `src/lib/mail/limits.ts` est le juge, et `scripts/apply-0021.mjs` compare les
//     deux listes RÉELLEMENT (pas en prose) ;
//   * `expires_at` porte la BORNE, jamais le verdict : « expiré » se dérive à la lecture
//     (`lib/mail/outbox.ts`), comme les retards de l'ERP et de la production ;
//   * `provider_message_id` reste NULL tant qu'aucun fournisseur n'existe — un identifiant inventé
//     serait le mensonge le plus coûteux du lot ;
//   * la déduplication vit dans un index UNIQUE PARTIEL sur les états VIVANTS : après un refus, une
//     nouvelle demande sur le même devis est licite, donc la clé doit être LIBÉRÉE par la décision.
//
// DEUX DIVERGENCES ASSUMÉES, écrites pour ne pas être découvertes :
//   * `document_id` → `erp_documents` porte en base `ON DELETE SET NULL (document_id)`, action
//     qualifiée colonne par colonne que drizzle-orm 0.45.4 ne sait pas exprimer (`onDelete()`
//     n'accepte qu'une action, sans liste de colonnes). La FK est donc déclarée SANS action ici :
//     écrire `.onDelete("set null")` déclarerait la variante MESURÉE CASSANTE, qui nullifie aussi
//     `tenant_id` (NOT NULL) et fait échouer la suppression en `23502` — le défaut D-FK-01. La
//     migration `0021_mail_outbox.sql` reste l'autorité du DDL ;
//   * `decided_by` n'a AUCUNE clé étrangère, et ce n'est pas un oubli : le CHECK
//     `decision_pair_chk` exige `decided_at` et `decided_by` TOUS DEUX nuls ou TOUS DEUX posés.
//     Une FK en `SET NULL` nullifierait `decided_by` seul et violerait ce CHECK au moment même où
//     l'on supprime un principal. Les lignes du demandeur partent de toute façon en CASCADE via
//     `principal_fk`, et le dépôt n'écrit `decided_by` que depuis la session.
export const kernelMailOutbox = pgTable(
  "kernel_mail_outbox",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => kernelTenants.id, { onDelete: "cascade" }),
    // Auteur de la demande, RÉSOLU SERVEUR. Pas de `.references()` mono-colonne : la promesse
    // composite ci-dessous la rendrait caduque, et deux FK sur la même colonne sont deux chemins
    // de suppression — donc deux occasions de se contredire (même raison qu'en 0020).
    principalId: uuid("principal_id").notNull(),
    documentId: uuid("document_id"),
    toEmail: varchar("to_email", { length: 320 }).notNull(),
    toName: varchar("to_name", { length: 200 }),
    subject: varchar("subject", { length: 200 }).notNull(),
    bodyText: text("body_text").notNull(),
    state: varchar("state", { length: 20 }).default("approval_required").notNull(), // liste fermée : lib/mail/limits.ts
    dedupeKey: varchar("dedupe_key", { length: 400 }).notNull(),
    errorCode: varchar("error_code", { length: 40 }),
    providerMessageId: varchar("provider_message_id", { length: 200 }),
    attempts: integer("attempts").default(0).notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    decidedAt: timestamp("decided_at", { withTimezone: true }),
    decidedBy: uuid("decided_by"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    unique("kernel_mail_outbox_tenant_id_unique").on(table.tenantId, table.id),
    foreignKey({
      name: "kernel_mail_outbox_principal_fk",
      columns: [table.tenantId, table.principalId],
      foreignColumns: [kernelPrincipals.tenantId, kernelPrincipals.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "kernel_mail_outbox_document_fk",
      columns: [table.tenantId, table.documentId],
      foreignColumns: [erpDocuments.tenantId, erpDocuments.id],
    }),
    // LA promesse de déduplication : une seule demande VIVANTE par clé et par tenant. Index unique
    // PARTIEL — la base refuse une `CONSTRAINT … UNIQUE … WHERE` (`42601`, mesuré en 0020).
    uniqueIndex("kernel_mail_outbox_dedupe_live_unique")
      .on(table.tenantId, table.dedupeKey)
      .where(sql`${table.state} IN ('approval_required', 'approved')`),
    index("idx_kernel_mail_outbox_tenant_created").on(table.tenantId, sql`${table.createdAt} DESC`),
    index("idx_kernel_mail_outbox_tenant_state").on(table.tenantId, table.state, sql`${table.createdAt} DESC`),
    index("idx_kernel_mail_outbox_tenant_document").on(table.tenantId, table.documentId),
    check(
      "kernel_mail_outbox_state_chk",
      sql`${table.state} IN ('approval_required', 'approved', 'rejected', 'blocked')`,
    ),
    // Injection d'en-têtes refusée EN BASE, pas seulement par le module PUR.
    check(
      "kernel_mail_outbox_subject_chk",
      sql`char_length(${table.subject}) BETWEEN 1 AND 200 AND ${table.subject} NOT LIKE '%' || chr(10) || '%' AND ${table.subject} NOT LIKE '%' || chr(13) || '%'`,
    ),
    check(
      "kernel_mail_outbox_to_chk",
      sql`char_length(${table.toEmail}) BETWEEN 3 AND 320 AND ${table.toEmail} NOT LIKE '%' || chr(10) || '%' AND ${table.toEmail} NOT LIKE '%' || chr(13) || '%'`,
    ),
    check(
      "kernel_mail_outbox_to_name_chk",
      sql`${table.toName} IS NULL OR char_length(${table.toName}) BETWEEN 1 AND 200`,
    ),
    check("kernel_mail_outbox_body_chk", sql`char_length(${table.bodyText}) BETWEEN 1 AND 20000`),
    check("kernel_mail_outbox_attempts_chk", sql`${table.attempts} >= 0`),
    check("kernel_mail_outbox_expires_chk", sql`${table.expiresAt} > ${table.createdAt}`),
    // La décision est TOUT OU RIEN : une date sans auteur est une décision sans responsable, un
    // auteur sans date une intention sans acte.
    check(
      "kernel_mail_outbox_decision_pair_chk",
      sql`(${table.decidedAt} IS NULL AND ${table.decidedBy} IS NULL) OR (${table.decidedAt} IS NOT NULL AND ${table.decidedBy} IS NOT NULL)`,
    ),
    // Et une décision ne peut porter qu'un état décidé : l'attente n'en a aucune.
    check(
      "kernel_mail_outbox_decision_state_chk",
      sql`(${table.state} = 'approval_required' AND ${table.decidedAt} IS NULL) OR (${table.state} IN ('approved', 'rejected', 'blocked') AND ${table.decidedAt} IS NOT NULL)`,
    ),
    // Un blocage SANS motif serait un échec muet ; un motif hors blocage, un mensonge latent.
    check(
      "kernel_mail_outbox_error_chk",
      sql`(${table.state} = 'blocked' AND ${table.errorCode} IS NOT NULL) OR (${table.state} <> 'blocked' AND ${table.errorCode} IS NULL)`,
    ),
  ],
);

export type KernelMailOutboxRow = typeof kernelMailOutbox.$inferSelect;
export type NewKernelMailOutbox = typeof kernelMailOutbox.$inferInsert;

/* ============================================================================================
 * 0031 — MOTEUR DE SERVICES, COÛTS ET TARIFICATION (feature 043 / P067 / C-122, moteur `#29`).
 *
 * L'autorité du DDL reste `drizzle/0031_pricing_engine.sql` ; ce qui suit est le **miroir** que
 * le code interroge. Les formes que `drizzle-orm` 0.45.4 ne sait pas exprimer (l'index partiel
 * fonctionnel `erp_rate_cards_open_unique`, l'`EXCLUDE USING gist`) n'existent qu'en SQL.
 * ============================================================================================ */

export const erpServiceFamilies = pgTable(
  "erp_service_families",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => kernelTenants.id, { onDelete: "cascade" }),
    code: varchar("code", { length: 30 }).notNull(),
    label: varchar("label", { length: 120 }).notNull(),
    targetMarginBps: integer("target_margin_bps").default(3000).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    unique("erp_service_families_tenant_code_unique").on(table.tenantId, table.code),
    unique("erp_service_families_tenant_id_unique").on(table.tenantId, table.id),
    check("erp_service_families_margin_chk", sql`${table.targetMarginBps} BETWEEN 0 AND 9999`),
  ],
);

export const erpServices = pgTable(
  "erp_services",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => kernelTenants.id, { onDelete: "cascade" }),
    familyId: uuid("family_id").notNull(),
    code: varchar("code", { length: 60 }).notNull(),
    title: varchar("title", { length: 200 }).notNull(),
    unit: varchar("unit", { length: 20 }).notNull(),
    description: varchar("description", { length: 1000 }),
    active: boolean("active").default(true).notNull(),
    recurrenceYears: integer("recurrence_years"),
    createdBy: uuid("created_by").references(() => kernelPrincipals.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    unique("erp_services_tenant_code_unique").on(table.tenantId, table.code),
    unique("erp_services_tenant_id_unique").on(table.tenantId, table.id),
    foreignKey({
      name: "erp_services_family_fk",
      columns: [table.tenantId, table.familyId],
      foreignColumns: [erpServiceFamilies.tenantId, erpServiceFamilies.id],
    }).onDelete("restrict"),
    index("idx_erp_services_tenant_family").on(table.tenantId, table.familyId),
    check("erp_services_recurrence_chk", sql`${table.recurrenceYears} IS NULL OR ${table.recurrenceYears} BETWEEN 1 AND 10`),
  ],
);

/**
 * Cartes de taux **versionnées par date de départ**. `bill` = ce qu'on facture (TJM), `cost` = ce
 * qu'il coûte en interne : la différence des deux **est** la marge. Une carte ne se modifie pas,
 * elle se remplace à compter d'une date — la seule écriture admise sur une carte existante est la
 * clôture de `valid_to`. Non-chevauchement : `erp_rate_cards_period_excl` (SQL) **et**
 * `rate-card.ts :: findCardOverlap` (code).
 */
export const erpRateCards = pgTable(
  "erp_rate_cards",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => kernelTenants.id, { onDelete: "cascade" }),
    rateKind: varchar("rate_kind", { length: 10 }).default("bill").notNull(),
    familyId: uuid("family_id"),
    roleCode: varchar("role_code", { length: 20 }),
    rateCents: integer("rate_cents").notNull(),
    currency: varchar("currency", { length: 3 }).default("EUR").notNull(),
    unit: varchar("unit", { length: 20 }).notNull(),
    validFrom: date("valid_from", { mode: "string" }).notNull(),
    validTo: date("valid_to", { mode: "string" }),
    note: varchar("note", { length: 300 }),
    createdBy: uuid("created_by").references(() => kernelPrincipals.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    unique("erp_rate_cards_start_unique").on(table.tenantId, table.rateKind, table.familyId, table.roleCode, table.validFrom),
    unique("erp_rate_cards_tenant_id_unique").on(table.tenantId, table.id),
    foreignKey({
      name: "erp_rate_cards_family_fk",
      columns: [table.tenantId, table.familyId],
      foreignColumns: [erpServiceFamilies.tenantId, erpServiceFamilies.id],
    }).onDelete("cascade"),
    check("erp_rate_cards_rate_chk", sql`${table.rateCents} >= 0`),
    check("erp_rate_cards_period_chk", sql`${table.validTo} IS NULL OR ${table.validTo} >= ${table.validFrom}`),
    index("idx_erp_rate_cards_lookup").on(table.tenantId, table.rateKind, table.roleCode, table.validFrom),
  ],
);

export const erpPaymentTerms = pgTable(
  "erp_payment_terms",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => kernelTenants.id, { onDelete: "cascade" }),
    code: varchar("code", { length: 30 }).notNull(),
    label: varchar("label", { length: 120 }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    unique("erp_payment_terms_tenant_code_unique").on(table.tenantId, table.code),
    unique("erp_payment_terms_tenant_id_unique").on(table.tenantId, table.id),
  ],
);

/**
 * Lignes d'échéancier d'une modalité de paiement. Un `CHECK` ne voit pas les autres lignes
 * (précédent `isLegalRate()`, feature 027) : la **somme** des parts d'une modalité — exactement
 * `10 000 bps` — est tenue par `schedule.ts`, pas par la base.
 */
export const erpPaymentTermLines = pgTable(
  "erp_payment_term_lines",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => kernelTenants.id, { onDelete: "cascade" }),
    termId: uuid("term_id").notNull(),
    position: integer("position").notNull(),
    shareBps: integer("share_bps"),
    amountCents: integer("amount_cents"),
    triggerCode: varchar("trigger_code", { length: 20 }).default("on_acceptance").notNull(),
    dueAfterDays: integer("due_after_days"),
    fixedOn: date("fixed_on", { mode: "string" }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    unique("erp_payment_term_lines_tenant_id_unique").on(table.tenantId, table.id),
    unique("erp_payment_term_lines_term_position_unique").on(table.tenantId, table.termId, table.position),
    foreignKey({
      name: "erp_payment_term_lines_term_fk",
      columns: [table.tenantId, table.termId],
      foreignColumns: [erpPaymentTerms.tenantId, erpPaymentTerms.id],
    }).onDelete("cascade"),
    check("erp_payment_term_lines_position_chk", sql`${table.position} >= 1`),
    check("erp_payment_term_lines_share_chk", sql`${table.shareBps} IS NULL OR ${table.shareBps} BETWEEN 1 AND 10000`),
    check("erp_payment_term_lines_amount_chk", sql`${table.amountCents} IS NULL OR ${table.amountCents} > 0`),
    check("erp_payment_term_lines_due_days_chk", sql`${table.dueAfterDays} IS NULL OR ${table.dueAfterDays} BETWEEN 0 AND 3650`),
    check(
      "erp_payment_term_lines_kind_chk",
      sql`(${table.shareBps} IS NULL AND ${table.amountCents} IS NOT NULL) OR (${table.shareBps} IS NOT NULL AND ${table.amountCents} IS NULL)`,
    ),
    check(
      "erp_payment_term_lines_date_chk",
      sql`(${table.triggerCode} = 'date' AND ${table.fixedOn} IS NOT NULL) OR (${table.triggerCode} <> 'date' AND ${table.dueAfterDays} IS NOT NULL)`,
    ),
    index("idx_erp_payment_term_lines_term_position").on(table.tenantId, table.termId, table.position),
  ],
);

/**
 * Taux de change **apportés** (D-6) : le nom de la `source` est une donnée, jamais un appel.
 * Un taux absent est un refus nommé dans le moteur, jamais `1`.
 */
export const erpFxRates = pgTable(
  "erp_fx_rates",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => kernelTenants.id, { onDelete: "cascade" }),
    fromCurrency: varchar("from_currency", { length: 3 }).notNull(),
    toCurrency: varchar("to_currency", { length: 3 }).notNull(),
    rateMillionths: integer("rate_millionths").notNull(),
    source: varchar("source", { length: 120 }).notNull(),
    validOn: date("valid_on", { mode: "string" }).notNull(),
    createdBy: uuid("created_by").references(() => kernelPrincipals.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    unique("erp_fx_rates_tenant_id_unique").on(table.tenantId, table.id),
    unique("erp_fx_rates_tenant_pair_date_unique").on(table.tenantId, table.fromCurrency, table.toCurrency, table.validOn),
    check("erp_fx_rates_pair_chk", sql`${table.fromCurrency} <> ${table.toCurrency}`),
    check("erp_fx_rates_from_chk", sql`${table.fromCurrency} ~ '^[A-Z]{3}$'`),
    check("erp_fx_rates_to_chk", sql`${table.toCurrency} ~ '^[A-Z]{3}$'`),
    check("erp_fx_rates_rate_chk", sql`${table.rateMillionths} > 0`),
    index("idx_erp_fx_rates_pair_valid").on(table.tenantId, table.fromCurrency, table.toCurrency, table.validOn),
  ],
);

/**
 * Version de prix : le **conteneur gelé** d'un calcul. Une version naît avant d'être rattachée
 * (`deal_id` et `document_id` nullables) ; les deux à la fois est refusé par le moteur, pas par la base.
 */
export const erpPriceVersions = pgTable(
  "erp_price_versions",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => kernelTenants.id, { onDelete: "cascade" }),
    dealId: uuid("deal_id"),
    documentId: uuid("document_id"),
    number: integer("number").default(1).notNull(),
    currency: varchar("currency", { length: 3 }).default("EUR").notNull(),
    subtotalCents: integer("subtotal_cents").default(0).notNull(),
    taxCents: integer("tax_cents").default(0).notNull(),
    totalCents: integer("total_cents").default(0).notNull(),
    marginBps: integer("margin_bps"),
    status: varchar("status", { length: 10 }).default("draft").notNull(),
    engineVersion: varchar("engine_version", { length: 20 }).notNull(),
    computedAt: timestamp("computed_at", { withTimezone: true }).defaultNow().notNull(),
    createdBy: uuid("created_by").references(() => kernelPrincipals.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    unique("erp_price_versions_tenant_id_unique").on(table.tenantId, table.id),
    foreignKey({
      name: "erp_price_versions_deal_fk",
      columns: [table.tenantId, table.dealId],
      foreignColumns: [crmDeals.tenantId, crmDeals.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "erp_price_versions_document_fk",
      columns: [table.tenantId, table.documentId],
      foreignColumns: [erpDocuments.tenantId, erpDocuments.id],
    }).onDelete("cascade"),
    check("erp_price_versions_number_chk", sql`${table.number} >= 1`),
    check("erp_price_versions_currency_chk", sql`${table.currency} ~ '^[A-Z]{3}$'`),
    check("erp_price_versions_subtotal_chk", sql`${table.subtotalCents} >= 0`),
    check("erp_price_versions_tax_chk", sql`${table.taxCents} >= 0`),
    check("erp_price_versions_total_chk", sql`${table.totalCents} >= 0`),
    check("erp_price_versions_margin_chk", sql`${table.marginBps} IS NULL OR ${table.marginBps} BETWEEN 0 AND 9999`),
    index("idx_erp_price_versions_tenant_status").on(table.tenantId, table.status, table.createdAt),
  ],
);

/**
 * Lignes d'une version de prix. Le taux est recopié **dans la ligne** (invariant 6) : la carte peut
 * être remplacée demain, une version émise ne bouge plus. `service_id` et `rate_card_id` sont des
 * **traces**, jamais un chemin de résolution de prix (D-5).
 *
 * Miroir : les deux `ON DELETE SET NULL` composites sont écrits **qualifiés par colonne** dans
 * `drizzle/0031` (`SET NULL ("service_id")`) ; `drizzle-orm` 0.45.4 ne sait pas exprimer cette
 * qualification. Le SQL reste l'autorité du DDL — la garde `fk-set-null.test.ts` veille.
 */
export const erpPriceVersionLines = pgTable(
  "erp_price_version_lines",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => kernelTenants.id, { onDelete: "cascade" }),
    versionId: uuid("version_id").notNull(),
    position: integer("position").notNull(),
    serviceId: uuid("service_id"),
    rateCardId: uuid("rate_card_id"),
    description: varchar("description", { length: 500 }).notNull(),
    quantityHundredths: integer("quantity_hundredths").notNull(),
    rateCents: integer("rate_cents").notNull(),
    rateUnit: varchar("rate_unit", { length: 20 }).notNull(),
    cardValidFrom: date("card_valid_from", { mode: "string" }),
    lineTotalCents: integer("line_total_cents").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    unique("erp_price_version_lines_tenant_id_unique").on(table.tenantId, table.id),
    unique("erp_price_version_lines_position_unique").on(table.tenantId, table.versionId, table.position),
    foreignKey({
      name: "erp_price_version_lines_version_fk",
      columns: [table.tenantId, table.versionId],
      foreignColumns: [erpPriceVersions.tenantId, erpPriceVersions.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "erp_price_version_lines_service_fk",
      columns: [table.tenantId, table.serviceId],
      foreignColumns: [erpServices.tenantId, erpServices.id],
    }).onDelete("set null"),
    foreignKey({
      name: "erp_price_version_lines_card_fk",
      columns: [table.tenantId, table.rateCardId],
      foreignColumns: [erpRateCards.tenantId, erpRateCards.id],
    }).onDelete("set null"),
    check("erp_price_version_lines_position_chk", sql`${table.position} >= 1`),
    check("erp_price_version_lines_quantity_chk", sql`${table.quantityHundredths} > 0`),
    check("erp_price_version_lines_rate_chk", sql`${table.rateCents} >= 0`),
    check("erp_price_version_lines_total_chk", sql`${table.lineTotalCents} >= 0`),
    // La **même** règle d'arrondi que `erp_document_lines_rounding_chk` (D-1).
    check(
      "erp_price_version_lines_rounding_chk",
      sql`${table.lineTotalCents} = FLOOR((${table.quantityHundredths}::bigint * ${table.rateCents} + 50) / 100)::integer`,
    ),
    check("erp_price_version_lines_description_chk", sql`char_length(${table.description}) BETWEEN 1 AND 500`),
    index("idx_erp_price_version_lines_version_position").on(table.tenantId, table.versionId, table.position),
  ],
);

/**
 * Trace re-calculable d'un calcul (FR-003) : entrées, cartes utilisées, sortie et empreinte SHA-256.
 * Sans elle, un prix d'il y a deux ans est relisible mais plus rejouable.
 */
export const erpPricingTraces = pgTable(
  "erp_pricing_traces",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => kernelTenants.id, { onDelete: "cascade" }),
    versionId: uuid("version_id").notNull(),
    engineVersion: varchar("engine_version", { length: 20 }).notNull(),
    inputsJson: jsonb("inputs_json").notNull(),
    cardsJson: jsonb("cards_json").notNull(),
    outputTotalCents: integer("output_total_cents").notNull(),
    digest: char("digest", { length: 64 }).notNull(),
    computedAt: timestamp("computed_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    unique("erp_pricing_traces_tenant_id_unique").on(table.tenantId, table.id),
    foreignKey({
      name: "erp_pricing_traces_version_fk",
      columns: [table.tenantId, table.versionId],
      foreignColumns: [erpPriceVersions.tenantId, erpPriceVersions.id],
    }).onDelete("cascade"),
    check("erp_pricing_traces_digest_chk", sql`${table.digest} ~ '^[0-9a-f]{64}$'`),
    check("erp_pricing_traces_output_chk", sql`${table.outputTotalCents} >= 0`),
    index("idx_erp_pricing_traces_version").on(table.tenantId, table.versionId),
  ],
);

/** Réglages de tarification du tenant : **une** ligne par tenant (`tenant_id` unique). */
export const erpPricingSettings = pgTable(
  "erp_pricing_settings",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => kernelTenants.id, { onDelete: "cascade" }),
    defaultCurrency: varchar("default_currency", { length: 3 }).default("EUR").notNull(),
    defaultPaymentTermId: uuid("default_payment_term_id"),
    engineVersion: varchar("engine_version", { length: 20 }).default("1").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    unique("erp_pricing_settings_tenant_one_row_unique").on(table.tenantId),
    unique("erp_pricing_settings_tenant_id_unique").on(table.tenantId, table.id),
    foreignKey({
      name: "erp_pricing_settings_term_fk",
      columns: [table.tenantId, table.defaultPaymentTermId],
      foreignColumns: [erpPaymentTerms.tenantId, erpPaymentTerms.id],
    }).onDelete("set null"),
    check("erp_pricing_settings_currency_chk", sql`${table.defaultCurrency} ~ '^[A-Z]{3}$'`),
  ],
);

// --- PIPELINE, RELANCES ET ÉCHÉANCIER (feature 044, migration 0032) ---
//
// Trois choix, tous **dictés par une mesure** et non par un goût :
//   * `crm_followups` stocke l'**acte** (canal, jour attendu, modèle, clôture humaine) et **aucun état** :
//     « à faire » et « en retard » se **dérivent**, comme `erp/schedule.ts` (018) l'a déjà édicté ;
//   * `erp_document_installments` porte l'**engagement** (part **ou** montant, déclencheur, rang) et
//     **pas** son règlement : la **somme** des parts ne peut pas être un `CHECK` (il ne voit pas les
//     autres lignes), elle est jugée par `pricing/schedule.ts` **rappelé**, pas réécrit ;
//   * `erp_payments.installment_id` **descend** d'un cran le rattachement déjà existant (document →
//     échéance) et sa FK est `RESTRICT` : un encaissement constaté garde ce qu'il a réglé.
//
// La déclaration `SET NULL` de `crmFollowupsMailOutboxFk` est **non qualifiée** ici parce que
// l'API de drizzle-orm ne **sait pas** exprimer la qualification par colonne. L'autorité est le
// DDL : `drizzle/0032_pipeline_followups_schedules.sql` porte `ON DELETE SET NULL ("mail_outbox_id")`
// (invariant 12) et la garde `src/lib/db/migrations/fk-set-null.test.ts` lit les **fichiers de
// migration**, pas ce miroir. Ce miroir ne doit donc **jamais** servir à engendrer du DDL (déjà
// interdit par `specs/048` : `drizzle-kit generate` n'est pas joué ici).

export const crmFollowups = pgTable(
  "crm_followups",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => kernelTenants.id, { onDelete: "cascade" }),
    dealId: uuid("deal_id").notNull(),
    channel: varchar("channel", { length: 10 }).default("mail").notNull(), // mail | tel
    dueOn: date("due_on", { mode: "string" }).notNull(),
    templateCode: varchar("template_code", { length: 30 }).default("relance_devis").notNull(),
    title: varchar("title", { length: 200 }).notNull(),
    notes: text("notes"),
    // Les trois faits de clôture tombent ensemble ou ne tombent pas (see `crm_followups_closure_chk`).
    completedOn: date("completed_on", { mode: "string" }),
    result: varchar("result", { length: 20 }),
    decidedBy: uuid("decided_by").references(() => kernelPrincipals.id, { onDelete: "set null" }),
    mailOutboxId: uuid("mail_outbox_id"),
    createdBy: uuid("created_by").references(() => kernelPrincipals.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    unique("crm_followups_tenant_id_unique").on(table.tenantId, table.id),
    foreignKey({
      name: "crm_followups_deal_fk",
      columns: [table.tenantId, table.dealId],
      foreignColumns: [crmDeals.tenantId, crmDeals.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "crm_followups_mail_outbox_fk",
      columns: [table.tenantId, table.mailOutboxId],
      foreignColumns: [kernelMailOutbox.tenantId, kernelMailOutbox.id],
    }).onDelete("set null"),
    index("idx_crm_followups_tenant_deal").on(table.tenantId, table.dealId),
    // Partiel comme en base : ce que l'écran et les signaux demandent est la file **ouverte**.
    index("idx_crm_followups_tenant_open_due")
      .on(table.tenantId, table.dueOn)
      .where(sql`${table.result} IS NULL`),
    check("crm_followups_channel_chk", sql`${table.channel} IN ('mail', 'tel')`),
    check(
      "crm_followups_template_chk",
      sql`${table.templateCode} IN ('relance_devis', 'relance_attente', 'relance_finale')`,
    ),
    check(
      "crm_followups_result_chk",
      sql`${table.result} IS NULL OR ${table.result} IN ('answered', 'no_answer', 'refused', 'rescheduled', 'unreachable')`,
    ),
    check(
      "crm_followups_closure_chk",
      sql`(${table.result} IS NULL AND ${table.completedOn} IS NULL AND ${table.decidedBy} IS NULL)
        OR (${table.result} IS NOT NULL AND ${table.completedOn} IS NOT NULL AND ${table.decidedBy} IS NOT NULL)`,
    ),
    check("crm_followups_title_chk", sql`char_length(${table.title}) BETWEEN 1 AND 200`),
    check("crm_followups_notes_chk", sql`${table.notes} IS NULL OR char_length(${table.notes}) <= 2000`),
  ],
);


export type ErpServiceFamily = typeof erpServiceFamilies.$inferSelect;
export type NewErpServiceFamily = typeof erpServiceFamilies.$inferInsert;
export type ErpService = typeof erpServices.$inferSelect;
export type NewErpService = typeof erpServices.$inferInsert;
export type ErpRateCard = typeof erpRateCards.$inferSelect;
export type NewErpRateCard = typeof erpRateCards.$inferInsert;
export type ErpPaymentTerm = typeof erpPaymentTerms.$inferSelect;
export type NewErpPaymentTerm = typeof erpPaymentTerms.$inferInsert;
export type ErpPaymentTermLine = typeof erpPaymentTermLines.$inferSelect;
export type NewErpPaymentTermLine = typeof erpPaymentTermLines.$inferInsert;
export type ErpFxRate = typeof erpFxRates.$inferSelect;
export type NewErpFxRate = typeof erpFxRates.$inferInsert;
export type ErpPriceVersion = typeof erpPriceVersions.$inferSelect;
export type NewErpPriceVersion = typeof erpPriceVersions.$inferInsert;
export type ErpPriceVersionLine = typeof erpPriceVersionLines.$inferSelect;
export type NewErpPriceVersionLine = typeof erpPriceVersionLines.$inferInsert;
export type ErpPricingTrace = typeof erpPricingTraces.$inferSelect;
export type NewErpPricingTrace = typeof erpPricingTraces.$inferInsert;
export type ErpPricingSetting = typeof erpPricingSettings.$inferSelect;
export type NewErpPricingSetting = typeof erpPricingSettings.$inferInsert;

/* ============================================================================================
 * 0033 — COMPTES DE MESSAGERIE DU TENANT (geste F du 08/11/2026, moteur `#18`).
 *
 * L'autorité du DDL reste `drizzle/0033_mail_accounts.sql` ; ce qui suit est le **miroir** que le
 * code interroge. Ce que la table NE porte PAS, et c'est le contrat : aucun mot de passe, aucun
 * jeton en clair. `refresh_token_enc` est un **blob chiffré** (AES-256-GCM, `crypto/secrets.ts`),
 * jamais rendu par une lecture d'écran. `last_auth_error` est la cause **assainie** d'un
 * `reauth_required` : elle est stockée pour que l'écran dise *pourquoi*, pas seulement *que*.
 * ============================================================================================ */

export const kernelMailAccounts = pgTable(
  "kernel_mail_accounts",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => kernelTenants.id, { onDelete: "cascade" }),
    /** Fournisseur fermé côté code (`gmail` aujourd'hui) ; la borne est ici ET en base. */
    provider: varchar("provider", { length: 20 }).notNull().default("gmail"),
    /** Adresse de la boîte, telle que Google la rend (`userinfo.email`), en minuscules. */
    email: varchar("email", { length: 320 }).notNull(),
    /** Libellé libre (« Pro », « Perso »), borné à 60. */
    label: varchar("label", { length: 60 }),
    /** Le refresh token CHIFFRÉ. Aucun chemin de lecture d'écran ne le rend. */
    refreshTokenEnc: text("refresh_token_enc").notNull(),
    /** Scopes accordés au consentement, séparés par un espace (ce que Google a réellement donné). */
    scopes: text("scopes").notNull().default(""),
    isDefault: boolean("is_default").notNull().default(false),
    /** Désactivation humaine : `NULL` = active. */
    disabledAt: timestamp("disabled_at", { withTimezone: true }),
    /** Dernière erreur d'authentification mesurée, assainie. `NULL` = aucune. */
    lastAuthError: text("last_auth_error"),
    connectedAt: timestamp("connected_at", { withTimezone: true }).notNull().defaultNow(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    // Une boîte = une ligne par tenant : reconnecter la même adresse MET À JOUR, elle ne duplique pas.
    uniqueIndex("kernel_mail_accounts_tenant_email_uq").on(table.tenantId, table.email),
    index("kernel_mail_accounts_tenant_idx").on(table.tenantId),
    check("kernel_mail_accounts_provider_chk", sql`${table.provider} IN ('gmail')`),
    // Une seule boîte par défaut par tenant : la contrainte est partielle, comme l'index de dédoublonnage
    // de l'outbox (la forme que drizzle-orm ne sait pas exprimer vit dans le SQL).
    check("kernel_mail_accounts_email_len_chk", sql`length(${table.email}) BETWEEN 3 AND 320`),
  ],
);

// --- AGENDA NATIF KELYOS (050) ---
//
// Le calendrier interne : des rendez-vous liés aux contacts (CRM), affaires, ERP et mails,
// pilotables par la voix et le système IA, avec OU SANS Google connecté.
// Google Calendar reste un miroir optionnel (`googleEventId`) — jamais la source de vérité.
// Chaque écriture demande une validation (`mail:write`), chaque lecture `mail:read`.
export const calendarEvents = pgTable(
  "calendar_events",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => kernelTenants.id, { onDelete: "cascade" }),
    title: varchar("title", { length: 200 }).notNull(),
    description: text("description"),
    startAt: timestamp("start_at", { withTimezone: true }).notNull(),
    endAt: timestamp("end_at", { withTimezone: true }),
    location: varchar("location", { length: 200 }),
    contactId: uuid("contact_id"),
    dealId: uuid("deal_id"),
    documentId: uuid("document_id"),
    mailAccountId: uuid("mail_account_id"),
    googleEventId: varchar("google_event_id", { length: 256 }),
    createdBy: uuid("created_by"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    unique("calendar_events_tenant_id_unique").on(table.tenantId, table.id),
    index("idx_calendar_events_tenant_start").on(table.tenantId, table.startAt),
    index("idx_calendar_events_tenant_contact").on(table.tenantId, table.contactId),
    index("idx_calendar_events_tenant_google").on(table.tenantId, table.googleEventId),
    check("calendar_events_title_chk", sql`char_length(${table.title}) BETWEEN 1 AND 200`),
  ],
);

export type CalendarEventRow = typeof calendarEvents.$inferSelect;
export type NewCalendarEvent = typeof calendarEvents.$inferInsert;

export type KernelMailAccountRow = typeof kernelMailAccounts.$inferSelect;
export type NewKernelMailAccount = typeof kernelMailAccounts.$inferInsert;

/* ── specs/064 : coffre mémoire vocal persistant ─────────────────────── */

export const voiceMemoryFacts = pgTable(
  "voice_memory_facts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: uuid("tenant_id").notNull(),
    principalId: uuid("principal_id").notNull(),
    category: varchar("category", { length: 20 }).notNull(),
    fact: varchar("fact", { length: 500 }).notNull(),
    sensitive: boolean("sensitive").notNull().default(false),
    approvalId: uuid("approval_id"),
    source: varchar("source", { length: 40 }).notNull().default("voice"),
    // specs/068 FR-002 : trusted = échange direct/saisi ; untrusted =
    // dérivé d'une source externe (web.search, doc) — exclu du rappel.
    trust: varchar("trust", { length: 20 }).notNull().default("trusted"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
    expiresAt: timestamp("expires_at", { withTimezone: true }),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
  },
  (table) => [
    index("voice_memory_facts_owner").on(table.tenantId, table.principalId),
    check("voice_memory_facts_category_chk", sql`${table.category} in ('fait','preference','projet','contact','contrainte')`),
    check("voice_memory_facts_fact_chk", sql`char_length(${table.fact}) between 1 and 500`),
    check("voice_memory_facts_trust_chk", sql`${table.trust} in ('trusted','untrusted')`),
  ],
);

export type VoiceMemoryFactRow = typeof voiceMemoryFacts.$inferSelect;
export type NewVoiceMemoryFact = typeof voiceMemoryFacts.$inferInsert;

/* ── specs/068 P2 : index vectoriel des faits (isolation par principal) ── */

export const voiceMemoryEmbeddings = pgTable(
  "voice_memory_embeddings",
  {
    factId: uuid("fact_id")
      .primaryKey()
      .references(() => voiceMemoryFacts.id, { onDelete: "cascade" }),
    tenantId: uuid("tenant_id").notNull(),
    principalId: uuid("principal_id").notNull(),
    text: varchar("text", { length: 500 }).notNull(),
    embedding: vector("embedding", { dimensions: 768 }),
    embeddingModel: varchar("embedding_model", { length: 100 }).notNull(),
    embeddingDimension: integer("embedding_dimension").notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("idx_vme_owner").on(table.tenantId, table.principalId),
    index("idx_vme_fact_owner").on(table.tenantId, table.principalId, table.factId),
  ],
);

export type VoiceMemoryEmbeddingRow = typeof voiceMemoryEmbeddings.$inferSelect;
export type NewVoiceMemoryEmbedding = typeof voiceMemoryEmbeddings.$inferInsert;

/* ── specs/068 P3 (FR-008) : compteurs de mémoire par (tenant, principal) ── */

export const voiceMemoryStats = pgTable(
  "voice_memory_stats",
  {
    tenantId: uuid("tenant_id").notNull(),
    principalId: uuid("principal_id").notNull(),
    autoExtracted: integer("auto_extracted").notNull().default(0),
    dropped: integer("dropped").notNull().default(0),
    consolidated: integer("consolidated").notNull().default(0),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({ columns: [table.tenantId, table.principalId] }),
  ],
);

export type VoiceMemoryStatsRow = typeof voiceMemoryStats.$inferSelect;

/* ── specs/064 : index des skills AIDF (global, jamais tenant) ──────── */

export const aidfSkillsIndex = pgTable(
  "aidf_skills_index",
  {
    id: text("id").primaryKey(),
    name: text("name").notNull(),
    description: text("description").notNull().default(""),
    status: text("status").notNull().default("AVAILABLE"),
    source: text("source").notNull().default("registry"),
    sourcePath: text("source_path").notNull().default(""),
    content: text("content").notNull().default(""),
    phases: text("phases").array().notNull().default([]),
    indexedAt: timestamp("indexed_at", { withTimezone: true }).notNull().defaultNow(),
  },
);

export type AidfSkillRow = typeof aidfSkillsIndex.$inferSelect;

/* ── specs/064 FR-015 : journal d'échecs → priorisation capacités ────── */

export const capabilityFailures = pgTable(
  "capability_failures",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: uuid("tenant_id").notNull(),
    principalId: uuid("principal_id"),
    kind: varchar("kind", { length: 24 }).notNull(),
    ref: varchar("ref", { length: 120 }).notNull(),
    detail: varchar("detail", { length: 300 }).notNull().default(""),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("capability_failures_owner").on(table.tenantId, table.kind, table.ref),
    check("capability_failures_kind_chk", sql`${table.kind} in ('approval_denied','declared_intent','rejected_intent','proposal_failed','route_error','execute_failed')`),
  ],
);

export type CapabilityFailureRow = typeof capabilityFailures.$inferSelect;
export type NewCapabilityFailure = typeof capabilityFailures.$inferInsert;

/* ── specs/067 : voix externes (VoiceStudio) par tenant+principal ────── */

export const voiceExternalVoices = pgTable(
  "voice_external_voices",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: uuid("tenant_id").notNull(),
    principalId: uuid("principal_id").notNull(),
    provider: varchar("provider", { length: 24 }).notNull().default("voicestudio"),
    voiceKey: varchar("voice_key", { length: 80 }).notNull(),
    profileId: varchar("profile_id", { length: 64 }).notNull(),
    name: varchar("name", { length: 120 }).notNull(),
    kind: varchar("kind", { length: 16 }).notNull(),
    language: varchar("language", { length: 16 }).notNull().default("Auto"),
    consentBasis: varchar("consent_basis", { length: 24 }),
    consentText: varchar("consent_text", { length: 500 }),
    status: varchar("status", { length: 16 }).notNull().default("active"),
    approvalId: uuid("approval_id"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
  },
  (table) => [
    uniqueIndex("voice_external_voices_profile").on(table.tenantId, table.provider, table.profileId),
    index("voice_external_voices_owner").on(table.tenantId, table.principalId, table.status),
    check("voice_external_voices_provider_chk", sql`${table.provider} = 'voicestudio'`),
    check("voice_external_voices_key_chk", sql`${table.voiceKey} ~ '^vs-[A-Za-z0-9_-]{4,64}$'`),
    check("voice_external_voices_kind_chk", sql`${table.kind} in ('clone','design')`),
    check("voice_external_voices_status_chk", sql`${table.status} in ('active','revoked')`),
    check("voice_external_voices_basis_chk", sql`${table.consentBasis} in ('own_voice','speaker_permission') or ${table.consentBasis} is null`),
  ],
);

export type VoiceExternalVoiceRow = typeof voiceExternalVoices.$inferSelect;
export type NewVoiceExternalVoice = typeof voiceExternalVoices.$inferInsert;

/* ── specs/066 : routines planifiées + journal d'exécution ──────────── */

export const voiceRoutines = pgTable(
  "voice_routines",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: uuid("tenant_id").notNull(),
    principalId: uuid("principal_id").notNull(),
    label: varchar("label", { length: 120 }).notNull(),
    actionId: varchar("action_id", { length: 60 }).notNull(),
    params: jsonb("params").$type<Record<string, string>>().notNull().default({}),
    triggerKind: varchar("trigger_kind", { length: 20 }).notNull(),
    triggerTime: varchar("trigger_time", { length: 5 }),
    enabled: boolean("enabled").notNull().default(true),
    lastRunAt: timestamp("last_run_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("voice_routines_due").on(table.enabled, table.triggerKind, table.triggerTime),
    index("voice_routines_owner").on(table.tenantId, table.principalId),
  ],
);

export const voiceRoutineRuns = pgTable(
  "voice_routine_runs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    routineId: uuid("routine_id").notNull().references(() => voiceRoutines.id, { onDelete: "cascade" }),
    tenantId: uuid("tenant_id").notNull(),
    principalId: uuid("principal_id").notNull(),
    runDate: date("run_date").notNull(),
    triggerKind: varchar("trigger_kind", { length: 20 }).notNull(),
    status: varchar("status", { length: 20 }).notNull(),
    detail: varchar("detail", { length: 500 }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("voice_routine_runs_owner").on(table.tenantId, table.principalId, table.createdAt),
  ],
);

export type VoiceRoutineRow = typeof voiceRoutines.$inferSelect;
export type NewVoiceRoutine = typeof voiceRoutines.$inferInsert;
export type VoiceRoutineRunRow = typeof voiceRoutineRuns.$inferSelect;

/* ── specs/069 : Atelier — usine à projet web (T002) ──────────────────
 * Quatre tables `prd_project_*`, alignées sur specs/069/data-model.md.
 * Distinctes du socle `kernel_projects` (014) et des livrables
 * `prd_deliverables` (019). Le projet Atelier est possédé par
 * (tenant_id, principal_id) — FK composites vers kernel_principals et
 * prd_projects(tenant_id, id), même patron que les domaines crm et erp. Le brief est le
 * SEUL intrant de création ; les 6 étapes forment une machine à états
 * pending|running|done|blocked|failed dont `running` est unique par projet
 * (index partiel, la base refuse le double-départ). */

export const prdProjects = pgTable(
  "prd_projects",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => kernelTenants.id, { onDelete: "cascade" }),
    principalId: uuid("principal_id").notNull(),
    name: varchar("name", { length: 120 }).notNull(),
    slug: varchar("slug", { length: 140 }).notNull(),
    brief: jsonb("brief").$type<Record<string, unknown>>().notNull(),
    stack: varchar("stack", { length: 60 }).default("nextjs-ts-tailwind").notNull(),
    stage: varchar("stage", { length: 30 }).default("brief").notNull(),
    deliveredAt: timestamp("delivered_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    unique("prd_projects_tenant_id_unique").on(table.tenantId, table.id),
    foreignKey({
      name: "prd_projects_principal_fk",
      columns: [table.tenantId, table.principalId],
      foreignColumns: [kernelPrincipals.tenantId, kernelPrincipals.id],
    }).onDelete("cascade"),
    uniqueIndex("prd_projects_slug_uq").on(table.tenantId, table.principalId, table.slug),
    index("prd_projects_owner_idx").on(table.tenantId, table.principalId, table.createdAt),
  ],
);

export const prdProjectSteps = pgTable(
  "prd_project_steps",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    projectId: uuid("project_id").notNull(),
    tenantId: uuid("tenant_id").notNull(),
    principalId: uuid("principal_id").notNull(),
    key: varchar("key", { length: 30 }).notNull(),
    state: varchar("state", { length: 20 }).default("pending").notNull(),
    artifactRef: varchar("artifact_ref", { length: 200 }),
    attempts: integer("attempts").default(0).notNull(),
    blockedReason: varchar("blocked_reason", { length: 300 }),
    startedAt: timestamp("started_at", { withTimezone: true }),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    unique("prd_project_steps_tenant_id_unique").on(table.tenantId, table.id),
    foreignKey({
      name: "prd_project_steps_project_fk",
      columns: [table.tenantId, table.projectId],
      foreignColumns: [prdProjects.tenantId, prdProjects.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "prd_project_steps_principal_fk",
      columns: [table.tenantId, table.principalId],
      foreignColumns: [kernelPrincipals.tenantId, kernelPrincipals.id],
    }).onDelete("cascade"),
    uniqueIndex("prd_project_steps_project_key_uq").on(table.projectId, table.key),
    // UN SEUL `running` par projet : la base refuse le double-départ.
    uniqueIndex("prd_project_steps_running_uq")
      .on(table.projectId)
      .where(sql`${table.state} = 'running'`),
    index("prd_project_steps_owner_idx").on(table.tenantId, table.principalId, table.projectId),
    check(
      "prd_project_steps_key_chk",
      sql`${table.key} IN ('specify','plan','tasks','generate','verify','deliver','generate.squelette','generate.donnees','generate.metier','generate.interface','generate.tests','generate.readme')`,
    ),
    check(
      "prd_project_steps_state_chk",
      sql`${table.state} IN ('pending','running','done','blocked','failed')`,
    ),
    check("prd_project_steps_attempts_chk", sql`${table.attempts} >= 0`),
  ],
);

export const prdProjectDocs = pgTable(
  "prd_project_docs",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    projectId: uuid("project_id").notNull(),
    tenantId: uuid("tenant_id").notNull(),
    principalId: uuid("principal_id").notNull(),
    path: varchar("path", { length: 200 }).notNull(),
    title: varchar("title", { length: 160 }).notNull(),
    body: text("body").notNull(),
    generatedBy: varchar("generated_by", { length: 40 }).notNull(),
    provenance: jsonb("provenance").$type<Record<string, unknown>>().notNull().default({}),
    version: integer("version").default(1).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    unique("prd_project_docs_tenant_project_unique").on(table.tenantId, table.projectId, table.id),
    foreignKey({
      name: "prd_project_docs_project_fk",
      columns: [table.tenantId, table.projectId],
      foreignColumns: [prdProjects.tenantId, prdProjects.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "prd_project_docs_principal_fk",
      columns: [table.tenantId, table.principalId],
      foreignColumns: [kernelPrincipals.tenantId, kernelPrincipals.id],
    }).onDelete("cascade"),
    uniqueIndex("prd_project_docs_path_uq").on(table.projectId, table.path),
    index("prd_project_docs_owner_idx").on(table.tenantId, table.principalId, table.projectId),
    check(
      "prd_project_docs_generated_by_chk",
      sql`${table.generatedBy} IN ('llm:converse','llm:doc-engine','template','user')`,
    ),
    check("prd_project_docs_version_chk", sql`${table.version} >= 1`),
    check(
      "prd_project_docs_path_chk",
      sql`${table.path} ~ '^[A-Za-z0-9_./-]+\.md$' AND ${table.path} NOT LIKE '%..%'`,
    ),
  ],
);

export const prdProjectFiles = pgTable(
  "prd_project_files",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    projectId: uuid("project_id").notNull(),
    tenantId: uuid("tenant_id").notNull(),
    principalId: uuid("principal_id").notNull(),
    path: varchar("path", { length: 300 }).notNull(),
    lang: varchar("lang", { length: 20 }),
    content: text("content").notNull(),
    generatedBy: varchar("generated_by", { length: 40 }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    unique("prd_project_files_tenant_project_unique").on(table.tenantId, table.projectId, table.id),
    foreignKey({
      name: "prd_project_files_project_fk",
      columns: [table.tenantId, table.projectId],
      foreignColumns: [prdProjects.tenantId, prdProjects.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "prd_project_files_principal_fk",
      columns: [table.tenantId, table.principalId],
      foreignColumns: [kernelPrincipals.tenantId, kernelPrincipals.id],
    }).onDelete("cascade"),
    uniqueIndex("prd_project_files_path_uq").on(table.projectId, table.path),
    index("prd_project_files_owner_idx").on(table.tenantId, table.principalId, table.projectId),
    check(
      "prd_project_files_generated_by_chk",
      sql`${table.generatedBy} IN ('scaffold','llm:converse','template','user')`,
    ),
    check(
      "prd_project_files_path_chk",
      sql`${table.path} !~ '(^|/)\.\.(/|$)' AND ${table.path} ~ '^[A-Za-z0-9_./-]+$'`,
    ),
  ],
);

export type PrdProject = typeof prdProjects.$inferSelect;
export type NewPrdProject = typeof prdProjects.$inferInsert;
export type PrdProjectStep = typeof prdProjectSteps.$inferSelect;
export type NewPrdProjectStep = typeof prdProjectSteps.$inferInsert;
export type PrdProjectDoc = typeof prdProjectDocs.$inferSelect;
export type NewPrdProjectDoc = typeof prdProjectDocs.$inferInsert;
export type PrdProjectFile = typeof prdProjectFiles.$inferSelect;
export type NewPrdProjectFile = typeof prdProjectFiles.$inferInsert;

/* ── specs/070 : Briefing & débriefing vocaux (T002) ─────────────────
 * Artefact persisté par (tenant, principal, kind, local_date) : faits
 * collectés + sections synthétisées + texte parlé. Dédup auto garantie
 * par index partiel voice_briefings_auto_dedup — un seul trigger='auto'
 * par kind et par jour, même en course. */

export const voiceBriefings = pgTable(
  "voice_briefings",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => kernelTenants.id, { onDelete: "cascade" }),
    principalId: uuid("principal_id").notNull(),
    kind: varchar("kind", { length: 20 }).notNull(),
    localDate: date("local_date").notNull(),
    triggerKind: varchar("trigger_kind", { length: 20 }).notNull(),
    version: integer("version").default(1).notNull(),
    status: varchar("status", { length: 20 }).default("generating").notNull(),
    facts: jsonb("facts").$type<Record<string, unknown>>().notNull().default({}),
    sections: jsonb("sections").$type<unknown[]>().notNull().default([]),
    spoken: text("spoken").notNull().default(""),
    model: varchar("model", { length: 120 }).notNull().default(""),
    sources: jsonb("sources").$type<unknown[]>().notNull().default([]),
    error: varchar("error", { length: 500 }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
  },
  (table) => [
    foreignKey({
      name: "voice_briefings_principal_fk",
      columns: [table.tenantId, table.principalId],
      foreignColumns: [kernelPrincipals.tenantId, kernelPrincipals.id],
    }).onDelete("cascade"),
    uniqueIndex("voice_briefings_auto_dedup")
      .on(table.tenantId, table.principalId, table.kind, table.localDate)
      .where(sql`${table.triggerKind} = 'auto'`),
    index("voice_briefings_owner_day").on(table.tenantId, table.principalId, table.kind, table.localDate),
    check("voice_briefings_kind_chk", sql`${table.kind} IN ('briefing','debriefing')`),
    check("voice_briefings_trigger_chk", sql`${table.triggerKind} IN ('auto','manual','routine')`),
    check("voice_briefings_status_chk", sql`${table.status} IN ('generating','ready','failed')`),
    check("voice_briefings_version_chk", sql`${table.version} >= 1`),
  ],
);

export type VoiceBriefingRow = typeof voiceBriefings.$inferSelect;
export type NewVoiceBriefing = typeof voiceBriefings.$inferInsert;
