/**
 * Feature 030 (C-109 / P073) **T018** — contrat HTTP de la voie RÉELLE `GET /api/atelier/reverse-schema`.
 *
 * Patron : `src/app/api/artifacts/route.test.ts` (015) relu sur sa forme avant copiage — session obligatoire,
 * portée décidée en base, **jamais** le tenant lu depuis la requête, enveloppe gouvernée. Ce qui s'ajoute ici :
 * la voie est en **lecture seule structurelle**, donc les tests portent sur ce qu'elle ne peut pas faire
 * (écrire, dumper des données, distinguer une table absente, laisser sortir une erreur brute).
 *
 * `lireSchemaPublic` est mockée : la suite unitaire tourne **sans** base (`plan.md` § 6, G3). La relecture live
 * du catalogue est jouée en T024/T025, pas ici.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";
import * as voie from "./route";
import { GET } from "./route";
import { resolveAuth } from "@/lib/kernel/auth";
import { KernelError } from "@/lib/kernel/errors";
import { SCOPE } from "@/lib/kernel/types";
import { lireSchemaPublic } from "@/lib/atelier/schema/reverse";
import type { AuthContext } from "@/lib/kernel/types";
import type { SchemaLu } from "@/lib/atelier/schema/reverse";

vi.mock("@/lib/kernel/auth", async (orig) => {
  const actual = (await orig()) as unknown as Record<string, unknown>;
  return { ...actual, resolveAuth: vi.fn() };
});
vi.mock("@/lib/kernel/store", () => ({ defaultStore: () => ({}) }));
vi.mock("@/lib/atelier/schema/reverse", async (orig) => {
  const actual = (await orig()) as unknown as Record<string, unknown>;
  return { ...actual, lireSchemaPublic: vi.fn() };
});

const resolveAuthMock = vi.mocked(resolveAuth);
const lireMock = vi.mocked(lireSchemaPublic);

const TENANT = "tA";

function makeAuth(scopes: string[]): AuthContext {
  const now = new Date().toISOString();
  return {
    tenant: { id: TENANT, slug: "espace-reel", name: "Espace réel", isDemo: false, createdAt: now },
    principal: { id: "pA", tenantId: TENANT, label: "op", kind: "human", scopes },
    session: { id: "s1", principalId: "pA", tenantId: TENANT, tokenHash: "h", createdAt: now, expiresAt: null, revokedAt: null },
  };
}

function req(search = ""): NextRequest {
  return new NextRequest(`http://localhost/api/atelier/reverse-schema${search}`, { method: "GET", headers: { host: "localhost" } });
}

const CATALOGUE: SchemaLu = {
  tables: ["client", "devis"],
  colonnes: [
    { table: "client", nom: "id", dataType: "uuid", nullable: false },
    { table: "client", nom: "raison_sociale", dataType: "text", nullable: false },
    { table: "devis", nom: "id", dataType: "uuid", nullable: false },
    { table: "devis", nom: "client_id", dataType: "uuid", nullable: false },
  ],
  clesPrimaires: { client: ["id"], devis: ["id"] },
  clesEtrangeres: [{ contrainte: "devis_client_fk", table: "devis", colonne: "client_id", tableCible: "client", colonneCible: "id" }],
};

beforeEach(() => {
  resolveAuthMock.mockReset();
  lireMock.mockReset();
});

describe("GET /api/atelier/reverse-schema", () => {
  it("sans session → 401, et aucune lecture de catalogue n'est tentée", async () => {
    resolveAuthMock.mockRejectedValue(KernelError.unauthorized());
    const res = await GET(req());
    expect(res.status).toBe(401);
    expect(lireMock).not.toHaveBeenCalled();
  });

  it("sans portée project:read → 403 nommé, aucune lecture tentée", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.missionRead]));
    const res = await GET(req());
    expect(res.status).toBe(403);
    const json = await res.json();
    expect(json.error.code).toBe("forbidden");
    expect(lireMock).not.toHaveBeenCalled();
  });

  it("nominal : projection assainie — des noms, des compteurs, du texte et le **modèle**, aucune valeur de ligne", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.projectRead]));
    lireMock.mockResolvedValue(CATALOGUE);
    const res = await GET(req());
    expect(res.status).toBe(200);
    const d = (await res.json()).data;
    expect(d.tables).toBe(2);
    expect(d.nomsTables).toEqual(["client", "devis"]);
    expect(d.colonnes).toBe(4);
    expect(d.clesEtrangeres).toBe(1);
    expect(d.cardinalites).toEqual({ "1-N": 1 });
    expect(d.violations).toBe(0);
    expect(d.lectureSeule).toBe(true);
    expect(d.source).toContain("erDiagram");
    expect(JSON.stringify(d)).not.toContain("motdepasse");
    // T021 : l'écran a besoin du **modèle** pour projeter MCD, MLD et le DDL. La projection reste de la
    // structure — noms, types, clefs, cardinalités — et le test le juge sur le contenu, pas sur l'intention.
    expect(d.modele.entites.map((e: { nom: string }) => e.nom)).toEqual(["client", "devis"]);
    // Le nom de la relation est celui de la **contrainte** relue en base : c'est un identifiant de
    // structure, pas une valeur de ligne. Mesure T021 — la garde dit ce que le modèle porte vraiment.
    expect(d.modele.relations).toEqual([
      { de: "client", vers: "devis", nom: "devis_client_fk", cardinalite: "1-N" },
    ]);
    expect(d.modele.entites[1].attributs.map((a: { nom: string }) => a.nom)).toEqual(["id", "client_id"]);
    expect(JSON.stringify(d.modele)).not.toContain("SELECT");
    expect(JSON.stringify(d.modele)).not.toContain("insert");
  });

  it("la source est horodatée par la voie, pas par le moteur : le rendu reste sans horloge", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.projectRead]));
    lireMock.mockResolvedValue(CATALOGUE);
    const d = (await (await GET(req())).json()).data;
    expect(new Date(d.horodatage).toISOString()).toBe(d.horodatage);
    expect(d.source.split("\n")[0]).toContain(`relu le ${d.horodatage}`);
  });

  it("timeout de la lecture → 504 du noyau, et rien d'autre n'est rendu", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.projectRead]));
    lireMock.mockRejectedValue(KernelError.timeout());
    const res = await GET(req());
    expect(res.status).toBe(504);
    expect((await res.json()).error.code).toBe("timeout");
  });

  it("base non configurée → 503 générique, sans la chaîne de connexion", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.projectRead]));
    lireMock.mockRejectedValue(new Error("DATABASE_URL non configuré — la lecture du schéma est indisponible"));
    const res = await GET(req());
    expect(res.status).toBe(503);
    const corps = JSON.stringify(await res.json());
    expect(corps).not.toContain("DATABASE_URL");
    expect(corps).not.toContain("postgres");
  });

  it("échec du pilote → 503, et le message brut ne sort pas", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.projectRead]));
    lireMock.mockRejectedValue(new Error("connection terminated: FATAL 28P01 password authentication failed for user \"kelyos\""));
    const res = await GET(req());
    expect(res.status).toBe(503);
    const corps = JSON.stringify(await res.json());
    expect(corps).not.toContain("28P01");
    expect(corps).not.toContain("kelyos");
  });

  it("liste de tables : le filtre est transmis tel quel, et son compte est rendu", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.projectRead]));
    lireMock.mockResolvedValue({ ...CATALOGUE, tables: ["client"], colonnes: CATALOGUE.colonnes.slice(0, 2), clesPrimaires: { client: ["id"] }, clesEtrangeres: [] });
    const res = await GET(req("?tables=client,devis"));
    expect(res.status).toBe(200);
    expect(lireMock.mock.calls[0]![0]).toEqual(["client", "devis"]);
    const d = (await res.json()).data;
    expect(d.demandees).toBe(2);
    expect(d.tables).toBe(1);
  });

  it("anti-énumération : la réponse rend l'intersection, jamais « ce nom existe / ce nom n'existe pas »", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.projectRead]));
    lireMock.mockResolvedValue({ ...CATALOGUE, tables: ["client"], colonnes: CATALOGUE.colonnes.slice(0, 2), clesPrimaires: { client: ["id"] }, clesEtrangeres: [] });
    const d = (await (await GET(req("?tables=client,table_que_personne_ne_conait"))).json()).data;
    const corps = JSON.stringify(d);
    expect(d.tables).toBe(1);
    expect(d.demandees).toBe(2);
    expect(corps).not.toContain("table_que_personne_ne_conait");
    expect(corps).not.toMatch(/introuvable|not_found|absente/i);
  });

  it("nom de table hors format → 400 avant toute interrogation de la base", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.projectRead]));
    for (const brut of ["?tables=Client", "?tables=ma%20table", "?tables=%2A", "?tables=1client"]) {
      const res = await GET(req(brut));
      expect(res.status, brut).toBe(400);
    }
    expect(lireMock).not.toHaveBeenCalled();
  });

  it("plus de tables que le plafond → 400, pas une requête démesurée", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.projectRead]));
    const beaucoup = Array.from({ length: 61 }, (_, i) => `t_${i}`).join(",");
    const res = await GET(req(`?tables=${beaucoup}`));
    expect(res.status).toBe(400);
    expect(lireMock).not.toHaveBeenCalled();
  });

  it("modèle invalide relu en base : la voie le dit par un compte, sans bloquer la relecture", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.projectRead]));
    lireMock.mockResolvedValue({
      tables: ["journal"],
      colonnes: [{ table: "journal", nom: "message", dataType: "text", nullable: false }],
      clesPrimaires: {},
      clesEtrangeres: [],
    });
    const d = (await (await GET(req())).json()).data;
    expect(d.violations).toBeGreaterThan(0);
    expect(d.source).toContain("erDiagram");
  });

  it("la voie n'existe qu'en GET : aucune méthode d'écriture n'est exportée", async () => {
    const exportsDeLaVoie = Object.keys(voie).sort();
    expect(exportsDeLaVoie).toEqual(["GET", "dynamic", "runtime"]);
    for (const methode of ["POST", "PUT", "PATCH", "DELETE"] as const) {
      expect((voie as Record<string, unknown>)[methode], methode).toBeUndefined();
    }
  });
});
