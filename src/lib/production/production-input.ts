/**
 * Feature 019 — contrats d'entrée de la production (module PUR, sans I/O).
 *
 * Comme en ERP, ce fichier ne décide qu'une chose : ce qu'un client a le DROIT de proposer.
 * Sa forme est plus parlante que ce qu'il contient — trois clés sont **absentes par
 * construction** :
 *
 *   - `tenantId`  : le tenant vient de la session résolue, et le dépôt l'impose comme premier
 *                   argument ; `mustParse` supprime l'inconnu, une clé envoyée n'a donc aucun
 *                   chemin de lecture ;
 *   - `projectId` : il est porté par le SEGMENT D'URL (`/api/production/projects/[id]/…`),
 *                   vérifié dans le tenant par le dépôt. Dans le corps, il serait une seconde
 *                   source de vérité contredisant l'URL ;
 *   - `progress` / `percent` / `cumulativeMinutes` — FR-004 et FR-003 : un avancement et un
 *                   cumul ne se déclarent pas, ils se **dérivent** (`progress.ts`, `time.ts`).
 *
 * Deuxième absence, la plus structurante : `state` n'existe PAS dans le contrat de CRÉATION.
 * Tout livrable naît `todo` ; un changement d'état passe par `PATCH`, où le dépôt juge la
 * transition sur la valeur réellement en base (`canTransitionDeliverable`). Laisser l'état à
 * la création serait permettre de naître `done`, ce qui viderait le cycle de vie de son sens.
 *
 * Les bornes ne sont pas recopiées ici : elles viennent de `states.ts` (liste des états) et
 * de `time.ts` (minutes). Une borne écrite à deux endroits est une borne qui diverge.
 */
import { z } from "zod";
import { isIsoDate } from "@/lib/crm/pipeline";
import { normalizeOptionalText } from "@/lib/crm/crm-input";
import { DELIVERABLE_STATES } from "./states";
import { MAX_MINUTES_PER_ENTRY, MIN_MINUTES } from "./time";

/** `varchar(200)` + `CHECK (char_length … BETWEEN 1 AND 200)` côté base. */
export const DELIVERABLE_TITLE_MAX = 200;
export const DELIVERABLE_NOTE_MAX = 2000;
/** `prd_time_entries.note` est un `varchar(500)` — borne plus serrée, c'est une ligne de relevé. */
export const TIME_NOTE_MAX = 500;

/** Date `AAAA-MM-JJ` réelle, ou absence de date. Un format toléré n'est pas une date. */
const IsoDateField = z
  .string()
  .refine((v) => isIsoDate(v.trim()), { message: "Date attendue au format AAAA-MM-JJ (jour réel)." })
  .nullable()
  .optional();

/** Identifiant d'artefact (#25) : la validité DU MÊME tenant se juge au dépôt, pas ici. */
const ArtifactIdField = z.string().uuid("Identifiant d'artefact invalide.").nullish();

/**
 * Création d'un livrable. Le titre est la seule obligation : un livrable sans nom n'est pas
 * rattachable à un travail. L'échéance et la preuve de livraison sont facultatives.
 */
export const DeliverableCreateInputSchema = z.object({
  title: z
    .string()
    .trim()
    .min(1, "Le titre du livrable est requis.")
    .max(DELIVERABLE_TITLE_MAX, "Titre de livrable trop long."),
  dueOn: IsoDateField,
  artifactId: ArtifactIdField,
  note: z.string().trim().max(DELIVERABLE_NOTE_MAX, "Note trop longue.").nullish(),
});
export type DeliverableCreateInput = z.infer<typeof DeliverableCreateInputSchema>;

/**
 * Modification. `state` est LA seule voie d'entrée du cycle de vie : le dépôt le confronte à
 * l'état réellement en base et refuse (`409`) ce que la matrice n'autorise pas. Ce contrat ne
 * valide que la FORME de la demande.
 */
export const DeliverableUpdateInputSchema = z
  .object({
    title: z
      .string()
      .trim()
      .min(1, "Le titre du livrable est requis.")
      .max(DELIVERABLE_TITLE_MAX, "Titre de livrable trop long.")
      .optional(),
    dueOn: IsoDateField,
    artifactId: ArtifactIdField,
    note: z.string().trim().max(DELIVERABLE_NOTE_MAX, "Note trop longue.").nullable().optional(),
    state: z.enum(DELIVERABLE_STATES, { message: "État de livrable inconnu." }).optional(),
  })
  .refine((v) => Object.keys(v).length > 0, { message: "Aucun champ à mettre à jour." });
export type DeliverableUpdateInput = z.infer<typeof DeliverableUpdateInputSchema>;

/**
 * Enregistrement d'un temps. `minutesInt` n'accepte qu'un ENTIER dans la borne : un `400` sur
 * `1.5` ou sur `0` vaut mieux qu'un cumul qui ne se reconstitue pas à l'identique. La date de
 * relevé est facultative — elle se prend sur le jour jugé côté dépôt, une seule fois.
 */
export const TimeEntryCreateInputSchema = z.object({
  minutesInt: z
    .number()
    .int("La durée doit être un entier de minutes (1 h 30 → 90).")
    .min(MIN_MINUTES, "Une durée nulle n'est pas un temps relevé.")
    .max(MAX_MINUTES_PER_ENTRY, "Une entrée de temps ne peut pas dépasser une journée (1440 minutes)."),
  loggedOn: IsoDateField,
  deliverableId: z.string().uuid("Identifiant de livrable invalide.").nullish(),
  note: z.string().trim().max(TIME_NOTE_MAX, "Note de relevé trop longue.").nullish(),
});
export type TimeEntryCreateInput = z.infer<typeof TimeEntryCreateInputSchema>;

/**
 * Forme d'écriture INTERNE d'un livrable : ce que le dépôt accepte, après validation du
 * contrat d'entrée. `state` y figure parce qu'il est DÉCIDÉ ici (`todo` à la création), pas
 * parce qu'il serait accepté d'un client.
 */
export interface DeliverableDraft {
  title: string;
  dueOn: string | null;
  artifactId: string | null;
  note: string | null;
  /** `state` n'existe qu'à la sortie du dépôt : la création impose `todo`. */
  state: (typeof DELIVERABLE_STATES)[number];
}

/** Le contrat de création, rendu en écriture interne — les défauts se prennent ICI, une fois. */
export function draftFromCreate(input: DeliverableCreateInput): DeliverableDraft {
  return {
    title: input.title.trim(),
    dueOn: normalizeOptionalText(input.dueOn ?? null),
    artifactId: input.artifactId ?? null,
    note: normalizeOptionalText(input.note ?? null),
    state: "todo",
  };
}
