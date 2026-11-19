/**
 * /api/appconnectors — catalogue des connecteurs d'applications (spec 059).
 *
 * GET → inventaire sous session + `connector:read`. Phase 2 : les connecteurs
 * dotés d'un `probeUrl` déclaré côté serveur sont sondés en parallèle
 * (JSON-RPC initialize, timeout borné, credential lu dans le coffre si
 * `credentialKey` est posé). États honnêtes :
 *  - `integrated` : capacité native Kelyos (ex. gmail via Mail) ;
 *  - `connected` : sonde MCP réellement acceptée ;
 *  - `auth-required` : endpoint joignable mais credential absent/invalide ;
 *  - `unavailable` : sonde échouée (timeout, http, spawn) ;
 *  - `declared` : pas de sonde déclarée — rien n'est prétendu.
 * Aucune URL, commande, en-tête ni secret n'est accepté du client ni renvoyé.
 */
import { NextRequest, NextResponse } from "next/server";
import os from "node:os";
import { baseContext, runGuarded } from "@/lib/kernel/http";
import { resolveAuth, requireScope } from "@/lib/kernel/auth";
import { defaultStore } from "@/lib/kernel/store";
import { sessionBearer } from "@/lib/kernel/cookies";
import { SCOPE } from "@/lib/kernel/types";
import { APP_CONNECTORS } from "@/lib/appconnectors/catalogue";
import { connectorCredential, probeMcpHttp, probeMcpStdio, type McpProbeState } from "@/lib/appconnectors/mcp-probe";
import { customConnectorToken, listCustomConnectors } from "@/lib/appconnectors/custom";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const STATE_LABEL: Record<McpProbeState, string> = {
  connected: "connected",
  "auth-required": "auth-required",
  unavailable: "unavailable",
};

export async function GET(req: NextRequest) {
  const ctx = baseContext(req);
  return runGuarded(ctx, async (c) => {
    const auth = await resolveAuth(sessionBearer(req), defaultStore());
    requireScope(auth.principal, SCOPE.connectorRead);
    c.auth = auth;

    const probed = await Promise.all(
      APP_CONNECTORS.map(async (a) => {
        if (a.kind === "native") return { ...a, state: "integrated" as const };
        if (a.probeUrl) {
          const token = await connectorCredential(a.credentialKey);
          const r = await probeMcpHttp(a.probeUrl, token);
          return { ...a, state: STATE_LABEL[r.state], probeDetail: r.detail };
        }
        if (a.probeCommand) {
          const args = (a.probeArgs ?? []).map((x) => (x === "{home}" ? os.homedir() : x));
          const token = await connectorCredential(a.credentialKey);
          const r = await probeMcpStdio(a.probeCommand, args, 5000, token && a.credentialKey ? { [a.credentialKey]: token } : undefined);
          return { ...a, state: STATE_LABEL[r.state], probeDetail: r.detail };
        }
        return { ...a, state: "declared" as const };
      }),
    );

    // Phase 3 — connecteurs personnalisés du tenant : même sonde honnête,
    // jeton déchiffré côté serveur uniquement, jamais renvoyé.
    const customs = await listCustomConnectors(auth.tenant.id).catch(() => []);
    const customProbed = await Promise.all(
      customs.map(async (cu) => {
        const token = await customConnectorToken(auth.tenant.id, cu.id).catch(() => null);
        const r = await probeMcpHttp(cu.url, token);
        return {
          id: `custom:${cu.id}`,
          name: cu.name,
          group: "Personnalisés" as const,
          icon: "+",
          color: "#a99ce5",
          description: "Connecteur MCP personnalisé de ce tenant.",
          kind: "http" as const,
          auth: cu.hasToken ? ("token" as const) : ("none" as const),
          badge: "Personnalisé",
          help: "Déclaré par ce tenant — sonde MCP réelle à chaque lecture.",
          state: STATE_LABEL[r.state],
          probeDetail: r.detail,
        };
      }),
    );

    return NextResponse.json({ ok: true, connectors: [...probed, ...customProbed] });
  });
}
