/**
 * specs/043 (P067 / C-122) T018-T021 — le **dépôt** du domaine services & tarification.
 *
 * Il vit hors de `src/lib/pricing/` pour une raison mesurable, pas stylistique : la garde
 * d'absence (`src/lib/pricing/absence-io.test.ts`, T017) scalpe les modules du moteur et refuse
 * `@/lib/db`, `drizzle`, `neondatabase`. Un dix-septième module « pricing avec SQL » rendrait cette
 * garde fausse. Ici donc : **tout** le SQL, et **rien** d'un calcul — chaque fonction lit ou écrit,
 * aucune ne décide d'un prix.
 *
 * Trois règles reprises aux précédents du dépôt, et vérifiables dans ces signatures :
 *  - le **premier argument est toujours `tenantId`** (`erp/repository.ts`) : le cloisonnement n'est
 *    pas une clause qu'un appelant peut oublier, c'est la place obligatoire de l'identifiant ;
 *  - une **garde qui compte s'écrit dans le `WHERE`** de l'instruction, pas dans une lecture suivie
 *    d'une écriture (précédent mesuré `addPayment`, `over_capacity`) : deux requêtes concurrentes
 *    s'glisseraient entre les deux ;
 *  - le pilote est **HTTP** : il n'existe aucun `db.transaction(` dans `src`. Une écriture qui doit
 *    être atomique — version + lignes + trace — est donc **une seule instruction** (`executeRows`
 *    avec CTE), comme `createDocument`: sinon un refus à mi-chemin laisse une version sans trace,
 *    c'est-à-dire un prix non rejouable.
 *
 * `isDatabaseConfigured()` est testé **ici**, pas dans la route : les gardes d'accès et les gardes
 * pures parlent avant (une disponibilité manquante n'ouvre pas une porte, et ne remplace pas un 401).
 */
import { and, asc, eq, isNull, sql } from "drizzle-orm";

import {
  erpFxRates,
  erpPaymentTerms,
  erpPriceVersions,
  erpPricingSettings,
  erpRateCards,
  erpServiceFamilies,
  erpServices,
  getDb,
  isDatabaseConfigured,
} from "@/lib/db";
import { executeRows } from "@/lib/db/execute-rows";
import { KernelError } from "@/lib/kernel/errors";
import { PRICE_ENGINE_VERSION } from "@/lib/pricing/engine";
import type { FxRateRow } from "@/lib/pricing/fx";
import type { PricingLine, PriceTrace, PricingTotals } from "@/lib/pricing/refs";
import { SERVICE_FAMILY_LABELS, type PricingSettingsPatchBody } from "./services-input";

/** La base absente est une **indisponibilité** (503), jamais un tableau vide. */
function db() {
  if (!isDatabaseConfigured()) {
    throw KernelError.unavailable("Tarification indisponible : DATABASE_URL absent de la configuration serveur.");
  }
  return getDb();
}

/* --------------------------------------------------------------------------- Réglages */

export type FamilyRow = { id: string; code: string; label: string; targetMarginBps: number };

export type PricingSettingsView = {
  defaultCurrency: string;
  defaultPaymentTermCode: string | null;
  engineVersion: string;
  families: FamilyRow[];
};

/**
 * Une ligne de famille de la liste fermée (D11) **naît** quand l'atelier pose une marge dessus : le
 * `code` vient de la liste, le libellé aussi (`SERVICE_FAMILY_LABELS`), et l'atelier le renomme
 * ensuite sur l'écran. Le contraire — exiger que la ligne existe déjà — rendrait le premier réglage
 * d'un tenant neuf impossible, faute de seed : `drizzle/0031_pricing_engine.sql` n'insère rien
 * (mesuré : 0 `INSERT INTO`).
 */
