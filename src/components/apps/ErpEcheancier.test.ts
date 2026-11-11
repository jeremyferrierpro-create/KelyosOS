/**
 * Feature 044 (C-123 / P068) **T031** — preuve de rendu du bloc « Échéancier » du document.
 *
 * Patron mesuré et repris : `C-122` (`ServicesSection.test.ts`) et `C-123` T030
 * (`CrmRelances.test.ts`) — `react-dom/server`, composant monté, `fetch` simulé, **pas de navigateur**.
 * Ce que cette pièce doit montrer n'est pas « ça s'affiche », c'est **trois** choses :
 *  1. la ligne rend l'**état dérivé par le serveur** tel quel, même **incohérent** avec les montants
 *     servis : la preuve n'est pas que l'état est juste, c'est qu'il reste celui de `GET` quand il
 *     contredit sa propre ligne — un écran qui rappellerait `installmentStateOf` avec sa date cacherait
 *     une panne derrière un libellé crédible ;
 *  2. une échéance conditionnelle **n'a pas de jour inventé** : le décalage est dit avec son ancre
 *     manquante, jamais converti en date depuis « aujourd'hui » (invariant 3, et la loi 2 de
 *     `erp/installments.ts`) ;
 *  3. la couche cliente **rend les sommes lues à l'identique** — total, encaissé, reste, retard,
 *     trop-perçu — et **refuse** ce qu'elle ne sait pas lire (état hors liste, monnaie flottante,
 *     jour de dérivation absent, règlement hors `SETTLEMENTS`).
 *
 * LIMITE DITE, PAS TUE : `renderToString` ne joue pas les effets. Ce fichier prouve le **rendu** et
 * l'**URL fabriquée par le client** ; le trajet complet jusqu'à la base se joue après l'acte **D-1**
 * dans `e2e/erp-installments.spec.ts` (T034).
 */
import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";

import ErpEcheancier, { LigneEcheance, jourLigne, promesseLigne } from "./ErpEcheancier";
import { ErpClientError, getDocumentSchedule, type GovernedInstallmentLine } from "@/lib/erpClient";

const DOCUMENT = "44444444-4444-4444-8444-444444444444";
const ECHEANCE = "55555555-5555-5555-8555-555555555555";
const ECHEANCE_2 = "66666666-6666-6666-8666-666666666666";

/** U+202f : l'espace de milliers que `formatAmountCents` du dépôt utilise — attendu, pas subi. */
const MONTANT_400 = "4\u202f000,00";

/** Une ligne comme `readSchedule` les rend : promesse, montant résolu, état **dérivé** — tout lu. */
/**
 * La ligne **brute**, telle que `GET` la rend (un objet JSON, pas une interface). Elle est la source
 * unique des deux formes : les montures « illisibles » des tests de décodage se fabriquent en
 * **retirant** ou en **changeant** une clé ici, sans cast commode — un cast aurait annulé le défaut
 * que ces tests cherchent à produire.
 */
function ligneBrute(sur: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: ECHEANCE,
    label: "Acompte",
    position: 1,
    triggerCode: "date",
    dueAfterDays: null,
    dueOn: "2026-11-30",
    shareBps: 3000,
    promisedAmountCents: null,
    amountCents: 400000,
    paidCents: 0,
    state: "unpaid",
    capacityCents: 400000,
    daysLate: 0,
    ...sur,
  };
}

/** La même ligne sous sa forme typée, pour les tests de **rendu** : le compilateur juge alors l'état. */
function ligne(sur: Partial<GovernedInstallmentLine> = {}): GovernedInstallmentLine {
  return { ...ligneBrute(), ...sur } as GovernedInstallmentLine;
}

/** `renderToString` intercale `<!-- -->` et échappe l'apostrophe ; on lit le texte, pas son enveloppe. */
const rendu = (html: string) => html.replace(/<!-- -->/g, "").replace(/&#x27;/g, "'");

function stubFetch(body: unknown) {
  const requetes: Array<{ url: string; init?: RequestInit }> = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      requetes.push({ url, init });
      return new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
    }),
  );
  return requetes;
}

