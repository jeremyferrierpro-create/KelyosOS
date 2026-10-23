import { NextRequest, NextResponse } from "next/server";
import { getDb, isDatabaseConfigured, missions } from "@/lib/db";
import { MissionCreateSchema } from "@/lib/validators";
import { desc, eq } from "drizzle-orm";

export async function GET(req: NextRequest) {
  if (!isDatabaseConfigured()) {
    return NextResponse.json(
      { error: "Base de données Neon non configurée. Définissez DATABASE_URL dans .env.local." },
      { status: 503 }
    );
  }

  try {
    const { searchParams } = new URL(req.url);
    const projectId = searchParams.get("projectId");

    const db = getDb();
    let query = db.select().from(missions).orderBy(desc(missions.createdAt)).limit(50);
    if (projectId) {
      // @ts-expect-error Drizzle where clause
      query = query.where(eq(missions.projectId, projectId));
    }

    const list = await query;
    return NextResponse.json(list);
  } catch (error) {
    console.error("GET /api/missions error:", error);
    return NextResponse.json({ error: "Erreur lors de la récupération des missions" }, { status: 500 });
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
    const parsed = MissionCreateSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.format() }, { status: 400 });
    }

    const { projectId, title, goal, plan, status, currentAgent } = parsed.data;

    const db = getDb();
    const [created] = await db
      .insert(missions)
      .values({
        projectId: projectId ?? null,
        title,
        goal,
        plan,
        status,
        currentAgent,
        startedAt: new Date(),
      })
      .returning();

    return NextResponse.json(created, { status: 201 });
  } catch (error) {
    console.error("POST /api/missions error:", error);
    return NextResponse.json({ error: "Erreur lors de la création de la mission" }, { status: 500 });
  }
}
