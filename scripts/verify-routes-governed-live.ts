/**
 * Feature 046 (D-FK-02) — T025 : preuve LIVE des six voies durcies + de la trace de refus.
 *
 * Ce script n'est PAS un test unitaire : il touche la base réelle (Neon), provisionne de
 * vraies sessions, importe les handlers de route et lit la trace serveur produite en process.
 * Il établit, dans l'ordre :
 *   L-A  anonyme → 401 sur les six voies durcies, sous forme d'ENVELOPPE (fin du `{error}` brut) ;
 *   L-B  session réelle SANS la portée → 403 NOMMANT la portée sur chaque voie ;
 *   L-C  écriture refusée = AUCUNE mutilation : la table `settings` est relue IDENTIQUE ;
 *   L-D  entrées client refusées nommément : `?bucket=` → 400, catégorie hors liste → 400,
 *        clé hors fenêtre → 422 (et 0 écriture SQL) ;
 *   L-E  `dwwm` : fichier de route ABSENT, et 404 HTTP si un serveur écoute ;
 *   L-F  épreuve ANTI-FUITE des trames `diagnostic` et `health` (aucune valeur d'environnement,
 *        aucune chaîne de connexion, aucun chemin interne, aucun message d'erreur brut) ;
 *   L-G  recoupement corrélation ↔ trace : le `correlationId` rendu EST celui de la ligne
 *        `[governance]` écrite côté serveur (usage réel d'un journal de refus) ;
 *   L-H  chemin de SUCCÈS d'écriture, jouable seulement si l'emplacement de clé est LIBRE
 *        (pose → relecture → retrait → résidu 0) ; sinon SKIP compté et DIT.
 *
 * SÉCURITÉ DU SCRIPT : aucune valeur d'environnement, aucun mot de passe, aucun jeton, aucune
 * clé API n'est journalisé. Les variables d'environnement ne sont citées que par leur NOM.
 * Tous les tenants/principaux/sessions créés sont supprimés à la fin, résidu vérifié à ZÉRO.
 *
 * Usage : node --env-file=.env.local node_modules/tsx/dist/cli.mjs scripts/verify-routes-governed-live.ts
 *   (ou : node node_modules/tsx/dist/cli.mjs scripts/verify-routes-governed-live.ts — le script
 *    charge lui-même `.env.local` par dotenv, sans jamais en afficher les valeurs)
 */
import { existsSync } from "node:fs";
import path from "node:path";
import * as dotenv from "dotenv";
import { NextRequest } from "next/server";
import { inArray } from "drizzle-orm";
import { getDb, isDatabaseConfigured } from "../src/lib/db";
import {
  kernelCredentials,
  kernelIdentities,
  kernelPrincipals,
  kernelProjects,
  kernelSessions,
  kernelTenants,
  settings,
} from "../src/lib/db/schema";
import { provisionRealUser } from "../src/lib/kernel/identities";
import { GET as settingsGet, POST as settingsPost, DELETE as settingsDelete } from "../src/app/api/settings/route";
import { GET as storageGet, POST as storagePost, DELETE as storageDelete } from "../src/app/api/storage/route";
import { GET as enginesGet } from "../src/app/api/runtime/engines/route";
import { GET as catalogueGet } from "../src/app/api/runtime/catalogue/route";
import { GET as skillsGet } from "../src/app/api/runtime/catalogue/skills/route";
import { GET as healthGet } from "../src/app/api/runtime/health/route";
import { GET as diagnosticGet } from "../src/app/api/runtime/diagnostic/route";

const BASE = "http://localhost";
/** Serveur HTTP optionnellement en écoute : sert uniquement à prouver le 404 de la voie supprimée. */
const LIVE_BASE = process.env.VERIFY_BASE_URL ?? "http://localhost:3777";
const PASSWORD = "verification-046-2026";

/** Compte A : toutes les portées des six voies (lecteur/éprouveur). */
const FULL_SCOPES = ["identity:read", "runtime:read", "settings:read", "settings:write", "storage:read", "storage:write"];
/** Compte B : une session VALIDE, aucune de ces portées — c'est le 403 qui doit répondre. */
const BARE_SCOPES = ["mission:read"];

let failures = 0;
let skips = 0;

function check(label: string, condition: boolean, detail = ""): void {
  if (condition) console.log(`[${label}] OK${detail ? ` — ${detail}` : ""}`);
  else {
    failures += 1;
    console.error(`[${label}] KO${detail ? ` — ${detail}` : ""}`);
  }
}

