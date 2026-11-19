import { NextRequest } from "next/server";
import { z } from "zod";

import { baseContext, runGuarded } from "@/lib/kernel/http";
import { resolveAuth, requireScope } from "@/lib/kernel/auth";
import { defaultStore } from "@/lib/kernel/store";
import { assertTrustedOrigin, sessionBearer } from "@/lib/kernel/cookies";
import { mustParse } from "@/lib/kernel/contracts";
import { KernelError } from "@/lib/kernel/errors";
import { SCOPE } from "@/lib/kernel/types";
import { isRegenPath, REGENERABLE_DOCS } from "@/lib/atelier/docs";
import { MAX_DOC_CHARS } from "@/lib/atelier/errors";
import { assertDocPath, getDoc, getProjectRow, upsertDoc } from "@/lib/atelier/store";

export const dynamic = "force-dynamic";

/**
 * /api/atelier/projects/[id]/docs/[...path] — documents Markdown (specs/069).
 *
 *  GET  [...path]        → { doc } avec corps (scope atelier:read)
 *  PUT  [...path]        → édition humaine { body } : version++,
 *                          generated_by='user' (scope atelier:write)
 *  POST [...path]/regen  → régénère le doc si un générateur existe
 *                          (REGENERABLE_DOCS ; sinon 422 `no_generator`).
 *                          Le dernier segment `regen` est le verbe,
 *                          jamais une partie du chemin.
 *
 * Le chemin est re-validé par `assertDocPath` (extension .md, pas de `..`),
 * et chaque requête est bornée au (tenant, principal) de la session :
 * 404 sur absence OU appartenance croisée.
 */

const EditBodySchema = z.object({ body: z.string().min(1).max(MAX_DOC_CHARS) });

/** Décode le catch-all : `docs/cdc.md` → "docs/cdc.md" ; `regen` en dernier segment = verbe. */
function splitPath(segments: string[]): { docPath: string; regen: boolean } {
  const joined = segments.join("/");
  if (segments.length > 0 && segments[segments.length - 1] === "regen") {
    return { docPath: segments.slice(0, -1).join("/"), regen: true };
  }
  return { docPath: joined, regen: false };
}

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string; path: string[] }> },
) {
  const ctx = baseContext(req);
  return runGuarded(ctx, async (c) => {
    const auth = await resolveAuth(sessionBearer(req), defaultStore());
    requireScope(auth.principal, SCOPE.atelierRead);
    c.auth = auth;

    const { id, path } = await params;
    const { docPath, regen } = splitPath(path ?? []);
    if (regen) throw KernelError.invalidInput("Verbe « regen » réservé à POST.");
    const doc = await getDoc(auth.tenant.id, auth.principal.id, id, docPath);
    return { doc };
  });
}

export async function PUT(
  req: NextRequest,
  { params }: { params: Promise<{ id: string; path: string[] }> },
) {
  const ctx = baseContext(req);
  return runGuarded(ctx, async (c) => {
    assertTrustedOrigin(req);
    const auth = await resolveAuth(sessionBearer(req), defaultStore());
    requireScope(auth.principal, SCOPE.atelierWrite);
    c.auth = auth;

    const { id, path } = await params;
    const { docPath, regen } = splitPath(path ?? []);
    if (regen) throw KernelError.invalidInput("Verbe « regen » réservé à POST.");

    let body: unknown;
    try {
      body = await req.json();
    } catch {
      throw KernelError.invalidInput("Corps JSON invalide.");
    }
    const input = mustParse(EditBodySchema, body);

    // L'édition exige que le doc existe : on le lit d'abord (404 cross-tenant
    // ou absent), puis on réécrit via upsert (version++, generated_by='user').
    const existing = await getDoc(auth.tenant.id, auth.principal.id, id, docPath);
    const doc = await upsertDoc(auth.tenant.id, auth.principal.id, id, {
      path: docPath,
      title: existing.title,
      body: input.body,
      generatedBy: "user",
      provenance: existing.provenance,
    });
    return { doc };
  });
}

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string; path: string[] }> },
) {
  const ctx = baseContext(req);
  return runGuarded(ctx, async (c) => {
    assertTrustedOrigin(req);
    const auth = await resolveAuth(sessionBearer(req), defaultStore());
    requireScope(auth.principal, SCOPE.atelierWrite);
    c.auth = auth;

    const { id, path } = await params;
    const { docPath, regen } = splitPath(path ?? []);
    if (!regen) throw KernelError.invalidInput("POST réservé à la régénération : …/docs/<path>/regen.");
    assertDocPath(docPath);

    // La régénération passe par le même dispatch que le pipeline :
    // tout doc listé dans REGENERABLE_DOCS a un générateur, les autres
    // (docs écrits à la main, fichiers hors liste) sont refusés nommément.
    if (!isRegenPath(docPath)) {
      throw KernelError.unprocessable("Ce document n'a pas de générateur.", { reason: "no_generator" });
    }
    const project = await getProjectRow(auth.tenant.id, auth.principal.id, id);
    const gen = REGENERABLE_DOCS[docPath];
    const generated = await gen.generate(project, { tenantId: auth.tenant.id, principalId: auth.principal.id });
    const doc = await getDoc(auth.tenant.id, auth.principal.id, id, docPath);
    return { doc: { ...doc, version: generated.version } };
  });
}
