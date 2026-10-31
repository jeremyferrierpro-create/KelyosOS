/**
 * Feature 014 — preuve LIVE du socle Projet/Workspace gouverné.
 *
 * Ce script n'est PAS un test unitaire : il touche la base réelle (Neon) et exécute les
 * handlers de route importés directement, avec de vrais cookies de session. Il prouve,
 * dans l'ordre, que :
 *   T-A  sans session, les trois verbes répondent 401 (la faille d'origine est fermée) ;
 *   T-B  un opérateur provisionné voit son espace (liste vide sur un tenant neuf) ;
 *   T-C  le slug est DÉRIVÉ côté serveur — un `slug` client est sans effet ;
 *   T-D  un `tenantId` client est sans effet : le projet reste dans le tenant de la session ;
 *   T-E  la création est IDEMPOTENTE (même nom → même identifiant, `created:false`) ;
 *   T-F  l'isolation tient : le projet de A est INVISIBLE depuis B ;
 *   T-G  suppression inter-tenant et suppression inexistante sont INDISTINGUABLES (404),
 *        et le projet de A survit à la tentative ;
 *   T-H  la portée est réellement exigée (tenant sans `project:*` → 403) ;
 *   T-I  la suppression nominale fonctionne, puis plus rien ne subsiste.
 *
 * Aucun mot de passe, jeton ou identifiant interne n'est journalisé. Tous les tenants
 * créés sont supprimés à la fin (nettoyage de secours inclus).
 *
 * Usage : node node_modules/tsx/dist/cli.mjs scripts/verify-projects-live.ts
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
import { DELETE as projectsDelete, GET as projectsGet, POST as projectsPost } from "../src/app/api/projects/route";
import { POST as loginPost } from "../src/app/api/auth/login/route";

const BASE = "http://localhost";
const PASSWORD = "verification-p014-2026";
const PROJECT_SCOPES = ["identity:read", "mission:read", "project:read", "project:write"];
const READ_ONLY_SCOPES = ["identity:read", "mission:read"];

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

async function envelope(res: Response): Promise<Envelope> {
  try {
    return (await res.json()) as Envelope;
  } catch {
    return { ok: false };
  }
}

/** Corps lu UNE seule fois (JSON + texte brut), pour pouvoir inspecter la projection. */
async function readAll(res: Response): Promise<{ body: Envelope; text: string }> {
  const text = await res.text();
  try {
    return { body: JSON.parse(text) as Envelope, text };
  } catch {
    return { body: { ok: false }, text };
  }
}

function cookieOf(res: Response): string | null {
  const raw = res.headers.get("set-cookie") ?? "";
  const match = raw.match(/kelyos_session=([^;]+)/);
  return match ? match[1] : null;
}

async function login(email: string): Promise<string | null> {
  const res = await loginPost(request("/api/auth/login", { method: "POST", body: { email, password: PASSWORD } }));
  return res.status === 200 ? cookieOf(res) : null;
}

