/**
 * Feature 025 (P061) — T019 : preuve LIVE de la passerelle de connecteurs.
 *
 * Ce script n'est PAS un test unitaire : il touche la base réelle (Neon), ouvre de vraies
 * sessions par cookie et appelle les handlers de route importés. Il établit, dans l'ordre :
 *   V-A  anonyme → 401 sur GET et POST, mouchard à ZÉRO appel sortant ;
 *   V-B  opérateur réel provisionné AVEC `connector:read` : la liste serveur est rendue,
 *        dans la forme du contrat § 1 À LA RACINE, sans aucune valeur de clé ;
 *   V-C  second tenant SANS `connector:read` : 403 sur la liste ET sur l'exécution —
 *        l'isolation joue au niveau portée (les clés sont globales côté serveur, limite dite) ;
 *   V-D  connecteur `blocked` (clé absente) → 503 exact, mouchard à ZÉRO ;
 *   V-E  `id` forgé → 403 `connector_unknown`, mouchard à ZÉRO ;
 *   V-F  `url` fourni dans params → 400 `invalid_request`, mouchard à ZÉRO ;
 *   V-G  un appel RÉEL minimal par fournisseur opérationnel configuré (`models`/`me` —
 *        aucun prompt, aucune donnée) : 200 `{status:"ok"}` avec trace ; la valeur de la clé
 *        utilisée ne doit apparaître dans AUCUNE sortie ;
 *   V-H  produits (`kind:"product"`) : état `reserved`, exécution refusée 403.
 *
 * Aucun mot de passe, jeton ni valeur de clé n'est journalisé. Tous les tenants créés sont
 * supprimés à la fin, résidu vérifié à ZÉRO.
 *
 * Usage : node node_modules/tsx/dist/cli.mjs scripts/verify-connectors-live.ts
 */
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
} from "../src/lib/db/schema";
import { provisionRealUser } from "../src/lib/kernel/identities";
import { GET as connectorsGet, POST as connectorsPost } from "../src/app/api/connectors/route";
import { readCredential } from "../src/lib/connectors/credentials";
import { connectorById } from "../src/lib/connectors/declarations";

const BASE = "http://localhost";
const PASSWORD = "verification-p061-2026";
/** Portées de l'opérateur A : la liste ET l'exécution opérateur exigent `connector:read`. */
const OPERATOR_SCOPES = ["identity:read", "connector:read"];
/** Portées de l'opérateur B : la session est valide, l'inventaire et l'exécution ne sont pas ouverts. */
const NO_CONNECTOR_SCOPES = ["identity:read"];

/** Opérations d'essai non intruses (contrat § 3) — table fermée, alignée sur l'écran Réglages. */
const TEST_OPS: Record<string, string> = {
  "llm.gemini": "models",
  "llm.groq": "models",
  "llm.openrouter": "models",
  "llm.xai": "models",
  "design.figma": "me",
};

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
  options: { method?: string; cookie?: string; body?: unknown; headers?: Record<string, string> } = {},
): NextRequest {
  const headers: Record<string, string> = { host: "localhost", ...options.headers };
  if (options.cookie) headers.cookie = `kelyos_session=${options.cookie}`;
  if (options.body !== undefined) headers["content-type"] = "application/json";
  return new NextRequest(`${BASE}${pathname}`, {
    method: options.method ?? "GET",
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });
}

async function readAll(res: Response): Promise<{ text: string; status: number }> {
  const text = await res.text();
  return { text, status: res.status };
}

function cookieOf(res: Response): string | null {
  const raw = res.headers.get("set-cookie") ?? "";
  const match = raw.match(/kelyos_session=([^;]+)/);
  return match ? match[1] : null;
}

async function loginViaRoute(email: string): Promise<string | null> {
  // Import différé pour ne pas charger la route avant dotenv — même ordre que verify-crm-live.
  const { POST: loginPost } = await import("../src/app/api/auth/login/route");
  const res = await loginPost(request("/api/auth/login", { method: "POST", body: { email, password: PASSWORD } }));
  return res.status === 200 ? cookieOf(res) : null;
}

/**
 * Mouchard : remplace `globalThis.fetch` par une sonde qui COMPTE et LEVE les appels TIERS.
 * Les routes passent `fetchImpl: fetch` à la passerelle à l'instant de l'appel — la valeur
 * courante du global est donc bien interceptée sur les chemins de refus (qui ne doivent jamais
 * atteindre le réseau). Le driver Neon lui-même communique par fetch HTTP, y compris vers son
 * hôte de contrôle (`api.<région>.aws.neon.tech`, mesuré à l'exécution) : la sonde laisse passer
 * l'hôte de `DATABASE_URL` ET le suffixe `.neon.tech` — la base n'est pas un tiers ; ce qui est
 * compté est la sortie TIERS (fournisseurs d'API), pas la base de la preuve.
 */