/** L'agrégat **brut** lu de `ReconciledDocument` — la forme JSON, pas une interface. */
function agregatBrut(sur: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    perInstallment: [],
    paidCents: 400000,
    unassignedCents: 0,
    outstandingCents: 933700,
    settlement: "partial",
    overPaidLines: [],
    overdueCount: 0,
    overdueCents: 0,
    ...sur,
  };
}

/** L'enveloppe que rend `GET /api/erp/installments` (forme de `DocumentSchedule`). */
function enveloppe(sur: Record<string, unknown> = {}) {
  return {
    ok: true,
    correlationId: "corr",
    data: {
      document: {
        id: DOCUMENT,
        number: "FAC-2026-0001",
        kind: "invoice",
        status: "sent",
        currency: "EUR",
        totalCents: 1333700,
        paidCents: 400000,
      },
      lines: [ligneBrute(), ligneBrute({ id: ECHEANCE_2, label: "Solde", position: 2, shareBps: 7000, amountCents: 933700 })],
      schedule: agregatBrut(),
      asOf: "2026-11-04",
      anchorNote: "Aucune échéance conditionnelle sur ce plan.",
      ...sur,
    },
  };
}

afterEach(() => vi.unstubAllGlobals());

describe("LigneEcheance — l'état dérivé est rendu, pas refait", () => {
  it("rend la part lue, le montant résolu, le jour saisi et l'état servi", () => {
    expect(promesseLigne(ligne())).toBe("part 30.00 % (3000 bps)");
    expect(jourLigne(ligne())).toBe("30 novembre 2026");

    const html = rendu(renderToString(createElement(LigneEcheance, { line: ligne() })));
    expect(html).toContain("Acompte");
    expect(html).toContain(MONTANT_400);
    expect(html).toContain("Non réglée");
    expect(html).not.toContain("Retard");
  });

  it("rend un montant promis sans part, et NE date PAS une échéance conditionnelle", () => {
    const conditionnelle = ligne({
      triggerCode: "on_delivery",
      dueOn: null,
      dueAfterDays: 30,
      shareBps: null,
      promisedAmountCents: 250000,
    });
    expect(promesseLigne(conditionnelle)).toBe("montant 2\u202f500,00");
    // Le jour n'est pas dérivé depuis « aujourd'hui » : le décalage est dit avec son ancre manquante.
    expect(jourLigne(conditionnelle)).toBe("30 j après la livraison — ancre non constatée");
    expect(jourLigne(conditionnelle)).not.toMatch(/2026/);
  });

  it("affiche un état servi INCOHÉRENT avec ses montants, tel quel", () => {
    // `paid` alors qu'il reste 4 000,00 : c'est le serveur qui rend ça, donc l'écran le montre et ne le
    // « répare » pas — la panne doit rester visible, sinon l'écran devient une seconde autorité.
    const contradictoire = ligne({ state: "paid", paidCents: 0, capacityCents: 400000, daysLate: 12 });
    const html = rendu(renderToString(createElement(LigneEcheance, { line: contradictoire })));
    expect(html).toContain("Réglée");
    expect(html).toContain(MONTANT_400);
    expect(html).toContain("Retard 12 j");
  });
});

describe("ErpEcheancier — le bloc monté", () => {
  it("ne présente AUCUN bouton : il lit, il n'encaisse ni n'exécute rien", () => {
    const requetes = stubFetch(enveloppe());
    const html = rendu(renderToString(createElement(ErpEcheancier, { documentId: DOCUMENT, documentLabel: "FAC-2026-0001" })));

    expect(html).toContain('data-testid="erp-echeancier-sheet"');
    expect(html).toContain("Cet écran lit et n'encaisse rien");
    expect(html).not.toMatch(/<button/i);
    expect(html).not.toMatch(/Exécuter|Envoyer|Relancer|Règler maintenant|mailto:/);
    // LIMITE NOMMÉE : `renderToString` ne joue pas les effets — la lecture complète se prouve en T034.
    expect(requetes).toHaveLength(0);
  });
});

