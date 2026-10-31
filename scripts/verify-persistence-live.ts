/**
 * Feature 015 — preuve LIVE de la persistance GOUVERNÉE (missions + artefacts).
 *
 * Ce script touche la base réelle (Neon) et exécute les handlers de route importés
 * directement, avec de vrais cookies de session. Il prouve, dans l'ordre :
 *   T-A  sans session, les cinq verbes répondent 401 (la faille d'origine est fermée) ;
 *   T-B  une mission créée avec un espace RÉEL est acceptée et rangée dans
 *        `kernel_project_id` — alors que le `project_id` legacy resterait refusé par sa
 *        clé étrangère (régression de la feature 014 refermée) ;
 *   T-C  sans espace, le lien est nul et rien n'est inventé ;
 *   T-D  l'artefact est enregistré dans le tenant, lié à la mission et à l'espace, avec
 *        un contenu INTÉGRAL et un checksum SHA-256 conforme ;
 *   T-E  l'isolation tient : A est invisible depuis B, et B ne peut pas se rattacher à
 *        la mission ni à l'espace de A ;
 *   T-F  la portée est réellement exigée (tenant sans `mission:*` → 403) ;
 *   T-G  suppression inter-tenant indistinguable de l'inexistence (404), l'artefact de
 *        A survit ;
 *   T-H  suppression nominale, puis plus rien ne subsiste ;
 *   T-I  invariant de gel : `missions.project_id` et `artifacts.project_id` (colonnes
 *        legacy) n'ont JAMAIS été écrites par les routes gouvernées.
 *
 * Aucun mot de passe, jeton ou identifiant interne n'est journalisé. Tous les tenants
 * créés sont supprimés à la fin (nettoyage de secours inclus).
 *
 * Usage : node node_modules/tsx/dist/cli.mjs scripts/verify-persistence-live.ts
 */
import path from "node:path";
import { createHash } from "node:crypto";
import * as dotenv from "dotenv";
import { NextRequest } from "next/server";
import { and, eq, inArray } from "drizzle-orm";
import { getDb, isDatabaseConfigured } from "../src/lib/db";
import {
  artifacts as artifactsTable,
  kernelCredentials,
  kernelIdentities,
  kernelPrincipals,
  kernelProjects,
  kernelSessions,
  kernelTenants,
  missions as missionsTable,
} from "../src/lib/db/schema";
import { provisionRealUser } from "../src/lib/kernel/identities";
import { GET as projectsGet, POST as projectsPost } from "../src/app/api/projects/route";
import { GET as missionsGet, POST as missionsPost } from "../src/app/api/missions/route";
import {
  DELETE as artifactsDelete,
  GET as artifactsGet,
  POST as artifactsPost,
} from "../src/app/api/artifacts/route";
import { POST as loginPost } from "../src/app/api/auth/login/route";

const BASE = "http://localhost";
const PASSWORD = "verification-p015-2026";
const FULL_SCOPES = [
  "identity:read",
  "mission:read",
  "mission:write",
  "project:read",
  "project:write",
];
const NO_MISSION_SCOPES = ["identity:read", "project:read", "project:write"];

let failures = 0;

function check(label: string, condition: boolean, detail = ""): void {
  if (condition) {
    console.log(`[${label}] OK${detail ? ` — ${detail}` : ""}`);
  } else {
    failures += 1;
    console.error(`[${label}] KO${detail ? ` — ${detail}` : ""}`);
  }
}

interface Envelope {
  ok: boolean;
  data?: Record<string, unknown>;
  error?: { code?: string; message?: string };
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

/** Corps lu UNE seule fois (JSON + texte brut), pour inspecter la projection réelle. */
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
  const res = await loginPost(
    request("/api/auth/login", { method: "POST", body: { email, password: PASSWORD } }),
  );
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
  const slugA = `p015-a-${stamp}`;
  const slugB = `p015-b-${stamp}`;
  const slugC = `p015-c-${stamp}`;
  const emailA = `operateur-a-${stamp}@p015.test`;
  const emailB = `operateur-b-${stamp}@p015.test`;
  const emailC = `operateur-c-${stamp}@p015.test`;
  const createdTenants: string[] = [];
  const createdMissionIds: string[] = [];
  const createdArtifactIds: string[] = [];
  const createdProjectIds: string[] = [];