/** Un pas non jouable est DIT, jamais coloré en succès. */
function skip(label: string, why: string): void {
  skips += 1;
  console.log(`[${label}] SKIP — ${why}`);
}

function request(
  pathname: string,
  options: { method?: string; cookie?: string; body?: unknown } = {},
): NextRequest {
  const headers: Record<string, string> = { host: "localhost", origin: BASE };
  if (options.cookie) headers.cookie = `kelyos_session=${options.cookie}`;
  if (options.body !== undefined) headers["content-type"] = "application/json";
  return new NextRequest(`${BASE}${pathname}`, {
    method: options.method ?? "GET",
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });
}

async function readAll(res: Response): Promise<{ status: number; text: string; json: Record<string, unknown> }> {
  const text = await res.text();
  let json: Record<string, unknown> = {};
  try {
    json = JSON.parse(text) as Record<string, unknown>;
  } catch {
    json = {};
  }
  return { status: res.status, text, json };
}

function envelopeError(body: Record<string, unknown>): { code?: string; message?: string; details?: Record<string, unknown> } {
  const err = body.error as { code?: string; message?: string; details?: Record<string, unknown> } | undefined;
  return err ?? {};
}

function cookieOf(res: Response): string | null {
  const raw = res.headers.get("set-cookie") ?? "";
  return raw.match(/kelyos_session=([^;]+)/)?.[1] ?? null;
}

async function loginViaRoute(email: string): Promise<string | null> {
  const { POST: loginPost } = await import("../src/app/api/auth/login/route");
  const res = await loginPost(request("/api/auth/login", { method: "POST", body: { email, password: PASSWORD } }));
  return res.status === 200 ? cookieOf(res) : null;
}

/** Les six voies durcies par 046, avec la méthode et la portée attendue. */
const VOIES: Array<{ nom: string; pathname: string; methode: string; body?: unknown; portee: string }> = [
  { nom: "settings GET", pathname: "/api/settings", methode: "GET", portee: "settings:read" },
  { nom: "settings POST", pathname: "/api/settings", methode: "POST", body: { key: "secret.apikey.openai", value: "sk-epreuve", isEncrypted: true }, portee: "settings:write" },
  { nom: "settings DELETE", pathname: "/api/settings?key=secret.apikey.openai", methode: "DELETE", portee: "settings:write" },
  { nom: "storage GET", pathname: "/api/storage?key=a/b.txt", methode: "GET", portee: "storage:read" },
  { nom: "catalogue engines", pathname: "/api/runtime/engines", methode: "GET", portee: "runtime:read" },
  { nom: "catalogue skills", pathname: "/api/runtime/catalogue/skills", methode: "GET", portee: "runtime:read" },
];

async function routePour(voie: (typeof VOIES)[number], cookie: string): Promise<Response> {
  if (voie.pathname.startsWith("/api/settings")) {
    return voie.methode === "GET" ? settingsGet(request(voie.pathname, { cookie }))
      : voie.methode === "POST" ? settingsPost(request(voie.pathname, { method: "POST", cookie, body: voie.body }))
      : settingsDelete(request(voie.pathname, { method: "DELETE", cookie }));
  }
  if (voie.pathname.startsWith("/api/storage")) {
    return voie.methode === "GET" ? storageGet(request(voie.pathname, { cookie }))
      : voie.methode === "POST" ? storagePost(request(voie.pathname, { method: "POST", cookie, body: voie.body }))
      : storageDelete(request(voie.pathname, { method: "DELETE", cookie }));
  }
  if (voie.pathname === "/api/runtime/engines") return enginesGet(request(voie.pathname, { cookie }));
  if (voie.pathname === "/api/runtime/catalogue") return catalogueGet(request(voie.pathname, { cookie }));
  return skillsGet(request(voie.pathname, { cookie }));
}

