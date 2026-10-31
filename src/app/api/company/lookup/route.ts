import { NextRequest } from "next/server";
import { baseContext, runGuarded } from "@/lib/kernel/http";
import { resolveAuth, requireScope } from "@/lib/kernel/auth";
import { defaultStore } from "@/lib/kernel/store";
import { assertTrustedOrigin, sessionBearer } from "@/lib/kernel/cookies";
import { mustParse } from "@/lib/kernel/contracts";
import { KernelError } from "@/lib/kernel/errors";
import { SCOPE } from "@/lib/kernel/types";
import { CompanyLookupRequestSchema } from "@/lib/company/company-input";
import {
  createDataGouvLookup,
  LOOKUP_SOURCE,
  proposalFromLookup,
} from "@/lib/company/lookup";

export const dynamic = "force-dynamic";

/**
 * /api/company/lookup — PRÉ-REMPLISSAGE par l'annuaire officiel (feature 027, FR-026).
 *
 *  POST → { q: "552100554" } → { proposal, source, etatAdministratif } | refus nommés
 *
 * CETTE ROUTE N'ÉCRIT RIEN. C'est son contrat, pas une nuance : elle rend une PROPOSITION que
 * l'humain relit dans Réglages avant qu'elle devienne donnée du tenant. Un document émis ne lit
 * jamais l'annuaire (D11) — il lit l'identité en base. Aussi la portée demandée est
 * `company:read` et non `company:write` : consulter une source publique pour remplir un
 * formulaire n'est pas encore modifier son identité légale.
 *
 * SOURCE : `recherche-entreprises.api.gouv.fr`, mesurée le 30/10/2026 en HTTP 200 **sans clé**.
 * Les clés `FRANCETRAVAIL_*` présentes dans `.env.local` ne sont PAS utilisées ici, et ce n'est
 * pas un oubli : France Travail n'est pas une source d'identité légale d'entreprise. S'en servir
 * fabriquerait une identité fausse sur une facture. INSEE Sirene, source de référence, n'a aucune
 * clé présente : elle est déclarée bloquée nommément plutôt que contournée en silence.
 *
 * TROIS REFUS, ET RIEN D'AUTRE — cartographiés sur le contrat d'erreur DU NOYAU, sans code
 * inventé pour cette feature (`invalid_input` 400, `not_found` 404, `unavailable` 503) : le motif
 * exact de l'annuaire est rendu dans `details.reason`, pour qu'un écran puisse dire « inconnu »
 * plutôt que « erreur serveur » à une simple faute de frappe.
 */
export async function POST(req: NextRequest) {
  const ctx = baseContext(req);
  return runGuarded(ctx, async (c) => {
    assertTrustedOrigin(req);
    const auth = await resolveAuth(sessionBearer(req), defaultStore());
    requireScope(auth.principal, SCOPE.companyRead);
    c.auth = auth;

    let body: unknown;
    try {
      body = await req.json();
    } catch {
      throw KernelError.invalidInput("Corps JSON invalide.");
    }
    const { q } = mustParse(CompanyLookupRequestSchema, body);

    const lookup = createDataGouvLookup();
    const outcome = await lookup.bySiren(q);
    if (!outcome.ok) {
      const details = { reason: outcome.reason, source: LOOKUP_SOURCE };
      if (outcome.reason === "lookup_unavailable") {
        // Une panne d'annuaire ne se traduit JAMAIS par une identité inventée pour « ne pas
        // bloquer l'utilisateur » : 503, et le formulaire reste à remplir à la main.
        throw KernelError.unavailable(outcome.detail, details);
      }
      if (outcome.reason === "lookup_no_result") {
        throw KernelError.notFound(outcome.detail, details);
      }
      throw KernelError.invalidInput(outcome.detail, details);
    }

    return {
      proposal: proposalFromLookup(outcome.result),
      // L'état administratif est AFFICHÉ, jamais appliqué : une entreprise cessée reste un
      // acheteur possible pour une facture d'acompte, mais l'humain doit le voir.
      etatAdministratif: outcome.result.etatAdministratif,
      legalFormCode: outcome.result.legalFormCode,
      naf: outcome.result.naf,
      source: outcome.result.source,
      written: false,
    };
  });
}
