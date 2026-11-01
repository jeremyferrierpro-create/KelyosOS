/**
 * Feature 027 — garde d'émission EN 16931 (module PUR, sans I/O).
 *
 * T015 : la transition `draft → sent` est bloquée si le document n'est pas conforme.
 * Cinq refus distincts, aucun numéro consommé.
 */
import type { FiscalRefusal } from "@/lib/fiscal/refusal";
import { refusal } from "@/lib/fiscal/refusal";

export type EmissionGuard =
  | { ok: true }
  | { ok: false; reason: FiscalRefusal; missing: string[] };

/**
 * Vérifie qu'un document est conforme pour l'émission (draft → sent).
 * Les contrôles sont purs : aucune I/O, aucune lecture de base.
 */
export function checkEmissionReadiness(input: {
  sellerCountryCode: string | null;
  buyerTaxId: string | null;
  buyerTaxScheme: string | null;
  buyerCountryCode: string | null;
  operationNature: string | null;
  lineCount: number;
}): EmissionGuard {
  const { sellerCountryCode, buyerTaxId, buyerTaxScheme, buyerCountryCode, operationNature, lineCount } = input;

  // 1. Pays du vendeur manquant
  if (!sellerCountryCode) {
    return refusal("seller_country_missing", ["country_code"]);
  }

  // 2. Identité acheteur incomplète (professionnel sans TVA)
  if (buyerTaxScheme && buyerTaxScheme !== "NONE" && !buyerTaxId) {
    return refusal("buyer_tax_id_missing", ["tax_id"]);
  }

  // 3. Adresse de facturation manquante (acheteur sans pays)
  if (!buyerCountryCode) {
    return refusal("buyer_address_missing", ["country_code"]);
  }

  // 4. Nature de l'opération manquante
  if (!operationNature) {
    return refusal("operation_nature_missing", ["operation_nature"]);
  }

  // 5. Document sans ligne
  if (lineCount <= 0) {
    return { ok: false, reason: "operation_nature_missing" as FiscalRefusal, missing: ["lines"] };
  }

  return { ok: true };
}
