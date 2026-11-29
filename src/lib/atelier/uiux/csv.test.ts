import { describe, expect, it } from "vitest";

import { parseCsv, loadDataset, MAX_CSV_ROWS } from "./csv";

describe("uiux/csv (spec 080)", () => {
  it("parseCsv : guillemets et virgules échappées", () => {
    const t = parseCsv('No,Keywords,Notes\n1,"Clean, simple, spacious","dit ""bonjour"""\n');
    expect(t.headers).toEqual(["No", "Keywords", "Notes"]);
    expect(t.rows[0].Keywords).toBe("Clean, simple, spacious");
    expect(t.rows[0].Notes).toBe('dit "bonjour"');
  });

  it("parseCsv : lignes vides ignorées, en-têtes trimés", () => {
    const t = parseCsv("A , B\n\n1 , 2\n   \n3,4\n");
    expect(t.headers).toEqual(["A", "B"]);
    expect(t.rows).toHaveLength(2);
  });

  it("parseCsv : borne maxRows", () => {
    const t = parseCsv("A\n" + "1\n".repeat(10), 3);
    expect(t.rows).toHaveLength(3);
    expect(MAX_CSV_ROWS).toBe(5_000);
  });

  it("loadDataset : lit un vrai CSV du skill ui-ux", () => {
    const t = loadDataset("styles");
    expect(t.headers.length).toBeGreaterThan(3);
    expect(t.rows.length).toBeGreaterThan(50);
  });

  it("loadDataset : nom hostile refusé", () => {
    expect(() => loadDataset("../etc/passwd")).toThrow(/invalide/);
  });
});
