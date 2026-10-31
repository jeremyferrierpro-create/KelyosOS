import { NextRequest } from "next/server";
import { baseContext, runGuarded } from "@/lib/kernel/http";
import { resolveAuth, requireScope } from "@/lib/kernel/auth";
import { defaultStore } from "@/lib/kernel/store";
import { assertTrustedOrigin, sessionBearer } from "@/lib/kernel/cookies";
import { mustParse } from "@/lib/kernel/contracts";
import { KernelError } from "@/lib/kernel/errors";
import { SCOPE } from "@/lib/kernel/types";
import { PartyIdentityInputSchema } from "@/lib/crm/party-input";
import { getPartyIdentity, setPartyIdentity } from "@/lib/crm/repository";

export const dynamic = "force-dynamic";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * /api/crm/contacts/identity — identité ACHETEUSE d'un contact (feature 027, tables 0022).
 *
 *  GET   → relit type/forme/noms + adresse de facturation + identifiants   (scope `crm:read`)
 *  PATCH → renseigne ces champs (upserts idempotents, un fait par écriture) (scope `crm:write`)
 *
 * C'est le chemin d'ÉCRITURE qui manquait pour qu'un contact saisi depuis l'interface puisse
 * devenir une partie acheteuse COMPLÈTE — sans lui, le gel `draft → sent` copiait une adresse
 * vide et l'émission Factur‑X refusait. La route ne décide PAS la complétude : elle accepte une
 * identité partielle (qualification en cours) et laisse l'ÉMISSION refuser nommément le manque.
 *
 * Le TENANT vient de la session, jamais du corps : `mustParse` sur un contrat sans `tenantId`,
 * et un contact d'un autre tenant répond **404** exactement comme un contact absent.
 */
export async function GET(req: NextRequest) {
  const ctx = baseContext(req);
  return runGuarded(ctx, async (c) => {
    const auth = await resolveAuth(sessionBearer(req), defaultStore());
    requireScope(auth.principal, SCOPE.crmRead);
    c.auth = auth;

    const raw = req.nextUrl.searchParams.get("id");
    if (!raw) throw KernelError.invalidInput("Paramètre 'id' requis.");
    if (!UUID_RE.test(raw)) throw KernelError.invalidInput("Identifiant de contact invalide.");

    const identity = await getPartyIdentity(auth.tenant.id, raw);
    if (!identity) throw KernelError.notFound("Contact introuvable.");
    return { identity };
  });
}

export async function PATCH(req: NextRequest) {
  const ctx = baseContext(req);
  return runGuarded(ctx, async (c) => {
    assertTrustedOrigin(req);
    const auth = await resolveAuth(sessionBearer(req), defaultStore());
    requireScope(auth.principal, SCOPE.crmWrite);
    c.auth = auth;

    const raw = req.nextUrl.searchParams.get("id");
    if (!raw) throw KernelError.invalidInput("Paramètre 'id' requis.");
    if (!UUID_RE.test(raw)) throw KernelError.invalidInput("Identifiant de contact invalide.");

    let body: unknown;
    try {
      body = await req.json();
    } catch {
      throw KernelError.invalidInput("Corps JSON invalide.");
    }
    // La FORME des identifiants est jugée ICI (via le contrat, qui appelle `party.ts`) : une valeur
    // présente mais fausse (SIREN hors Luhn) est refusée à la saisie, on n'écrit pas ce qu'on sait faux.
    const input = mustParse(PartyIdentityInputSchema, body);

    const result = await setPartyIdentity(auth.tenant.id, raw, input);
    if (!result.ok) throw KernelError.notFound("Contact introuvable.");
    return { identity: result.identity };
  });
}