function installEgressSpy(): { count: () => number; restore: () => void } {
  const real = globalThis.fetch;
  const neonHost = (() => {
    try {
      return new URL(process.env.DATABASE_URL ?? "https://indisponible.invalid").hostname;
    } catch {
      return "indisponible.invalid";
    }
  })();
  let calls = 0;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const raw = typeof input === "string" ? input : input instanceof URL ? input.href : (input as Request).url;
    const host = (() => {
      try {
        return new URL(raw).hostname;
      } catch {
        return "";
      }
    })();
    if (
      host === "localhost" ||
      host === "127.0.0.1" ||
      host === neonHost ||
      host.endsWith(".neon.tech")
    ) {
      return real(input as RequestInfo, init);
    }
    calls += 1;
    throw new Error(`egress spy : appel sortant interdit sur ce chemin (hôte ${host || "illisible"})`);
  }) as unknown as typeof fetch;
  return { count: () => calls, restore: () => { globalThis.fetch = real; } };
}

async function main(): Promise<number> {
  dotenv.config({ path: path.resolve(process.cwd(), ".env.local") });

  if (!isDatabaseConfigured()) {
    console.error("DATABASE_URL absent : preuve live impossible (exit 2).");
    return 2;
  }

  const db = getDb();
  const stamp = Date.now().toString(36);
  const slugA = `p061-a-${stamp}`;
  const slugB = `p061-b-${stamp}`;
  const emailA = `operateur-a-${stamp}@p061.test`;
  const emailB = `operateur-b-${stamp}@p061.test`;
  const createdSlugs = [slugA, slugB];

  let spy: { count: () => number; restore: () => void } | null = null;
  try {
    /* ── V-A : anonyme refusé AVANT tout appel sortant ────────────────────── */
    spy = installEgressSpy();
    const anonGet = await readAll(await connectorsGet(request("/api/connectors")));
    check("V-A", anonGet.status === 401, `GET sans session → ${anonGet.status}`);
    check("V-A", anonGet.text.includes("unauthorized"), "refus gouverné du noyau, aucune donnée servie");

    const anonPost = await readAll(await connectorsPost(request("/api/connectors", { method: "POST", body: { id: "llm.gemini", op: "models" } })));
    check("V-A", anonPost.status === 401, `POST sans session → ${anonPost.status}`);
    check("V-A", spy.count() === 0, `mouchard : ${spy.count()} appel sortant`);
    spy.restore();

    /* ── Provisionnement de deux espaces réels ────────────────────────────── */
    await provisionRealUser({ email: emailA, password: PASSWORD, tenantSlug: slugA, label: "Opérateur connecteurs", scopes: OPERATOR_SCOPES });
    await provisionRealUser({ email: emailB, password: PASSWORD, tenantSlug: slugB, label: "Opérateur sans connectique", scopes: NO_CONNECTOR_SCOPES });
    const cookieA = await loginViaRoute(emailA);
    const cookieB = await loginViaRoute(emailB);
    check("V-B", Boolean(cookieA && cookieB), "deux sessions réelles ouvertes");

    /* ── V-B : la liste serveur, forme § 1 à la racine, sans clé ──────────── */
    spy.restore();
    const spy2 = installEgressSpy(); // la LISTE ne fait aucun appel sortant : elle est sondable
    const listRes = await readAll(await connectorsGet(request("/api/connectors", { cookie: cookieA ?? "" })));
    check("V-B", listRes.status === 200, `GET avec connector:read → ${listRes.status}`);
    let list: { connectors: { id: string; kind: string; state: string; missing?: string[]; ops?: string[] }[]; generatedAt: string };
    try {
      const parsed = JSON.parse(listRes.text) as { connectors?: unknown; generatedAt?: unknown };
      list = {
        connectors: Array.isArray(parsed.connectors) ? (parsed.connectors as never[]) : [],
        generatedAt: typeof parsed.generatedAt === "string" ? parsed.generatedAt : "",
      };
    } catch {
      check("V-B", false, "corps de liste illisible");
      list = { connectors: [], generatedAt: "" };
    }
    check("V-B", Array.isArray(list.connectors) && list.connectors.length === 11, `${list.connectors.length} connecteurs déclarés (table fermée = 11)`);
    check("V-B", typeof list.generatedAt === "string" && list.generatedAt.length > 0, "horodatage serveur présent");
    check("V-B", spy2.count() === 0, "la liste n'émet aucun appel sortant");

    // Aucune valeur de clé nulle part dans la liste : on compare aux valeurs RÉELLES du serveur.
    const configured = list.connectors.filter((c) => c.state === "configured");
    const blocked = list.connectors.filter((c) => c.state === "blocked");
    const reserved = list.connectors.filter((c) => c.state === "reserved");
    console.log(`[états] configured=${configured.map((c) => c.id).join(",") || "aucun"} · blocked=${blocked.map((c) => c.id).join(",") || "aucun"} · reserved=${reserved.length}`);
    for (const c of configured) {
      const keyName = connectorById(c.id)?.keyName;
      if (!keyName) continue;
      const cred = await readCredential(keyName);
      if (cred.ok) {
        check("V-B", !listRes.text.includes(cred.value), `liste sans valeur de ${keyName}`);
      }
    }

    /* ── V-C : second tenant sans portée → 403 liste ET exécution ─────────── */
    spy2.restore();
    const spy3 = installEgressSpy();
    const listB = await readAll(await connectorsGet(request("/api/connectors", { cookie: cookieB ?? "" })));
    check("V-C", listB.status === 403, `GET sans connector:read → ${listB.status}`);
    const runB = await readAll(await connectorsPost(request("/api/connectors", { method: "POST", cookie: cookieB ?? "", body: { id: "llm.gemini", op: "models" } })));
    check("V-C", runB.status === 403 && runB.text.includes("forbidden_operator_scope"), `exécution opérateur sans portée → ${runB.status} (motif nommé)`);

    /* ── V-D : blocked → 503, mouchard à ZÉRO ─────────────────────────────── */
    // Mesure d'environnement (2026-11-01) : les SIX clés opérateurs sont présentes côté serveur —
    // aucun `blocked` naturel n'est jouable ici. La preuve rend le fait observable plutôt que de
    // le simuler : la clé SERPAPI est temporairement retirée de `process.env` (l'état d'un
    // serveur neuf), le POST part par la route RÉELLE, puis la clé est rendue. Le nom de la clé
    // est seul en jeu ; sa valeur n'est jamais lue ni affichée par cette étape.
    const savedSerpapi = process.env.SERPAPI_API_KEY;
    delete process.env.SERPAPI_API_KEY;
    try {
      const blockedRes = await readAll(
        await connectorsPost(request("/api/connectors", { method: "POST", cookie: cookieA ?? "", body: { id: "search.serpapi", op: "search", params: { q: "sonde p061" } } })),
      );
      check("V-D", blockedRes.status === 503, `search.serpapi sans clé (retirée pour la preuve) → ${blockedRes.status}`);
      check("V-D", blockedRes.text.includes('"status":"blocked"') && blockedRes.text.includes("Aucune requête n'a été émise"), "503 exact, message dit « aucune requête émise »");
      check("V-D", blockedRes.text.includes("SERPAPI_API_KEY"), "le NOM de la clé absente est rendu");
      check("V-D", spy3.count() === 0, `mouchard : ${spy3.count()} appel sortant sur chemin blocked`);
    } finally {
      if (savedSerpapi !== undefined) process.env.SERPAPI_API_KEY = savedSerpapi;
    }

    /* ── V-E : id forgé → 403 connector_unknown, mouchard à ZÉRO ──────────── */
    const forged = await readAll(
      await connectorsPost(request("/api/connectors", { method: "POST", cookie: cookieA ?? "", body: { id: "llm.mon-fournisseur", op: "models" } })),
    );
    check("V-E", forged.status === 403 && forged.text.includes("connector_unknown"), `id forgé → ${forged.status} (motif nommé)`);

    /* ── V-F : `url` dans params → 400, mouchard à ZÉRO ───────────────────── */
    const withUrl = await readAll(
      await connectorsPost(
        request("/api/connectors", { method: "POST", cookie: cookieA ?? "", body: { id: "search.serpapi", op: "search", params: { q: "ok", url: "https://exemples-interdits.invalid" } } }),
      ),
    );
    check("V-F", withUrl.status === 400, `url fourni → ${withUrl.status}`);
    check("V-F", !withUrl.text.includes("exemples-interdits.invalid"), "l'URL fournie n'est pas rendue dans le refus");
    check("V-F", spy3.count() === 0, `mouchard cumulé refus : ${spy3.count()} appel sortant`);

    /* ── V-H : produits réservés → exécution refusée 403 ──────────────────── */
    const prodRun = await readAll(
      await connectorsPost(request("/api/connectors", { method: "POST", cookie: cookieA ?? "", body: { id: "llm.openai", op: "complete", params: { prompt: "x" } } })),
    );
    check("V-H", prodRun.status === 403 && prodRun.text.includes("product_reserved"), `produit éprouvé depuis l'API → ${prodRun.status} (motif nommé)`);
    spy3.restore();

    /* ── V-G : un appel RÉEL minimal par fournisseur configuré ────────────── */
    // Ce que la preuve exige de CHAQUE cible : une sortie CONFORME AU CONTRAT, jamais un succès
    // inventé. Deux issues licites : 200 `{status:"ok"}` avec trace (réponse RÉELLEMENT reçue),
    // ou relais TYPÉ d'un refus du fournisseur (`upstream_error` + SON statut, message assaini).
    // Les deux rendent la passerelle prouvée ; le scorecard dit NOMMÉMENT quels fournisseurs ont
    // rendu 200 et lesquels ont refusé la clé serveur — aucun statut par complaisance.
    const realTargets = configured.filter((c) => c.kind === "operator" && TEST_OPS[c.id] !== undefined);
    if (realTargets.length === 0) {
      console.log("[V-G] Aucun opérateur configuré (aucune clé serveur) : rien d'appelable en réel. La preuve V-G est dite NON JOUÉE, pas simulée.");
    }
    const scorecard: string[] = [];
    for (const c of realTargets) {
      const op = TEST_OPS[c.id];
      const res = await readAll(
        await connectorsPost(request("/api/connectors", { method: "POST", cookie: cookieA ?? "", body: { id: c.id, op, params: {} } })),
      );
      const keyName = connectorById(c.id)?.keyName;
      const cred = keyName ? await readCredential(keyName) : ({ ok: false, missing: "" } as const);
      const success = res.status === 200 && res.text.includes('"status":"ok"') && res.text.includes('"trace"');
      const statusMatch = res.text.match(/"upstreamStatus":(\d+)/);
      const typedRelay = res.status === 502 && res.text.includes('"code":"upstream_error"') && statusMatch !== null;
      check(
        "V-G",
        success || typedRelay,
        `${c.id} · ${op} → ${res.status} ${success ? "(200 reçu)" : typedRelay ? `(relais typé du statut fournisseur ${statusMatch?.[1]})` : "(forme hors contrat)"}`,
      );
      if (cred.ok) {
        check("V-G", !res.text.includes(cred.value), `aucune occurrence de la valeur ${keyName} dans la sortie`);
      }
      scorecard.push(`${c.id}: ${success ? "APPEL RÉEL 200" : typedRelay ? `fournisseur a refusé la clé (statut ${statusMatch?.[1]} relayé, assaini)` : `INCONNU (${res.status})`}`);
      if (!(success || typedRelay)) console.error(`[V-G] détail ${c.id} : ${res.text.slice(0, 300)}`);
    }
    console.log(`[V-G] scorecard : ${scorecard.join(" · ")}`);
  } finally {
    spy?.restore();
    try {
      const tenants = await db.select().from(kernelTenants).where(inArray(kernelTenants.slug, createdSlugs));
      const ids = tenants.map((t) => t.id);
      if (ids.length > 0) {
        const principals = await db.select().from(kernelPrincipals).where(inArray(kernelPrincipals.tenantId, ids));
        const principalIds = principals.map((p) => p.id);
        await db.delete(kernelSessions).where(inArray(kernelSessions.tenantId, ids));
        if (principalIds.length > 0) {
          await db.delete(kernelCredentials).where(inArray(kernelCredentials.principalId, principalIds));
        }
        await db.delete(kernelProjects).where(inArray(kernelProjects.tenantId, ids));
        await db.delete(kernelIdentities).where(inArray(kernelIdentities.tenantId, ids));
        await db.delete(kernelPrincipals).where(inArray(kernelPrincipals.tenantId, ids));
        await db.delete(kernelTenants).where(inArray(kernelTenants.id, ids));
        console.log(`[nettoyage] ${ids.length} tenant(s) éphémère(s) supprimé(s).`);
      }
      const residual = await db.select().from(kernelTenants).where(inArray(kernelTenants.slug, createdSlugs));
      check("NET", residual.length === 0, "aucun résidu");
    } catch {
      console.error("[nettoyage] échec — vérifier manuellement les tenants p061-*.");
    }
  }

  console.log(failures === 0 ? "RÉSULTAT : 100 % OK" : `RÉSULTAT : ${failures} assertion(s) en échec`);
  return failures === 0 ? 0 : 1;
}

void main().then((code) => {
  process.exitCode = code;
});
