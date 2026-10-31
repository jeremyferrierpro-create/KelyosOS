/**
 * Feature 024 (P059) — preuve LIVE : « une commande vocale crée une mission réellement persistée ».
 *
 * Ce script n'est PAS un test unitaire : il touche la base réelle et exécute les handlers de
 * route importés directement, avec de vrais cookies de session. Il rejoue le chemin EXACT que
 * l'orbe emprunte — `parseVoiceCommand` → `voiceIdempotencyKey` → `POST /api/cockpit/missions`
 * → `GET /api/cockpit/missions/:id` — et prouve, dans l'ordre :
 *   V-A  sans session, la création vocale est refusée (401) et n'écrit rien ;
 *   V-B  une phrase française crée une mission PERSISTÉE, relue avec son état réel ;
 *   V-C  la même phrase rejouée ne crée pas de seconde mission (idempotence serveur) ;
 *   V-D  « ouvre la facturation » ne touche PAS le réseau : zéro mission de plus ;
 *   V-E  « lance la mission » est refusé localement : zéro mission de plus ;
 *   V-F  une phrase hors grammaire est refusée : zéro mission de plus ;
 *   V-G  une mission vocale d'un tenant est INVISIBLE à un autre (404, pas de fuite) ;
 *   V-H  nettoyage : plus aucun résidu (compté, pas affirmé).
 *
 * Limite dite : la reconnaissance vocale du navigateur n'est PAS exercée ici (aucun audio).
 * Ce script prouve la CHAÎNE DE COMMANDE, pas l'acoustique. Voir spec 024 § 8.
 *
 * Usage : node node_modules/tsx/dist/cli.mjs scripts/verify-voice-live.ts
 */
import path from "node:path";
import * as dotenv from "dotenv";
import { NextRequest } from "next/server";
import { count, inArray } from "drizzle-orm";
import { getDb, isDatabaseConfigured } from "../src/lib/db";
import { kernelMissionEvents, kernelMissions, kernelTenants } from "../src/lib/db/schema";
import { provisionRealUser } from "../src/lib/kernel/identities";
import { parseVoiceCommand, voiceIdempotencyKey } from "../src/lib/voice/commands";
import { POST as missionsPost } from "../src/app/api/cockpit/missions/route";
import { GET as missionGet } from "../src/app/api/cockpit/missions/[id]/route";
import { POST as loginPost } from "../src/app/api/auth/login/route";

const BASE = "http://localhost";
const PASSWORD = "verification-p024-2026";
const SCOPES = ["identity:read", "mission:read", "mission:write"];

const PHRASE_CREATE = "Crée une mission pour vérifier les relances de factures";
const PHRASE_OPEN = "ouvre la facturation";
const PHRASE_EXECUTE = "lance la mission de relance";
const PHRASE_UNKNOWN = "quelle heure est-il";

let failures = 0;

function check(label: string, condition: boolean, detail = ""): void {
  if (condition) {
    console.log(`[${label}] OK${detail ? ` — ${detail}` : ""}`);
  } else {
    failures += 1;
    console.error(`[${label}] KO${detail ? ` — ${detail}` : ""}`);
  }
}

function request(
  pathname: string,
  options: { method?: string; cookie?: string; body?: unknown } = {},
): NextRequest {
  const headers: Record<string, string> = { host: "localhost" };
  if (options.cookie) headers.cookie = `kelyos_session=${options.cookie}`;
  if (options.body !== undefined) headers["content-type"] = "application/json";
  return new NextRequest(`${BASE}${pathname}`, {
    method: options.method ?? "GET",
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });
}

interface Envelope {
  ok: boolean;
  data?: Record<string, unknown>;
  error?: { code?: string; message?: string };
}

interface MissionJson {
  id?: string;
  state?: string;
  request?: string;
  correlationId?: string;
}

interface EventJson {
  type?: string;
  toState?: string;
}

async function envelope(res: Response): Promise<Envelope> {
  try {
    return (await res.json()) as Envelope;
  } catch {
    return { ok: false };
  }
}

function cookieOf(res: Response): string | null {
  const raw = res.headers.get("set-cookie") ?? "";
  const match = raw.match(/kelyos_session=([^;]+)/);
  return match ? match[1] : null;
}

async function login(email: string): Promise<string | null> {
  const res = await loginPost(
    request("/api/auth/login", { method: "POST", body: { email, password: PASSWORD } }),
  );
  return res.status === 200 ? cookieOf(res) : null;
}

