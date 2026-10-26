import { NextRequest, NextResponse } from "next/server";
import { getDb, isDatabaseConfigured, projects } from "@/lib/db";
import { ProjectCreateSchema } from "@/lib/validators";
import { desc, eq } from "drizzle-orm";

export async function GET(req: NextRequest) {
  if (!isDatabaseConfigured()) {
    return NextResponse.json(
      { error: "Base de données Neon non configurée. Définissez DATABASE_URL dans .env.local." },
      { status: 503 }
    );
  }

  try {
    const db = getDb();
    const list = await db.select().from(projects).orderBy(desc(projects.createdAt)).limit(50);
    return NextResponse.json(list);
  } catch (error) {
    console.error("GET /api/projects error:", error);
    return NextResponse.json({ error: "Erreur lors de la récupération des projets" }, { status: 500 });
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
    const parsed = ProjectCreateSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.format() }, { status: 400 });
    }

    const { name, description, clientName, status, metadata } = parsed.data;
    const slug = parsed.data.slug || name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, "");

    const db = getDb();
    const [created] = await db
      .insert(projects)
      .values({
        name,
        slug,
        description,
        clientName,
        status,
        metadata,
      })
      .returning();

    return NextResponse.json(created, { status: 201 });
  } catch (error) {
    console.error("POST /api/projects error:", error);
    return NextResponse.json({ error: "Erreur lors de la création du projet" }, { status: 500 });
  }
}

/**
 * DELETE /api/projects?id=<uuid> — supprime un projet.
 * Les artefacts/missions rattachés sont supprimés en cascade (FK onDelete: cascade).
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
    const [deleted] = await getDb().delete(projects).where(eq(projects.id, id)).returning({ id: projects.id });
    if (!deleted) return NextResponse.json({ error: "Projet introuvable" }, { status: 404 });
    return NextResponse.json({ ok: true, deleted: deleted.id });
  } catch (error) {
    console.error("DELETE /api/projects error:", error);
    return NextResponse.json({ error: "Suppression du projet impossible" }, { status: 500 });
  }
}
