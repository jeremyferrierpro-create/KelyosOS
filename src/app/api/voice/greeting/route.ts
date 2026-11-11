import { NextRequest, NextResponse } from "next/server";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * Greeting personnalise au lancement de Kelyos : nom, date, mails, etat systeme.
 * Repli local si pas de session (premier tenant en base).
 */
export async function GET(req: NextRequest) {
  const store = (await import("@/lib/kernel/store")).defaultStore();
  let userName = "ami";
  let tenantId: string | null = null;

  // Auth (avec repli local)
  try {
    const { resolveAuth } = await import("@/lib/kernel/auth");
    const { sessionBearer } = await import("@/lib/kernel/cookies");
    const auth = await resolveAuth(sessionBearer(req), store!);
    userName = auth.principal.label || userName;
    tenantId = auth.tenant.id;
  } catch {
    try {
      const { getDb } = await import("@/lib/db");
      const { kernelTenants, kernelPrincipals } = await import("@/lib/db/schema");
      const { asc, eq } = await import("drizzle-orm");
      const db = getDb();
      const tenants = await db.select().from(kernelTenants).orderBy(asc(kernelTenants.createdAt)).limit(1);
      if (tenants[0]) {
        tenantId = tenants[0].id;
        const principals = await db.select().from(kernelPrincipals).where(eq(kernelPrincipals.tenantId, tenants[0].id)).limit(1);
        if (principals[0]) userName = principals[0].label || userName;
      }
    } catch { /* fallback "ami" */ }
  }

  // Date
  const now = new Date();
  const dateStr = now.toLocaleDateString("fr-FR", { weekday: "long", day: "numeric", month: "long", year: "numeric" });

  // Mails (compte approximatif via la file)
  let mailCount = 0;
  if (tenantId) {
    try {
      const { listMessages } = await import("@/lib/mail/repository");
      const list = await listMessages({ tenantId, limit: 50, now, env: process.env });
      mailCount = (list as { count?: number })?.count ?? (Array.isArray(list) ? list.length : 0);
    } catch { mailCount = 0; }
  }

  // System status
  let systemStatus = "operationnel";
  try {
    const { getDb } = await import("@/lib/db");
    const db = getDb();
    await db.execute((await import("drizzle-orm")).sql`SELECT 1`);
  } catch {
    systemStatus = "degrade";
  }

  const greeting =
    `Bonjour ${userName} ! Nous sommes le ${dateStr}. ` +
    (mailCount > 0
      ? `Tu as ${mailCount} message${mailCount > 1 ? "s" : ""} en attente. Veux-tu que je les lise ? `
      : "Aucun nouveau message. ") +
    `Le systeme est ${systemStatus}. Que puis-je faire pour toi ?`;

  return NextResponse.json({ text: greeting, userName, date: dateStr, mailCount, systemStatus });
}
