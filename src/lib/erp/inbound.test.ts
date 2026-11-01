/**
 * Feature 027 — T022 (C-106) : la réception prouvée, contrat du plan étapes 17 et 18.
 *
 * 17. `erp/inbound` + parseur : des OCTETS → les champs extraits TELS QUELS (FR-011), une
 *     écriture au plus ; illisible ou non conforme → refus NOMMÉ et **zéro** écriture tentée ;
 *     doublon (même empreinte, même tenant) → conflit DIT, jamais un succès réinventé.
 * 18. `PdpTransport` + refus nommé : le contrat est inerte (`pdp/transport.ts`) — il refuse
 *     `pdp_not_configured` au lieu de simuler un envoi. L'ancien module « qui simulait un
 *     succès » est supprimé ; ce test fige que rien ne peut plus prétendre transporter.
 *
 * Le faux dépôt est le même que `repository.test.ts` (file d'étapes consommées à l'`await`) :
 * `h.pending()` prouve qu'aucune écriture n'a été TENTÉE, pas seulement qu'elle a échoué.
 * Les octets de fixture sont produits par le VRAI émetteur EN 16931 du dépôt (`toCii`,
 * `embedFacturX`) — on teste la lecture de fichiers réels, pas des brouillons à la main.
 */
import { describe, it, expect, beforeEach, vi } from "vitest";
import { PDFDocument } from "@pdfme/pdf-lib";

/** File de résultats partagée avec le faux dépôt (motif `repository.test.ts`). */
const h = vi.hoisted(() => {
  type Step = { rows?: unknown[]; error?: unknown };
  const steps: Step[] = [];
  const take = (): Step => steps.shift() ?? { rows: [] };
  const calls: Array<{ method: string; args: unknown[] }> = [];
  function chain(): unknown {
    return new Proxy({} as Record<string, unknown>, {
      get(_target, prop) {
        if (prop === "then") {
          return (resolve: (v: unknown) => void, reject: (e: unknown) => void) => {
            const step = take();
            if (step.error) reject(step.error);
            else resolve(step.rows ?? []);
          };
        }
        return (...args: unknown[]) => {
          calls.push({ method: String(prop), args });
          return chain();
        };
      },
    });
  }
  return {
    rows: (v: unknown[]) => steps.push({ rows: v }),
    fail: (e: unknown) => steps.push({ error: e }),
    reset: () => {
      steps.length = 0;
      calls.length = 0;
    },
    /** Étapes non consommées = écritures jamais tentées (la preuve « zéro écriture »). */
    pending: () => steps.length,
    calls,
    db: {
      select: () => chain(),
      insert: (table: unknown) => {
        calls.push({ method: "insert", args: [table] });
        return chain();
      },
      update: () => chain(),
      delete: () => chain(),
    },
  };
});

vi.mock("@/lib/db", () => ({ getDb: () => h.db }));

import { listInboundDocuments, receiveInboundBytes, sha256Buffer } from "./inbound";
import { parseInboundFile } from "./inbound-parse";
import { notConfiguredPdpTransport } from "@/lib/pdp/transport";
import { erpInboundDocuments } from "@/lib/db/schema";
import { toCanonical } from "@/lib/en16931/model";
import { toCii } from "@/lib/en16931/cii";
import { embedFacturX } from "@/lib/pdf/pdfa3";

const TENANT = "aaaaaaaa-0000-4000-8000-000000000001";

/** Fixture : LA MÊME facture que `cii.test.ts` (test 13) — émise par le vrai module CII. */
const CII_FIXTURE = (): Uint8Array => {
  const r = toCanonical(
    {
      number: "FA-2026-0001", kind: "invoice", issuedOn: "2026-10-30", dueOn: "2026-11-30",
      currency: "EUR", operationNature: "goods", documentTypeCode: "380", buyerReference: "PO-42",
      vatOnDebits: false, buyerVatStatus: "taxable", isTestData: false, paymentMeansCode: "30",
    },
    {
      name: "Kelyos SARL", line1: "1 rue de la République", postalCode: "75001",
      city: "Paris", countryCode: "FR", taxScheme: "VAT", taxId: "FR40123456782", siren: "401234567",
    },
    {
      name: "Client ACME", line1: "10 avenue des Champs", postalCode: "69001",
      city: "Lyon", countryCode: "FR", siren: "123456789",
    },
    [
      { description: "Prestation A", quantityHundredths: 150, unitPriceCents: 2000, taxBps: 2000 },
      { description: "Prestation B", quantityHundredths: 100, unitPriceCents: 1000, taxBps: 550 },
    ],
  );
  if (!r.ok) throw new Error("fixture canonique invalide : " + r.reason);
  return new TextEncoder().encode(toCii(r.value));
};

