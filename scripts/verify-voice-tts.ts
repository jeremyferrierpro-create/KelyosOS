/**
 * Preuve live — bibliothèque de voix + synthèse TTS (routes /api/voice/*).
 * Provisionne un opérateur réel, se connecte, puis vérifie :
 *   GET  /api/voice/library → catalogue + disponibilité mesurée
 *   POST /api/voice/speak   → WAV réel par voix du catalogue
 */
import * as dotenv from "dotenv";
import path from "node:path";
import { provisionRealUser, DEFAULT_REAL_USER_SCOPES } from "../src/lib/kernel/identities";

dotenv.config({ path: path.resolve(__dirname, "..", ".env.local") });
if (!process.env.DATABASE_URL) {
  console.error("DATABASE_URL absente : preuve impossible (exit 2).");
  process.exit(2);
}

const BASE = process.env.KELYOS_BASE ?? "http://127.0.0.1:3777";

function cookieOf(res: Response): string | null {
  const raw = res.headers.get("set-cookie") ?? "";
  return raw.match(/kelyos_session=([^;]+)/)?.[1] ?? null;
}

async function main() {
  const stamp = Date.now().toString(36);
  const email = `voice-tts-${stamp}@kelyos.test`;
  const password = `tts-proof-${stamp}-Kx9!`;
  const tenantSlug = `voice-tts-${stamp}`;
  await provisionRealUser({
    email,
    password,
    tenantSlug,
    label: "Vérification TTS",
    scopes: [...DEFAULT_REAL_USER_SCOPES, "voice:read", "voice:write"],
  });
  console.log(`[setup] opérateur ${email}`);

  const login = await fetch(`${BASE}/api/auth/login`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email, password }),
  });
  const cookie = cookieOf(login);
  if (!cookie) { console.log("FAIL login", login.status); return 1; }
  const H = { cookie: `kelyos_session=${cookie}`, "content-type": "application/json" };

  // 1. Bibliothèque
  const lib = await fetch(`${BASE}/api/voice/library`, { headers: H });
  const libBody = await lib.json();
  console.log(`library HTTP ${lib.status} tts=${libBody.tts?.state} voices=${(libBody.voices ?? []).map((v: { id: string; available: boolean }) => `${v.id}:${v.available}`).join(",")}`);
  if (lib.status !== 200 || !libBody.ok) { console.log("FAIL library"); return 1; }

  // 2. Synthèse pour chaque voix disponible
  for (const v of libBody.voices as Array<{ id: string; available: boolean; sampleText: string }>) {
    if (!v.available) continue;
    const t0 = Date.now();
    const r = await fetch(`${BASE}/api/voice/speak`, {
      method: "POST",
      headers: H,
      body: JSON.stringify({ voice: v.id, text: v.sampleText }),
    });
    const ab = r.ok ? await r.arrayBuffer() : null;
    const isWav = ab !== null && ab.byteLength > 1000 && new TextDecoder().decode(ab.slice(0, 4)) === "RIFF";
    console.log(`speak ${v.id}: HTTP ${r.status} ${ab?.byteLength ?? 0}o wav=${isWav} ${Date.now() - t0}ms`);
    if (r.status !== 200 || !isWav) { console.log(`FAIL speak ${v.id}`); return 1; }
  }

  // 3. Garde-fous : voix inconnue → 4xx, texte vide → 4xx
  const bad = await fetch(`${BASE}/api/voice/speak`, { method: "POST", headers: H, body: JSON.stringify({ voice: "inconnue", text: "test" }) });
  const empty = await fetch(`${BASE}/api/voice/speak`, { method: "POST", headers: H, body: JSON.stringify({ voice: "kelyos", text: "" }) });
  console.log(`gardes: voix-inconnue=${bad.status} texte-vide=${empty.status}`);
  if (bad.status < 400 || empty.status < 400) { console.log("FAIL gardes"); return 1; }

  console.log("PASS — bibliothèque + synthèse FR vérifiées");
  return 0;
}

main().then((c) => process.exit(c)).catch((e) => { console.error(e); process.exit(1); });
