/**
 * specs/043 (P067 / C-122, moteur `#29`) T010 — les **cartes de taux versionnées par date de
 * départ** (décision **D14** du propriétaire ; décisions **D-3** et **D-3bis** de l'unité).
 *
 * Module **PUR** (FR-003). Ce fichier est la **moitié invisible** de la garde de non-chevauchement,
 * et la mesure explique pourquoi elle n'est pas optionnelle :
 *  - `log/v6-probe-exclusion.log` (03/11) — `btree_gist 1.8` s'installe sous le rôle de l'atelier,
 *    et `EXCLUDE USING gist … daterange(valid_from, COALESCE(valid_to,'9999-12-31'), '[)')` **mord**
 *    sur deux périodes ouvertes (`23P01`) ;
 *  - **mais** l'index `erp_rate_cards_open_unique … WHERE valid_to IS NULL` ne voit que les cartes
 *    **ouvertes** : deux périodes **fermées** qui se chevauchent passent entre les deux gardes SQL.
 *
 * La base refuse ce qu'elle voit ; ce module refuse ce qu'elle ne voit pas, et **nomme** ce que
 * `23P01` ne dit pas (quelle colonne, quelle carte, quelle date) — sinon l'écran affiche un code
 * Postgres à un opérateur qui doit corriger un tarif.
 *
 * **D-3bis — « une carte ne se modifie pas » est rendu exécutable** : `assertCardMutation` n'admet
 * **qu'une** écriture sur une carte existante, la clôture de `valid_to` de `NULL` vers une date. Tout
 * le reste (taux, monnaie, unité, date de départ, scope) est **immuable** : on insère la suivante.
 *
 * Convention de période, mesurée dans le `CHECK` de `0031` : `valid_to` est **exclusif** (`[)`).
 * Deux cartes `[2026-01-01, 2026-07-01)` et `[2026-07-01, ∞)` ne se chevauchent donc pas — c'est
 * exactement ce que D14 demande (« se remplace **à compter d'une date** »).
 */

import { PricingError, RATE_KINDS, type RateKind } from "./refs";

export type RateCardLike = {
  id: string;
  rateKind: string;
  familyId: string | null;
  roleCode: string | null;
  rateCents: number;
  currency: string;
  unit: string;
  /** `YYYY-MM-DD`. */
  validFrom: string;
  /** `YYYY-MM-DD`, **exclusif** ; `null` = la carte est la carte en cours. */
  validTo: string | null;
};

export type CardCriterion = {
  at: string;
  rateKind: string;
  familyId: string | null;
  roleCode: string | null;
};

const OPEN_END = "9999-12-31";

/**
 * Ce que la contrainte SQL compare, rendu lisible : `kind` + famille + rôle, les `NULL` devenant un
 * sentinelle **explicite** (le même `COALESCE(…, '*')` que dans l'index partiel de `0031` — sinon
 * deux cartes `NULL` ne se « ressemblent » pas et la garde passe à travers).
 */
export function cardScopeKey(carte: Pick<RateCardLike, "rateKind" | "familyId" | "roleCode">): string {
  return [carte.rateKind, carte.familyId ?? "*", carte.roleCode ?? "*"].join("|");
}

/** Intersection de deux périodes `[de, vers)` avec `null` = ouvert. */
export function rangesOverlap(
  a: { validFrom: string; validTo: string | null },
  b: { validFrom: string; validTo: string | null },
): boolean {
  const finA = a.validTo ?? OPEN_END;
  const finB = b.validTo ?? OPEN_END;
  return a.validFrom < finB && b.validFrom < finA;
}

/** La carte couvre-t-elle la date cherchée ? */
export function coversDate(carte: RateCardLike, at: string): boolean {
  return carte.validFrom <= at && (carte.validTo === null || at < carte.validTo);
}

/**
 * `null` quand la carte proposée peut être insérée ; sinon **la paire en conflit**.
 * La carte elle-même (et une carte déjà fermée d'elle) est exclue du champ de comparaison.
 */
export function findCardOverlap(
  cartes: readonly RateCardLike[],
  candidate: RateCardLike,
): { carte: RateCardLike; avec: RateCardLike } | null {
  for (const existante of cartes) {
    if (existante.id === candidate.id) continue;
    if (cardScopeKey(existante) !== cardScopeKey(candidate)) continue;
    if (rangesOverlap(existante, candidate)) return { carte: candidate, avec: existante };
  }
  return null;
}

/**
 * Le prix d'une date : **la** carte du scope qui couvre `at`. Deux cartes → refus (le moteur ne
 * choisit pas à la place de l'atelier) ; zéro → refus (jamais un prix implicite, encore moins `1`).
 */
export function resolveCardAt(cartes: readonly RateCardLike[], critere: CardCriterion): RateCardLike {
  const scope = cardScopeKey(critere);
  const candidates = cartes.filter((c) => cardScopeKey(c) === scope && coversDate(c, critere.at));

  if (candidates.length === 0) {
    throw new PricingError(
      "RATE_CARD_ABSENT",
      `aucune carte de taux ne couvre ${critere.at} pour ce scope — le prix n'est pas calculé, il manque`,
      { at: critere.at, rateKind: critere.rateKind, familyId: critere.familyId, roleCode: critere.roleCode },
    );
  }
  if (candidates.length > 1) {
    throw new PricingError(
      "RATE_CARD_OVERLAP",
      `${candidates.length} cartes couvrent ${critere.at} sur ${scope} : ` +
        candidates.map((c) => `${c.id}[${c.validFrom}→${c.validTo ?? "ouvert"}]`).join(", "),
      {
        at: critere.at,
        scope,
        cartes: candidates.map((c) => c.id).join(","),
        colonnes: "erp_rate_cards.valid_from, erp_rate_cards.valid_to",
      },
    );
  }
  return candidates[0];
}

