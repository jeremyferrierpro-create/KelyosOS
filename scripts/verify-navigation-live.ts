/**
 * Feature 023 (P058) — preuve LIVE du parcours unique entre applications.
 *
 * Ce script n'est PAS un test unitaire : il touche la base réelle et exécute les handlers de
 * route importés directement, avec de vrais cookies de session. Il prouve, dans l'ordre :
 *   T-A  sans session, le filtre `projectId` ne sert AUCUNE donnée (401) ;
 *   T-B  deux tenants éphémères, deux espaces, un contact et deux devis (un par espace) ;
 *   T-C  `GET /api/erp/documents?projectId=` ne rend QUE les pièces de l'espace demandé ;
 *   T-D  les filtres se COMBINENT (`kind` + `projectId`, `contactId` seul) sans se remplacer ;
 *   T-E  un `projectId` malformé est refusé en 400, avec le motif du serveur, sans lecture ;
 *   T-F  le filtre ne franchit jamais le tenant : un espace d'autrui ne rend rien (ni 404 qui
 *        laisserait deviner son existence, ni donnée) ;
 *   T-G  devis → accepté → conversion : la facture naît avec `sourceQuoteId` ET le même espace ;
 *   T-H  la liste filtrée par espace porte les deux pièces, et `lineageOf` (module pur) y
 *        retrouve le devis d'origine — ce que l'écran affiche est ce que la liste permet de dire ;
 *   T-I  nettoyage : plus aucun résidu (compté, pas affirmé).
 *
 * Refuse de conclure sans base configurée (exit 2) : une preuve vide n'est pas une preuve.
 *
 * Usage : node node_modules/tsx/dist/cli.mjs scripts/verify-navigation-live.ts
 */
import path from "node:path";
import * as dotenv from "dotenv";
import { NextRequest } from "next/server";
import { count, inArray } from "drizzle-orm";
import { getDb, isDatabaseConfigured } from "../src/lib/db";
import {
  crmContacts,
  erpDocumentLines,
  erpDocuments,
  erpNumberSequences,
  erpPayments,
  kernelTenants,
} from "../src/lib/db/schema";
import { provisionRealUser } from "../src/lib/kernel/identities";
import { lineageOf } from "../src/lib/erp/lineage";
import { GET as documentsGet, PATCH as documentsPatch, POST as documentsPost } from "../src/app/api/erp/documents/route";
import { POST as convertPost } from "../src/app/api/erp/documents/convert/route";
import { POST as contactsPost } from "../src/app/api/crm/contacts/route";
import { POST as projectsPost } from "../src/app/api/projects/route";
import { POST as loginPost } from "../src/app/api/auth/login/route";

const BASE = "http://localhost";
const PASSWORD = "verification-p023-2026";
const SCOPES = [
  "identity:read",
  "mission:read",
  "project:read",
  "project:write",
  "crm:read",
  "crm:write",
  "erp:read",
  "erp:write",
];

let failures = 0;

function check(label: string, condition: boolean, detail = ""): void {
  if (condition) {
    console.log(`[${label}] OK${detail ? ` — ${detail}` : ""}`);
  } else {
    failures += 1;
    console.error(`[${label}] KO${detail ? ` — ${detail}` : ""}`);
  }
}

function request(
  pathname: string,
  options: { method?: string; cookie?: string; body?: unknown } = {},
): NextRequest {
  const headers: Record<string, string> = { host: "localhost" };
  if (options.cookie) headers.cookie = `kelyos_session=${options.cookie}`;
  if (options.body !== undefined) headers["content-type"] = "application/json";
  return new NextRequest(`${BASE}${pathname}`, {
    method: options.method ?? "GET",
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });
}

interface Envelope {
  ok: boolean;
  data?: Record<string, unknown>;
  error?: { code?: string; message?: string };
}

