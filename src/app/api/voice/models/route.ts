/**
 * /api/voice/models — spec 060 / T041 (FR-013) : mapping configurable
 * rôles vocaux → modèles Ollama, via la table `settings` existante.
 *
 * GET  (voice:read)  → rôles + modèle effectif + source (setting|default)
 *                      + catalogue Ollama mesuré.
 * PUT  (voice:write) → { role, model } : validation catalogue FERMÉ côté
 *                      serveur — le modèle doit exister dans `/api/tags`
 *                      mesuré, jamais sur parole du client.
 *
 * Limite honnête héritée de `/api/settings` : la table `settings` est
 * GLOBALE (pas de tenant_id) — ce réglage vaut pour l'installation, pas
 * par locataire. Consigné, pas masqué.
 */
import { NextRequest, NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { baseContext, runGuarded } from "@/lib/kernel/http";
import { resolveAuth, requireScope } from "@/lib/kernel/auth";
import { defaultStore } from "@/lib/kernel/store";
import { assertTrustedOrigin, sessionBearer } from "@/lib/kernel/cookies";
import { SCOPE } from "@/lib/kernel/types";
import { KernelError } from "@/lib/kernel/errors";
import { getDb, isDatabaseConfigured, settings } from "@/lib/db";
import { VRAM_ROLE_POLICY } from "@/lib/voice/vram-budget";
import {
  VOICE_MODEL_ROLES,
  modelSettingKey,
  ollamaModelCatalogue,
  resolveRoleModels,
  validateModelChoice,
  type VoiceModelRole,
} from "@/lib/voice/model-roles";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function defaultsFor(): Record<VoiceModelRole, string> {
  return {
    brain: VRAM_ROLE_POLICY.brain.model ?? "qwen3:1.7b",
    memory: VRAM_ROLE_POLICY.memory.model ?? "nomic-embed-text",
    code: VRAM_ROLE_POLICY.code.model ?? "qwen2.5-coder:3b",
  };
}

async function readSettingRows(): Promise<Array<{ key: string; value: string }>> {
  if (!isDatabaseConfigured()) return [];
  const rows = await getDb()
    .select({ key: settings.key, value: settings.value, encrypted: settings.isEncrypted })
    .from(settings);
  return rows
    .filter((r) => !r.encrypted && r.value)
    .map((r) => ({ key: r.key, value: r.value as string }));
}

export async function GET(req: NextRequest) {
  const ctx = baseContext(req);
  return runGuarded(ctx, async (c) => {
    const auth = await resolveAuth(sessionBearer(req), defaultStore());
    requireScope(auth.principal, SCOPE.voiceRead);
    c.auth = auth;

    const [cat, rows] = await Promise.all([ollamaModelCatalogue(), readSettingRows()]);
    const roles = resolveRoleModels(rows, new Set(cat.models), defaultsFor());
    return NextResponse.json({
      ok: true,
      roles,
      catalogue: cat.ok ? cat.models : null, // null = Ollama injoignable, honnêtement
      catalogueAvailable: cat.ok,
      rolesAdmitted: VOICE_MODEL_ROLES,
    });
  });
}

export async function PUT(req: NextRequest) {
  const ctx = baseContext(req);
  return runGuarded(ctx, async (c) => {
    assertTrustedOrigin(req);
    const auth = await resolveAuth(sessionBearer(req), defaultStore());
    requireScope(auth.principal, SCOPE.voiceWrite);
    c.auth = auth;
    if (!isDatabaseConfigured()) throw KernelError.unavailable("Persistance des réglages indisponible.");

    let body: { role?: unknown; model?: unknown };
    try {
      body = await req.json();
    } catch {
      throw KernelError.invalidInput("Corps JSON requis.");
    }
    const role = typeof body.role === "string" ? body.role : "";
    const model = typeof body.model === "string" ? body.model : "";

    // Catalogue fermé MESURÉ — jamais le catalogue déclaré par le client.
    const cat = await ollamaModelCatalogue();
    if (!cat.ok) throw KernelError.unavailable("Catalogue Ollama injoignable — réglage impossible à valider.");
    const v = validateModelChoice(role, model, new Set(cat.models));
    if (!v.ok) throw KernelError.unprocessable(v.reason);

    const key = modelSettingKey(role as VoiceModelRole);
    await getDb()
      .insert(settings)
      .values({ key, value: model.trim(), isEncrypted: false, updatedAt: new Date() })
      .onConflictDoUpdate({ target: settings.key, set: { value: model.trim(), updatedAt: new Date() } });

    return NextResponse.json({ ok: true, role, model: model.trim(), key });
  });
}
