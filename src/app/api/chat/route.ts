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
import { routeCompletion, type CloudProviderId, type RoutePolicy } from "@/lib/connectors/router";
import { realRouteDepsResolved } from "@/lib/connectors/route-deps";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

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
    // `history` et `model` restent LUS (le corps ne change pas) : le routeur local-d'abord ne les consomme pas
    // encore — l'historique multi-tours du modèle local est une extension nommée, pas une régression déguisée.
    void (Array.isArray(body.history) ? body.history.slice(-10) : []);
    void (typeof body.model === "string" ? body.model.slice(0, 80) : undefined);
    if (!prompt.trim()) {
      throw KernelError.invalidInput("Prompt requis.", { code: "invalid_request" });
    }

    // 2bis. ROUTAGE LOCAL D'ABORD (moteur #20, gestes A/B de l'audit du 08/11/2026).
    //
    // Le LLM doit être **local, gratuit et illimité** : Ollama est interrogé en premier, et si `provider` est
    // ABSENT du corps, le cloud n'est **pas** une option (politique `local_only`). Le corps peut nommer une
    // politique (`policy`) ; toute valeur hors liste est refusée, jamais interprétée.
    const politiqueBrute = body.policy;
    const policy: RoutePolicy =
      politiqueBrute === undefined
        ? body.provider === undefined
          ? "local_only"
          : "local_first"
        : typeof politiqueBrute === "string" && (["local_first", "local_only", "cloud_only"] as const).includes(politiqueBrute as RoutePolicy)
          ? (politiqueBrute as RoutePolicy)
          : "local_only";
    const ordre: CloudProviderId[] =
      provider === "anthropic" ? ["llm.anthropic"] : provider === "openai" ? ["llm.openai"] : ["llm.openai", "llm.anthropic"];
    const deps = await realRouteDepsResolved(ordre);
    const routage = await routeCompletion(
      [system, prompt].filter((s) => s.trim().length > 0).join("\n\n"),
      deps,
      { policy, cloudOrder: ordre },
    );
    if (routage.ok) {
      // Forme de succès CONSERVÉE (`{text}`) : `provider`/`model` sont ADDITIFS — la chaîne appelante
      // ne les lit pas, et l'écran peut dire qui a répondu.
      return NextResponse.json({
        text: routage.text,
        provider: routage.provider,
        model: routage.model,
        attempts: routage.attempts.map((a) => ({ provider: a.provider, outcome: a.outcome })),
      });
    }
    // Échec : le code du contrat est rendu TEL QUEL (`budget_exceeded`, `model_unavailable`,
    // `local_unavailable`…), avec les tentatives nommées. Aucun repli silencieux vers l'ancienne voie.
    if (routage.code === "budget_exceeded") {
      return NextResponse.json({ error: routage.message, code: routage.code, attempts: routage.attempts }, { status: 429 });
    }
    if (routage.code === "policy_refused") {
      return NextResponse.json({ error: routage.message, code: routage.code, attempts: routage.attempts }, { status: 400 });
    }
    if (routage.code === "local_unavailable" || routage.code === "auth_failed") {
      return NextResponse.json(
        {
          error:
            routage.code === "local_unavailable"
              ? "Le modèle local n'a pas répondu. Démarre Ollama (`ollama serve`) ou autorise un repli cloud."
              : "Aucune clé serveur pour un fournisseur cloud — stocke-la (Réglages → clé chiffrée) ou reste en local.",
          code: routage.code,
          attempts: routage.attempts,
        },
        { status: routage.code === "auth_failed" ? 400 : 503 },
      );
    }
    return NextResponse.json(
      { error: routage.message, code: routage.code, attempts: routage.attempts },
      { status: 502 },
    );

  });
}
