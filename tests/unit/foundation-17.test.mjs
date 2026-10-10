// tests/unit/foundation-17.test.mjs
// FOUNDATION-17 — KelyOS IR + Validator Foundation.
// Deterministic, provider-free tests over the F17 contracts: identity,
// explicit schema versioning, coherence, provenance-by-contract, structured
// errors, purity (no network / no DB / no fs / no provider) and the single
// authority invariants. NO test here proves a real provider: mocks/synthetic
// data only (mission §19 — a mock is never infrastructure proof).
import test, { describe } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

import {
  validateIr,
  IR_VALIDATOR_VERSION,
  IR_ERROR_CODES,
  IR_WARNING_CODES,
  validateKelyosIr,
  validateProvenance,
  makeProvenance,
  SUPPORTED_IR_SCHEMA_VERSIONS,
  isSerializable,
  UNKNOWN,
  INTELLIGENCE_VALIDATOR_VERSION,
} from "../../packages/contracts/dist/index.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const SRC_DIRS = ["packages", "services"];
function listTs(dir, acc = []) {
  for (const e of readdirSync(dir)) {
    if (["node_modules", "dist", ".git", "OS2"].includes(e)) continue;
    const p = join(dir, e);
    if (statSync(p).isDirectory()) listTs(p, acc);
    else if (p.endsWith(".ts") && !p.endsWith(".d.ts")) acc.push(p);
  }
  return acc;
}
const SRC = SRC_DIRS.map((d) => join(root, d)).flatMap((d) => listTs(d));
const read = (rel) => readFileSync(join(root, rel), "utf8");

/** A structurally VALID F17 IR root (identity + supported version + content). */
function sampleIr(overrides = {}) {
  return {
    irId: "ir-0001",
    irVersion: "1",
    irType: "TEXT",
    sourceIds: ["src-1"],
    provider: "ollama",
    model: "lfm2.5-2.6b-q4_k_m",
    modelVersion: "UNKNOWN",
    createdAt: "2026-10-03T00:00:00.000Z",
    confidence: null,
    validationStatus: "UNVALIDATED",
    payload: { text: "bonjour" },
    ...overrides,
  };
}

describe("F17-01 VALID_IR_ACCEPTED", () => {
  test("a complete, identified, version-1 IR passes the foundation", () => {
    const r = validateIr(sampleIr());
    assert.equal(r.ok, true, JSON.stringify(r.errors));
    assert.equal(r.validatorVersion, IR_VALIDATOR_VERSION);
    assert.deepEqual(r.issues.filter((i) => !IR_WARNING_CODES.includes(i.code)), []);
  });
  test("an IR with a contract-valid provenance passes (lineage explicit)", () => {
    const ir = sampleIr({
      provenance: makeProvenance({
        source: "governed-pipeline",
        provider: "ollama",
        model: "lfm2.5-2.6b-q4_k_m",
        irVersion: "1",
        createdAt: "2026-10-03T00:00:00.000Z",
      }),
      validationStatus: "VALIDATED",
    });
    const r = validateIr(ir);
    assert.equal(r.ok, true, JSON.stringify(r.errors));
  });
});

describe("F17-02 IR_WITHOUT_IDENTITY_REJECTED", () => {
  test("missing irId is refused under the F17 policy", () => {
    const noId = sampleIr();
    delete noId.irId;
    const r = validateIr(noId);
    assert.equal(r.ok, false);
    const issue = r.issues.find((i) => i.code === "IR_IDENTITY_MISSING");
    assert.ok(issue, "structured identity issue present");
    assert.equal(issue.path, "irId");
  });
  test("an empty or whitespace-laden irId is refused as invalid", () => {
    assert.ok(validateIr(sampleIr({ irId: "  " })).issues.some((i) => i.code === "IR_IDENTITY_INVALID"));
    assert.ok(validateIr(sampleIr({ irId: "a b" })).issues.some((i) => i.code === "IR_IDENTITY_INVALID"));
  });
  test("irId distinguishes two IRs with otherwise identical content (§7)", () => {
    const a = validateIr(sampleIr({ irId: "ir-0001" }));
    const b = validateIr(sampleIr({ irId: "ir-0002" }));
    assert.equal(a.ok && b.ok, true);
    assert.notEqual(sampleIr({ irId: "ir-0001" }).irId, sampleIr({ irId: "ir-0002" }).irId);
  });
  test("the pre-F17 audit context (requireIdentity:false) is explicit, not silent", () => {
    const noId = sampleIr();
    delete noId.irId;
    // Base F16 contract still finds it structurally valid...
    assert.equal(validateKelyosIr(noId).ok, true);
    // ...the foundation only accepts it under an EXPLICIT audit context.
    assert.equal(validateIr(noId, { requireIdentity: false }).ok, true);
    assert.equal(validateIr(noId).ok, false);
  });
});

