/**
 * Feature 025 (P061) / T012 — /api/chat réécrite MINCE. Rupture ratifiée D4 (29/10/2026) :
 *
 *   - `apiKey` REFUSÉ depuis le navigateur : un corps qui le porte → `400 invalid_request`,
 *     motif écrit « la clé ne peut pas venir du navigateur ». La clé vient du SERVEUR only
 *     (`credentials.readCredential` → settings chiffrés AES‑256‑GCM, déplacé depuis ici) ;
 *   - session OBLIGATOIRE : sans session → `401` du noyau, avant le moindre fetch sortant ;
 *   - l'appel part par la PASSERELLE (`llm.openai`/`llm.anthropic` : déclaration, délai,
 *     borne, assainissement — plus de `fetch` direct dans ce fichier) ;
 *   - la forme de SUCCÈS est conservée : `{text}` (contrat § 5 — seul le refus s'ajoute).
 *
 * Écarts consignés (clôture C-104) : `ratelimit` « conservé » — mesuré : l'ancienne route
 * n'en portait AUCUN et le limiter du noyau est celui des tentatives de connexion ; la garde
 * d'usage réelle ici est la session + le timeout déclaré du connecteur. Le `model` du
 * navigateur reste accepté : il n'est ni une destination ni un secret (liste fermée = suite).
 */
import { NextRequest, NextResponse } from "next/server";
import { baseContext, runGuarded } from "@/lib/kernel/http";
import { resolveAuth } from "@/lib/kernel/auth";
import { defaultStore } from "@/lib/kernel/store";
import { assertTrustedOrigin, sessionBearer } from "@/lib/kernel/cookies";
import { KernelError } from "@/lib/kernel/errors";
import { connectorById } from "@/lib/connectors/declarations";
import { readCredential } from "@/lib/connectors/credentials";
import { callUpstream } from "@/lib/connectors/gateway";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Erreurs dans l'ancienne forme `{error}` de la route : la chaîne appelante est préservée. */
function legacyError(message: string, status: number): NextResponse {
  return NextResponse.json({ error: message }, { status });
}

/** Extrait le texte assistant de la réponse assainie du fournisseur, par provider. */
function extractText(provider: "openai" | "anthropic", data: unknown): string {
  const d = data as Record<string, unknown>;
  if (provider === "anthropic") {
    const content = Array.isArray(d.content) ? d.content : [];
    return content.map((c) => ((c as { text?: string }).text ?? "")).join("");
  }
  const choices = Array.isArray(d.choices) ? d.choices : [];
  return ((choices[0] as { message?: { content?: string } })?.message?.content ?? "");
}

export async function POST(req: NextRequest) {
  const ctx = baseContext(req);
  return runGuarded(ctx, async () => {
    assertTrustedOrigin(req);
    // 1. Session obligatoire — fail-closed avant tout fetch sortant (contrat § 4.1 transposé).
    // Le contexte résolu n'est pas consommé ici : seul l'effet compte (401 du noyau par throw).
    await resolveAuth(sessionBearer(req), defaultStore());

    // 2. Corps : `{provider, system, prompt, history}` conservés ; `apiKey` REFUSÉ (D4).
    let body: Record<string, unknown>;
    try {
      const parsed = await req.json();
      body = (typeof parsed === "object" && parsed !== null ? parsed : {}) as Record<string, unknown>;
    } catch {
      throw KernelError.invalidInput("Corps JSON invalide.", { code: "invalid_request" });
    }
    if ("apiKey" in body) {
      throw KernelError.invalidInput("Refusé : la clé ne peut pas venir du navigateur. Elle se stocke côté serveur (Réglages → clé chiffrée).", {
        code: "invalid_request",
        reason: "apiKey_navigateur",
      });
    }
    const provider: "openai" | "anthropic" = body.provider === "anthropic" ? "anthropic" : "openai";
    const system = typeof body.system === "string" ? body.system : "";
    const prompt = typeof body.prompt === "string" ? body.prompt : "";
    const history = Array.isArray(body.history) ? body.history.slice(-10) : [];
    const model = typeof body.model === "string" ? body.model.slice(0, 80) : undefined;
    if (!prompt.trim()) {
      throw KernelError.invalidInput("Prompt requis.", { code: "invalid_request" });
    }

    // 3. Clé serveur only (déplacée depuis ici — même priorité env → settings chiffrés).
    const keyName = provider === "openai" ? "OPENAI_API_KEY" : "ANTHROPIC_API_KEY";
    const cred = await readCredential(keyName);
    if (!cred.ok) {
      return legacyError(
        "Clé API absente — stocke-la sur le serveur (Réglages → clé chiffrée).",
        400,
      );
    }

    // 4. Appel par la PASSERELLE : déclaration fermée, délai réel, borne, assainissement.
    const decl = connectorById(provider === "openai" ? "llm.openai" : "llm.anthropic");
    if (!decl) throw new KernelError("unavailable", "Connecteur non déclaré.");
    const params: Record<string, unknown> = { system, prompt, history, ...(model ? { model } : {}) };
    const outcome = await callUpstream(decl, "complete", params, cred.value, {
      fetchImpl: fetch,
      correlationId: ctx.correlationId,
    });

    if (!outcome.ok) {
      if (outcome.reason === "blocked") {
        return legacyError("Clé API absente — stocke-la sur le serveur (Réglages → clé chiffrée).", 400);
      }
      if (outcome.reason === "upstream_timeout") {
        return legacyError("Le fournisseur a dépassé son délai déclaré.", 504);
      }
      if (outcome.reason === "upstream_too_large") {
        return legacyError("La réponse du fournisseur dépasse la borne déclarée.", 413);
      }
      if (outcome.reason === "upstream_error") {
        return legacyError(outcome.message || "Erreur du fournisseur.", 502);
      }
      return legacyError(outcome.reason === "upstream_unreachable" ? outcome.message : "Passerelle : appel impossible.", 502);
    }

    // 5. Succès : ANCIENNE forme préservée — NextResponse passe through `runGuarded`.
    return NextResponse.json({ text: extractText(provider, outcome.data) });
  });
}
