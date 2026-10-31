/**
 * Feature 020 (P055) — T015 : rendu du journal persisté (module PUR).
 *
 * Verrouille FR-003 (journal affiché avec le résultat, lu — jamais reconstitué),
 * FR-006 (aucun type d'événement serveur amputé silencieusement), FR-014 (déterminisme).
 */
import { describe, expect, it } from "vitest";
import { EVENT_LABELS, formatClock, journalAwaitsDecision, measuredDurationMs, renderJournal, type JournalEventLike } from "./journal";

const ev = (type: string, over: Partial<JournalEventLike> = {}): JournalEventLike => ({
  type,
  at: "2026-10-29T10:00:01.000Z",
  fromState: null,
  toState: "running",
  ...over,
});

const source = {
  missionId: "m-42",
  correlationId: "c-42",
  state: "completed",
  createdAt: "2026-10-29T10:00:00.000Z",
  finishedAt: "2026-10-29T10:00:02.500Z",
};

describe("devtools/journal — rendu des événements relus", () => {
  it("rend l'en-tête avec la mission et la corrélation lues", () => {
    const lines = renderJournal(source, [ev("created", { toState: "queued" }), ev("started", { fromState: "queued" })]);
    expect(lines[0]).toBe("journal · mission m-42");
    expect(lines[1]).toContain("c-42");
    expect(lines[1]).toContain("état lu : completed");
  });

  it("couvre TOUT le vocabulaire serveur, y compris les trois événements d'approbation", () => {
    for (const t of ["created", "started", "cancelled", "completed", "failed", "approval_required", "approved", "denied"]) {
      expect(EVENT_LABELS[t], t).toBeTypeOf("string");
    }
    expect(EVENT_LABELS.approval_required).toContain("ta décision");
  });

  it("un journal servi DU PLUS RÉCENT AU PLUS ANCIEN est rendu en ordre chronologique", () => {
    // Mesure preuve live feature 020 (T-B) : `listEvents` trie en `desc(at)`. Un shell qui
    // rendrait « l'ordre servi » inverserait le récit d'une exécution — le tri se fait donc
    // sur les horodatages LUS, et ce test verrouille la correction (jamais relâchée).
    const served = [
      ev("completed", { at: "2026-10-29T10:00:03.000Z", fromState: "running", toState: "completed" }),
      ev("approval_required", { at: "2026-10-29T10:00:02.000Z", fromState: "queued", toState: "awaiting_approval" }),
      ev("created", { at: "2026-10-29T10:00:01.000Z", toState: "queued" }),
    ];
    const lines = renderJournal(source, served);
    const labels = lines
      .filter((l) => /^ {2}\d{2}:\d{2}:\d{2}  \S/.test(l))
      .map((l) => (l.includes("mission créée") ? "created" : l.includes("ta décision") ? "approval_required" : "completed"));
    expect(labels).toEqual(["created", "approval_required", "completed"]);
    // Stabilité : à horodatage égal, l'ordre servi est conservé (aucun tri instable).
    const same = [
      ev("started", { at: "2026-10-29T10:00:01.000Z", fromState: "queued", toState: "running" }),
      ev("created", { at: "2026-10-29T10:00:01.000Z", toState: "queued" }),
    ];
    const stable = renderJournal(source, same).filter((l) => /^ {2}\d{2}:\d{2}:\d{2}  \S/.test(l));
    expect(stable[0]).toContain("exécution démarrée");
    expect(stable[1]).toContain("mission créée");
  });

  it("un horodatage illisible est repoussé en fin de journal, jamais placée au hasard", () => {
    const lines = renderJournal(source, [
      ev("completed", { at: "pas-une-date", fromState: "running", toState: "completed" }),
      ev("created", { at: "2026-10-29T09:59:59.000Z", toState: "queued" }),
    ]);
    const rows = lines.filter((l) => /^\s/.test(l) && !l.includes("durée mesurée") && !l.includes("aucun événement"));
    expect(rows[0]).toContain("mission créée");
    expect(rows[1]).toContain("--:--:--");
  });

  it("un type inconnu est rendu AVEC son type brut, jamais supprimé", () => {
    const lines = renderJournal(source, [ev("repartition_demarrée", { toState: "running" })]);
    expect(lines.some((l) => l.includes("libellé inconnu"))).toBe(true);
    expect(lines.some((l) => l.includes("repartition_demarrée"))).toBe(true);
  });

  it("une chaîne complète `queued → awaiting_approval` est lisible telle quelle", () => {
    const lines = renderJournal(
      { ...source, state: "awaiting_approval", finishedAt: null },
      [
        ev("created", { toState: "queued" }),
        ev("started", { fromState: "queued", toState: "running" }),
        ev("approval_required", { fromState: "queued", toState: "awaiting_approval" }),
      ],
    );
    expect(lines.some((l) => l.includes("queued → awaiting_approval"))).toBe(true);
    expect(lines.some((l) => l.includes("en attente de ta décision"))).toBe(true);
    // Mission non terminée : aucune durée inventée.
    expect(lines.at(-1)).toContain("non bornée");
  });

  it("un journal vide est dit vide — il n'est jamais reconstitué", () => {
    const lines = renderJournal(source, []);
    expect(lines.at(-1)).toContain("aucun événement persisté relu");
  });

  it("la durée mesurée provient des deux horodatages lus", () => {
    const lines = renderJournal(source, [ev("completed")]);
    expect(lines.at(-1)).toBe("  durée mesurée : 2500 ms");
  });

  it("journalAwaitsDecision ne se déclenche que sur la demande réelle", () => {
    expect(journalAwaitsDecision([ev("created"), ev("approval_required")])).toBe(true);
    expect(journalAwaitsDecision([ev("created"), ev("completed")])).toBe(false);
    expect(journalAwaitsDecision([])).toBe(false);
  });
});

describe("devtools/journal — horodatages", () => {
  it("formatClock produit HH:MM:SS et des tirets pour un horodatage illisible", () => {
    expect(formatClock("2026-10-29T10:00:01.000Z")).toMatch(/^\d{2}:\d{2}:\d{2}$/);
    expect(formatClock("pas-une-date")).toBe("--:--:--");
  });

  it("measuredDurationMs refuse d'inventer : null si un bord manque ou est illisible", () => {
    expect(measuredDurationMs("2026-10-29T10:00:00.000Z", "2026-10-29T10:00:01.000Z")).toBe(1000);
    expect(measuredDurationMs("2026-10-29T10:00:00.000Z", null)).toBeNull();
    expect(measuredDurationMs(null, "2026-10-29T10:00:00.000Z")).toBeNull();
    expect(measuredDurationMs("x", "2026-10-29T10:00:00.000Z")).toBeNull();
  });

  it("un horodatage final antérieur au départ ne devient jamais une durée négative", () => {
    expect(measuredDurationMs("2026-10-29T10:00:05.000Z", "2026-10-29T10:00:01.000Z")).toBe(0);
  });
});
