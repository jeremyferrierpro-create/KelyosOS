import { z } from "zod";

export const ProjectCreateSchema = z.object({
  name: z.string().min(1, "Le nom du projet est requis").max(100),
  slug: z.string().min(1).max(100).optional(),
  description: z.string().optional(),
  clientName: z.string().max(100).optional(),
  status: z.enum(["draft", "in_progress", "paused", "completed"]).default("draft"),
  metadata: z
    .object({
      budget: z.number().optional(),
      deadline: z.string().optional(),
      techStack: z.array(z.string()).optional(),
      dwwmCompetencies: z.array(z.string()).optional(),
    })
    .optional(),
});

export const MissionCreateSchema = z.object({
  projectId: z.string().uuid("ID de projet invalide").optional(),
  title: z.string().min(1, "Le titre de la mission est requis").max(150),
  goal: z.string().min(1, "L'objectif est requis"),
  plan: z
    .object({
      subtasks: z.array(
        z.object({
          id: z.string(),
          agentId: z.string(),
          description: z.string(),
          status: z.enum(["pending", "running", "done", "failed"]).default("pending"),
          output: z.string().optional(),
          dependencies: z.array(z.string()).optional(),
        })
      ),
    })
    .optional(),
  status: z.enum(["pending", "running", "completed", "failed"]).default("pending"),
  currentAgent: z.string().optional(),
});

export const ArtifactSaveSchema = z.object({
  id: z.string().uuid().optional(),
  projectId: z.string().uuid().optional(),
  missionId: z.string().uuid().optional(),
  title: z.string().min(1, "Le titre de l'artefact est requis").max(255),
  // 030 T016 — deux valeurs **additives** (`diagram`, `schema_model`). 032 T016 — une troisième (`maquette`),
  // **additive** elle aussi. La colonne `artifacts.type` est un `varchar(50)` sans `CHECK` (mesuré en base,
  // `log/v8-probe-atelier.log` § « 0 CHECK de type », re-mesuré le 08/11 par `log/v10-probe-maquettage4.log`) :
  // la frontière est donc **ici**, et l'élargir n'exige ni migration ni acte de base.
  // `design` **n'est pas détourné** : il signifie `note` côté client (`persistenceClient.ts:274`).
  type: z
    .enum(["spec", "code", "design", "test", "doc", "dwwm_deliverable", "diagram", "schema_model", "maquette"])
    .default("doc"),
  filePath: z.string().max(255).optional(),
  // CRITIQUE : Interdire le contenu vide pour éliminer le bug P0 d'artefacts tronqués
  content: z.string().min(1, "Le contenu de l'artefact ne peut pas être vide"),
  version: z.number().int().positive().default(1),
  metadata: z
    .object({
      tags: z.array(z.string()).optional(),
      authorAgent: z.string().optional(),
      language: z.string().optional(),
      isVerified: z.boolean().optional(),
      storageKey: z.string().optional(),
      storageUrl: z.string().optional(),
      storageBucket: z.string().optional(),
    })
    .optional(),
});

export const SettingUpdateSchema = z.object({
  key: z.string().min(1).max(100),
  value: z.string(),
  isEncrypted: z.boolean().default(false),
});
