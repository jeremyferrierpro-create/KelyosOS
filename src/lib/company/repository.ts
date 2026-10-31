/**
 * Feature 027 — dépôt de l'identité du vendeur (SERVER-ONLY).
 *
 * Même règle structurelle que le CRM et les espaces : **le tenant est le premier paramètre de
 * chaque fonction**. Aucune requête n'est écrite sans lui.
 *
 * UNE SEULE TABLE EST TOUCHÉE : `kernel_tenants`. Et c'est précisément le point à tenir. La
 * surface `/api/settings` existait déjà, acceptait n'importe quelle paire `{key, value}` de
 * n'importe qui, et stockait donc des paires globales sans isolation tenant. Y écrire une
 * identité légale — ou pire, la LIRE en croyant savoir — produirait un profil partagé entre
 * tous les espaces, ou un profil qu'un compte sans `company:write` pourrait modifier. L'écran
 * « Entreprise » avait donc besoin de ses propres routes et de son propre dépôt : ce fichier
 * n'importe ni de près ni de loin la table `settings`, et un test l'affirme
 * (`src/lib/company/repository.test.ts`).
 *
 * Le dépôt ne juge pas la conformité fiscale : il écrit ce que la route a validé et relit ce
 * qui est en base. La décision « ce profil permet-il d'émettre » appartient au module pur
 * `profile.ts`, donc à un seul endroit.
 */
import { eq } from "drizzle-orm";
import { getDb } from "@/lib/db";
import { kernelTenants } from "@/lib/db/schema";
import { pgErrorCode, pgErrorConstraint } from "@/lib/db/pg-error";
import { KernelError } from "@/lib/kernel/errors";
import type { CompanyProfileFields } from "./profile";

/**
 * Projection EXPLICITE des colonnes d'identité (migration 0022). Rien de plus, rien de moins :
 * une `select()` sans colonnes ramènerait `slug`, `created_at` et les champs d'un autre débat,
 * et le contrat public de `/api/company` grossirait sans que personne l'ait décidé (leçon P054 :
 * le miroir Drizzle et la projection sont ce que l'écran voit réellement).
 */
const profileColumns = {
  legalName: kernelTenants.legalName,
  legalForm: kernelTenants.legalForm,
  addressLine1: kernelTenants.addressLine1,
  addressLine2: kernelTenants.addressLine2,
  postalCode: kernelTenants.postalCode,
  city: kernelTenants.city,
  countryCode: kernelTenants.countryCode,
  siren: kernelTenants.siren,
  siret: kernelTenants.siret,
  vatNumber: kernelTenants.vatNumber,
  rcs: kernelTenants.rcs,
  capitalCents: kernelTenants.capitalCents,
  capitalCurrency: kernelTenants.capitalCurrency,
  iban: kernelTenants.iban,
  bic: kernelTenants.bic,
  vatOnDebits: kernelTenants.vatOnDebits,
  locale: kernelTenants.locale,
  email: kernelTenants.email,
  phone: kernelTenants.phone,
  website: kernelTenants.website,
  isTestData: kernelTenants.isTestData,
};

type ProfileKey = keyof typeof profileColumns;

/** Les clés écrivables depuis l'extérieur. `isTestData` en est exclue PAR CONSTRUCTION. */
const WRITABLE_KEYS = (Object.keys(profileColumns) as ProfileKey[]).filter(
  (key) => key !== "isTestData",
);

function toProfile(row: Record<ProfileKey, unknown>): CompanyProfileFields {
  return {
    legalName: (row.legalName as string | null) ?? null,
    legalForm: (row.legalForm as string | null) ?? null,
    addressLine1: (row.addressLine1 as string | null) ?? null,
    addressLine2: (row.addressLine2 as string | null) ?? null,
    postalCode: (row.postalCode as string | null) ?? null,
    city: (row.city as string | null) ?? null,
    countryCode: (row.countryCode as string | null) ?? null,
    siren: (row.siren as string | null) ?? null,
    siret: (row.siret as string | null) ?? null,
    vatNumber: (row.vatNumber as string | null) ?? null,
    rcs: (row.rcs as string | null) ?? null,
    capitalCents: (row.capitalCents as number | null) ?? null,
    capitalCurrency: (row.capitalCurrency as string | null) ?? null,
    iban: (row.iban as string | null) ?? null,
    bic: (row.bic as string | null) ?? null,
    // `null` reste `null` : « option non déclarée » n'est ni vrai ni faux, et l'émission le refuse.
    vatOnDebits: (row.vatOnDebits as boolean | null) ?? null,
    locale: (row.locale as string | null) ?? null,
    email: (row.email as string | null) ?? null,
    phone: (row.phone as string | null) ?? null,
    website: (row.website as string | null) ?? null,
    isTestData: row.isTestData === true,
  };
}

/**
 * Lit l'identité du tenant. `null` si la ligne n'existe pas — ce qui, en pratique, n'arrive
 * qu'avec une session dont l'espace a été supprimé : le tenant vient d'une session déjà résolue.
 * Le dépôt ne conclut rien : il rend la valeur absente et laisse la route répondre.
 */
export async function readCompanyProfile(tenantId: string): Promise<CompanyProfileFields | null> {
  const rows = await getDb()
    .select(profileColumns)
    .from(kernelTenants)
    .where(eq(kernelTenants.id, tenantId))
    .limit(1);
  const row = rows[0];
  if (!row) return null;
  return toProfile(row as Record<ProfileKey, unknown>);
}

/**
 * Écrit l'identité du tenant, UNIQUEMENT les clés réellement présentes dans `patch` — une clé
 * absente ne veut pas dire « effacer » (voir `company-input.ts`, point 1). Rend le profil relu,
 * ou `null` si aucune ligne du tenant n'a été touchée.
 *
 * Un `CHECK` ou une longueur dépassée que la route n'aurait pas vu est reclassé en `400`
 * NOMMANT la contrainte — jamais en 500. La leçon est celle du doublon d'e-mail du CRM (P051) :
 * un refus de la base présenté comme un incident technique est une cause mensongère.
 */
export async function writeCompanyProfile(
  tenantId: string,
  patch: Partial<CompanyProfileFields>,
): Promise<CompanyProfileFields | null> {
  const writes: Record<string, unknown> = {};
  for (const key of WRITABLE_KEYS) {
    if (Object.prototype.hasOwnProperty.call(patch, key)) {
      writes[key] = patch[key] ?? null;
    }
  }
  if (Object.keys(writes).length === 0) {
    throw KernelError.invalidInput("Aucun champ à mettre à jour.");
  }

  try {
    const rows = await getDb()
      .update(kernelTenants)
      .set(writes)
      .where(eq(kernelTenants.id, tenantId))
      .returning(profileColumns);
    const row = rows[0];
    if (!row) return null;
    return toProfile(row as Record<ProfileKey, unknown>);
  } catch (error) {
    const code = pgErrorCode(error);
    if (code === "23514" || code === "22001") {
      const constraint = pgErrorConstraint(error);
      throw KernelError.invalidInput(
        code === "22001"
          ? "Une valeur dépasse la longueur autorisée en base."
          : `La base a refusé la valeur (contrainte ${constraint ?? "inconnue"}).`,
        { sqlstate: code, constraint: constraint ?? null },
      );
    }
    throw error;
  }
}