/** Minimal UBL Invoice — racine `Invoice`, champs UBL nets (pas de blancs avant les valeurs). */
const UBL_FIXTURE = (): Uint8Array =>
  new TextEncoder().encode(`<?xml version="1.0" encoding="UTF-8"?>
<Invoice xmlns="urn:oasis:names:specification:ubl:schema:xsd:Invoice-2">
  <cbc:ID>UBL-2026-0042</cbc:ID>
  <cbc:IssueDate>2026-10-30</cbc:IssueDate>
  <cbc:DocumentCurrencyCode>EUR</cbc:DocumentCurrencyCode>
  <cbc:PayableAmount>120.00</cbc:PayableAmount>
  <AccountingSupplierParty>
    <Party>
      <PartyName><Name>ACME Fournisseur</Name></PartyName>
      <PartyTaxScheme><CompanyID>FR99887766554</CompanyID></PartyTaxScheme>
    </Party>
  </AccountingSupplierParty>
  <LegalMonetaryTotal><PayableAmount>120.00</PayableAmount></LegalMonetaryTotal>
</Invoice>`);

/** Erreur ContrainteUniqueViolation telle que Drizzle l'emballerait (leçon P051 : `.cause`). */
function uniqueViolation(): Error {
  const driver = Object.assign(new Error("duplicate key value violates unique constraint"), {
    code: "23505",
    constraint: "erp_inbound_documents_sha_unique",
  });
  return Object.assign(new Error("Failed query", { cause: driver }), { name: "DrizzleQueryError" });
}

/** Ligne rendue par l'`INSERT … RETURNING` du service, pour un succès de test. */
function storedRow(overrides: Record<string, unknown> = {}) {
  return {
    id: "99999999-0000-4000-8000-000000000001",
    issuerName: "Kelyos SARL",
    issuerTaxId: "FR40123456782",
    number: "FA-2026-0001",
    issuedOn: "2026-10-30",
    currency: "EUR",
    totalCents: 4655,
    fileSha256: "0".repeat(64),
    format: "cii",
    status: "received",
    ...overrides,
  };
}

beforeEach(() => h.reset());

describe("sha256Buffer — l'empreinte épinglée est le calcul RÉEL", () => {
  it("sha256('test content') = la valeur vérifiable", () => {
    expect(sha256Buffer(Buffer.from("test content"))).toBe(
      "6ae8a75555209fd6c44157c0aed8016e763ff435a19cf186f76863140143ff72",
    );
  });
  it("des contenus différents, des empreintes différentes", () => {
    expect(sha256Buffer(Buffer.from("a"))).not.toBe(sha256Buffer(Buffer.from("b")));
  });
});

describe("parseInboundFile (étape 17) — CII, UBL, refus nommés", () => {
  it("relit le CII émis par le vrai module : champs TELS QUELS", () => {
    const r = parseInboundFile(CII_FIXTURE());
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.value).toEqual({
      issuerName: "Kelyos SARL",
      issuerTaxId: "FR40123456782",
      number: "FA-2026-0001",
      issuedOn: "2026-10-30",
      currency: "EUR",
      totalCents: 4655,
      format: "cii",
    });
  });

  it("lit un UBL Invoice : identité du FOURNISSEUR, total PayableAmount", () => {
    const r = parseInboundFile(UBL_FIXTURE());
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.value).toEqual({
      issuerName: "ACME Fournisseur",
      issuerTaxId: "FR99887766554",
      number: "UBL-2026-0042",
      issuedOn: "2026-10-30",
      currency: "EUR",
      totalCents: 12000,
      format: "ubl",
    });
  });

  it("refuse en nommant les manques, en noms EN 16931", () => {
    const bytes = CII_FIXTURE();
    const noTotal = new TextEncoder().encode(
      new TextDecoder().decode(bytes).replace(/<ram:GrandTotalAmount>[\d.]+<\/ram:GrandTotalAmount>/, ""),
    );
    const r = parseInboundFile(noTotal);
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.reason).toBe("inbound_file_unreadable");
    expect(r.missing).toContain("total (BT-112)");
  });

  it("refuse une devise mal formée comme invalide (présente mais `EU`)", () => {
    const badCurrency = new TextEncoder().encode(
      new TextDecoder().decode(CII_FIXTURE()).replace("<ram:InvoiceCurrencyCode>EUR", "<ram:InvoiceCurrencyCode>EU"),
    );
    const r = parseInboundFile(badCurrency);
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.invalid).toContain("currency (BT-5)");
  });

  it("un octet non UTF-8 n'est pas un XML : refus encodage", () => {
    const r = parseInboundFile(new Uint8Array([0xff, 0xfe, 0x00, 0x01]));
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.reason).toBe("inbound_file_unreadable");
    expect(r.missing).toContain("encodage UTF-8");
  });

  it("un fichier vide est refusé, pas interprété", () => {
    const r = parseInboundFile(new Uint8Array([]));
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.missing).toContain("fichier vide");
  });
});