describe("getDocumentSchedule — la lecture rend les sommes, elle ne les refait pas", () => {
  it("porte le document, jamais le tenant ni un « aujourd'hui »", async () => {
    const requetes = stubFetch(enveloppe());
    await getDocumentSchedule(DOCUMENT);
    const url = String(requetes[0].url);

    expect(url).toContain("/api/erp/installments");
    expect(url).toContain(`documentId=${DOCUMENT}`);
    expect(url).not.toMatch(/tenantId|asOf|today/i);
    expect(requetes[0].init?.method ?? "GET").toBe("GET");
  });

  it("rend à l'identique le total, l'encaissé, le reste, le retard et l'ancre", async () => {
    stubFetch(enveloppe());
    const vue = await getDocumentSchedule(DOCUMENT);

    expect(vue.document.totalCents).toBe(1333700);
    expect(vue.document.paidCents).toBe(400000);
    expect(vue.aggregate?.outstandingCents).toBe(933700);
    expect(vue.aggregate?.settlement).toBe("partial");
    expect(vue.aggregate?.overdueCents).toBe(0);
    expect(vue.asOf).toBe("2026-11-04");
    expect(vue.anchorNote).toBe("Aucune échéance conditionnelle sur ce plan.");
    expect(vue.lines.map((l) => l.amountCents)).toEqual([400000, 933700]);
  });

  it("rend `aggregate` à `null` quand aucun plan n'est posé, sans inventer de somme", async () => {
    stubFetch(enveloppe({ lines: [], schedule: null, anchorNote: "Aucun échéancier posé sur ce document." }));
    const vue = await getDocumentSchedule(DOCUMENT);

    expect(vue.lines).toEqual([]);
    expect(vue.aggregate).toBeNull();
  });

  it("refuse une ligne sans état dérivé lisible — ni absente, ni hors liste", async () => {
    const sansEtat = ligneBrute();
    delete sansEtat.state;
    stubFetch(enveloppe({ lines: [sansEtat] }));
    await expect(getDocumentSchedule(DOCUMENT)).rejects.toThrow(ErpClientError);

    stubFetch(enveloppe({ lines: [ligneBrute({ state: "en_attente" })] }));
    await expect(getDocumentSchedule(DOCUMENT)).rejects.toThrow(/état dérivé lisible/);
  });

  it("refuse une monnaie flottante, un règlement hors liste et un jour de dérivation absent", async () => {
    stubFetch(enveloppe({ lines: [ligneBrute({ amountCents: 400000.5 })] }));
    await expect(getDocumentSchedule(DOCUMENT)).rejects.toThrow(/illisible/);

    stubFetch(enveloppe({ schedule: agregatBrut({ settlement: "solde" }) }));
    await expect(getDocumentSchedule(DOCUMENT)).rejects.toThrow(/État de règlement illisible/);

    stubFetch(enveloppe({ asOf: "" }));
    await expect(getDocumentSchedule(DOCUMENT)).rejects.toThrow(/sans jour de dérivation/);
  });

  it("laisse passer un refus du serveur TEL QUEL, sans le traduire en échéancier vide", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        new Response(JSON.stringify({ ok: false, error: { code: "unavailable", message: "Échéancier indisponible." }, correlationId: "c" }), {
          status: 503,
          headers: { "content-type": "application/json" },
        }),
      ),
    );
    const err = await getDocumentSchedule(DOCUMENT).catch((e) => e);
    expect(err).toBeInstanceOf(ErpClientError);
    expect((err as ErpClientError).message).toBe("Échéancier indisponible.");
    expect((err as ErpClientError).status).toBe(503);
  });
});