async function ensureFamily(tenantId: string, code: keyof typeof SERVICE_FAMILY_LABELS): Promise<string> {
  const lignes = await db()
    .select({ id: erpServiceFamilies.id })
    .from(erpServiceFamilies)
    .where(and(eq(erpServiceFamilies.tenantId, tenantId), eq(erpServiceFamilies.code, code)))
    .limit(1);
  if (lignes.length > 0) return lignes[0]!.id;

  const inserees = await db()
    .insert(erpServiceFamilies)
    .values({ tenantId, code, label: SERVICE_FAMILY_LABELS[code] })
    .onConflictDoNothing()
    .returning({ id: erpServiceFamilies.id });
  if (inserees.length > 0) return inserees[0]!.id;

  // Conflit gagn par une requête concurrente : on relit, on ne rejoue pas l'insertion.
  const relues = await db()
    .select({ id: erpServiceFamilies.id })
    .from(erpServiceFamilies)
    .where(and(eq(erpServiceFamilies.tenantId, tenantId), eq(erpServiceFamilies.code, code)))
    .limit(1);
  if (relues.length === 0) throw KernelError.conflict(`Famille « ${code} » introuvable après insertion.`);
  return relues[0]!.id;
}

export async function readPricingSettings(tenantId: string): Promise<PricingSettingsView> {
  const [reglage] = await db()
    .select({
      defaultCurrency: erpPricingSettings.defaultCurrency,
      engineVersion: erpPricingSettings.engineVersion,
      termCode: erpPaymentTerms.code,
    })
    .from(erpPricingSettings)
    .leftJoin(erpPaymentTerms, and(eq(erpPaymentTerms.tenantId, tenantId), eq(erpPaymentTerms.id, erpPricingSettings.defaultPaymentTermId)))
    .where(eq(erpPricingSettings.tenantId, tenantId))
    .limit(1);

  const familles = await db()
    .select({
      id: erpServiceFamilies.id,
      code: erpServiceFamilies.code,
      label: erpServiceFamilies.label,
      targetMarginBps: erpServiceFamilies.targetMarginBps,
    })
    .from(erpServiceFamilies)
    .where(eq(erpServiceFamilies.tenantId, tenantId))
    .orderBy(asc(erpServiceFamilies.code));

  return {
    defaultCurrency: reglage?.defaultCurrency ?? "EUR",
    defaultPaymentTermCode: reglage?.termCode ?? null,
    engineVersion: reglage?.engineVersion ?? PRICE_ENGINE_VERSION,
    families: familles,
  };
}

/**
 * Écrit le réglage **du tenant** (`erp_pricing_settings` : une ligne, `tenant_id` unique) et les
 * marges de ses familles. `defaultPaymentTermCode` se résout en `default_payment_term_id` **de ce
 * tenant** : une modalité qu'il n'a pas est un refus nommé, pas une clé étrangère en 500.
 */
export async function writePricingSettings(
  tenantId: string,
  patch: PricingSettingsPatchBody,
): Promise<PricingSettingsView> {
  const actuel = await readPricingSettings(tenantId);
  const termeId = await resolveTermId(tenantId, patch.defaultPaymentTermCode ?? actuel.defaultPaymentTermCode);

  await db()
    .insert(erpPricingSettings)
    .values({
      tenantId,
      defaultCurrency: patch.defaultCurrency ?? actuel.defaultCurrency,
      defaultPaymentTermId: termeId,
      engineVersion: PRICE_ENGINE_VERSION,
    })
    .onConflictDoUpdate({
      target: erpPricingSettings.tenantId,
      set: {
        defaultCurrency: patch.defaultCurrency ?? actuel.defaultCurrency,
        defaultPaymentTermId: termeId,
        updatedAt: new Date(),
      },
    });

  for (const marge of patch.familyMargins ?? []) {
    const id = await ensureFamily(tenantId, marge.code as keyof typeof SERVICE_FAMILY_LABELS);
    await db()
      .update(erpServiceFamilies)
      .set({ targetMarginBps: marge.targetMarginBps, updatedAt: new Date() })
      .where(and(eq(erpServiceFamilies.tenantId, tenantId), eq(erpServiceFamilies.id, id)));
  }

  return readPricingSettings(tenantId);
}