describe("receiveInboundBytes (étape 17) — une écriture, ou zéro", () => {
  it("CII valide : UNE écriture, les champs du fichier rendus tels quels", async () => {
    const bytes = CII_FIXTURE();
    h.rows([storedRow()]); // INSERT … RETURNING

    const res = await receiveInboundBytes(TENANT, bytes);
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.inbound.number).toBe("FA-2026-0001");
    expect(res.inbound.totalCents).toBe(4655);
    expect(res.inbound.status).toBe("received");

    expect(h.pending()).toBe(0);
    const valuesCall = h.calls.find((c) => c.method === "values");
    expect(valuesCall).toBeDefined();
    const values = valuesCall!.args[0] as Record<string, unknown>;
    // L'empreinte stockée est le sha256 RÉEL des octets reçus — c'est elle qui fait le doublon.
    expect(values.fileSha256).toBe(sha256Buffer(bytes));
    // Le tenant vient de l'appelant (la session, via la route), jamais du fichier.
    expect(values.tenantId).toBe(TENANT);
    expect(values.status).toBe("received");
    expect(h.calls.find((c) => c.method === "insert")?.args[0]).toBe(erpInboundDocuments);
    // UNE écriture au plus : aucune lecture préalable n'est émise par le service.
    expect(h.calls.filter((c) => c.method === "insert")).toHaveLength(1);
    expect(h.calls.filter((c) => c.method === "from")).toHaveLength(0);
  });

  it("illisible : refus NOMMÉ et AUCUNE écriture tentée", async () => {
    const noTotal = new TextEncoder().encode(
      new TextDecoder().decode(CII_FIXTURE()).replace(/<ram:GrandTotalAmount>[\d.]+<\/ram:GrandTotalAmount>/, ""),
    );

    const res = await receiveInboundBytes(TENANT, noTotal);
    expect(res.ok).toBe(false);
    if (res.ok) return;
    if (!("refusal" in res)) return;
    expect(res.refusal.reason).toBe("inbound_file_unreadable");
    expect(res.refusal.missing).toContain("total (BT-112)");
    // La preuve forte : le dépôt n'a même pas été touché.
    expect(h.calls).toHaveLength(0);
  });

  it("doublon réel (23505) : conflit DIT, jamais un succès", async () => {
    h.fail(uniqueViolation());

    const res = await receiveInboundBytes(TENANT, CII_FIXTURE());
    expect(res).toEqual({ ok: false, duplicate: true });
  });

  it("total négatif : refusé aux bornes serveur, avant toute écriture", async () => {
    const negative = new TextEncoder().encode(
      new TextDecoder().decode(CII_FIXTURE()).replace("<ram:GrandTotalAmount>46.55", "<ram:GrandTotalAmount>-46.55"),
    );

    const res = await receiveInboundBytes(TENANT, negative);
    expect(res.ok).toBe(false);
    if (res.ok) return;
    if (!("refusal" in res)) return;
    expect(res.refusal.invalid).toContain("total (BT-112)");
    expect(h.calls).toHaveLength(0);
  });

  it("champ trop long pour sa colonne : refus nommé, aucune écriture", async () => {
    const longName = new TextEncoder().encode(
      new TextDecoder().decode(CII_FIXTURE()).replace("Kelyos SARL", "K".repeat(201)),
    );

    const res = await receiveInboundBytes(TENANT, longName);
    expect(res.ok).toBe(false);
    if (res.ok) return;
    if (!("refusal" in res)) return;
    expect(res.refusal.invalid).toContain("issuer_name (BT-27)");
    expect(h.calls).toHaveLength(0);
  });
});

