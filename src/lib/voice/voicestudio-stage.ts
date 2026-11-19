/**
 * KelyOS — staging transitoire des audios VoiceStudio (specs/067 FR-005).
 *
 * Un fichier audio (référence de clone ou consentement) est d'abord
 * DÉPOSÉ ici via `POST /api/voice/voicestudio/stage`, puis la proposition
 * #09 lie `stagingId` + `sha256` : l'apply relit le fichier, REVÉRIFIE
 * le hash et le consomme (suppression). L'audio ne transite JAMAIS dans
 * le JSON d'approbation — seuls son empreinte et son identifiant y sont.
 *
 * Emplacement : `os.tmpdir()/kelyos-vs-stage/` — jamais dans le dépôt,
 * purgé par l'OS ; TTL 2 h avec balayage paresseux à chaque dépôt.
 */
import { createHash, randomUUID } from "node:crypto";
import { mkdir, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

export const STAGE_MAX_BYTES = 4 * 1024 * 1024; // 4 Mio — ~20 s d'audio compressé
export const STAGE_TTL_MS = 2 * 60 * 60 * 1000;
const STAGE_ID_RE = /^[0-9a-f-]{36}$/;
const AUDIO_TYPES = new Set(["audio/wav", "audio/x-wav", "audio/wave", "audio/mpeg", "audio/mp3", "audio/ogg", "audio/mp4", "audio/m4a", "audio/flac", "audio/webm", "application/octet-stream"]);

function stageDir(): string {
  return path.join(tmpdir(), "kelyos-vs-stage");
}

function extFor(contentType: string): string {
  if (contentType.includes("mpeg") || contentType.includes("mp3")) return ".mp3";
  if (contentType.includes("ogg")) return ".ogg";
  if (contentType.includes("mp4") || contentType.includes("m4a")) return ".m4a";
  if (contentType.includes("flac")) return ".flac";
  if (contentType.includes("webm")) return ".webm";
  return ".wav";
}

/** Assainit le content-type déclaré — octet-stream accepté (les navigateurs varient). */
export function sanitizeAudioType(contentType: string): string | null {
  const base = contentType.split(";")[0].trim().toLowerCase();
  return AUDIO_TYPES.has(base) ? base : null;
}

export interface StagedAudio {
  stagingId: string;
  sha256: string;
  bytes: number;
  contentType: string;
}

/** Dépose un audio stagé — retourne null si la taille/type est refusé. */
export async function stageAudio(data: ArrayBuffer, contentType: string): Promise<StagedAudio | null> {
  if (data.byteLength === 0 || data.byteLength > STAGE_MAX_BYTES) return null;
  const type = sanitizeAudioType(contentType);
  if (!type) return null;
  await sweepStale();
  const stagingId = randomUUID();
  const file = path.join(stageDir(), `${stagingId}${extFor(type)}`);
  await mkdir(stageDir(), { recursive: true });
  await writeFile(file, Buffer.from(data));
  return {
    stagingId,
    sha256: createHash("sha256").update(Buffer.from(data)).digest("hex"),
    bytes: data.byteLength,
    contentType: type,
  };
}

async function sweepStale(): Promise<void> {
  try {
    const dir = stageDir();
    const now = Date.now();
    for (const f of await readdir(dir)) {
      const p = path.join(dir, f);
      const s = await stat(p).catch(() => null);
      if (s && now - s.mtimeMs > STAGE_TTL_MS) await rm(p, { force: true }).catch(() => {});
    }
  } catch {
    /* répertoire absent — rien à balayer */
  }
}

/**
 * Consomme un staging : relit le fichier, vérifie le sha256 annoncé,
 * puis SUPPRIME le fichier (usage unique). null = absent/périmé/hash faux.
 */
export async function consumeStagedAudio(stagingId: string, expectedSha256: string): Promise<{ data: ArrayBuffer; contentType: string } | null> {
  if (!STAGE_ID_RE.test(stagingId)) return null;
  const dir = stageDir();
  const candidates = (await readdir(dir).catch(() => [] as string[])).filter((f) => f.startsWith(stagingId));
  if (candidates.length === 0) return null;
  const file = path.join(dir, candidates[0]);
  const buf = await readFile(file).catch(() => null);
  await rm(file, { force: true }).catch(() => {});
  if (!buf || buf.byteLength === 0 || buf.byteLength > STAGE_MAX_BYTES) return null;
  const sha = createHash("sha256").update(buf).digest("hex");
  if (sha !== expectedSha256) return null;
  const ext = path.extname(file).toLowerCase();
  const contentType =
    ext === ".mp3" ? "audio/mpeg" : ext === ".ogg" ? "audio/ogg" : ext === ".m4a" ? "audio/mp4" : ext === ".flac" ? "audio/flac" : ext === ".webm" ? "audio/webm" : "audio/wav";
  return { data: buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer, contentType };
}
