/**
 * specs/043 T018 (FR-006) — `/api/settings/pricing` : le **réglage de tarification** du tenant.
 *
 * GET  → devise par défaut, modalité par défaut, version du moteur, marges des familles (`settings:read`)
 * POST → pose l'un ou l'autre (`settings:write`)
 *
 * L'ordre des gardes est celui que le test de T018 fige, et il n'est pas décoratif :
 * `assertTrustedOrigin` → session → **portée** → parse → dépôt. Une écriture croise-site est refusée
 * avant même qu'on sache qui la porte ; un porteur de `settings:write` **ne lit pas** (acquis D-1 de
 * `specs/046` : lire n'est pas écrire) ; un code hors liste fermée ou une marge à 10 000 bps est
 * refusé **à champs nommés**, et `writePricingSettings` n'est jamais appelé — donc aucune ligne de
 * `erp_pricing_settings` ni `erp_service_families` ne bouge sur une entrée que le contrat n'admet pas.
 *
 * Ce que la route ne fait **pas** : calculer un prix. Elle écrit des intentions d'atelier (devise,
 * modalité, marge cible) que le moteur (`src/lib/pricing/`) lit ensuite. Une marge n'est jamais un
 * montant : `target_margin_bps` est une **cible**, et la marge réalisée se relit d'une version émise.
 *
 * Cloisonnement : le tenant vient de la session et est le **premier argument** du dépôt ; le corps ne
 * peut pas en nommer un autre (`PricingSettingsPatchSchema` n'a pas de clé `tenantId`).
 */
import { NextRequest } from "next/server";

import { mustParse } from "@/lib/kernel/contracts";
import { resolveAuth, requireScope } from "@/lib/kernel/auth";
import { baseContext, runGuarded } from "@/lib/kernel/http";
import { assertTrustedOrigin, sessionBearer } from "@/lib/kernel/cookies";
import { defaultStore } from "@/lib/kernel/store";
import { KernelError } from "@/lib/kernel/errors";
import { SCOPE } from "@/lib/kernel/types";
import { readPricingSettings, writePricingSettings } from "@/lib/services/store";
import { PricingSettingsPatchSchema } from "@/lib/services/services-input";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const ctx = baseContext(req);
  return runGuarded(ctx, async (c) => {
    const auth = await resolveAuth(sessionBearer(req), defaultStore());
    requireScope(auth.principal, SCOPE.settingsRead);
    c.auth = auth;

    return await readPricingSettings(auth.tenant.id);
  });
}

export async function POST(req: NextRequest) {
  const ctx = baseContext(req);
  return runGuarded(ctx, async (c) => {
    assertTrustedOrigin(req);
    const auth = await resolveAuth(sessionBearer(req), defaultStore());
    requireScope(auth.principal, SCOPE.settingsWrite);
    c.auth = auth;

    let body: unknown;
    try {
      body = await req.json();
    } catch {
      throw KernelError.invalidInput("Corps JSON invalide.");
    }
    const patch = mustParse(PricingSettingsPatchSchema, body ?? {});
    // Aucun `principalId` descendu : `erp_pricing_settings` (drizzle/0031) n'a aucune colonne
    // d'auteur. Le passer l'aurait fait ressembler à une piste d'audit sans l'être.
    return await writePricingSettings(auth.tenant.id, patch);
  });
}
