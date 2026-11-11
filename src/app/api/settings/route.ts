/**
 * /api/settings — inventaire et pose de secrets serveur, DÉSORMAIS GOUVERNÉS (feature 046).
 *
 * CE QUI ÉTAIT MESURÉ, ET CE QUE CETTE ROUTE FAIT MAINTENANT. Les trois méthodes
 * répondaient **sans session ni portée** : `POST` chiffrait puis upsertait **n'importe
 * quelle** clé d'une table **globale** (`schema.ts` L165–173, PK `key`, **aucune** colonne
 * `tenant_id`), et la clé `secret.apikey.openai` est **consommée** par `/api/chat` via
 * `resolveServerApiKey` (`connectors/credentials.ts` L48–58). Un visiteur pouvait donc
 * déplacer le trafic API de l'entreprise. La chaîne de dommage est coupée à sa première
 * étape, par trois bornes cumulatives et non redondantes :
 *   - **session** (`sessionBearer` → `resolveAuth`, fail-closed) → 401 ;
 *   - **portée** : `settings:read` pour l'inventaire, `settings:write` pour poser/retraiter
 *     (lire n'est pas écrire, décision D-1) → 403 nommant la portée ;
 *   - **fenêtre de clés** : seules `secret.apikey.openai|anthropic` sont escrivables, refus
 *     **nommé** et sans effet en base (décision D-2, module pur `settings/write-keys`).
 *
 * Deux choses ne sortent plus : la **valeur** (ni même un début — l'inventaire rend
 * `key`/`encrypted`/`updatedAt` comme avant) et le **message technique brut** (`parsed
 * .error.format()` tel quel en L47), remplacé par l'enveloppe gouvernée et ses champs
 * fautifs nommés. La garde est **antérieure** au test de disponibilité base : un
 * environnement dégradé n'a jamais ouvert une porte.
 *
 * Limite dite, pas masquée : `settings` reste **globale**. Un porteur de `settings:write`
 * écrit pour tous les locataires ; le cloisonner demande une colonne donc une **migration**,
 * hors du budget de D-FK-02 (spec, limite n° 1).
 */
import { NextRequest } from "next/server";
import { eq } from "drizzle-orm";
import { getDb, isDatabaseConfigured, settings } from "@/lib/db";
import { SettingUpdateSchema } from "@/lib/validators";
import { encryptSecret, isEncryptionConfigured } from "@/lib/crypto/secrets";
import { baseContext, runGuarded } from "@/lib/kernel/http";
import { resolveAuth, requireScope } from "@/lib/kernel/auth";
import { defaultStore } from "@/lib/kernel/store";
import { assertTrustedOrigin, sessionBearer } from "@/lib/kernel/cookies";
import { mustParse } from "@/lib/kernel/contracts";
import { KernelError } from "@/lib/kernel/errors";
import { SCOPE } from "@/lib/kernel/types";
import { assessDeleteKey, assessWriteKey, type WriteKeyDecision } from "@/lib/settings/write-keys";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Refus nommé de la fenêtre → 422 + code machine, AVANT chiffrement et avant tout SQL. */
function refuseWindow(d: Extract<WriteKeyDecision, { ok: false }>): never {
  throw KernelError.unprocessable(d.message, { key: d.key, code: d.code });
}

/**
 * GET /api/settings — INVENTAIRE (`key`, `encrypted`, `updatedAt`), **jamais** de valeur.
 * Sans `settings:read`, un porteur authentifié ne peut ni dénombrer les clés ni les lire.
 */
export async function GET(req: NextRequest) {
  const ctx = baseContext(req);
  return runGuarded(ctx, async (c) => {
    const auth = await resolveAuth(sessionBearer(req), defaultStore());
    requireScope(auth.principal, SCOPE.settingsRead);
    c.auth = auth;

    if (!isDatabaseConfigured()) {
      throw KernelError.unavailable("Réglages indisponibles : DATABASE_URL absent de la configuration serveur.");
    }
    try {
      return await getDb()
        .select({ key: settings.key, encrypted: settings.isEncrypted, updatedAt: settings.updatedAt })
        .from(settings);
    } catch (error) {
      console.error("GET /api/settings error:", error);
      throw new KernelError("internal", "Lecture des réglages impossible.");
    }
  });
}

/**
 * POST /api/settings { key, value, isEncrypted } — upsert chiffré, sous `settings:write`
 * **et** dans la fenêtre de clés. Le chiffrement n'est pas une option du client : une pose
 * en clair sur une clé `secret.*` est refusée.
 */
export async function POST(req: NextRequest) {
  const ctx = baseContext(req);
  return runGuarded(ctx, async (c) => {
    assertTrustedOrigin(req);
    const auth = await resolveAuth(sessionBearer(req), defaultStore());
    requireScope(auth.principal, SCOPE.settingsWrite);
    c.auth = auth;

    let body: unknown;
    try {
      body = await req.json();
    } catch {
      throw KernelError.invalidInput("Corps JSON invalide.");
    }
    const { key, value, isEncrypted } = mustParse(SettingUpdateSchema, body);

    const window = assessWriteKey(key, isEncrypted);
    if (!window.ok) refuseWindow(window);

    if (!isEncryptionConfigured()) {
      throw KernelError.unavailable("Chiffrement indisponible : ENCRYPTION_KEY absent de la configuration serveur.");
    }
    let stored: string;
    try {
      stored = await encryptSecret(value);
    } catch (error) {
      console.error("POST /api/settings chiffrement error:", error);
      throw new KernelError("internal", "Échec de chiffrement de la valeur.");
    }

    if (!isDatabaseConfigured()) {
      throw KernelError.unavailable("Réglages indisponibles : DATABASE_URL absent de la configuration serveur.");
    }
    try {
      await getDb()
        .insert(settings)
        .values({ key, value: stored, isEncrypted })
        .onConflictDoUpdate({
          target: settings.key,
          set: { value: stored, isEncrypted, updatedAt: new Date() },
        });
    } catch (error) {
      console.error("POST /api/settings write error:", error);
      throw new KernelError("internal", "Écriture du réglage impossible.");
    }
    // La réponse nomme la clé et dit si elle est chiffrée — JAMAIS la valeur ni une empreinte.
    return { ok: true, key, encrypted: isEncrypted };
  });
}

/** DELETE /api/settings?key=NAME — retrait, sous `settings:write` et dans la fenêtre. */
export async function DELETE(req: NextRequest) {
  const ctx = baseContext(req);
  return runGuarded(ctx, async (c) => {
    assertTrustedOrigin(req);
    const auth = await resolveAuth(sessionBearer(req), defaultStore());
    requireScope(auth.principal, SCOPE.settingsWrite);
    c.auth = auth;

    const key = req.nextUrl.searchParams.get("key");
    if (!key) throw KernelError.invalidInput("Paramètre « key » requis.", { parameter: "key" });

    const window = assessDeleteKey(key);
    if (!window.ok) refuseWindow(window);

    if (!isDatabaseConfigured()) {
      throw KernelError.unavailable("Réglages indisponibles : DATABASE_URL absent de la configuration serveur.");
    }
    try {
      await getDb().delete(settings).where(eq(settings.key, key));
    } catch (error) {
      console.error("DELETE /api/settings error:", error);
      throw new KernelError("internal", "Suppression du réglage impossible.");
    }
    return { ok: true, deleted: key };
  });
}
