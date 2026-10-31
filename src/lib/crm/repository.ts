/**
 * Feature 016 — dépôt du CRM (SERVER-ONLY).
 *
 * Même règle structurelle que 014/015 : **le tenant est le premier paramètre de
 * chaque fonction**. Aucune requête n'est écrite sans lui, aucune ne le lit depuis
 * l'entrée client — une requête « oubliée » sans filtre tenant ne compile pas.
 *
 * Trois règles de conduite valent d'être lues avant de modifier ce fichier :
 *
 *   1. **Un contact ou un espace d'un autre tenant est INDISTINGUABLE d'un absent** :
 *      les deux répondent `null` / `false`, donc la route rend `404` dans les deux cas.
 *      Un tenant ne peut pas sonder l'existence des données d'un autre.
 *   2. **La suppression d'un contact occupé est REFUSÉE**, pas cascadée en silence :
 *      `deleteContact` rend le nombre d'affaires **et le nombre de documents commerciaux**
 *      (`erp_documents`, feature 018) qui le référencent, et la route répond `409`. La cascade
 *      de la base reste le filet de sécurité, pas le comportement.
 *   3. **Le passage d'étape est décidé par `canTransition`**, sur la valeur RÉELLEMENT
 *      en base — jamais sur ce que le client prétend. Un recul d'étape est refusé.
 */
import { and, desc, eq, sql } from "drizzle-orm";
import { getDb } from "@/lib/db";
import { isUniqueViolation } from "@/lib/db/pg-error";
import { crmContacts, crmDeals, crmPartyAddresses, crmPartyTaxIds, erpDocuments } from "@/lib/db/schema";
import { KernelError } from "@/lib/kernel/errors";
import { projectInTenant } from "@/lib/projects/repository";
import { canTransition, isDealStage, type DealStage } from "./pipeline";
import {
  normalizeEmail,
  normalizeIsoDate,
  normalizeOptionalText,
  type ContactCreateInput,
  type ContactUpdateInput,
  type DealCreateInput,
  type DealUpdateInput,
} from "./crm-input";
import type { PartyIdentityInput, PartyIdentityView } from "./party-input";

