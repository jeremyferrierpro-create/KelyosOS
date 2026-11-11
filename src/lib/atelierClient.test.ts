/**
 * specs/030 (C-109 / P073) **T021** — le client GOUVERNÉ de l'atelier, seule porte de l'écran vers
 * `/api/atelier/reverse-schema` (et, par `persistenceClient`, vers `/api/artifacts`).
 *
 * Même discipline que `crmClient` / `persistenceClient`, relue avant copiage : same-origin, cookie
 * HttpOnly porté par le navigateur, **aucun** bearer manipulé, **aucun** `tenantId` envoyé. Et
 * surtout : **un refus lève**, il ne rend pas une liste vide. Un `[]` silencieux sur une session
 * expirée ferait croire à l'opérateur que sa base n'a **aucune table** — c'est-à-dire un mensonge
 * d'écran, et précisément le défaut que la feature 016 a fait exister ce module.
 *
 * La projection est **décrite champ à champ**, pas recopiée depuis `unknown` : un `modele` absent ou
 * mal formé doit rougir ici, parce que l'onglet schéma, lui, n'a aucun moyen de deviner qu'il
 * affiche du vide au lieu d'une relecture.
 *
 * ROUGE **JOUÉE** : `log/v9-atelier-ecran-rouge.log` — le module `atelierClient.ts` n'existait pas.
 * Verte : `log/v9-atelier-ecran-vert.log`.
 */
import { afterEach, describe, expect, it, vi } from "vitest";

import { AtelierClientError, lireRelectureSchema } from "./atelierClient";

const ENVELOPPE = {
  horodatage: "2026-11-04T10:00:00.000Z",
  tables: 2,
  demandees: null,
  colonnes: 6,
  clesEtrangeres: 1,
  cardinalites: { "1-N": 1 },
  violations: 0,
  source: "erDiagram\nCLIENT ||--o{ DEVIS : signe\n",
  nomsTables: ["client", "devis"],
  modele: {
    nom: "schéma lu",
    entites: [
      {
        nom: "client",
        note: null,
        attributs: [
          { nom: "id", type: "uuid", obligatoire: true, identifiant: true, cle: null, commentaire: null },
        ],
      },
      {
        nom: "devis",
        note: null,
        attributs: [
          { nom: "id", type: "uuid", obligatoire: true, identifiant: true, cle: null, commentaire: null },
          {
            nom: "client_id",
            type: "uuid",
            obligatoire: true,
            identifiant: false,
            cle: { entite: "client", attribut: "id" },
            commentaire: null,
          },
        ],
      },
    ],
    relations: [{ de: "client", vers: "devis", nom: "signe", cardinalite: "1-N" }],
  },
  lectureSeule: true,
};

