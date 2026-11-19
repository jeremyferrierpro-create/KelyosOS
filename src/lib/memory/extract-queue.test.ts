import { describe, expect, it } from "vitest";
import {
  enqueueExtraction,
  dequeueExtraction,
  getExtractionStats,
  resetExtractionQueueForTests,
  ExtractionOutputSchema,
} from "./extract-queue";

const job = (i: number) => ({
  tenantId: "t1",
  principalId: "p1",
  userText: `question ${i}`,
  assistantText: `réponse ${i}`,
  external: false,
  enqueuedAt: i,
});

describe("extract-queue (specs/068 FR-001)", () => {
  it("enqueue/dequeue FIFO + compteurs", () => {
    resetExtractionQueueForTests();
    expect(enqueueExtraction(job(1))).toBe(true);
    expect(enqueueExtraction(job(2))).toBe(true);
    const a = dequeueExtraction();
    const b = dequeueExtraction();
    expect(a?.userText).toBe("question 1");
    expect(b?.userText).toBe("question 2");
    const s = getExtractionStats();
    expect(s.enqueued).toBe(2);
    expect(s.processed).toBe(2);
    expect(s.pending).toBe(0);
  });

  it("file bornée : au-delà de 256 → drop compté, jamais de blocage", () => {
    resetExtractionQueueForTests();
    for (let i = 0; i < 300; i++) enqueueExtraction(job(i));
    expect(getExtractionStats().enqueued).toBe(256);
    expect(getExtractionStats().dropped).toBe(44);
    expect(getExtractionStats().pending).toBe(256);
  });
});

describe("ExtractionOutputSchema (candidats stricts)", () => {
  it("accepte ≤3 faits avec catégorie fermée", () => {
    const r = ExtractionOutputSchema.safeParse({
      facts: [
        { fact: "Le projet principal est Kelyos", category: "projet" },
        { fact: "Préfère les réponses courtes", category: "preference" },
      ],
    });
    expect(r.success).toBe(true);
  });

  it("rejette catégorie inconnue, fait trop long, >3 faits, JSON vide", () => {
    expect(ExtractionOutputSchema.safeParse({ facts: [{ fact: "x", category: "hack" }] }).success).toBe(false);
    expect(ExtractionOutputSchema.safeParse({ facts: [{ fact: "y".repeat(201), category: "fait" }] }).success).toBe(false);
    expect(
      ExtractionOutputSchema.safeParse({
        facts: [1, 2, 3, 4].map((i) => ({ fact: `fait ${i} ok`, category: "fait" })),
      }).success,
    ).toBe(false);
    expect(ExtractionOutputSchema.safeParse({ facts: [] }).success).toBe(true);
    expect(ExtractionOutputSchema.safeParse({}).success).toBe(false);
  });
});
