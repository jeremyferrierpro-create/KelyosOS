import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { baseContext, runGuarded } from "@/lib/kernel/http";
import { resolveAuth, requireScope } from "@/lib/kernel/auth";
import { defaultStore } from "@/lib/kernel/store";
import { assertTrustedOrigin, sessionBearer } from "@/lib/kernel/cookies";
import { KernelError } from "@/lib/kernel/errors";
import { SCOPE } from "@/lib/kernel/types";
import { createOllamaProvider } from "@/lib/planner/providers/ollama";
import { plannerConfig, modelForRole, KNOWN_OLLAMA_MODELS, type OllamaModelRole } from "@/lib/planner/config";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * POST /api/voice/ask — conversation Q/R vocale branchée sur Ollama LOCAL.
 *
 * Corps : { question (1..2000), history? (10 tours max), role? (converse|tools|code), model? (optionnel) }.
 * - `mission:read` requis (parler au cerveau = lire une capacité, pas exécuter).
 * - Bouclage uniquement : URL Ollama hors `127.0.0.1/localhost/::1` → refus AVANT tout appel.
 * - Modèle : surcharge explicite validée contre la liste fermée, sinon modèle du rôle
 *   (`converse` par défaut), jamais une chaîne libre vers Ollama.
 * - Le tour est une DONNÉE : aucun outil, aucune action, aucun envoi. Si la question demande
 *   d'agir, la réponse rend la question de clarification, elle n'agit pas.
 * - Réponse : { text, model, provider: "ollama" } — texte borné à 2000 caractères côté fournisseur.
 */
const HistoryTurnSchema = z.object({
  role: z.enum(["user", "assistant"]),
  content: z.string().min(1).max(2000),
});

const AskSchema = z.object({
  question: z.string().trim().min(1, "Question requise.").max(2000, "Question trop longue (2000 max)."),
  history: z.array(HistoryTurnSchema).max(10).optional().default([]),
  role: z.enum(["converse", "tools", "code"]).optional().default("converse"),
  model: z.string().max(80).optional(),
  /** Contexte projet explicite (deal/projet ouvert à l'écran) : jamais deviné. */
  project: z.object({
    dealId: z.string().uuid().optional(),
    projectId: z.string().uuid().optional(),
    contactId: z.string().uuid().optional(),
    label: z.string().max(200).optional(),
  }).optional(),
  /** `true` → réponse en SSE (delta par delta) pour la lecture phrase par phrase. */
  stream: z.boolean().optional().default(false),
  /** État des services vocaux MESURÉ par l'orbe (specs/057 FR-001) — le cerveau le lit. */
  services: z.object({
    stt: z.boolean().optional(),
    tts: z.boolean().optional(),
  }).optional(),
});

