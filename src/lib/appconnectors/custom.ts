/**
 * Feature 059 phase 3 — connecteurs MCP personnalisés, par tenant.
 *
 * Un tenant peut déclarer SES propres serveurs MCP distants : la validation est
 * stricte (https partout, http UNIQUEMENT sur loopback), le payload est chiffré
 * au repos via `encryptSecret`, et la clé settings est namespacée par tenant
 * (`appconnector.custom.<tenantId>.<id>`) — la table settings étant globale,
 * le préfixe tenant est la barrière d'isolation lue côté serveur.
 *
 * Le jeton éventuel n'est JAMAIS renvoyé au client : la liste rend `hasToken`,
 * la sonde l'utilise en mémoire côté serveur uniquement.
 */
import { nanoid } from "nanoid";
import { and, eq, like } from "drizzle-orm";
import { getDb, isDatabaseConfigured, settings } from "@/lib/db";
import { encryptSecret, decryptSecret, isEncryptionConfigured } from "@/lib/crypto/secrets";

export interface CustomConnectorInput {
  name: string;
  url: string;
  token?: string;
}

export interface StoredCustomConnector {
  id: string;
  name: string;
  url: string;
  hasToken: boolean;
}

const MAX_NAME = 60;
const MAX_TOKEN = 500;
const KEY_PREFIX = "appconnector.custom.";

const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "[::1]", "::1"]);

function isLoopbackHttp(url: URL): boolean {
  return url.protocol === "http:" && LOOPBACK_HOSTS.has(url.hostname);
}

/** Valide la saisie — lève une erreur nommée, jamais de valeur corrigée en silence. */
export function validateCustomConnector(input: CustomConnectorInput): CustomConnectorInput {
  const name = typeof input.name === "string" ? input.name.trim() : "";
  if (!name || name.length > MAX_NAME || /[\x00-\x1f]/.test(name)) {
    throw new Error("nom invalide (1-60 caractères, sans contrôle)");
  }
  let url: URL;
  try {
    url = new URL(typeof input.url === "string" ? input.url.trim() : "");
  } catch {
    throw new Error("url invalide");
  }
  if (url.protocol !== "https:" && !isLoopbackHttp(url)) {
    throw new Error("url refusée : https requis, http toléré uniquement sur loopback");
  }
  if (url.username || url.password) {
    throw new Error("url refusée : identifiants embarqués interdits");
  }
  const token = typeof input.token === "string" && input.token.trim() ? input.token.trim() : undefined;
  if (token && (token.length > MAX_TOKEN || /\s/.test(token))) {
    throw new Error("jeton invalide (pas d'espace, 500 caractères max)");
  }
  return { name, url: url.toString(), token };
}

function tenantPrefix(tenantId: string): string {
  return `${KEY_PREFIX}${tenantId}.`;
}

/** Enregistre un connecteur custom chiffré. Renvoie l'id publique (nanoid). */
export async function saveCustomConnector(tenantId: string, input: CustomConnectorInput): Promise<string> {
  if (!isDatabaseConfigured()) throw new Error("base de données non configurée");
  if (!isEncryptionConfigured()) throw new Error("chiffrement non configuré");
  const v = validateCustomConnector(input);
  const id = nanoid(12);
  const key = `${tenantPrefix(tenantId)}${id}`;
  const stored = await encryptSecret(JSON.stringify({ name: v.name, url: v.url, token: v.token ?? null }));
  await getDb()
    .insert(settings)
    .values({ key, value: stored, isEncrypted: true })
    .onConflictDoUpdate({ target: settings.key, set: { value: stored, isEncrypted: true } });
  return id;
}

/** Liste les connecteurs custom du tenant — jamais le jeton, jamais le payload brut. */
export async function listCustomConnectors(tenantId: string): Promise<StoredCustomConnector[]> {
  if (!isDatabaseConfigured()) return [];
  const rows = await getDb()
    .select({ key: settings.key, value: settings.value, encrypted: settings.isEncrypted })
    .from(settings)
    .where(like(settings.key, `${tenantPrefix(tenantId)}%`));
  const out: StoredCustomConnector[] = [];
  for (const row of rows) {
    try {
      const plain = row.encrypted ? await decryptSecret(row.value) : row.value;
      const parsed = JSON.parse(plain) as { name?: string; url?: string; token?: string | null };
      if (typeof parsed.name !== "string" || typeof parsed.url !== "string") continue;
      out.push({
        id: row.key.slice(tenantPrefix(tenantId).length),
        name: parsed.name,
        url: parsed.url,
        hasToken: typeof parsed.token === "string" && parsed.token.length > 0,
      });
    } catch {
      /* ligne illisible : ignorée, jamais de fuite */
    }
  }
  return out;
}

/** Jeton déchiffré pour la sonde serveur — usage interne, jamais renvoyé. */
export async function customConnectorToken(tenantId: string, id: string): Promise<string | null> {
  if (!isDatabaseConfigured()) return null;
  const rows = await getDb()
    .select({ value: settings.value, encrypted: settings.isEncrypted })
    .from(settings)
    .where(eq(settings.key, `${tenantPrefix(tenantId)}${id}`))
    .limit(1);
  const row = rows[0];
  if (!row) return null;
  try {
    const plain = row.encrypted ? await decryptSecret(row.value) : row.value;
    const parsed = JSON.parse(plain) as { token?: string | null };
    return typeof parsed.token === "string" && parsed.token ? parsed.token : null;
  } catch {
    return null;
  }
}
