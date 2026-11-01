/**
 * Feature 025 (P061) — /api/connectors : la passerelle gouvernée (T009).
 *
 *  GET  → liste des connecteurs DÉCLARÉS avec état serveur (`configured`/`blocked`+noms/
 *          `reserved`), sous session + `connector:read` (contrat § 1).
 *  POST → exécution d'une opération déclarée, sous session ; la portée `connector:read`
 *          est exigée par le service pour tout `kind: "operator"` (contrat § 2, Garde).
 *
 * Corps et codes du contrat § 2 : succès `{status:"ok", id, op, data, trace}` **à la racine**
 * (comme la liste § 1) — ces réponses-là sortent en `NextResponse` brut, passerelle
 * `runGuarded` comprise ; les refus (`401`/`403`/`400`) restent l'enveloppe du noyau verbatim.
 * `blocked` → 503 `{status:"blocked", id, missing, retryable:false, message}` ; refus de
 * politique → 403 **verbatim du noyau** (`KernelError.forbidden`, motif dans `details.reason` :
 * `connector_unknown`/`op_unknown`/`mode_mutant`/`product_reserved`/`forbidden_operator_scope`) ;
 * requête invalide → 400 `invalid_request` — y compris `url`/`host`/`method`/`headers`/`body`
 * fournis, qui sont un fait observable, pas une ignorance ; erreurs de sortie → 504/413/502
 * typées. La valeur d'une clé, l'URL sortante, les en-têtes sortants et le corps envoyé ne
 * sortent JAMAIS de ici — la passerelle les a déjà assainis, la route ne réintroduit rien.
 */
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { baseContext, runGuarded } from "@/lib/kernel/http";
import { resolveAuth } from "@/lib/kernel/auth";
import { defaultStore } from "@/lib/kernel/store";
import { assertTrustedOrigin, sessionBearer } from "@/lib/kernel/cookies";
import { mustParse } from "@/lib/kernel/contracts";
import { KernelError } from "@/lib/kernel/errors";
import { SCOPE } from "@/lib/kernel/types";
import { CORRELATION_HEADER } from "@/lib/kernel/config";
import { listConnectors, runConnector, type RunOutcome } from "@/lib/connectors/service";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** Contrat § 2 : seuls `id` (suite fermée vérifiée par le service), `op`, `params` objet. */
const ConnectorRunSchema = z.object({
  id: z.string().trim().min(1, "id requis.").max(64),
  op: z.string().trim().min(1, "op requis.").max(64),
  params: z.record(z.string(), z.unknown()).optional(),
});

/** Refus de politique (403) — corps du noyau verbatim, le MOTIF est dans `details.reason`. */
function forbiddenRefusal(reason: string, id: string): never {
  throw new KernelError("forbidden", "Cette opération n'est pas permise par la politique des connecteurs.", {
    reason,
    id,
  });
}

/** Requête invalide (400 `invalid_request`) — motif borné, jamais une valeur fournie. */
function invalidRefusal(message: string, details: Record<string, unknown>): never {
  throw new KernelError("invalid_input", message, { code: "invalid_request", ...details });
}

export async function GET(req: NextRequest) {
  const ctx = baseContext(req);
  return runGuarded(ctx, async (c) => {
    const auth = await resolveAuth(sessionBearer(req), defaultStore());
    // § 1 : la LISTE relève de la portée opérateur — session seule ne suffit pas à l'inventaire.
    if (!auth.principal.scopes.includes(SCOPE.connectorRead)) {
      throw KernelError.forbidden(`Permission requise : ${SCOPE.connectorRead}.`);
    }
    c.auth = auth;
    // Contrat § 1 : la liste est rendue À LA RACINE ({connectors, generatedAt}), sans
    // enveloppe. Les refus (401/403) passent par l'enveloppe verbatim du noyau.
    const list = await listConnectors();
    return NextResponse.json(list, { status: 200, headers: { [CORRELATION_HEADER]: c.correlationId } });
  });
}

export async function POST(req: NextRequest) {
  const ctx = baseContext(req);
  return runGuarded(ctx, async (c) => {
    assertTrustedOrigin(req);
    const auth = await resolveAuth(sessionBearer(req), defaultStore());
    // resolveAuth échoue fail-closed : pas de session → 401 du noyau, avant tout fetch sortant.
    c.auth = auth;

    let body: unknown;
    try {
      body = await req.json();
    } catch {
      throw KernelError.invalidInput("Corps JSON invalide.", { code: "invalid_request" });
    }
    const parsed = mustParse(ConnectorRunSchema, body);
    const { id, op } = parsed;
    const params = parsed.params ?? {};

    const outcome: RunOutcome = await runConnector(id, op, params, {
      fetchImpl: fetch,
      correlationId: ctx.correlationId,
      scopes: auth.principal.scopes,
    });

    if (outcome.ok) {
      // Contrat § 2.1 : forme à la racine — NextResponse brut, sinon runGuarded l'envelopperait.
      return NextResponse.json(
        { status: "ok", id, op, data: outcome.data, trace: outcome.trace },
        { status: 200, headers: { [CORRELATION_HEADER]: ctx.correlationId } },
      );
    }

    switch (outcome.reason) {
      case "blocked":
        return NextResponse.json(
          {
            status: "blocked",
            id,
            missing: outcome.missing,
            retryable: false,
            message:
              `Ce connecteur n'est pas configuré : la clé ${outcome.missing.join(", ")} ` +
              "est absente côté serveur. Aucune requête n'a été émise.",
          },
          { status: 503, headers: { [CORRELATION_HEADER]: ctx.correlationId } },
        );
      case "connector_unknown":
      case "op_unknown":
      case "mode_mutant":
      case "product_reserved":
      case "forbidden_operator_scope":
        forbiddenRefusal(outcome.reason, id);
      case "forbidden_keys":
        invalidRefusal("Ces champs n'existent pas dans le contrat et sont refusés.", { keys: outcome.keys });
      case "param_missing":
        invalidRefusal("Paramètre requis absent.", { param: outcome.param });
      case "param_invalid":
        invalidRefusal("Paramètre hors des bornes déclarées — jamais tronqué silencieusement.", { param: outcome.param });
      case "params_not_object":
        invalidRefusal("params doit être un objet.", {});
      case "op_undeclared":
        forbiddenRefusal("op_undeclared", id);
      case "upstream_timeout":
        return NextResponse.json(
          { status: "error", code: "upstream_timeout", id, op, timeoutMs: outcome.timeoutMs, trace: { timeoutMs: outcome.timeoutMs } },
          { status: 504, headers: { [CORRELATION_HEADER]: ctx.correlationId } },
        );
      case "upstream_too_large":
        return NextResponse.json(
          { status: "error", code: "upstream_too_large", id, op, maxBytes: outcome.maxBytes },
          { status: 413, headers: { [CORRELATION_HEADER]: ctx.correlationId } },
        );
      case "upstream_error":
        return NextResponse.json(
          { status: "error", code: "upstream_error", id, op, upstreamStatus: outcome.upstreamStatus, message: outcome.message },
          { status: 502, headers: { [CORRELATION_HEADER]: ctx.correlationId } },
        );
      case "upstream_unreachable":
        return NextResponse.json(
          { status: "error", code: "upstream_unreachable", id, op, message: outcome.message },
          { status: 502, headers: { [CORRELATION_HEADER]: ctx.correlationId } },
        );
    }
  });
}
