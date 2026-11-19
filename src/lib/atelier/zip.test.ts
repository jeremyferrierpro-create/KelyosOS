import { describe, expect, it } from "vitest";

import { buildZipStore, crc32 } from "./zip";

describe("zip store-only (T038)", () => {
  it("crc32 connu : '123456789' → 0xCBF43926", () => {
    expect(crc32(Buffer.from("123456789", "utf8"))).toBe(0xcbf43926);
  });

  it("produit un ZIP lisible : signatures + EOCD + nom d'entrée", () => {
    const zip = buildZipStore(
      [
        { path: "docs/cdc.md", content: "# CDC\n\nContenu." },
        { path: "code/src/app/page.tsx", content: "export default function Page() { return null; }" },
      ],
      new Date("2026-01-01T00:00:00Z"),
    );
    // En-tête local, central et EOCD présents.
    expect(zip.readUInt32LE(0)).toBe(0x04034b50);
    expect(zip.includes(Buffer.from("docs/cdc.md", "utf8"))).toBe(true);
    expect(zip.includes(Buffer.from("code/src/app/page.tsx", "utf8"))).toBe(true);
    // EOCD en fin de fichier, 2 entrées.
    expect(zip.readUInt32LE(zip.length - 22)).toBe(0x06054b50);
    expect(zip.readUInt16LE(zip.length - 12)).toBe(2);
  });

  it("rejette les chemins de traversal", () => {
    for (const bad of ["../etc/passwd", "docs/../../x", "/abs", "a\\b", "C:/win"]) {
      expect(() => buildZipStore([{ path: bad, content: "x" }])).toThrow(/invalide/);
    }
  });
});