describe("F17-03 IR_WITH_INVALID_VERSION_REJECTED", () => {
  test("an unknown schema version is refused (never validated by assumption)", () => {
    const r = validateIr(sampleIr({ irVersion: "2" }));
    assert.equal(r.ok, false);
    assert.ok(r.issues.some((i) => i.code === "IR_SCHEMA_VERSION_UNSUPPORTED" && i.path === "irVersion"));
  });
  test("the supported-version list is explicit and non-empty", () => {
    assert.ok(Array.isArray(SUPPORTED_IR_SCHEMA_VERSIONS) && SUPPORTED_IR_SCHEMA_VERSIONS.length > 0);
    assert.equal(validateIr(sampleIr({ irVersion: SUPPORTED_IR_SCHEMA_VERSIONS[0] })).ok, true);
  });
  test("a missing/blank irVersion still fails through the base authority", () => {
    const noV = sampleIr();
    delete noV.irVersion;
    const r = validateIr(noV);
    assert.equal(r.ok, false);
    assert.ok(r.errors.some((e) => e.includes("irVersion")));
  });
});

describe("F17-04 IR_WITH_INVALID_DISCRIMINANT_REJECTED", () => {
  test("an irType outside the root vocabulary is refused", () => {
    const r = validateIr(sampleIr({ irType: "VISION" }));
    assert.equal(r.ok, false);
    assert.ok(r.errors.some((e) => e.includes("irType")), JSON.stringify(r.errors));
  });
  test("an invalid validationStatus discriminant is refused", () => {
    const r = validateIr(sampleIr({ validationStatus: "GUESS" }));
    assert.equal(r.ok, false);
    assert.ok(r.errors.some((e) => e.includes("validationStatus")));
  });
});

describe("F17-05 IR_WITH_MISSING_REQUIRED_FIELD_REJECTED", () => {
  for (const field of ["sourceIds", "provider", "model", "createdAt"]) {
    test(`absent required field "${field}" is refused with a field-locating message`, () => {
      const x = sampleIr();
      delete x[field];
      const r = validateIr(x);
      assert.equal(r.ok, false);
      assert.ok(
        r.errors.some((e) => e.includes(field)),
        `error locates the offending field: ${JSON.stringify(r.errors)}`,
      );
      assert.ok(r.issues.some((i) => i.code === "IR_BASE_STRUCTURE_INVALID"));
    });
  }
});

describe("F17-06 IR_WITH_WRONG_DATA_TYPE_REJECTED", () => {
  test("confidence as a string is refused (declared type respected)", () => {
    const r = validateIr(sampleIr({ confidence: "0.5" }));
    assert.equal(r.ok, false);
  });
  test("sourceIds as a non-array is refused", () => {
    assert.equal(validateIr(sampleIr({ sourceIds: "src-1" })).ok, false);
    assert.equal(validateIr(sampleIr({ sourceIds: [1, 2] })).ok, false);
  });
  test("payload carrying a function is refused (silent-drop trap)", () => {
    const r = validateIr(sampleIr({ payload: { fn() {} } }));
    assert.equal(r.ok, false);
    assert.ok(r.errors.some((e) => e.includes("INVALID_IR: payload must be serializable")));
  });
});

