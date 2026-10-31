import { NextRequest } from "next/server";
import { baseContext, runGuarded } from "@/lib/kernel/http";
import { resolveAuth, requireScope } from "@/lib/kernel/auth";
import { defaultStore } from "@/lib/kernel/store";
import { assertTrustedOrigin, sessionBearer } from "@/lib/kernel/cookies";
import { mustParse } from "@/lib/kernel/contracts";
import { KernelError } from "@/lib/kernel/errors";
import { SCOPE } from "@/lib/kernel/types";
import { CompanyPatchSchema, normalizePatch, patchKeys } from "@/lib/company/company-input";
import {
  profileFormIssues,
  validateCompanyProfile,
  type CompanyProfileFields,
} from "@/lib/company/profile";
import { readCompanyProfile, writeCompanyProfile } from "@/lib/company/repository";

export const dynamic = "force-dynamic";

/**
 * /api/company — identité légale du VENDEUR, gouvernée (feature 027).
 *
 *  GET   → le profil du tenant de l'appelant + son état pour l'émission  (`company:read`)
 *  PATCH → écrit les champs soumis, refuse une valeur mal formée         (`company:write`)
 *
 * POURQUOI CETTE ROUTE ET PAS `/api/settings`. La surface `/api/settings` (mesurée le 30/10/2026)
 * rend un inventaire de paires `{key, value}` **sans garde aucune** : tout principal
 * authentifié peut y écrire n'importe quelle clé, et les valeurs ne sont pas isolées par
 * tenant. Une identité légale y atterrirait lue par les factures de tous les espaces, ou
 * modifiable par un compte sans droit. D16 et FR-024 exigent le contraire : le profil vient de
 * `kernel_tenants`, filtré par la session, sous une portée qui lui est propre.
 *
 * DEUX REFUS QUI COMPTENT :
 *   - **incomplet ≠ refusé** : un profil auquel il manque des mentions se SAUVEGARDE. Ce qui
 *     manque bloque l'ÉMISSION (`seller_identity_incomplete`), pas la saisie — un profil légal
 *     se remplit dans la durée, et un formulaire qui refuserait d'enregistrer un brouillon
 *     serait inutilisable. La réponse porte donc le verdict d'émission à côté du profil ;
 *   - **mal formé = refusé** : un SIREN qui échoue au Luhn, une TVA dont la clé française est
 *     fausse, un IBAN dont le reste mod 97 n'est pas 1 ne sont pas stockés. Ces valeurs-là
 *     voyagent sur une facture : les accepter, c'est garantir un refus aval.
 *
 * `isTestData` n'est pas en entrée de PATCH : un drapeau qui certifie « ceci n'est pas une
 * entreprise réelle » ne doit pas pouvoir s'éteindre depuis un formulaire.
 */

/** Verdict d'émission, rendu À CÔTÉ du profil : l'écran doit dire pourquoi il ne facture pas. */
function emissionVerdict(profile: CompanyProfileFields) {
  const check = validateCompanyProfile(profile);
  if (check.ok) {
    return { ready: true, reason: null, missing: [] as string[], invalid: [] as string[] };
  }
  return { ready: false, reason: check.reason, missing: check.missing, invalid: check.invalid };
}

export async function GET(req: NextRequest) {
  const ctx = baseContext(req);
  return runGuarded(ctx, async (c) => {
    const auth = await resolveAuth(sessionBearer(req), defaultStore());
    requireScope(auth.principal, SCOPE.companyRead);
    c.auth = auth;

    const profile = await readCompanyProfile(auth.tenant.id);
    if (!profile) throw KernelError.notFound("Espace introuvable pour cette session.");
    return { profile, emission: emissionVerdict(profile), tenantSlug: auth.tenant.slug };
  });
}

export async function PATCH(req: NextRequest) {
  const ctx = baseContext(req);
  return runGuarded(ctx, async (c) => {
    assertTrustedOrigin(req);
    const auth = await resolveAuth(sessionBearer(req), defaultStore());
    requireScope(auth.principal, SCOPE.companyWrite);
    c.auth = auth;

    let body: unknown;
    try {
      body = await req.json();
    } catch {
      throw KernelError.invalidInput("Corps JSON invalide.");
    }
    const input = mustParse(CompanyPatchSchema, body);
    const touched = patchKeys(input as Record<string, unknown>);
    if (touched.length === 0) throw KernelError.invalidInput("Aucun champ à mettre à jour.");

    const current = await readCompanyProfile(auth.tenant.id);
    if (!current) throw KernelError.notFound("Espace introuvable pour cette session.");

    const normalized = normalizePatch(input) as Partial<CompanyProfileFields>;
    const merged: CompanyProfileFields = { ...current, ...normalized };

    // Une valeur MAL FORMÉE bloque l'écriture ; un MANQUE ne bloque que l'émission. C'est la
    // seule ligne de partage qui rend l'écran utilisable sans laisser entrer un SIREN faux.
    // Refus limité AUX CHAMPS SOUMIS : une valeur déjà en base et invalide ne doit jamais
    // empêcher la correction d'un autre champ, sinon le formulaire se verrouille tout seul.
    const issues = profileFormIssues(merged);
    const submitted = Object.keys(normalized) as (keyof CompanyProfileFields)[];
    const blocking = submitted.filter((field) => issues[field] !== undefined);
    if (blocking.length > 0) {
      throw KernelError.invalidInput(
        "Des valeurs sont mal formées et ne sont pas enregistrées.",
        {
          invalid: blocking.map((field) => `${String(field)} (${issues[field]})`),
          // Le verdict complet reste envoyé : l'écran dit aussi pourquoi le profil ne facture pas.
          profileIssues: issues,
        },
      );
    }

    const profile = await writeCompanyProfile(auth.tenant.id, normalized);
    if (!profile) throw KernelError.notFound("Espace introuvable pour cette session.");
    return { profile, emission: emissionVerdict(profile), updated: touched.sort() };
  });
}