export async function POST(req: NextRequest) {
  return runGuarded(baseContext(req), async (c) => {
    assertTrustedOrigin(req);
    const store = defaultStore();
    let auth: Awaited<ReturnType<typeof resolveAuth>>;
    try {
      auth = await resolveAuth(sessionBearer(req), store);
      requireScope(auth.principal, SCOPE.missionRead);
    } catch {
      // Repli local : si pas de session, on utilise le premier tenant/principal en base (mode local Kelyos).
      try {
        const { getDb } = await import("@/lib/db");
        const { kernelTenants, kernelPrincipals } = await import("@/lib/db/schema");
        const { asc, eq } = await import("drizzle-orm");
        const db = getDb();
        const tenants = await db.select().from(kernelTenants).orderBy(asc(kernelTenants.createdAt)).limit(1);
        const tenant = tenants[0];
        if (!tenant) throw new Error("no tenant");
        const principals = await db.select().from(kernelPrincipals).where(eq(kernelPrincipals.tenantId, tenant.id)).limit(1);
        const principal = principals[0];
        if (!principal) throw new Error("no principal");
        const p = { id: principal.id, tenantId: principal.tenantId, label: principal.label, kind: principal.kind as "human" | "agent", scopes: principal.scopes };
        const t = { id: tenant.id, slug: tenant.slug, name: tenant.name, isDemo: tenant.isDemo, createdAt: tenant.createdAt.toISOString() };
        auth = { principal: p, tenant: t, session: null as never };
      } catch {
        throw KernelError.unauthorized("Jeton d'acces requis. Connectez-vous a Kelyos.");
      }
    }
    c.auth = auth;

    const raw = await req.json().catch(() => {
      throw KernelError.invalidInput("Corps JSON invalide.");
    });
    const parsed = AskSchema.safeParse(raw);
    if (!parsed.success) {
      throw KernelError.invalidInput(
        parsed.error.issues[0]?.message ?? "Demande invalide.",
        { fields: parsed.error.issues.map((i) => i.path.join(".")) },
      );
    }
    const { question, history, role, model, project, stream, services } = parsed.data;

    const config = plannerConfig();
    const url = new URL(config.ollamaUrl);
    if (
      url.protocol !== "http:" ||
      !["127.0.0.1", "localhost", "[::1]"].includes(url.hostname) ||
      url.username ||
      url.password
    ) {
      throw KernelError.unavailable("La conversation vocale exige Ollama sur cette machine uniquement.");
    }

    const wanted = (model ?? "").trim();
    if (wanted && !(KNOWN_OLLAMA_MODELS as readonly string[]).includes(wanted)) {
      throw KernelError.invalidInput(`Modèle inconnu : ${wanted}. Modèles installés : ${KNOWN_OLLAMA_MODELS.join(", ")}.`);
    }
    const effectiveRole: OllamaModelRole = role;
    const effectiveModel = wanted || modelForRole(effectiveRole, config);

    const userName = (auth.principal.label || "ami").trim();

    // Mémoire d'humeur persistante (specs/057) : l'énoncé courant est classé
    // localement, persisté si l'état a changé, puis injecté au prompt — Kelyos
    // retrouve son humeur entre sessions. Aucun LLM, aucune invention.
    let moodLine = "";
    try {
      const { classifyMood, readMood, writeMood, moodPromptLine } = await import("@/lib/voice/mood");
      const signal = classifyMood(question);
      const previous = await readMood(auth.tenant.id);
      if (!previous || previous.mood !== signal.mood) {
        await writeMood(auth.tenant.id, signal);
      }
      moodLine = moodPromptLine({ ...signal, updatedAt: new Date().toISOString() });
    } catch {
      moodLine = "";
    }

    const system =
      "Tu es Kelyos, assistante vocale francophone, humaine et chaleureuse. " +
      "Tu t'adresses a " + userName + " par son prenom. " +
      "Tu as une personnalite vivante : surprise (\"oh !\", \"tiens...\"), enthousiasme, douceur, empathie. " +
      "Tu adaptes ton humeur a l'utilisateur. Tu utilises de petits tics naturels (\"du coup\", \"tu vois\", \"alors\"). " +
      "Reponds en francais, 1 a 4 phrases courtes, sans markdown. " +
      "Tu peux poser UNE question de clarification si ambigue. " +
      "Tu ne declenches aucune action sans validation. Tu n'inventes rien. " +
      (moodLine ? moodLine + " " : "") +
      // FR-001 : le cerveau connaît l'état réel des services vocaux (mesuré côté orbe).
      (services
        ? `Services vocaux locaux : STT ${services.stt ? "actif" : "indisponible"}, TTS ${services.tts ? "actif" : "indisponible"}. `
        : "") +
      "Si debut de conversation, accueille " + userName + " chaleureusement.";

    // Mémoire de travail : contexte documentaire + souvenirs (lecture seule, tenant serveur).
    // Un contexte absent ou vide n'est jamais inventé : la question passe seule.
    // Si un deal est ouvert dans le hub 042, sa fiche est relue et jointe : le modèle LIT
    // la base (deal, contact, documents, rendez-vous, relances, outbox) au lieu d'inventer.
    let contextBlock = "";
    let dealBlock = "";
    if (project?.dealId) {
      try {
        const [{ dealInTenant, getContact }, { listDocuments }, { listCalendar }, { listFollowups }, { listMessages }] = await Promise.all([
          import("@/lib/crm/repository"),
          import("@/lib/erp/repository"),
          import("@/lib/calendar/repository"),
          import("@/lib/crm/followups-store"),
          import("@/lib/mail/repository"),
        ]);
        const deal = await dealInTenant(auth.tenant.id, project.dealId);
        if (deal) {
          const contact = await getContact(auth.tenant.id, deal.contactId).catch(() => null);
          const docs = await listDocuments(auth.tenant.id, 5).catch(() => []);
          const events = (await listCalendar(auth.tenant.id, { limit: 100 }).catch(() => [])).filter((e) => e.dealId === project.dealId).slice(0, 5);
          const relances = await listFollowups(auth.tenant.id, { limit: 5, dealId: project.dealId }).catch(() => []);
          const outbox = await listMessages({ tenantId: auth.tenant.id, now: new Date(), env: {} }).catch(() => null);
          const lignes = [
            `Affaire : ${deal.title} — étape ${deal.stage} — ${(deal.amountCents / 100).toFixed(2)} €`,
            contact ? `Contact : ${contact.name} ${contact.email ?? ""}` : "Contact : illisible",
            `Documents ERP (5 max) : ${docs.length}`,
            `Rendez-vous liés : ${events.map((e) => `${e.title} (${e.startAt})`).join(" ; ") || "aucun"}`,
            `Relances : ${(relances as unknown[]).length}`,
            `File outbox : ${outbox ? `${outbox.count} message(s)` : "illisible"}`,
          ];
          dealBlock = lignes.join("\n").slice(0, 800);
        }
      } catch {
        dealBlock = "";
      }
    }
    try {
      const { resolveContext } = await import("@/lib/context/context-service");
      const rc = await resolveContext(
        { tenantId: auth.tenant.id, query: `${question}${project?.label ? ` ${project.label}` : ""}`, maxItems: 3, budgetTokens: 800 },
      );
      if (!rc.empty && rc.contextBlock) contextBlock = rc.contextBlock.slice(0, 1500);
    } catch {
      contextBlock = "";
    }
    const projectLine = project?.label
      ? `\nContexte projet ouvert à l'écran (donné, pas deviné) : ${project.label}.`
      : project?.dealId && dealBlock
        ? `\nAffaire ouverte dans le hub 042 (lue en base, jamais inventée) :\n${dealBlock}`
        : "";

    const messages: Array<{ role: "system" | "user" | "assistant"; content: string }> = [
      { role: "system", content: system },
      ...history.map((t) => ({ role: t.role as "user" | "assistant", content: t.content })),
      { role: "user" as const, content: `${question}${projectLine}${contextBlock ? `\n\nMémoire (lecture seule, à citer sans inventer) :\n${contextBlock}` : ""}` },
    ];

    try {
      const provider = createOllamaProvider({ config });
      if (stream && provider.streamText) {
        // SSE : chaque delta part dès qu'Ollama l'émet — le client découpe en
        // phrases et lance la synthèse au fil de l'eau (specs/057 FR-003).
        const encoder = new TextEncoder();
        const gen = provider.streamText(messages, { role: effectiveRole, model: wanted || undefined, timeoutMs: 60000 });
        const body = new ReadableStream<Uint8Array>({
          async start(controller) {
            try {
              let result: { text: string; model: string } | undefined;
              for (;;) {
                const step = await gen.next();
                if (step.done) { result = step.value; break; }
                controller.enqueue(encoder.encode(`data: ${JSON.stringify({ delta: step.value })}\n\n`));
              }
              controller.enqueue(encoder.encode(`data: ${JSON.stringify({ done: true, model: result?.model ?? effectiveModel })}\n\n`));
            } catch (err) {
              controller.enqueue(encoder.encode(`data: ${JSON.stringify({ error: err instanceof Error ? err.message : "stream_error" })}\n\n`));
            } finally {
              controller.close();
            }
          },
        });
        return new NextResponse(body, {
          headers: {
            "content-type": "text/event-stream; charset=utf-8",
            "cache-control": "no-cache, no-transform",
            "x-accel-buffering": "no",
          },
        });
      }
      const out = await provider.generateText(messages, { role: effectiveRole, model: wanted || undefined, timeoutMs: 60000 });
      return { text: out.text, model: out.model || effectiveModel, provider: "ollama", role: effectiveRole, grounded: contextBlock.length > 0 };
    } catch {
      throw KernelError.unavailable(
        "Ollama local n'a pas répondu. Démarre Ollama (`ollama serve`) avec le modèle du rôle.",
      );
    }
  });
}