async function envelope(res: Response): Promise<Envelope> {
  try {
    return (await res.json()) as Envelope;
  } catch {
    return { ok: false };
  }
}

function cookieOf(res: Response): string | null {
  const raw = res.headers.get("set-cookie") ?? "";
  const match = raw.match(/kelyos_session=([^;]+)/);
  return match ? match[1] : null;
}

async function login(email: string): Promise<string | null> {
  const res = await loginPost(request("/api/auth/login", { method: "POST", body: { email, password: PASSWORD } }));
  return res.status === 200 ? cookieOf(res) : null;
}

interface DocJson {
  id?: string;
  kind?: string;
  number?: string;
  projectId?: string | null;
  sourceQuoteId?: string | null;
  contactId?: string;
}

interface ListJson {
  count?: number;
  limit?: number;
  truncated?: boolean;
  /** La route nomme la collection `documents` ; le client la reprojette en `items`. */
  documents?: DocJson[];
}

async function listDocs(cookie: string, query: string): Promise<{ status: number; body: Envelope; list: ListJson }> {
  const res = await documentsGet(request(`/api/erp/documents?${query}`, { cookie }));
  const body = await envelope(res);
  const list = (body.data ?? {}) as ListJson;
  return { status: res.status, body, list };
}

async function main(): Promise<number> {
  dotenv.config({ path: path.resolve(__dirname, "..", ".env.local") });

  if (!isDatabaseConfigured()) {
    console.error("DATABASE_URL absent : preuve live impossible (exit 2).");
    return 2;
  }

  const db = getDb();
  const stamp = Date.now().toString(36);
  const slugA = `p023-a-${stamp}`;
  const slugB = `p023-b-${stamp}`;
  const emailA = `operateur-a-${stamp}@p023.test`;
  const emailB = `operateur-b-${stamp}@p023.test`;
  const tenantIds: string[] = [];

  try {
    /* ── T-A : sans session, le filtre ne sert rien ───────────────────────── */
    const anonymous = await documentsGet(
      request("/api/erp/documents?projectId=11111111-1111-4111-8111-111111111111"),
    );
    const anonymousBody = await envelope(anonymous);
    check("T-A", anonymous.status === 401, `GET filtré sans session → ${anonymous.status}`);
    check("T-A", anonymousBody.ok === false && anonymousBody.data === undefined, "aucune donnée servie");

    /* ── T-B : deux tenants, deux espaces, un contact, deux devis ─────────── */
    const tenantA = await provisionRealUser({
      email: emailA,
      password: PASSWORD,
      tenantSlug: slugA,
      label: "Opérateur A",
      scopes: SCOPES,
    });
    tenantIds.push(tenantA.tenantId);
    const tenantB = await provisionRealUser({
      email: emailB,
      password: PASSWORD,
      tenantSlug: slugB,
      label: "Opérateur B",
      scopes: SCOPES,
    });
    tenantIds.push(tenantB.tenantId);

    const cookieA = await login(emailA);
    const cookieB = await login(emailB);
    check("T-B", Boolean(cookieA) && Boolean(cookieB), "deux sessions réelles ouvertes");
    if (!cookieA || !cookieB) throw new Error("session non ouverte");

    const projectOf = async (cookie: string, name: string): Promise<string> => {
      const res = await projectsPost(request("/api/projects", { method: "POST", cookie, body: { name } }));
      const body = await envelope(res);
      const project = (body.data?.project ?? {}) as { id?: string };
      return typeof project.id === "string" ? project.id : "";
    };

    const projectA1 = await projectOf(cookieA, `Espace portail ${stamp}`);
    const projectA2 = await projectOf(cookieA, `Espace refonte ${stamp}`);
    const projectB = await projectOf(cookieB, `Espace voisin ${stamp}`);
    check(
      "T-B",
      projectA1.length === 36 && projectA2.length === 36 && projectB.length === 36,
      "trois espaces identifiés",
    );

    const contactRes = await contactsPost(
      request("/api/crm/contacts", { method: "POST", cookie: cookieA, body: { name: "Client Navigation" } }),
    );
    const contactBody = await envelope(contactRes);
    const contact = (contactBody.data?.contact ?? {}) as { id?: string };
    const contactId = typeof contact.id === "string" ? contact.id : "";

    const createQuote = async (projectId: string, label: string): Promise<DocJson> => {
      const res = await documentsPost(
        request("/api/erp/documents", {
          method: "POST",
          cookie: cookieA,
          body: {
            kind: "quote",
            contactId,
            projectId,
            lines: [{ description: label, quantityHundredths: 100, unitPriceCents: 12000, taxBps: 2000 }],
          },
        }),
      );
      const body = await envelope(res);
      return (body.data?.document ?? {}) as DocJson;
    };

    const quoteA1 = await createQuote(projectA1, "Devis portail");
    const quoteA2 = await createQuote(projectA2, "Devis refonte");
    check("T-B", contactRes.status === 200 && contactId.length === 36, "contact CRM créé");
    check(
      "T-B",
      quoteA1.projectId === projectA1 && quoteA2.projectId === projectA2,
      "les devis portent réellement leur espace",
    );

    /* ── T-C : le filtre ne rend QUE l'espace demandé ─────────────────────── */
    const onlyA1 = await listDocs(cookieA, `projectId=${projectA1}&limit=100`);
    const onlyA2 = await listDocs(cookieA, `projectId=${projectA2}&limit=100`);
    check("T-C", onlyA1.status === 200 && onlyA2.status === 200, `lectures filtrées → ${onlyA1.status}/${onlyA2.status}`);
    check("T-C", onlyA1.list.count === 1, `espace 1 → ${String(onlyA1.list.count)} pièce(s)`);
    check("T-C", onlyA2.list.count === 1, `espace 2 → ${String(onlyA2.list.count)} pièce(s)`);
    check("T-C", onlyA1.list.documents?.[0]?.id === quoteA1.id, "c'est bien le devis de l'espace 1");
    check(
      "T-C",
      (onlyA1.list.documents ?? []).every((d) => d.projectId === projectA1),
      "aucune pièce hors espace dans la réponse",
    );

    /* ── T-D : les filtres se combinent ───────────────────────────────────── */
    const combined = await listDocs(cookieA, `kind=quote&projectId=${projectA1}&limit=100`);
    const byContact = await listDocs(cookieA, `contactId=${contactId}&limit=100`);
    check("T-D", combined.list.count === 1, `kind+projectId → ${String(combined.list.count)}`);
    check("T-D", byContact.list.count === 2, `contactId seul → ${String(byContact.list.count)}`);
    check(
      "T-D",
      (byContact.list.documents ?? []).every((d) => d.contactId === contactId),
      "le filtre contact est resté actif",
    );

    /* ── T-E : un identifiant d'espace malformé est refusé, sans lecture ───── */
    const malformed = await documentsGet(request("/api/erp/documents?projectId=pas-un-uuid", { cookie: cookieA }));
    const malformedBody = await envelope(malformed);
    check("T-E", malformed.status === 400, `projectId malformé → ${malformed.status}`);
    check("T-E", malformedBody.ok === false && malformedBody.data === undefined, "aucune donnée servie");
    check(
      "T-E",
      /espace/i.test(String(malformedBody.error?.message ?? "")),
      `motif : ${String(malformedBody.error?.message)}`,
    );

    /* ── T-F : le filtre ne franchit pas le tenant ────────────────────────── */
    const foreign = await listDocs(cookieB, `projectId=${projectA1}&limit=100`);
    check("T-F", foreign.status === 200, `espace d'autrui lu par B → ${foreign.status}`);
    check("T-F", foreign.list.count === 0, `B ne voit rien de l'espace de A (count=${String(foreign.list.count)})`);

    /* ── T-G : acceptation puis conversion, avec espace et origine ────────── */
    const toSent = await documentsPatch(
      request(`/api/erp/documents?id=${quoteA1.id ?? ""}`, { method: "PATCH", cookie: cookieA, body: { status: "sent" } }),
    );
    const toAccepted = await documentsPatch(
      request(`/api/erp/documents?id=${quoteA1.id ?? ""}`, { method: "PATCH", cookie: cookieA, body: { status: "accepted" } }),
    );
    check("T-G", toSent.status === 200 && toAccepted.status === 200, `devis → ${toSent.status}/${toAccepted.status}`);

    const converted = await convertPost(
      request("/api/erp/documents/convert", { method: "POST", cookie: cookieA, body: { quoteId: quoteA1.id } }),
    );
    const convertedBody = await envelope(converted);
    const invoice = (convertedBody.data?.document ?? {}) as DocJson;
    check("T-G", converted.status === 200, `conversion → ${converted.status}`);
    check("T-G", invoice.kind === "invoice", "la pièce née est une facture");
    check("T-G", invoice.sourceQuoteId === quoteA1.id, "la facture trace son devis d'origine");
    check("T-G", invoice.projectId === projectA1, "la facture a gardé l'espace du devis");

    /* ── T-H : la liste filtrée porte la lignée, et `lineageOf` la retrouve ─ */
    const afterConvert = await listDocs(cookieA, `projectId=${projectA1}&limit=100`);
    const items = (afterConvert.list.documents ?? []).map((d) => ({
      id: d.id ?? "",
      kind: d.kind ?? "",
      number: d.number ?? "",
      sourceQuoteId: d.sourceQuoteId ?? null,
    }));
    check("T-H", afterConvert.list.count === 2, `l'espace 1 porte devis + facture (${String(afterConvert.list.count)})`);
    const current = items.find((d) => d.id === invoice.id);
    const lineage = current ? lineageOf(items, current) : null;
    check("T-H", lineage?.quote?.id === quoteA1.id, "le devis d'origine est retrouvé dans la liste lue");
    const quoteLineage = items.find((d) => d.id === quoteA1.id);
    const issued = quoteLineage ? lineageOf(items, quoteLineage).invoices : [];
    check("T-H", issued.length === 1 && issued[0].id === invoice.id, "la facture issue est rattachée au devis");
  } finally {
    try {
      if (tenantIds.length > 0) await db.delete(kernelTenants).where(inArray(kernelTenants.id, tenantIds));
      const [docs] = await db.select({ n: count() }).from(erpDocuments).where(inArray(erpDocuments.tenantId, tenantIds));
      const [lines] = await db.select({ n: count() }).from(erpDocumentLines).where(inArray(erpDocumentLines.tenantId, tenantIds));
      const [payments] = await db.select({ n: count() }).from(erpPayments).where(inArray(erpPayments.tenantId, tenantIds));
      const [sequences] = await db.select({ n: count() }).from(erpNumberSequences).where(inArray(erpNumberSequences.tenantId, tenantIds));
      const [contacts] = await db.select({ n: count() }).from(crmContacts).where(inArray(crmContacts.tenantId, tenantIds));
      const residue =
        Number(docs?.n ?? 0) + Number(lines?.n ?? 0) + Number(payments?.n ?? 0) + Number(sequences?.n ?? 0) + Number(contacts?.n ?? 0);
      check("T-I", residue === 0, `résidu = ${residue} (documents=${docs?.n} lignes=${lines?.n} contacts=${contacts?.n})`);
    } catch {
      console.error("[nettoyage] échec — vérifier manuellement les tenants p023-*.");
    }
  }

  console.log(failures === 0 ? "RÉSULTAT : 100 % OK" : `RÉSULTAT : ${failures} assertion(s) en échec`);
  return failures === 0 ? 0 : 1;
}

void main().then((code) => {
  process.exitCode = code;
});
