/**
 * Feature 027 — réception de documents (inbound), T022 (C-106) FINI.
 *
 * Le contrat du plan (§ routes, étape 18) : `POST /api/erp/inbound` reçoit des OCTETS, le
 * serveur les ANALYSE (`inbound-parse.ts`) et persiste les champs extraits **tels quels** ;
 * fichier illisible ou non conforme → refus **nommé**, **zéro** écriture. L'ancienne version
 * faisait confiance à un champ « déjà analysé côté client » — contraire à FR-011/FR-013
 * (une pièce reçue dont les champs viennent du requérant n'est pas opposable) : elle est
 * remplacée, pas conservée.
 *
 * Isolation : `erp_inbound_documents.tenant_id` est NOT NULL FK — le tenant vient toujours de
 * la session (la route), jamais du fichier ni du corps de requête. Doublon = l'empreinte
 * SHA-256 du fichier, unique par tenant (`erp_inbound_documents_sha_unique`) : le refus nomme
 * le conflit, il ne reconfirme jamais un succès.
 */
import { createHash } from "node:crypto";
import { desc, eq } from "drizzle-orm";
import { getDb } from "@/lib/db";
import { erpInboundDocuments } from "@/lib/db/schema";
import { fiscalRefusalMessage, type FiscalRefusal } from "@/lib/fiscal/refusal";
import { parseInboundFile, type ParsedInbound } from "./inbound-parse";

/** Lignes stockées ; bornes = largeurs des colonnes (varchar 200/20/40). */
const ISSUER_NAME_MAX = 200;
const ISSUER_TAX_ID_MAX = 20;
const NUMBER_MAX = 40;

export type StoredInbound = {
  id: string;
  issuerName: string;
  issuerTaxId: string | null;
  number: string;
  issuedOn: string;
  currency: string;
  totalCents: number;
  fileSha256: string;
  format: string;
  status: string;
};

export type InboundReceiveResult =
  | { ok: true; inbound: StoredInbound }
  /** Fichier illisible/champs hors bornes : le motif et les champs sont NOMMÉS, 0 écriture tentée. */
  | { ok: false; refusal: { reason: FiscalRefusal; missing: string[]; invalid: string[] } }
  /** Même empreinte déjà reçue par ce tenant : conflit DIT, jamais un id réinventé. */
  | { ok: false; duplicate: true };

/** Le code SQLSTATE vit sur `.cause` (Drizzle emballe l'erreur du pilote Neon — leçon P051). */
function pgCode(err: unknown): string | undefined {
  const e = err as { code?: string; cause?: { code?: string } };
  return e?.cause?.code ?? e?.code;
}

/** Empreinte SHA-256 (hex minuscule) des octets reçus — la preuve que c'EST ce fichier. */
export function sha256Buffer(buffer: Buffer | Uint8Array): string {
  return createHash("sha256").update(buffer).digest("hex");
}

/** Bornage serveur après extraction : une valeur trop longue pour la colonne est REFUSÉE nommément. */
function boundFields(parsed: ParsedInbound): { reason: FiscalRefusal; missing: string[]; invalid: string[] } | null {
  const invalid: string[] = [];
  if (parsed.issuerName.length > ISSUER_NAME_MAX) invalid.push("issuer_name (BT-27)");
  if (parsed.issuerTaxId !== null && parsed.issuerTaxId.length > ISSUER_TAX_ID_MAX) invalid.push("issuer_tax_id (BT-29)");
  if (parsed.number.length > NUMBER_MAX) invalid.push("number (BT-1)");
  if (parsed.totalCents < 0) invalid.push("total (BT-112)");
  return invalid.length > 0 ? { reason: "inbound_file_unreadable", missing: [], invalid } : null;
}

/**
 * Reçoit les OCTETS d'un document entrant : analyse serveur, puis UNE écriture.
 * Tout refus précède toute écriture — un fichier jugé n'a rien déposé en base.
 */
export async function receiveInboundBytes(
  tenantId: string,
  bytes: Uint8Array,
): Promise<InboundReceiveResult> {
  const parsed = parseInboundFile(bytes);
  if (!parsed.ok) {
    return { ok: false, refusal: { reason: parsed.reason, missing: parsed.missing, invalid: parsed.invalid } };
  }
  const outOfBounds = boundFields(parsed.value);
  if (outOfBounds) return { ok: false, refusal: outOfBounds };

  const fileSha256 = sha256Buffer(bytes);
  try {
    const [row] = await getDb()
      .insert(erpInboundDocuments)
      .values({
        tenantId,
        issuerName: parsed.value.issuerName,
        issuerTaxId: parsed.value.issuerTaxId,
        number: parsed.value.number,
        issuedOn: parsed.value.issuedOn,
        currency: parsed.value.currency,
        totalCents: parsed.value.totalCents,
        fileSha256,
        format: parsed.value.format,
        // FR-011/D14 : statut de LECTURE, jamais détourné — « reçu » dit ce qui s'est passé,
        // pas ce qu'on en fera.
        status: "received",
      })
      .returning({
        id: erpInboundDocuments.id,
        issuerName: erpInboundDocuments.issuerName,
        issuerTaxId: erpInboundDocuments.issuerTaxId,
        number: erpInboundDocuments.number,
        issuedOn: erpInboundDocuments.issuedOn,
        currency: erpInboundDocuments.currency,
        totalCents: erpInboundDocuments.totalCents,
        fileSha256: erpInboundDocuments.fileSha256,
        format: erpInboundDocuments.format,
        status: erpInboundDocuments.status,
      });
    return { ok: true, inbound: row };
  } catch (err) {
    // 23505 sur l'index unique (tenant, file_sha256) : doublon réel, nommé tel quel.
    if (pgCode(err) === "23505") return { ok: false, duplicate: true };
    throw err;
  }
}

/** Lecture du journal de réception du tenant, la plus récente d'abord (jamais celle d'un voisin). */
export async function listInboundDocuments(tenantId: string, limit: number): Promise<StoredInbound[]> {
  return getDb()
    .select({
      id: erpInboundDocuments.id,
      issuerName: erpInboundDocuments.issuerName,
      issuerTaxId: erpInboundDocuments.issuerTaxId,
      number: erpInboundDocuments.number,
      issuedOn: erpInboundDocuments.issuedOn,
      currency: erpInboundDocuments.currency,
      totalCents: erpInboundDocuments.totalCents,
      fileSha256: erpInboundDocuments.fileSha256,
      format: erpInboundDocuments.format,
      status: erpInboundDocuments.status,
    })
    .from(erpInboundDocuments)
    .where(eq(erpInboundDocuments.tenantId, tenantId))
    .orderBy(desc(erpInboundDocuments.receivedAt))
    .limit(limit);
}

/** Message d'écran d'un refus de réception — source unique `fiscal/refusal.ts`, jamais reformulé. */
export function inboundRefusalMessage(refusalValue: { reason: FiscalRefusal; missing: string[]; invalid: string[] }): string {
  return fiscalRefusalMessage(refusalValue.reason, refusalValue.missing, refusalValue.invalid);
}
