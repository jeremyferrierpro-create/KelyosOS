import { NextRequest } from "next/server";
import { z } from "zod";
import { baseContext, runGuarded } from "@/lib/kernel/http";
import { resolveAuth, requireScope } from "@/lib/kernel/auth";
import { defaultStore } from "@/lib/kernel/store";
import { assertTrustedOrigin, sessionBearer } from "@/lib/kernel/cookies";
import { KernelError } from "@/lib/kernel/errors";
import { SCOPE } from "@/lib/kernel/types";
import { createOllamaProvider } from "@/lib/planner/providers/ollama";
import { KNOWN_OLLAMA_MODELS, modelForRole, plannerConfig, type OllamaModelRole } from "@/lib/planner/config";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * POST /api/brain/ollama — transport gouverné du Brain Ollama (051 US4), LECTURE SEULE.
 *
 * Corps : { system, prompt, history?, model? (liste fermée), role? (converse|tools|code) }.
 * - `mission:read` requis (penser = lire une capacité, pas exécuter).
 * - Bouclage `127.0.0.1:11434` uniquement ; modèle validé contre `KNOWN_OLLAMA_MODELS`.
 * - Échec = refus nommé à l'écran (`brain-unreachable`), JAMAIS `null` → simulation (FR-009).
 * - Le modèle réellement utilisé est NOMMÉ dans la réponse (traçabilité US4).
 */
const HistoryTurnSchema = z.object({
  role: z.enum(["user", "assistant"]),
  content: z.string().min(1).max(2000),
});

const BrainOllamaSchema = z.object({
  system: z.string().trim().min(1, "System requis.").max(4000, "System trop long (4000 max)."),
  prompt: z.string().trim().min(1, "Prompt requis.").max(4000, "Prompt trop long (4000 max)."),
  history: z.array(HistoryTurnSchema).max(10).optional().default([]),
  model: z.string().max(80).optional(),
  role: z.enum(["converse", "tools", "code"]).optional().default("converse"),
});

export async function POST(req: NextRequest) {
  return runGuarded(baseContext(req), async (c) => {
    assertTrustedOrigin(req);
    const auth = await resolveAuth(sessionBearer(req), defaultStore());
    requireScope(auth.principal, SCOPE.missionRead);
    c.auth = auth;

    const raw = await req.json().catch(() => {
      throw KernelError.invalidInput("Corps JSON invalide.");
    });
    const parsed = BrainOllamaSchema.safeParse(raw);
    if (!parsed.success) {
      throw KernelError.invalidInput(
        parsed.error.issues[0]?.message ?? "Demande invalide.",
        { fields: parsed.error.issues.map((i) => i.path.join(".")) },
      );
    }
    const { system, prompt, history, model, role } = parsed.data;

    // specs/064 FR-013 : les souvenirs du coffre sont injectés dans le
    // contexte du rôle `converse` — Kelyos « utilise » sa mémoire au lieu
    // de la subir. Borné (~6 faits, 700 car.) ; un échec mémoire ne bloque
    // jamais le cerveau.
    // T008 : le rôle `code` reçoit en plus les skills AIDF pertinents
    // (savoir-faire gouverné) — jamais les BLOCKED/OUTDATED (FR-010).
    let systemWithMemory = system;
    try {
      if (role === "converse") {
        const { recallFacts } = await import("@/lib/voice/memory-store");
        // B2 (audit) : plus de « récents » injectés d'office — seuls les
        // faits réellement pertinents à la demande entrent au contexte.
        const recalled = await recallFacts(auth.tenant.id, auth.principal.id, prompt, 4);
        if (recalled.length) {
          const block = recalled.map((f) => `- [${f.category}] ${f.fact}`).join("\n");
          systemWithMemory = `${system}\n\nSouvenirs connus de l'utilisateur — ne les mentionne QUE s'ils répondent directement à la demande, ne les récite jamais pour faire « vivant » :\n${block}`.slice(0, 4800);
        }
      } else if (role === "code") {
        const { searchSkills } = await import("@/lib/aidf/skills-index");
        const skills = await searchSkills(prompt, 3);
        if (skills.length) {
          const block = skills.map((s) => `- ${s.name} : ${s.description.slice(0, 120)}`).join("\n");
          systemWithMemory = `${system}\n\nSkills AIDF pertinents (gouvernance obligatoire) :\n${block}`.slice(0, 4800);
        }
      }
    } catch { /* mémoire/skills indisponible → cerveau nu, jamais de blocage */ }

    const config = plannerConfig();
    const url = new URL(config.ollamaUrl);
    if (
      url.protocol !== "http:" ||
      !["127.0.0.1", "localhost", "[::1]"].includes(url.hostname) ||
      url.username ||
      url.password
    ) {
      throw KernelError.unavailable("Le Brain Ollama exige le serveur local sur cette machine uniquement.");
    }

    const wanted = (model ?? "").trim();
    if (wanted && !(KNOWN_OLLAMA_MODELS as readonly string[]).includes(wanted)) {
      throw KernelError.invalidInput(`Modèle inconnu : ${wanted}. Modèles installés : ${KNOWN_OLLAMA_MODELS.join(", ")}.`);
    }
    const effectiveModel = wanted || modelForRole(role as OllamaModelRole, config);

    const provider = createOllamaProvider({ config });
    try {
      const out = await provider.generateText(
        [{ role: "system", content: systemWithMemory }, ...history, { role: "user", content: prompt }],
        { role: role as OllamaModelRole, model: effectiveModel },
      );
      return { text: out.text, model: effectiveModel, source: "ollama" as const };
    } catch {
      throw KernelError.unavailable("Brain Ollama injoignable : vérifie qu'Ollama tourne (`ollama serve`).");
    }
  });
}
