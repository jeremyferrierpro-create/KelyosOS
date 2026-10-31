/**
 * PDP — **préparation** de la Plateforme de Dématérialisation Partenaire (module PUR, sans I/O).
 *
 * La réforme française 2026 impose, au-delà du Factur-X (que Kelyos sait déjà émettre), le dépôt
 * de chaque facture sur une **PDP** agréée, qui transmet ensuite au « Portail Public de Facturation ».
 * Ce dépôt suppose deux choses que Kelyos N'A PAS ENCORE : une immatriculation RÉELLE (un SIREN
 * autre que celui du vendeur de test) et un **compte bancaire compatible** identifiant le créancier.
 *
 * Ce module ne TRANSMET RIEN. Il juge, à partir du seul profil vendeur, si les préconditions d'une
 * future transmission PDP sont réunies, et nomme ce qui manque — exactement comme `party.ts` nomme
 * un acheteur incomplet. Le verdict est un état d'avancement, jamais une promesse tenue : tant qu'une
 * seule case est vide, la transmission reste « en préparation » (cohérent avec `transport.ts`).
 *
 * Aucune valeur n'est inventée, aucun pays n'est supposé : on relit le profil, on applique les MÊMES
 * validateurs de forme que l'émission (`profile.ts`), et on le dit. Deux implémentations du même
 * contrôle (SIREN, IBAN) finiraient par diverger ; ici il n'y en a qu'une.
 */
import { blankToNull, ibanIssue, bicIssue, isSiren, validateCompanyProfile } from "@/lib/company/profile";
import type { CompanyProfileFields } from "@/lib/company/profile";

/** Un item de la liste de préparation, rendu tel quel à l'écran. */
export interface PdpChecklistItem {
  key: "emission" | "registration" | "bank" | "pdp_choice";
  label: string;
  state: "ok" | "missing" | "invalid";
  detail: string;
}

export interface PdpReadiness {
  /** Vrai seulement quand TOUTES les préconditions sont réunies : la transmission peut s'armer. */
  ready: boolean;
  items: PdpChecklistItem[];
  /** Phrase d'état, lisible, qui ne prétend jamais à une conformité non atteinte. */
  headline: string;
}

/**
 * Le regard de préparation sur le profil vendeur. L'ordre suit le chemin critique :
 * émettre → être immatriculé POUR DE VRAI → disposer d'un compte bancaire → choisir une PDP.
 */
export function assessPdpReadiness(
  profile: CompanyProfileFields,
  /** Une PDP déjà contractualisée (identifiant) — absente aujourd'hui, donc ce point reste manquant. */
  chosenPdp: string | null = null,
): PdpReadiness {
  const items: PdpChecklistItem[] = [];

  // 1. Émettre déjà conforme : le profil doit satisfaire le regard d'émission.
  const emission = validateCompanyProfile(profile);
  items.push({
    key: "emission",
    label: "Identité vendeur conforme pour l'émission Factur-X",
    state: emission.ok ? "ok" : "invalid",
    detail: emission.ok
      ? "Le profil satisfait les mentions obligatoires d'une facture."
      : `Ce qui bloque l'émission : ${formatGuard(emission).join(", ")}.`,
  });

  // 2. Immatriculation RÉELLE : un SIREN valide au Luhn mais porté par le vendeur de test
  //    (`isTestData`) n'immatricule personne. C'est dit honnêtement, pas compté comme acquis.
  const siren = blankToNull(profile.siren);
  items.push({
    key: "registration",
    label: "Immatriculation réelle (SIREN non générique)",
    state: profile.isTestData ? "missing" : isSiren(siren) ? "ok" : "invalid",
    detail: profile.isTestData
      ? "Identité de TEST détectée : aucune PDP n'accepterait ce SIREN. Renseigner l'entreprise réelle dans Réglages › Entreprise."
      : isSiren(siren)
        ? `SIREN ${siren} de forme valide (le contrôle d'existence à l'annuaire relève d'un tiers de confiance).`
        : "SIREN absent ou mal formé (9 chiffres, contrôle de Luhn).",
  });

  // 3. Compte bancaire compatible : IBAN (mod 97) et BIC de forme valide, pays SEPA de préférence.
  const iban = blankToNull(profile.iban);
  const bic = blankToNull(profile.bic);
  const ibanProblem = ibanIssue(iban);
  const bicProblem = bicIssue(bic);
  const bankState: PdpChecklistItem["state"] =
    iban === null ? "missing" : ibanProblem !== null ? "invalid" : "ok";
  items.push({
    key: "bank",
    label: "Compte bancaire du créancier (IBAN, le cas échéant BIC)",
    state: bankState,
    detail:
      iban === null
        ? "Aucun IBAN : le compte qui encaissera les paiements n'est pas déclaré."
        : ibanProblem !== null
          ? `IBAN refusé : ${ibanProblem}.`
          : bicProblem !== null
            ? `IBAN ${iban} correct, mais BIC à corriger : ${bicProblem}.`
            : `IBAN ${iban}${bic ? ` · BIC ${bic}` : " (BIC non renseigné)"} — validité au format, l'encaissement réel relève de la banque.`,
  });

  // 4. Une PDP agrée choisie et contractualisée — le contrat lui-même n'existe pas encore.
  items.push({
    key: "pdp_choice",
    label: "Plateforme de dématérialisation partenaire choisie",
    state: chosenPdp ? "ok" : "missing",
    detail: chosenPdp
      ? `PDP retenue : ${chosenPdp}.`
      : "Aucune PDP contractualisée. Le transport reste « en préparation » (voir `pdp/transport.ts`).",
  });

  const ready = items.every((i) => i.state === "ok");
  const headline = ready
    ? "Préconditions réunies : la transmission PDP peut être armée."
    : "Transmission PDP en préparation — Kelyos émet du Factur-X, mais le dépôt chez une PDP attend une immatriculation réelle, un compte bancaire et une plateforme choisie.";

  return { ready, items, headline };
}

/** Les motifs d'un refus `Guarded`, aplatis en chaînes lisibles (missing + invalid). */
function formatGuard(guard: ReturnType<typeof validateCompanyProfile>): string[] {
  if (guard.ok) return [];
  return [...guard.missing, ...guard.invalid];
}
