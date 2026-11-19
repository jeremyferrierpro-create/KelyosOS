import { NextRequest, NextResponse } from "next/server";

import { baseContext, runGuarded } from "@/lib/kernel/http";
import { resolveAuth, requireScope } from "@/lib/kernel/auth";
import { defaultStore } from "@/lib/kernel/store";
import { sessionBearer } from "@/lib/kernel/cookies";
import { KernelError } from "@/lib/kernel/errors";
import { SCOPE } from "@/lib/kernel/types";
import { assertDocPath, getDoc, getProjectRow } from "@/lib/atelier/store";
import { renderDocPdf } from "@/lib/atelier/pdf";
import { briefSchema } from "@/lib/atelier/brief";

export const dynamic = "force-dynamic";

/**
 * GET /api/atelier/projects/[id]/pdf?path=docs/cdc.md — PDF KelyOS du
 * document (specs/069 T037). Le chemin est re-validé (`assertDocPath`),
 * le doc lu sous (tenant, principal) — 404 cross-tenant comme partout.
 * Réponse : `application/pdf` streamé, cache borné par version du doc.
 * Scope `atelier:read` — lire un PDF n'est pas une écriture gouvernée.
 */
export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const ctx = baseContext(req);
  return runGuarded(ctx, async (c) => {
    const auth = await resolveAuth(sessionBearer(req), defaultStore());
    requireScope(auth.principal, SCOPE.atelierRead);
    c.auth = auth;

    const { id } = await params;
    const docPath = req.nextUrl.searchParams.get("path") ?? "";
    assertDocPath(docPath);

    const [project, doc] = await Promise.all([
      getProjectRow(auth.tenant.id, auth.principal.id, id),
      getDoc(auth.tenant.id, auth.principal.id, id, docPath),
    ]);
    const brief = briefSchema.safeParse(project.brief);
    if (!brief.success) {
      throw KernelError.unprocessable("Brief du projet illisible — PDF impossible.", {
        reason: "brief_invalid",
      });
    }

    const pdf = await renderDocPdf({
      projectId: id,
      projectName: project.name,
      brief: brief.data,
      docPath: doc.path,
      docTitle: doc.title,
      docVersion: doc.version,
      body: doc.body,
    });

    return new NextResponse(new Uint8Array(pdf), {
      status: 200,
      headers: {
        "content-type": "application/pdf",
        "content-disposition": `inline; filename="${doc.path.split("/").pop() ?? "doc"}.pdf"`,
        "cache-control": "private, no-store",
      },
    });
  });
}