describe("F17-07 IR_STRUCTURALLY_INCOHERENT_REJECTED", () => {
  const withProv = (o) =>
    sampleIr({
      provenance: makeProvenance({
        source: "p",
        provider: "ollama",
        model: "lfm2.5-2.6b-q4_k_m",
        irVersion: "1",
        createdAt: "2026-10-03T00:00:00.000Z",
        ...o,
      }),
    });
  test("provenance provider contradicting the IR root is refused", () => {
    const r = validateIr(withProv({ provider: "openai" }));
    assert.equal(r.ok, false);
    assert.ok(r.issues.some((i) => i.code === "IR_INCOHERENT_PROVIDER"));
  });
  test("provenance model contradicting the IR root is refused", () => {
    const r = validateIr(withProv({ model: "gpt-4" }));
    assert.equal(r.ok, false);
    assert.ok(r.issues.some((i) => i.code === "IR_INCOHERENT_MODEL"));
  });
  test("provenance irVersion contradicting the IR root is refused", () => {
    const r = validateIr(withProv({ irVersion: "0" }));
    assert.equal(r.ok, false);
    assert.ok(r.issues.some((i) => i.code === "IR_INCOHERENT_IR_VERSION"));
  });
  test("UNKNOWN never clashes: unknown provenance values create no incoherence", () => {
    const r = validateIr(withProv({ provider: UNKNOWN, model: UNKNOWN }));
    assert.equal(r.ok, true, JSON.stringify(r.errors));
  });
});

describe("F17-08 PROVENANCE_UNKNOWN_PRESERVED", () => {
  test("an all-UNKNOWN provenance stays UNKNOWN and never blocks by invention", () => {
    const ir = sampleIr({ provenance: makeProvenance({ createdAt: "2026-10-03T00:00:00.000Z" }) });
    const r = validateIr(ir);
    assert.equal(r.ok, true, JSON.stringify(r.errors));
    assert.equal(ir.provenance.source, UNKNOWN);
    assert.equal(ir.provenance.provider, UNKNOWN);
    assert.ok(r.warnings.some((w) => w.startsWith("IR_PROVENANCE_UNKNOWN")));
  });
  test("an absent provenance is NOT defaulted into the input (§8 never invented)", () => {
    const ir = sampleIr();
    validateIr(ir);
    assert.equal("provenance" in ir, false);
  });
  test("makeProvenance maps absent fields to UNKNOWN/null sentinels, never guesses", () => {
    const p = makeProvenance({});
    assert.equal(p.model, UNKNOWN);
    assert.equal(p.confidence, null);
    assert.equal(p.createdAt, UNKNOWN);
  });
});

describe("F17-09 INVALID_PROVENANCE_REJECTED_BY_CONTRACT", () => {
  test("a half-declared provenance fails the Provenance contract", () => {
    const r = validateIr(sampleIr({ provenance: { source: "x" } }));
    assert.equal(r.ok, false);
    assert.ok(r.issues.some((i) => i.code === "IR_PROVENANCE_INVALID" && i.path === "provenance"));
  });
  test("an out-of-range provenance confidence is refused", () => {
    const bad = makeProvenance({ createdAt: "t" });
    bad.confidence = 7;
    assert.equal(validateProvenance(bad).ok, false);
    assert.equal(validateIr(sampleIr({ provenance: bad })).ok, false);
  });
  test("a non-object provenance is refused", () => {
    assert.equal(validateIr(sampleIr({ provenance: "ollama" })).ok, false);
  });
});

