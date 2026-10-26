import { NextRequest, NextResponse } from "next/server";
import { getDb, isDatabaseConfigured, artifacts } from "@/lib/db";
import { ArtifactSaveSchema } from "@/lib/validators";
import { desc, eq } from "drizzle-orm";
import crypto from "node:crypto";
import { isS3Configured, putObject, deleteObject, type BucketCategory } from "@/lib/storage/s3";

export const runtime = "nodejs";

// Au-delà de cette taille, l'artefact est aussi téléversé dans Neon S3 Storage
// (base d'objets). La colonne `content` Neon reste la source de vérité ;
// `metadata.storageKey`/`storageUrl`/`storageBucket` pointent vers l'objet binaire.
const LARGE_ARTIFACT_BYTES = 64 * 1024;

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
      return "documents";
    default:
      return "assets";
  }
}

export async function GET(req: NextRequest) {
  if (!isDatabaseConfigured()) {
    return NextResponse.json(
      { error: "Base de données Neon non configurée. Définissez DATABASE_URL dans .env.local." },
      { status: 503 }
    );
  }

  try {
    const { searchParams } = new URL(req.url);
    const missionId = searchParams.get("missionId");
    const projectId = searchParams.get("projectId");

    const db = getDb();
    let query = db.select().from(artifacts).orderBy(desc(artifacts.createdAt)).limit(100);

    if (missionId) {
      // @ts-expect-error Drizzle filter
      query = query.where(eq(artifacts.missionId, missionId));
    } else if (projectId) {
      // @ts-expect-error Drizzle filter
      query = query.where(eq(artifacts.projectId, projectId));
    }

    const list = await query;
    return NextResponse.json(list);
  } catch (error) {
    console.error("GET /api/artifacts error:", error);
    return NextResponse.json({ error: "Erreur lors de la récupération des artefacts" }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  if (!isDatabaseConfigured()) {
    return NextResponse.json(
      { error: "Base de données Neon non configurée. Définissez DATABASE_URL dans .env.local." },
      { status: 503 }
    );
  }

  try {
    const body = await req.json();
    const parsed = ArtifactSaveSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.format() }, { status: 400 });
    }

    const { id, projectId, missionId, title, type, filePath, content, version, metadata } = parsed.data;

    // Calcul systématique du checksum SHA-256 pour vérifier l'intégrité
    const checksum = crypto.createHash("sha256").update(content, "utf8").digest("hex");

    // Miroir objet : téléverser les gros artefacts dans Neon S3 Storage (best-effort).
    let enrichedMeta = metadata;
    const byteLength = Buffer.byteLength(content, "utf8");
    if (isS3Configured() && byteLength > LARGE_ARTIFACT_BYTES) {
      try {
        const category = categoryForType(type);
        const safeName = (filePath || `${type}.md`).replace(/[^\w.\-/]+/g, "_");
        const up = await putObject(
          `artifacts/${crypto.randomUUID()}-${safeName}`,
          content,
          "text/markdown",
          category,
        );
        enrichedMeta = { ...(metadata ?? {}), storageKey: up.key, storageUrl: up.url, storageBucket: up.bucket };
      } catch (err) {
        console.warn("Miroir S3 de l'artefact non critique:", err);
      }
    }

    const db = getDb();

    // Insertion ou mise à jour
    const [saved] = await db
      .insert(artifacts)
      .values({
        id: id ?? undefined,
        projectId: projectId ?? null,
        missionId: missionId ?? null,
        title,
        type,
        filePath: filePath ?? null,
        content,
        version,
        checksum,
        metadata: enrichedMeta,
      })
      .returning();

    return NextResponse.json(saved, { status: 201 });
  } catch (error) {
    console.error("POST /api/artifacts error:", error);
    return NextResponse.json({ error: "Erreur lors de la sauvegarde de l'artefact" }, { status: 500 });
  }
}

/**
 * DELETE /api/artifacts?id=<uuid> — supprime un artefact et, s'il existe, son
 * miroir dans Neon S3 Storage (metadata.storageKey/storageBucket).
 */
export async function DELETE(req: NextRequest) {
  if (!isDatabaseConfigured()) {
    return NextResponse.json(
      { error: "Base de données Neon non configurée. Définissez DATABASE_URL dans .env.local." },
      { status: 503 }
    );
  }

  const id = new URL(req.url).searchParams.get("id");
  if (!id) return NextResponse.json({ error: "Paramètre 'id' requis" }, { status: 400 });

  try {
    const db = getDb();
    const [row] = await db.select().from(artifacts).where(eq(artifacts.id, id)).limit(1);
    if (!row) return NextResponse.json({ error: "Artefact introuvable" }, { status: 404 });

    // Purge best-effort de l'objet S3 miroir (ne bloque pas la suppression DB).
    const meta = (row.metadata ?? {}) as { storageKey?: string; storageBucket?: string };
    if (isS3Configured() && meta.storageKey) {
      try {
        await deleteObject(meta.storageKey, meta.storageBucket);
      } catch (err) {
        console.warn("Purge S3 de l'artefact non critique:", err);
      }
    }

    await db.delete(artifacts).where(eq(artifacts.id, id));
    return NextResponse.json({ ok: true, deleted: row.id, s3Purged: Boolean(meta.storageKey) });
  } catch (error) {
    console.error("DELETE /api/artifacts error:", error);
    return NextResponse.json({ error: "Suppression de l'artefact impossible" }, { status: 500 });
  }
}
