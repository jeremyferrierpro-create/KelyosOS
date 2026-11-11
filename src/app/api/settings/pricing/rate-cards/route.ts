/**
 * specs/043 T019 (FR-006, D-3bis, D14) — `/api/settings/pricing/rate-cards`.
 *
 *  GET   → les cartes du scope demandé, **avec leurs dates de départ** (`settings:read`)
 *  POST  → insérer une carte qui **commence** à une date (`settings:write`)
 *  PATCH → **clôturer** une carte ouverte (`settings:write`) — rien d'autre n'existe
 *
 * Deux refus structurels, et c'est tout le sujet de cette route :
 *
 *  1. **changer un tarif n'existe pas.** Un `PATCH` qui porte une autre clé que `id`/`validTo` est
 *     refusé sur les **clés**, avant la moindre lecture de la carte visée : `assertCardMutation`
 *     (`rate-card.ts`) applique la même règle mais a besoin de la ligne en base, donc d'un SQL — et
 *     le test de T019 exige justement qu'un `PATCH { rateCents }` ne **coûte aucun** appel au dépôt.
 *     Le refus est un **422 nommé** (`RATE_CARD_IMMUTABLE`) qui dit quel champ et quel geste à la
 *     place, pas un 400 « corps invalide » : le corps est bien formé, c'est l'intention qui est illégale.
 *  2. **deux périodes qui se recouvrent** sont refusées en nommant les colonnes (`valid_from`,
 *     `valid_to`), la carte en cause et les deux dates. La base voit ce qu'elle voit — l'index partiel
 *     `erp_rate_cards_open_unique` ne regarde que les cartes **ouvertes** (mesure `log/v6-probe-exclusion.log`) —
 *     donc `findCardOverlap` juge avant l'insertion, y compris contre une période déjà fermée.
 *
 * Le geste D14 complet — « remplacer à compter du 1ᵉʳ juillet » — est **deux écritures dans l'ordre** :
 * `PATCH { id, validTo: "2026-07-01" }` puis `POST { validFrom: "2026-07-01" }`. La convention `[)`
 * (bord exclusif, `erp_rate_cards_period_chk`) fait que les deux périodes ne se chevauchent pas.
 * Une route qui fermerait l'ancienne toute seule choisirait à la place de l'atelier ; le moteur ne
 * fait pas ce choix (`replaceCardAsOf` existe pour un appel qui **assume** les deux mouvements).
 */
import { NextRequest } from "next/server";

