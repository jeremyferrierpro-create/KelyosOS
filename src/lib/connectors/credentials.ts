/**
 * Feature 025 — lecture des credentials serveur (serveur-only, jamais appelé du navigateur).
 *
 * T005 : `readCredential(keyName)` → valeur ou { missing } ; `resolveServerApiKey(provider)`
 * **déplacé** depuis `/api/chat` (même comportement : table `settings`, blob chiffré AES‑256‑GCM,
 * `decryptSecret`). Priorité mesurée, identique à l'originel : environnement d'abord, settings
 * chiffrés ensuite. Une erreur de déchiffrement est un `missing`, jamais un plantage ni un secret.
 */
import { eq } from "drizzle-orm";
import { getDb, isDatabaseConfigured, settings } from "@/lib/db";
import { apiKeySettingKey, decryptSecret } from "@/lib/crypto/secrets";

export type CredentialResult =
  | { ok: true; value: string }
  | { ok: false; missing: string };

/** Providers dont la clé peut être stockée chiffrée dans `settings` (seuls clés serveur à ce jour). */
const SECRET_BACKED_KEYS: Record<string, "openai" | "anthropic"> = {
  OPENAI_API_KEY: "openai",
  ANTHROPIC_API_KEY: "anthropic",
};

/**
 * Lit une credential : `process.env[keyName]` d'abord, puis — pour les clés serveur
 * connues — la ligne `settings` chiffrée. Ne rend jamais plus que le nom en cas d'absence.
 */
export async function readCredential(keyName: string): Promise<CredentialResult> {
  const envValue = process.env[keyName];
  if (envValue) {
    return { ok: true, value: envValue };
  }

  const provider = SECRET_BACKED_KEYS[keyName];
  if (provider) {
    const value = await resolveServerApiKey(provider);
    if (value) {
      return { ok: true, value };
    }
  }

  return { ok: false, missing: keyName };
}

/**
 * Clé API stockée chiffrée côté serveur (AC 6) ; null si absente/indisponible.
 * Déplacé depuis `/api/chat` — comportement strictement identique, vérifié champ à champ.
 */
export async function resolveServerApiKey(provider: "openai" | "anthropic"): Promise<string | null> {
  if (!isDatabaseConfigured()) return null;
  try {
    const rows = await getDb()
      .select({ value: settings.value, encrypted: settings.isEncrypted })
      .from(settings)
      .where(eq(settings.key, apiKeySettingKey(provider)))
      .limit(1);
    const row = rows[0];
    if (!row) return null;
    return row.encrypted ? await decryptSecret(row.value) : row.value;
  } catch (e) {
    console.warn("resolveServerApiKey:", e);
    return null;
  }
}
