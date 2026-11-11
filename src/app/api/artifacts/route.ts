import { NextRequest } from "next/server";
import crypto from "node:crypto";
import { baseContext, runGuarded } from "@/lib/kernel/http";
import { requireScope, resolveAuth } from "@/lib/kernel/auth";
import { defaultStore } from "@/lib/kernel/store";
import { assertTrustedOrigin, sessionBearer } from "@/lib/kernel/cookies";
import { mustParse, PaginationSchema, paramsToObject } from "@/lib/kernel/contracts";
import { KernelError } from "@/lib/kernel/errors";
import { SCOPE } from "@/lib/kernel/types";
import { ArtifactSaveSchema } from "@/lib/validators";
import {
  artifactInTenant,
  deleteArtifact,
  listArtifacts,
  missionInTenant,
  saveArtifact,
  type ArtifactMetadata,
} from "@/lib/persistence/artifact-repository";
import { projectInTenant } from "@/lib/persistence/mission-repository";
import { deleteObject, isS3Configured, putObject, type BucketCategory } from "@/lib/storage/s3";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Au-delà de cette taille, l'artefact est aussi téléversé dans Neon S3 Storage
// (base d'objets). La colonne `content` reste la source de vérité ;
// `metadata.storageKey`/`storageUrl`/`storageBucket` pointent vers l'objet binaire.
const LARGE_ARTIFACT_BYTES = 64 * 1024;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Route chaque type d'artefact vers le bucket Neon qui convient.
function categoryForType(type: string): BucketCategory {
  switch (type) {
    case "code":
    case "test":
      return "assets";
    case "data":
      return "exports";
    case "spec":
    case "doc":
    case "design":
    case "dwwm_deliverable":
    // 030 T016 — une source d'atelier est du texte relisible par l'humain, pas un binaire :
    // `documents`, et pas le `default`. 032 T016 — même raison pour `maquette` (FR-017).
    case "diagram":
    case "schema_model":
    case "maquette":
      return "documents";
    default:
      return "assets";
  }
}

/**
 * /api/artifacts — persistance des artefacts GOUVERNÉE (feature 015).
 *
 *  GET    → artefacts du tenant, filtrables par mission ou espace (scope `mission:read`)
 *  POST   → enregistre un artefact dans ce tenant             (scope `mission:write`)
 *  DELETE → supprime un artefact de ce tenant                 (scope `mission:write`)
 *
 * Un artefact est la production d'une mission : il est donc régi par les portées
 * `mission:*` plutôt que par un vocabulaire de portées inventé pour l'occasion.
 *
 * Ce qui change par rapport à la route précédente : session obligatoire, portée
 * décidée en base, tenant jamais lu depuis la requête (il est le premier argument du
 * dépôt), garde d'origine sur les écritures, enveloppe gouvernée. Les liens
 * `projectId` / `missionId` sont VÉRIFIÉS dans le tenant avant écriture : un tenant ne
 * peut pas rattacher son artefact à l'espace ou à la mission d'un autre.
 */
export async function GET(req: NextRequest) {
  const ctx = baseContext(req);
  return runGuarded(ctx, async (c) => {
    const auth = await resolveAuth(sessionBearer(req), defaultStore());
    requireScope(auth.principal, SCOPE.missionRead);
    c.auth = auth;

    const { limit } = mustParse(PaginationSchema, paramsToObject(req.nextUrl.searchParams));
    const missionId = req.nextUrl.searchParams.get("missionId");
    const projectId = req.nextUrl.searchParams.get("projectId");
    if (missionId !== null && !UUID_RE.test(missionId)) {
      throw KernelError.invalidInput("Identifiant de mission invalide.");
    }
    if (projectId !== null && !UUID_RE.test(projectId)) {
      throw KernelError.invalidInput("Identifiant d'espace invalide.");
    }

    const rows = await listArtifacts(auth.tenant.id, {
      limit,
      missionId: missionId ?? undefined,
      kernelProjectId: projectId ?? undefined,
    });
    return { count: rows.length, artifacts: rows };
  });
}

export async function POST(req: NextRequest) {
  const ctx = baseContext(req);
  return runGuarded(ctx, async (c) => {
    assertTrustedOrigin(req);
    const auth = await resolveAuth(sessionBearer(req), defaultStore());
    requireScope(auth.principal, SCOPE.missionWrite);
    c.auth = auth;

    let body: unknown;
    try {
      body = await req.json();
    } catch {
      throw KernelError.invalidInput("Corps JSON invalide.");
    }
    const input = mustParse(ArtifactSaveSchema, body);
    const tenantId = auth.tenant.id;

    let kernelProjectId: string | null = null;
    if (input.projectId) {
      if (!(await projectInTenant(tenantId, input.projectId))) {
        throw KernelError.notFound("Espace introuvable.");
      }
      kernelProjectId = input.projectId;
    }
    if (input.missionId && !(await missionInTenant(tenantId, input.missionId))) {
      throw KernelError.notFound("Mission introuvable.");
    }
    if (input.id && (await artifactInTenant(tenantId, input.id))) {
      throw KernelError.conflict("Un artefact porte déjà cet identifiant.");
    }

    // Miroir objet : téléverser les gros artefacts dans Neon S3 Storage (best-effort).
    let enrichedMeta = (input.metadata ?? null) as ArtifactMetadata | null;
    const byteLength = Buffer.byteLength(input.content, "utf8");
    if (isS3Configured() && byteLength > LARGE_ARTIFACT_BYTES) {
      try {
        const category = categoryForType(input.type);
        const safeName = (input.filePath || `${input.type}.md`).replace(/[^\w.\-/]+/g, "_");
        const up = await putObject(
          `artifacts/${crypto.randomUUID()}-${safeName}`,
          input.content,
          "text/markdown",
          category,
        );
        enrichedMeta = {
          ...(enrichedMeta ?? {}),
          storageKey: up.key,
          storageUrl: up.url,
          storageBucket: up.bucket,
        };
      } catch (err) {
        console.warn("Miroir S3 de l'artefact non critique:", err);
      }
    }

    const artifact = await saveArtifact(tenantId, input, kernelProjectId, enrichedMeta);
    return { artifact };
  });
}

export async function DELETE(req: NextRequest) {
  const ctx = baseContext(req);
  return runGuarded(ctx, async (c) => {
    assertTrustedOrigin(req);
    const auth = await resolveAuth(sessionBearer(req), defaultStore());
    requireScope(auth.principal, SCOPE.missionWrite);
    c.auth = auth;

    const raw = req.nextUrl.searchParams.get("id");
    if (!raw) throw KernelError.invalidInput("Paramètre 'id' requis.");
    if (!UUID_RE.test(raw)) throw KernelError.invalidInput("Identifiant d'artefact invalide.");

    const removed = await deleteArtifact(auth.tenant.id, raw);
    // `null` couvre indistinctement « inexistant » et « appartient à un autre tenant ».
    if (!removed) throw KernelError.notFound("Artefact introuvable.");

    // Purge best-effort de l'objet S3 miroir (après la suppression en base).
    if (isS3Configured() && removed.storageKey) {
      try {
        await deleteObject(removed.storageKey, removed.storageBucket);
      } catch (err) {
        console.warn("Purge S3 de l'artefact non critique:", err);
      }
    }

    return { deleted: removed.id, s3Purged: Boolean(removed.storageKey) };
  });
}
