import { NextRequest } from "next/server";
import { baseContext, runGuarded } from "@/lib/kernel/http";
import { resolveAuth, requireScope } from "@/lib/kernel/auth";
import { defaultStore } from "@/lib/kernel/store";
import { assertTrustedOrigin, sessionBearer } from "@/lib/kernel/cookies";
import { mustParse, paramsToObject, PaginationSchema } from "@/lib/kernel/contracts";
import { KernelError } from "@/lib/kernel/errors";
import { SCOPE } from "@/lib/kernel/types";
import { ProjectCreateInputSchema, ProjectUpdateInputSchema } from "@/lib/projects/project-input";
import { deleteProject, ensureProject, listProjects, updateProject } from "@/lib/projects/repository";

export const dynamic = "force-dynamic";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * /api/projects — socle Projet/Workspace GOUVERNÉ (feature 014).
 *
 *  GET    → liste les projets du TENANT de l'appelant   (scope `project:read`)
 *  POST   → crée (ou retrouve) un projet dans ce tenant (scope `project:write`)
 *  PATCH  → renomme / décrit / archive un projet        (scope `project:write`)
 *  DELETE → supprime un projet de ce tenant             (scope `project:write`)
 *
 * CE QUI A CHANGÉ, ET POURQUOI. Cette route servait auparavant la table `projects`
 * sans session, sans portée et sans tenant : n'importe quel visiteur pouvait lister,
 * créer et supprimer, et le slug était unique globalement. Elle est désormais :
 *   - authentifiée (`sessionBearer` → `resolveAuth`) : sans session, 401 ;
 *   - autorisée par portée : `project:read` / `project:write`, décidées en base ;
 *   - bornée au tenant de la session : le tenant n'est JAMAIS lu dans la requête, il
 *     est le premier argument du dépôt — un `tenantId` envoyé par le client est ignoré
 *     faute d'être lu quelque part ;
 *   - protégée en écriture par la garde d'origine (CSRF same-origin) ;
 *   - rendue dans l'enveloppe gouvernée (corrélation, code d'erreur, aucun secret).
 *
 * La suppression ne distingue pas « inexistant » de « appartient à un autre tenant » :
 * les deux répondent 404. Un tenant ne peut donc pas sonder l'existence d'un espace tiers.
 */
export async function GET(req: NextRequest) {
  const ctx = baseContext(req);
  return runGuarded(ctx, async (c) => {
    const auth = await resolveAuth(sessionBearer(req), defaultStore());
    requireScope(auth.principal, SCOPE.projectRead);
    c.auth = auth;

    const { limit } = mustParse(PaginationSchema, paramsToObject(req.nextUrl.searchParams));
    const projects = await listProjects(auth.tenant.id, limit);
    return { count: projects.length, projects };
  });
}

export async function POST(req: NextRequest) {
  const ctx = baseContext(req);
  return runGuarded(ctx, async (c) => {
    assertTrustedOrigin(req);
    const auth = await resolveAuth(sessionBearer(req), defaultStore());
    requireScope(auth.principal, SCOPE.projectWrite);
    c.auth = auth;

    let body: unknown;
    try {
      body = await req.json();
    } catch {
      throw KernelError.invalidInput("Corps JSON invalide.");
    }
    const input = mustParse(ProjectCreateInputSchema, body);

    const { project, created } = await ensureProject(auth.tenant.id, input, auth.principal.id);
    // `created:false` = le projet de même nom existait déjà dans ce tenant : idempotent.
    return { project, created };
  });
}

export async function PATCH(req: NextRequest) {
  const ctx = baseContext(req);
  return runGuarded(ctx, async (c) => {
    assertTrustedOrigin(req);
    const auth = await resolveAuth(sessionBearer(req), defaultStore());
    requireScope(auth.principal, SCOPE.projectWrite);
    c.auth = auth;

    const raw = req.nextUrl.searchParams.get("id");
    if (!raw) throw KernelError.invalidInput("Paramètre 'id' requis.");
    if (!UUID_RE.test(raw)) throw KernelError.invalidInput("Identifiant de projet invalide.");

    let body: unknown;
    try {
      body = await req.json();
    } catch {
      throw KernelError.invalidInput("Corps JSON invalide.");
    }
    const patch = mustParse(ProjectUpdateInputSchema, body);

    const project = await updateProject(auth.tenant.id, raw, patch);
    if (!project) throw KernelError.notFound("Projet introuvable.");
    return { project };
  });
}

export async function DELETE(req: NextRequest) {
  const ctx = baseContext(req);
  return runGuarded(ctx, async (c) => {
    assertTrustedOrigin(req);
    const auth = await resolveAuth(sessionBearer(req), defaultStore());
    requireScope(auth.principal, SCOPE.projectWrite);
    c.auth = auth;

    const raw = req.nextUrl.searchParams.get("id");
    if (!raw) throw KernelError.invalidInput("Paramètre 'id' requis.");
    if (!UUID_RE.test(raw)) throw KernelError.invalidInput("Identifiant de projet invalide.");

    const deleted = await deleteProject(auth.tenant.id, raw);
    if (!deleted) throw KernelError.notFound("Projet introuvable.");
    return { deleted: raw };
  });
}
