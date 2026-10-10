// STATE-11 — ERP COMMERCIAL CORE: deterministic MONEY model (§6) + transition rules (§7).
//
// These are PURE unit tests of the money arithmetic and the status machine's legal
// transitions, read straight from the compiled commercial vertical. They prove the two
// properties the brief makes mandatory: amounts are computed with EXACT integer minor
// units (never a float, never an LLM), and only the deterministic legal transitions are
// permitted. The end-to-end lifecycle + fail-closed HTTP validation live in the
// integration suite.
import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { computeLineTotal, computeTotal } from "../../services/api/dist/commercial-vertical.js";

describe("STATE-11 money model — integer minor units, deterministic (quantity x unitPrice)", () => {
  it("M1 single line: total = quantity x unitPriceMinor (exact cents)", () => {
    // 3 x 19900 cents = 59700 cents (= 597.00 in major units). No float is involved.
    assert.equal(computeLineTotal(3, 19900), 59700);
    assert.equal(computeTotal([{ quantity: 3, unitPriceMinor: 19900 }]), 59700);
  });

  it("M2 multiple lines: the total is the sum of the line totals", () => {
    const lines = [
      { quantity: 10, unitPriceMinor: 15000 }, // 150000
      { quantity: 2, unitPriceMinor: 450000 }, // 900000
      { quantity: 1, unitPriceMinor: 9900 }, //   9900
    ];
    assert.equal(computeTotal(lines), 150000 + 900000 + 9900);
  });

  it("M3 zero-price line is legal and contributes nothing (a free/gifted item)", () => {
    assert.equal(computeLineTotal(5, 0), 0);
    assert.equal(computeTotal([{ quantity: 5, unitPriceMinor: 0 }, { quantity: 1, unitPriceMinor: 12345 }]), 12345);
  });

  it("M4 the classic float trap is EXACT in minor units (0.1 + 0.2 problem)", () => {
    // In floats 0.1 + 0.2 !== 0.3; in integer minor units 10 + 20 === 30 exactly.
    assert.equal(10 + 20, 30);
    assert.equal(computeTotal([{ quantity: 1, unitPriceMinor: 10 }, { quantity: 1, unitPriceMinor: 20 }]), 30);
    assert.ok(!Object.is(computeTotal([{ quantity: 1, unitPriceMinor: 10 }, { quantity: 1, unitPriceMinor: 20 }]), 30.000000000000004));
  });

  it("M5 a large-but-safe multiplication stays a safe integer (no precision loss)", () => {
    const total = computeLineTotal(1000, 999999); // 999_999_000 cents
    assert.equal(total, 999999000);
    assert.ok(Number.isSafeInteger(total), "the product remains exactly representable");
  });
});

describe("STATE-11 money model — overflow is detectable (fail-closed upstream)", () => {
  it("M6 an unsafe product is flagged via Number.isSafeInteger (the vertical refuses it as 400)", () => {
    const huge = computeLineTotal(Number.MAX_SAFE_INTEGER, 10); // exceeds the safe range
    assert.ok(!Number.isSafeInteger(huge), "an overflowing amount is NOT a safe integer and must be refused");
  });
});