export interface ContactRow {
  id: string;
  /** Workspace GOUVERNÉ (`kernel_project_id`) exposé sous le nom `projectId`. */
  projectId: string | null;
  name: string;
  company: string | null;
  email: string | null;
  phone: string | null;
  status: string;
  notes: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface DealRow {
  id: string;
  projectId: string | null;
  contactId: string;
  /** Nom du contact, joint à la lecture : une affaire sans nom n'est pas lisible. */
  contactName: string;
  title: string;
  amountCents: number;
  currency: string;
  stage: string;
  expectedCloseDate: string | null;
  notes: string | null;
  wonAt: string | null;
  lostAt: string | null;
  createdAt: string;
  updatedAt: string;
}

type ContactRecord = typeof crmContacts.$inferSelect;

const iso = (d: Date | null): string | null => (d ? d.toISOString() : null);

function toContactRow(r: ContactRecord): ContactRow {
  return {
    id: r.id,
    projectId: r.kernelProjectId,
    name: r.name,
    company: r.company,
    email: r.email,
    phone: r.phone,
    status: r.status,
    notes: r.notes,
    createdAt: r.createdAt.toISOString(),
    updatedAt: r.updatedAt.toISOString(),
  };
}

/**
 * Code PostgreSQL et violation d'unicité : la règle est désormais PARTAGÉE
 * (`src/lib/db/pg-error.ts`), parce que l'ERP applique exactement la même. Le constat
 * d'origine reste écrit ici : le pilote Neon HTTP rend un `NeonDbError` porteur de `code`,
 * Drizzle le relance dans un `DrizzleQueryError` dont le code est sur `.cause`, et lire
 * seulement le niveau supérieur transformait un doublon d'e-mail légitime en **500** au lieu
 * d'un 409 — constaté en preuve live, invisible pour les tests à dépôt moqué.
 */

const DUPLICATE_EMAIL = "Un contact avec cet e-mail existe déjà dans cet espace de travail.";

// --- Contacts ----------------------------------------------------------------

/** Liste les contacts du tenant, du plus récent au plus ancien, filtrables par état. */
export async function listContacts(
  tenantId: string,
  limit: number,
  status?: string,
): Promise<ContactRow[]> {
  const where =
    status === undefined
      ? eq(crmContacts.tenantId, tenantId)
      : and(eq(crmContacts.tenantId, tenantId), eq(crmContacts.status, status));

  const rows = await getDb()
    .select()
    .from(crmContacts)
    .where(where)
    .orderBy(desc(crmContacts.createdAt))
    .limit(limit);
  return rows.map(toContactRow);
}

/**
 * Le contact existe-t-il dans CE tenant ? Sert de garde avant tout rattachement
 * (affaire) : un identifiant d'un autre tenant est refusé, pas ignoré.
 */
export async function contactInTenant(tenantId: string, contactId: string): Promise<boolean> {
  const [row] = await getDb()
    .select({ id: crmContacts.id })
    .from(crmContacts)
    .where(and(eq(crmContacts.tenantId, tenantId), eq(crmContacts.id, contactId)))
    .limit(1);
  return Boolean(row);
}

/**
 * Lecture d'UN contact, `tenant_id` PREMIER. Ajoutée par la feature 022 : composer un message
 * exige le DESTINATAIRE (l'e-mail du contact), et `DocumentRow` ne porte que son nom — la jointure
 * du devis s'arrête au nom parce que c'est tout ce qu'un écran de facturation affiche. Élargir
 * `DocumentRow` pour le mail aurait mis l'adresse dans toutes les réponses de l'ERP ; une lecture
 * ciblée la garde là où elle sert. Un contact d'un autre tenant est une ABSENCE.
 */
export async function getContact(tenantId: string, contactId: string): Promise<ContactRow | null> {
  const [row] = await getDb()
    .select()
    .from(crmContacts)
    .where(and(eq(crmContacts.tenantId, tenantId), eq(crmContacts.id, contactId)))
    .limit(1);
  return row ? toContactRow(row) : null;
}

export async function createContact(
  tenantId: string,
  input: ContactCreateInput,
  createdBy: string | null,
): Promise<ContactRow> {
  let kernelProjectId: string | null = null;
  if (input.projectId) {
    if (!(await projectInTenant(tenantId, input.projectId))) {
      throw KernelError.notFound("Espace introuvable.");
    }
    kernelProjectId = input.projectId;
  }

  try {
    const [inserted] = await getDb()
      .insert(crmContacts)
      .values({
        tenantId,
        kernelProjectId,
        name: input.name,
        company: normalizeOptionalText(input.company),
        email: normalizeEmail(input.email),
        phone: normalizeOptionalText(input.phone),
        status: input.status ?? "lead",
        notes: normalizeOptionalText(input.notes),
        createdBy,
      })
      .returning();
    return toContactRow(inserted);
  } catch (err) {
    // L'unicité vient de la BASE (index partiel) et non d'une lecture préalable : une
    // lecture-puis-écriture laisserait une fenêtre de course entre deux créations.
    if (isUniqueViolation(err)) throw KernelError.conflict(DUPLICATE_EMAIL);
    throw err;
  }
}

/** Modifie un contact — UNIQUEMENT dans le tenant demandé. `null` = absent ou ailleurs. */
export async function updateContact(
  tenantId: string,
  id: string,
  patch: ContactUpdateInput,
): Promise<ContactRow | null> {
  const set: Record<string, unknown> = { updatedAt: new Date() };

  if (patch.name !== undefined) set.name = patch.name;
  if (patch.company !== undefined) set.company = normalizeOptionalText(patch.company);
  if (patch.email !== undefined) set.email = normalizeEmail(patch.email);
  if (patch.phone !== undefined) set.phone = normalizeOptionalText(patch.phone);
  if (patch.status !== undefined) set.status = patch.status;
  if (patch.notes !== undefined) set.notes = normalizeOptionalText(patch.notes);

  if (patch.projectId !== undefined) {
    if (patch.projectId === null) {
      set.kernelProjectId = null;
    } else {
      if (!(await projectInTenant(tenantId, patch.projectId))) {
        throw KernelError.notFound("Espace introuvable.");
      }
      set.kernelProjectId = patch.projectId;
    }
  }

  try {
    const updated = await getDb()
      .update(crmContacts)
      .set(set)
      .where(and(eq(crmContacts.tenantId, tenantId), eq(crmContacts.id, id)))
      .returning();
    return updated.length > 0 ? toContactRow(updated[0]) : null;
  } catch (err) {
    if (isUniqueViolation(err)) throw KernelError.conflict(DUPLICATE_EMAIL);
    throw err;
  }
}

/** Nombre d'affaires rattachées — borne le refus de suppression. */
export async function countContactDeals(tenantId: string, contactId: string): Promise<number> {
  const [row] = await getDb()
    .select({ c: sql<number>`count(*)::int` })
    .from(crmDeals)
    .where(and(eq(crmDeals.tenantId, tenantId), eq(crmDeals.contactId, contactId)));
  return row?.c ?? 0;
}

/**
 * Nombre de DEVIS et FACTURES du contact depuis l'ERP (feature 018). La lecture est faite ici,
 * sur la table, et non importée du dépôt ERP : la direction admise est CRM → base, l'ERP
 * dépendant déjà du CRM pour la garde `contactInTenant` — un cycle entre deux dépôts ne rend
 * pas le code plus vrai. La migration 0018 pose de toute façon `ON DELETE RESTRICT` sur
 * `(tenant_id, contact_id)` : même si cette lecture était fausse, la base refuserait.
 */
export async function countContactDocuments(tenantId: string, contactId: string): Promise<number> {
  const [row] = await getDb()
    .select({ c: sql<number>`count(*)::int` })
    .from(erpDocuments)
    .where(and(eq(erpDocuments.tenantId, tenantId), eq(erpDocuments.contactId, contactId)));
  return row?.c ?? 0;
}

export type DeleteContactResult =
  | { deleted: true }
  | { deleted: false; reason: "not_found" }
  | { deleted: false; reason: "has_deals"; dealCount: number }
  | { deleted: false; reason: "has_documents"; documentCount: number };

/**
 * Supprime un contact s'il est libre. Un contact qui porte encore des affaires est REFUSÉ avec
 * le compte réel, et un contact qui a reçu un devis ou une facture est refusé de même : la
 * pièce comptable est opposable au client, elle ne disparaît pas avec la fiche qui l'a vue
 * naître. L'archive est le geste attendu.
 */
export async function deleteContact(tenantId: string, id: string): Promise<DeleteContactResult> {
  if (!(await contactInTenant(tenantId, id))) return { deleted: false, reason: "not_found" };

  const dealCount = await countContactDeals(tenantId, id);
  if (dealCount > 0) return { deleted: false, reason: "has_deals", dealCount };

  const documentCount = await countContactDocuments(tenantId, id);
  if (documentCount > 0) return { deleted: false, reason: "has_documents", documentCount };

  const deleted = await getDb()
    .delete(crmContacts)
    .where(and(eq(crmContacts.tenantId, tenantId), eq(crmContacts.id, id)))
    .returning({ id: crmContacts.id });
  return deleted.length > 0 ? { deleted: true } : { deleted: false, reason: "not_found" };
}

// --- Identité acheteuse (feature 027, tables de la migration 0022) --------------------------
//
// Ces fonctions sont le CHEMIN D'ÉCRITURE que `crm_party_addresses` / `crm_party_tax_ids` attendaient
// depuis 0022 : sans elles, une facture créée depuis l'interface gelait à l'envoi une partie SANS
// adresse et se voyait refusée à l'émission (`buyer_address_missing`). Les tables existaient, rien ne
// les remplissait.
//
// ATOMICITÉ — et la raison pour laquelle elle n'est PAS la même que pour le `draft → sent` de l'ERP.
// Là-bas, changement d'état et gel devaient tenir dans UNE instruction, sinon une facture `sent` sans
// partie était NON RÉ-ENVOYABLE (sent → sent illégal) : un piège. Ici, chaque écriture est un UPSERT
// IDEMPOTENT D'UN FAIT INDÉPENDANT (le type, l'adresse, un identifiant). Une identité laissée PARTIELLE
// n'est pas un état corrompu : c'est un contact en cours de qualification, état légitime, et l'ÉMISSION
// le refusera nommément tant que le manque persiste. Aucune fenêtre ne produit un fait faux — d'où
// plusieurs instructions assumées, chacune complète en elle-même.

/** Relit l'identité acheteuse d'un contact : colonnes + adresse de facturation + identifiants. */
export async function getPartyIdentity(tenantId: string, contactId: string): Promise<PartyIdentityView | null> {
  const [contact] = await getDb()
    .select()
    .from(crmContacts)
    .where(and(eq(crmContacts.tenantId, tenantId), eq(crmContacts.id, contactId)))
    .limit(1);
  if (!contact) return null;

  const [address] = await getDb()
    .select()
    .from(crmPartyAddresses)
    .where(
      and(
        eq(crmPartyAddresses.tenantId, tenantId),
        eq(crmPartyAddresses.contactId, contactId),
        eq(crmPartyAddresses.role, "billing"),
      ),
    )
    .limit(1);

  // Adresse de livraison « de référence » : la base en tolère plusieurs, le gel en lit une (la plus
  // ancienne) — on relit la même pour que l'écran montre ce que l'émission gèlera.
  const [delivery] = await getDb()
    .select()
    .from(crmPartyAddresses)
    .where(
      and(
        eq(crmPartyAddresses.tenantId, tenantId),
        eq(crmPartyAddresses.contactId, contactId),
        eq(crmPartyAddresses.role, "delivery"),
      ),
    )
    .orderBy(crmPartyAddresses.createdAt)
    .limit(1);

  const taxRows = await getDb()
    .select()
    .from(crmPartyTaxIds)
    .where(and(eq(crmPartyTaxIds.tenantId, tenantId), eq(crmPartyTaxIds.contactId, contactId)))
    .orderBy(desc(crmPartyTaxIds.isPrimary), crmPartyTaxIds.scheme);

  return {
    contactId: contact.id,
    name: contact.name,
    company: contact.company,
    partyType: contact.partyType,
    legalForm: contact.legalForm,
    firstName: contact.firstName,
    lastName: contact.lastName,
    civility: contact.civility,
    billingAddress: address
      ? {
          line1: address.line1,
          line2: address.line2,
          postalCode: address.postalCode,
          city: address.city,
          countryCode: address.countryCode,
        }
      : null,
    deliveryAddress: delivery
      ? {
          line1: delivery.line1,
          line2: delivery.line2,
          postalCode: delivery.postalCode,
          city: delivery.city,
          countryCode: delivery.countryCode,
        }
      : null,
    // Paire BT-34/49 rendue seulement si les deux sont posés (la base la garde appariée).
    electronicAddress:
      contact.electronicAddressScheme && contact.electronicAddressValue
        ? { scheme: contact.electronicAddressScheme, value: contact.electronicAddressValue }
        : null,
    contactName: contact.contactName,
    contactPhone: contact.contactPhone,
    contactEmail: contact.contactEmail,
    taxIds: taxRows.map((t) => ({
      scheme: t.scheme,
      value: t.value,
      countryCode: t.countryCode,
      isPrimary: t.isPrimary,
    })),
  };
}

export type PartyIdentityResult =
  | { ok: true; identity: PartyIdentityView }
  | { ok: false; reason: "not_found" };

/**
 * Renseigne l'identité acheteuse : type/forme/noms (colonnes `crm_contacts`), adresse de facturation
 * (upsert sur l'index partiel `billing`), identifiants (upsert par schéma). `contactInTenant` d'abord :
 * un contact d'un autre tenant est introuvable, jamais touché.
 */
export async function setPartyIdentity(
  tenantId: string,
  contactId: string,
  input: PartyIdentityInput,
): Promise<PartyIdentityResult> {
  if (!(await contactInTenant(tenantId, contactId))) return { ok: false, reason: "not_found" };

  const set: Record<string, unknown> = { updatedAt: new Date() };
  if (input.partyType !== undefined) set.partyType = input.partyType;
  if (input.legalForm !== undefined) set.legalForm = normalizeOptionalText(input.legalForm);
  if (input.firstName !== undefined) set.firstName = normalizeOptionalText(input.firstName);
  if (input.lastName !== undefined) set.lastName = normalizeOptionalText(input.lastName);
  if (input.civility !== undefined) set.civility = input.civility;

  // Adresse électronique (BT-34/49) : la PAIRE s'écrit ensemble, sinon la base refuse
  // (`crm_contacts_electronic_pair_chk`). `null` = effacement des deux colonnes ; objet = pose.
  if (input.electronicAddress !== undefined) {
    if (input.electronicAddress === null) {
      set.electronicAddressScheme = null;
      set.electronicAddressValue = null;
    } else {
      set.electronicAddressScheme = input.electronicAddress.scheme;
      set.electronicAddressValue = input.electronicAddress.value;
    }
  }
  // Contact de la partie (BG-5). `undefined` = on ne touche pas ; `null`/vide = effacement.
  if (input.contactName !== undefined) set.contactName = normalizeOptionalText(input.contactName);
  if (input.contactPhone !== undefined) set.contactPhone = normalizeOptionalText(input.contactPhone);
  if (input.contactEmail !== undefined) set.contactEmail = normalizeOptionalText(input.contactEmail);

  // `updatedAt` est toujours là : plus d'une clé = au moins un vrai champ de colonne à écrire.
  if (Object.keys(set).length > 1) {
    await getDb()
      .update(crmContacts)
      .set(set)
      .where(and(eq(crmContacts.tenantId, tenantId), eq(crmContacts.id, contactId)));
  }

  if (input.billingAddress) {
    const a = input.billingAddress;
    const fields = {
      line1: a.line1,
      line2: normalizeOptionalText(a.line2),
      postalCode: normalizeOptionalText(a.postalCode),
      city: normalizeOptionalText(a.city),
      countryCode: a.countryCode,
    };
    await getDb()
      .insert(crmPartyAddresses)
      .values({ tenantId, contactId, role: "billing", ...fields })
      .onConflictDoUpdate({
        // Index PARTIEL `crm_party_addresses_billing_unique` (tenant, contact) WHERE role = 'billing' :
        // le cible exige de répéter le prédicat, sinon PostgreSQL n'y verrait pas la contrainte.
        target: [crmPartyAddresses.tenantId, crmPartyAddresses.contactId],
        targetWhere: sql`${crmPartyAddresses.role} = 'billing'`,
        set: { ...fields, updatedAt: new Date() },
      });
  }

  // Adresse de LIVRAISON (BG-14, rôle 'delivery'). Aucun index partiel n'encadre `delivery` (la base
  // en tolère plusieurs), donc un UPSERT n'a pas de cible unique : on REMPLACE le lot. Deux
  // instructions indépendantes et idempotentes (delete puis insert) — une identité laissée entre les
  // deux n'est pas un état corrompu, et le gel d'émission relit de toute façon une adresse ou aucune.
  if (input.deliveryAddress !== undefined) {
    await getDb()
      .delete(crmPartyAddresses)
      .where(
        and(
          eq(crmPartyAddresses.tenantId, tenantId),
          eq(crmPartyAddresses.contactId, contactId),
          eq(crmPartyAddresses.role, "delivery"),
        ),
      );
    if (input.deliveryAddress) {
      const d = input.deliveryAddress;
      await getDb().insert(crmPartyAddresses).values({
        tenantId,
        contactId,
        role: "delivery",
        line1: d.line1,
        line2: normalizeOptionalText(d.line2),
        postalCode: normalizeOptionalText(d.postalCode),
        city: normalizeOptionalText(d.city),
        countryCode: d.countryCode,
      });
    }
  }

  if (input.taxIds) {
    for (const t of input.taxIds) {
      await getDb()
        .insert(crmPartyTaxIds)
        .values({
          tenantId,
          contactId,
          scheme: t.scheme,
          value: t.value,
          countryCode: t.countryCode ?? null,
          isPrimary: t.isPrimary ?? false,
        })
        .onConflictDoUpdate({
          target: [crmPartyTaxIds.tenantId, crmPartyTaxIds.contactId, crmPartyTaxIds.scheme],
          set: { value: t.value, countryCode: t.countryCode ?? null, isPrimary: t.isPrimary ?? false, updatedAt: new Date() },
        });
    }
  }

  const identity = await getPartyIdentity(tenantId, contactId);
  if (!identity) return { ok: false, reason: "not_found" };
  return { ok: true, identity };
}

// --- Affaires ----------------------------------------------------------------

/** Projection jointe : une affaire est toujours lue avec le nom de son contact. */
const dealColumns = {
  id: crmDeals.id,
  kernelProjectId: crmDeals.kernelProjectId,
  contactId: crmDeals.contactId,
  contactName: crmContacts.name,
  title: crmDeals.title,
  amountCents: crmDeals.amountCents,
  currency: crmDeals.currency,
  stage: crmDeals.stage,
  expectedCloseDate: crmDeals.expectedCloseDate,
  notes: crmDeals.notes,
  wonAt: crmDeals.wonAt,
  lostAt: crmDeals.lostAt,
  createdAt: crmDeals.createdAt,
  updatedAt: crmDeals.updatedAt,
};

interface DealJoined {
  id: string;
  kernelProjectId: string | null;
  contactId: string;
  contactName: string;
  title: string;
  amountCents: number;
  currency: string;
  stage: string;
  expectedCloseDate: string | null;
  notes: string | null;
  wonAt: Date | null;
  lostAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

function toDealRow(r: DealJoined): DealRow {
  return {
    id: r.id,
    projectId: r.kernelProjectId,
    contactId: r.contactId,
    contactName: r.contactName,
    title: r.title,
    amountCents: r.amountCents,
    currency: r.currency,
    stage: r.stage,
    expectedCloseDate: r.expectedCloseDate,
    notes: r.notes,
    wonAt: iso(r.wonAt),
    lostAt: iso(r.lostAt),
    createdAt: r.createdAt.toISOString(),
    updatedAt: r.updatedAt.toISOString(),
  };
}

export async function listDeals(
  tenantId: string,
  limit: number,
  stage?: string,
): Promise<DealRow[]> {
  const where =
    stage === undefined
      ? eq(crmDeals.tenantId, tenantId)
      : and(eq(crmDeals.tenantId, tenantId), eq(crmDeals.stage, stage));

  const rows = await getDb()
    .select(dealColumns)
    .from(crmDeals)
    .innerJoin(
      crmContacts,
      and(eq(crmContacts.tenantId, crmDeals.tenantId), eq(crmContacts.id, crmDeals.contactId)),
    )
    .where(where)
    .orderBy(desc(crmDeals.createdAt))
    .limit(limit);
  return rows.map(toDealRow);
}

/** Relit une affaire avec son contact, dans le tenant. `null` = absente ou ailleurs. */
export async function dealInTenant(tenantId: string, id: string): Promise<DealRow | null> {
  const [row] = await getDb()
    .select(dealColumns)
    .from(crmDeals)
    .innerJoin(
      crmContacts,
      and(eq(crmContacts.tenantId, crmDeals.tenantId), eq(crmContacts.id, crmDeals.contactId)),
    )
    .where(and(eq(crmDeals.tenantId, tenantId), eq(crmDeals.id, id)))
    .limit(1);
  return row ? toDealRow(row) : null;
}

/** Horodatages de sortie cohérents avec l'étape visée. */
function outcomeStamps(stage: DealStage, now: Date): { wonAt: Date | null; lostAt: Date | null } {
  if (stage === "won") return { wonAt: now, lostAt: null };
  if (stage === "lost") return { wonAt: null, lostAt: now };
  return { wonAt: null, lostAt: null };
}

export async function createDeal(
  tenantId: string,
  input: DealCreateInput,
  createdBy: string | null,
): Promise<DealRow> {
  if (!(await contactInTenant(tenantId, input.contactId))) {
    throw KernelError.notFound("Contact introuvable.");
  }

  let kernelProjectId: string | null = null;
  if (input.projectId) {
    if (!(await projectInTenant(tenantId, input.projectId))) {
      throw KernelError.notFound("Espace introuvable.");
    }
    kernelProjectId = input.projectId;
  }

  const stage: DealStage = input.stage ?? "new";
  const stamps = outcomeStamps(stage, new Date());

  const [inserted] = await getDb()
    .insert(crmDeals)
    .values({
      tenantId,
      kernelProjectId,
      contactId: input.contactId,
      title: input.title,
      amountCents: input.amountCents ?? 0,
      currency: input.currency ?? "EUR",
      stage,
      expectedCloseDate: normalizeIsoDate(input.expectedCloseDate),
      notes: normalizeOptionalText(input.notes),
      createdBy,
      ...stamps,
    })
    .returning();

  // Relecture jointe : la ligne insérée ne porte pas le nom du contact, et une affaire
  // affichée sans contact serait incomplète.
  const deal = await dealInTenant(tenantId, inserted.id);
  if (!deal) throw new Error("Affaire créée mais illisible dans son propre tenant.");
  return deal;
}

export type DealUpdateResult =
  | { ok: true; deal: DealRow }
  | { ok: false; reason: "not_found" }
  | { ok: false; reason: "illegal_transition"; message: string };

/**
 * Modifie une affaire. Le contrôle d'étape se fait sur la valeur LUE EN BASE, puis la
 * mise à jour est filtrée par tenant : deux requêtes, et aucune fenêtre où un
 * identifiant d'un autre tenant serait accepté.
 */
export async function updateDeal(
  tenantId: string,
  id: string,
  patch: DealUpdateInput,
): Promise<DealUpdateResult> {
  const [current] = await getDb()
    .select()
    .from(crmDeals)
    .where(and(eq(crmDeals.tenantId, tenantId), eq(crmDeals.id, id)))
    .limit(1);
  if (!current) return { ok: false, reason: "not_found" };

  const set: Record<string, unknown> = { updatedAt: new Date() };

  if (patch.title !== undefined) set.title = patch.title;
  if (patch.amountCents !== undefined) set.amountCents = patch.amountCents;
  if (patch.currency !== undefined) set.currency = patch.currency;
  if (patch.notes !== undefined) set.notes = normalizeOptionalText(patch.notes);
  if (patch.expectedCloseDate !== undefined) {
    set.expectedCloseDate = normalizeIsoDate(patch.expectedCloseDate);
  }

  if (patch.contactId !== undefined && patch.contactId !== current.contactId) {
    if (!(await contactInTenant(tenantId, patch.contactId))) {
      return { ok: false, reason: "not_found" };
    }
    set.contactId = patch.contactId;
  }

  if (patch.projectId !== undefined) {
    if (patch.projectId === null) {
      set.kernelProjectId = null;
    } else {
      if (!(await projectInTenant(tenantId, patch.projectId))) {
        throw KernelError.notFound("Espace introuvable.");
      }
      set.kernelProjectId = patch.projectId;
    }
  }

  if (patch.stage !== undefined && patch.stage !== current.stage) {
    const from = isDealStage(current.stage) ? current.stage : "new";
    const check = canTransition(from, patch.stage);
    if (!check.ok) return { ok: false, reason: "illegal_transition", message: check.reason };
    set.stage = patch.stage;
    Object.assign(set, outcomeStamps(patch.stage, new Date()));
  }

  const updated = await getDb()
    .update(crmDeals)
    .set(set)
    .where(and(eq(crmDeals.tenantId, tenantId), eq(crmDeals.id, id)))
    .returning({ id: crmDeals.id });
  if (updated.length === 0) return { ok: false, reason: "not_found" };

  const deal = await dealInTenant(tenantId, id);
  return deal ? { ok: true, deal } : { ok: false, reason: "not_found" };
}

/** Supprime une affaire — UNIQUEMENT dans le tenant demandé. */
export async function deleteDeal(tenantId: string, id: string): Promise<boolean> {
  const deleted = await getDb()
    .delete(crmDeals)
    .where(and(eq(crmDeals.tenantId, tenantId), eq(crmDeals.id, id)))
    .returning({ id: crmDeals.id });
  return deleted.length > 0;
}
