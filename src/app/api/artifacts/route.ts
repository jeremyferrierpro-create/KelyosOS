import { NextRequest, NextResponse } from "next/server";
import { getDb, isDatabaseConfigured, artifacts } from "@/lib/db";
import { ArtifactSaveSchema } from "@/lib/validators";
import { desc, eq } from "drizzle-orm";
import crypto from "node:crypto";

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
        metadata,
      })
      .returning();

    return NextResponse.json(saved, { status: 201 });
  } catch (error) {
    console.error("POST /api/artifacts error:", error);
    return NextResponse.json({ error: "Erreur lors de la sauvegarde de l'artefact" }, { status: 500 });
  }
}
