/**
 * /api/os/execute — exécution gouvernée des intents `os.*` (spec 060, T031).
 *
 * POST → session + `voice:write` + `os:execute` + intent `os.*` du catalogue
 * fermé + deny-list `evaluateOsAction` — TOUS les gardes rejoués côté
 * serveur : le client vocal n'est jamais une autorité.
 *
 * La proposition #09 qui autorise l'exécution est vérifiée par l'appelant
 * (VoicePanel n'appelle ceci qu'après `decision=approve` sur la proposition
 * pendante — la liaison approbation↔exécution est T032) ; cette route
 * garantit qu'aucune action OS ne part sans les portées et la deny-list.
 *
 * Réponse : résultat borné du sidecar — `unavailable` honnête si le
 * sidecar est absent (FR-011 : jamais de faux succès).
 */
import { NextRequest, NextResponse } from "next/server";
import { baseContext, runGuarded } from "@/lib/kernel/http";
import { resolveAuth, requireScope } from "@/lib/kernel/auth";
import { defaultStore } from "@/lib/kernel/store";
import { sessionBearer, assertTrustedOrigin } from "@/lib/kernel/cookies";
import { SCOPE } from "@/lib/kernel/types";
import { KernelError } from "@/lib/kernel/errors";
import { validateVoiceParams, voiceToolByCallName } from "@/lib/voice/catalog-voice";
import { evaluateOsAction, OS_INTENT_CLASS } from "@/lib/voice/os-policy";
import { resolveOsAppTarget } from "@/lib/voice/os-apps";
import { executeOsAction } from "@/lib/voice/os-agent-client";
import { argsHash } from "@/lib/kernel/approval";
import { defaultApprovalStore } from "@/lib/kernel/approvalstore";
import type { VoiceTurnInput } from "@/lib/voice/turn-audit";
import { recordVoiceTurn } from "@/lib/voice/turn-store";
import { rememberActionFact } from "@/lib/voice/memory-store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const ACTION_FOR_INTENT: Record<string, "app.open" | "file.read" | "ui.type" | "window.list" | "ui.key"> = {
  "os.app.open": "app.open",
  "os.file.read": "file.read",
  "os.ui.type": "ui.type",
  "os.window.list": "window.list",
  "os.ui.key": "ui.key",
};

export async function POST(req: NextRequest) {
  const ctx = baseContext(req);
  return runGuarded(ctx, async (c) => {
    assertTrustedOrigin(req);
    const auth = await resolveAuth(sessionBearer(req), defaultStore());
    requireScope(auth.principal, SCOPE.voiceWrite);
    requireScope(auth.principal, SCOPE.osExecute);
    c.auth = auth;

    let body: { intent?: unknown; params?: unknown; sessionRef?: unknown; approvalId?: unknown };
    try {
      body = await req.json();
    } catch {
      throw KernelError.invalidInput("Corps JSON requis.");
    }
    const approvalId = typeof body.approvalId === "string" ? body.approvalId : "";
    if (!/^[0-9a-f-]{36}$/i.test(approvalId)) {
      throw KernelError.invalidInput("approvalId requis — aucune exécution sans approbation #09 liée.");
    }
    const intentName = typeof body.intent === "string" ? body.intent : "";
    const tool = voiceToolByCallName(intentName) ?? voiceToolByCallName(intentName.replace(/\./g, "_"));
    if (!tool || tool.status !== "governed" || !OS_INTENT_CLASS[tool.id]) {
      throw KernelError.invalidInput(`Intention OS non gouvernée ou hors catalogue : ${intentName}`);
    }
    const rawParams = body.params && typeof body.params === "object" && !Array.isArray(body.params)
      ? (body.params as Record<string, unknown>)
      : {};
    const v = validateVoiceParams(tool, rawParams);
    if (!v.ok) throw KernelError.invalidInput(v.reason);
    const verdict = evaluateOsAction(tool, v.params);
    if (!verdict.ok) throw KernelError.invalidInput(verdict.reason ?? "action OS refusée");

    // specs/065 FR-002/D4 : alias résolu UNIQUEMENT pour os.app.open (les
    // autres intents visent une fenêtre, pas un exe). La cible résolue est
    // RE-JUGÉE par la deny-list avant toute consommation d'approbation.
    const execParams = { ...v.params };
    if (tool.id === "os.app.open" && execParams.app) {
      const resolved = resolveOsAppTarget(execParams.app);
      execParams.app = resolved.target;
      const recheck = evaluateOsAction(tool, execParams);
      if (!recheck.ok) throw KernelError.invalidInput(recheck.reason ?? "cible résolue refusée par la deny-list");
    }

    // T032 — l'exécution exige l'approbation #09 EXACTE (même intent, même
    // empreinte d'arguments, même tenant) et la CONSOMME atomiquement :
    // une approbation ne peut jamais exécuter deux fois, même en concurrence.
    const approvals = defaultApprovalStore();
    if (!approvals) throw KernelError.unavailable("Persistance des approbations indisponible.");
    const approval = await approvals.getForTenant(approvalId, auth.tenant.id);
    if (!approval || approval.tool !== tool.id || approval.argsHash !== argsHash(tool.id, v.params)) {
      throw KernelError.notFound("Approbation introuvable pour cette action.");
    }
    // La décision #09 est nominative : seul le demandeur peut consommer
    // l'approbation — jamais un tiers du même tenant.
    if (approval.requestedBy !== auth.principal.id) {
      throw KernelError.forbidden("Cette approbation appartient à un autre principal.");
    }
    const consumed = await approvals.consumeForExecution(approvalId, auth.tenant.id, new Date());
    if (!consumed) {
      throw KernelError.conflict("Approbation déjà consommée, expirée ou non approuvée — une action OS n'exécute qu'une fois.");
    }

    const action = ACTION_FOR_INTENT[tool.id];
    const result = await executeOsAction(action, execParams);

    // Audit : l'exécution (ou son échec honnête) entre au journal des tours.
    const turn: VoiceTurnInput = {
      kind: "tool_call",
      intent: tool.id,
      decision: result === null ? "unavailable" : result.ok ? "executed" : `refused-${result.status}`,
      sessionRef: typeof body.sessionRef === "string" ? body.sessionRef : null,
    };
    await recordVoiceTurn(
      { tenantId: auth.tenant.id, principalId: auth.principal.id },
      turn,
    ).catch(() => null); // l'audit ne bloque jamais l'exécution déjà faite

    if (result === null) {
      return NextResponse.json(
        { ok: false, error: { message: "Agent OS indisponible — sidecar non joint." }, intent: tool.id },
        { status: 503 },
      );
    }
    // specs/068 FR-005 : exécution OS aboutie → fait `source:"action"`.
    // Fire-and-forget — la mémoire ne bloque ni ne casse l'exécution.
    if (result.ok) {
      void rememberActionFact(
        auth.tenant.id, auth.principal.id,
        `action OS ${tool.id}`,
        JSON.stringify(result.body ?? {}).slice(0, 200),
      );
    }
    return NextResponse.json({ ok: result.ok, intent: tool.id, result: result.body });
  });
}
