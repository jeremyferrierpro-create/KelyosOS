import { describe, expect, it } from "vitest";

/** specs/070 T025 — gabarit PDF pur (sans navigateur). */
import { briefingToMarkdown, renderBriefingPdfHtml } from "./pdf";
import type { BriefingRecord } from "./types";

const REC: BriefingRecord = {
  id: "b1", kind: "briefing", localDate: "2026-02-01", trigger: "auto",
  version: 1, status: "ready", spoken: "Bonjour Jérémy, 3 mails importants.",
  facts: {}, model: "converse",
  sections: [
    { key: "courrier", title: "Courrier", text: "Mail Dupont en attente.", ok: true },
    { key: "journee", title: "Journée", text: "", ok: false, error: "agenda down" },
  ],
  sources: [
    { key: "mails", label: "Boîte mail", ok: true },
    { key: "agenda", label: "Agenda", ok: false, error: "HTTP 503" },
  ],
  createdAt: "2026-02-01T08:00:00.000Z",
};

describe("briefingToMarkdown", () => {
  it("rend sections + rapport des sources, échec nommé", () => {
    const md = briefingToMarkdown(REC);
    expect(md).toContain("Briefing du matin — 2026-02-01");
    expect(md).toContain("Mail Dupont en attente.");
    expect(md).toContain("Section indisponible");
    expect(md).toContain("Agenda");
    expect(md).toContain("indisponible (HTTP 503)");
  });
});

describe("renderBriefingPdfHtml", () => {
  it("produit un HTML complet échapper-safe", () => {
    const html = renderBriefingPdfHtml({
      ...REC,
      sections: [{ key: "x", title: "X", text: "<script>alert(1)</script>", ok: true }],
    });
    expect(html).toContain("<!doctype html>");
    expect(html).not.toContain("<script>alert(1)</script>");
    expect(html).toContain("&lt;script&gt;");
  });
});
