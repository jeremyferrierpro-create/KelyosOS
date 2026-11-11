/**
 * Feature 044 (C-123 / P068) **T030** — preuve de rendu du bloc « Relances » de la fiche d'affaire.
 *
 * Le patron est celui de `C-122` (specs/043 T023, `ServicesSection.test.ts`) : `react-dom/server`,
 * composants montés, `fetch` simulé — pas de navigateur. Trois choses à voir, et une seule d'entre
 * elles est « ça s'affiche » :
 *  1. la ligne rend l'**état dérivé par le serveur** TEL QUEL — y compris quand il est faux. La preuve
 *     n'est pas « l'état est juste », c'est qu'il reste celui de `GET` quand il est **incohérent** avec
 *     les dates de la ligne : un écran qui rappellerait `dueStateOf` avec son propre « aujourd'hui »
 *     cacherait une panne du serveur derrière un libellé crédible ;
 *  2. le bloc monté présente **deux canaux**, **trois modèles**, **cinq résultats**, un bouton
 *     « Programmer » — et **aucun bouton d'envoi** : l'absence est mesurée dans le HTML rendu ;
 *  3. la demande réseau du client porte l'affaire et la borne, et **ni tenant, ni « aujourd'hui »**.
 *
 * LIMITE DITE, PAS TUE : `renderToString` ne joue pas les effets. Ce fichier prouve donc le **rendu**
 * et l'**URL fabriquée par le client** ; le trajet complet jusqu'à la base se joue après l'acte D-1
 * dans `e2e/crm-relances.spec.ts` (T034).
 */
import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";

import CrmRelances, { LigneRelance, modelePropose } from "./CrmRelances";
import { CRM_FETCH_LIMIT, CrmClientError, listCrmFollowups, type GovernedFollowupView } from "@/lib/crmClient";

const AFFAIRE = "22222222-2222-4222-8222-222222222222";
const RELANCE = "33333333-3333-4333-8333-333333333333";

/** Une ligne telle que `GET` la rend : les faits **et** l'état dérivé calculé côté serveur. */
function vue(sur: Partial<GovernedFollowupView> = {}): GovernedFollowupView {
  return {
    id: RELANCE,
    dealId: AFFAIRE,
    channel: "mail",
    dueOn: "2026-11-10",
    templateCode: "relance_devis",
    title: "Relancer le devis",
    notes: null,
    completedOn: null,
    result: null,
    decidedBy: null,
    mailOutboxId: null,
    createdAt: "2026-11-03T08:00:00.000Z",
    updatedAt: "2026-11-03T08:00:00.000Z",
    dueState: "scheduled",
    ...sur,
  };
}

/** `renderToString` intercale `<!-- -->` entre deux expressions adjacentes ; on les ôte pour lire le texte. */
const rendu = (ligne: GovernedFollowupView) =>
  renderToString(createElement(LigneRelance, { relance: ligne, busy: false, onClore: async () => {} })).replace(
    /<!-- -->/g,
    "",
  );

/**
 * `fetch` simulé, avec le **journal des demandes** : les paramètres sont consommés par le journal,
 * pas laissés inutilisés (la sonde du compte eslint, bornée à 48 avertissements, ne se paye pas
 * d'un `_url` de plus).
 */
function stubFetch(body: unknown) {
  const requetes: Array<{ url: string; init?: RequestInit }> = [];
  const fn = vi.fn(async (url: string, init?: RequestInit) => {
    requetes.push({ url, init });
    return new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
  });
  vi.stubGlobal("fetch", fn);
  return requetes;
}

afterEach(() => vi.unstubAllGlobals());

describe("LigneRelance — l'état est rendu, pas refait", () => {
  it("affiche l'état dérivé SERVI et les faits de la ligne", () => {
    const html = rendu(vue());
    expect(html).toContain(`data-testid="crm-relance-${RELANCE}"`);
    expect(html).toContain("Relancer le devis");
    expect(html).toContain("E-mail");
    expect(html).toContain("Relance de devis");
    expect(html).toContain("10 novembre 2026");
    expect(html).toContain(`data-testid="crm-relance-state-${RELANCE}"`);
    expect(html).toContain("Programmée");
  });

  it("rend un état INCOHÉRENT avec les dates, tel que la route l'a envoyé (l'écran ne recompte pas)", () => {
    // `due_on` est dans le futur ET l'état servi dit « en retard » : le serveur a rendu ça, l'écran
    // l'affiche. Le recomposer localement ferait disparaître la panne derrière un libellé crédible.
    const incoherente = rendu(vue({ dueState: "overdue" }));
    expect(incoherente).toContain("En retard");
    expect(incoherente).not.toContain("Programmée");

    // Une date que la base n'aurait jamais laissée écrire se NOMME, elle ne se reclasse pas et ne se
    // corrige pas : `formatIsoDateFr` rend la chaîne telle quelle.
    const invalide = rendu(vue({ dueOn: "2026-02-30", dueState: "invalid" }));
    expect(invalide).toContain("Date invalide");
    expect(invalide).toContain("2026-02-30");
  });

  it("propose la clôture par un résultat sur une ligne ouverte, et la refuse sur une ligne close", () => {
    const ouverte = rendu(vue());
    expect(ouverte).toContain(`data-testid="crm-relance-close-${RELANCE}"`);
    expect(ouverte).toContain("Clore par…");
    for (const resultat of ["Réponse reçue", "Sans réponse", "Refus exprimé", "Report convenu", "Injoignable"]) {
      expect(ouverte).toContain(resultat);
    }
    expect((ouverte.match(/<option/g) ?? []).length).toBe(6); // « Clore par… » + les cinq résultats

    const close = rendu(vue({ result: "no_answer", completedOn: "2026-11-11", dueState: "done" }));
    expect(close).not.toContain(`data-testid="crm-relance-close-`); // un geste clos ne se re-clôture pas
    expect(close).toContain("Faite");
    expect(close).toContain("Sans réponse");
    expect(close).toContain("11 novembre 2026");
  });
});