/** Le chemin EXACT de l'orbe : interpréter, dériver la clé, appeler le contrat gouverné. */
async function voiceCreate(
  cookie: string,
  phrase: string,
): Promise<{ status: number; body: Envelope; mission: MissionJson; key: string; kind: string }> {
  const command = parseVoiceCommand(phrase);
  const key = voiceIdempotencyKey(command);
  const res = await missionsPost(
    request("/api/cockpit/missions", {
      method: "POST",
      cookie,
      body: { request: command.request, idempotencyKey: key },
    }),
  );
  const body = await envelope(res);
  return {
    status: res.status,
    body,
    mission: (body.data?.mission ?? {}) as MissionJson,
    key,
    kind: command.kind,
  };
}

async function readMission(
  cookie: string,
  id: string,
  withHistory = false,
): Promise<{ status: number; body: Envelope; mission: MissionJson; events: EventJson[] }> {
  const res = await missionGet(
    request(`/api/cockpit/missions/${encodeURIComponent(id)}${withHistory ? "?history=1" : ""}`, {
      cookie,
    }),
    { params: Promise.resolve({ id }) },
  );
  const body = await envelope(res);
  return {
    status: res.status,
    body,
    mission: (body.data?.mission ?? {}) as MissionJson,
    events: (body.data?.events ?? []) as EventJson[],
  };
}

async function missionCountFor(tenantId: string): Promise<number> {
  const db = getDb();
  const [row] = await db
    .select({ n: count() })
    .from(kernelMissions)
    .where(inArray(kernelMissions.tenantId, [tenantId]));
  return Number(row?.n ?? 0);
}