/** La modalité de paiement du tenant, par son code de liste fermée. `null` = on ne touche pas au réglage. */
async function resolveTermId(tenantId: string, code: string | null): Promise<string | null> {
  if (code === null) return null;
  const lignes = await db()
    .select({ id: erpPaymentTerms.id })
    .from(erpPaymentTerms)
    .where(and(eq(erpPaymentTerms.tenantId, tenantId), eq(erpPaymentTerms.code, code)))
    .limit(1);
  if (lignes.length === 0) {
    throw KernelError.unprocessable(`Modalité « ${code} » absente de ce tenant`, {
      champ: "defaultPaymentTermCode",
      recu: code,
      colonne: "erp_payment_terms.code",
      ecrire: "la modalité se pose d'abord (specs/044 : échéanciers)",
    });
  }
  return lignes[0]!.id;
}

/* ---------------------------------------------------------------------- Cartes de taux */

export type RateCardRow = {
  id: string;
  tenantId: string;
  rateKind: string;
  familyId: string | null;
  roleCode: string | null;
  rateCents: number;
  currency: string;
  unit: string;
  validFrom: string;
  validTo: string | null;
  note: string | null;
};

export type RateCardFilter = { rateKind?: string; familyId?: string | null; roleCode?: string | null };

function carteVersLigne(c: typeof erpRateCards.$inferSelect): RateCardRow {
  return {
    id: c.id, tenantId: c.tenantId, rateKind: c.rateKind, familyId: c.familyId, roleCode: c.roleCode,
    rateCents: c.rateCents, currency: c.currency, unit: c.unit, validFrom: c.validFrom,
    validTo: c.validTo, note: c.note,
  };
}

/**
 * Les cartes du **scope** demandé. `familyId`/`roleCode` à `null` ne veulent pas dire « sans filtre » :
 * ils designent la carte **globale** du scope (le même `COALESCE(… , '*')` que l'index partiel de
 * `0031` et que `cardScopeKey`) — sinon un TJM « dev » rendrait aussi les cartes par famille.
 */
export async function listRateCards(tenantId: string, filtre: RateCardFilter = {}): Promise<RateCardRow[]> {
  const conditions = [eq(erpRateCards.tenantId, tenantId)];
  if (filtre.rateKind !== undefined) conditions.push(eq(erpRateCards.rateKind, filtre.rateKind));
  if (filtre.familyId !== undefined) {
    conditions.push(filtre.familyId === null ? isNull(erpRateCards.familyId) : eq(erpRateCards.familyId, filtre.familyId));
  }
  if (filtre.roleCode !== undefined) {
    conditions.push(filtre.roleCode === null ? isNull(erpRateCards.roleCode) : eq(erpRateCards.roleCode, filtre.roleCode));
  }
  const lignes = await db()
    .select()
    .from(erpRateCards)
    .where(and(...conditions))
    .orderBy(asc(erpRateCards.validFrom));
  return lignes.map(carteVersLigne);
}

/** Insertion **pure** : la garde de non-chevauchement a parlé avant (T019), et le `valid_to` exclusif est la convention `[)`. */
export async function insertRateCard(
  tenantId: string,
  carte: Omit<RateCardRow, "id" | "tenantId" | "note"> & { note?: string | null },
  principalId: string | null,
): Promise<RateCardRow> {
  const inserees = await db()
    .insert(erpRateCards)
    .values({
      tenantId,
      rateKind: carte.rateKind,
      familyId: carte.familyId,
      roleCode: carte.roleCode,
      rateCents: carte.rateCents,
      currency: carte.currency,
      unit: carte.unit,
      validFrom: carte.validFrom,
      validTo: carte.validTo,
      note: carte.note ?? null,
      createdBy: principalId,
    })
    .returning();
  return carteVersLigne(inserees[0]!);
}

/**
 * **La clôture** (D-3bis) : la seule écriture admise sur une carte existante. La condition
 * `valid_to IS NULL` est dans le `WHERE` — pas dans une lecture préalable — donc deux `PATCH`
 * concurrents ne peuvent pas tous deux se vanter d'avoir fermé la période : un seul rend une ligne,
 * l'autre rend `null` et la route répond 409.
 */
export async function closeRateCard(
  tenantId: string,
  id: string,
  validTo: string,
  principalId: string | null,
): Promise<RateCardRow | null> {
  const modifiees = await db()
    .update(erpRateCards)
    .set({ validTo, updatedAt: new Date(), createdBy: principalId })
    .where(
      and(
        eq(erpRateCards.tenantId, tenantId),
        eq(erpRateCards.id, id),
        isNull(erpRateCards.validTo),
        sql`${erpRateCards.validFrom} <= ${validTo}::date`,
      ),
    )
    .returning();
  return modifiees.length > 0 ? carteVersLigne(modifiees[0]!) : null;
}

