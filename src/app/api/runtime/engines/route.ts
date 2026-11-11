/**
 * KelyOS — API route: engine status for cockpit (LOT 4, gouvernée en feature 046).
 *
 * GET /api/runtime/engines → liste des moteurs avec leur disponibilité, sous session
 * **et** portée `runtime:read` (portée **déjà déclarée**, arbitrage G6 : aucune jumelle).
 *
 * CE QUI ÉTAIT MESURÉ ET MEURT ICI : la branche `catch` répondait **200** avec
 * `authenticated: false` à un appelant sans session — un fail-open qui transforme une
 * absence d'identité en succès apparent, et qui contredisait le commentaire de la route
 * (« requires a valid session cookie »). Un refus est un refus : **401** sans session,
 * **403** sans portée.
 *
 * CE QUI NE SORT PLUS : `principal.label` et `tenant.slug` n'étaient consommés par aucune
 * vue (mesuré : `catalogueClient.fetchEngines` ne lit que `engines`) ; ils portent une
 * identité, donc ils partent (principe IV).
 *
 * Le payload de succès reste **celui d'aujourd'hui** (`{engines, authenticated, available,
 * total}`) : la vue Catalogue et le E2E LOT 23 le lisent en top-level, et aucune exigence
 * de 046 ne demande de le re-formater. Seuls les **refus** passent par l'enveloppe
 * gouvernée, `runGuarded` en laissant passer une `NextResponse` de succès.
 */
import { NextRequest, NextResponse } from "next/server";
import { getEngineSummaries } from "@/lib/kernel/catalogue-bridge";
import { baseContext, runGuarded } from "@/lib/kernel/http";
import { resolveAuth, requireScope } from "@/lib/kernel/auth";
import { defaultStore } from "@/lib/kernel/store";
import { sessionBearer } from "@/lib/kernel/cookies";
import { SCOPE } from "@/lib/kernel/types";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const ctx = baseContext(req);
  return runGuarded(ctx, async (c) => {
    const auth = await resolveAuth(sessionBearer(req), defaultStore());
    requireScope(auth.principal, SCOPE.runtimeRead);
    c.auth = auth;

    const summaries = getEngineSummaries(auth.principal.scopes);
    return NextResponse.json({
      engines: summaries,
      authenticated: true,
      available: summaries.filter((e) => e.canExecuteNow).length,
      total: summaries.length,
    });
  });
}
