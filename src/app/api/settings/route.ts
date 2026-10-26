import { NextRequest, NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { getDb, isDatabaseConfigured, settings } from "@/lib/db";
import { SettingUpdateSchema } from "@/lib/validators";
import { encryptSecret, isEncryptionConfigured } from "@/lib/crypto/secrets";

// Persistance des réglages = opérations Node (DB + chiffrement).
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function dbUnavailable() {
  return NextResponse.json(
    { error: "Base de données non configurée (DATABASE_URL manquant dans .env.local)." },
    { status: 503 },
  );
}

/**
 * GET /api/settings
 * Retourne l'INVENTAIRE des réglages (clé, chiffré?, date) SANS AUCUNE VALEUR.
 * Les secrets chiffrés ne sont jamais renvoyés en clair au navigateur.
 */
export async function GET() {
  if (!isDatabaseConfigured()) return dbUnavailable();
  try {
    const rows = await getDb().select({
      key: settings.key,
      encrypted: settings.isEncrypted,
      updatedAt: settings.updatedAt,
    }).from(settings);
    return NextResponse.json(rows);
  } catch (error) {
    console.error("GET /api/settings error:", error);
    return NextResponse.json({ error: "Lecture des réglages impossible" }, { status: 500 });
  }
}

/**
 * POST /api/settings  { key, value, isEncrypted }
 * upsert ; si isEncrypted=true, la valeur est chiffrée (AES-256-GCM) avant stockage.
 */
export async function POST(req: NextRequest) {
  if (!isDatabaseConfigured()) return dbUnavailable();

  const parsed = SettingUpdateSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.format() }, { status: 400 });
  }
  const { key, value, isEncrypted } = parsed.data;

  if (isEncrypted && !isEncryptionConfigured()) {
    return NextResponse.json(
      { error: "Chiffrement impossible : ENCRYPTION_KEY absent de .env.local." },
      { status: 500 },
    );
  }

  let stored: string;
  try {
    stored = isEncrypted ? await encryptSecret(value) : value;
  } catch (error) {
    console.error("POST /api/settings chiffrement error:", error);
    return NextResponse.json({ error: "Échec de chiffrement de la valeur" }, { status: 500 });
  }

  try {
    await getDb()
      .insert(settings)
      .values({ key, value: stored, isEncrypted })
      .onConflictDoUpdate({
        target: settings.key,
        set: { value: stored, isEncrypted, updatedAt: new Date() },
      });
    return NextResponse.json({ ok: true, key, encrypted: isEncrypted });
  } catch (error) {
    console.error("POST /api/settings write error:", error);
    return NextResponse.json({ error: "Écriture du réglage impossible" }, { status: 500 });
  }
}

/** DELETE /api/settings?key=NAME */
export async function DELETE(req: NextRequest) {
  if (!isDatabaseConfigured()) return dbUnavailable();
  const key = new URL(req.url).searchParams.get("key");
  if (!key) return NextResponse.json({ error: "Paramètre 'key' requis" }, { status: 400 });

  try {
    await getDb().delete(settings).where(eq(settings.key, key));
    return NextResponse.json({ ok: true, deleted: key });
  } catch (error) {
    console.error("DELETE /api/settings error:", error);
    return NextResponse.json({ error: "Suppression impossible" }, { status: 500 });
  }
}