async function main(): Promise<number> {
  dotenv.config({ path: path.resolve(process.cwd(), ".env.local") });

  if (!isDatabaseConfigured()) {
    console.error("DATABASE_URL absent (nom seul) : preuve live impossible (exit 2).");
    return 2;
  }
  for (const nom of ["ENCRYPTION_KEY", "AWS_ENDPOINT_URL_S3", "AWS_ACCESS_KEY_ID", "AWS_SECRET_ACCESS_KEY", "AWS_REGION"]) {
    const present = Boolean(process.env[nom]);
    console.log(`[env] ${nom} : ${present ? "présent" : "ABSENT"}${present ? ` (longueur ${process.env[nom]!.length})` : ""}`);
  }

  const db = getDb();
  const stamp = Date.now().toString(36);
  const slugA = `v046-a-${stamp}`;
  const slugB = `v046-b-${stamp}`;
  const emailA = `epreuve-a-${stamp}@v046.test`;
  const emailB = `epreuve-b-${stamp}@v046.test`;
  const createdSlugs = [slugA, slugB];

  const lignesWarn: string[] = [];
  const warnOrigin = console.warn;
  console.warn = (...args: unknown[]) => {
    lignesWarn.push(args.map((a) => (typeof a === "string" ? a : "")).join(" "));
  };

  try {
    /* ── L-A : anonyme → 401 ENVELOPPÉ sur les six voies ──────────────────── */
    for (const voie of VOIES) {
      const res = await readAll(await routePour(voie, ""));
      const err = envelopeError(res.json);
      check("L-A", res.status === 401, `${voie.nom} sans session → ${res.status}`);
      check("L-A", err.code === "unauthorized", `code machine « ${err.code} » (plus de {error} brut)`);
      check("L-A", res.json.ok === false && res.json.correlationId !== undefined, "enveloppe {ok:false,error,correlationId}");
    }
    check("L-A", lignesWarn.filter((l) => l.startsWith("[governance]")).length >= VOIES.length, `${lignesWarn.filter((l) => l.startsWith("[governance]")).length} lignes [governance] pour les 401 anonymes`);

    /* ── Provisionnement + deux sessions réelles ──────────────────────────── */
    await provisionRealUser({ email: emailA, password: PASSWORD, tenantSlug: slugA, label: "Éprouveur 046 complet", scopes: FULL_SCOPES });
    await provisionRealUser({ email: emailB, password: PASSWORD, tenantSlug: slugB, label: "Éprouveur 046 sans portée", scopes: BARE_SCOPES });
    const cookieA = await loginViaRoute(emailA);
    const cookieB = await loginViaRoute(emailB);
    check("L-B", Boolean(cookieA && cookieB), "deux sessions RÉELLES ouvertes par /api/auth/login");

    /* ── L-B : session valide SANS portée → 403 nommant la portée ─────────── */
    for (const voie of VOIES) {
      const res = await readAll(await routePour(voie, cookieB ?? ""));
      const err = envelopeError(res.json);
      check("L-B", res.status === 403 && err.code === "forbidden", `${voie.nom} sans ${voie.portee} → ${res.status}/${err.code}`);
      check("L-B", String(err.message ?? "").includes(voie.portee), `le message nomme « ${voie.portee} »`);
    }

    /* ── L-C : écriture refusée = table `settings` relue IDENTIQUE ────────── */
    const avant = await db.select().from(settings);
    const resRefuse = await readAll(await settingsPost(request("/api/settings", { method: "POST", cookie: cookieB ?? "", body: { key: "secret.apikey.openai", value: "sk-epreuve", isEncrypted: true } })));
    const apres = await db.select().from(settings);
    check("L-C", resRefuse.status === 403, `POST refusé → ${resRefuse.status}`);
    check("L-C", avant.length === apres.length && JSON.stringify(avant) === JSON.stringify(apres), `table settings relue inchangée (${avant.length} ligne(s))`);

    /* ── L-B (suite) : les voies s'OUVRENT avec la portée ─────────────────── */
    const okEngines = await readAll(await enginesGet(request("/api/runtime/engines", { cookie: cookieA ?? "" })));
    check("L-B", okEngines.status === 200 && Array.isArray(okEngines.json.engines), `engines avec runtime:read → ${okEngines.status}`);
    const okSkills = await readAll(await skillsGet(request("/api/runtime/catalogue/skills", { cookie: cookieA ?? "" })));
    check("L-B", okSkills.status === 200 && Array.isArray(okSkills.json.skills), `skills avec runtime:read → ${okSkills.status}`);
    const okSettings = await readAll(await settingsGet(request("/api/settings", { cookie: cookieA ?? "" })));
    check("L-B", okSettings.status === 200 && Array.isArray(okSettings.json.data), `inventaire settings avec settings:read → ${okSettings.status}`);
    // L'inventaire ne contient JAMAIS de valeur (principe IV).
    check("L-B", !JSON.stringify(okSettings.json.data ?? "").includes("sk-"), "inventaire sans aucune valeur de clé");

    /* ── L-D : entrées client refusées NOMMÉMENT ──────────────────────────── */
    const bucketForge = await readAll(await storageGet(request("/api/storage?key=a/b.txt&bucket=autre-bucket&category=media", { cookie: cookieA ?? "" })));
    const errBucket = envelopeError(bucketForge.json);
    check("L-D", bucketForge.status === 400 && errBucket.code === "invalid_input", `?bucket= → ${bucketForge.status}/${errBucket.code}`);
    check("L-D", (errBucket.details as { parameter?: string } | undefined)?.parameter === "bucket", "le refus NOMME le paramètre forgé");

    const categorieInconnue = await readAll(await storageGet(request("/api/storage?key=a/b.txt&category=pot-de-fleurs", { cookie: cookieA ?? "" })));
    check("L-D", categorieInconnue.status === 400, `catégorie hors liste → ${categorieInconnue.status}`);

    const cleHorsFenetre = await readAll(await settingsPost(request("/api/settings", { method: "POST", cookie: cookieA ?? "", body: { key: "secret.apikey.046-epreuve", value: "x", isEncrypted: true } })));
    const errFenetre = envelopeError(cleHorsFenetre.json);
    check("L-D", cleHorsFenetre.status === 422 && errFenetre.code === "unprocessable", `clé hors fenêtre → ${cleHorsFenetre.status}/${errFenetre.code}`);
    const residuFenetre = await db.select().from(settings).where(inArray(settings.key, ["secret.apikey.046-epreuve"]));
    check("L-D", residuFenetre.length === 0, "aucune ligne écrite pour la clé refusée");

    const enClair = await readAll(await settingsPost(request("/api/settings", { method: "POST", cookie: cookieA ?? "", body: { key: "secret.apikey.openai", value: "sk-en-clair", isEncrypted: false } })));
    check("L-D", enClair.status === 422, `pose EN CLAIR refusée → ${enClair.status} (le chiffrage n'est pas une option du client)`);

    /* ── L-E : la voie supprimée ne répond plus ───────────────────────────── */
    check("L-E", !existsSync(path.resolve(process.cwd(), "src/app/api/dwwm/route.ts")), "src/app/api/dwwm/route.ts absent du dépôt");
    try {
      const vivant = await fetch(`${LIVE_BASE}/api/dwwm`, { method: "GET" });
      check("L-E", vivant.status === 404, `GET ${LIVE_BASE}/api/dwwm → ${vivant.status}`);
    } catch {
      skip("L-E", `aucun serveur sur ${LIVE_BASE} : le 404 HTTP n'est pas rejouable ici (la preuve fichier absent reste jouée).`);
    }

    /* ── L-F : épreuve ANTI-FUITE des trames publiques ────────────────────── */
    const secrets = ["DATABASE_URL", "ENCRYPTION_KEY", "OPENAI_API_KEY", "ANTHROPIC_API_KEY"]
      .map((n) => process.env[n])
      .filter((v): v is string => typeof v === "string" && v.length > 6);
    for (const pathname of ["/api/runtime/health", "/api/runtime/diagnostic"]) {
      const res = await readAll(pathname === "/api/runtime/health" ? await healthGet(request(pathname)) : await diagnosticGet());
      check("L-F", res.status === 200, `${pathname} reste public → ${res.status}`);
      for (const valeur of secrets) check("L-F", !res.text.includes(valeur), `${pathname} : aucune valeur d'environnement dans la trame`);
      check("L-F", !/postgres(ql)?:\/\//i.test(res.text), `${pathname} : aucune chaîne de connexion`);
      check("L-F", !/[A-Za-z]:\\\\|[A-Za-z]:\\/.test(res.text) && !/\/home\/[a-z]/i.test(res.text), `${pathname} : aucun chemin interne`);
      check("L-F", !/(at [A-Za-z0-9_./-]+:[0-9]+:[0-9]+)|stack\s*:|Error:.*at\s/.test(res.text), `${pathname} : aucun message d'erreur brut ni stack`);
    }

    /* ── L-G : recoupement corrélation ↔ trace `[governance]` ─────────────── */
    const avantG = lignesWarn.length;
    const refus = await readAll(await settingsGet(request("/api/settings", { cookie: cookieB ?? "" })));
    const lignes = lignesWarn.slice(avantG).filter((l) => l.startsWith("[governance]"));
    const corr = typeof refus.json.correlationId === "string" ? refus.json.correlationId : "";
    check("L-G", refus.status === 403 && lignes.length === 1, `403 → ${lignes.length} ligne [governance]`);
    check("L-G", lignes[0]?.includes(`correlationId=${corr}`) === true, `la trace porte LE MÊME correlationId (${corr.slice(0, 8)}…) que l'enveloppe`);
    check("L-G", lignes[0]?.includes("route=/api/settings") === true, "la trace nomme la voie refusée");
    check("L-G", !lignes[0]?.includes("sk-") && !lignes[0]?.includes(PASSWORD), "la trace ne contient ni valeur ni mot de passe");

    /* ── L-H : chemin de SUCCÈS, seulement si l'emplacement est libre ─────── */
    const slot = "secret.apikey.anthropic";
    const existante = await db.select().from(settings).where(inArray(settings.key, [slot]));
    if (existante.length > 0) {
      skip("L-H", `l'emplacement « ${slot} » est OCCUPÉ par une clé réelle : la pose live écraserait le réglage de l'opérateur. Le chemin de succès est prouvé par les tests unitaires + par l'ECRAN (e2e/settings-guard).`);
    } else {
      const pose = await readAll(await settingsPost(request("/api/settings", { method: "POST", cookie: cookieA ?? "", body: { key: slot, value: "sk-epreuve-046", isEncrypted: true } })));
      check("L-H", pose.status === 200, `pose sous settings:write → ${pose.status}`);
      const lue = await db.select().from(settings).where(inArray(settings.key, [slot]));
      check("L-H", lue.length === 1 && lue[0].isEncrypted, "ligne écrite, isEncrypted vrai");
      check("L-H", typeof lue[0]?.value === "string" && !lue[0].value.includes("sk-epreuve-046"), "la valeur stockée n'EST PAS le clair soumis");
      const retrait = await readAll(await settingsDelete(request(`/api/settings?key=${slot}`, { method: "DELETE", cookie: cookieA ?? "" })));
      check("L-H", retrait.status === 200, `retrait → ${retrait.status}`);
      const residu = await db.select().from(settings).where(inArray(settings.key, [slot]));
      check("L-H", residu.length === 0, "résidu de la preuve d'écriture à ZÉRO");
    }
  } finally {
    console.warn = warnOrigin;
    try {
      const tenants = await db.select().from(kernelTenants).where(inArray(kernelTenants.slug, createdSlugs));
      const ids = tenants.map((t) => t.id);
      if (ids.length > 0) {
        const principals = await db.select().from(kernelPrincipals).where(inArray(kernelPrincipals.tenantId, ids));
        const principalIds = principals.map((p) => p.id);
        await db.delete(kernelSessions).where(inArray(kernelSessions.tenantId, ids));
        if (principalIds.length > 0) await db.delete(kernelCredentials).where(inArray(kernelCredentials.principalId, principalIds));
        await db.delete(kernelProjects).where(inArray(kernelProjects.tenantId, ids));
        await db.delete(kernelIdentities).where(inArray(kernelIdentities.tenantId, ids));
        await db.delete(kernelPrincipals).where(inArray(kernelPrincipals.tenantId, ids));
        await db.delete(kernelTenants).where(inArray(kernelTenants.id, ids));
        console.log(`[nettoyage] ${ids.length} tenant(s) éphémère(s) supprimé(s).`);
      }
      const residuTenants = await db.select().from(kernelTenants).where(inArray(kernelTenants.slug, createdSlugs));
      const residuSettings = await db.select().from(settings).where(inArray(settings.key, ["secret.apikey.046-epreuve", "secret.apikey.anthropic-046"]));
      check("NET", residuTenants.length === 0 && residuSettings.length === 0, `résidents : ${residuTenants.length} tenant(s), ${residuSettings.length} réglage(s)`);
    } catch {
      failures += 1;
      console.error("[nettoyage] échec — vérifier manuellement les tenants v046-*.");
    }
  }

  console.log(failures === 0 ? `RÉSULTAT : 100 % OK (${skips} pas dit(s) non jouable(s))` : `RÉSULTAT : ${failures} assertion(s) en échec`);
  return failures === 0 ? 0 : 1;
}

void main().then((code) => {
  process.exitCode = code;
});