describe("CrmRelances — le bloc monté sur la fiche d'affaire", () => {
  const requetesMontage = stubFetch({
    ok: true,
    data: { followups: [], count: 0, limit: CRM_FETCH_LIMIT, truncated: false },
  });
  const html = renderToString(
    createElement(CrmRelances, { dealId: AFFAIRE, dealTitle: "Refonte", stage: "relance_1" }),
  )
    .replace(/<!-- -->/g, "")
    // TRUVÉ AU PREMIER JOUER : `renderToString` échappe l'apostrophe typographique du libellé
    // « Relance d'attente » en `&#x27;`. La décodette porte sur le **seul** texte comparé — elle
    // n'affaiblit aucune assertion : les trois modèles sont bien demandés les trois.
    .replace(/&#x27;/g, "'");

  it("donne de quoi programmer — deux canaux, trois modèles, un jour, un intitulé — et AUCUN envoi", () => {
    expect(html).toContain('data-testid="crm-relances-sheet"');
    expect(html).toContain('data-testid="crm-relances-form"');
    expect(html).toContain('data-testid="crm-relances-schedule"');
    expect(html).toContain("Programmer");
    expect(html).toContain("Chargement des relances…"); // la file n'est pas encore relue

    for (const canal of ["E-mail", "Appel"]) expect(html).toContain(canal);
    for (const modele of ["Relance de devis", "Relance d'attente", "Relance finale"]) expect(html).toContain(modele);

    // La surface est bornée : rien ici n'envoie, rien ici ne s'exécute.
    expect(html).not.toMatch(/Envoyer|Exécuter|Relancer maintenant|mailto:/);
    expect(html).toMatch(/Programmer n.{0,10}envoie rien/);
    expect(html).toContain("voie e-mail gouvernée");

    // LIMITE : `renderToString` ne joue pas les effets, donc aucune requête ne part au montage.
    expect(requetesMontage).toHaveLength(0);
  });

  it("propose le modèle LU du tableau du moteur et dit l'étape relue, sans la recomposer", () => {
    expect(modelePropose("relance_1")).toBe("relance_devis");
    expect(modelePropose("relance_2")).toBe("relance_attente");
    expect(modelePropose("relance_3")).toBe("relance_finale");
    expect(modelePropose("proposal")).toBeNull();
    expect(modelePropose("pas_une_étape")).toBeNull();

    expect(html).toContain("étape relue du serveur : Relance 1");
    expect(html).toContain("modèle proposé : Relance de devis");
  });
});

describe("listCrmFollowups — la demande fabriquée par le client", () => {
  it("porte l'affaire et la borne, jamais le tenant ni un « aujourd'hui »", async () => {
    const requetes = stubFetch({
      ok: true,
      data: { followups: [vue()], count: 1, limit: CRM_FETCH_LIMIT, truncated: false },
    });
    const lue = await listCrmFollowups(AFFAIRE, { openOnly: true });
    const url = requetes[0]?.url ?? "";

    expect(url).toContain("/api/crm/followups");
    expect(url).toContain(`dealId=${AFFAIRE}`);
    expect(url).toContain("openOnly=true");
    expect(url).toContain(`limit=${CRM_FETCH_LIMIT}`);
    // Un tenant ou un « aujourd'hui » envoyés par le navigateur seraient des faits inventés.
    expect(url).not.toMatch(/tenantId|asOf|today/i);
    expect(lue.items).toHaveLength(1);
    expect(lue.items[0]?.dueState).toBe("scheduled");
  });

  it("refuse une ligne sans état dérivé lisible plutôt que d'afficher une case vide", async () => {
    const sansEtat = { ...vue() } as Record<string, unknown>;
    delete sansEtat.dueState;
    stubFetch({ ok: true, data: { followups: [sansEtat], count: 1, limit: CRM_FETCH_LIMIT, truncated: false } });
    await expect(listCrmFollowups(AFFAIRE)).rejects.toBeInstanceOf(CrmClientError);

    stubFetch({
      ok: true,
      data: { followups: [{ ...vue(), dueState: "en_attente" }], count: 1, limit: CRM_FETCH_LIMIT, truncated: false },
    });
    await expect(listCrmFollowups(AFFAIRE)).rejects.toBeInstanceOf(CrmClientError);
  });
});
