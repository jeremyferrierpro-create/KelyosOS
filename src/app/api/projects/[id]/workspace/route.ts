import { NextRequest, NextResponse } from "next/server";
import { baseContext, runGuarded } from "@/lib/kernel/http";
import { ok } from "@/lib/kernel/envelope";
import { CORRELATION_HEADER } from "@/lib/kernel/config";
import { resolveAuth, requireScope } from "@/lib/kernel/auth";
import { defaultStore } from "@/lib/kernel/store";
import { assertTrustedOrigin, sessionBearer } from "@/lib/kernel/cookies";
import { KernelError } from "@/lib/kernel/errors";
import { SCOPE } from "@/lib/kernel/types";
import { parseProvisionBody } from "@/lib/projects/workspace-input";
import { provisionWorkspaceRoot, readWorkspaceState } from "@/lib/workspace/admin";

export const dynamic = "force-dynamic";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * /api/projects/:id/workspace — état et provisionnement de l'ATELIER d'un projet
 * (feature 039 / C-118, T010/T011). Route GOUVERNÉE, calquée sur `/api/projects` :
 *
 *   GET  → l'état RÉEL de la racine, en quatre valeurs honnêtes (`project:read`)
 *   POST → provisionnement ATOMIQUE d'un dossier d'atelier (`project:write`)
 *
 * Trois règles de sécurité, non négociables :
 *   - le TENANT vient de la session, jamais de la requête : la portée d'un projet est
 *     jugée par le dépôt (`readWorkspaceState`/`provisionWorkspaceRoot` scopent `tenant_id`) ;
 *   - anti-énumération (FR-006) : un `id` inconnu et un projet d'un AUTRE tenant rendent
 *     le MÊME `404` — la route ne confirme jamais qu'un espace existe ailleurs ;
 *   - l'état est LU côté serveur et projeté tel quel ; le client ne DÉDUIT rien
 *     (FR-015, D7). Une racine mère absente → `unreadable`, jamais un `provisioned` supposé.
 *
 * Un `projectId` non-UUID est une entrée malformée (`400`), pas un signal d'existence.
 */
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = baseContext(req);
  return runGuarded(ctx, async (c) => {
    const auth = await resolveAuth(sessionBearer(req), defaultStore());
    requireScope(auth.principal, SCOPE.projectRead);
    c.auth = auth;

    const { id } = await params;
    if (!UUID_RE.test(id)) throw KernelError.invalidInput("Identifiant de projet invalide.");

    const state = await readWorkspaceState(auth.tenant.id, id);
    if (!state.found) throw KernelError.notFound("Projet introuvable.");

    switch (state.state) {
      case "provisioned":
        return { state: "provisioned", root: state.root };
      case "missing":
        return { state: "missing" };
      case "refused":
        return { state: "refused", refusal: state.refusal };
      case "unreadable":
        // Nu : on ne propage ni le motif interne ni une racine. FR-014 : mère absente.
        return { state: "unreadable" };
    }
  });
}

/**
 * Provisionnement d'atelier : acte gouverné, tracé, et surtout UNIQUE.
 *
 * Le corps n'apporte qu'une pièce pilotée par l'humain — le `folderName` — validée PAR la
 * règle pure `parseProvisionBody` (un refus nommé → `422` porteur du code exact, SANS
 * écriture). La route ne compose aucun chemin et ne touche aucun disque : la réclamation
 * atomique (`UPDATE … WHERE workspace_root IS NULL`) et la création du dossier vivent dans
 * `provisionWorkspaceRoot`, qui refuse TOUT avant d'écrire quoi que ce soit (FR-008/FR-013).
 */
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = baseContext(req);
  return runGuarded(ctx, async (c) => {
    assertTrustedOrigin(req);
    const auth = await resolveAuth(sessionBearer(req), defaultStore());
    requireScope(auth.principal, SCOPE.projectWrite);
    c.auth = auth;

    const { id } = await params;
    if (!UUID_RE.test(id)) throw KernelError.invalidInput("Identifiant de projet invalide.");

    let body: unknown;
    try {
      body = await req.json();
    } catch {
      throw KernelError.invalidInput("Corps JSON invalide.");
    }
    const parsed = parseProvisionBody(body);
    if (!parsed.ok) {
      // Refus NOMMÉ rendu tel quel (FR-016) — jamais gommé en message générique.
      throw KernelError.unprocessable(`Nom de dossier refusé : ${parsed.refusal}.`, { refusal: parsed.refusal });
    }

    const result = await provisionWorkspaceRoot(auth.tenant.id, id, parsed.folderName);
    switch (result.kind) {
      case "provisioned":
        // 201 : une RESSOURCE (l'atelier) est créée par cet acte, une seule fois.
        return NextResponse.json(
          ok(ctx, { state: "provisioned", root: result.root }),
          { status: 201, headers: { [CORRELATION_HEADER]: ctx.correlationId } },
        );
      case "already_provisioned":
        throw new KernelError("conflict", "Atelier déjà provisionné.", { refusal: "already_provisioned" });
      case "not_found":
        throw KernelError.notFound("Projet introuvable.");
      case "refusal":
        throw KernelError.unprocessable(`Provisionnement refusé : ${result.refusal}.`, { refusal: result.refusal });
    }
  });
}
