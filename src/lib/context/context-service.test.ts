/**
 * Feature 012 (#06) — tests de la couche FIDÈLE `context-service.ts`.
 *
 * Fidélité consommatrice (SC-003) : `resolveContext` **ne fait** que réappeler
 * `retrieve` (#22) et `recallMemories` (#05) — aucune SQL, aucun LLM, aucun autre
 * effet. On **mocke ces deux seams** pour observer les appels exacts, puis on laisse
 * l'assembleur **PUR réel** (`assembleContext`) fusionner/déduppliquer/fenêtrer.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { resolveContext } from "./context-service";
import { retrieve } from "@/lib/rag/retrieve";
import { recallMemories } from "@/lib/memory/memory-service";
import { KernelError } from "@/lib/kernel/errors";
import { CONTEXT_HEADER, CONTEXT_FOOTER } from "@/lib/rag/context";

vi.mock("@/lib/rag/retrieve", () => ({ retrieve: vi.fn() }));
vi.mock("@/lib/memory/memory-service", () => ({ recallMemories: vi.fn() }));

const retrieveMock = vi.mocked(retrieve);
const recallMock = vi.mocked(recallMemories);

beforeEach(() => {
  retrieveMock.mockReset();
  recallMock.mockReset();
});

describe("context-service — fidélité consommatrice (SC-003)", () => {
  it("réappelle BIEN retrieve (#22) ET recallMemories (#05), une fois chacun, tenant/query/k transpercés", async () => {
    retrieveMock.mockResolvedValue({ hits: [], empty: true });
    recallMock.mockResolvedValue({ entries: [], empty: true });
    await resolveContext({ tenantId: "tA", query: "matcha", maxItems: 7 });
    expect(retrieveMock).toHaveBeenCalledTimes(1);
    expect(recallMock).toHaveBeenCalledTimes(1);
    expect(retrieveMock.mock.calls[0][0]).toMatchObject({ tenantId: "tA", query: "matcha", k: 7 });
    expect(recallMock.mock.calls[0][0]).toMatchObject({ tenantId: "tA", query: "matcha", k: 7 });
  });

  it("requête vide → contexte vide HONNÊTE, AUCUN appel #22/#05 (rien d'inventé)", async () => {
    const out = await resolveContext({ tenantId: "tA", query: "   " });
    expect(out.empty).toBe(true);
    expect(out.contextBlock).toBe("");
    expect(out.fragments).toEqual([]);
    expect(retrieveMock).not.toHaveBeenCalled();
    expect(recallMock).not.toHaveBeenCalled();
  });

  it("tenant absent → invalidInput fail-closed, AUCUN appel aval", async () => {
    await expect(resolveContext({ tenantId: "", query: "q" })).rejects.toBeInstanceOf(KernelError);
    expect(retrieveMock).not.toHaveBeenCalled();
    expect(recallMock).not.toHaveBeenCalled();
  });

  it("query non-chaîne → invalidInput, AUCUN appel aval", async () => {
    await expect(
      resolveContext({ tenantId: "tA", query: 42 as unknown as string }),
    ).rejects.toBeInstanceOf(KernelError);
    expect(retrieveMock).not.toHaveBeenCalled();
  });
});

describe("context-service — filtre des VRAIS souvenirs (piège fail-soft #05)", () => {
  it("une entrée mémoire fail-soft (ref vide = document usuel) n'EST PAS retenue en origine mémoire", async () => {
    retrieveMock.mockResolvedValue({
      hits: [{ source: "manuel.pdf", documentId: "d1", chunkIndex: 0, text: "fragment doc", score: 0.4 }],
      empty: false,
    });
    recallMock.mockResolvedValue({
      entries: [
        // fail-soft #05 : le MÊME document usuel projeté en « note » ref vide → doit être écarté de la voie mémoire.
        { ref: "", kind: "note", tags: [], text: "fragment doc", score: 0.4, documentId: "d1", chunkIndex: 0 },
        // vrai souvenir (ref non vide) → retenu en origine mémoire.
        { ref: "abc123", kind: "preference", tags: ["boisson"], text: "préférence thé", score: 0.9, documentId: "m1", chunkIndex: 0 },
      ],
      empty: false,
    });
    const out = await resolveContext({ tenantId: "tA", query: "q", budgetTokens: 5000 });
    // d1 apparaît UNE seule fois (document via #22), m1 comme mémoire ; le ref:"" est filtré.
    const d1 = out.fragments.filter((f) => f.documentId === "d1");
    expect(d1).toHaveLength(1);
    expect(d1[0].origin).toBe("document");
    const m1 = out.fragments.find((f) => f.documentId === "m1");
    expect(m1).toMatchObject({ origin: "memory", kind: "preference" });
    // classement : meilleur score d'abord.
    expect(out.fragments[0].documentId).toBe("m1");
  });

  it("dédup : le même fragment physique (doc ET vrai souvenir) → une seule entrée, origine mémoire privilégiée", async () => {
    const sharedSrc = "kelyos-memory:v1|kind=fact|ref=zz|tags=y";
    retrieveMock.mockResolvedValue({
      hits: [{ source: sharedSrc, documentId: "k1", chunkIndex: 0, text: "t", score: 0.8 }],
      empty: false,
    });
    recallMock.mockResolvedValue({
      entries: [{ ref: "zz", kind: "fact", tags: ["y"], text: "t", score: 0.8, documentId: "k1", chunkIndex: 0 }],
      empty: false,
    });
    const out = await resolveContext({ tenantId: "tA", query: "q", budgetTokens: 5000 });
    expect(out.fragments).toHaveLength(1);
    expect(out.fragments[0]).toMatchObject({ origin: "memory", kind: "fact" });
  });

  it("aucune donnée des deux côtés → empty honnête, aucun bloc", async () => {
    retrieveMock.mockResolvedValue({ hits: [], empty: true });
    recallMock.mockResolvedValue({ entries: [], empty: true });
    const out = await resolveContext({ tenantId: "tA", query: "q" });
    expect(out.empty).toBe(true);
    expect(out.fragments).toEqual([]);
  });
});

describe("context-service — rendu subordonné + restriction d'origines (via assembleur réel)", () => {
  it("le contextBlock est encadré par les constantes #22 et trace l'origine", async () => {
    retrieveMock.mockResolvedValue({
      hits: [{ source: "a.txt", documentId: "d1", chunkIndex: 0, text: "donnée", score: 0.5 }],
      empty: false,
    });
    recallMock.mockResolvedValue({ entries: [], empty: true });
    const out = await resolveContext({ tenantId: "tA", query: "q", budgetTokens: 5000 });
    expect(out.contextBlock.startsWith(CONTEXT_HEADER)).toBe(true);
    expect(out.contextBlock.endsWith(CONTEXT_FOOTER)).toBe(true);
    expect(out.contextBlock).toContain("origin=document");
  });

  it("include=['document'] écarte la voie mémoire", async () => {
    retrieveMock.mockResolvedValue({
      hits: [{ source: "a.txt", documentId: "d1", chunkIndex: 0, text: "doc", score: 0.5 }],
      empty: false,
    });
    recallMock.mockResolvedValue({
      entries: [{ ref: "r", kind: "fact", tags: [], text: "mem", score: 0.9, documentId: "m1", chunkIndex: 0 }],
      empty: false,
    });
    const out = await resolveContext({ tenantId: "tA", query: "q", budgetTokens: 5000, include: ["document"] });
    expect(out.fragments.every((f) => f.origin === "document")).toBe(true);
    expect(out.fragments).toHaveLength(1);
  });
});