import { mustParse, paramsToObject } from "@/lib/kernel/contracts";
import { resolveAuth, requireScope } from "@/lib/kernel/auth";
import { baseContext, runGuarded } from "@/lib/kernel/http";
import { assertTrustedOrigin, sessionBearer } from "@/lib/kernel/cookies";
import { defaultStore } from "@/lib/kernel/store";
import { KernelError } from "@/lib/kernel/errors";
import { SCOPE } from "@/lib/kernel/types";
import { cardScopeKey, findCardOverlap, type RateCardLike } from "@/lib/pricing/rate-card";
import { PricingError } from "@/lib/pricing/refs";
import { closeRateCard, insertRateCard, listRateCards, readPricingSettings } from "@/lib/services/store";
import {
  RateCardCloseSchema,
  RateCardCreateSchema,
  RateCardQuerySchema,
  assertCloseOnlyKeys,
} from "@/lib/services/services-input";
import { jouePure } from "@/lib/services/refus";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** `familyCode` (liste fermée, ce que voit l'atelier) → `family_id` de **ce** tenant (ce que voit la base). */
async function familyIdDuTenant(tenantId: string, familyCode: string): Promise<string> {
  const reglages = await readPricingSettings(tenantId);
  const famille = reglages.families.find((f) => f.code === familyCode);
  if (!famille) {
    throw KernelError.unprocessable(
      `famille « ${familyCode} » non ouverte dans cet atelier : posez d'abord sa marge cible`,
      { champ: "familyCode", recu: familyCode, colonne: "erp_service_families.tenant_id", ecrire: "POST /api/settings/pricing { familyMargins }" },
    );
  }
  return famille.id;
}

export async function GET(req: NextRequest) {
  const ctx = baseContext(req);
  return runGuarded(ctx, async (c) => {
    const auth = await resolveAuth(sessionBearer(req), defaultStore());
    requireScope(auth.principal, SCOPE.settingsRead);
    c.auth = auth;

    const filtre = mustParse(RateCardQuerySchema, paramsToObject(req.nextUrl.searchParams));
    const familyId = filtre.familyCode ? await familyIdDuTenant(auth.tenant.id, filtre.familyCode) : undefined;
    const cartes = await listRateCards(auth.tenant.id, {
      rateKind: filtre.rateKind,
      familyId,
      roleCode: filtre.roleCode,
    });
    const borne = filtre.limit ?? 100;
    return { count: cartes.length, limit: borne, cartes: cartes.slice(0, borne) };
  });
}

export async function POST(req: NextRequest) {
  const ctx = baseContext(req);
  return runGuarded(ctx, async (c) => {
    assertTrustedOrigin(req);
    const auth = await resolveAuth(sessionBearer(req), defaultStore());
    requireScope(auth.principal, SCOPE.settingsWrite);
    c.auth = auth;

    let corps: unknown;
    try {
      corps = await req.json();
    } catch {
      throw KernelError.invalidInput("Corps JSON invalide.");
    }
    const entree = mustParse(RateCardCreateSchema, corps);
    const familyId = await familyIdDuTenant(auth.tenant.id, entree.familyCode);

    const nouvelle: RateCardLike = {
      id: "",
      rateKind: entree.rateKind,
      familyId,
      roleCode: entree.roleCode ?? null,
      rateCents: entree.rateCents,
      currency: entree.currency,
      unit: entree.unit,
      validFrom: entree.validFrom,
      validTo: entree.validTo ?? null,
    };

    // Lecture du scope, puis **garde pure** : la liste des cartes ne se trie pas à la main, et une
    // insertion entre les deux n'est pas un motif pour laisser passer un recouvrement.
    const existantes = await listRateCards(auth.tenant.id, {
      rateKind: entree.rateKind,
      familyId,
      roleCode: entree.roleCode ?? null,
    });
    await jouePure(() => {
      const conflit = findCardOverlap(existantes, nouvelle);
      if (!conflit) return null;
      throw new PricingError("RATE_CARD_OVERLAP",
        `la carte à compter du ${nouvelle.validFrom} chevauche ${conflit.avec.id} sur ${cardScopeKey(nouvelle)}`,
        {
          champ: "valid_from",
          avec: conflit.avec.id,
          valid_from: nouvelle.validFrom,
          valid_to: nouvelle.validTo ?? "ouvert",
          avec_valid_from: conflit.avec.validFrom,
          avec_valid_to: conflit.avec.validTo ?? "ouvert",
          colonnes: "erp_rate_cards.valid_from, erp_rate_cards.valid_to",
          contrainte: "erp_rate_cards_period_excl",
          cloturer: "PATCH { id, validTo } avant d'insérer la suivante",
        });
    });

    const carte = await insertRateCard(
      auth.tenant.id,
      {
        rateKind: entree.rateKind,
        familyId,
        roleCode: entree.roleCode ?? null,
        rateCents: entree.rateCents,
        currency: entree.currency,
        unit: entree.unit,
        validFrom: entree.validFrom,
        validTo: entree.validTo ?? null,
      },
      auth.principal.id,
    );
    return { card: carte };
  });
}

export async function PATCH(req: NextRequest) {
  const ctx = baseContext(req);
  return runGuarded(ctx, async (c) => {
    assertTrustedOrigin(req);
    const auth = await resolveAuth(sessionBearer(req), defaultStore());
    requireScope(auth.principal, SCOPE.settingsWrite);
    c.auth = auth;

    let corps: unknown;
    try {
      corps = await req.json();
    } catch {
      throw KernelError.invalidInput("Corps JSON invalide.");
    }

    // **Avant** tout SQL : la forme du geste, pas son contenu, est ce qui est illégal ici.
    await jouePure(() => assertCloseOnlyKeys(corps));
    const { id, validTo } = mustParse(RateCardCloseSchema, corps);

    const carte = await closeRateCard(auth.tenant.id, id, validTo, auth.principal.id);
    if (!carte) {
      // Le `WHERE` gardé (`valid_to IS NULL AND valid_from <= $date`) ne peut pas dire **lequel** des
      // deux manques a mordu, et le redemander en lecture serait une seconde instruction. La réponse
      // nomme les deux, sans inventer le troisième état.
      throw KernelError.conflict("clôture impossible : carte introuvable dans cet atelier, ou déjà fermée, ou fermée avant son départ", {
        carte: id,
        valid_to: validTo,
        contraintes: "erp_rate_cards_period_chk, erp_rate_cards_open_unique",
      });
    }
    return { card: carte };
  });
}