/* ------------------------------------------------------------------------ Prestations */

export type ServiceRow = {
  id: string;
  tenantId: string;
  familyId: string;
  familyCode: string;
  code: string;
  title: string;
  unit: string;
  description: string | null;
  active: boolean;
  recurrenceYears: number | null;
};

export type ServiceFilter = { familyCode?: string; active?: boolean; limit?: number };

/** Le `familyCode` est rendu **avec** la prestation : l'écran affiche une famille, pas un UUID. */
export async function listServices(tenantId: string, filtre: ServiceFilter = {}): Promise<ServiceRow[]> {
  const conditions = [eq(erpServices.tenantId, tenantId)];
  if (filtre.active !== undefined) conditions.push(eq(erpServices.active, filtre.active));
  if (filtre.familyCode !== undefined) conditions.push(eq(erpServiceFamilies.code, filtre.familyCode));

  const lignes = await db()
    .select({
      id: erpServices.id,
      tenantId: erpServices.tenantId,
      familyId: erpServices.familyId,
      familyCode: erpServiceFamilies.code,
      code: erpServices.code,
      title: erpServices.title,
      unit: erpServices.unit,
      description: erpServices.description,
      active: erpServices.active,
      recurrenceYears: erpServices.recurrenceYears,
    })
    .from(erpServices)
    .innerJoin(erpServiceFamilies, and(eq(erpServiceFamilies.tenantId, tenantId), eq(erpServiceFamilies.id, erpServices.familyId)))
    .where(and(...conditions))
    .orderBy(asc(erpServices.code))
    .limit(filtre.limit ?? 100);
  return lignes;
}

export async function createService(
  tenantId: string,
  entree: {
    code: string;
    title: string;
    familyCode: string;
    unit: string;
    description?: string | null;
    active?: boolean;
    recurrenceYears?: number | null;
  },
  principalId: string | null,
): Promise<ServiceRow> {
  const familyId = await ensureFamily(tenantId, entree.familyCode as keyof typeof SERVICE_FAMILY_LABELS);
  const inserees = await db()
    .insert(erpServices)
    .values({
      tenantId,
      familyId,
      code: entree.code,
      title: entree.title,
      unit: entree.unit,
      description: entree.description ?? null,
      active: entree.active ?? true,
      recurrenceYears: entree.recurrenceYears ?? null,
      createdBy: principalId,
    })
    .returning({ id: erpServices.id });

  const relu = await listServices(tenantId, { familyCode: entree.familyCode });
  const prestation = relu.find((s) => s.id === inserees[0]!.id);
  if (!prestation) throw KernelError.conflict("Prestation insérée mais relue vide dans son propre tenant.");
  return prestation;
}

/* ---------------------------------------------------------------------------- Changes */

/** Les lignes `erp_fx_rates` du tenant, sous la forme que le module PUR `fx.ts` consomme. */
export async function listFxRates(tenantId: string): Promise<FxRateRow[]> {
  const lignes = await db()
    .select({
      fromCurrency: erpFxRates.fromCurrency,
      toCurrency: erpFxRates.toCurrency,
      rateMillionths: erpFxRates.rateMillionths,
      validOn: erpFxRates.validOn,
      source: erpFxRates.source,
    })
    .from(erpFxRates)
    .where(eq(erpFxRates.tenantId, tenantId))
    .orderBy(asc(erpFxRates.validOn));
  return lignes;
}

/* ------------------------------------------------------------- Versions de prix / traces */