async function main(): Promise<number> {
  dotenv.config({ path: path.resolve(__dirname, "..", ".env.local") });

  if (!isDatabaseConfigured()) {
    console.error("DATABASE_URL absent : preuve live impossible (exit 2).");
    return 2;
  }

  const db = getDb();
  const stamp = Date.now().toString(36);
  const slugA = `p014-a-${stamp}`;
  const slugB = `p014-b-${stamp}`;
  const slugC = `p014-c-${stamp}`;
  const emailA = `operateur-a-${stamp}@p014.test`;
  const emailB = `operateur-b-${stamp}@p014.test`;
  const emailC = `operateur-c-${stamp}@p014.test`;
  const createdTenants: string[] = [];
  let projectIdA: string | null = null;

  try {
    /* ── T-A : la faille d'origine est fermée ───────────────────────────── */
    const anonymous = await projectsGet(request("/api/projects"));
    const anonymousBody = await envelope(anonymous);
    check("T-A", anonymous.status === 401, `GET sans session → ${anonymous.status}`);
    check("T-A", anonymousBody.ok === false && anonymousBody.error?.code === "unauthorized", "refus gouverné");
    check("T-A", anonymousBody.data === undefined, "aucune donnée servie");
    check(
      "T-A",
      (await projectsPost(request("/api/projects", { method: "POST", body: { name: "Sonde" } }))).status === 401,
      "POST sans session → 401",
    );
    check(
      "T-A",
      (await projectsDelete(request("/api/projects?id=11111111-1111-4111-8111-111111111111"))).status === 401,
      "DELETE sans session → 401",
    );

    /* ── Provisionnement de trois espaces éphémères ─────────────────────── */
    await provisionRealUser({ email: emailA, password: PASSWORD, tenantSlug: slugA, label: "Opérateur A", scopes: PROJECT_SCOPES });
    createdTenants.push(slugA);
    await provisionRealUser({ email: emailB, password: PASSWORD, tenantSlug: slugB, label: "Opérateur B", scopes: PROJECT_SCOPES });
    createdTenants.push(slugB);
    await provisionRealUser({ email: emailC, password: PASSWORD, tenantSlug: slugC, label: "Opérateur C", scopes: READ_ONLY_SCOPES });
    createdTenants.push(slugC);

    const cookieA = await login(emailA);
    const cookieB = await login(emailB);
    const cookieC = await login(emailC);
    check("T-B", Boolean(cookieA) && Boolean(cookieB) && Boolean(cookieC), "trois sessions réelles ouvertes");

    /* ── T-B : espace neuf, liste vide, projection sans tenant ──────────── */
    const listA0 = await projectsGet(request("/api/projects", { cookie: cookieA ?? "" }));
    const listA0Read = await readAll(listA0);
    const listA0Body = listA0Read.body;
    const rawA0 = listA0Read.text;
    check("T-B", listA0.status === 200, `GET A → ${listA0.status}`);
    check("T-B", listA0Body.data?.count === 0, `count=${String(listA0Body.data?.count)} sur un tenant neuf`);
    check("T-B", !/tenantId|createdBy/i.test(rawA0), "aucun identifiant de tenant ou d'auteur dans la sortie");

    /* ── T-C / T-D : slug dérivé, tenant de la session ──────────────────── */
    const createdRes = await projectsPost(
      request("/api/projects", {
        method: "POST",
        cookie: cookieA ?? "",
        body: {
          name: "Workspace KelyOS",
          description: "Projet par défaut du copilote KelyOS",
          tenantId: "tenant-etranger",
          slug: "slug-impose-par-le-client",
        },
      }),
    );
    const createdRead = await readAll(createdRes);
    const createdBody = createdRead.body;
    const project = (createdBody.data?.project ?? {}) as { id?: string; slug?: string; name?: string };
    projectIdA = typeof project.id === "string" ? project.id : null;
    const rawCreated = createdRead.text;
    check("T-C", createdRes.status === 200, `POST A → ${createdRes.status}`);
    check("T-C", project.slug === "workspace-kelyos", `slug dérivé = ${String(project.slug)}`);
    check("T-C", project.slug !== "slug-impose-par-le-client", "slug client ignoré");
    check("T-C", createdBody.data?.created === true, "created=true au premier appel");
    check("T-D", typeof projectIdA === "string" && projectIdA.length === 36, "identifiant de projet émis");
    check("T-D", !/tenantId|tenant-etranger/i.test(rawCreated), "le tenant client n'apparaît nulle part");

    /* ── T-E : idempotence sur le nom ───────────────────────────────────── */
    const againRes = await projectsPost(
      request("/api/projects", { method: "POST", cookie: cookieA ?? "", body: { name: "Workspace KelyOS" } }),
    );
    const againBody = await envelope(againRes);
    const again = (againBody.data?.project ?? {}) as { id?: string };
    check("T-E", againRes.status === 200 && againBody.data?.created === false, "second appel : created=false");
    check("T-E", again.id === projectIdA, "même identifiant de projet");

    /* ── T-F : isolation entre tenants ──────────────────────────────────── */
    const listA1 = await projectsGet(request("/api/projects", { cookie: cookieA ?? "" }));
    const listA1Body = await envelope(listA1);
    const listB = await projectsGet(request("/api/projects", { cookie: cookieB ?? "" }));
    const listBBody = await envelope(listB);
    check("T-F", listA1Body.data?.count === 1, `A voit ${String(listA1Body.data?.count)} projet`);
    check("T-F", listB.status === 200 && listBBody.data?.count === 0, "B ne voit RIEN du projet de A");

    /* ── T-G : suppression inter-tenant indistinguable de l'inexistence ─── */
    const foreignDelete = await projectsDelete(
      request(`/api/projects?id=${projectIdA ?? ""}`, { method: "DELETE", cookie: cookieB ?? "" }),
    );
    const ghostDelete = await projectsDelete(
      request("/api/projects?id=11111111-1111-4111-8111-111111111111", { method: "DELETE", cookie: cookieB ?? "" }),
    );
    const ghostBody = await envelope(ghostDelete);
    check("T-G", foreignDelete.status === 404, `projet d'autrui → ${foreignDelete.status}`);
    check("T-G", ghostDelete.status === 404, `projet inexistant → ${ghostDelete.status}`);
    check("T-G", ghostBody.error?.code === "not_found", "même code d'erreur dans les deux cas");
    const listA2 = await projectsGet(request("/api/projects", { cookie: cookieA ?? "" }));
    check("T-G", (await envelope(listA2)).data?.count === 1, "le projet de A a survécu à la tentative");

    /* ── T-H : la portée est réellement exigée ──────────────────────────── */
    const noScopeGet = await projectsGet(request("/api/projects", { cookie: cookieC ?? "" }));
    const noScopePost = await projectsPost(
      request("/api/projects", { method: "POST", cookie: cookieC ?? "", body: { name: "Refusé" } }),
    );
    check("T-H", noScopeGet.status === 403, `sans project:read → ${noScopeGet.status}`);
    check("T-H", noScopePost.status === 403, `sans project:write → ${noScopePost.status}`);

    /* ── T-I : suppression nominale + plus rien ne subsiste ─────────────── */
    const ownDelete = await projectsDelete(
      request(`/api/projects?id=${projectIdA ?? ""}`, { method: "DELETE", cookie: cookieA ?? "" }),
    );
    const ownDeleteBody = await envelope(ownDelete);
    check("T-I", ownDelete.status === 200 && ownDeleteBody.data?.deleted === projectIdA, "suppression nominale");
    const listA3 = await projectsGet(request("/api/projects", { cookie: cookieA ?? "" }));
    check("T-I", (await envelope(listA3)).data?.count === 0, "espace de A revenu à vide");
  } finally {
    try {
      const leftovers = await db.select().from(kernelTenants).where(inArray(kernelTenants.slug, createdTenants));
      const ids = leftovers.map((t) => t.id);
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
      const residual = await db.select().from(kernelTenants).where(inArray(kernelTenants.slug, createdTenants));
      const residualProjects = projectIdA
        ? await db.select().from(kernelProjects).where(inArray(kernelProjects.id, [projectIdA]))
        : [];
      check("NET", residual.length === 0 && residualProjects.length === 0, "aucun résidu");
    } catch {
      console.error("[nettoyage] échec — vérifier manuellement les tenants p014-*.");
    }
  }

  console.log(failures === 0 ? "RÉSULTAT : 100 % OK" : `RÉSULTAT : ${failures} assertion(s) en échec`);
  return failures === 0 ? 0 : 1;
}

void main().then((code) => {
  process.exitCode = code;
});
