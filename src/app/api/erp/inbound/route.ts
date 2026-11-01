/**
 * Feature 027 — T022 (C-106) : `/api/erp/inbound`, la réception GOUVERNÉE.
 *
 *  POST (scope `erp:write`)  → le corps porte `{ fileBase64 }` : les OCTETS du fichier reçu.
 *    Le serveur analyse (`erp/inbound-parse.ts`), persiste les champs extraits TELS QUELS, et
 *    refuse en nommant : illisible/non conforme → 400 `inbound_file_unreadable` + champs,
 *    **zéro** écriture ; doublon (même empreinte, même tenant) → 409 dit. Le tenant vient de la
 *    session, jamais du corps de requête.
 *  GET  (scope `erp:read`)   → journal de réception du tenant, borné, troncature DITE.
 *
 * Écart consigné : la première mouture (code entamé, jamais prouvé) acceptait des champs JSON
 * « déjà analysés côté client » et répondait `201` brut hors enveloppe `runGuarded`. Les deux
 * sont corrigés ici : le serveur est seul juge de la lecture du fichier, et la réponse suit
 * l'enveloppe `{ok,data}` de toutes les routes gouvernées (statut 200, comme `erp/documents`).
 */
import { NextRequest } from "next/server";
import { baseContext, runGuarded } from "@/lib/kernel/http";
import { resolveAuth, requireScope } from "@/lib/kernel/auth";
import { assertTrustedOrigin, sessionBearer } from "@/lib/kernel/cookies";
import { defaultStore } from "@/lib/kernel/store";
import { mustParse, paramsToObject, PaginationSchema } from "@/lib/kernel/contracts";
import { KernelError } from "@/lib/kernel/errors";
import { SCOPE } from "@/lib/kernel/types";
import { listInboundDocuments, receiveInboundBytes } from "@/lib/erp/inbound";

export const dynamic = "force-dynamic";

/** Borne de taille du fichier décodé : 8 MiB — la plus haute borne déjà admise pour une pièce
 *  téléchargeable dans ce dépôt (mesure P061, catalogue openrouter). Un fichier plus gros est
 *  refusé AVANT parsing : pas de décodage indefini d'un payload annoncé comme une facture. */
const MAX_INBOUND_BYTES = 8 * 1024 * 1024;

/** Base64 strict : le ré-encodage des octets décodés doit TOMBER sur la chaîne reçue.
 *  `Buffer.from(_, "base64")` ignore silencieusement les caractères invalides — sans ce
 *  contrôle, « FAKE==== » passerait pour du binaire. On exige donc la forme canonique. */
function decodeBase64Strict(value: unknown): Uint8Array | null {
  if (typeof value !== "string" || value.length === 0 || value.length > 4 * MAX_INBOUND_BYTES) return null;
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(value)) return null;
  const bytes = Buffer.from(value, "base64");
  if (bytes.length > MAX_INBOUND_BYTES) return null;
  // Forme canonique : ré-encoder les octets décodés doit TOMBER sur la chaîne reçue. Sans isso,
  // `Buffer.from(_, "base64")` avalerait silencieusement les caractères invalides.
  if (bytes.toString("base64") !== value) return null;
  return bytes;
}

export async function GET(req: NextRequest) {
  const ctx = baseContext(req);
  return runGuarded(ctx, async (c) => {
    const auth = await resolveAuth(sessionBearer(req), defaultStore());
    requireScope(auth.principal, SCOPE.erpRead);
    c.auth = auth;

    const query = paramsToObject(req.nextUrl.searchParams);
    const { limit } = mustParse(PaginationSchema, query);
    const inbound = await listInboundDocuments(auth.tenant.id, limit);
    // Liste tronquée = DITE (convention `erp/documents`, FR-014 de cette chaîne).
    return { count: inbound.length, limit, truncated: inbound.length >= limit, inbound };
  });
}

export async function POST(req: NextRequest) {
  const ctx = baseContext(req);
  return runGuarded(ctx, async (c) => {
    assertTrustedOrigin(req);
    const auth = await resolveAuth(sessionBearer(req), defaultStore());
    requireScope(auth.principal, SCOPE.erpWrite);
    c.auth = auth;

    let body: unknown;
    try {
      body = await req.json();
    } catch {
      throw KernelError.invalidInput("Corps JSON invalide.");
    }
    const fileBase64 = (body as { fileBase64?: unknown })?.fileBase64;
    const bytes = decodeBase64Strict(fileBase64);
    if (bytes === null) {
      throw KernelError.invalidInput(
        "Champ 'fileBase64' attendu : les octets du fichier reçu, en base64 strict (8 Mio au plus).",
        { reason: "inbound_payload_missing" },
      );
    }

    const result = await receiveInboundBytes(auth.tenant.id, bytes);
    if (result.ok) return { inbound: result.inbound };
    if ("duplicate" in result) {
      throw KernelError.conflict(
        "Ce fichier a déjà été reçu (même empreinte SHA-256 pour cet espace).",
        { reason: "duplicate" },
      );
    }
    // Refus du parseur : rendu TEL QUEL (message source `fiscal/refusal.ts`), aucune écriture
    // n'a été tentée — le 400 le dit et nomme les champs.
    const { reason, missing, invalid } = result.refusal;
    const message = `Le fichier reçu est illisible ou n'est pas un document conforme${
      missing.length > 0 ? ` (champs manquants : ${missing.join(", ")})` : ""
    }${invalid.length > 0 ? ` (valeurs invalides : ${invalid.join(", ")})` : ""}`;
    throw KernelError.invalidInput(message, { reason, missing, invalid });
  });
}