/** Les numéros **déjà pris** pour la cible (affaire ou document) : c'est l'entrée de `nextVersionNumber`. */
export async function listVersionNumbers(
  tenantId: string,
  cible: { dealId: string | null; documentId: string | null },
): Promise<number[]> {
  const conditions = [eq(erpPriceVersions.tenantId, tenantId)];
  if (cible.dealId !== null) conditions.push(eq(erpPriceVersions.dealId, cible.dealId));
  else if (cible.documentId !== null) conditions.push(eq(erpPriceVersions.documentId, cible.documentId));
  else conditions.push(sql`${erpPriceVersions.dealId} IS NULL AND ${erpPriceVersions.documentId} IS NULL`);

  const lignes = await db().select({ number: erpPriceVersions.number }).from(erpPriceVersions).where(and(...conditions));
  return lignes.map((l) => l.number);
}

export type PriceVersionDossier = {
  number: number;
  currency: string;
  status: string;
  engineVersion: string;
  totals: PricingTotals;
  lines: PricingLine[];
  trace: PriceTrace;
  digest: string;
  target: { dealId: string | null; documentId: string | null };
  createdBy: string | null;
};

/** Une ligne, réduite aux colonnes de `erp_price_version_lines` (les clés courtes = le précédent `lineRowsJson`). */
function lignesJson(lignes: readonly PricingLine[]): string {
  return JSON.stringify(
    lignes.map((l) => ({
      p: l.position,
      si: l.serviceId,
      rc: l.rateCardId,
      d: l.description,
      q: l.quantityHundredths,
      r: l.rateCents,
      u: l.rateUnit,
      cv: l.cardValidFrom,
      lt: l.lineTotalCents,
    })),
  );
}

/**
 * **Une seule instruction** pour version + lignes + trace. Le pilote HTTP n'a pas de transaction
 * (mesuré : 0 `db.transaction(` dans `src`), et deux appels séparés laisseraient en base une
 * version **sans trace** — soit un prix que plus personne ne peut rejouer (FR-003), précisément ce
 * que cette table existe pour empêcher. Ici, si une ligne heurte un `CHECK`, tout est annulé.
 */
export async function writePriceVersion(
  tenantId: string,
  dossier: PriceVersionDossier,
): Promise<{ id: string; number: number }> {
  const t = dossier.totals;
  const lignes = await executeRows<{ id: string | null; number: number }>(sql`
    WITH v AS (
      INSERT INTO "erp_price_versions" (
        "tenant_id", "deal_id", "document_id", "number", "currency",
        "subtotal_cents", "tax_cents", "total_cents", "margin_bps",
        "status", "engine_version", "created_by"
      )
      VALUES (
        ${tenantId}::uuid, ${dossier.target.dealId}::uuid, ${dossier.target.documentId}::uuid,
        ${dossier.number}, ${dossier.currency},
        ${t.subtotalCents}, ${t.taxCents}, ${t.totalCents}, ${t.marginBps},
        ${dossier.status}, ${dossier.engineVersion}, ${dossier.createdBy}::uuid
      )
      RETURNING "id", "number"
    ), lin AS (
      INSERT INTO "erp_price_version_lines" (
        "tenant_id", "version_id", "position", "service_id", "rate_card_id", "description",
        "quantity_hundredths", "rate_cents", "rate_unit", "card_valid_from", "line_total_cents"
      )
      SELECT ${tenantId}::uuid, v."id", (l->>'p')::int, (l->>'si')::uuid, (l->>'rc')::uuid,
             (l->>'d'), (l->>'q')::int, (l->>'r')::int, (l->>'u'), (l->>'cv')::date, (l->>'lt')::int
        FROM v, jsonb_array_elements(${lignesJson(dossier.lines)}::jsonb) AS l
      RETURNING "id"
    ), tr AS (
      INSERT INTO "erp_pricing_traces" (
        "tenant_id", "version_id", "engine_version", "inputs_json", "cards_json",
        "output_total_cents", "digest"
      )
      SELECT ${tenantId}::uuid, v."id", ${dossier.engineVersion},
             ${JSON.stringify(dossier.trace.inputs)}::jsonb,
             ${JSON.stringify(dossier.trace.cards)}::jsonb,
             ${t.totalCents}, ${dossier.digest}
        FROM v
      RETURNING "id"
    )
    SELECT v."id", v."number" FROM v
  `);

  const creee = lignes[0];
  if (!creee?.id) throw KernelError.conflict("Version de prix non écrite : l'instruction n'a rien rendu.");
  return { id: creee.id, number: creee.number };
}