  const LONG_CONTENT = `# Rapport de mission\n\n${"ligne de contenu vérifiée\n".repeat(220)}`;

  try {
    /* ── T-A : sans session, tout est fermé ─────────────────────────────── */
    const anonGet = await missionsGet(request("/api/missions"));
    const anonGetBody = await readAll(anonGet);
    check("T-A", anonGet.status === 401, `GET /api/missions sans session → ${anonGet.status}`);
    check(
      "T-A",
      anonGetBody.body.error?.code === "unauthorized" && anonGetBody.body.data === undefined,
      "refus gouverné, aucune donnée",
    );
    check(
      "T-A",
      (await missionsPost(request("/api/missions", { method: "POST", body: { title: "T", goal: "G" } })))
        .status === 401,
      "POST /api/missions sans session → 401",
    );
    check(
      "T-A",
      (await artifactsGet(request("/api/artifacts"))).status === 401,
      "GET /api/artifacts sans session → 401",
    );
    check(
      "T-A",
      (
        await artifactsPost(
          request("/api/artifacts", { method: "POST", body: { title: "T", type: "doc", content: "x" } }),
        )
      ).status === 401,
      "POST /api/artifacts sans session → 401",
    );
    check(
      "T-A",
      (await artifactsDelete(request("/api/artifacts?id=11111111-1111-4111-8111-111111111111")))
        .status === 401,
      "DELETE /api/artifacts sans session → 401",
    );

    /* ── Provisionnement de trois espaces éphémères ─────────────────────── */
    await provisionRealUser({ email: emailA, password: PASSWORD, tenantSlug: slugA, label: "Opérateur A", scopes: FULL_SCOPES });
    createdTenants.push(slugA);
    await provisionRealUser({ email: emailB, password: PASSWORD, tenantSlug: slugB, label: "Opérateur B", scopes: FULL_SCOPES });
    createdTenants.push(slugB);
    await provisionRealUser({ email: emailC, password: PASSWORD, tenantSlug: slugC, label: "Opérateur C", scopes: NO_MISSION_SCOPES });
    createdTenants.push(slugC);

    const cookieA = await login(emailA);
    const cookieB = await login(emailB);
    const cookieC = await login(emailC);
    check("T-B", Boolean(cookieA) && Boolean(cookieB) && Boolean(cookieC), "trois sessions réelles ouvertes");

    const tenantA = (await db.select().from(kernelTenants).where(eq(kernelTenants.slug, slugA)))[0];

    /* ── T-B : mission liée à un espace RÉEL (kernel_projects) ──────────── */
    const projectRes = await projectsPost(
      request("/api/projects", { method: "POST", cookie: cookieA ?? "", body: { name: "Espace persistance" } }),
    );
    const projectBody = await readAll(projectRes);
    const projectId = ((projectBody.body.data?.project ?? {}) as { id?: string }).id ?? null;
    if (projectId) createdProjectIds.push(projectId);
    check("T-B", projectRes.status === 200 && Boolean(projectId), "espace créé pour A");

    const missionRes = await missionsPost(
      request("/api/missions", {
        method: "POST",
        cookie: cookieA ?? "",
        body: {
          projectId,
          title: "Audit des flux",
          goal: "Cartographier les flux du workspace",
          status: "completed",
          tenantId: "tenant-etranger",
        },
      }),
    );
    const missionRead = await readAll(missionRes);
    const mission = (missionRead.body.data?.mission ?? {}) as { id?: string; projectId?: string };
    const missionId = typeof mission.id === "string" ? mission.id : null;
    if (missionId) createdMissionIds.push(missionId);
    check("T-B", missionRes.status === 200, `POST /api/missions avec espace → ${missionRes.status}`);
    check("T-B", Boolean(missionId), "mission créée");
    check("T-B", mission.projectId === projectId, "la mission rend l'identifiant de l'espace gouverné");
    check("T-B", !/tenantId|tenant-etranger/i.test(missionRead.text), "le tenant client n'apparaît nulle part");

    // Vérification en base : le lien vit dans kernel_project_id, PAS dans project_id.
    const missionRow = missionId
      ? (await db.select().from(missionsTable).where(eq(missionsTable.id, missionId)))[0]
      : undefined;
    check("T-B", Boolean(missionRow), "mission réellement présente en base");
    check("T-B", missionRow?.kernelProjectId === projectId, "kernel_project_id = espace gouverné");
    check("T-I", missionRow?.projectId === null, "colonne legacy project_id restée NULLE (gel)");

    /* ── T-C : mission sans espace → lien nul, rien d'inventé ───────────── */
    const bareRes = await missionsPost(
      request("/api/missions", {
        method: "POST",
        cookie: cookieA ?? "",
        body: { title: "Mission orpheline", goal: "Sans espace" },
      }),
    );
    const bare = (await readAll(bareRes)).body.data?.mission as { id?: string; projectId?: string };
    if (bare?.id) createdMissionIds.push(bare.id);
    check("T-C", bareRes.status === 200, `POST sans espace → ${bareRes.status}`);
    check("T-C", bare?.projectId === null, "projectId nul plutôt qu'un espace inventé");

    /* ── T-D : artefact lié, contenu intégral, checksum réel ────────────── */
    const artifactRes = await artifactsPost(
      request("/api/artifacts", {
        method: "POST",
        cookie: cookieA ?? "",
        body: {
          projectId,
          missionId,
          title: "Rapport de mission",
          type: "doc",
          filePath: "rapport-mission.md",
          content: LONG_CONTENT,
          metadata: { authorAgent: "atlas" },
        },
      }),
    );
    const artifactRead = await readAll(artifactRes);
    const artifact = (artifactRead.body.data?.artifact ?? {}) as {
      id?: string;
      projectId?: string;
      missionId?: string;
      content?: string;
    };
    const artifactId = typeof artifact.id === "string" ? artifact.id : null;
    if (artifactId) createdArtifactIds.push(artifactId);
    check("T-D", artifactRes.status === 200, `POST /api/artifacts → ${artifactRes.status}`);
    check("T-D", artifact.content === LONG_CONTENT, `contenu intégral (${LONG_CONTENT.length} caractères)`);
    check("T-D", artifact.projectId === projectId && artifact.missionId === missionId, "liens conservés");

    const artifactRow = artifactId
      ? (await db.select().from(artifactsTable).where(eq(artifactsTable.id, artifactId)))[0]
      : undefined;
    const expected = createHash("sha256").update(LONG_CONTENT, "utf8").digest("hex");
    check("T-D", artifactRow?.checksum === expected, "checksum SHA-256 conforme au contenu stocké");
    check("T-I", artifactRow?.projectId === null, "colonne legacy project_id restée NULLE (gel)");
    check("T-I", missionRow?.tenantId === tenantA.id && artifactRow?.tenantId === tenantA.id, "propriétaire = tenant de A");

    /* ── T-E : isolation et refus de lien croisé ────────────────────────── */
    const missionsB = (await readAll(await missionsGet(request("/api/missions", { cookie: cookieB ?? "" }))))
      .body.data?.count;
    const artifactsB = (await readAll(await artifactsGet(request("/api/artifacts", { cookie: cookieB ?? "" }))))
      .body.data?.count;
    check("T-E", missionsB === 0 && artifactsB === 0, "B ne voit rien de A");

    const crossMission = await artifactsPost(
      request("/api/artifacts", {
        method: "POST",
        cookie: cookieB ?? "",
        body: { missionId, title: "Intrusion", type: "doc", content: "x" },
      }),
    );
    const crossProject = await missionsPost(
      request("/api/missions", {
        method: "POST",
        cookie: cookieB ?? "",
        body: { projectId, title: "Intrusion", goal: "x" },
      }),
    );
    check("T-E", crossMission.status === 404, `artefact sur mission d'autrui → ${crossMission.status}`);
    check("T-E", crossProject.status === 404, `mission dans l'espace d'autrui → ${crossProject.status}`);

    /* ── T-F : la portée est réellement exigée ──────────────────────────── */
    check(
      "T-F",
      (await missionsGet(request("/api/missions", { cookie: cookieC ?? "" }))).status === 403,
      "sans mission:read → 403",
    );
    check(
      "T-F",
      (
        await missionsPost(
          request("/api/missions", { method: "POST", cookie: cookieC ?? "", body: { title: "T", goal: "G" } }),
        )
      ).status === 403,
      "sans mission:write → 403",
    );

    /* ── T-G : suppression inter-tenant indistinguable ──────────────────── */
    const foreignDelete = await artifactsDelete(
      request(`/api/artifacts?id=${artifactId ?? ""}`, { method: "DELETE", cookie: cookieB ?? "" }),
    );
    const ghostDelete = await artifactsDelete(
      request("/api/artifacts?id=11111111-1111-4111-8111-111111111111", { method: "DELETE", cookie: cookieB ?? "" }),
    );
    check("T-G", foreignDelete.status === 404, `artefact d'autrui → ${foreignDelete.status}`);
    check("T-G", ghostDelete.status === 404, `artefact inexistant → ${ghostDelete.status}`);
    const artifactsA = (await readAll(await artifactsGet(request("/api/artifacts", { cookie: cookieA ?? "" }))))
      .body.data?.count;
    check("T-G", artifactsA === 1, "l'artefact de A a survécu à la tentative");

    /* ── T-H : suppression nominale ─────────────────────────────────────── */
    const ownDelete = await artifactsDelete(
      request(`/api/artifacts?id=${artifactId ?? ""}`, { method: "DELETE", cookie: cookieA ?? "" }),
    );
    const ownBody = await readAll(ownDelete);
    check("T-H", ownDelete.status === 200 && ownBody.body.data?.deleted === artifactId, "suppression nominale");
    const afterDelete = (await readAll(await artifactsGet(request("/api/artifacts", { cookie: cookieA ?? "" }))))
      .body.data?.count;
    check("T-H", afterDelete === 0, "artefacts de A revenus à vide");
  } finally {
    try {
      const leftovers = await db.select().from(kernelTenants).where(inArray(kernelTenants.slug, createdTenants));
      const ids = leftovers.map((t) => t.id);
      if (ids.length > 0) {
        const principals = await db.select().from(kernelPrincipals).where(inArray(kernelPrincipals.tenantId, ids));
        const principalIds = principals.map((p) => p.id);
        // Les missions et artefacts tombent avec le tenant (ON DELETE CASCADE).
        await db.delete(artifactsTable).where(inArray(artifactsTable.tenantId, ids));
        await db.delete(missionsTable).where(inArray(missionsTable.tenantId, ids));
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

      const residualTenants = await db.select().from(kernelTenants).where(inArray(kernelTenants.slug, createdTenants));
      const residualMissions = createdMissionIds.length
        ? await db.select().from(missionsTable).where(inArray(missionsTable.id, createdMissionIds))
        : [];
      const residualArtifacts = createdArtifactIds.length
        ? await db.select().from(artifactsTable).where(inArray(artifactsTable.id, createdArtifactIds))
        : [];
      const residualProjects = createdProjectIds.length
        ? await db
            .select()
            .from(kernelProjects)
            .where(and(inArray(kernelProjects.id, createdProjectIds)))
        : [];
      check(
        "NET",
        residualTenants.length === 0 &&
          residualMissions.length === 0 &&
          residualArtifacts.length === 0 &&
          residualProjects.length === 0,
        "aucun résidu",
      );
    } catch {
      console.error("[nettoyage] échec — vérifier manuellement les tenants p015-*.");
    }
  }

  console.log(failures === 0 ? "RÉSULTAT : 100 % OK" : `RÉSULTAT : ${failures} assertion(s) en échec`);
  return failures === 0 ? 0 : 1;
}

void main().then((code) => {
  process.exitCode = code;
});