describe("réception Factur-X (étape 17) — le conteneur PDF se relit", () => {
  it("un PDF/A-3 embarquant le CII est reçu avec le format du conteneur", async () => {
    const base = await PDFDocument.create();
    base.addPage([300, 300]);
    const baseBytes = await base.save();
    const r = toCanonical(
      {
        number: "FA-2026-0001", kind: "invoice", issuedOn: "2026-10-30", dueOn: "2026-11-30",
        currency: "EUR", operationNature: "goods", documentTypeCode: "380", buyerReference: "PO-42",
        vatOnDebits: false, buyerVatStatus: "taxable", isTestData: false, paymentMeansCode: "30",
      },
      {
        name: "Kelyos SARL", line1: "1 rue de la République", postalCode: "75001",
        city: "Paris", countryCode: "FR", taxScheme: "VAT", taxId: "FR40123456782", siren: "401234567",
      },
      {
        name: "Client ACME", line1: "10 avenue des Champs", postalCode: "69001",
        city: "Lyon", countryCode: "FR", siren: "123456789",
      },
      [
        { description: "Prestation A", quantityHundredths: 150, unitPriceCents: 2000, taxBps: 2000 },
        { description: "Prestation B", quantityHundredths: 100, unitPriceCents: 1000, taxBps: 550 },
      ],
    );
    if (!r.ok) throw new Error("fixture canonique invalide");
    const fx = await embedFacturX(baseBytes, toCii(r.value), { number: "FA-2026-0001" });

    // Parseur seul : le format déclaré est celui du CONTENEUR (pdf), relu depuis l'embarqué.
    const parsed = parseInboundFile(fx);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.value.format).toBe("pdf");
    expect(parsed.value.totalCents).toBe(4655);

    h.rows([storedRow({ format: "pdf" })]);
    const res = await receiveInboundBytes(TENANT, fx);
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(h.calls.filter((c) => c.method === "insert")).toHaveLength(1);
    const valuesCall = h.calls.find((c) => c.method === "values");
    expect((valuesCall?.args[0] as { format?: string }).format).toBe("pdf");
  });

  it("un PDF sans XML embarqué est refusé, zéro écriture", async () => {
    const base = await PDFDocument.create();
    base.addPage([200, 200]);
    const bare = await base.save();

    const res = await receiveInboundBytes(TENANT, bare);
    expect(res.ok).toBe(false);
    if (res.ok) return;
    if (!("refusal" in res)) return;
    expect(res.refusal.reason).toBe("inbound_file_unreadable");
    expect(res.refusal.missing).toContain("XML embarqué (factur-x.xml)");
    expect(h.calls).toHaveLength(0);
  });
});

describe("listInboundDocuments — le journal du tenant, la plus récente d'abord", () => {
  it("une seule lecture sur `erp_inbound_documents`, le résultat rendu tel quel", async () => {
    h.rows([storedRow()]);
    const rows = await listInboundDocuments(TENANT, 50);
    expect(rows).toHaveLength(1);
    // Le builder chaîné enregistre ses verbes : on fige LA table lue et l'absence d'écriture.
    // La forme SQL complète (WHERE tenant, ORDER BY reçu, LIMIT) est vérifiée par la preuve live.
    expect(h.calls.filter((c) => c.method === "from")).toHaveLength(1);
    expect(h.calls.find((c) => c.method === "from")?.args[0]).toBe(erpInboundDocuments);
    expect(h.calls.filter((c) => c.method === "insert")).toHaveLength(0);
    expect(h.pending()).toBe(0);
  });
});

describe("PdpTransport (étape 18) — inerte, jamais simulé", () => {
  it("submit refuse pdp_not_configured en nommant ce qui manque", async () => {
    const r = await notConfiguredPdpTransport.submit({
      documentId: "doc-1",
      documentNumber: "FA-2026-0001",
      payload: new Uint8Array([1]),
    });
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.reason).toBe("pdp_not_configured");
    expect(r.missing).toEqual(["pdp_choice", "registration", "bank"]);
    expect(r.invalid).toEqual([]);
  });

  it("le provider dit « aucune » — l'écran ne peut pas prétendre savoir OÙ va un document", () => {
    expect(notConfiguredPdpTransport.provider).toBe("aucune");
  });
});