describe("F17-10 VALIDATION_IS_DETERMINISTIC", () => {
  test("same IR + same context => byte-identical result, twice", () => {
    const ir = sampleIr({ irType: "OTHER", payload: { z: 1, a: [1, null, "x"] } });
    const r1 = validateIr(ir);
    const r2 = validateIr(ir);
    assert.deepEqual(JSON.parse(JSON.stringify(r1)), JSON.parse(JSON.stringify(r2)));
  });
  test("an INVALID IR yields the same ordered error list on every run", () => {
    const bad = sampleIr({ irVersion: "9", irType: "DREAM", confidence: "x", irId: " " });
    const e1 = validateIr(bad).errors;
    const e2 = validateIr(bad).errors;
    assert.deepEqual(e1, e2);
    assert.ok(e1.length >= 4, "multiple violations listed in stable order");
  });
  test("no clock: the validator source never reads wall time (determinism by construction)", () => {
    const s = read("packages/contracts/src/validator.ts");
    assert.ok(!/new Date\(|Date\.now\(|performance\.now\(/.test(s), "no time source in the foundation");
    const r = validateIr(sampleIr());
    assert.equal(r.validatorVersion, IR_VALIDATOR_VERSION);
  });
});

describe("F17-11 VALIDATION_WITHOUT_NETWORK", () => {
  test("static: neither intelligence.ts nor validator.ts touches fetch/11434", () => {
    for (const rel of ["packages/contracts/src/intelligence.ts", "packages/contracts/src/validator.ts"]) {
      const s = read(rel);
      assert.ok(!/\bfetch\s*\(/.test(s) && !/11434/.test(s) && !/XMLHttpRequest|WebSocket|axios/.test(s), rel);
    }
  });
  test("dynamic: a poisoned global fetch proves nothing networked is called", () => {
    const saved = globalThis.fetch;
    globalThis.fetch = () => {
      throw new Error("NETWORK_CALLED");
    };
    try {
      assert.equal(validateIr(sampleIr()).ok, true);
      assert.equal(validateIr(sampleIr({ irType: "BAD" })).ok, false);
    } finally {
      globalThis.fetch = saved;
    }
  });
});

describe("F17-12 VALIDATION_WITHOUT_PROVIDER", () => {
  test("static: validator.ts imports ONLY type + intelligence module", () => {
    const s = read("packages/contracts/src/validator.ts");
    const imports = [...s.matchAll(/from\s+"([^"]+)"/g)].map((m) => m[1]);
    assert.deepEqual([...new Set(imports)].sort(), ["./index.js", "./intelligence.js"]);
    assert.ok(!/OllamaProvider|AIGateway|ResourceGovernor|provider\.infer/.test(s));
  });
  test("the foundation validates provider-named metadata WITHOUT any provider", () => {
    // Same structure whether the declared origin is local or an unknown cloud:
    // the validator never needs (nor trusts beyond metadata) the named provider.
    const local = validateIr(sampleIr({ provider: "ollama" }));
    const other = validateIr(sampleIr({ provider: "some-other-engine" }));
    assert.equal(local.ok && other.ok, true);
    assert.deepEqual(local.errors, other.errors);
  });
  test("CONTRACT-PROVEN layering: base accepts a version the policy refuses", () => {
    // Demonstration that the foundation COMPOSES (policy layer) and does not
    // duplicate the structural authority: structure ok, version unknown.
    assert.equal(validateKelyosIr(sampleIr({ irVersion: "2" })).ok, true);
    assert.equal(validateIr(sampleIr({ irVersion: "2" })).ok, false);
  });
});

describe("F17-13 VALIDATION_WITHOUT_DB", () => {
  test("static: no pg/SQL/env-authority in the IR/validator core", () => {
    for (const rel of ["packages/contracts/src/intelligence.ts", "packages/contracts/src/validator.ts"]) {
      const s = read(rel);
      assert.ok(!/\bnode:pg\b|from\s+"pg"|DATABASE_URL|process\.env/.test(s), rel);
    }
  });
});

describe("F17-14 VALIDATION_WITHOUT_FILESYSTEM", () => {
  test("static: no fs/path/os imports in the IR/validator core", () => {
    for (const rel of ["packages/contracts/src/intelligence.ts", "packages/contracts/src/validator.ts"]) {
      const s = read(rel);
      assert.ok(!/node:fs|node:path|node:os|readFileSync|writeFileSync/.test(s), rel);
    }
  });
});

describe("F17-15 VALIDATOR_NEVER_MUTATES_INPUT (no silent repair)", () => {
  test("a valid IR is byte-identical after validation", () => {
    const ir = sampleIr({ provenance: makeProvenance({ createdAt: "t" }) });
    const before = structuredClone(ir);
    const r = validateIr(ir);
    assert.equal(r.ok, true);
    assert.deepEqual(ir, before, "validator did not touch the input");
  });
  test("an invalid IR is byte-identical after validation (repair is NOT validation)", () => {
    const bad = sampleIr({ irId: " ", irVersion: "9", confidence: "x", validationStatus: "UNVALIDATED" });
    const before = structuredClone(bad);
    const r = validateIr(bad);
    assert.equal(r.ok, false);
    assert.deepEqual(bad, before);
    assert.equal(bad.validationStatus, "UNVALIDATED", "declared status never rewritten by the validator");
  });
  test("the RESULT itself is frozen (defense against downstream mutation)", () => {
    const r = validateIr(sampleIr());
    assert.equal(Object.isFrozen(r), true);
  });
  test("no repair() export exists in F17 (validate ≠ repair, §10)", () => {
    const s = read("packages/contracts/src/validator.ts");
    assert.ok(!/export function repair/.test(s));
  });
});

describe("F17-16 STRUCTURED_EXPLOITABLE_ERRORS", () => {
  test("every blocking issue is {code, path, message} with a registered code", () => {
    const bad = sampleIr({ irId: "", irVersion: "9", irType: "DREAM" });
    const r = validateIr(bad);
    assert.equal(r.ok, false);
    const blocking = r.issues.filter((i) => !IR_WARNING_CODES.includes(i.code));
    assert.ok(blocking.length >= 2);
    for (const i of blocking) {
      assert.ok(IR_ERROR_CODES.includes(i.code), `code registered: ${i.code}`);
      assert.ok(typeof i.path === "string" && i.path.length > 0);
      assert.ok(typeof i.message === "string" && i.message.length > 0);
    }
  });
  test("the identity error locates path irId (field-level diagnosis, §11)", () => {
    const noId = sampleIr();
    delete noId.irId;
    const i = validateIr(noId).issues.find((x) => x.code === "IR_IDENTITY_MISSING");
    assert.equal(i.path, "irId");
  });
  test("errors never echo payload content or sensitive values (§11 no secrets)", () => {
    const SECRET_SENTINEL = "jpd9e0dbd9hd9g4d40ke";
    const bad = sampleIr({ irVersion: "9", payload: { prompt: SECRET_SENTINEL } });
    const r = validateIr(bad);
    assert.equal(r.ok, false);
    assert.ok(!JSON.stringify(r).includes(SECRET_SENTINEL), "payload content never appears in the result");
  });
  test("layer version stamps distinguish base vs foundation decisions", () => {
    assert.equal(validateKelyosIr(sampleIr()).validatorVersion, INTELLIGENCE_VALIDATOR_VERSION);
    assert.equal(validateIr(sampleIr()).validatorVersion, IR_VALIDATOR_VERSION);
  });
});

describe("F17-17 SERIALIZATION_ROUND_TRIP", () => {
  test("JSON stringify/parse preserves identity and yields the same verdict", () => {
    const ir = sampleIr({ provenance: makeProvenance({ createdAt: "t" }) });
    const clone = JSON.parse(JSON.stringify(ir));
    const r = validateIr(clone);
    assert.equal(r.ok, true, JSON.stringify(r.errors));
    assert.equal(clone.irId, ir.irId);
    assert.equal(isSerializable(clone), true);
  });
  test("undefined-valued identity keys do not survive serialization and are refused", () => {
    const ir = sampleIr();
    ir.irId = undefined; // explicit undefined: JSON would silently drop it
    const r = validateIr(ir);
    assert.equal(r.ok, false);
    assert.ok(r.issues.some((i) => i.code === "IR_IDENTITY_MISSING" || i.code === "IR_NOT_SERIALIZABLE"));
  });
});

describe("F17-18 NO_SECOND_KELYOS_IR", () => {
  test("exactly one file defines the KelyosIr interface", () => {
    // Definition-shaped matches only ({ or = after the name): a type-only
    // IMPORT ("type KelyosIr,") is a consumer, not a competing definition.
    const defined = SRC.filter((f) => /\b(interface|type)\s+KelyosIr\s*[{=]/.test(readFileSync(f, "utf8")));
    assert.deepEqual(defined.map((f) => f.replace(/\\/g, "/").split("/").slice(-2).join("/")), [
      "src/intelligence.ts",
    ]);
  });
  test("guard 14s already bans re-declaration in governor/runtime/services — barrel is the only export path", () => {
    const idx = read("packages/contracts/src/index.ts");
    assert.match(idx, /export\s+\*\s+from\s+"\.\/intelligence\.js"/);
    assert.match(idx, /export\s+\*\s+from\s+"\.\/validator\.js"/);
  });
});

describe("F17-19 NO_SECOND_AUTHORITATIVE_VALIDATOR", () => {
  test("validateIr is defined exactly once; validateKelyosIr stays the single base", () => {
    const found = SRC.map((f) => ({
      f,
      hit: /export function validateIr\b/.test(readFileSync(f, "utf8")),
    })).filter((x) => x.hit);
    assert.equal(found.length, 1);
    assert.match(found[0].f.replace(/\\/g, "/"), /contracts\/src\/validator\.ts$/);
    const base = SRC.filter((f) => /export function validateKelyosIr\b/.test(readFileSync(f, "utf8")));
    assert.equal(base.length, 1);
  });
  test("the foundation IMPORTS the base authority instead of re-implementing it", () => {
    const s = read("packages/contracts/src/validator.ts");
    assert.match(s, /import\s*\{[^}]*validateKelyosIr[^}]*\}\s*from\s*"\.\/intelligence\.js"/s);
    // No duplicate structural rule table: the foundation must not re-encode
    // the base enum checks (single source of structural truth).
    assert.ok(!/IR_TYPES\.includes\(x\.irType\)/.test(s), "irType enum checked ONLY by the base");
  });
  test("no Validator class/module authority exists outside contracts", () => {
    const offenders = SRC.filter((f) => {
      if (f.replace(/\\/g, "/").includes("/contracts/")) return false;
      const s = readFileSync(f, "utf8");
      return /\b(class\s+\w*Validator|function\s+validateIr\b|IrValidator)/.test(s);
    });
    assert.deepEqual(offenders, []);
  });
});

describe("F17-20 ARCHITECTURE_GUARD_NO_PROVIDER_IN_IR_CORE", () => {
  test("the IR/validator core has zero provider, transport or execution references", () => {
    for (const rel of ["packages/contracts/src/intelligence.ts", "packages/contracts/src/validator.ts"]) {
      const s = read(rel);
      assert.ok(!/ollama/i.test(s) || rel.endsWith("intelligence.ts"), `${rel}: no ollama in validator`);
      for (const pat of [/\bfetch\s*\(/, "11434", "ResourceGovernor", "AIGateway", "provider.infer", "node:pg", "node:sqlite", "eval(", "child_process"]) {
        if (pat instanceof RegExp) assert.ok(!pat.test(s), `${rel} matches ${pat}`);
        else assert.ok(!s.includes(pat), `${rel} contains ${pat}`);
      }
    }
  });
  test("validator.ts is reachable ONLY through the contracts barrel (one import surface)", () => {
    const consumers = SRC.filter((f) => {
      const s = readFileSync(f, "utf8");
      return /from\s+"[^"]*contracts\/src\/validator\.js"/.test(s) || /from\s+"\.\/validator\.js"/.test(s);
    }).map((f) => f.replace(/\\/g, "/"));
    assert.ok(consumers.every((f) => f.includes("packages/contracts/src/")),
      "no package outside contracts imports validator.ts directly");
    // The barrel remains the sole EXTERNAL surface. Since FOUNDATION-19 the
    // sibling document.ts also imports validateIr, since FOUNDATION-20 the
    // sibling design.ts does too, since FOUNDATION-21 the sibling graph.ts
    // does, and since FOUNDATION-22 the sibling artifact.ts does (the Artifact
    // Engine COMPOSES validateIr to gate IR→Artifact, §9) — all are exactly the
    // composition §15/§13/§13/§9 mandates (specialized layer OVER the single
    // authority, never beside it). Since FOUNDATION-26 the sibling loop.ts does
    // too: the Development Loop is a COMPOSITOR that reuses validateIr to gate
    // the IR stage (loop.ts → validator.js → raison = IR→ARTIFACT is refused
    // unless the single root authority passes the IR → invariant = no second
    // validator, no bypass, §18). Since FOUNDATION-41 the sibling project.ts
    // does too: PROJECT is a NEW ADDITIVE payload layer that COMPOSES validateIr
    // (validateProjectIr → validateIr) exactly like F19/F20/F21 — it never
    // redeclares a root or a second validator (§5 single-authority doctrine). So
    // the allow-list is barrel + composition layers, never a new package.
    const names = consumers.map((f) => f.split("/").pop()).sort();
    assert.deepEqual(names, ["artifact.ts", "design.ts", "document.ts", "graph.ts", "index.ts", "loop.ts", "project.ts"], "only the barrel and the F19/F20/F21/F22/F26/F41 composition layers import validator.js");
  });
});
