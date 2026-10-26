/**
 * Chiffrement des secrets côté serveur (AC 6). AES-256-GCM via WebCrypto
 * (globalThis.crypto.subtle), donc compatible BOTH edge et nodejs runtimes.
 *
 * La clé maître est lue dans ENCRYPTION_KEY (32 octets, hex ou base64). Elle ne
 * doit JAMAIS être la clé API elle-même. Les blobs chiffrés sont stockés dans la
 * table `settings` sous la forme  v1.<iv_b64>.<ct_b64>  (ct inclut le tag GCM).
 *
 * Clé de format : 12 octets d'IV aléatoire par secret (jamais réutilisée).
 */

const ALG = "AES-GCM";
const IV_LEN = 12;
const TAG_LEN = 128; // bits

/* ─────────────── encodages portables (btoa/atob globals) ─────────────── */

function bytesToB64(bytes: Uint8Array): string {
  let bin = "";
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin);
}

function b64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function hexToBytes(hex: string): Uint8Array {
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return out;
}

/** Normalise ENCRYPTION_KEY (hex 64 ou base64) en 32 octets ; null si absent. */
function masterKeyBytes(): Uint8Array | null {
  const raw = process.env.ENCRYPTION_KEY?.trim();
  if (!raw) return null;
  const bytes = /^[0-9a-fA-F]{64}$/.test(raw) ? hexToBytes(raw) : b64ToBytes(raw);
  if (bytes.length !== 32) {
    throw new Error("ENCRYPTION_KEY invalide : attendre 32 octets (hex 64 caractères ou base64).");
  }
  return bytes;
}

export function isEncryptionConfigured(): boolean {
  try {
    return masterKeyBytes() !== null;
  } catch {
    return false;
  }
}

async function importKey(usage: "encrypt" | "decrypt"): Promise<CryptoKey> {
  const bytes = masterKeyBytes();
  if (!bytes) throw new Error("ENCRYPTION_KEY manquant : impossible de chiffrer/déchiffrer.");
  return crypto.subtle.importKey("raw", bytes as unknown as ArrayBuffer, ALG, false, [usage]);
}

/** Chiffre un secret en texte clair → blob `v1.<iv>.<ct>` (base64). */
export async function encryptSecret(plaintext: string): Promise<string> {
  const key = await importKey("encrypt");
  const iv = crypto.getRandomValues(new Uint8Array(IV_LEN));
  const ct = await crypto.subtle.encrypt(
    { name: ALG, iv, tagLength: TAG_LEN },
    key,
    new TextEncoder().encode(plaintext),
  );
  return `v1.${bytesToB64(iv)}.${bytesToB64(new Uint8Array(ct))}`;
}

/** Déchiffre un blob `v1.<iv>.<ct>` → texte clair. */
export async function decryptSecret(blob: string): Promise<string> {
  const parts = blob.split(".");
  if (parts.length !== 3 || parts[0] !== "v1") {
    throw new Error("Blob secret invalide (format attendu : v1.<iv>.<ct>).");
  }
  const key = await importKey("decrypt");
  const pt = await crypto.subtle.decrypt(
    { name: ALG, iv: b64ToBytes(parts[1]) as unknown as BufferSource, tagLength: TAG_LEN },
    key,
    b64ToBytes(parts[2]) as unknown as ArrayBuffer,
  );
  return new TextDecoder().decode(pt);
}

/** Affichage masqué (derniers 4 caractères) — ne révèle jamais le secret complet. */
export function maskSecret(plaintext: string): string {
  if (plaintext.length <= 4) return "••••";
  return `••••${plaintext.slice(-4)}`;
}

/** Clé `settings` canonique pour la clé API d'un provider. */
export const apiKeySettingKey = (provider: "openai" | "anthropic"): string => `secret.apikey.${provider}`;