/** Champs qu'une écriture sur une carte **existante** est admise à toucher. */
const CHAMPS_ADMIS = ["validTo"] as const;

/**
 * **D-3bis**. Une mutation de carte n'est pas « modifier un tarif » : c'est **fermer** une période.
 * Renvoie la carte telle qu'elle doit être écrite après coup, et dit si oui ou non il y a clôture.
 */
export function assertCardMutation(
  existante: RateCardLike,
  patch: Partial<RateCardLike>,
): { carte: RateCardLike; cloture: boolean } {
  for (const [champ, valeur] of Object.entries(patch)) {
    if (valeur === undefined) continue;
    if (!(CHAMPS_ADMIS as readonly string[]).includes(champ)) {
      throw new PricingError("RATE_CARD_IMMUTABLE", `une carte de taux ne se modifie pas, elle se remplace`, {
        carte: existante.id,
        champ,
        valeur: String(valeur),
        admis: CHAMPS_ADMIS.join(", "),
        remplacement: "POST /api/settings/pricing/rate-cards avec une nouvelle valid_from",
      });
    }
    if (champ === "validTo") {
      if (existante.validTo !== null) {
        throw new PricingError("RATE_CARD_IMMUTABLE", "cette carte est déjà fermée : sa période est historique", {
          carte: existante.id,
          champ: "validTo",
          valide_deja: existante.validTo,
          demande: String(valeur),
        });
      }
      if (typeof valeur !== "string" || valeur < existante.validFrom) {
        throw new PricingError("RATE_CARD_IMMUTABLE", "clôture impossible : la date demandée précède le départ", {
          carte: existante.id,
          champ: "validTo",
          valid_from: existante.validFrom,
          demande: String(valeur),
          contrainte: "erp_rate_cards_period_chk",
        });
      }
      return { carte: { ...existante, validTo: valeur }, cloture: true };
    }
  }
  return { carte: existante, cloture: false };
}

/**
 * Le **remplacement à compter d'une date** (D14), en une écriture : la nouvelle carte est insérée,
 * l'ancienne est fermée **à son départ** — pas modifiée d'un centime ailleurs.
 * Refuse une nouvelle carte antérieure à celle qu'elle remplace, et refuse tout chevauchement avec
 * les autres cartes du scope (la garde de `findCardOverlap`, donc y compris les périodes fermées).
 */
export function replaceCardAsOf(
  cartes: readonly RateCardLike[],
  carteARemplacerId: string,
  nouvelle: RateCardLike,
): { cartes: RateCardLike[]; close: RateCardLike } {
  const existante = cartes.find((c) => c.id === carteARemplacerId);
  if (!existante) {
    throw new PricingError("RATE_CARD_ABSENT", "la carte à remplacer est introuvable dans ce tenant", {
      carte: carteARemplacerId,
    });
  }
  if (cardScopeKey(existante) !== cardScopeKey(nouvelle)) {
    throw new PricingError("RATE_CARD_IMMUTABLE", "un remplacement garde le même scope (kind, famille, rôle)", {
      carte: existante.id,
      scope_actuel: cardScopeKey(existante),
      scope_demande: cardScopeKey(nouvelle),
    });
  }
  if (nouvelle.validFrom <= existante.validFrom) {
    throw new PricingError(
      "RATE_CARD_IMMUTABLE",
      "remplacer « à compter d'une date » veut dire une date de départ **postérieure**",
      { carte: existante.id, valid_from: existante.validFrom, demande: nouvelle.validFrom },
    );
  }
  if (existante.validTo !== null && nouvelle.validFrom >= existante.validTo) {
    throw new PricingError("RATE_CARD_IMMUTABLE", "cette carte est déjà fermée avant la date demandée", {
      carte: existante.id,
      valid_to: existante.validTo,
      demande: nouvelle.validFrom,
    });
  }

  const ferme: RateCardLike = { ...existante, validTo: nouvelle.validFrom };
  const suite = cartes.map((c) => (c.id === existante.id ? ferme : c)).concat(nouvelle);
  const conflit = findCardOverlap(suite, nouvelle);
  if (conflit) {
    throw new PricingError(
      "RATE_CARD_OVERLAP",
      `la nouvelle carte chevauche ${conflit.avec.id} sur ${cardScopeKey(nouvelle)}`,
      {
        carte: nouvelle.id,
        avec: conflit.avec.id,
        valid_from: nouvelle.validFrom,
        valid_to: nouvelle.validTo ?? "ouvert",
        colonnes: "erp_rate_cards.valid_from, erp_rate_cards.valid_to",
      },
    );
  }
  return { cartes: suite, close: ferme };
}

/** Le `kind` est une liste fermée (D-7) : une carte « bill » et une carte « cost » ne sont pas le même objet. */
export function assertRateKind(v: unknown): asserts v is RateKind {
  if (!isRateKindValue(v)) {
    throw new PricingError("PRICING_INPUT_INVALID", `kind de carte hors liste fermée`, {
      champ: "rate_kind",
      recu: String(v),
      attendus: RATE_KINDS.join(", "),
    });
  }
}

export function isRateKindValue(v: unknown): v is RateKind {
  return typeof v === "string" && (RATE_KINDS as readonly string[]).includes(v);
}