async function main(): Promise<number> {
  dotenv.config({ path: path.resolve(__dirname, "..", ".env.local") });

  if (!isDatabaseConfigured()) {
    console.error("DATABASE_URL absent : preuve live impossible (exit 2).");
    return 2;
  }

  const db = getDb();
  const stamp = Date.now().toString(36);
  const emailA = `operateur-a-${stamp}@p024.test`;
  const emailB = `operateur-b-${stamp}@p024.test`;
  const tenantIds: string[] = [];
  const missionIds: string[] = [];

  try {
    /* ── V-A : sans session, la création vocale est refusée ───────────────── */
    const anonymous = await missionsPost(
      request("/api/cockpit/missions", {
        method: "POST",
        body: { request: "vérifier les relances", idempotencyKey: "voix-aaaaaaaaaaaaaaaa" },
      }),
    );
    const anonymousBody = await envelope(anonymous);
    check("V-A", anonymous.status === 401, `POST sans session → ${anonymous.status}`);
    check(
      "V-A",
      anonymousBody.ok === false && anonymousBody.data === undefined,
      "aucune mission servie",
    );

    /* ── V-B : une phrase française crée une mission PERSISTÉE ────────────── */
    const tenantA = await provisionRealUser({
      email: emailA,
      password: PASSWORD,
      tenantSlug: `p024-a-${stamp}`,
      label: "Opérateur A",
      scopes: SCOPES,
    });
    tenantIds.push(tenantA.tenantId);
    const tenantB = await provisionRealUser({
      email: emailB,
      password: PASSWORD,
      tenantSlug: `p024-b-${stamp}`,
      label: "Opérateur B",
      scopes: SCOPES,
    });
    tenantIds.push(tenantB.tenantId);

    const cookieA = await login(emailA);
    const cookieB = await login(emailB);
    check("V-B", Boolean(cookieA) && Boolean(cookieB), "deux sessions réelles ouvertes");
    if (!cookieA || !cookieB) throw new Error("session non ouverte");

    check(
      "V-B",
      parseVoiceCommand(PHRASE_CREATE).kind === "mission.create",
      "la phrase est interprétée comme une CRÉATION",
    );

    const created = await voiceCreate(cookieA, PHRASE_CREATE);
    check("V-B", created.status === 200 || created.status === 201, `POST → ${created.status}`);
    check(
      "V-B",
      typeof created.mission.id === "string" && created.mission.id.length === 36,
      `mission persistée : ${String(created.mission.id)}`,
    );
    check(
      "V-B",
      created.mission.request === "vérifier les relances de factures",
      `demande conservée avec ses accents : ${String(created.mission.request)}`,
    );
    check("V-B", String(created.key).startsWith("voix-"), `clé dérivée : ${created.key}`);

    const missionId = created.mission.id ?? "";
    if (missionId) missionIds.push(missionId);
    const persisted = await missionCountFor(tenantA.tenantId);
    check("V-B", persisted === 1, `kernel_missions pour ce tenant = ${persisted}`);

    const reread = await readMission(cookieA, missionId);
    check("V-B", reread.status === 200, `relecture → ${reread.status}`);
    check(
      "V-B",
      reread.mission.id === missionId && typeof reread.mission.state === "string",
      `état RELU : ${String(reread.mission.state)}`,
    );

    /* ── V-C : rejouer la même phrase ne crée pas une seconde mission ─────── */
    const replayed = await voiceCreate(cookieA, PHRASE_CREATE);
    check("V-C", replayed.key === created.key, "même phrase ⇒ même clé");
    check(
      "V-C",
      replayed.mission.id === missionId,
      `même mission rendue : ${String(replayed.mission.id)}`,
    );
    const afterReplay = await missionCountFor(tenantA.tenantId);
    check("V-C", afterReplay === 1, `aucune seconde mission (${afterReplay})`);

    const history = await readMission(cookieA, missionId, true);
    const createdEvents = history.events.filter((e) => e.type === "created");
    check(
      "V-C",
      createdEvents.length === 1,
      `un seul événement « created » (${String(createdEvents.length)})`,
    );

    /* ── V-D : ouvrir une application n'écrit rien ────────────────────────── */
    const open = parseVoiceCommand(PHRASE_OPEN);
    check("V-D", open.kind === "app.open" && open.appId === "erp", `« ${PHRASE_OPEN} » → erp`);
    const afterOpen = await missionCountFor(tenantA.tenantId);
    check("V-D", afterOpen === afterReplay, `aucune mission créée par une ouverture (${afterOpen})`);

    /* ── V-E : une demande d'exécution est refusée, sans rien créer ───────── */
    const execute = parseVoiceCommand(PHRASE_EXECUTE);
    check("V-E", execute.kind === "mission.execute", `« ${PHRASE_EXECUTE} » → refus`);
    check(
      "V-E",
      String(execute.reason ?? "").includes("n'exécute rien"),
      `motif : ${String(execute.reason)}`,
    );
    const afterExecute = await missionCountFor(tenantA.tenantId);
    check("V-E", afterExecute === afterOpen, `aucune mission créée par un refus (${afterExecute})`);

    /* ── V-F : une phrase hors grammaire est refusée, sans rien créer ─────── */
    const unknown = parseVoiceCommand(PHRASE_UNKNOWN);
    check("V-F", unknown.kind === "unknown", `« ${PHRASE_UNKNOWN} » → refus`);
    const afterUnknown = await missionCountFor(tenantA.tenantId);
    check("V-F", afterUnknown === afterExecute, `aucune mission créée par incompréhension (${afterUnknown})`);

    /* ── V-G : la mission vocale ne franchit pas le tenant ────────────────── */
    const foreign = await readMission(cookieB, missionId);
    check("V-G", foreign.status === 404, `relecture par un autre tenant → ${foreign.status}`);
    check("V-G", foreign.body.data === undefined, "aucune donnée servie, aucune existence révélée");
  } finally {
    try {
      if (tenantIds.length > 0) {
        await db.delete(kernelTenants).where(inArray(kernelTenants.id, tenantIds));
      }
      const [missions] = await db
        .select({ n: count() })
        .from(kernelMissions)
        .where(inArray(kernelMissions.tenantId, tenantIds));
      const [events] = await db
        .select({ n: count() })
        .from(kernelMissionEvents)
        .where(inArray(kernelMissionEvents.missionId, missionIds.length > 0 ? missionIds : ["00000000-0000-4000-8000-000000000000"]));
      const residue = Number(missions?.n ?? 0) + Number(events?.n ?? 0);
      check(
        "V-H",
        residue === 0,
        `résidu = ${residue} (missions=${missions?.n} événements=${events?.n})`,
      );
    } catch {
      console.error("[nettoyage] échec — vérifier manuellement les tenants p024-*.");
    }
  }

  console.log(failures === 0 ? "RÉSULTAT : 100 % OK" : `RÉSULTAT : ${failures} assertion(s) en échec`);
  return failures === 0 ? 0 : 1;
}

void main().then((code) => {
  process.exitCode = code;
});