function stubFetch(init: { status?: number; body?: unknown; throws?: boolean }) {
  const fn = vi.fn(async (url: string, options?: RequestInit) => {
    if (init.throws) throw new TypeError("fetch failed");
    // Trépied : la voie de relecture est en lecture **seule** et ne dit rien du tenant. Si l'un de ces
    // deux engagements était rompu par l'écran ou le client, ce stub le dit à la ligne même de l'appel.
    if ((options?.method ?? "GET") !== "GET") throw new Error(`méthode d'écriture sur ${url}`);
    if (options?.body !== undefined) throw new Error(`corps envoyé sur une voie en lecture : ${url}`);
    if (/[?&]tenant/i.test(url)) throw new Error(`tenant transmis depuis l'écran : ${url}`);
    const body = JSON.stringify(init.body ?? null);
    return new Response(body, {
      status: init.status ?? 200,
      headers: { "content-type": "application/json" },
    });
  });
  vi.stubGlobal("fetch", fn);
  return fn;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("030 T021 — atelierClient : l'URL, et rien d'autre que la porte gouvernée", () => {
  it("aucun filtre = la voie nue ; le filtre est une liste de noms, jamais un tenant", async () => {
    const sansFiltre = stubFetch({ body: { ok: true, data: ENVELOPPE, correlationId: "c1" } });
    await lireRelectureSchema();
    expect(String(sansFiltre.mock.calls[0]![0])).toBe("/api/atelier/reverse-schema");

    const avecFiltre = stubFetch({ body: { ok: true, data: ENVELOPPE, correlationId: "c2" } });
    await lireRelectureSchema(["client", "devis"]);
    expect(String(avecFiltre.mock.calls[0]![0])).toBe("/api/atelier/reverse-schema?tables=client%2Cdevis");

    for (const mock of [sansFiltre, avecFiltre]) {
      const opts = mock.mock.calls[0]![1] as RequestInit;
      expect(opts.credentials).toBe("same-origin");
      expect(opts.method ?? "GET").toBe("GET");
      expect(opts.body ?? undefined).toBeUndefined();
      const headers = new Headers(opts.headers as HeadersInit | undefined);
      expect(headers.get("authorization")).toBeNull();
    }
  });

  it("décode la projection champ à champ, y compris le modèle qui alimente MCD, MLD et le DDL", async () => {
    stubFetch({ body: { ok: true, data: ENVELOPPE, correlationId: "c3" } });
    const relue = await lireRelectureSchema();
    expect(relue.horodatage).toBe(ENVELOPPE.horodatage);
    expect(relue.tables).toBe(2);
    expect(relue.demandees).toBeNull();
    expect(relue.colonnes).toBe(6);
    expect(relue.clesEtrangeres).toBe(1);
    expect(relue.cardinalites).toEqual({ "1-N": 1 });
    expect(relue.violations).toBe(0);
    expect(relue.source).toContain("erDiagram");
    expect(relue.nomsTables).toEqual(["client", "devis"]);
    expect(relue.lectureSeule).toBe(true);
    expect(relue.modele.entites.map((e) => e.nom)).toEqual(["client", "devis"]);
    expect(relue.modele.relations).toHaveLength(1);
    expect(relue.modele.entites[1]!.attributs[1]!.cle).toEqual({ entite: "client", attribut: "id" });
  });

  it("une projection sans modèle est une réponse **illisible**, pas un modèle vide", async () => {
    const sansModele: Record<string, unknown> = { ...ENVELOPPE };
    delete sansModele.modele;
    stubFetch({ body: { ok: true, data: sansModele, correlationId: "c4" } });
    await expect(lireRelectureSchema()).rejects.toMatchObject({
      name: "AtelierClientError",
      code: "invalid_response",
    });

    stubFetch({ body: { ok: true, data: { ...ENVELOPPE, modele: { nom: "x" } }, correlationId: "c5" } });
    await expect(lireRelectureSchema()).rejects.toBeInstanceOf(AtelierClientError);
  });

  it("une cardinalité que le moteur ne sait pas dessiner est illisible, pas convertie", async () => {
    // Le porteur de la liste fermée est `CARDINALITES` côté moteur : « N-N » est une chaîne parfaitement
    // formée qui n'a aucun dessin — l'accueillir rendrait un onglet schéma qui promet ce qu'il ne peut pas rendre.
    const porteRelation: Record<string, unknown> = { ...ENVELOPPE };
    porteRelation.modele = {
      ...(ENVELOPPE.modele as unknown as Record<string, unknown>),
      relations: [{ de: "client", vers: "devis", nom: "lie", cardinalite: "N-N" }],
    };
    stubFetch({ body: { ok: true, data: porteRelation, correlationId: "c8" } });
    await expect(lireRelectureSchema()).rejects.toMatchObject({ code: "invalid_response" });
  });
});

describe("030 T021 — atelierClient : un refus n'est jamais un vide", () => {
  it("un 403 lève le code du serveur avec son message et sa corrélation", async () => {
    stubFetch({
      status: 403,
      body: { ok: false, error: { code: "forbidden", message: "Portée insuffisante." }, correlationId: "c6" },
    });
    const err = await lireRelectureSchema().catch((e) => e);
    expect(err).toBeInstanceOf(AtelierClientError);
    expect(err.code).toBe("forbidden");
    expect(err.status).toBe(403);
    expect(err.message).toContain("Portée insuffisante.");
    expect(err.correlationId).toBe("c6");
  });

  it("une panne réseau est nommée comme telle, et ne rend pas « aucune table »", async () => {
    stubFetch({ throws: true });
    const err = await lireRelectureSchema().catch((e) => e);
    expect(err).toBeInstanceOf(AtelierClientError);
    expect(err.code).toBe("network");
    expect(err.status).toBe(0);
  });
});
