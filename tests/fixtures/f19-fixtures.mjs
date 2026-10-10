// FOUNDATION-19 test fixtures — minimal, deterministic, hand-built PDF bytes.
// Small synthetic documents ONLY (no proprietary or sensitive content, §19).
// Every builder is a pure function of its arguments: same arguments → byte-
// identical output, which is what makes the F19 determinism proofs possible.

import { deflateSync } from "node:zlib";

/** One BT..ET block per array entry; one line element per string entry. */
export function contentStream(blocks) {
  return blocks
    .map((lines) => {
      const body = lines
        .map((line, i) => (i === 0 ? `(${esc(line)}) Tj` : `T* (${esc(line)}) Tj`))
        .join(" ");
      return `BT /F1 12 Tf 72 720 Td ${body} ET`;
    })
    .join("\n");
}

function esc(s) {
  return s.replace(/([()\\])/g, "\\$1");
}

/**
 * Build a minimal but structurally honest PDF.
 * pages: array of { blocks: string[][], flate?: boolean }
 * info: optional { Title, Author, ... } written as literal strings.
 * kidOrder: optional array of page indices defining /Kids order (defaults 0..n-1)
 *           — used to prove page order follows /Kids, NOT object scan order.
 */
export function buildPdf({ pages, info, kidOrder, omitRoot = false, countOverride = null, corruptFlate = false }) {
  const objs = [];
  // 1 catalog, 2 pages node, then pages and their contents, optional info last.
  const pageNums = pages.map((_, i) => 3 + i);
  const contentIds = pageNums.map((p) => p + pages.length);
  const infoId = 3 + 2 * pages.length;

  objs.push([1, "<< /Type /Catalog /Pages 2 0 R >>"]);
  const kids = (kidOrder ?? pages.map((_, i) => i)).map((i) => `${pageNums[i]} 0 R`);
  const count = countOverride ?? pages.length;
  objs.push([2, `<< /Type /Pages /Count ${count} /Kids [ ${kids.join(" ")} ] >>`]);
  pages.forEach((page, i) => {
    objs.push([pageNums[i], `<< /Type /Page /Parent 2 0 R /Contents ${contentIds[i]} 0 R >>`]);
    let stream = contentStream(page.blocks);
    let dict = `<< /Length ${byteLen(stream)} >>`;
    if (page.flate) {
      const raw = deflateSync(Buffer.from(stream, "latin1"));
      stream = raw.toString("latin1");
      dict = `<< /Length ${raw.length} /Filter /FlateDecode >>`;
    }
    objs.push([contentIds[i], `${dict}\nstream\n${stream}\nendstream`]);
  });
  if (info) {
    const entries = Object.entries(info)
      .map(([k, v]) => `/${k} (${esc(v)})`)
      .join(" ");
    objs.push([infoId, `<< ${entries} >>`]);
  }

  let out = "%PDF-1.4\n";
  for (const [id, body] of objs) out += `${id} 0 obj\n${body}\nendobj\n`;
  const trailerKeys = [
    `/Size ${objs.length + 1}`,
    omitRoot ? "" : "/Root 1 0 R",
    info ? `/Info ${infoId} 0 R` : "",
  ].filter(Boolean);
  out += `trailer << ${trailerKeys.join(" ")} >>\n`;
  if (corruptFlate) {
    // a valid-looking header/trailer whose Flate stream payload is garbage
    out += "%%EOF\n";
    const first = out.indexOf("stream\n") + "stream\n".length;
    const last = out.indexOf("\nendstream", first);
    out = out.slice(0, first) + "\x00\x01\x02GARBAGE\x00" + out.slice(last);
  }
  out += "%%EOF";
  return Buffer.from(out, "latin1");
}

function byteLen(s) {
  return Buffer.from(s, "latin1").length;
}

// Ready-made page sets (each entry = one page, each block = one BT..ET span).
export const FIX_PAGE1 = [{ blocks: [["Hello KelyOS", "Second line"]] }];
export const FIX_MULTI = [
  { blocks: [["Page alpha one"]] },
  { blocks: [["Page beta one", "beta two"]] },
];
// Kids deliberately lists page 2 BEFORE page 1 (object order preserved).
export const FIX_MULTI_REVERSED_KIDS = { pages: FIX_MULTI, kidOrder: [1, 0] };
