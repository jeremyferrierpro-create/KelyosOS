import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { sanitizeForLog, buildAuditEvent, assertModelEndpoint } from "../../packages/security/dist/index.js";
import { ARTIFACT_TYPES, IR_TYPES, PROJECT_STATUSES } from "../../packages/contracts/dist/index.js";

/** 14. Model-endpoint access must be impossible outside the AI Gateway by architecture. */
function listTsFiles(dir) {
  const out = [];
  for (const e of readdirSync(dir)) {
    const p = join(dir, e);
    if (statSync(p).isDirectory()) out.push(...listTsFiles(p));
    else if (p.endsWith(".ts")) out.push(p);
  }
  return out;
}

describe("architecture + security invariants", () => {
  it("14a. endpoint literal only in gateway access + security policy; model API paths gateway-only", () => {
    const roots = ["packages/contracts/src", "packages/routing/src", "packages/governor/src", "packages/security/src", "packages/core/src", "packages/runtime/src", "services/api/src", "packages/data/src", "packages/tools/src"];
    const literalOffenders = [];
    const pathOffenders = [];
    for (const root of roots) {
      for (const f of listTsFiles(root)) {
        const src = readFileSync(f, "utf8");
        const norm = f.replace(/\\/g, "/");
        const isGateway = norm.endsWith("packages/governor/src/gateway.ts");
        // FOUNDATION-09: the single authorized backend adapter behind the frontier.
        const isProvider = norm.endsWith("packages/governor/src/providers/ollama.ts");
        // Inference/generation paths: gateway + provider module only.
        if (!isGateway && !isProvider && /\/api\/(chat|generate|tags|ps)/.test(src)) pathOffenders.push(f);
        // Fixed loopback literal: allowed only as gateway/provider access constant
        // and security allowlist policy (all fixed, never user-supplied).
        const isPolicy = norm.endsWith("packages/security/src/index.ts");
        if (!isGateway && !isProvider && !isPolicy && (/11434|LOCAL_MODEL_ENDPOINT/.test(src))) literalOffenders.push(f);
      }
    }
    assert.deepEqual(pathOffenders, [], `model API paths outside gateway: ${pathOffenders.join(", ")}`);
    assert.deepEqual(literalOffenders, [], `endpoint references outside gateway+policy: ${literalOffenders.join(", ")}`);
  });

  it("14b. router is pure: no gateway/governor/provider imports", () => {
    const src = readFileSync("packages/routing/src/index.ts", "utf8");
    assert.ok(!/governor|gateway|provider|fetch\s*\(/i.test(src), "router must stay dependency-free");
  });

  it("14c. runtime never calls generate/chat paths directly", () => {
    for (const f of ["packages/runtime/src/index.ts", "services/api/src/server.ts", "packages/core/src/index.ts", "packages/data/src/index.ts", "packages/data/src/store.ts", "packages/data/src/runs.ts", "packages/data/src/events.ts", "packages/data/src/approvals.ts", "packages/tools/src/index.ts", "packages/tools/src/types.ts", "packages/tools/src/registry.ts", "packages/tools/src/executor.ts", "packages/tools/src/operator.ts", "packages/tools/src/builtin.ts"]) {
      const src = readFileSync(f, "utf8");
      assert.ok(!/\/api\/(chat|generate)/.test(src), `${f} must not call model paths`);
    }
  });

  it("14g. tool plane never imports LLM access (governor/gateway/ollama/fetch)", () => {
    for (const f of ["packages/tools/src/types.ts", "packages/tools/src/registry.ts", "packages/tools/src/executor.ts", "packages/tools/src/operator.ts", "packages/tools/src/builtin.ts", "packages/data/src/store.ts", "packages/data/src/runs.ts", "packages/data/src/events.ts", "packages/data/src/approvals.ts", "packages/data/src/context.ts", "packages/data/src/port.ts", "packages/data/src/postgres/config.ts", "packages/data/src/postgres/repositories.ts", "packages/data/src/postgres/pg-store.ts", "packages/data/src/postgres/migrate.ts", "services/api/src/vertical-slice.ts", "services/api/src/data-reference.ts"]) {
      const src = readFileSync(f, "utf8");
      assert.ok(!/governor|gateway|ollama|11434/i.test(src), `${f} must not reference model access`);
      assert.ok(!/fetch\s*\(/.test(src), `${f} must not use fetch`);
      assert.ok(!/eval\s*\(|new Function|child_process|execSync/.test(src), `${f} must not execute code`);
    }
  });

  it("14h. PostgreSQL driver is isolated to the pool module (mission §5)", () => {
    const roots = ["packages/data/src", "packages/tools/src", "services/api/src", "packages/runtime/src", "packages/core/src"];
    const offenders = [];
    for (const root of roots) {
      for (const f of listTsFiles(root)) {
        const norm = f.replace(/\\/g, "/");
        const src = readFileSync(f, "utf8");
        const referencesPg = /from\s+"pg"|import\("pg"\)|require\("pg"\)/.test(src);
        if (referencesPg && norm !== "packages/data/src/postgres/pool.ts") offenders.push(norm);
      }
    }
    assert.deepEqual(offenders, [], `only postgres/pool.ts may reference the pg driver: ${offenders.join(", ")}`);
  });

  it("14i. FOUNDATION-05 application engine is NO-LLM, no code-exec, NOT_CALLED by construction", () => {
    const f = "services/api/src/application-engine.ts";
    const src = readFileSync(f, "utf8");
    // No model access of any kind (imports, endpoints, provider class symbols).
    // Case-SENSITIVE on purpose: it targets the PascalCase model-access symbols
    // (AIGateway/ResourceGovernor) and lowercase import paths, WITHOUT matching
    // the engine's own camelCase `aiGateway:"NOT_CALLED"` result marker.
    assert.ok(!/from\s+"@kelyos\/(governor|runtime)"|AIGateway|ResourceGovernor|queryLoadedModels/.test(src), `${f} must not import model access`);
    assert.ok(!/\/api\/(chat|generate)|11434|ollama/i.test(src), `${f} must not reference model endpoints`);
    assert.ok(!/fetch\s*\(/.test(src), `${f} must not use fetch`);
    assert.ok(!/eval\s*\(|new Function|child_process|execSync/.test(src), `${f} must not execute code`);
    // NO-LLM-first invariant: every response path fixes aiGateway to NOT_CALLED.
    assert.match(src, /aiGateway:\s*"NOT_CALLED"/, `${f} must fix aiGateway to NOT_CALLED`);
    assert.ok(!/aiGateway:\s*"CALLED"/.test(src), `${f} must never mark aiGateway CALLED`);
  });

  it("14j. FOUNDATION-06 Operator is the sole tool-plane door (routes + engine never reach the executor)", () => {
    // §19 #2/#5: no router or engine may call ToolExecutor.execute directly;
    // the only execution authority is invoked through the Operator.
    const server = readFileSync("services/api/src/server.ts", "utf8");
    const engine = readFileSync("services/api/src/application-engine.ts", "utf8");
    assert.ok(!/\.executor\.execute\s*\(/.test(server), "server routes must not call executor.execute directly");
    assert.ok(!/\.executor\.execute\s*\(/.test(engine), "application engine must not call executor.execute directly");
    // Both must go through the Operator instead.
    assert.match(server, /operator\.execute\s*\(/, "server routes must execute via the Operator");
    assert.match(engine, /operator\.execute\s*\(/, "application engine must execute via the Operator");
  });

  it("14k. FOUNDATION-06 Operator orchestrates only (never runs handlers, writes SQL, or makes a second run/event store)", () => {
    const src = readFileSync("packages/tools/src/operator.ts", "utf8");
    // The operator must not execute code, touch SQL, or emit runs/events itself.
    assert.ok(!/\.handler\s*\(/.test(src), "operator must not invoke a tool handler");
    assert.ok(!/createRun|insertRun|appendEvent|new RunRegistry|new EventStore|new ApprovalStore/.test(src), "operator must not create a parallel run/event/approval authority");
    assert.ok(!/eval\s*\(|new Function|child_process|execSync|fetch\s*\(/.test(src), "operator must not execute code or perform IO");
    // Delegation to the sole authority is required.
    assert.match(src, /executor\.execute\s*\(/, "operator must delegate execution to the ToolExecutor");
  });

  it("14l. single authorities are wired exactly once in the composition root", () => {
    const server = readFileSync("services/api/src/server.ts", "utf8");
    const count = (re) => (server.match(re) ?? []).length;
    assert.equal(count(/new RunRegistry\s*\(/g), 1, "exactly one RunRegistry");
    assert.equal(count(/new EventStore\s*\(/g), 1, "exactly one EventStore");
    assert.equal(count(/new ApprovalStore\s*\(/g), 1, "exactly one ApprovalStore");
    assert.equal(count(/new ToolRegistry\s*\(/g), 1, "exactly one ToolRegistry");
    assert.equal(count(/new ToolExecutor\s*\(/g), 1, "exactly one ToolExecutor");
    assert.equal(count(/new ToolPlaneOperator\s*\(/g), 1, "exactly one Operator");
  });

  it("14d. no secrets in logs: api keys / tokens redacted", () => {
    const cleaned = sanitizeForLog({ apiKey: "sk-abcdef0123456789abcdef0123456789", user: "dupont", nested: { token: "x".repeat(40) } });
    assert.equal(cleaned.apiKey, "[REDACTED]");
    assert.equal(cleaned.nested.token, "[REDACTED]");
    assert.equal(cleaned.user, "dupont");
  });

  it("14e. audit stores hash, never raw secret payload", () => {
    const ev = buildAuditEvent({ runId: "run-1", actor: "t1", action: "test", payload: { apiKey: "SECRET" } });
    assert.ok(ev.payloadHash && ev.payloadHash.length === 64);
    assert.ok(!JSON.stringify(ev).includes("SECRET"));
  });

 it("14f. arbitrary model endpoint supplied by user is rejected", () => {
    for (const bad of ["http://evil.example:11434", "http://localhost:11435"]) {
      assert.throws(() => assertModelEndpoint(bad), (e) => e.code === "ENDPOINT_NOT_ALLOWLISTED");
    }
  });

  it("14m. FOUNDATION-07 AI governance modules never access the model endpoint (F07-21)", () => {
    // classifier / lifecycle / reservation / registry / governor / ai-engine are
    // pure decision + bookkeeping: no endpoint, no fetch, no gateway handle.
    const files = [
      "packages/governor/src/classifier.ts",
      "packages/governor/src/lifecycle.ts",
      "packages/governor/src/reservation.ts",
      "packages/governor/src/registry.ts",
      "packages/governor/src/governor.ts",
      "services/api/src/ai-engine.ts",
    ];
    for (const f of files) {
      const src = readFileSync(f, "utf8");
      assert.ok(!/ollama|11434|LOCAL_MODEL_ENDPOINT|\/api\/(chat|generate)/i.test(src), `${f} must not reference the model endpoint`);
      assert.ok(!/fetch\s*\(/.test(src), `${f} must not perform network IO`);
      assert.ok(!/AIGateway|queryLoadedModels|new LocalEndpointProvider/.test(src), `${f} must not hold or build a gateway/provider`);
    }
    // The engine must fix aiGateway to NOT_CALLED and never mark it CALLED.
    const engine = readFileSync("services/api/src/ai-engine.ts", "utf8");
    assert.match(engine, /aiGateway:\s*"NOT_CALLED"/, "ai-engine must fix aiGateway to NOT_CALLED");
    assert.ok(!/aiGateway:\s*"CALLED"/.test(engine), "ai-engine must never mark aiGateway CALLED");
  });

  it("14n. the AI Gateway is the SINGLE frontier: only gateway.ts + the Ollama provider touch the network (F07-19/F09)", () => {
    // Across every source root, only the gateway frontier and its single
    // authorized backend adapter (providers/ollama.ts) may call fetch(). Any
    // new fetch outside them is a bypass -> this fails.
    const roots = ["packages/contracts/src", "packages/routing/src", "packages/governor/src", "packages/security/src", "packages/core/src", "packages/runtime/src", "services/api/src", "packages/data/src", "packages/tools/src"];
    const offenders = [];
    for (const root of roots) {
      for (const file of listTsFiles(root)) {
        const norm = file.replace(/\\/g, "/");
        if (norm.endsWith("packages/governor/src/gateway.ts")) continue;
        if (norm.endsWith("packages/governor/src/providers/ollama.ts")) continue;
        // FOUNDATION-62: the embedding provider is a SEPARATE frontier from chat
        // inference. It produces vectors (not Plans), enters no Agent Runtime,
        // and bypasses no Governor. Sanctioned fetch usage.
        if (norm.endsWith("services/api/src/knowledge-embedding.ts")) continue;
        const src = readFileSync(file, "utf8");
        if (/fetch\s*\(/.test(src)) offenders.push(norm);
      }
    }
    assert.deepEqual(offenders, [], `only gateway.ts + providers/ollama.ts + knowledge-embedding.ts may use fetch (network frontier): ${offenders.join(", ")}`);
  });

  it("14o. FOUNDATION-08 controlled inference reaches the model ONLY via the gateway (F08-01/F08-19)", () => {
    // The inference engine is a governor-side orchestrator: it holds the ONE
    // gateway handle but performs no network IO itself and builds no parallel
    // authority. Only the gateway may talk to a backend (guard 14n).
    const f = "services/api/src/inference-engine.ts";
    const src = readFileSync(f, "utf8");
    assert.ok(!/fetch\s*\(/.test(src), `${f} must not perform network IO`);
    assert.ok(!/ollama|11434|LOCAL_MODEL_ENDPOINT|\/api\/(chat|generate)/i.test(src), `${f} must not reference the model endpoint`);
    assert.ok(!/new LocalEndpointProvider|queryLoadedModels/.test(src), `${f} must not build a provider or read backend state directly`);
    assert.ok(!/new RunRegistry|new EventStore|new DataStore|new ResourceGovernor|new AIGateway|new ModelReservationLedger/.test(src), `${f} must reuse injected authorities, not build a second one`);
    // It must actually go through the gateway frontier for availability/load/infer/release.
    assert.match(src, /\.gateway\.(request|modelAvailability|loadModel|unloadModel|discoverModels)/, `${f} must use the gateway as the single frontier`);
    // The composition root wires exactly ONE reservation ledger shared by both
    // the demand plane and the inference plane (no parallel reservation system).
    const server = readFileSync("services/api/src/server.ts", "utf8");
    assert.equal((server.match(/new ModelReservationLedger\s*\(/g) ?? []).length, 1, "exactly one ModelReservationLedger");
    // No debug route may bypass the governor: the server must expose the model
    // surface only through the governed /api/ai/infer + read-only /api/ai/models.
    assert.ok(!/\/api\/ai\/(load|unload|ollama|debug)/.test(server), "no arbitrary load/unload/debug AI route");
  });

  it("14p. FOUNDATION-09 SINGLE OLLAMA BOUNDARY: real Ollama IO lives only in providers/ollama.ts behind gateway.ts", () => {
    // Only the gateway frontier and its single authorized backend adapter may
    // reference the Ollama protocol (class symbol, fixed endpoint, model API
    // paths). The security allowlist may keep the fixed literal. Anywhere else
    // is a parallel path -> this fails.
    const roots = ["packages/contracts/src", "packages/routing/src", "packages/governor/src", "packages/security/src", "packages/core/src", "packages/runtime/src", "services/api/src", "packages/data/src", "packages/tools/src"];
    const boundaryOffenders = [];
    for (const root of roots) {
      for (const file of listTsFiles(root)) {
        const norm = file.replace(/\\/g, "/");
        if (norm.endsWith("packages/governor/src/gateway.ts")) continue;
        if (norm.endsWith("packages/governor/src/providers/ollama.ts")) continue;
        if (norm.endsWith("packages/security/src/index.ts")) continue;
        const src = readFileSync(file, "utf8");
        if (/\bOllamaProvider\b|http:\/\/localhost:11434|\/api\/(chat|generate|tags|ps)/.test(src)) boundaryOffenders.push(norm);
      }
    }
    assert.deepEqual(boundaryOffenders, [], `only gateway.ts + providers/ollama.ts may speak Ollama: ${boundaryOffenders.join(", ")}`);
    // The real provider must remain policy-free: it never authorizes a model.
    const provider = readFileSync("packages/governor/src/providers/ollama.ts", "utf8");
    assert.ok(!/isCertified|isLocalAllowed|localDenyReason|\.decide\(|ResourceGovernor|new AIGateway/.test(provider), "the Ollama provider must not embed Governor policy");
    // Only the gateway frontier constructs/consumes the real provider by default.
    const gateway = readFileSync("packages/governor/src/gateway.ts", "utf8");
    assert.match(gateway, /new OllamaProvider\(/, "the gateway must default to the real OllamaProvider");
    // The inference engine must NEVER build the provider or speak Ollama itself.
    const engine = readFileSync("services/api/src/inference-engine.ts", "utf8");
    assert.ok(!/new OllamaProvider|OllamaProvider|\b11434\b|\/api\/(chat|generate|tags|ps)/i.test(engine), "inference-engine must not touch Ollama directly");
  });

  it("14q. FOUNDATION-10 orchestration is NO-LLM, single-authority, operator-only, STOP!=CANCEL", () => {
    const f = "services/api/src/orchestration.ts";
    const src = readFileSync(f, "utf8");
    // No model access of any kind (imports, endpoints, provider/gateway symbols).
    assert.ok(!/from\s+"@kelyos\/(governor|runtime)"|AIGateway|ResourceGovernor|queryLoadedModels|OllamaProvider/.test(src), `${f} must not import model access`);
    assert.ok(!/\/api\/(chat|generate)|11434|ollama/i.test(src), `${f} must not reference model endpoints`);
    assert.ok(!/fetch\s*\(/.test(src), `${f} must not use fetch`);
    assert.ok(!/eval\s*\(|new Function|child_process|execSync/.test(src), `${f} must not execute code`);
    // Single-authority: it reuses the injected authorities, never builds a parallel one.
    assert.ok(!/new RunRegistry|new EventStore|new ApprovalStore|new ToolRegistry|new ToolExecutor|new ToolPlaneOperator/.test(src), `${f} must reuse injected authorities, not build a second one`);
    // Execution ONLY through the Operator (never the executor directly).
    assert.ok(!/\.executor\.execute\s*\(/.test(src), `${f} must not call executor.execute directly`);
    assert.match(src, /operator\.execute\s*\(/, `${f} must execute tools via the Operator`);
    // NO-LLM invariant + never mark the gateway called.
    assert.match(src, /aiGateway:\s*"NOT_CALLED"/, `${f} must fix aiGateway to NOT_CALLED`);
    assert.ok(!/aiGateway:\s*"CALLED"/.test(src), `${f} must never mark aiGateway CALLED`);
    // STOP is a halt, never a cancellation conversion (no cancel authority used).
    assert.ok(!/requestCancel|confirmCancel/.test(src), `${f} must never drive the run cancel path (STOP != CANCEL)`);
    // The data-reference resolver stays pure: no IO, no tool-plane, no model.
    const dr = readFileSync("services/api/src/data-reference.ts", "utf8");
    assert.ok(!/fetch\s*\(|@kelyos\/(governor|tools)|operator|executor|registry/i.test(dr), "data-reference resolver must stay pure (no IO / tool plane / model)");
    // The single new event type for observations is journalled on the ONE EventStore.
    const events = readFileSync("packages/data/src/events.ts", "utf8");
    assert.ok(/"orchestration\.observation"/.test(events), "orchestration observations must use the canonical EventStore type");
  });

  it("14r. FOUNDATION-11 single orchestration + single inference runtime, routes never touch SQL", () => {
    const files = listTsFiles("services/api/src").map((f) => f.replace(/\\/g, "/"));
    const orch = files.filter((f) => /export\s+(async\s+)?function\s+runOrchestration\b/.test(readFileSync(f, "utf8")));
    const infer = files.filter((f) => /export\s+(async\s+)?function\s+runControlledInference\b/.test(readFileSync(f, "utf8")));
    assert.equal(orch.length, 1, `exactly ONE orchestration runtime, found: ${orch.join(", ")}`);
    assert.equal(infer.length, 1, `exactly ONE controlled-inference runtime, found: ${infer.join(", ")}`);
    // Routes (server.ts) must never embed SQL nor import the pg driver: all
    // persistence flows through the injected DataStorePort authorities only.
    const server = readFileSync("services/api/src/server.ts", "utf8");
    assert.ok(!/\bSELECT\s+.+\bFROM\b|\bINSERT\s+INTO\b|\bUPDATE\s+\w+\s+SET\b|\bDELETE\s+FROM\b/i.test(server), "routes must not contain raw SQL");
    assert.ok(!/from\s+"pg"|require\("pg"\)|createPool|new Pool/.test(server), "routes must not import the pg driver / open a pool");
    // The orchestration route must delegate to the single engine (no inline loop).
    assert.match(server, /runOrchestration\s*\(/, "the orchestration route must call the single orchestration engine");
  });

  it("14s. FOUNDATION-16 intelligence contract module is PURE: no IO, no model, no parallel authority", () => {
    // The new intelligence.ts (AiResult / KelyosIr / Provenance / validators)
    // formalizes the seam to FUTURE subsystems. It must never become a second
    // decision door: no network, no Ollama, no gateway/governor/ledger, and it
    // is exported ONLY through @kelyos/contracts (single IR/result authority).
    const f = "packages/contracts/src/intelligence.ts";
    const src = readFileSync(f, "utf8");
    assert.ok(!/fetch\s*\(|11434|OllamaProvider|\/api\/(chat|generate|tags|ps)|LOCAL_MODEL_ENDPOINT/i.test(src), `${f} must perform no model IO`);
    assert.ok(!/ResourceGovernor|AIGateway|ModelReservationLedger|decideAdmission|\.decide\(|\.infer\(|runControlledInference/.test(src), `${f} must not build or call a decision/inference authority`);
    assert.ok(!/child_process|execSync|eval\s*\(|new Function/.test(src), `${f} must not execute code`);
    // Single authority: the intelligence contracts are surfaced ONLY via the
    // contracts barrel — no package re-declares a KelyosIr / AiResult type.
    const roots = ["packages/governor/src", "packages/runtime/src", "services/api/src", "packages/routing/src", "packages/tools/src", "packages/core/src"];
    const offenders = [];
    for (const root of roots) {
      for (const file of listTsFiles(root)) {
        if (/\b(interface|type|class)\s+(KelyosIr|AiResult|Provenance)\s*[{=]/.test(readFileSync(file, "utf8"))) offenders.push(file.replace(/\\/g, "/"));
      }
    }
    assert.deepEqual(offenders, [], `only @kelyos/contracts may declare the IR/result/provenance authority: ${offenders.join(", ")}`);
    // The contracts barrel must re-export it (so consumers never import a file
    // path directly and grow a second import surface).
    const barrel = readFileSync("packages/contracts/src/index.ts", "utf8");
    assert.match(barrel, /export\s+\*\s+from\s+"\.\/intelligence\.js"/, "contracts barrel must re-export the intelligence module");
  });

  it("14t. FOUNDATION-17 Validator Foundation is pure, provider-free and the SINGLE validateIr authority", () => {
    // validator.ts layers the F17 policy (identity/version/coherence) over the
    // F16 base. It must stay deterministic and never become an execution or
    // authorization door, nor a duplicated structural validator.
    const f = "packages/contracts/src/validator.ts";
    const src = readFileSync(f, "utf8");
    // pure: no network, no provider transport, no DB, no filesystem, no env
    // authority, no clock (determinism), no code execution.
    assert.ok(!/fetch\s*\(|11434|XMLHttpRequest|WebSocket|axios/.test(src), `${f} must perform no network IO`);
    assert.ok(!/OllamaProvider|AIGateway|ResourceGovernor|decideAdmission|provider\.infer|ollama\/api/i.test(src), `${f} must not depend on any provider or the Governor`);
    assert.ok(!/node:fs|node:path|node:os|node:net|readFileSync|writeFileSync/.test(src), `${f} must not touch the filesystem`);
    assert.ok(!/process\.env|DATABASE_URL|new Date\(|Date\.now\(/.test(src), `${f} must not use env-as-authority nor clocks`);
    assert.ok(!/child_process|execSync|eval\s*\(|new Function/.test(src), `${f} must not execute code`);
    // composition, not duplication: the foundation MUST import the base check
    assert.match(src, /import\s*\{[^}]*validateKelyosIr[^}]*\}\s*from\s*"\.\/intelligence\.js"/s, "validator.ts must compose validateKelyosIr");
    // SINGLE validateIr authority across the whole vNext source tree.
    const roots = ["packages/governor/src", "packages/runtime/src", "services/api/src", "packages/routing/src", "packages/tools/src", "packages/core/src", "packages/contracts/src"];
    const validators = [];
    const validatorClasses = [];
    for (const root of roots) {
      for (const file of listTsFiles(root)) {
        const s = readFileSync(file, "utf8");
        if (/export function validateIr\b/.test(s)) validators.push(file.replace(/\\/g, "/"));
        if (/\bclass\s+\w*Validator\b/.test(s)) validatorClasses.push(file.replace(/\\/g, "/"));
      }
    }
    assert.deepEqual(validators, ["packages/contracts/src/validator.ts"], `exactly ONE validateIr export: ${validators.join(", ")}`);
    assert.deepEqual(validatorClasses, [], "no heavyweight Validator class authority may appear");
    // barrel is the single import surface for the foundation too.
    const barrel = readFileSync("packages/contracts/src/index.ts", "utf8");
    assert.match(barrel, /export\s+\*\s+from\s+"\.\/validator\.js"/, "contracts barrel must re-export the validator foundation");
  });

  it("14u. FOUNDATION-18 Context/Knowledge foundation is pure, provider-free and creates no parallel authority", () => {
    // knowledge.ts + context.ts formalize SOURCE -> RECORD -> ITEM -> SNAPSHOT.
    // They must stay a deterministic, IO-free subordinated plane: no provider,
    // no Governor/Gateway coupling, no second IR/Validator/Provenance authority,
    // and NO premature runtime wiring (mission section 16).
    const strip = (s) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
    for (const f of ["packages/contracts/src/knowledge.ts", "packages/contracts/src/context.ts"]) {
      const src = strip(readFileSync(f, "utf8"));
      assert.ok(!/fetch\s*\(|11434|XMLHttpRequest|WebSocket|axios/.test(src), `${f}: no network IO`);
      assert.ok(!/node:fs|node:path|node:net|node:sqlite|from "pg"|DATABASE_URL|process\.env/.test(src), `${f}: no fs/db/env`);
      assert.ok(!/Math\.random|randomUUID|new Date\(|Date\.now\(|performance\.now\(/.test(src), `${f}: no clock/random (determinism)`);
      assert.ok(!/OllamaProvider|AIGateway|ResourceGovernor|decideAdmission|provider\.infer|runControlledInference|ModelReservationLedger/.test(src), `${f}: no provider/governor coupling`);
      assert.ok(!/child_process|execSync|eval\s*\(|new Function/.test(src), `${f}: no code execution`);
      // single authority: the plane may IMPORT but never REDECLARE F16/F17 seams.
      assert.ok(!/\b(interface|type|class)\s+(KelyosIr|AiResult|Provenance)\b/.test(src), `${f}: no re-declared F16 authority`);
      assert.ok(!/export function (validateIr|validateKelyosIr|validateProvenance)\b/.test(src), `${f}: no second validator`);
    }
    // context.ts runtime imports are ONLY node:crypto + sibling contract modules.
    const ctx = strip(readFileSync("packages/contracts/src/context.ts", "utf8"));
    const imports = [...ctx.matchAll(/from\s+"([^"]+)"/g)].map((m) => m[1]);
    assert.deepEqual([...new Set(imports)].sort(), ["./intelligence.js", "./knowledge.js", "node:crypto"], "context.ts must depend only on pure contract modules + sha256");
    // NO premature runtime wiring beyond the ONE sanctioned F27 bridge: the F18
    // context plane has exactly one runtime consumer — the FOUNDATION-27 governed
    // loop bridge, which maps a ContextSnapshot onto the existing AIRequest.context
    // seam (§7). This is NOT a weakening: a second runtime consumer of the context
    // plane would re-add to `consumers` and fail; the bridge is guarded by 14ad.
    // FOUNDATION-62 ADDS sanctioned knowledge-plane consumers. The context plane
    // now has F27 development-loop AND F62 knowledge modules (legitimate consumers
    // of KnowledgeSource/KnowledgeRecord for ingestion and retrieval contracts).
    // FOUNDATION-63 ADDS the durable PgKnowledgeStore: it consumes the SAME
    // KnowledgeSource/KnowledgeRecord contracts to persist them over the injected
    // PostgresPool. It is a domain sub-store of the existing knowledge plane (NOT a
    // parallel authority, NOT a second DataStorePort) - a legitimate consumer.
    const roots = ["packages/governor/src", "packages/runtime/src", "services/api/src", "packages/routing/src", "packages/tools/src", "packages/core/src"];
    const SANCTIONED_CONTEXT_CONSUMERS = [
      "services/api/src/development-loop.ts",
      "services/api/src/knowledge-ingestion.ts",
      "services/api/src/knowledge-postgres-store.ts",
      "services/api/src/knowledge-store.ts",
      // FOUNDATION-65: object -> knowledge orchestrator. It reuses the existing
      // KnowledgeSource/KnowledgeRecord contracts and the F62 ingestion - a
      // legitimate context/knowledge-plane consumer, NOT a parallel authority.
      "services/api/src/object-knowledge-ingestion.ts",
      // FOUNDATION-68: version lifecycle wrapper. It composes OVER the existing
      // ingestion + store (no new pipeline/authority), reuses the
      // KnowledgeRecord/KnowledgeSource contracts, and is a legitimate
      // context/knowledge-plane consumer. Re-scoped additively, F62/F63/F65 precedent.
      "services/api/src/knowledge-lifecycle.ts",
      "services/api/src/server.ts",
    ];
    const consumers = [];
    for (const root of roots) {
      for (const file of listTsFiles(root)) {
        if (/buildContextSnapshot|ContextSnapshot|KnowledgeRecord|KnowledgeSource|ContextPolicy/.test(readFileSync(file, "utf8"))) consumers.push(file.replace(/\\/g, "/"));
      }
    }
    consumers.sort();
    SANCTIONED_CONTEXT_CONSUMERS.sort();
    assert.deepEqual(consumers, SANCTIONED_CONTEXT_CONSUMERS, `the context plane consumers must match the allowlist (F27 loop + F62 knowledge): ${consumers.join(", ")}`);
    // barrel stays the single import surface.
    const barrel = readFileSync("packages/contracts/src/index.ts", "utf8");
    assert.match(barrel, /export\s+\*\s+from\s+"\.\/knowledge\.js"/, "barrel re-exports the knowledge contracts");
    assert.match(barrel, /export\s+\*\s+from\s+"\.\/context\.js"/, "barrel re-exports the context builder");
  });

  it("14v. FOUNDATION-19 Document Engine is pure, provider-free, single-authority and unwired", () => {
    // document.ts (contracts) is a SUBORDINATED validation layer over the F17
    // authority; core/document.ts is a deterministic bytes→IR extractor.
    // Neither may touch IO beyond pure built-ins, nor duplicate an authority,
    // nor be wired into the AI runtime before a future phase allows it.
    const strip = (s) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
    const cdSrc = strip(readFileSync("packages/contracts/src/document.ts", "utf8"));
    const coreSrc = strip(readFileSync("packages/core/src/document.ts", "utf8"));
    // purity (both layers): no network, no fs, no db, no env, no clock/random.
    for (const [name, src] of [["contracts/document.ts", cdSrc], ["core/document.ts", coreSrc]]) {
      assert.ok(!/fetch\s*\(|XMLHttpRequest|WebSocket|axios|node:http|node:https|node:net|node:dns/.test(src), `${name}: no network IO`);
      assert.ok(!/node:fs|node:path|node:os|readFileSync|writeFileSync|from "pg"|DATABASE_URL/.test(src), `${name}: no filesystem/db`);
      assert.ok(!/process\.env/.test(src), `${name}: no env-as-authority`);
      assert.ok(!/Math\.random|randomUUID|new Date\(|Date\.now\(|performance\.now\(/.test(src), `${name}: no clock/random (determinism §9)`);
      assert.ok(!/OllamaProvider|AIGateway|ResourceGovernor|decideAdmission|provider\.infer|runControlledInference|11434/.test(src), `${name}: no AI provider / Governor coupling (§14§20)`);
      assert.ok(!/child_process|execSync|eval\s*\(|new Function/.test(src), `${name}: no code execution`);
      assert.ok(!/\b(interface|class)\s+(KelyosIr|Provenance)\b/.test(src), `${name}: no re-declared F16 authority`);
      assert.ok(!/export function (validateIr|validateKelyosIr)\b/.test(src), `${name}: no second validator authority`);
      assert.ok(!/\bclass\s+\w*Validator\b/.test(src), `${name}: no heavyweight validator class`);
    }
    // the document layer COMPOSES the single F17 authority (never beside it).
    assert.match(cdSrc, /import\s*\{[^}]*validateIr[^}]*\}\s*from\s*"\.\/validator\.js"/s, "contracts/document.ts must import validateIr");
    const cdImports = [...new Set([...cdSrc.matchAll(/from\s+"([^"]+)"/g)].map((m) => m[1]))].sort();
    assert.deepEqual(cdImports, ["./intelligence.js", "./validator.js"], "contracts/document.ts may depend only on F16/F17 contract modules");
    const coreImports = [...new Set([...coreSrc.matchAll(/from\s+"([^"]+)"/g)].map((m) => m[1]))].sort();
    assert.deepEqual(coreImports, ["@kelyos/contracts", "node:crypto", "node:zlib"], "core extractor: pure built-ins + contract types only (§23 zero new dependency)");
    // NO premature runtime wiring UNTIL a future phase explicitly introduces it —
    // FOUNDATION-50 IS that phase: the DOCUMENT plane now has EXACTLY ONE sanctioned
    // runtime consumer (the F50 document vertical slice). This is the same closed
    // single-consumer discipline as the loop (14ac)/artifact (14y)/renderer (14z)
    // planes: a SECOND consumer (a stray call site, a bypass, a parallel path)
    // re-adds to `consumers` and STILL FAILS.
    const roots = ["packages/governor/src", "packages/runtime/src", "services/api/src", "packages/routing/src", "packages/tools/src"];
    const SANCTIONED_DOCUMENT_CONSUMER = "services/api/src/document-vertical.ts";
    const consumers = [];
    for (const root of roots) {
      for (const file of listTsFiles(root)) {
        if (/extractDocument|validateDocumentIr|DocumentPayload|DocumentIr\b/.test(readFileSync(file, "utf8"))) consumers.push(file.replace(/\\/g, "/"));
      }
    }
    assert.deepEqual(consumers, [SANCTIONED_DOCUMENT_CONSUMER], `the document plane has exactly one sanctioned runtime consumer (F50 vertical slice): ${consumers.join(", ")}`);
    // The ONE consumer must REUSE the single subordinated document authority (the
    // F19 validateDocumentIr layer over the F17 root + the F19 extractDocument
    // engine), and must NOT re-declare a root validator or a document builder.
    const dvSrc = strip(readFileSync(SANCTIONED_DOCUMENT_CONSUMER, "utf8"));
    assert.match(dvSrc, /import\s*\{[^}]*validateDocumentIr[^}]*\}\s*from\s*"@kelyos\/contracts"/s, "the document consumer must reuse the single subordinated validateDocumentIr layer (§3)");
    assert.match(dvSrc, /import\s*\{[^}]*extractDocument[^}]*\}\s*from\s*"@kelyos\/core"/s, "the document consumer must reuse the single F19 extractDocument engine (§3)");
    assert.ok(!/export\s+(async\s+)?function\s+(validateIr|validateKelyosIr|validateDocumentIr|extractDocument)\b/.test(dvSrc), "the document consumer must NOT re-declare the document/root validator authority (no second authority §3)");
    assert.ok(!/\bclass\s+\w*Validator\b/.test(dvSrc), "the document consumer must NOT introduce a heavyweight validator class");
    // barrel re-export is the single import surface for the document contract.
    const barrel = readFileSync("packages/contracts/src/index.ts", "utf8");
    assert.match(barrel, /export\s+\*\s+from\s+"\.\/document\.js"/, "barrel re-exports the document contracts");
  });

  it("14w. FOUNDATION-20 Vision/Design engine is pure, provider-free, single-authority and unwired", () => {
    // design.ts (contracts) is BOTH the deterministic normalizer and the
    // subordinated validation layer over the F17 authority — there is NO core
    // engine file (F20 does no bytes parsing, only pure data→IR). It must stay
    // IO-free, never duplicate an authority, never reach a vision provider,
    // Figma, or an HTML/CSS renderer, and never be wired into the runtime.
    const strip = (s) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
    const dd = strip(readFileSync("packages/contracts/src/design.ts", "utf8"));
    // purity: no network, no fs, no db, no env, no clock/random.
    assert.ok(!/fetch\s*\(|XMLHttpRequest|WebSocket|axios|node:http|node:https|node:net|node:dns/.test(dd), "design.ts: no network IO (§14 pure)");
    assert.ok(!/node:fs|node:path|node:os|readFileSync|writeFileSync|from "pg"|DATABASE_URL|process\.env/.test(dd), "design.ts: no filesystem/db/env (§14 pure)");
    assert.ok(!/Math\.random|randomUUID|new Date\(|Date\.now\(|performance\.now\(/.test(dd), "design.ts: no clock/random (determinism §10)");
    // no provider (§16), no Figma (§17), no renderer (§18), no code exec (§26).
    assert.ok(!/OllamaProvider|AIGateway|ResourceGovernor|decideAdmission|provider\.infer|runControlledInference|11434|vision.*provider/i.test(dd), "design.ts: no vision/AI provider (§16)");
    assert.ok(!/figma|FigJam/i.test(dd), "design.ts: no Figma access (§17)");
    assert.ok(!/renderHtml|innerHTML|<html|toCss|createElement|document\.write|React|Vue|Tailwind/i.test(dd), "design.ts: no HTML/CSS/UI renderer (§18)");
    assert.ok(!/child_process|execSync|eval\s*\(|new Function/.test(dd), "design.ts: no arbitrary code execution (§26)");
    // single authority: imports the root + validator but NEVER redeclares them.
    assert.ok(!/\b(interface|class)\s+(KelyosIr|Provenance)\b/.test(dd), "design.ts: no re-declared F16 authority (§5.4)");
    assert.ok(!/\binterface\s+DesignIr\b/.test(dd), "design.ts: DesignIr is a type alias (Omit), not a second root interface");
    assert.match(dd, /Omit<KelyosIr/, "DesignIr must narrow the SINGLE root via Omit — proof of subordination");
    assert.ok(!/export function (validateIr|validateKelyosIr)\b/.test(dd), "design.ts: no second root validator authority");
    assert.ok(!/\bclass\s+\w*Validator\b/.test(dd), "design.ts: no heavyweight validator class (§5.4)");
    // the design layer COMPOSES the F17 authority (never beside it) + reuses the F18 hash.
    assert.match(dd, /import\s*\{[^}]*validateIr[^}]*\}\s*from\s*"\.\/validator\.js"/s, "design.ts must import validateIr");
    assert.match(dd, /import\s*\{[^}]*hashContent[^}]*\}\s*from\s*"\.\/context\.js"/s, "design.ts must reuse the single F18 canonical hash authority");
    const ddImports = [...new Set([...dd.matchAll(/from\s+"([^"]+)"/g)].map((m) => m[1]))].sort();
    assert.deepEqual(ddImports, ["./context.js", "./intelligence.js", "./validator.js"], "design.ts may depend only on the existing F16/F17/F18 contract authorities (§5.4, zero new dependency)");
    // NO premature runtime wiring: the design plane has no consumer outside
    // contracts until a future phase explicitly introduces it (§13/§21).
    const roots = ["packages/governor/src", "packages/runtime/src", "services/api/src", "packages/routing/src", "packages/tools/src", "packages/core/src"];
    const consumers = [];
    for (const root of roots) {
      for (const file of listTsFiles(root)) {
        if (/normalizeVisualAnalysis|validateDesignIr|VisualAnalysis|DesignPayload|DesignIr\b/.test(readFileSync(file, "utf8"))) consumers.push(file.replace(/\\/g, "/"));
      }
    }
    assert.deepEqual(consumers, [], `design plane must not be runtime-wired yet: ${consumers.join(", ")}`);
    // barrel re-export is the single import surface for the design contract.
    const barrel = readFileSync("packages/contracts/src/index.ts", "utf8");
    assert.match(barrel, /export\s+\*\s+from\s+"\.\/design\.js"/, "barrel re-exports the design contracts");
  });

  it("14x. FOUNDATION-21 Graph engine is pure, provider-free, single-authority and unwired", () => {
    // graph.ts (contracts) is BOTH the deterministic normalizer and the
    // subordinated validation layer over the F17 authority — there is NO core
    // engine file (F21 does no bytes/render IO, only pure data→IR). It must stay
    // IO-free, never duplicate an authority, never reach a provider, Figma/
    // FigJam/Mermaid/PlantUML or any renderer, and never be wired into the runtime.
    const strip = (s) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
    const gg = strip(readFileSync("packages/contracts/src/graph.ts", "utf8"));
    // purity: no network, no fs, no db, no env, no clock/random.
    assert.ok(!/fetch\s*\(|XMLHttpRequest|WebSocket|axios|node:http|node:https|node:net|node:dns/.test(gg), "graph.ts: no network IO (§13 pure)");
    assert.ok(!/node:fs|node:path|node:os|readFileSync|writeFileSync|from "pg"|DATABASE_URL|process\.env/.test(gg), "graph.ts: no filesystem/db/env (§13 pure)");
    assert.ok(!/Math\.random|randomUUID|new Date\(|Date\.now\(|performance\.now\(/.test(gg), "graph.ts: no clock/random (determinism §10)");
    // no provider (§19), no renderer/mermaid/figma (§18), no code exec (§25).
    assert.ok(!/OllamaProvider|AIGateway|ResourceGovernor|decideAdmission|provider\.infer|runControlledInference|11434|ollama|gateway/i.test(gg), "graph.ts: no AI/provider coupling (§19)");
    assert.ok(!/figma|FigJam|Mermaid|PlantUML/i.test(gg), "graph.ts: no diagram tool/renderer access (§18)");
    assert.ok(!/renderHtml|innerHTML|<html|toCss|createElement|document\.write|\.toSvg|React|Vue|Tailwind/i.test(gg), "graph.ts: no HTML/CSS/SVG/UI renderer (§18)");
    assert.ok(!/child_process|execSync|eval\s*\(|new Function/.test(gg), "graph.ts: no arbitrary code execution (§25)");
    // single authority: imports the root + validator but NEVER redeclares them.
    assert.ok(!/\b(interface|class)\s+(KelyosIr|Provenance)\b/.test(gg), "graph.ts: no re-declared F16 authority (§5)");
    assert.ok(!/\binterface\s+GraphIr\b/.test(gg), "graph.ts: GraphIr is a type alias (Omit), not a second root interface");
    assert.match(gg, /Omit<KelyosIr/, "GraphIr must narrow the SINGLE root via Omit — proof of subordination");
    assert.ok(!/export function (validateIr|validateKelyosIr)\b/.test(gg), "graph.ts: no second root validator authority");
    assert.ok(!/\bclass\s+\w*Validator\b/.test(gg), "graph.ts: no heavyweight validator class (§5)");
    // the graph layer COMPOSES the F17 authority (never beside it) + reuses the F18 hash.
    assert.match(gg, /import\s*\{[^}]*validateIr[^}]*\}\s*from\s*"\.\/validator\.js"/s, "graph.ts must import validateIr");
    assert.match(gg, /import\s*\{[^}]*hashContent[^}]*\}\s*from\s*"\.\/context\.js"/s, "graph.ts must reuse the single F18 canonical hash authority");
    const ggImports = [...new Set([...gg.matchAll(/from\s+"([^"]+)"/g)].map((m) => m[1]))].sort();
    assert.deepEqual(ggImports, ["./context.js", "./intelligence.js", "./validator.js"], "graph.ts may depend only on the existing F16/F17/F18 contract authorities (§5, zero new dependency)");
    // NO premature runtime wiring: the graph plane has no consumer outside
    // contracts until a future phase explicitly introduces it (§18/§22).
    const roots = ["packages/governor/src", "packages/runtime/src", "services/api/src", "packages/routing/src", "packages/tools/src", "packages/core/src"];
    const consumers = [];
    for (const root of roots) {
      for (const file of listTsFiles(root)) {
        if (/normalizeGraph|validateGraphIr|GraphPayload|GraphInput|GraphIr\b/.test(readFileSync(file, "utf8"))) consumers.push(file.replace(/\\/g, "/"));
      }
    }
    assert.deepEqual(consumers, [], `graph plane must not be runtime-wired yet: ${consumers.join(", ")}`);
    // barrel re-export is the single import surface for the graph contract.
    const barrel = readFileSync("packages/contracts/src/index.ts", "utf8");
    assert.match(barrel, /export\s+\*\s+from\s+"\.\/graph\.js"/, "barrel re-exports the graph contracts");
  });

  it("14y. FOUNDATION-22 Artifact foundation is pure, provider/Figma-free, single-authority and unwired", () => {
    // artifact.ts (contracts) is the Artifact CONTRACT + deterministic builder
    // over the single F17 authority. It declares FIGMA/MERMAID/… ONLY as
    // destination discriminants — it implements NO renderer, NO adapter, NO
    // Figma/network/fs/clock/random/provider access and is NOT runtime-wired.
    const strip = (s) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
    const aa = strip(readFileSync("packages/contracts/src/artifact.ts", "utf8"));
    // purity: no network, no fs, no db, no env, no clock/random.
    assert.ok(!/fetch\s*\(|XMLHttpRequest|WebSocket|axios|node:http|node:https|node:net|node:dns/.test(aa), "artifact.ts: no network IO (\u00a711/\u00a721)");
    assert.ok(!/node:fs|node:path|node:os|readFileSync|writeFileSync|from "pg"|DATABASE_URL|process\.env/.test(aa), "artifact.ts: no filesystem/db/env (\u00a711/\u00a722)");
    assert.ok(!/Math\.random|randomUUID|crypto\.getRandomValues|new Date\(|Date\.now\(|performance\.now\(/.test(aa), "artifact.ts: no clock/random (determinism \u00a713)");
    // no provider (§25), no REAL figma/mermaid integration (§11/\u00a726), no renderer/adapter impl (\u00a712/\u00a727/\u00a728), no code exec.
    assert.ok(!/OllamaProvider|AIGateway|ResourceGovernor|decideAdmission|provider\.infer|runControlledInference|11434|ollama|gateway/i.test(aa), "artifact.ts: no AI/provider coupling (\u00a725)");
    assert.ok(!/@figma|figma\.com|api\.figma|FigmaApi|FigmaAPI|from\s+"[^"]*figma/i.test(aa), "artifact.ts: no Figma SDK/endpoint integration (\u00a711) - FIGMA appears only as a declared destination type");
    assert.ok(ARTIFACT_TYPES.includes("FIGMA") && ARTIFACT_TYPES.includes("MERMAID"), "artifact.ts: the destination discriminants exist as DECLARATIONS (\u00a76)");
    assert.ok(!/renderHtml|innerHTML|document\.write|<html|<svg|toSvg|toCss|createElement|React|Vue|Tailwind/.test(aa), "artifact.ts: no HTML/SVG/CSS/UI renderer implementation (\u00a712/\u00a727)");
    assert.ok(!/export\s+(async\s+)?function\s+(render|materialize|adapt|push|upload|deliver)\b/.test(aa), "artifact.ts: no real renderer/adapter function body (\u00a712/\u00a728)");
    assert.ok(!/child_process|execSync|eval\s*\(|new Function/.test(aa), "artifact.ts: no arbitrary code execution (\u00a725)");
    // single authority: composes validateIr, reuses hashContent, NEVER redeclares a root.
    assert.ok(!/\b(interface|class)\s+(KelyosIr|Provenance)\b/.test(aa), "artifact.ts: no re-declared F16 authority (\u00a74)");
    assert.ok(!/interface\s+\w+\s+extends\s+KelyosIr\b/.test(aa), "artifact.ts: Artifact must NOT extend KelyosIr (no second IR root, \u00a720)");
    assert.ok(!/export function (validateIr|validateKelyosIr)\b/.test(aa), "artifact.ts: no second root validator authority (\u00a79)");
    assert.ok(!/\bclass\s+\w*Validator\b/.test(aa), "artifact.ts: no heavyweight validator class (\u00a79)");
    assert.match(aa, /import\s*\{[^}]*validateIr[^}]*\}\s*from\s*"\.\/validator\.js"/s, "artifact.ts must compose the single validateIr authority (\u00a79)");
    assert.match(aa, /import\s*\{[^}]*hashContent[^}]*\}\s*from\s*"\.\/context\.js"/s, "artifact.ts must reuse the single F18 canonical hash authority (\u00a713)");
    const aaImports = [...new Set([...aa.matchAll(/from\s+"([^"]+)"/g)].map((m) => m[1]))].sort();
    assert.deepEqual(aaImports, ["./context.js", "./intelligence.js", "./validator.js"], "artifact.ts may depend only on the existing F16/F17/F18 contract authorities (zero new dependency)");
    // NO premature runtime wiring: the artifact plane had NO runtime consumer
    // until FOUNDATION-41 wired the PROJECT slice, and FOUNDATION-50 explicitly
    // extended the SAME closed allowlist to a SECOND sanctioned vertical consumer
    // (the DOCUMENT slice). This is NOT a widening to "anything": the allowlist is
    // a fixed, ordered-agnostic set of EXACTLY the vertical slices authorized to
    // consume the generic artifact plane. A THIRD consumer (a stray call site, a
    // bypass, a new parallel path) re-adds to `consumers` and STILL FAILS.
    const roots = ["packages/governor/src", "packages/runtime/src", "services/api/src", "packages/routing/src", "packages/tools/src", "packages/core/src"];
    const SANCTIONED_ARTIFACT_CONSUMERS = ["services/api/src/document-vertical.ts", "services/api/src/project-vertical.ts"];
    const consumers = [];
    for (const root of roots) {
      for (const file of listTsFiles(root)) {
        if (/buildArtifact|validateArtifact|ARTIFACT_TYPES|ArtifactRenderer|ArtifactAdapter|ArtifactPayload|artifact_/.test(readFileSync(file, "utf8"))) consumers.push(file.replace(/\\/g, "/"));
      }
    }
    assert.deepEqual([...consumers].sort(), [...SANCTIONED_ARTIFACT_CONSUMERS].sort(), `the artifact plane has exactly the two sanctioned vertical-slice consumers (F41 PROJECT + F50 DOCUMENT): ${consumers.join(", ")}`);
    // barrel re-export is the single import surface for the artifact contract.
    const barrel = readFileSync("packages/contracts/src/index.ts", "utf8");
    assert.match(barrel, /export\s+\*\s+from\s+"\.\/artifact\.js"/, "barrel re-exports the artifact contracts");
  });

  it("14z. FOUNDATION-23 renderer/adapter plane is pure, single-authority and unwired", () => {
    // renderer.ts (contracts) is the Renderer/Adapter CONTRACT plane over the
    // single F22 Artifact authority. It realises a deterministic reference
    // renderer (renderArtifact) that produces a REPRESENTATION descriptor - it
    // implements NO real renderer, NO external adapter, NO Figma, NO network/fs/
    // clock/random/provider access and is NOT runtime-wired (mission F23).
    const strip = (s) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
    const rr = strip(readFileSync("packages/contracts/src/renderer.ts", "utf8"));
    // purity: no network, no fs, no db, no env, no clock/random, no code exec.
    assert.ok(!/fetch\s*\(|XMLHttpRequest|WebSocket|axios|node:http|node:https|node:net|node:dns/.test(rr), "renderer.ts: no network IO (\u00a710/\u00a722)");
    assert.ok(!/node:fs|node:path|node:os|readFileSync|writeFileSync|require\(|from "pg"|DATABASE_URL|process\.env/.test(rr), "renderer.ts: no filesystem/db/env (\u00a710/\u00a723)");
    assert.ok(!/Math\.random|randomUUID|crypto\.getRandomValues|new Date\(|Date\.now\(|performance\.now\(/.test(rr), "renderer.ts: no clock/random (determinism \u00a78)");
    assert.ok(!/child_process|execSync|eval\s*\(|new Function/.test(rr), "renderer.ts: no arbitrary code execution (\u00a715)");
    // no provider coupling (\u00a715), no Figma at all (\u00a711/\u00a725/\u00a726), no real markup renderer (\u00a711/\u00a725).
    assert.ok(!/OllamaProvider|AIGateway|ResourceGovernor|decideAdmission|runControlledInference|11434|ollama|openai|anthropic|gemini|\bmcp\b|gateway/i.test(rr), "renderer.ts: no AI/provider coupling (\u00a715)");
    assert.ok(!/figma/i.test(rr), "renderer.ts: no Figma SDK/endpoint/token - FIGMA is only a target discriminant supplied by callers (\u00a711)");
    assert.ok(!/renderHtml|innerHTML|document\.write|<html|<svg|toSvg|toHtml|toCss|createElement|React|Vue|Tailwind/.test(rr), "renderer.ts: no HTML/SVG/CSS/UI renderer implementation (\u00a711/\u00a725)");
    // no REAL external adapter function body (a pure descriptor builder is allowed).
    assert.ok(!/export\s+(async\s+)?function\s+(adapt|materialize|upload|push|deliver|toSvg|toHtml|toFigma)\b/.test(rr), "renderer.ts: no real external adapter/renderer function body (\u00a710/\u00a725)");
    // single authority: composes the artifact-layer validateArtifact, reuses
    // hashContent, NEVER re-declares the IR root / validator / artifact /
    // hash / provenance authorities (mission \u00a75/\u00a714/\u00a727/\u00a728/\u00a729).
    assert.ok(!/\bKelyosIr\b/.test(rr), "renderer.ts: references no second IR root (\u00a727)");
    assert.ok(!/interface\s+\w+\s+extends\s+KelyosIr\b/.test(rr), "renderer.ts: no IR-root extension (\u00a727)");
    assert.ok(!/\birType\s*:/.test(rr), "renderer.ts: introduces no new IR field/root; only sourceIrType (\u00a727)");
    assert.ok(!/export function (validateIr|validateKelyosIr)\b/.test(rr), "renderer.ts: no second IR validator authority (\u00a728)");
    assert.ok(!/\bclass\s+\w*Validator\b/.test(rr), "renderer.ts: no heavyweight validator class (\u00a728)");
    assert.ok(!/export\s+interface\s+Artifact\b/.test(rr), "renderer.ts: no second Artifact contract (\u00a729)");
    assert.ok(!/export\s+(const|function)\s+(ARTIFACT_TYPES|buildArtifact|validateArtifact)\b/.test(rr), "renderer.ts: no second artifact/hash authority (\u00a729)");
    assert.match(rr, /import\s*\{[^}]*validateArtifact[^}]*\}\s*from\s*"\.\/artifact\.js"/s, "renderer.ts must compose the single F22 artifact-layer validateAuthority (\u00a75/\u00a714)");
    assert.match(rr, /import\s*\{[^}]*hashContent[^}]*\}\s*from\s*"\.\/context\.js"/s, "renderer.ts must reuse the single F18 hash authority (\u00a75)");
    assert.ok(!/from\s+"\.\/validator\.js"/.test(rr), "renderer.ts must NOT import validateIr directly (artifact-layer gate only, no bypass \u00a75/\u00a714)");
    // contracts declared (mission \u00a76/\u00a77/\u00a710).
    assert.match(rr, /export interface RenderedArtifact\b/, "renderer.ts declares the unique RenderedArtifact contract (\u00a77)");
    assert.match(rr, /export interface ArtifactRendererContract\b/, "renderer.ts declares the Renderer contract (\u00a76)");
    assert.match(rr, /export interface ArtifactAdapterContract\b/, "renderer.ts declares the separate Adapter contract (\u00a710)");
    // exact import whitelist - only the existing contract authorities, zero new dependency.
    const rrImports = [...new Set([...rr.matchAll(/from\s+"([^"]+)"/g)].map((m) => m[1]))].sort();
    assert.deepEqual(rrImports, ["./artifact.js", "./context.js", "./intelligence.js"], "renderer.ts may depend only on the existing F16/F18/F22 contract authorities (zero new dependency)");
    // FOUNDATION-46 wired the renderer plane to the PROJECT slice; FOUNDATION-50
    // explicitly extended the SAME closed allowlist to a SECOND sanctioned runtime
    // consumer (the DOCUMENT slice). This mirrors the artifact plane (14y): the
    // allowlist is a fixed set of the authorized vertical slices, NOT a widening to
    // "anything". A THIRD consumer (a new renderer path, a stray call site, a
    // bypass) re-adds to `consumers` and STILL FAILS. The renderer.ts contract plane
    // above stays byte-free/pure (§11/§25).
    const roots = ["packages/governor/src", "packages/runtime/src", "services/api/src", "packages/routing/src", "packages/tools/src", "packages/core/src"];
    const SANCTIONED_RENDERER_CONSUMERS = ["services/api/src/document-vertical.ts", "services/api/src/project-vertical.ts"];
    const consumers = [];
    for (const root of roots) {
      for (const file of listTsFiles(root)) {
        if (/renderArtifact|RenderedArtifact|ArtifactRendererContract|ArtifactAdapterContract|describeTargetBinding|TargetBindingDescriptor|makeReferenceRenderer|rendered_/.test(readFileSync(file, "utf8"))) consumers.push(file.replace(/\\/g, "/"));
      }
    }
    assert.deepEqual([...consumers].sort(), [...SANCTIONED_RENDERER_CONSUMERS].sort(), `the renderer/adapter plane has exactly the two sanctioned vertical-slice consumers (F46 PROJECT + F50 DOCUMENT): ${consumers.join(", ")}`);
    // EVERY sanctioned consumer must REUSE the single F23 authority (never a
    // re-declared renderer): each imports renderArtifact + validateRenderedArtifact
    // and binds a rendered_<...> artifact through them, so F23 is load-bearing on
    // the serve path of BOTH slices.
    for (const consumer of SANCTIONED_RENDERER_CONSUMERS) {
      const pvSrc = readFileSync(consumer, "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
      assert.match(pvSrc, /import\s*\{[^}]*renderArtifact[^}]*validateRenderedArtifact[^}]*\}\s*from\s*"@kelyos\/contracts"/s, `${consumer} must reuse the single F23 renderArtifact + validateRenderedArtifact authority (§4)`);
      assert.ok(!/export\s+(function|const)\s+(renderArtifact|validateRenderedArtifact|makeReferenceRenderer)\b/.test(pvSrc), `${consumer} must NOT re-declare the F23 renderer authority (no second renderer §4)`);
    }
    // barrel re-export is the single import surface for the renderer contract.
    const barrel = readFileSync("packages/contracts/src/index.ts", "utf8");
    assert.match(barrel, /export\s+\*\s+from\s+"\.\/renderer\.js"/, "barrel re-exports the renderer contracts");
  });

  it("14aa. FOUNDATION-24 Voice plane is pure, provider/runtime-free, single-authority and unwired", () => {
    // voice.ts (contracts) is the Voice CONTRACT plane: VoiceInput ->
    // VoiceTranscription -> (voice-origin metadata) -> (AiResult F16) ->
    // VoiceResponse -> VoiceSynthesis. It implements NO STT, NO TTS, NO mic/
    // speaker, NO WebRTC/VAD/streaming, NO codec, NO voice provider/SDK, NO
    // network/fs/clock/random, and creates NO second runtime/Governor/Gateway/
    // permission system/AIRequest/AiResult (mission F24 §2/§19/§20/§21).
    const strip = (s) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
    const vv = strip(readFileSync("packages/contracts/src/voice.ts", "utf8"));
    // purity: no network / realtime IO, no filesystem/db/env, no clock/random, no exec.
    assert.ok(!/fetch\s*\(|XMLHttpRequest|WebSocket|WebRTC|RTCPeerConnection|getUserMedia|MediaRecorder|node:https?|node:net|node:dns/.test(vv), "voice.ts: no network/realtime IO (\u00a717/\u00a719/\u00a725)");
    assert.ok(!/node:fs|node:path|node:os|readFileSync|writeFileSync|require\(|from "pg"|DATABASE_URL|process\.env/.test(vv), "voice.ts: no filesystem/db/env (\u00a719/\u00a725)");
    assert.ok(!/Math\.random|randomUUID|crypto\.getRandomValues|new Date\(|Date\.now\(|performance\.now\(/.test(vv), "voice.ts: no clock/random (determinism \u00a715/\u00a716)");
    assert.ok(!/child_process|execSync|eval\s*\(|new Function/.test(vv), "voice.ts: no arbitrary code execution (\u00a719)");
    // no concrete voice provider / engine / SDK / secret / URL (\u00a719/\u00a725).
    assert.ok(!/kyutai|moshi|whisper|piper|hermes|elevenlabs|speechgpt|espeak|festival|transformers|\bonnx\b|ollama|openai|anthropic|gemini|11434|api[_-]?key|apikey|access[_-]?token|bearer\s|https?:\/\//i.test(vv), "voice.ts: no concrete voice provider/engine/SDK/secret/URL (\u00a719)");
    // no mandatory binary codec / PCM implementation dependency (\u00a76/\u00a710).
    assert.ok(!/\b(wavefile|lame|node-vad|webrtc|opus|flac)\b|Buffer\s*\(|Int16Array|Float32Array|ArrayBuffer/.test(vv), "voice.ts: no mandatory audio codec/PCM implementation dependency (\u00a76)");
    // single authority: reuses F16 provenance + F16 AiResult + F18 hash; NO second root.
    assert.ok(!/\b(interface|class)\s+(KelyosIr|Provenance|AiResult|AIRequest)\b/.test(vv), "voice.ts: no re-declared F16 authority (\u00a78/\u00a79/\u00a711)");
    assert.ok(!/export function (validateIr|validateKelyosIr|validateAiResult)\b/.test(vv), "voice.ts: no second IR/result validator authority (\u00a713)");
    assert.ok(!/\bclass\s+\w*Validator\b/.test(vv), "voice.ts: no heavyweight validator class (\u00a713)");
    assert.match(vv, /import\s*\{[^}]*hashContent[^}]*\}\s*from\s*"\.\/context\.js"/s, "voice.ts must reuse the single F18 hash authority (\u00a712)");
    assert.match(vv, /import\s*\{[^}]*validateProvenance[^}]*\}\s*from\s*"\.\/intelligence\.js"/s, "voice.ts must reuse the single F16 provenance authority (\u00a711)");
    assert.match(vv, /validateAiResult/, "voice.ts must reuse the single F16 AiResult authority, never a second one (\u00a79)");
    // no parallel voice runtime / orchestration / permission systems (\u00a720/\u00a721).
    assert.ok(!/\b(interface|class|function)\s+\w*(VoiceRuntime|VoiceOrchestrator|VoiceScheduler|VoiceExecutor|VoiceGovernor|VoiceGateway|VoicePermission|VoicePolicy|VoiceAuthorization)\b/.test(vv), "voice.ts: no second voice runtime/orchestration/permission authority (\u00a720/\u00a721)");
    // import whitelist: only the existing F16/F18 authorities; NOT validator.js
    // (no IR-validation bypass) and NOT the barrel (no self-import cycle).
    assert.ok(!/from\s+"\.\/validator\.js"/.test(vv), "voice.ts must NOT import validateIr (IR validation stays upstream, no bypass \u00a713)");
    assert.ok(!/from\s+"\.\/index\.js"/.test(vv), "voice.ts must NOT self-import the barrel (\u00a724)");
    const vvImports = [...new Set([...vv.matchAll(/from\s+"([^"]+)"/g)].map((m) => m[1]))].sort();
    assert.deepEqual(vvImports, ["./context.js", "./intelligence.js"], "voice.ts may depend only on the existing F16/F18 authorities (zero new dependency)");
    // NO premature runtime wiring: the voice plane has no consumer outside
    // contracts until a future phase explicitly introduces it (\u00a720).
    const roots = ["packages/governor/src", "packages/runtime/src", "services/api/src", "packages/routing/src", "packages/tools/src", "packages/core/src"];
    const consumers = [];
    for (const root of roots) {
      for (const file of listTsFiles(root)) {
        if (/buildVoiceInput|buildVoiceTranscription|buildVoiceResponse|buildVoiceSynthesis|validateVoiceInput|VoiceTranscription|VoiceSynthesis|VoiceRequestOrigin|describeVoiceRequestOrigin|voice_|transcription_|synthesis_/.test(readFileSync(file, "utf8"))) consumers.push(file.replace(/\\/g, "/"));
      }
    }
    assert.deepEqual(consumers, [], `voice plane must not be runtime-wired yet: ${consumers.join(", ")}`);
    // barrel re-export is the single import surface for the voice contract.
    const barrel = readFileSync("packages/contracts/src/index.ts", "utf8");
    assert.match(barrel, /export\s+\*\s+from\s+"\.\/voice\.js"/, "barrel re-exports the voice contracts");
  });

  it("14ab. FOUNDATION-25 business (CRM/ERP/Production) plane is pure, single-authority, runtime-free and unwired", () => {
    // business.ts (contracts) is the BUSINESS DOMAIN CONTRACT plane: BusinessParty
    // -> BusinessPartyRole -> BusinessItem -> CommercialDocument -> ProductionOrder
    // -> WorkItem -> BusinessResourceReference. It implements NO CRM/ERP/Production
    // runtime, NO scheduler/queue/worker, NO pricing/stock/accounting/invoicing/PDF,
    // NO database, NO network/fs/clock/random/provider, and creates NO second
    // tenant/provenance/hash/validator/Governor/Gateway/EventStore/ToolRegistry/
    // permission authority (mission F25 §11/§20/§21/§23/§24).
    const strip = (s) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
    const bb = strip(readFileSync("packages/contracts/src/business.ts", "utf8"));
    // purity: no network / realtime IO, no filesystem/db, no env, no clock/random, no exec.
    assert.ok(!/fetch\s*\(|XMLHttpRequest|WebSocket|node:https?|node:net|node:dns|axios/.test(bb), "business.ts: no network IO (\u00a723)");
    assert.ok(!/node:fs|node:path|node:os|readFileSync|writeFileSync|require\(|from "pg"|PostgreSQL|Supabase|Neon|DATABASE_URL|process\.env/.test(bb), "business.ts: no filesystem/db/env (\u00a712/\u00a723)");
    assert.ok(!/Math\.random|randomUUID|crypto\.getRandomValues|new Date\(|Date\.now\(|performance\.now\(/.test(bb), "business.ts: no clock/random (determinism \u00a77/\u00a715)");
    assert.ok(!/child_process|execSync|eval\s*\(|new Function/.test(bb), "business.ts: no arbitrary code execution (\u00a723)");
    // no AI/LLM/provider coupling, no UI/renderer/browser/API server (\u00a711/\u00a723).
    assert.ok(!/OllamaProvider|AIGateway|ResourceGovernor|decideAdmission|runControlledInference|11434|ollama|openai|anthropic|gemini|\bmcp\b|gateway/i.test(bb), "business.ts: no AI/provider coupling (\u00a723)");
    assert.ok(!/React|Vue|innerHTML|document\.|createElement|express|fastify|app\.(get|post)|createServer|listen\(/.test(bb), "business.ts: no UI/renderer/API server (\u00a723)");
    // no forbidden workflow/execution primitives (\u00a710/\u00a711/\u00a723): scheduler, MRP,
    // queue, worker, cron, IoT, machine control, automation engine.
    assert.ok(!/\b(scheduler|cron|\bqueue\b|worker|MRP|IoT|machine[_-]?control|orchestrat|automat(ion|e))\b/i.test(bb), "business.ts: no scheduler/queue/worker/MRP/IoT/automation primitive (\u00a710/\u00a723)");
    // no pricing/stock/accounting/invoicing/PDF/e-signature business logic (\u00a78/\u00a79/\u00a731).
    assert.ok(!/\b(calculate(Vat|Tax|Total|Price)|applyDiscount|postToLedger|generatePdf|createInvoice\(|chargePayment|reserveStock|\bdeprecat\w+)/i.test(bb), "business.ts: no pricing/VAT/accounting/PDF/payment/stock logic (\u00a78/\u00a79/\u00a731)");
    // single authority: reuses F16 provenance + F18 hash; NO second root.
    assert.ok(!/\b(interface|class)\s+(KelyosIr|Provenance|AiResult|AIRequest|Artifact|Document)\b/.test(bb), "business.ts: no re-declared F16/F22/F19 authority (\u00a713/\u00a715)");
    assert.ok(!/export function (validateIr|validateKelyosIr|validateAiResult|validateArtifact|validateDocument)\b/.test(bb), "business.ts: no second validator authority (\u00a714)");
    assert.ok(!/\bclass\s+\w*Validator\b/.test(bb), "business.ts: no heavyweight validator class (\u00a714)");
    assert.ok(!/function\s+(hashContent|businessHash|crmHash|erpHash|productionHash)\b/.test(bb), "business.ts: no second hash authority (\u00a715)");
    assert.match(bb, /import\s*\{[^}]*hashContent[^}]*\}\s*from\s*"\.\/context\.js"/s, "business.ts must reuse the single F18 hash authority (\u00a715)");
    assert.match(bb, /import\s*\{[^}]*validateProvenance[^}]*\}\s*from\s*"\.\/intelligence\.js"/s, "business.ts must reuse the single F16 provenance authority (\u00a713)");
    // no parallel CRM/ERP/Production runtime / governor / eventstore / permissions.
    assert.ok(!/\b(interface|class|function)\s+\w*(CrmRuntime|ErpRuntime|ProductionRuntime|CrmGovernor|ErpGovernor|ProductionGovernor|CrmEventStore|ErpEventStore|ProductionEventStore|CrmPermission|ErpPermission|ProductionPermission)\b/.test(bb), "business.ts: no parallel CRM/ERP/Production runtime/governor/eventstore/permission authority (\u00a711/\u00a720/\u00a721)");
    // import whitelist: only the existing F16/F18 authorities; NOT validator.js
    // (no IR-validation bypass) and NOT the barrel (no self-import cycle).
    assert.ok(!/from\s+"\.\/validator\.js"/.test(bb), "business.ts must NOT import validateIr (no validation bypass \u00a714)");
    assert.ok(!/from\s+"\.\/index\.js"/.test(bb), "business.ts must NOT self-import the barrel (\u00a727)");
    const bbImports = [...new Set([...bb.matchAll(/from\s+"([^"]+)"/g)].map((m) => m[1]))].sort();
    assert.deepEqual(bbImports, ["./context.js", "./intelligence.js"], "business.ts may depend only on the existing F16/F18 authorities (zero new dependency \u00a715)");
    // NO premature runtime wiring: the business plane has no consumer outside
    // contracts until a future phase explicitly introduces it (\u00a724).
    const roots = ["packages/governor/src", "packages/runtime/src", "services/api/src", "packages/routing/src", "packages/tools/src", "packages/core/src"];
    const consumers = [];
    for (const root of roots) {
      for (const file of listTsFiles(root)) {
        if (/buildBusinessParty|buildBusinessItem|buildCommercialDocument|buildProductionOrder|buildWorkItem|validateBusinessParty|BusinessPartyRole|CommercialDocument|ProductionOrder|party_|item_|cdoc_|prodorder_|workitem_/.test(readFileSync(file, "utf8"))) consumers.push(file.replace(/\\/g, "/"));
      }
    }
    assert.deepEqual(consumers, [], `business plane must not be runtime-wired yet: ${consumers.join(", ")}`);
    // barrel re-export is the single import surface for the business contract.
    const barrel = readFileSync("packages/contracts/src/index.ts", "utf8");
    assert.match(barrel, /export\s+\*\s+from\s+"\.\/business\.js"/, "barrel re-exports the business contracts");
  });

  it("14ac. FOUNDATION-26 Development Loop is a pure COMPOSITOR of the existing authorities, not a parallel one", () => {
    // loop.ts (contracts) is the FULL DEVELOPMENT LOOP COMPOSITION plane. It must
    // COMPOSE the single existing authorities (buildContextSnapshot F18, validateIr
    // F17, validateAiResult F16, buildArtifact/validateArtifact F22, renderArtifact/
    // validateRenderedArtifact F23, hashContent F18, the one F16 Provenance, the
    // tenantId convention) into one deterministic chain — and NEVER re-declare any
    // of them, never add a second Governor/Gateway/Validator/Context/Artifact/IR
    // root, never add a BusinessIR, never run a runtime/provider/renderer, never
    // touch network/fs/db/env/clock/random, and claim only CONTRACT_EXECUTED.
    const strip = (s) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
    const ll = strip(readFileSync("packages/contracts/src/loop.ts", "utf8"));
    // purity: no network / realtime IO, no filesystem/db/env, no clock/random, no exec.
    assert.ok(!/fetch\s*\(|XMLHttpRequest|WebSocket|node:https?|node:net|node:dns|axios/.test(ll), "loop.ts: no network IO (\u00a722)");
    assert.ok(!/node:fs|node:path|node:os|readFileSync|writeFileSync|require\(|from "pg"|PostgreSQL|Supabase|Neon|DATABASE_URL|process\.env/.test(ll), "loop.ts: no filesystem/db/env (\u00a722)");
    assert.ok(!/Math\.random|randomUUID|crypto\.getRandomValues|new Date\(|Date\.now\(|performance\.now\(/.test(ll), "loop.ts: no clock/random (determinism/idempotence \u00a716)");
    assert.ok(!/child_process|execSync|eval\s*\(|new Function/.test(ll), "loop.ts: no arbitrary code execution (\u00a722)");
    // no direct provider/AI/gateway coupling, no UI/renderer/browser/API server.
    assert.ok(!/OllamaProvider|AIGateway|ResourceGovernor|decideAdmission|runControlledInference|11434|ollama|openai|anthropic|gemini|\.chat\(|\.embeddings\(|\/v1\/models/i.test(ll), "loop.ts: no direct provider/gateway call — inference stays BLOCKED at the contract seam (\u00a78/\u00a722)");
    assert.ok(!/React|Vue|innerHTML|document\.|createElement|express|fastify|app\.(get|post)|createServer|listen\(/.test(ll), "loop.ts: no UI/renderer/API server (\u00a722)");
    // no execution primitive smuggled into the compositor.
    assert.ok(!/\b(scheduler|cron|\bqueue\b|\bworker\b|\bMRP\b|\bIoT\b|machine[_-]?control)/i.test(ll), "loop.ts: no scheduler/queue/worker/MRP/IoT primitive (\u00a722)");
    // SINGLE AUTHORITY: it must NOT re-declare any reused authority as a definition.
    assert.ok(!/\b(interface|class)\s+(KelyosIr|Provenance|AiResult|AIRequest|Artifact|RenderedArtifact|ContextSnapshot|DocumentIr|DesignIr|GraphIr)\b/.test(ll), "loop.ts: no re-declared authority contract (\u00a71/\u00a722)");
    assert.ok(!/export (function|const)\s+(validateIr|validateKelyosIr|validateAiResult|validateArtifact|validateRenderedArtifact|buildArtifact|buildContextSnapshot|renderArtifact|hashContent|canonicalize|makeProvenance|validateProvenance)\b/.test(ll), "loop.ts: no second validator/builder/hash authority — it composes them (\u00a718/\u00a722)");
    assert.ok(!/\bclass\s+\w*Validator\b/.test(ll), "loop.ts: no heavyweight validator class (\u00a718)");
    assert.ok(!/function\s+(loopHash|developmentHash|hashContent)\b/.test(ll), "loop.ts: no second hash authority (\u00a722)");
    // no NEW IR root / no BusinessIR (a domain model is not an IR root here \u00a79).
    assert.ok(!/\b(interface|type|const)\s+BusinessIR\b/.test(ll), "loop.ts: no new BusinessIR (\u00a79/\u00a722)");
    assert.ok(!/export const IR_TYPES/.test(ll), "loop.ts: no second IR type root (\u00a721/\u00a722)");
    // no parallel Governor/Gateway/EventStore/ToolRegistry/runtime.
    assert.ok(!/\b(interface|class|function)\s+\w*(DevelopmentRuntime|LoopRuntime|LoopGovernor|LoopGateway|LoopEventStore|LoopToolRegistry|ParallelOrchestrator)\b/.test(ll), "loop.ts: no parallel runtime/governor/gateway/eventstore/toolregistry (\u00a73/\u00a722)");
    // MANDATORY reuse: it COMPOSES the single authorities (proves compositor, not replacement).
    assert.match(ll, /import\s*\{[^}]*buildContextSnapshot[^}]*\}\s*from\s*"\.\/context\.js"/s, "loop.ts must reuse buildContextSnapshot (F18)");
    assert.match(ll, /import\s*\{[^}]*hashContent[^}]*\}\s*from\s*"\.\/context\.js"/s, "loop.ts must reuse the single F18 hash authority");
    assert.match(ll, /import\s*\{[^}]*validateAiResult[^}]*\}\s*from\s*"\.\/intelligence\.js"/s, "loop.ts must reuse validateAiResult (F16)");
    assert.match(ll, /import\s*\{[^}]*validateIr[^}]*\}\s*from\s*"\.\/validator\.js"/s, "loop.ts must reuse the single validateIr IR root (F17)");
    assert.match(ll, /import\s*\{[^}]*buildArtifact[^}]*validateArtifact[^}]*\}\s*from\s*"\.\/artifact\.js"/s, "loop.ts must reuse the single F22 artifact authority");
    assert.match(ll, /import\s*\{[^}]*renderArtifact[^}]*validateRenderedArtifact[^}]*\}\s*from\s*"\.\/renderer\.js"/s, "loop.ts must reuse the single F23 rendered contract");
    // import whitelist: exactly the modules whose authorities it composes; NOT the
    // barrel (no self-import cycle), NOT a re-declared authority module.
    assert.ok(!/from\s+"\.\/index\.js"/.test(ll), "loop.ts must NOT self-import the barrel (\u00a722)");
    const llImports = [...new Set([...ll.matchAll(/from\s+"([^"]+)"/g)].map((m) => m[1]))].sort();
    assert.deepEqual(llImports, ["./artifact.js", "./context.js", "./intelligence.js", "./renderer.js", "./validator.js"], "loop.ts may depend only on the existing single-authority modules it composes (zero new dependency \u00a722)");
    // the loop NEVER claims a real external execution: the literal false contract.
    assert.match(ll, /realInferenceProven:\s*false/, "loop.ts: realInferenceProven must be a literal false (a fixture is never a proof \u00a78/\u00a727)");
    assert.match(ll, /nature:\s*"CONTRACT_EXECUTED"/, "loop.ts: nature must be CONTRACT_EXECUTED (\u00a715)");
    // NO premature runtime wiring beyond the ONE sanctioned F27 bridge: the loop
    // has exactly one runtime consumer — services/api/src/development-loop.ts,
    // the FOUNDATION-27 governed integration point. This is NOT a weakening: the
    // scan still forbids the loop from being scattered across the runtime; a
    // second consumer (a new Governor/Gateway/provider path or a stray call site)
    // would re-add to `consumers` and fail. The bridge itself is guarded by 14ad.
    const roots = ["packages/governor/src", "packages/runtime/src", "services/api/src", "packages/routing/src", "packages/tools/src", "packages/core/src", "packages/data/src", "packages/security/src"];
    const SANCTIONED_LOOP_CONSUMER = "services/api/src/development-loop.ts";
    const consumers = [];
    for (const root of roots) {
      for (const file of listTsFiles(root)) {
        if (/runDevelopmentLoop|DevelopmentLoopInput|DevelopmentLoopResult|LOOP_STAGES|LOOP_CONTROL_ACTIONS|LOOP_VALIDATOR_VERSION|loop_/.test(readFileSync(file, "utf8"))) consumers.push(file.replace(/\\/g, "/"));
      }
    }
    assert.deepEqual(consumers, [SANCTIONED_LOOP_CONSUMER], `the development loop has exactly one sanctioned runtime consumer (F27): ${consumers.join(", ")}`);
    // barrel re-export is the single import surface for the loop contract.
    const barrel = readFileSync("packages/contracts/src/index.ts", "utf8");
    assert.match(barrel, /export\s+\*\s+from\s+"\.\/loop\.js"/, "barrel re-exports the development loop contract");
  });

  it("14ad. FOUNDATION-27 governed loop bridge is a thin wiring of EXISTING authorities, never a parallel one", () => {
    // development-loop.ts is the single sanctioned F27 integration point. It must
    // reuse the ONE runControlledInference (Governor -> Gateway -> provider) and
    // the ONE runDevelopmentLoop compositor, perform NO IO, construct NO parallel
    // authority, call provider.infer NEVER, re-declare NO existing contract, and
    // use NO clock/random (so it cannot contaminate the loop's determinism).
    const strip = (s) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
    const f = "services/api/src/development-loop.ts";
    const bl = strip(readFileSync(f, "utf8"));
    // no network / realtime IO, no fs/db/env, no clock/random, no exec.
    assert.ok(!/fetch\s*\(|XMLHttpRequest|WebSocket|node:https?|node:net|node:dns|axios/.test(bl), "bridge: no network IO (\u00a722)");
    assert.ok(!/node:fs|node:path|node:os|readFileSync|writeFileSync|from "pg"|DATABASE_URL|process\.env/.test(bl), "bridge: no filesystem/db/env (\u00a722)");
    assert.ok(!/Math\.random|randomUUID|crypto\.getRandomValues|new Date\(|Date\.now\(|performance\.now\(/.test(bl), "bridge: no clock/random so it never contaminates loop determinism (\u00a716/\u00a720)");
    assert.ok(!/child_process|execSync|eval\s*\(|new Function/.test(bl), "bridge: no arbitrary code execution (\u00a722)");
    // NEVER speaks Ollama nor constructs any parallel authority.
    assert.ok(!/\bOllamaProvider\b|11434|\/api\/(chat|generate|tags|ps)/i.test(bl), "bridge: must not touch Ollama directly (\u00a74/\u00a722)");
    assert.ok(!/new\s+(ResourceGovernor|AIGateway|ModelRegistry|ModelReservationLedger|EventStore|RunRegistry|DataStore|OllamaProvider)\b/.test(bl), "bridge: constructs no second authority (\u00a73/\u00a76/\u00a722)");
    assert.ok(!/\.infer\s*\(|decideAdmission\s*\(|\.decide\s*\(/.test(bl), "bridge: never calls provider.infer / re-enters admission (\u00a75/\u00a79)");
    // MANDATORY reuse: it wires the ONE controlled-inference runtime and the ONE loop compositor.
    assert.match(bl, /import\s*\{[^}]*runControlledInference[^}]*\}\s*from\s*"\.\/inference-engine\.js"/s, "bridge must reuse runControlledInference (F08)");
    assert.match(bl, /import\s*\{[^}]*runDevelopmentLoop[^}]*\}\s*from\s*"@kelyos\/contracts"/s, "bridge must reuse runDevelopmentLoop (F26)");
    assert.match(bl, /runControlledInference\s*\(/, "bridge must actually drive the governed inference runtime");
    assert.match(bl, /runDevelopmentLoop\s*\(/, "bridge must actually compose the F26 loop");
    // SINGLE AUTHORITY: no re-declared contract / no second runtime definition.
    assert.ok(!/\b(interface|type|class)\s+(KelyosIr|AiResult|Provenance|AIRequest|InferenceRequest|InferenceResult|ExecutionProof)\s*[{=]/.test(bl), "bridge: re-declares no existing authority contract (\u00a71/\u00a716/\u00a722)");
    assert.ok(!/export\s+(async\s+)?function\s+(runControlledInference|runDevelopmentLoop)\b/.test(bl), "bridge: never redefines the reused runtimes (\u00a73)");
    // HONESTY: the bridge can never promote a real-inference / real-model proof.
    assert.match(bl, /realInferenceProven:\s*false/, "bridge: realInferenceProven must be a literal false (\u00a715/\u00a727)");
    assert.match(bl, /realLocalModelInference:\s*false/, "bridge: realLocalModelInference must be a literal false (a test-seam is not a real model \u00a715)");
    // context is mapped as REFERENCES only (never raw payload), through the single F18 builder.
    assert.match(bl, /import\s*\{[^}]*buildContextSnapshot[^}]*\}\s*from\s*"@kelyos\/contracts"/s, "bridge must reuse buildContextSnapshot for the context mapping (\u00a77)");
    assert.match(bl, /snapshotToAiContext/, "bridge must expose the ContextSnapshot -> AIRequest.context mapping (\u00a77)");
  });

  it("14ae. FOUNDATION-29 durable read-back verifier is a strictly READ-ONLY node on the ONE persistence authority", () => {
    // execution-persistence.ts adds ONLY the \u00a77 read-back + integrity-verification
    // node. It must reuse the injected DataStorePort for READS (getRun/listEvents),
    // the ExecutionProof contract and the canonical EventStore vocabulary \u2014 and
    // construct nothing, write nothing, run no SQL/network/env/clock/fs, and never
    // become a second persistence or decision authority (a delegating read adapter).
    const strip = (s) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
    const f = "services/api/src/execution-persistence.ts";
    const src = strip(readFileSync(f, "utf8"));
    // Reuses the injected DataStorePort for READS only: no write surface is ever called.
    assert.ok(!/\.(insertRun|updateRun|appendEvent|reserveIdempotency|ensureTenant|complete|fail|queue|start|create)\s*\(/.test(src), "verifier: strictly read-back, never writes through the port (\u00a76/\u00a714)");
    assert.match(src, /\.getRun\s*\(/, "verifier must read back through the ONE authority getRun (\u00a712)");
    assert.match(src, /\.listEvents\s*\(/, "verifier must read back through the ONE authority listEvents (\u00a712)");
    // Constructs NO second authority and opens NO pool / connection.
    assert.ok(!/new\s+(DataStore|RunRegistry|EventStore|ApprovalStore|ResourceGovernor|AIGateway|ModelReservationLedger|OllamaProvider|Pool)\b/.test(src), "verifier: constructs no parallel authority or pool (\u00a74/\u00a76)");
    assert.ok(!/from "pg"|require\("pg"\)|createPool|new Pool|connectDataPlane/.test(src), "verifier: never opens a PostgreSQL pool (\u00a74)");
    // No SQL, no network/env/clock/random/fs/exec \u2014 it is a pure re-read + check.
    assert.ok(!/\bSELECT\s+.+\bFROM\b|\bINSERT\s+INTO\b|\bUPDATE\s+\w+\s+SET\b|\bDELETE\s+FROM\b/i.test(src), "verifier: contains no raw SQL (\u00a712)");
    assert.ok(!/fetch\s*\(|XMLHttpRequest|WebSocket|axios|node:https?|node:net|node:dns/.test(src), "verifier: no network IO");
    assert.ok(!/node:fs|node:path|node:os|readFileSync|writeFileSync|process\.env|DATABASE_URL/.test(src), "verifier: no filesystem/env (\u00a716)");
    assert.ok(!/Math\.random|randomUUID|crypto\.getRandomValues|new Date\(|Date\.now\(|performance\.now\(/.test(src), "verifier: no clock/random (read-back must not mutate or drift)");
    assert.ok(!/child_process|execSync|eval\s*\(|new Function/.test(src), "verifier: no code execution");
    // Reuses the single ExecutionProof contract \u2014 never re-declares it or a persistence row.
    assert.match(src, /import\s+type\s*\{\s*ExecutionProof\s*\}\s*from\s*"@kelyos\/contracts"/, "verifier must reuse the ExecutionProof contract (\u00a71)");
    assert.ok(!/\b(interface|type|class)\s+(ExecutionProof|RunRow|RunEventRow|TenantContext)\s*[{=</]/.test(src), "verifier: re-declares no existing persistence contract (\u00a76)");
    // Reuses the canonical event vocabulary for the integrity gate (\u00a76).
    assert.match(src, /isKnownEventType/, "verifier must reuse the canonical EventStore vocabulary (\u00a76)");
    // It is READ-ONLY by export surface: only the verifier, its checks and closed code set.
    const exports = [...src.matchAll(/export\s+(?:async\s+)?(?:function|const|type|interface)\s+(\w+)/g)].map((m) => m[1]).sort();
    assert.deepEqual(exports, ["DURABLE_VERIFY_CODES", "DurableExecutionVerification", "DurableProofChecks", "DurableVerifyCode", "verifyDurableExecution"].sort(), "verifier exposes only the read-back surface (no write/decision API)");
  });

  it("14af. FOUNDATION-41 PROJECT is ONE additive payload on the single IR authority — no second root/validator, one sanctioned consumer", () => {
    // PROJECT (F41) must be a NEW ADDITIVE irType/payload of the ONE KelyosIr
    // root, validated THROUGH validateIr, reusing the single F18 hash and the
    // F06 governance plane. This guard proves a SECOND PROJECT authority cannot
    // exist: it scans the whole source tree for the authority symbols and for a
    // re-declared root/validator, and pins the runtime consumer set to exactly
    // the ONE sanctioned F41 vertical slice.
    const strip = (s) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
    const pj = strip(readFileSync("packages/contracts/src/project.ts", "utf8"));

    // ADDITIVE, not a parallel root: PROJECT joins the single IR_TYPES enum, and
    // ProjectIr narrows the ONE root via Omit (never a new root interface).
    assert.ok(IR_TYPES.includes("PROJECT"), "PROJECT must be an additive member of the single IR_TYPES enum");
    assert.ok(!/\binterface\s+ProjectIr\b/.test(pj), "project.ts: ProjectIr is a type alias (Omit), not a second root interface");
    assert.match(pj, /Omit<KelyosIr/, "ProjectIr must narrow the SINGLE root via Omit — proof of subordination");
    assert.ok(!/\b(interface|class)\s+(KelyosIr|Provenance)\b/.test(pj), "project.ts: no re-declared F16 authority");
    assert.ok(!/export function (validateIr|validateKelyosIr)\b/.test(pj), "project.ts: no second root validator authority");
    assert.ok(!/\bclass\s+\w*Validator\b/.test(pj), "project.ts: no heavyweight validator class");
    assert.ok(!/export const IR_TYPES/.test(pj), "project.ts: declares no second IR-type root");

    // COMPOSES the single validateIr authority + reuses the single F18 hash.
    assert.match(pj, /import\s*\{[^}]*validateIr[^}]*\}\s*from\s*"\.\/validator\.js"/s, "project.ts must compose the single validateIr authority (never beside it)");
    assert.match(pj, /import\s*\{[^}]*hashContent[^}]*\}\s*from\s*"\.\/context\.js"/s, "project.ts must reuse the single F18 canonical hash authority");
    const pjImports = [...new Set([...pj.matchAll(/from\s+"([^"]+)"/g)].map((m) => m[1]))].sort();
    assert.deepEqual(pjImports, ["./context.js", "./intelligence.js", "./validator.js"], "project.ts may depend only on the existing F16/F17/F18 contract authorities (zero new dependency)");

    // Purity: the contract plane is deterministic and IO-free (no provider/LLM,
    // no network/fs/db/env, no clock/random, no code execution).
    assert.ok(!/fetch\s*\(|XMLHttpRequest|WebSocket|axios|node:http|node:https|node:net|node:dns/.test(pj), "project.ts: no network IO");
    assert.ok(!/node:fs|node:path|node:os|readFileSync|writeFileSync|from "pg"|DATABASE_URL|process\.env/.test(pj), "project.ts: no filesystem/db/env");
    assert.ok(!/Math\.random|randomUUID|crypto\.getRandomValues|new Date\(|Date\.now\(|performance\.now\(/.test(pj), "project.ts: no clock/random (determinism)");
    assert.ok(!/OllamaProvider|AIGateway|ResourceGovernor|decideAdmission|provider\.infer|runControlledInference|11434|ollama|gateway|figma/i.test(pj), "project.ts: no AI/provider/Figma coupling");
    assert.ok(!/child_process|execSync|eval\s*\(|new Function/.test(pj), "project.ts: no arbitrary code execution");

    // The governed lifecycle is a CLOSED vocabulary (five states) validated against
    // the enum — the SYSTEM owns workflow state, never a model.
    assert.deepEqual(
      [...PROJECT_STATUSES].sort(),
      ["APPROVED", "DENIED", "EXECUTED", "PROPOSED", "VALIDATION_REQUIRED"].sort(),
      "PROJECT lifecycle is exactly the five governed states",
    );

    // barrel re-export is the single import surface for the PROJECT contract.
    const barrel = readFileSync("packages/contracts/src/index.ts", "utf8");
    assert.match(barrel, /export\s+\*\s+from\s+"\.\/project\.js"/, "barrel re-exports the PROJECT contract");

    // SINGLE AUTHORITY — DETECT A SECOND ONE (mission F41 §16): scan the whole
    // source tree; exactly ONE file (contracts/project.ts) may DEFINE the project
    // authority symbols. A parallel project.ts / validateProjectIr elsewhere fails.
    const authorityRoots = [
      "packages/contracts/src", "packages/core/src", "packages/data/src", "packages/governor/src",
      "packages/routing/src", "packages/runtime/src", "packages/security/src", "packages/tools/src",
      "services/api/src",
    ];
    const DEFINES_AUTHORITY = /export\s+(async\s+)?(function\s+(validateProjectIr|buildProjectIr)\b|interface\s+ProjectPayload\b|type\s+ProjectIr\b|const\s+PROJECT_STATUSES\b)/;
    const authorities = [];
    for (const root of authorityRoots) {
      for (const file of listTsFiles(root)) {
        if (DEFINES_AUTHORITY.test(strip(readFileSync(file, "utf8")))) authorities.push(file.replace(/\\/g, "/"));
      }
    }
    assert.deepEqual(authorities, ["packages/contracts/src/project.ts"], `PROJECT has exactly one defining authority module (a second would be a fork): ${authorities.join(", ")}`);

    // ONE sanctioned runtime consumer of the PROJECT plane (mirrors 14u/14y):
    // a second wired consumer would re-add to `consumers` and fail.
    const consumerRoots = ["packages/governor/src", "packages/runtime/src", "services/api/src", "packages/routing/src", "packages/tools/src", "packages/core/src"];
    const SANCTIONED_PROJECT_CONSUMER = "services/api/src/project-vertical.ts";
    const consumers = [];
    for (const root of consumerRoots) {
      for (const file of listTsFiles(root)) {
        if (/validateProjectIr|buildProjectIr|ProjectPayload|ProjectIr\b|PROJECT_STATUSES/.test(readFileSync(file, "utf8"))) consumers.push(file.replace(/\\/g, "/"));
      }
    }
    assert.deepEqual(consumers, [SANCTIONED_PROJECT_CONSUMER], `the PROJECT plane has exactly one sanctioned runtime consumer (F41 vertical slice): ${consumers.join(", ")}`);

    // That consumer must not build a second authority or bypass the tool door.
    const sl = strip(readFileSync("services/api/src/project-vertical.ts", "utf8"));
    assert.ok(!/new\s+(DataStore|RunRegistry|EventStore|ApprovalStore|ToolRegistry|ToolExecutor|ToolPlaneOperator|ResourceGovernor|AIGateway|ModelReservationLedger|Pool)\b/.test(sl), "slice: constructs no parallel authority");
    assert.ok(!/from "pg"|createPool|new Pool|connectDataPlane|\bSELECT\s+.+\bFROM\b/i.test(sl), "slice: no direct db/sql (persistence stays the DataStorePort)");
    assert.ok(!/fetch\s*\(|XMLHttpRequest|WebSocket|axios|node:https?|node:net|node:dns|node:fs|node:path|process\.env|DATABASE_URL/.test(sl), "slice: no network/fs/env IO");
    assert.ok(!/Math\.random|randomUUID|new Date\(|Date\.now\(|performance\.now\(/.test(sl), "slice: no clock/random (determinism)");
    assert.ok(!/OllamaProvider|AIGateway|provider\.infer|runControlledInference|decideAdmission|11434|ollama/i.test(sl), "slice: never calls a model/provider (LLM is DEFERRED, never mocked)");
    assert.ok(!/export function (validateIr|validateKelyosIr|validateProjectIr|buildProjectIr|buildArtifact)\b/.test(sl), "slice: re-declares no contract authority");
    assert.match(sl, /operator\.execute\s*\(/, "slice reaches the tool plane ONLY through the single injected Operator (guard 14j)");
  });

  it("14ag. FOUNDATION-50 DOCUMENT vertical slice reuses authorities, adds no second authority, and is PROJECT-free", () => {
    // The second governed vertical slice (DOCUMENT) must insert itself into the
    // EXISTING generic authorities and never fork a parallel one (mission F50 §3).
    // This guard proves: (a) document-vertical.ts constructs no second authority,
    // (b) it re-declares no contract authority, (c) it reaches the tool plane ONLY
    // through the injected Operator, (d) it is deterministic + IO-free + LLM-free,
    // and (e) it references NO PROJECT symbol — the honest PROJECT-isolation proof
    // (F50 §14 S7): a second capability that needed PROJECT would couple here.
    const strip = (s) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
    const dv = strip(readFileSync("services/api/src/document-vertical.ts", "utf8"));

    // (a) no parallel authority constructed — it runs entirely on the injected plane.
    assert.ok(!/new\s+(DataStore|RunRegistry|EventStore|ApprovalStore|ToolRegistry|ToolExecutor|ToolPlaneOperator|ResourceGovernor|AIGateway|ModelReservationLedger|Pool)\b/.test(dv), "document slice: constructs no parallel authority");
    // (b) re-declares no contract authority (validators/builders/renderers/hash/root).
    assert.ok(!/export\s+(async\s+)?function\s+(validateIr|validateKelyosIr|validateDocumentIr|buildArtifact|renderArtifact|validateRenderedArtifact|extractDocument|hashContent|buildDocumentIr)\b/.test(dv), "document slice: re-declares no contract authority");
    assert.ok(!/\b(interface|class)\s+(KelyosIr|Provenance|DocumentIr|DocumentPayload)\b/.test(dv), "document slice: declares no second IR root/payload authority");
    assert.ok(!/export\s+(const|function)\s+(DocumentArtifactBuilder|SecondArtifactBuilder|CapabilityArtifact|documentRenderer)\b/.test(dv), "document slice: no parallel artifact/renderer authority (F50 §8/§9)");
    // (c) reaches the tool plane ONLY through the single injected Operator (guard 14j).
    assert.match(dv, /operator\.execute\s*\(/, "document slice reaches the tool plane ONLY through the single injected Operator");
    // (d) deterministic + IO-free + LLM-free (no clock/random, no net/fs/db/env, no provider).
    assert.ok(!/Math\.random|randomUUID|crypto\.getRandomValues|new Date\(|Date\.now\(|performance\.now\(/.test(dv), "document slice: no clock/random (determinism)");
    assert.ok(!/fetch\s*\(|XMLHttpRequest|WebSocket|axios|node:https?|node:net|node:dns|node:fs|node:path|node:os|process\.env|from "pg"|DATABASE_URL/.test(dv), "document slice: no network/fs/db/env IO");
    assert.ok(!/OllamaProvider|AIGateway|provider\.infer|runControlledInference|decideAdmission|11434|ollama/i.test(dv), "document slice: never calls a model/provider (deterministic, no LLM F50 §16)");
    assert.ok(!/child_process|execSync|eval\s*\(|new Function/.test(dv), "document slice: no arbitrary code execution");
    // persistence stays the injected DataStorePort (no raw SQL).
    assert.ok(!/createPool|new Pool|connectDataPlane|\bSELECT\s+.+\bFROM\b/i.test(dv), "document slice: no direct db/sql (persistence stays the DataStorePort)");

    // (e) PROJECT ISOLATION — the DOCUMENT slice references NO PROJECT symbol. If it
    // did, the second capability would be a hidden second PROJECT (F50 §4/§14 S7).
    assert.ok(!/\bPROJECT_TOOL_ID\b|\bProjectIr\b|\bProjectPayload\b|\bbuildProjectIr\b|\bvalidateProjectIr\b|\bPROJECT_STATUSES\b|project-vertical/.test(dv), "document slice: references no PROJECT symbol (PROJECT isolation F50 S7)");

    // The DOCUMENT tool is registered on the EXISTING registry (composition root),
    // never a second tool plane: exactly one registerDocumentTool call site wires it.
    const serverSrc = strip(readFileSync("services/api/src/server.ts", "utf8"));
    assert.match(serverSrc, /registerDocumentTool\(registry\)/, "document tool registers on the EXISTING registry (no second tool plane)");
    assert.ok((serverSrc.match(/new\s+ToolRegistry\(/g) || []).length === 1, "server constructs exactly one ToolRegistry (document slice reuses it)");
    assert.ok((serverSrc.match(/new\s+ToolPlaneOperator\(/g) || []).length === 1, "server constructs exactly one ToolPlaneOperator (document slice reuses it)");
    assert.ok((serverSrc.match(/new\s+ToolExecutor\(/g) || []).length === 1, "server constructs exactly one ToolExecutor (document slice reuses it)");
    // one HTTP server only: the document routes attach to the existing server, no
    // createServer/addListener/second port is introduced for the slice.
    assert.ok((serverSrc.match(/createServer\s*\(/g) || []).length === 1, "server keeps a single HTTP server (no second server F50 §10)");
  });

  it("14ah. FOUNDATION-51 generic execution spine is the ONE capability-free ExecutionProof derivation door", () => {
    // FOUNDATION-51 consolidates the previously-duplicated vertical proofFrom into a
    // SINGLE generic module. This guard proves the durable invariants: (a) the spine
    // is capability-free + IO-free + deterministic + reuses only the generic read +
    // proof contracts; (b) it constructs NO parallel authority and re-declares NO
    // existing authority; (c) it is the ONE derivation door — exactly one definition
    // tree-wide and NEITHER vertical still carries a private proofFrom (zero
    // duplicated authority, F51 §8); (d) BOTH real consumers import + call it.
    const strip = (s) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
    const spinePath = "services/api/src/execution-spine.ts";
    const spine = strip(readFileSync(spinePath, "utf8"));

    // (a) capability-free: the generic core knows NO concrete capability (§5/§18-E).
    assert.ok(!/\bPROJECT\b|\bDOCUMENT\b|\bCRM\b|\bERP\b|project\.materialize|document\.materialize/.test(spine), "execution spine: references no capability concept (§5)");
    // zero new dependency: only the existing generic data + contracts authorities.
    const spineImports = [...new Set([...spine.matchAll(/from\s+"([^"]+)"/g)].map((m) => m[1]))].sort();
    assert.deepEqual(spineImports, ["@kelyos/contracts", "@kelyos/data"], "execution spine may depend only on the existing generic data + contracts authorities (§8)");
    // reads ONLY through the single DataStorePort surface.
    assert.match(spine, /\.getRun\s*\(/, "spine reads through the ONE authority getRun (§9)");
    assert.match(spine, /\.listEvents\s*\(/, "spine reads through the ONE authority listEvents (§9)");
    assert.match(spine, /import\s+type\s*\{\s*ExecutionProof\s*\}\s*from\s*"@kelyos\/contracts"/, "spine reuses the single ExecutionProof contract (§9)");
    // (b) no parallel authority constructed, no re-declared authority/type.
    assert.ok(!/new\s+(DataStore|RunRegistry|EventStore|ApprovalStore|ToolRegistry|ToolExecutor|ToolPlaneOperator|ResourceGovernor|AIGateway|ModelReservationLedger|Pool)\b/.test(spine), "spine constructs no parallel authority (§8)");
    assert.ok(!/\b(interface|type|class)\s+(ExecutionProof|RunRow|RunEventRow|TenantContext|DataStorePort|KelyosIr)\s*[{=</]/.test(spine), "spine re-declares no existing contract authority (§8)");
    assert.ok(!/export\s+(async\s+)?function\s+(validateIr|validateKelyosIr|buildArtifact|renderArtifact|hashContent)\b/.test(spine), "spine re-declares no validator/builder/hash authority (§8)");
    // deterministic + IO-free + fail-closed (no clock/random/net/fs/env/sql).
    assert.ok(!/Math\.random|randomUUID|crypto\.getRandomValues|new Date\(|Date\.now\(|performance\.now\(/.test(spine), "spine: no clock/random (determinism)");
    assert.ok(!/fetch\s*\(|XMLHttpRequest|WebSocket|axios|node:https?|node:net|node:dns|node:fs|node:path|node:os|process\.env|from "pg"|DATABASE_URL|\bSELECT\s+.+\bFROM\b/i.test(spine), "spine: no network/fs/db/env IO or raw SQL (§8)");
    assert.match(spine, /catch\s*\{[\s\S]*?return null/, "spine is fail-closed: an unreadable/foreign run yields null, never a fabricated proof (§9)");
    // the ONE derivation surface it exposes.
    const spineExports = [...spine.matchAll(/export\s+(?:async\s+)?function\s+(\w+)/g)].map((m) => m[1]).sort();
    assert.deepEqual(spineExports, ["deriveExecutionProof"], "spine exposes exactly one derivation door");

    // (c) SINGLE derivation door tree-wide — a second definition would be a fork (§8).
    const doorDefs = [];
    for (const file of listTsFiles("services/api/src")) {
      if (/export\s+(?:async\s+)?function\s+deriveExecutionProof\b/.test(strip(readFileSync(file, "utf8")))) doorDefs.push(file.replace(/\\/g, "/"));
    }
    assert.deepEqual(doorDefs, [spinePath], `exactly one ExecutionProof derivation door exists (a second would duplicate the authority): ${doorDefs.join(", ")}`);

    // (d) BOTH real consumers import + call the shared door, and NEITHER keeps a
    // private proofFrom — this is the "zero duplicated authority" proof (F51 §1/§8).
    for (const consumer of ["services/api/src/project-vertical.ts", "services/api/src/document-vertical.ts"]) {
      const src = strip(readFileSync(consumer, "utf8"));
      assert.match(src, /import\s*\{\s*deriveExecutionProof\s*\}\s*from\s*"\.\/execution-spine\.js"/, `${consumer} must import the shared generic derivation door (§5)`);
      assert.match(src, /deriveExecutionProof\s*\(/, `${consumer} must call the shared generic derivation door (§9)`);
      assert.ok(!/function\s+proofFrom\b/.test(src), `${consumer} must NOT retain a private proofFrom (duplicated authority removed, F51 §8)`);
    }
  });

  it("14ai. STATE-05 edge identity is a SUBORDINATE node:crypto mechanism that adds NO second authority and derives the tenant from the authenticated edge (I1/I7/I8/I12)", () => {
    const strip = (s) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
    const id = strip(readFileSync("services/api/src/identity.ts", "utf8"));

    // (a) identity enters ONLY through node:crypto — no data/tools/governance/http/pg surface.
    const idImports = [...new Set([...id.matchAll(/from\s+"([^"]+)"/g)].map((m) => m[1]))].sort();
    assert.deepEqual(idImports, ["node:crypto"], "identity depends only on node:crypto (it is not a data/governance/tool/server authority)");
    // (b) it constructs NO authority and re-declares NO existing contract.
    assert.ok(!/new\s+(DataStore|RunRegistry|EventStore|ApprovalStore|ToolRegistry|ToolExecutor|ToolPlaneOperator|ResourceGovernor|AIGateway|ModelReservationLedger|Pool)\b/.test(id), "identity constructs no parallel authority");
    assert.ok(!/\b(interface|type|class)\s+(TenantContext|DataStorePort|ExecutionProof|KelyosIr|ApplicationCommand|RunRow)\b/.test(id), "identity re-declares no existing contract/authority");
    // (c) single server + no db + no env + no raw SQL (I1 preserved, persistence stays the DataStorePort).
    assert.ok(!/node:http|createServer|\.listen\(/.test(id), "identity opens no HTTP server (single-server invariant I1)");
    assert.ok(!/from "pg"|DATABASE_URL|\bSELECT\s+.+\bFROM\b/i.test(id), "identity touches no database or raw SQL");
    assert.ok(!/process\.env/.test(id), "identity reads no environment (the composition root supplies bindings)");
    // (d) HONESTY: no fabricated authenticated state; REAL verification; fail-closed.
    assert.ok(!/\bauthenticated\s*[=:]\s*true\b/.test(id), "identity never fabricates an authenticated state (I12)");
    assert.match(id, /createHmac\("sha256"/, "token verification is a real HMAC-SHA256 signature check");
    assert.match(id, /timingSafeEqual/, "signature + credential comparisons are constant-time");
    assert.match(id, /scryptSync/, "credential verification uses a real scrypt KDF (not a header trust)");
    assert.ok(/return null/.test(id), "verification fails closed to null, never to a success");
    assert.match(id, /TENANT_MISMATCH/, "the edge produces a deterministic TENANT_MISMATCH code (I8)");

    // (e) server wires identity at the edge and derives the tenant from the VERIFIED identity.
    const srv = strip(readFileSync("services/api/src/server.ts", "utf8"));
    assert.match(srv, /from\s*"\.\/identity\.js"/, "server consumes the edge identity module");
    assert.match(srv, /authenticateEdge\s*\(/, "server performs real edge authentication (authenticateEdge)");
    assert.match(srv, /docGuard\(/, "server guards the DOCUMENT vertical at the edge");
    assert.match(srv, /error:\s*guard\.error/, "server surfaces the edge error code (incl TENANT_MISMATCH) verbatim (I8)");
    assert.match(srv, /guard\.identity\.tenantId/, "guarded DOCUMENT routes use the AUTHENTICATED tenant, not the body/query value (I7)");
    assert.match(srv, /docGuard\(req,\s*tenantId,\s*"document:write"\)/, "DOCUMENT write is edge-guarded with a required scope");
    assert.match(srv, /authRuntime\.scopesFor/, "authorization is derived from authenticated scopes (Phase 5), not a blanket grant");
    assert.ok((srv.match(/createServer\s*\(/g) || []).length === 1, "edge identity keeps exactly ONE HTTP server (I1)");
    assert.ok(!/createServer\s*\([^)]*\)\.listen|new\s+Server\b/.test(srv), "no second server is introduced for identity");
  });

  it("14aj. FOUNDATION-58 AGENT runtime is a pure CONTRACT + a COMPOSITOR of the ONE governed loop (no second authority, NO-LLM, S3 additive)", () => {
    const strip = (s) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");

    // ===== (1) contracts/agent.ts is the S3 actor VOCABULARY: PURE, deterministic,
    // NO-LLM, no IO, and it REUSES the single F10 Goal/Plan/PlanStep + F18 hash and
    // F16 UNKNOWN/isSerializable authorities WITHOUT re-declaring any of them. =====
    const ac = strip(readFileSync("packages/contracts/src/agent.ts", "utf8"));
    assert.ok(!/fetch\s*\(|XMLHttpRequest|WebSocket|axios|node:https?|node:net|node:dns/.test(ac), "agent.ts: no network IO");
    assert.ok(!/node:fs|node:path|node:os|readFileSync|writeFileSync|from "pg"|PostgreSQL|DATABASE_URL|process\.env/.test(ac), "agent.ts: no filesystem/db/env IO");
    assert.ok(!/Math\.random|randomUUID|crypto\.getRandomValues|new Date\(|Date\.now\(|performance\.now\(|nowIso/.test(ac), "agent.ts: no clock/random (content-addressed determinism/idempotence \u00a721)");
    assert.ok(!/child_process|execSync|eval\s*\(|new Function/.test(ac), "agent.ts: no arbitrary code execution");
    assert.ok(!/AIGateway|ResourceGovernor|OllamaProvider|11434|\/api\/(chat|generate)|\.infer\s*\(|runControlledInference|decideAdmission|ollama|openai|anthropic|gemini/i.test(ac), "agent.ts: NO-LLM \u2014 references no model/gateway/provider (\u00a75)");
    // it must NOT re-declare any reused F10/F16/F17 authority as a definition.
    assert.ok(!/\b(interface|type|class)\s+(Goal|Plan|PlanStep|StepState|ExecutionProof|ValidationResult|KelyosIr|Provenance)\b/.test(ac), "agent.ts: re-declares no F10/F16 authority (Agent Plan IS a Goal+Plan by reference \u00a74)");
    assert.ok(!/function\s+(hashContent|canonicalize)\b/.test(ac), "agent.ts: no second hash authority (reuses F18 hashContent)");
    // mandatory reuse of the single hash + sentinel authorities.
    assert.match(ac, /import\s*\{[^}]*hashContent[^}]*\}\s*from\s*"\.\/context\.js"/, "agent.ts must reuse the ONE F18 hashContent authority");
    assert.match(ac, /import\s*\{[^}]*UNKNOWN[^}]*isSerializable[^}]*\}\s*from\s*"\.\/intelligence\.js"/, "agent.ts must reuse the F16 UNKNOWN + isSerializable");
    // NO runtime barrel import (only `import type` is allowed to avoid a cycle).
    assert.ok(!/import\s*\*\s*from\s*"\.\/index\.js"/.test(ac), "agent.ts: no namespace barrel import");
    assert.ok(!/import\s*\{[^}]*\}\s*from\s*"\.\/index\.js"/.test(ac), "agent.ts: barrel import must be type-only (no runtime self-cycle)");
    const acImports = [...new Set([...ac.matchAll(/from\s+"([^"]+)"/g)].map((m) => m[1]))].sort();
    assert.deepEqual(acImports, ["./context.js", "./index.js", "./intelligence.js"], "agent.ts may depend only on the existing single-authority modules it composes");
    // the S3 actor vocabulary it adds (additive, no parallel machine).
    assert.match(ac, /export const AGENT_RUN_STATUSES/, "agent.ts defines the explicit AgentRun status machine (\u00a721)");
    assert.match(ac, /export const ALLOWED_AGENT_RUN_TRANSITIONS/, "agent.ts declares the guarded transition table");
    assert.match(ac, /export function transitionAgentRun/, "agent.ts exposes the guarded transition (never a silent transition)");
    assert.match(ac, /export function agentRunIdFor/, "agent.ts exposes the content-addressed run id (idempotent replay)");
    assert.ok(!/\b(interface|class|function)\s+\w*(AgentExecutor|AgentGovernor|AgentStore|AgentApprovalStore|AgentEventStore|AgentToolRegistry|ParallelAgentLoop)\b/.test(ac), "agent.ts: no parallel executor/governor/store authority (\u00a710)");
    // barrel re-export is the single import surface for the agent contract.
    const barrel = readFileSync("packages/contracts/src/index.ts", "utf8");
    assert.match(barrel, /export\s+\*\s+from\s*"\.\/agent\.js"/, "barrel re-exports the FOUNDATION-58 agent contract");

    // ===== (2) services/api/agent-runtime.ts is a COMPOSITOR, NOT A NEW AUTHORITY. =====
    const f = "services/api/src/agent-runtime.ts";
    const rt = strip(readFileSync(f, "utf8"));
    // NO-LLM-FIRST: never a model, gateway, provider or model path.
    assert.ok(!/AIGateway|ResourceGovernor|OllamaProvider|11434|\/api\/(chat|generate)|\.infer\s*\(|runControlledInference|decideAdmission|ollama|openai|anthropic|gemini/i.test(rt), "composer: NO-LLM \u2014 calls no model/gateway/provider (\u00a75/\u00a710)");
    assert.ok(!/from\s+"@kelyos\/(governor|runtime)"/.test(rt), "composer: imports no governor/runtime model plane");
    assert.ok(!/fetch\s*\(|XMLHttpRequest|WebSocket|axios|node:https?|node:net|node:dns/.test(rt), "composer: no network IO");
    assert.ok(!/node:fs|node:path|node:os|readFileSync|writeFileSync|process\.env/.test(rt), "composer: no filesystem/env IO");
    // persistence stays the injected DataStorePort \u2014 no raw SQL, no pool, no second store.
    assert.ok(!/from "pg"|require\("pg"\)|createPool|new Pool|connectDataPlane|DATABASE_URL|\bSELECT\s+.+\bFROM\b|\bINSERT\s+INTO\b|\bUPDATE\s+\w+\s+SET\b|\bDELETE\s+FROM\b/i.test(rt), "composer: no direct db/sql (persistence stays the DataStorePort \u00a723)");
    // constructs NO parallel authority \u2014 it drives only the injected ones.
    assert.ok(!/new\s+(DataStore|RunRegistry|EventStore|ApprovalStore|ToolRegistry|ToolExecutor|ToolPlaneOperator|ResourceGovernor|AIGateway|ModelReservationLedger|Pool)\b/.test(rt), "composer: constructs no parallel authority (\u00a710)");
    assert.ok(!/\b(class|interface)\s+\w*(AgentExecutor|AgentGovernor|AgentStore|AgentApprovalStore|AgentEventStore|AgentToolRegistry|ParallelAgentLoop)\b/.test(rt), "composer: defines no forbidden Agent parallel-authority type (\u00a710)");
    // re-declares no existing contract authority.
    assert.ok(!/\b(interface|type)\s+(AgentRun|AgentProfile|Goal|Plan|PlanStep|ExecutionProof|DataStorePort|TenantContext|RunRow)\s*[{=</]/.test(rt), "composer: re-declares no existing contract authority (imports them by reference \u00a74)");
    // COMPOSITION of the SINGLE governed loop is MANDATORY (proves compositor, not replacement).
    assert.match(rt, /import\s*\{[^}]*runOrchestration[^}]*\}\s*from\s*"\.\/orchestration\.js"/s, "composer must import the ONE runOrchestration loop (F10)");
    assert.match(rt, /runOrchestration\s*\(/, "composer must actually drive the single governed loop");
    assert.ok(!/export\s+(async\s+)?function\s+runOrchestration\b/.test(rt), "composer must NEVER redefine runOrchestration (a second loop would be a fork \u00a710)");
    // reuses the ONE tool-discovery door + the ONE F56 context assembler (no parallel plane).
    assert.match(rt, /operator\.discover\s*\(/, "composer reuses the single Operator.discover door (\u00a711)");
    assert.ok(!/registry\.(get|list|register)\s*\(|executor\.execute\s*\(/.test(rt), "composer never bypasses the Operator to reach registry/executor directly (\u00a710/14j)");
    assert.match(rt, /assembleCognitiveContext\s*\(/, "composer reuses the single F56 CognitiveContext assembler (\u00a715)");
    // tenant authority is server-controlled (never a client-supplied value).
    assert.match(rt, /resolveTenant:\s*\(\)\s*=>\s*ctx\.tenantId/, "composer fixes orchestration tenant from the verified principal, not a client value (\u00a77)");
    // deterministic planner reuse (no clock/random ids leaking into the plan identity).
    assert.match(rt, /agentRunIdFor\s*\(/, "composer uses the content-addressed agentRunId (idempotence \u00a721)");
    assert.match(rt, /plannerPlanIdFor\s*\(/, "composer uses deterministic planner ids (NO-LLM, replayable \u00a78)");
    // export surface: only the composer API, no execution/governance primitive smuggled out.
    const rtExports = [...rt.matchAll(/export\s+(?:async\s+)?(?:function|const|interface|type)\s+(\w+)/g)].map((m) => m[1]);
    for (const required of ["runAgent", "approveAgentRun", "getAgentRun", "cancelAgentRun"]) {
      assert.ok(rtExports.includes(required), `composer must export ${required}`);
    }
    // the single write entry is runAgent -> the ONE governed run store.
    assert.ok((rt.match(/export\s+async\s+function\s+runAgent\b/g) || []).length === 1, "composer exposes exactly one runAgent entrypoint");

    // ===== (3) server wires the agent routes through the composer + the edge, =====
    // ===== never inlining a second loop, executor or SQL statement. =====
    const srv = strip(readFileSync("services/api/src/server.ts", "utf8"));
    assert.match(srv, /import\s*\{[^}]*runAgent[^}]*\}\s*from\s*"\.\/agent-runtime\.js"/s, "server consumes the F58 composer");
    assert.match(srv, /runAgent\s*\(agentDeps/, "server runs agents ONLY through the composer (no inline loop)");
    assert.match(srv, /authRuntime\.edge\([^)]*"agent:run"/, "agent routes are edge-authenticated with the agent:run scope (fail-closed \u00a720)");
    assert.match(srv, /resolvePrincipal\(r\.identity\)/, "agent routes derive the principal from the VERIFIED identity (never the body \u00a77)");
    // no new authority is constructed for the agent plane (reuses data.* + cognitiveDeps).
    assert.ok(!/new\s+(RunRegistry|EventStore|ApprovalStore|ToolRegistry|ToolExecutor|ToolPlaneOperator|Pool)\b/.test(srv.match(/const agentDeps[\s\S]*?};/)?.[0] ?? ""), "agentDeps constructs no parallel authority (reuses the wired plane)");
    // routes never reach the executor or raw SQL directly for agents.
    assert.ok(!/\.executor\.execute\s*\(/.test(srv), "server must not call executor.execute directly (still 14j)");
    assert.ok((srv.match(/createServer\s*\(/g) || []).length === 1, "the agent vertical keeps a single HTTP server (no second server \u00a717)");
  });

  it("14ak. FOUNDATION-60 COGNITIVE PLANNER is a pure CONTRACT + S4 BOUNDARY (no new authority, no second loop, no execution door)", () => {
    const strip = (s) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");

    // ===== (1) contracts/planner.ts is the S3 plan-proposal VOCABULARY: PURE, =====
    // ===== deterministic, NO-LLM, no IO, no provider SDK. =====
    const pp = strip(readFileSync("packages/contracts/src/planner.ts", "utf8"));
    assert.ok(!/fetch\s*\(|XMLHttpRequest|WebSocket|axios|node:https?|node:net|node:dns/.test(pp), "planner.ts: no network IO");
    assert.ok(!/node:fs|node:path|node:os|readFileSync|writeFileSync|from "pg"|PostgreSQL|DATABASE_URL|process\.env/.test(pp), "planner.ts: no filesystem/db/env IO");
    assert.ok(!/Math\.random|randomUUID|crypto\.getRandomValues|new Date\(|Date\.now\(|performance\.now\(|nowIso/.test(pp), "planner.ts: no clock/random (content-addressed determinism)");
    assert.ok(!/child_process|execSync|eval\s*\(|new Function/.test(pp), "planner.ts: no arbitrary code execution");
    assert.ok(!/AIGateway|ResourceGovernor|OllamaProvider|11434|ollama|openai|anthropic|gemini|\.infer\s*\(|runControlledInference/i.test(pp), "planner.ts: NO-LLM \u2014 references no model/gateway/provider");
    assert.ok(!/\b(interface|class|function)\s+\w*(AgentExecutor|AgentGovernor|ParallelAgentLoop|SecondGovernor|SecondOrchestrator)\b/.test(pp), "planner.ts: no parallel authority type");
    // It MUST reuse hashContent and isSerializable (single authorities).
    assert.match(pp, /import\s*\{[^}]*hashContent[^}]*\}\s*from\s*"\.\/context\.js"/, "planner.ts reuses the ONE F18 hashContent");
    assert.match(pp, /import\s*\{[^}]*isSerializable[^}]*\}\s*from\s*"\.\/intelligence\.js"/, "planner.ts reuses the F16 isSerializable");
    // Mandatory exports (the contract surface).
    assert.match(pp, /export const PLANNER_STATUSES/, "planner.ts defines the planner status vocabulary");
    assert.match(pp, /export interface PlanProposal/, "planner.ts defines the PlanProposal structure");
    assert.match(pp, /export function validatePlanProposal/, "planner.ts exports the deterministic validator");
    assert.match(pp, /export function proposalToPlan/, "planner.ts exports the Goal/Plan converter");
    assert.match(pp, /export function planProposalIdFor/, "planner.ts exposes the content-addressed proposalId");
    // NO runtime barrel import (type-only allowed).
    assert.ok(!/import\s*\*\s*from\s*"\.\/index\.js"/.test(pp), "planner.ts: no namespace barrel import (no cycle)");
    // Barrel re-export.
    const barrel = readFileSync("packages/contracts/src/index.ts", "utf8");
    assert.match(barrel, /export\s+\*\s+from\s*"\.\/planner\.js"/, "barrel re-exports the FOUNDATION-60 planner contract");

    // ===== (2) services/api/cognitive-planner.ts is the S4 LLM BOUNDARY. =====
    const cp = strip(readFileSync("services/api/src/cognitive-planner.ts", "utf8"));
    // It calls the gateway (that is its purpose: the LLM boundary). But it must be
    // the EXISTING AIGateway imported as a TYPE (injected), never constructs one.
    assert.match(cp, /import\s+type\s+\{[^}]*AIGateway[^}]*\}\s+from\s+"@kelyos\/governor"/, "cognitive-planner imports AIGateway as TYPE only");
    assert.ok(!/new\s+AIGateway/.test(cp), "cognitive-planner constructs no new AIGateway (reuses the existing frontier)");
    assert.ok(!/new\s+ResourceGovernor/.test(cp), "cognitive-planner constructs no new governor");
    // It must delegate to the existing runAgent (NOT a second loop).
    assert.match(cp, /import\s*\{[^}]*runAgent[^}]*\}\s*from\s*"\.\/agent-runtime\.js"/s, "cognitive-planner delegates to the existing F58 runAgent");
    assert.match(cp, /runAgent\s*\(/, "cognitive-planner calls runAgent");
    assert.ok(!/export\s+(async\s+)?function\s+runOrchestration\b/.test(cp), "cognitive-planner NEVER redefines runOrchestration");
    // It uses the existing validatePlanProposal.
    assert.match(cp, /validatePlanProposal\s*\(/, "cognitive-planner calls the deterministic validator");
    // It must NOT directly execute tools.
    assert.ok(!/executor\.execute\s*\(|ToolExecutor|\.executeStep\(/.test(cp), "cognitive-planner never calls a tool executor directly");
    // No raw SQL or DB connection.
    assert.ok(!/from "pg"|createPool|new Pool|connectDataPlane|DATABASE_URL|\bSELECT\b.*\bFROM\b|\bINSERT\s+INTO\b/i.test(cp), "cognitive-planner: no direct DB/SQL");
    // No filesystem/env IO.
    assert.ok(!/node:fs|readFileSync|writeFileSync|process\.env/.test(cp), "cognitive-planner: no filesystem/env IO");
    // Server-controlled tenant from principal (never a client-supplied value).
    assert.match(cp, /principal\.tenantId/, "cognitive-planner derives tenant from the authenticated principal");
    // Reuses operator.discover (single tool discovery door).
    assert.match(cp, /operator\.discover\s*\(/, "cognitive-planner reuses the Operator.discover door");
    // Reuses the existing assembleCognitiveContext.
    assert.match(cp, /assembleCognitiveContext\s*\(/, "cognitive-planner reuses the F56 context assembler");

    // ===== (3) server.ts wires the cognitive-plan route through the boundary. =====
    const srv2 = strip(readFileSync("services/api/src/server.ts", "utf8"));
    assert.match(srv2, /import\s*\{[^}]*runCognitiveAgent[^}]*\}\s*from\s*"\.\/cognitive-planner\.js"/s, "server imports runCognitiveAgent");
    assert.match(srv2, /runCognitiveAgent\s*\(plannerDeps/, "server calls runCognitiveAgent through plannerDeps");
    assert.match(srv2, /plannerDeps.*agent.*agentDeps/s, "plannerDeps reuses existing agentDeps");
    assert.match(srv2, /gateway:\s*runtime\.gateway/, "plannerDeps reuses the existing AIGateway");
    // The route requires auth (fail-closed).
    assert.match(srv2, /authRuntime\.edge\([^{]*"agent:run"[\s\S]*runCognitiveAgent/, "cognitive-plan route is edge-authenticated");
  });

  it("14al. FOUNDATION-77 OBJECTIVE PROPOSAL RUNTIME proposes only — no accept, no execute, no F76 bypass, no second hash", () => {
    const strip = (s) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
    const f = "services/api/src/objective-proposal.ts";
    const src = strip(readFileSync(f, "utf8"));

    // (1) THE MODEL FRONTIER is the EXISTING AIGateway, imported as TYPE only.
    assert.match(src, /import\s+type\s+\{[^}]*AIGateway[^}]*\}\s+from\s+"@kelyos\/governor"/, "F77 imports AIGateway as TYPE only");
    assert.ok(!/new\s+AIGateway/.test(src), "F77 constructs no new AIGateway (reuses the single frontier)");
    assert.ok(!/new\s+ResourceGovernor/.test(src), "F77 constructs no new governor");
    // It DOES reach the gateway frontier (that is its purpose as a proposal runtime).
    assert.match(src, /\.gateway\.request\s*\(/, "F77 calls the gateway frontier for the proposal");

    // (2) NO EXECUTION DOOR (mission §14): never reaches the agent runtime / executor.
    assert.ok(!/runAgent|runOrchestration|ToolExecutor|ToolPlane|executor\.execute|\.executeStep\(|from\s+"@kelyos\/runtime"/.test(src), "F77 never calls the agent runtime, orchestration, or a tool executor");
    assert.ok(!/createProject|createQuote|createInvoice|child_process|execSync|writeFileSync|node:fs/.test(src), "F77 performs no business mutation, no code-exec, no filesystem IO");

    // (3) NO BYPASS OF F76 + LLM OUTPUT != COGNITIVEOBJECTIVE (mission §1/§13/§17):
    //     F77 imports NO accept / admit / gate function, so it CANNOT self-authorize.
    assert.ok(!/admitObjectiveCandidate|acceptObjectiveProposal|acceptedObjectiveForScope|acquireCognitiveObjective/.test(src), "F77 never calls the F76/F75 acceptance gate (acceptance stays exclusively F76)");
    assert.ok(!/buildCognitiveObjective|normalizeCognitiveObjective/.test(src), "F77 never mints a CognitiveObjective directly from the model output");
    assert.match(src, /parseLlmObjectiveProposal\s*\(/, "F77 uses the deterministic fail-closed parser");
    assert.match(src, /buildLlmObjectiveCandidate\s*\(/, "F77 produces only an inert F76 candidate");

    // (4) NO SECOND HASH AUTHORITY (mission §15): it re-declares no crypto.
    assert.ok(!/createHash|crypto|hashContent|sha256/.test(src), "F77 introduces no second hash authority (hashing stays in the F18 hashContent via F75/F76)");

    // (5) SINGLE FRONTIER + NO SECRETS / NO direct model access (guard 14a/14n).
    assert.ok(!/fetch\s*\(/.test(src), "F77 performs no network IO itself (only the gateway does)");
    assert.ok(!/11434|localhost:\d+|\/api\/(chat|generate|tags|ps)|OLLAMA|ollama|LOCAL_MODEL_ENDPOINT/i.test(src), "F77 references no model endpoint literal");
    assert.ok(!/process\.env|DATABASE_URL/.test(src), "F77 reads no env/DB credential");

    // (6) TENANT IS DERIVED FROM THE AUTHENTICATED PRINCIPAL (never a client/model value).
    assert.match(src, /principal\?\.tenantId|principal\.tenantId/, "F77 derives the trusted tenant from the principal");

    // (7) The proposal module is surfaced ONLY through the contracts barrel (no new export surface).
    const barrel = readFileSync("packages/contracts/src/index.ts", "utf8");
    assert.match(barrel, /export\s+\*\s+from\s*"\.\/cognitive\.js"/, "barrel re-exports the cognitive (F77) contract");
  });

  it("14am. FOUNDATION-78 REASONING REQUEST boundary projects only — no LLM, no agent, no execution, no F76 bypass, no second hash, no semantic rewrite", () => {
    const strip = (s) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
    const f = "services/api/src/reasoning-request.ts";
    const src = strip(readFileSync(f, "utf8"));

    // (1) NO NEW LLM CAPABILITY (mission §10): the compositor reaches no model frontier.
    assert.ok(!/\.gateway|AIGateway|\bprovider\b|\.infer\s*\(|new\s+OllamaProvider|LocalModelProvider/.test(src), "F78 calls no LLM/gateway/provider (planner stays the sole LLM path)");
    assert.ok(!/11434|localhost:\d+|\/api\/(chat|generate|tags|ps)|OLLAMA|ollama/i.test(src), "F78 references no model endpoint literal");

    // (2) NO EXECUTION DOOR / NO AGENT RUNTIME (mission §14 / §21).
    assert.ok(!/runAgent|runCognitiveAgent|runOrchestration|ToolExecutor|ToolPlane|executor\.execute|\.executeStep\(|from\s+"@kelyos\/runtime"/.test(src), "F78 never calls the agent runtime, orchestration, or a tool executor");
    assert.ok(!/createProject|createQuote|createInvoice|child_process|execSync|writeFileSync|node:fs/.test(src), "F78 performs no business mutation, no code-exec, no filesystem IO");

    // (3) NO BYPASS OF F76 (mission §4): imports/calls no accept / admit / gate.
    assert.ok(!/admitObjectiveCandidate|acceptedObjectiveForScope|acceptObjectiveProposal|acquireCognitiveObjective/.test(src), "F78 never calls the F76/F75 acceptance gate (acceptance stays exclusively F76)");

    // (4) NO SECOND HASH AUTHORITY (mission §8): the compositor declares no crypto; hashing
    //     stays in the ONE F18 hashContent reached only through the contract boundary.
    assert.ok(!/createHash|crypto|hashContent|sha256/.test(src), "F78 introduces no second hash authority");

    // (5) NO SEMANTIC REINTERPRETATION of CognitiveObjective (mission §13): it must not
    //     re-mint / re-scope the objective; it only projects it deterministically.
    assert.ok(!/buildCognitiveObjective|normalizeCognitiveObjective|scopeConflictsToObjective/.test(src), "F78 never re-derives or re-scopes the objective semantically");
    assert.match(src, /reasoningRequestObjectiveStatement\s*\(/, "F78 uses the deterministic objective-statement projection");
    assert.match(src, /toReasoningRequest\s*\(/, "F78 delegates the fail-closed projection to the contract boundary");

    // (6) PURE + NO SECRET / ENV / NETWORK / NEW HTTP SURFACE (guard 14a/14n; no new API).
    assert.ok(!/fetch\s*\(/.test(src), "F78 performs no network IO");
    assert.ok(!/process\.env|DATABASE_URL/.test(src), "F78 reads no env/DB credential");
    assert.ok(!/createServer|\.route\(|addRoute|httpServer/.test(src), "F78 registers no new HTTP route/server (no new public API)");

    // (7) The F78 contract flows through the SAME barrel (no new export surface).
    const barrel = readFileSync("packages/contracts/src/index.ts", "utf8");
    assert.match(barrel, /export\s+\*\s+from\s*"\.\/cognitive\.js"/, "barrel re-exports the cognitive (F78) contract");
  });

  it("14an. FOUNDATION-79 REASONING INPUT assembly gates only — no LLM, no agent, no execution, no F76/F73 bypass, no second hash/tenant authority, ReasoningInput != PlanProposal", () => {
    const strip = (s) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
    const f = "services/api/src/reasoning-input.ts";
    const src = strip(readFileSync(f, "utf8"));

    // (1) NO NEW LLM CAPABILITY (mission §13): the compositor reaches no model frontier.
    assert.ok(!/\.gateway|AIGateway|\bprovider\b|\.infer\s*\(|new\s+OllamaProvider|LocalModelProvider/.test(src), "F79 calls no LLM/gateway/provider (planner stays the sole LLM path)");
    assert.ok(!/11434|localhost:\d+|\/api\/(chat|generate|tags|ps)|OLLAMA|ollama/i.test(src), "F79 references no model endpoint literal");

    // (2) NO EXECUTION DOOR / NO AGENT RUNTIME (mission §14 / §21).
    assert.ok(!/runAgent|runCognitiveAgent|runOrchestration|ToolExecutor|ToolPlane|executor\.execute|\.executeStep\(|from\s+"@kelyos\/runtime"/.test(src), "F79 never calls the agent runtime, orchestration, or a tool executor");
    assert.ok(!/createProject|createQuote|createInvoice|child_process|execSync|writeFileSync|node:fs/.test(src), "F79 performs no business mutation, no code-exec, no filesystem IO");

    // (3) NO BYPASS OF F76 (mission §7/§20): imports/calls no accept / admit / gate.
    assert.ok(!/admitObjectiveCandidate|acceptedObjectiveForScope|acceptObjectiveProposal|acquireCognitiveObjective/.test(src), "F79 never calls the F76/F75 acceptance gate (acceptance stays exclusively F76)");

    // (4) NO SECOND HASH / NO SECOND READINESS / NO SECOND TENANT AUTHORITY (§5/§11):
    //     the compositor declares no crypto and re-derives no context/objective.
    assert.ok(!/createHash|crypto|hashContent|sha256/.test(src), "F79 introduces no second hash authority");
    assert.ok(!/computeReadinessHash|readinessCore/.test(src), "F79 never re-implements the F73 readiness fingerprint");
    assert.ok(!/buildCognitiveContext|buildCognitiveObjective|normalizeCognitiveObjective|scopeConflictsToObjective/.test(src), "F79 never re-assembles the context or re-mints/re-scopes the objective semantically");
    // It MUST delegate readiness to the EXISTING F73 authority and the gate to the contract.
    assert.match(src, /evaluateCognitiveContextReadiness\s*\(/, "F79 reuses the existing F73 readiness evaluator");
    assert.match(src, /buildReasoningInput\s*\(/, "F79 delegates the fail-closed gate to the contract boundary");
    assert.match(src, /reasoningRequestObjectiveStatement\s*\(/, "F79 reuses the deterministic objective-statement projection for the planner boundary");

    // (5) PURE + NO SECRET / ENV / NETWORK / NEW HTTP SURFACE (guard 14a/14n; no new API).
    assert.ok(!/fetch\s*\(/.test(src), "F79 performs no network IO");
    assert.ok(!/process\.env|DATABASE_URL/.test(src), "F79 reads no env/DB credential");
    assert.ok(!/createServer|\.route\(|addRoute|httpServer/.test(src), "F79 registers no new HTTP route/server (no new public API)");

    // (6) REASONING INPUT IS NOT A PLAN PROPOSAL (mission §2/§15/§20): no type aliasing
    //     and no planner-output shape. The contract holds references, never plan steps.
    const cog = readFileSync("packages/contracts/src/cognitive.ts", "utf8");
    assert.ok(!/type\s+ReasoningInput\s*=/.test(cog), "ReasoningInput is never a type alias of PlanProposal/Plan");
    const inputIface = cog.slice(cog.indexOf("export interface ReasoningInput"), cog.indexOf("function reasoningInputCore"));
    assert.ok(!/\bsteps\b|PLANNER_|PlanProposal|\bproposal\b|\bplanId\b/.test(strip(inputIface)), "ReasoningInput carries no plan/proposal field (objective != task != input != plan)");

    // (7) The F79 contract flows through the SAME barrel (no new export surface).
    const barrel = readFileSync("packages/contracts/src/index.ts", "utf8");
    assert.match(barrel, /export\s+\*\s+from\s*"\.\/cognitive\.js"/, "barrel re-exports the cognitive (F79) contract");
  });

  it("14ao. FOUNDATION-80 PLANNER BOUNDARY delegates to the SINGLE existing planner core — no execution, no AgentRun, no re-assembly, no F73/F76 bypass, no second planner/LLM-path/hash/validation, stops at PlanProposal", () => {
    const strip = (s) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
    const f = "services/api/src/reasoning-input-planner.ts";
    const src = strip(readFileSync(f, "utf8"));

    // (1) NO EXECUTION / NO AGENT RUN (mission §15): F80 stops at the proposal.
    assert.ok(!/runAgent|runCognitiveAgent|runOrchestration|ToolExecutor|ToolPlane|executor\.execute|\.executeStep\(|from\s+"@kelyos\/runtime"/.test(src), "F80 never calls the agent runtime, orchestration, or a tool executor");
    assert.ok(!/createProject|createQuote|createInvoice|child_process|execSync|writeFileSync|node:fs/.test(src), "F80 performs no business mutation, no code-exec, no filesystem IO");

    // (2) NO SECOND LLM PATH / NO DIRECT FRONTIER (mission §8/§9): F80 reaches no gateway
    //     itself; it delegates to the existing planner core (the sole governed path).
    assert.ok(!/\.gateway|AIGateway|\.infer\s*\(|new\s+OllamaProvider|LocalModelProvider/.test(src), "F80 calls no LLM/gateway/provider directly (the existing planner core owns the frontier)");
    assert.ok(!/11434|localhost:\d+|\/api\/(chat|generate|tags|ps)|OLLAMA|ollama/i.test(src), "F80 references no model endpoint literal");

    // (3) NO SECOND PLANNER / NO RE-IMPLEMENTED VALIDATION (mission §8/§14): F80 neither
    //     rebuilds the prompt, parses the LLM, nor re-validates the proposal itself.
    assert.ok(!/buildPlannerPrompt|parseLlmOutput|validatePlanProposal/.test(src), "F80 never re-implements the prompt builder / LLM parser / proposal validator (it reuses the single existing planner core)");
    assert.match(src, /proposeCognitivePlan\s*\(/, "F80 delegates to the SINGLE existing planner proposal core");

    // (4) NO CONTEXT RE-ASSEMBLY / NO READINESS RE-EVALUATION (mission §4/§5): F80 feeds
    //     the PRE-ASSEMBLED evidence and REUSES the F73 readiness carried by the input.
    assert.ok(!/assembleCognitiveContext|evaluateCognitiveContextReadiness|buildCognitiveContext|computeReadinessHash|readinessCore/.test(src), "F80 never re-assembles the context nor re-evaluates readiness (that work belongs to F56-F73/F79)");

    // (5) NO BYPASS OF F76 (mission §5): imports/calls no accept / admit / gate; mints no
    //     objective directly from a model/output shape.
    assert.ok(!/admitObjectiveCandidate|acceptedObjectiveForScope|acceptObjectiveProposal|acquireCognitiveObjective|buildCognitiveObjective|normalizeCognitiveObjective/.test(src), "F80 never calls the F76/F75 acceptance gate nor mints a CognitiveObjective");

    // (6) NO SECOND HASH / NO SECOND VALIDATOR (mission §6): F80 declares no crypto and
    //     reuses the F79 input validator + the F74 objective validator + the ONE hash.
    assert.ok(!/createHash|crypto|hashContent|sha256|validateReasoningRequest/.test(src), "F80 introduces no second hash/validator authority");
    assert.match(src, /validateReasoningInput\s*\(/, "F80 reuses the existing F79 ReasoningInput validator");
    assert.match(src, /validateCognitiveObjective\s*\(/, "F80 reuses the existing F74 objective validator");
    assert.match(src, /computeObjectiveHash\s*\(/, "F80 reuses the ONE objective fingerprint");
    assert.match(src, /reasoningRequestObjectiveStatement\s*\(/, "F80 reuses the deterministic objective-statement projection");

    // (7) TENANT FROM THE AUTHENTICATED PRINCIPAL, NEVER A MODEL/CLIENT VALUE (§7).
    assert.match(src, /principal\.tenantId/, "F80 derives the trusted tenant from the principal");
    assert.ok(!/process\.env|DATABASE_URL/.test(src), "F80 reads no env/DB credential");

    // (8) NO NEW HTTP SURFACE / NO NETWORK (guard 14a/14n; no new public API).
    assert.ok(!/fetch\s*\(/.test(src), "F80 performs no network IO");
    assert.ok(!/createServer|\.route\(|addRoute|httpServer/.test(src), "F80 registers no new HTTP route/server (no new public API)");

    // (9) NO NEW PLAN CONTRACT (mission §3/§10): the output is the EXISTING PlanProposal.
    //     F80 defines no ReasoningPlan / CognitivePlan / ReasoningResult domain shape and
    //     carries no plan-step / planTemplate / proposal->plan conversion.
    assert.ok(!/export\s+(interface|type)\s+(CognitivePlan|ReasoningPlan|ReasoningResult)\b/.test(src), "F80 defines no new plan/output contract duplicating PlanProposal");
    assert.ok(!/proposalToPlan|planTemplate|steps:\s*readonly\s+PlannerStep/.test(src), "F80 never converts a proposal to a plan nor re-declares plan steps");
    assert.match(src, /proposal:\s*PlanProposal\s*\|\s*null/, "F80's output is the EXISTING PlanProposal (a proposition, never accepted/authorized/executed)");

    // (10) The reused validators flow through the SAME barrel (no new export surface).
    const barrel = readFileSync("packages/contracts/src/index.ts", "utf8");
    assert.match(barrel, /export\s+\*\s+from\s*"\.\/cognitive\.js"/, "barrel re-exports the cognitive (F80-reused) contract");
  });

  it("14ap. FOUNDATION-81 PLAN ACCEPTANCE is a non-executable, non-authorizing boundary — no runtime, no tools, no gateway, no 2nd planner/LLM/hash, never converts a proposal to a Plan, AcceptedCognitivePlan != Plan != authorization", () => {
    const strip = (s) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
    const f = "services/api/src/plan-acceptance-boundary.ts";
    const src = strip(readFileSync(f, "utf8"));

    // (1) NO EXECUTION / NO AGENT RUN (mission §6/§17): F81 accepts a representation only.
    assert.ok(!/runAgent|runCognitiveAgent|runOrchestration|ToolExecutor|ToolPlane|executor\.execute|\.executeStep\(|from\s+"@kelyos\/runtime"/.test(src), "F81 never calls the agent runtime, orchestration, or a tool executor");
    assert.ok(!/createProject|createQuote|createInvoice|child_process|execSync|writeFileSync|node:fs/.test(src), "F81 performs no business mutation, no code-exec, no filesystem IO");

    // (2) NO LLM PATH / NO FRONTIER (mission §24): F81 adds no model call, reaches no gateway.
    assert.ok(!/\.gateway|AIGateway|\.infer\s*\(|\bprovider\b|new\s+OllamaProvider|LocalModelProvider/.test(src), "F81 calls no LLM/gateway/provider (it is a zero-LLM boundary)");
    assert.ok(!/11434|localhost:\d+|\/api\/(chat|generate|tags|ps)|OLLAMA|ollama/i.test(src), "F81 references no model endpoint literal");

    // (3) NO SECOND PLANNER / NO RE-IMPLEMENTED VALIDATION OR PLANNING (mission §23): F81
    //     neither re-plans nor re-validates the proposal itself; it delegates to the gate.
    assert.ok(!/buildPlannerPrompt|parseLlmOutput|proposeCognitivePlan|validatePlanProposal/.test(src), "F81 never re-implements the planner core or the proposal validator (it delegates to acceptPlanProposal)");
    assert.match(src, /acceptPlanProposal\s*\(/, "F81 delegates acceptance to the single existing contract gate");

    // (4) NEVER CONVERTS A PROPOSAL TO AN EXECUTABLE PLAN (mission §18/§23).
    assert.ok(!/proposalToPlan|planTemplate|\bOrchestrationLimits\b|from\s+"\.\/agent-runtime\.js"/.test(src), "F81 never converts a PlanProposal into an executable Goal/Plan");

    // (5) NO BYPASS OF F76 (acceptance stays structural; F81 is NOT the objective gate).
    assert.ok(!/admitObjectiveCandidate|acceptedObjectiveForScope|acceptObjectiveProposal|acquireCognitiveObjective/.test(src), "F81 never calls the F76/F75 objective acceptance gate");

    // (6) NO SECOND HASH / NO ENV / NETWORK / HTTP SURFACE (mission §5/§23).
    assert.ok(!/createHash|crypto|hashContent|sha256/.test(src), "F81 introduces no second hash authority");
    assert.match(src, /principal\.tenantId/, "F81 derives the trusted tenant from the authenticated principal");
    assert.ok(!/process\.env|DATABASE_URL|fetch\s*\(/.test(src), "F81 reads no env/DB credential and performs no network IO");
    assert.ok(!/createServer|\.route\(|addRoute|httpServer/.test(src), "F81 registers no new HTTP route/server (no new public API)");

    // (7) THE CONTRACT REUSES ONLY THE EXISTING AUTHORITIES (mission §5/§15).
    const pa = strip(readFileSync("packages/contracts/src/plan-acceptance.ts", "utf8"));
    assert.match(pa, /validatePlanProposal\s*\(/, "F81 reuses the F60 proposal validator");
    assert.match(pa, /validateReasoningInput\s*\(/, "F81 reuses the F79 reasoning-input validator");
    assert.match(pa, /validateCognitiveObjective\s*\(/, "F81 reuses the F74 objective validator");
    assert.match(pa, /computeObjectiveHash\s*\(/, "F81 reuses the ONE objective fingerprint");
    assert.match(pa, /reasoningRequestObjectiveStatement\s*\(/, "F81 reuses the deterministic objective-statement projection");
    assert.ok(!/createHash|sha256|crypto\.\s*createHash/.test(pa), "F81 contract declares no second crypto authority");
    assert.match(pa, /hashContent/, "F81 accepted-plan fingerprint reuses the ONE F18 hashContent");
    assert.ok(!/proposalToPlan/.test(pa), "F81 contract never converts a proposal to an executable Plan");

    // (8) ACCEPTED COGNITIVE PLAN IS A DISTINCT, NON-EXECUTABLE, NON-AUTHORIZING SHAPE.
    assert.ok(!/type\s+AcceptedCognitivePlan\s*=/.test(pa), "AcceptedCognitivePlan is never a type alias of Plan/Goal/PlanProposal");
    const iface = pa.slice(pa.indexOf("export interface AcceptedCognitivePlan"), pa.indexOf("export interface AcceptedCognitivePlanResult"));
    assert.ok(!/\bgoalId\b|\blimits\b|authorization|permission|executionToken|\bapproval\b|scopeGrant|grant/.test(iface), "AcceptedCognitivePlan carries NO goalId/limits/authorization/permission/token/approval field (acceptance != authorization)");
    assert.ok(!/AUTHORIZED/.test(pa), "F81 never emits an AUTHORIZED state (acceptance certifies structural admissibility only)");

    // (9) The F81 contract flows through the SAME barrel (no new export surface).
    const barrel = readFileSync("packages/contracts/src/index.ts", "utf8");
    assert.match(barrel, /export\s+\*\s+from\s*"\.\/plan-acceptance\.js"/, "barrel re-exports the F81 plan-acceptance contract");
  });

  it("14aq. FOUNDATION-82 PLAN MATERIALIZATION is a non-executable, non-authorizing boundary — no runtime/AgentRun/tools/governor/approval, no gateway/LLM, no F76/F81 bypass, no 2nd hash/risk authority, ExecutionCandidate != Plan != authorization", () => {
    const strip = (s) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
    const f = "services/api/src/plan-materialization-boundary.ts";
    const src = strip(readFileSync(f, "utf8"));

    // (1) NO EXECUTION / NO AGENT RUN (mission §13/§16): F82 materializes a representation only.
    assert.ok(!/runAgent|runCognitiveAgent|runOrchestration|ToolExecutor|ToolPlane|executor\.execute|\.executeStep\(|from\s+"@kelyos\/runtime"/.test(src), "F82 never calls the agent runtime, orchestration, or a tool executor");
    assert.ok(!/createProject|createQuote|createInvoice|child_process|execSync|writeFileSync|node:fs/.test(src), "F82 performs no business mutation, no code-exec, no filesystem IO");

    // (2) NO AUTHORIZATION / NO GOVERNOR ADMISSION / NO APPROVAL (mission §12/§13).
    assert.ok(!/GovernanceGate|governPlan|ApprovalStore|approveAgentRun|approve\(|\badmit\(|executionAdmission|admitExecution/.test(src), "F82 never authorizes, admits execution, or touches approval");

    // (3) NO LLM PATH / NO FRONTIER (mission §14): F82 adds no model call, reaches no gateway.
    assert.ok(!/\.gateway|AIGateway|\.infer\s*\(|\bprovider\b|new\s+OllamaProvider|LocalModelProvider/.test(src), "F82 calls no LLM/gateway/provider (it is a zero-LLM boundary)");
    assert.ok(!/11434|localhost:\d+|\/api\/(chat|generate|tags|ps)|OLLAMA|ollama/i.test(src), "F82 references no model endpoint literal");

    // (4) DELEGATES TO THE CONTRACT GATE; NEVER CONVERTS THE PLAN TO AN OPERATIONAL Plan.
    assert.match(src, /materializeExecutionCandidate\s*\(/, "F82 delegates materialization to the single existing contract gate");
    assert.ok(!/proposalToPlan|planTemplate|\bOrchestrationLimits\b|from\s+"\.\/agent-runtime\.js"/.test(src), "F82 never converts an accepted plan into an executable Goal/Plan");

    // (5) NO BYPASS OF F76 / F81 (F82 is NOT the objective nor the acceptance gate).
    assert.ok(!/admitObjectiveCandidate|acceptedObjectiveForScope|acquireCognitiveObjective/.test(src), "F82 never calls the F76/F75 objective acceptance gate");
    assert.ok(!/acceptPlanProposal/.test(src), "F82 never re-accepts a proposal (it consumes the F81 accepted plan; no F81 bypass)");

    // (6) NO SECOND HASH / NO ENV / NETWORK / HTTP SURFACE (mission §6/§20).
    assert.ok(!/createHash|crypto|hashContent|sha256/.test(src), "F82 introduces no second hash authority");
    assert.match(src, /principal\.tenantId/, "F82 derives the trusted tenant from the authenticated principal");
    assert.ok(!/process\.env|DATABASE_URL|fetch\s*\(/.test(src), "F82 reads no env/DB credential and performs no network IO");
    assert.ok(!/createServer|\.route\(|addRoute|httpServer/.test(src), "F82 registers no new HTTP route/server (no new public API)");

    // (7) THE CONTRACT REUSES ONLY THE EXISTING AUTHORITIES (mission §6/§9/§11).
    const pm = strip(readFileSync("packages/contracts/src/plan-materialization.ts", "utf8"));
    assert.match(pm, /computeAcceptedPlanHash\s*\(/, "F82 reuses the F81 accepted-plan integrity (no second accepted-plan authority)");
    assert.match(pm, /deriveAcceptedPlanId\s*\(/, "F82 reuses the F81 accepted-plan id derivation");
    assert.match(pm, /validatePlannerStep\s*\(/, "F82 reuses the F60 structural step validator");
    assert.match(pm, /validateCognitiveObjective\s*\(/, "F82 reuses the F74 objective validator");
    assert.match(pm, /computeObjectiveHash\s*\(/, "F82 reuses the ONE objective fingerprint");
    assert.match(pm, /validateReasoningInput\s*\(/, "F82 reuses the F79 reasoning-input validator");
    assert.match(pm, /riskRank\s*\(/, "F82 reuses the F58 risk-rank authority");
    assert.match(pm, /AGENT_RISK_BANDS/, "F82 reuses the EXISTING risk taxonomy (no second risk taxonomy)");
    assert.ok(!/const\s+\w*RISK_BANDS\s*=\s*\[/.test(pm), "F82 never re-declares a risk-band taxonomy");
    assert.match(pm, /hashContent/, "F82 candidate fingerprint reuses the ONE F18 hashContent");
    assert.ok(!/createHash|sha256|crypto\.\s*createHash/.test(pm), "F82 contract declares no second crypto authority");
    assert.ok(!/proposalToPlan/.test(pm), "F82 contract never converts a plan to an operational Plan");
    assert.ok(!/runAgent|AgentRun|ToolExecutor|ToolPlane|ApprovalStore|GovernanceGate/.test(pm), "F82 contract references no execution/authorization runtime");

    // (8) THE EXECUTION CANDIDATE IS A DISTINCT, NON-EXECUTABLE, NON-AUTHORIZING SHAPE.
    assert.ok(!/type\s+ExecutionCandidate\s*=/.test(pm), "ExecutionCandidate is never a type alias of Plan/Goal/AgentRun/AcceptedCognitivePlan");
    const iface = pm.slice(pm.indexOf("export interface ExecutionCandidate"), pm.indexOf("export interface ExecutionCandidateResult"));
    assert.ok(!/\bgoalId\b|\blimits\b|authorization|permission|executionToken|\bapproval\b|agentRunId|scopeGrant|\bgrant\b/.test(iface), "ExecutionCandidate carries NO goalId/limits/authorization/permission/token/approval/agentRun field (materialization != authorization)");
    assert.ok(!/AUTHORIZED|\bALLOWED\b/.test(pm), "F82 never emits an AUTHORIZED/ALLOWED state (UNKNOWN is never promoted)");
    assert.match(pm, /"EXECUTION_CANDIDATE"/, "F82 stamps the inert EXECUTION_CANDIDATE representation");

    // (9) The F82 contract flows through the SAME barrel (no new export surface).
    const barrel2 = readFileSync("packages/contracts/src/index.ts", "utf8");
    assert.match(barrel2, /export\s+\*\s+from\s*"\.\/plan-materialization\.js"/, "barrel re-exports the F82 plan-materialization contract");
  });

  it("14ar. FOUNDATION-83 EXECUTION AUTHORIZATION is a non-executing, ZERO-LLM decision boundary — ExecutionCandidate is the ONLY entry, no runtime/AgentRun/tools/governor/approval/proposalToPlan, no F82 bypass, no 2nd risk/hash authority, AUTHORIZED != EXECUTED", () => {
    const strip = (s) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
    const f = "services/api/src/execution-authorization-boundary.ts";
    const src = strip(readFileSync(f, "utf8"));

    // (1) NO EXECUTION / NO AGENT RUN (mission §14): F83 decides, it never runs.
    assert.ok(!/runAgent|runCognitiveAgent|runOrchestration|ToolExecutor|ToolPlane|executor\.execute|\.executeStep\(|from\s+"@kelyos\/runtime"|from\s+"\.\/agent-runtime\.js"/.test(src), "F83 never calls the agent runtime, orchestration, or a tool executor");
    assert.ok(!/createProject|createQuote|createInvoice|child_process|execSync|writeFileSync|node:fs/.test(src), "F83 performs no business mutation, no code-exec, no filesystem IO");

    // (2) NO SECOND AUTHORIZATION / GOVERNOR / APPROVAL MACHINERY (mission §11/§13/§16):
    //     F83 mirrors the reused risk semantics but never reaches or duplicates the
    //     execution-coupled authorization machinery.
    assert.ok(!/GovernanceGate|governPlan|ApprovalStore|approveAgentRun|approve\(|\badmit\(|executionAdmission|admitExecution|ResourceGovernor|new\s+Governor/.test(src), "F83 never reuses/instantiates the execution-coupled gate, the ResourceGovernor, or a second approval system");

    // (3) ZERO LLM / NO FRONTIER (mission §15).
    assert.ok(!/\.gateway|AIGateway|\.infer\s*\(|\bprovider\b|new\s+OllamaProvider|LocalModelProvider/.test(src), "F83 calls no LLM/gateway/provider");
    assert.ok(!/11434|localhost:\d+|\/api\/(chat|generate|tags|ps)|OLLAMA|ollama/i.test(src), "F83 references no model endpoint literal");

    // (4) DELEGATES TO THE CONTRACT GATE; ONLY THE F82 CANDIDATE IS THE ENTRYPOINT.
    assert.match(src, /authorizeExecutionCandidate\s*\(/, "F83 delegates the decision to the single existing contract gate");
    assert.match(src, /principal\.tenantId/, "F83 derives the trusted tenant from the authenticated principal");
    assert.match(src, /principal\.actorId/, "F83 derives the trusted actor from the authenticated principal");
    assert.ok(!/proposalToPlan|planTemplate|\bOrchestrationLimits\b/.test(src), "F83 never converts a plan to an operational Goal/Plan");

    // (5) NO BYPASS OF F76 / F81 / F82 (F83 is neither the objective, acceptance, nor materialization gate).
    assert.ok(!/admitObjectiveCandidate|acceptedObjectiveForScope|acquireCognitiveObjective/.test(src), "F83 never calls the F76/F75 objective gate");
    assert.ok(!/acceptPlanProposal|materializeExecutionCandidate/.test(src), "F83 never re-accepts (F81) nor re-materializes (F82) — it consumes the candidate");

    // (6) NO SECOND HASH / NO ENV / NETWORK / HTTP SURFACE (mission §16/§20).
    assert.ok(!/createHash|crypto|hashContent|sha256/.test(src), "F83 introduces no second hash authority");
    assert.ok(!/process\.env|DATABASE_URL|fetch\s*\(/.test(src), "F83 reads no env/DB credential and performs no network IO");
    assert.ok(!/createServer|\.route\(|addRoute|httpServer/.test(src), "F83 registers no new HTTP route/server (no new public API)");

    // (7) THE CONTRACT REUSES ONLY THE EXISTING AUTHORITIES (mission §11/§12/§16/§18).
    const ea = strip(readFileSync("packages/contracts/src/execution-authorization.ts", "utf8"));
    assert.match(ea, /computeExecutionCandidateHash\s*\(/, "F83 reuses the F82 candidate integrity (no second candidate authority)");
    assert.match(ea, /deriveExecutionCandidateId\s*\(/, "F83 reuses the F82 candidate id derivation");
    assert.match(ea, /computeAcceptedPlanHash\s*\(/, "F83 reuses the F81 accepted-plan integrity for the binding");
    assert.match(ea, /deriveAcceptedPlanId\s*\(/, "F83 reuses the F81 accepted-plan id derivation");
    assert.match(ea, /validateAgentRiskPolicy\s*\(/, "F83 reuses the F58 risk-policy validator");
    assert.match(ea, /isRiskWithin\s*\(/, "F83 reuses the F58 within-ceiling test");
    assert.match(ea, /riskRank\s*\(/, "F83 reuses the F58 risk-rank authority");
    assert.match(ea, /AGENT_RISK_BANDS/, "F83 reuses the EXISTING risk taxonomy (no second risk taxonomy)");
    assert.ok(!/const\s+\w*RISK_BANDS\s*=\s*\[/.test(ea), "F83 never re-declares a risk-band taxonomy");
    assert.match(ea, /hashContent/, "F83 authorization fingerprint reuses the ONE F18 hashContent");
    assert.ok(!/createHash|sha256|crypto\.\s*createHash/.test(ea), "F83 contract declares no second crypto authority");
    assert.ok(!/proposalToPlan|runAgent|AgentRun|ToolExecutor|ToolPlane|ApprovalStore|GovernanceGate|governPlan|ResourceGovernor/.test(ea), "F83 contract references no execution/authorization runtime");

    // (8) READINESS GATE: UNKNOWN / NOT_READY / PARTIAL is NEVER promoted to AUTHORIZED (§7).
    assert.match(ea, /READINESS_NOT_READY/, "F83 refuses a non-READY candidate");
    assert.match(ea, /STEP_NOT_READY/, "F83 refuses a step that is not READY (UNKNOWN never promoted)");
    assert.match(ea, /c\.readiness\s*!==\s*"READY"/, "F83 tests readiness before any authorization");
    assert.match(ea, /representation\s*!==\s*"EXECUTION_CANDIDATE"/, "F83 accepts ONLY an F82 ExecutionCandidate (a PlanProposal is never authorized directly, §10)");

    // (9) THE AUTHORIZATION IS A DISTINCT, NON-EXECUTING SHAPE; AUTHORIZED != EXECUTED (§5/§6/§19).
    assert.ok(!/type\s+ExecutionAuthorization\s*=/.test(ea), "ExecutionAuthorization is never a type alias of AgentRun/Plan/Goal/ExecutionCandidate");
    const iface = ea.slice(ea.indexOf("export interface ExecutionAuthorization "), ea.indexOf("export interface ExecutionAuthorizationResult"));
    assert.ok(!/\bgoalId\b|\blimits\b|agentRunId|executionResult|toolResult|executionProof|businessMutation|\bresult\b|\brun\b/.test(iface), "ExecutionAuthorization carries NO goalId/limits/agentRunId/execution-result/tool-result/run field (authorization != execution)");
    assert.match(ea, /"DENIED"/, "F83 emits the DENIED decision");
    assert.match(ea, /"REQUIRES_APPROVAL"/, "F83 emits the REQUIRES_APPROVAL decision");
    assert.match(ea, /"AUTHORIZED"/, "F83 emits the AUTHORIZED decision");
    assert.ok(!/"EXECUTED"|"COMPLETED"|"SUCCESS"/.test(ea), "F83 never invents an EXECUTED/COMPLETED/SUCCESS status (authorization never prejudges execution)");
    assert.match(ea, /"EXECUTION_AUTHORIZATION"/, "F83 stamps the inert EXECUTION_AUTHORIZATION representation");

    // (10) The F83 contract flows through the SAME barrel (no new export surface).
    const barrel3 = readFileSync("packages/contracts/src/index.ts", "utf8");
    assert.match(barrel3, /export\s+\*\s+from\s*"\.\/execution-authorization\.js"/, "barrel re-exports the F83 execution-authorization contract");
  });

  it("14as. FOUNDATION-84 AUTHORIZED EXECUTION is a thin compositor over the EXISTING runtime — consumes ONLY an AUTHORIZED F83 authorization, re-verifies F82/F83/F81 integrity via existing authorities, calls runAgent EXACTLY once, reuses ExecutionProof/verification/idempotence, DENIED/REQUIRES_APPROVAL/missing => ZERO execution, never creates a 2nd runtime/authority/proof/hash/authorization/approval/governor, no LLM, no autonomous loop, no new business capability/table/store/route", () => {
    const strip = (s) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
    const f = "services/api/src/authorized-execution-boundary.ts";
    const src = strip(readFileSync(f, "utf8"));

    // (1) THE F83 AUTHORIZED DECISION IS A PRECONDITION; DENIED / REQUIRES_APPROVAL / missing REFUSED (§5/§11).
    assert.match(src, /authorization\.decision\s*!==\s*"AUTHORIZED"/, "F84 refuses to execute unless the F83 decision is AUTHORIZED");
    assert.match(src, /NOT_AUTHORIZED/, "F84 halts with a NOT_AUTHORIZED refusal (DENIED/REQUIRES_APPROVAL => NO EXECUTION)");
    assert.match(src, /NO_AUTHORIZATION/, "F84 treats a missing authorization as a fail-closed refusal (never ignorable)");
    assert.match(src, /representation\s*!==\s*"EXECUTION_AUTHORIZATION"/, "F84 accepts ONLY a real F83 ExecutionAuthorization");

    // (2) REUSES THE EXISTING INTEGRITY AUTHORITIES — never a 2nd hash authority (§6).
    assert.match(src, /computeExecutionAuthorizationHash/, "F84 re-verifies the F83 authorization integrity");
    assert.match(src, /deriveExecutionAuthorizationId/, "F84 re-verifies the F83 authorization id");
    assert.match(src, /computeExecutionCandidateHash/, "F84 re-verifies the F82 candidate integrity");
    assert.match(src, /deriveExecutionCandidateId/, "F84 re-verifies the F82 candidate id");
    assert.match(src, /computeAcceptedPlanHash/, "F84 re-checks the F81 accepted-plan binding");
    assert.match(src, /deriveAcceptedPlanId/, "F84 re-checks the F81 accepted-plan id");
    assert.ok(!/createHash|crypto\.|hashContent\s*\(|sha256/.test(src), "F84 introduces no second hash authority");

    // (3) F83-BYPASS GUARD — the authorization must bind THIS candidate (§18).
    assert.match(src, /authorization\.candidateId\s*!==\s*candidate\.candidateId/, "F84 binds the authorization to the exact candidate (no swap/replay onto another)");

    // (4) TENANT FROM THE AUTHENTICATED PRINCIPAL ONLY (§7).
    assert.match(src, /principal\.tenantId/, "F84 takes the authoritative tenant from the principal");
    assert.match(src, /TENANT_MISMATCH/, "F84 fail-closes when principal/authorization/candidate tenants differ");

    // (5) THE SINGLE EXISTING RUNTIME — reuse runAgent EXACTLY ONCE; NO second runtime/executor (§8/§9).
    assert.match(src, /await\s+runAgent\s*\(/, "F84 hands execution to the single existing governed runtime");
    assert.equal((src.match(/runAgent\s*\(/g) || []).length, 1, "F84 invokes runAgent EXACTLY once (one authorization => one execution)");
    assert.ok(!/runOrchestration|ToolExecutor|ToolPlane|executor\.execute|\.executeStep\(/.test(src), "F84 opens no SECOND execution door — it goes through runAgent only");
    assert.ok(!/new\s+AgentRuntime|createAgentRuntime|function\s+runAuthorizedAgent|runAuthorizedExecution\b|executeCognitivePlan/.test(src), "F84 creates no competing runtime/executor function");

    // (6) NO AUTONOMOUS LOOP / RETRY / REPLANNING / SELF-REFLECTION (§9/§20).
    assert.match(src, /autonomy:\s*"BOUNDED"/, "F84 runs at the BOUNDED autonomy level (never a looping/continuous autonomy)");
    assert.ok(!/while\s*\(|for\s*\(\s*;\s*;\s*\)|\bsetInterval\b|\brecursi|replan|selfReflect|self-heal|\bretry\b/.test(src), "F84 has no autonomous loop/retry/re-plan/self-heal");

    // (7) ZERO LLM (§19) — never asks a model to authorize/execute/choose-tool/replan.
    assert.ok(!/\.gateway|AIGateway|\.infer\s*\(|new\s+OllamaProvider|LocalModelProvider|11434|\/api\/(chat|generate)|ollama/i.test(src), "F84 calls no LLM/gateway/provider");

    // (8) NO SECOND AUTHORIZATION / APPROVAL STORE / GOVERNOR / PROOF AUTHORITY (§11/§14/§16).
    assert.ok(!/authorizeExecutionCandidate|acceptPlanProposal|materializeExecutionCandidate/.test(src), "F84 never creates an authorization / re-accepts / re-materializes — it consumes the F83 decision");
    assert.ok(!/ApprovalStore|approveAgentRun|GovernanceGate|governPlan|ResourceGovernor/.test(src), "F84 owns no second approval/governor/gate authority");
    assert.ok(!/buildExecutionProof|deriveExecutionProof|computeExecutionProof/.test(src), "F84 fabricates no second ExecutionProof authority");
    assert.match(src, /r\.run\s*\.\s*executionProof/, "F84 surfaces the EXISTING proof from the runtime's run");

    // (9) NO NEW BUSINESS CAPABILITY / TABLE / STORE / MIGRATION / HTTP ROUTE / NETWORK / ENV (§13/§17/§23).
    assert.ok(!/createProject|createQuote|createInvoice|\bCRM\b|\bERP\b|github|figma|writeFileSync|node:fs|child_process|execSync/.test(src), "F84 adds no new business capability and mutates no business domain");
    assert.ok(!/CREATE TABLE|migrate\(|new\s+\w*Store\b/.test(src), "F84 creates no new table/store/migration");
    assert.ok(!/process\.env|DATABASE_URL|fetch\s*\(|createServer|\.route\(|addRoute/.test(src), "F84 reads no env/DB credential, opens no route, performs no network IO");

    // (10) REUSES THE EXISTING IDEMPOTENCE (§16) — idempotencyKey = authorizationId.
    assert.match(src, /idempotencyKey:\s*authorization\.authorizationId/, "F84 reuses the existing idempotence keyed by the authorization id (no second idempotence)");
    assert.match(src, /from\s+"\.\/agent-runtime\.js"/, "F84 imports the single existing runAgent (no parallel runtime module)");

    // (11) startService EXPOSES the SAME agentDeps (additive reuse, never a rebuilt runtime).
    const server = strip(readFileSync("services/api/src/server.ts", "utf8"));
    assert.match(server, /agent:\s*agentDeps/, "startService exposes the SAME governed AgentRuntimeDeps (additive, read-only)");

    // (12) THE COMPOSITOR FLOWS THROUGH THE SAME runAgent EXPORT (no new public API surface).
    const ar = strip(readFileSync("services/api/src/agent-runtime.ts", "utf8"));
    assert.match(ar, /export async function runAgent\(/, "the single existing runAgent remains the only execution entrypoint");
  });

  it("14at. FOUNDATION-85 EXECUTION OUTCOME & CLOSURE is a thin, INERT consumer of an ALREADY-VERIFIED F84 execution — it NEVER calls runAgent/runOrchestration/ToolExecutor (ZERO execution), NEVER calls the planner/LLM (ZERO-LLM), NEVER authorizes/re-decides/re-materializes, NEVER creates a 2nd proof/verification/hash authority (surfaces the EXISTING run.executionProof + run.verification via projectExecutionOutcome), NEVER creates a new AgentRun, NEVER upgrades state (DENIED/REQUIRES_APPROVAL/missing/tampered => fail-closed, no VERIFIED_SUCCESS), NEVER writes a cognitive feedback loop, reuses the EXISTING tenant-gated store + vertical-as-run persistence (NO new table/store/migration), tenant ONLY from the authenticated principal, and exposes no route/network/env surface", () => {
    const strip = (s) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
    const f = "services/api/src/execution-outcome-boundary.ts";
    const src = strip(readFileSync(f, "utf8"));
    const ct = strip(readFileSync("packages/contracts/src/execution-outcome.ts", "utf8"));

    // (1) NO NEW EXECUTION (§13) — the closure opens NO execution door; ZERO execution calls.
    assert.ok(!/\brunAgent\b|runOrchestration|ToolExecutor|ToolPlane|executor\.execute|\.executeStep\(/.test(src), "F85 calls no execution runtime/executor — it only consumes an already-executed run");
    assert.equal((src.match(/runAgent\s*\(/g) || []).length, 0, "F85 invokes runAgent ZERO times (outcome != execution; it never re-executes)");

    // (2) ZERO LLM / PLANNER (§14) — never asks a model to represent/close the outcome.
    assert.ok(!/\.gateway|AIGateway|\.infer\s*\(|new\s+OllamaProvider|LocalModelProvider|11434|\/api\/(chat|generate)|ollama|planner|buildPlan/i.test(src), "F85 calls no LLM/gateway/provider/planner");

    // (3) NON-AUTHORIZING / NON-DECIDING (§5/§7/§11) — it CONSUMES the F83/F84 chain, never re-decides.
    assert.ok(!/authorizeExecutionCandidate|acceptPlanProposal|materializeExecutionCandidate|governPlan|GovernanceGate|ApprovalStore|approveAgentRun|ResourceGovernor/.test(src), "F85 never creates an authorization / re-accepts / re-materializes / re-governs — it only closes an already-verified execution");
    assert.match(src, /authorization\.decision\s*!==\s*"AUTHORIZED"/, "F85 refuses a non-AUTHORIZED upstream binding (never upgrades DENIED/REQUIRES_APPROVAL §7)");
    assert.match(src, /NOT_AUTHORIZED/, "F85 halts a DENIED/REQUIRES_APPROVAL authorization (never a successful closure §7)");

    // (4) NO SECOND PROOF / VERIFICATION / HASH AUTHORITY (§8/§9/§20) — it SURFACES the existing evidence.
    assert.ok(!/buildExecutionProof|deriveExecutionProof|computeExecutionProof|verifyRun\s*\(/.test(src), "F85 fabricates no second ExecutionProof/verification authority — PROOF_AUTHORITIES stays 1");
    assert.match(src, /run\.executionProof/, "F85 reads the EXISTING proof off the durable run");
    assert.match(src, /run\.verification/, "F85 reads the EXISTING verification off the durable run");
    assert.match(src, /projectExecutionOutcome\s*\(/, "F85 COMPOSES the closure from existing evidence via the reused projector");
    assert.match(src, /validateExecutionOutcome\s*\(/, "F85 validates with the existing validator (never a second authority)");
    assert.ok(!/createHash|crypto\.|hashContent\s*\(|sha256/.test(src), "F85 compositor introduces no second hash authority");

    // (5) REUSES THE EXISTING INTEGRITY AUTHORITIES for the optional upstream re-verification (§8).
    assert.match(src, /computeExecutionAuthorizationHash/, "F85 re-verifies the F83 authorization integrity (no re-decision)");
    assert.match(src, /deriveExecutionAuthorizationId/, "F85 re-verifies the F83 authorization id");
    assert.match(src, /computeExecutionCandidateHash/, "F85 re-verifies the F82 candidate integrity");
    assert.match(src, /deriveExecutionCandidateId/, "F85 re-verifies the F82 candidate id");
    assert.match(src, /computeAcceptedPlanHash/, "F85 re-checks the F81 accepted-plan integrity");
    assert.match(src, /deriveAcceptedPlanId/, "F85 re-checks the F81 accepted-plan id");

    // (6) TENANT FROM THE AUTHENTICATED PRINCIPAL ONLY (§10) — fail-closed on mismatch.
    assert.match(src, /principal\.tenantId/, "F85 takes the authoritative tenant from the principal");
    assert.match(src, /TENANT_MISMATCH/, "F85 fail-closes when the run tenant differs from the principal");
    assert.match(src, /PROOF_TENANT_MISMATCH/, "F85 fail-closes when the proof tenant differs (tampered/forged proof §10)");

    // (7) VERIFIED outcome requires GENUINE existing evidence, never "run exists" (§11).
    assert.match(src, /VERIFICATION_MISSING/, "F85 refuses to emit an outcome when the verification is absent (never substitutes AgentRun-exists §11)");
    assert.match(src, /PROOF_MISSING/, "F85 refuses to emit an outcome when the proof is absent §11");
    assert.match(src, /RUN_NOT_CLOSED/, "F85 closes only a TERMINAL run (never a live/unsettled execution)");

    // (8) NO AUTONOMOUS LOOP / COGNITIVE FEEDBACK (§15/§16) — the chain terminates at the outcome.
    assert.ok(!/while\s*\(|for\s*\(\s*;\s*;\s*\)|\bsetInterval\b|\brecursi|replan|selfReflect|self-heal|\bretry\b/.test(src), "F85 has no autonomous loop/retry/re-plan/self-heal (STOP at outcome §15)");
    assert.ok(!/acquireCognitiveObjective|admitObjectiveCandidate|CognitiveContext|cognitive\.(write|append)|persistMemory|durableMemory/.test(src), "F85 writes no cognitive feedback loop / objective / durable memory (§16 NO COGNITIVE FEEDBACK)");

    // (9) NO NEW BUSINESS CAPABILITY / TABLE / STORE / MIGRATION / ROUTE / NETWORK / ENV (§12/§21).
    assert.ok(!/createProject|createQuote|createInvoice|\bCRM\b|\bERP\b|github|figma|writeFileSync|node:fs|child_process|execSync/.test(src), "F85 adds no new business capability and mutates no business domain");
    assert.ok(!/CREATE TABLE|migrate\(|new\s+\w*Store\b/.test(src), "F85 creates no new table/store/migration");
    assert.ok(!/process\.env|DATABASE_URL|fetch\s*\(|createServer|\.route\(|addRoute/.test(src), "F85 reads no env/DB credential, opens no route, performs no network IO");

    // (10) VERTICAL-AS-RUN PERSISTENCE REUSES THE EXISTING runs table (§12 durability, no new store).
    assert.match(src, /deps\.runs\.create/, "F85 persists the closure through the EXISTING RunRegistry (vertical-as-run, same runs table)");
    assert.match(src, /deps\.store\.updateRun/, "F85 writes the closure result through the EXISTING DataStorePort");
    assert.match(src, /deps\.store\.findRun/, "F85 loads the durable run through the EXISTING tenant-gated store (replay/reconstruction)");

    // (11) RESULT DTO HARD-ZEROES the execution/new-run counters (invariant observable §5/§13/§19).
    assert.match(src, /newAgentRuns:\s*0/, "F85 result guarantees newAgentRuns === 0 (never creates a 2nd AgentRun)");
    assert.match(src, /executionCalls:\s*0/, "F85 result guarantees executionCalls === 0 (never re-executes)");
    assert.match(src, /from\s+"\.\/agent-runtime\.js"/, "F85 imports the AgentRuntimeDeps TYPE only (never a parallel runtime module)");

    // (12) THE CONTRACT IS INERT — reuses the ONE hashContent, declares NO second crypto/execution authority.
    assert.match(ct, /hashContent/, "F85 outcome fingerprint reuses the ONE F18 hashContent");
    assert.ok(!/createHash|sha256|crypto\.\s*createHash/.test(ct), "F85 contract declares no second crypto authority");
    assert.ok(!/\brunAgent\b|runOrchestration|ToolExecutor|AgentRuntime|executor/g.test(ct), "F85 contract references no execution runtime (inert S3 domain type)");
    assert.match(ct, /representation\s*:\s*"EXECUTION_OUTCOME"/, "F85 stamps the inert EXECUTION_OUTCOME representation");
    assert.match(ct, /noNewAgentRun\s*:\s*true/, "F85 provenance asserts noNewAgentRun === true");
    assert.match(ct, /VERIFIED_SUCCESS requires genuinely/, "F85 validator enforces the VERIFIED_SUCCESS semantic floor (never manufactured §11)");
    assert.ok(!/type\s+ExecutionOutcome\s*=/.test(ct), "ExecutionOutcome is never a type alias of AgentRun/ExecutionProof/decision");
    const iface = ct.slice(ct.indexOf("export interface ExecutionOutcome "), ct.indexOf("export interface ExecutionOutcomeResult"));
    assert.ok(!/\bgoalId\b|\blimits\b|proposedPlan|governedPlan|executionCalls|toolCall|businessMutation|\bdecision\b/.test(iface), "ExecutionOutcome carries NO goal/limits/plan/decision/tool-call field (outcome != decision != execution)");

    // (13) THE F85 CONTRACT FLOWS THROUGH THE SAME BARREL (no new export surface).
    const barrel = readFileSync("packages/contracts/src/index.ts", "utf8");
    assert.match(barrel, /export\s+\*\s+from\s*"\.\/execution-outcome\.js"/, "barrel re-exports the F85 execution-outcome contract");
  });

  it("14au. FOUNDATION-86 OUTCOME CONSUMPTION & RESULT PROJECTION is a thin, INERT, READ-ONLY consumer of an ALREADY-CLOSED F85 ExecutionOutcome — it NEVER calls runAgent/runOrchestration/ToolExecutor (ZERO execution), NEVER calls the planner/LLM/gateway (ZERO-LLM), NEVER authorizes/re-decides/re-materializes, NEVER creates an objective/plan/candidate/reasoning input, NEVER creates or re-closes an outcome (no closeVerifiedExecutionOutcome), NEVER creates a 2nd proof/verification/hash/validation authority (it REUSES the existing validateExecutionOutcome + tenant-gated findRun), NEVER upgrades NOT_VERIFIED to VERIFIED_SUCCESS (semantic floor), NEVER persists anything (NO new table/store/migration/persistence), NEVER starts an autonomous loop, NEVER becomes a second source of truth (the derived projection is services-local and marked notASourceOfTruth — NEW_CONTRACT=0), tenant ONLY from the authenticated principal (foreign/missing fail-closed), and exposes no route/network/env surface", () => {
    const strip = (s) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
    const f = "services/api/src/outcome-consumption.ts";
    const src = strip(readFileSync(f, "utf8"));

    // (1) NO NEW EXECUTION (§9) — consumption opens NO execution door; ZERO execution calls.
    assert.ok(!/\brunAgent\b|runOrchestration|ToolExecutor|ToolPlane|executor\.execute|\.executeStep\(/.test(src), "F86 calls no execution runtime/executor — it only reads an already-closed outcome");
    assert.equal((src.match(/runAgent\s*\(/g) || []).length, 0, "F86 invokes runAgent ZERO times (consumption != execution)");

    // (2) ZERO LLM / PLANNER (§8) — never asks a model to read/validate/project the outcome.
    assert.ok(!/\.gateway|AIGateway|\.infer\s*\(|new\s+OllamaProvider|LocalModelProvider|11434|\/api\/(chat|generate)|ollama|planner|buildPlan/i.test(src), "F86 calls no LLM/gateway/provider/planner");

    // (3) NO NEW AUTHORIZATION / OBJECTIVE / PLAN (§10/§11/§12) — those belong upstream, out of scope.
    assert.ok(!/authorizeExecutionCandidate|acceptPlanProposal|materializeExecutionCandidate|governPlan|GovernanceGate|ApprovalStore|approveAgentRun|acquireCognitiveObjective|admitObjectiveCandidate|PlanProposal|ReasoningRequest|ExecutionCandidate|CognitiveObjective/.test(src), "F86 never authorizes / creates an objective / plans / reasons — post-outcome terminal boundary");

    // (4) NEVER RE-CLOSES OR RE-PROVES — it CONSUMES the F85 outcome, does NOT re-run F85/F84.
    assert.ok(!/closeVerifiedExecutionOutcome|buildExecutionProof|deriveExecutionProof|computeExecutionProof|verifyRun\s*\(|projectExecutionOutcome\s*\(/.test(src), "F86 does not re-close the outcome nor fabricate a 2nd proof/verification authority — PROOF_AUTHORITIES stays 1");

    // (5) REUSES THE EXISTING INTEGRITY AUTHORITY + tenant-gated read (§13) — no second validator.
    assert.match(src, /validateExecutionOutcome\s*\(/, "F86 validates with the EXISTING F85 validator (no second validation authority §13)");
    assert.match(src, /from\s+"@kelyos\/contracts"/, "F86 imports the existing F85 validator from the contracts barrel (reuse, not redefine)");
    assert.match(src, /store\.findRun/, "F86 reads the durable outcome through the EXISTING tenant-gated store");
    assert.ok(!/createHash|crypto\.|hashContent\s*\(|sha256/.test(src), "F86 introduces no second hash authority (HASH_AUTHORITIES stays 0 new)");

    // (6) NEVER MUTATES THE SOURCE OUTCOME — the projection is built by reading fields only.
    assert.ok(!/outcome\.[a-zA-Z]+\s*=[^=]/.test(src), "F86 never mutates the source ExecutionOutcome (read-only consumption §15)");

    // (7) TENANT FROM THE AUTHENTICATED PRINCIPAL ONLY + fail-closed (§17).
    assert.match(src, /principal\.tenantId/, "F86 takes the authoritative tenant from the principal");
    assert.match(src, /OUTCOME_NOT_FOUND/, "F86 fail-closes on a missing outcome");
    assert.match(src, /TENANT_MISMATCH/, "F86 fail-closes when the outcome tenant differs from the principal");
    assert.match(src, /NOT_AN_OUTCOME/, "F86 refuses a record that is not a durable EXECUTION_OUTCOME");

    // (8) SEMANTIC FLOOR (§14) — state/verified are mirrored VERBATIM, NEVER upgraded.
    assert.ok(!/state:\s*"VERIFIED_SUCCESS"/.test(src), "F86 never hardcodes a VERIFIED_SUCCESS state (mirrors outcome.state §14)");
    assert.ok(!/verified:\s*true\b/.test(src), "F86 never forces verified=true (mirrors outcome.verified §14)");
    assert.match(src, /state:\s*outcome\.state/, "F86 mirrors the closure state verbatim (never upgrades NOT_VERIFIED)");
    assert.match(src, /verified:\s*outcome\.verified/, "F86 mirrors the verified flag verbatim");

    // (9) NO AUTONOMOUS LOOP / COGNITIVE FEEDBACK (§12) — the chain terminates at the projection.
    assert.ok(!/while\s*\(|for\s*\(\s*;\s*;\s*\)|\bsetInterval\b|\brecursi|replan|selfReflect|self-heal|\bretry\b/.test(src), "F86 has no autonomous loop/retry/re-plan/self-heal (STOP at projection §12)");
    assert.ok(!/cognitive\.(write|append)|persistMemory|durableMemory|appendEvent|events\.append/.test(src), "F86 writes no cognitive feedback / durable memory / event (no notification-as-consumption confusion)");

    // (10) NO PERSISTENCE — consumption is READ-only (§20 NEW_TABLES/STORES/MIGRATIONS = 0).
    assert.ok(!/deps\.runs|runs\.create|updateRun|insertRun|CREATE TABLE|migrate\(|new\s+\w*Store\b/.test(src), "F86 persists nothing — no new table/store/migration and no write to any store");
    assert.ok(!/process\.env|DATABASE_URL|fetch\s*\(|createServer|\.route\(|addRoute|writeFileSync|node:fs|child_process/.test(src), "F86 reads no env/DB credential, opens no route/network/fs surface");

    // (11) DEPS ARE NARROW — only the tenant-gated read authority is reachable.
    assert.match(src, /Pick<AgentRuntimeDeps,\s*"store">/, "F86 deps are narrowed to the store read only (no runs/events/executor/gateway reach)");
    assert.match(src, /from\s+"\.\/agent-runtime\.js"/, "F86 imports the AgentRuntimeDeps TYPE only (never a parallel runtime module)");

    // (12) RESULT DTO HARD-ZEROES the execution/run/tool/LLM counters (invariant observable §8/§9).
    assert.match(src, /executionCalls:\s*0/, "F86 result guarantees executionCalls === 0");
    assert.match(src, /newAgentRuns:\s*0/, "F86 result guarantees newAgentRuns === 0");
    assert.match(src, /toolExecutions:\s*0/, "F86 result guarantees toolExecutions === 0");
    assert.match(src, /llmCalls:\s*0/, "F86 result guarantees llmCalls === 0");

    // (13) NO SECOND SOURCE OF TRUTH / NO NEW DOMAIN CONTRACT (§6/§16/§21) — the projection is services-local.
    assert.match(src, /notASourceOfTruth\s*:\s*true/, "F86 projection is explicitly subordinate to the F85 outcome (single source of truth §16)");
    assert.match(src, /derived:\s*true/, "F86 projection declares itself derived (never a new truth)");
    const ctFiles = readdirSync("packages/contracts/src").filter((n) => /consumption|projection|result-projection|outcome-consumption/i.test(n));
    assert.equal(ctFiles.length, 0, "NEW_CONTRACT === 0 — no consumption/projection contract was added to the domain");
    const f86Barrel = readFileSync("packages/contracts/src/index.ts", "utf8");
    assert.ok(!/outcome-consumption|result-projection|execution-outcome-projection/i.test(f86Barrel), "the contracts barrel exports NO F86 consumption/projection authority (stays services-local)");
  });

  it("14av. FOUNDATION-87 OUTCOME -> CONTINUATION PROPOSAL is a thin, INERT, ZERO-LLM, ZERO-PLANNER, ZERO-EXECUTION PROPOSITION boundary — it CONSUMES an already-closed F85 outcome ONLY through the existing F86 `consumeVerifiedExecutionOutcome` seam (never re-validating/re-hashing/re-closing), NEVER accepts an objective (no acceptCognitiveObjective/acceptObjectiveProposal), NEVER creates a CognitiveObjective / CognitiveObjectiveProposal / objective draft (a continuation proposal stays DISTINCT from an objective and never crosses F76), NEVER plans/reasons/materializes/authorizes, NEVER calls the planner/LLM/gateway/runAgent/ToolExecutor (deltas 0), NEVER starts an autonomous loop, NEVER upgrades the source proof level (NOT_VERIFIED -> NO_CONTINUATION, VERIFIED_SUCCESS carried verbatim), NEVER persists anything (the proposal is derived/reconstructible — NEW_TABLES/STORES/MIGRATIONS=0), NEVER creates a 2nd hash authority (proposalId derives from the already content-addressed outcomeId — no createHash/hashContent), NEVER becomes a second source of truth (the proposal is services-local, marked notASourceOfTruth/notAccepted/notExecutable/notAuthorizing — NEW_CONTRACT=0), tenant ONLY from the authenticated principal (foreign/missing fail-closed via F86), and exposes no route/network/env surface",
    () => {
    const strip = (s) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
    const f = "services/api/src/continuation-proposal.ts";
    const src = strip(readFileSync(f, "utf8"));

    // (1) NO EXECUTION (§15) — a proposal opens NO execution door; it never touches a runtime/executor.
    assert.ok(!/\brunAgent\b|runOrchestration|ToolExecutor|ToolPlane|executor\.execute|\.executeStep\(/.test(src), "F87 calls no execution runtime/executor — a proposal is not an execution");
    assert.equal((src.match(/runAgent\s*\(/g) || []).length, 0, "F87 invokes runAgent ZERO times");

    // (2) ZERO-LLM / ZERO-PLANNER (§10/§11) — the proposal logic is a pure deterministic function.
    assert.ok(!/\.gateway|AIGateway|\.infer\s*\(|new\s+OllamaProvider|LocalModelProvider|11434|\/api\/(chat|generate)|ollama|proposeCognitivePlan|planFromReasoningInput|runCognitiveAgent/i.test(src), "F87 calls no LLM/gateway/provider/planner");

    // (3) NO ACCEPTANCE / NO OBJECTIVE CREATION (§9/§13/§14) — a continuation proposal never becomes an objective nor crosses F76.
    assert.ok(!/acceptCognitiveObjective|acceptObjectiveProposal|buildCognitiveObjective|normalizeCognitiveObjective|proposeCognitiveObjective|acquireCognitiveObjective|finalizeCandidate|CognitiveObjectiveProposal|CognitiveObjective\b|ExecutionCandidate|authorizeExecutionCandidate|acceptPlanProposal|materializeExecutionCandidate|governPlan|GovernanceGate|ApprovalStore|approveAgentRun|PlanProposal|ReasoningRequest/.test(src), "F87 never accepts / creates an objective / plans / authorizes — proposal-only boundary");

    // (4) REUSES THE F86 CONSUMPTION SEAM (composition, not re-implementation) — no second validator/proof/hash.
    assert.match(src, /consumeVerifiedExecutionOutcome\s*\(/, "F87 consumes the closed outcome through the EXISTING F86 seam");
    assert.match(src, /from\s+['"]\.\/outcome-consumption\.js['"]/, "F87 imports the F86 consumption seam (reuse, not redefine)");
    assert.ok(!/validateExecutionOutcome\s*\(|closeVerifiedExecutionOutcome|buildExecutionProof|deriveExecutionProof|computeExecutionProof|computeExecutionOutcomeHash|projectExecutionOutcome\s*\(/.test(src), "F87 never re-validates / re-closes / re-proves the outcome (PROOF/VALIDATION authorities stay 1)");

    // (5) NO NEW HASH AUTHORITY (§18) — proposal identity DERIVES from the already content-addressed outcomeId.
    assert.ok(!/createHash|crypto\.|hashContent\s*\(|sha256/.test(src), "F87 introduces no second hash authority (HASH_AUTHORITIES stays 0 new)");
    assert.match(src, /deriveProposalId/, "F87 derives proposalId deterministically from canonical existing data");
    assert.match(src, /continuation_/, "F87 proposalId is a deterministic prefix of the existing content-addressed outcomeId");

    // (6) SEMANTIC FLOOR (§20) — proof level is carried VERBATIM; a proposal never upgrades the source.
    assert.match(src, /sourceState:\s*p\.state/, "F87 mirrors the source state verbatim (never a hardcoded upgrade)");
    assert.match(src, /proofLevel:\s*p\.verified \?/, "F87 derives proofLevel from the source verified flag (never higher than the source)");
    assert.ok(!/proofLevel:\s*["']VERIFIED["']\s*[,}]/.test(src), "F87 never hardcodes proofLevel=VERIFIED");
    assert.match(src, /SOURCE_NOT_VERIFIED_SUCCESS/, "F87 returns NO_CONTINUATION (fail-closed) for a non-VERIFIED_SUCCESS source");

    // (7) PROPOSED != ACCEPTED (§14) — the proposal state is ALWAYS PROPOSED and never crosses F76.
    assert.match(src, /proposalState:\s*["']PROPOSED["']/, "F87 proposal state is always PROPOSED");
    assert.ok(!/proposalState:\s*["']ACCEPTED/.test(src), "F87 never sets an ACCEPTED proposal state");
    assert.match(src, /accepted:\s*false/, "F87 proposal is explicitly not accepted");
    assert.match(src, /executable:\s*false/, "F87 proposal is explicitly not executable");
    assert.match(src, /authorizing:\s*false/, "F87 proposal is explicitly not authorizing");

    // (8) NO AUTONOMOUS LOOP (§13) — F87 never fabricates intent; no continuation is decided by itself.
    assert.match(src, /NO_CONTINUATION_INTENT/, "F87 returns NO_CONTINUATION when no explicit intent is supplied (no self-generated continuation)");
    assert.ok(!/while\s*\(|for\s*\(\s*;\s*;\s*\)|\bsetInterval\b|\brecursi|replan|selfReflect|self-heal|\bretry\b/.test(src), "F87 has no autonomous loop/retry/re-plan/self-heal (STOP at proposal §13)");

    // (9) NO PERSISTENCE (§17) — the proposal is derived/reconstructible; nothing is written.
    assert.ok(!/deps\.runs|runs\.create|updateRun|insertRun|CREATE TABLE|migrate\(|new\s+\w*Store\b|\.save\(|appendEvent|events\.append|cognitive\.write|persistMemory/.test(src), "F87 persists nothing — reconstructible from the source outcome");
    assert.ok(!/process\.env|DATABASE_URL|fetch\s*\(|createServer|\.route\(|addRoute|writeFileSync|node:fs|child_process/.test(src), "F87 reads no env/DB credential, opens no route/network/fs surface");

    // (10) DEPS ARE NARROW — only the F86 consumption dependency (store read) is reachable.
    assert.match(src, /OutcomeConsumptionDeps/, "F87 deps are narrowed to the F86 consumption dependency (no runs/executor/gateway/planner reach)");
    assert.ok(!/from\s+['"]\.\/agent-runtime\.js['"]/.test(src) || !/runAgent/.test(src), "F87 imports no execution runtime surface");

    // (11) RESULT DTO HARD-ZEROES the execution/planner/LLM/agent-run/tool/outcome counters (invariant observable §10/§15/§22).
    assert.match(src, /executionCalls:\s*0/, "F87 result guarantees executionCalls === 0");
    assert.match(src, /plannerCalls:\s*0/, "F87 result guarantees plannerCalls === 0");
    assert.match(src, /llmCalls:\s*0/, "F87 result guarantees llmCalls === 0");
    assert.match(src, /agentRuns:\s*0/, "F87 result guarantees agentRuns === 0");
    assert.match(src, /toolExecutions:\s*0/, "F87 result guarantees toolExecutions === 0");
    assert.match(src, /outcomeDelta:\s*0/, "F87 result guarantees outcomeDelta === 0");

    // (12) NO SECOND SOURCE OF TRUTH / NO NEW DOMAIN CONTRACT (§6/§16/§21) — the proposal is services-local.
    assert.match(src, /notASourceOfTruth\s*:\s*true/, "F87 proposal is explicitly subordinate to the F85 outcome (single source of truth §16)");
    assert.match(src, /notAccepted\s*:\s*true/, "F87 proposal declares itself not accepted (never an objective)");
    const ctFiles = readdirSync("packages/contracts/src").filter((n) => /continuation|next-objective|next_objective|continuation-proposal/i.test(n));
    assert.equal(ctFiles.length, 0, "NEW_CONTRACT === 0 — no continuation-proposal contract was added to the domain");
    const f87Barrel = readFileSync("packages/contracts/src/index.ts", "utf8");
    assert.ok(!/continuation-proposal|ContinuationProposal|proposeContinuation/i.test(f87Barrel), "the contracts barrel exports NO F87 continuation-proposal authority (stays services-local)");
  });

  it("14aw. FOUNDATION-88 CONTINUATION PROPOSAL ACCEPTANCE is a thin, INERT F76 compositor — it REUSES the canonical F76 acceptance authority (proposeCognitiveObjective + acceptObjectiveProposal) to turn an explicitly-ACCEPTED F87 ContinuationProposal into a governed CognitiveObjective, NEVER creates a second objective-acceptance authority (no ContinuationAcceptanceAuthority/ContinuationGovernor/SecondObjectiveAcceptance), NEVER auto-accepts (an explicit decision==='ACCEPT' is required; any other value => REJECTED), NEVER upgrades the source proof level (NOT_VERIFIED => REJECTED, semantic floor), re-verifies source-outcome integrity ONLY through the existing F86 consumeVerifiedExecutionOutcome seam (no 2nd validator/proof/hash — no validateExecutionOutcome/createHash/hashContent), NEVER plans/reasons/materializes/authorizes/executes (no planner/planFromReasoningInput/runCognitiveAgent/reasoningInput/runAgent/ToolExecutor/authorizeExecutionCandidate), NEVER calls an LLM/gateway/provider (ZERO-LLM), NEVER starts an autonomous loop (never reconnects the accepted objective to F78->F84), NEVER persists anything (the accepted objective is content-addressed/reconstructible — NEW_TABLES/STORES/MIGRATIONS=0), tenant ONLY from the authenticated principal (foreign/missing fail-closed), and NEVER becomes a second source of truth (the result is a services-local DTO marked notASourceOfTruth/f76Canonical — NEW_CONTRACT=0)", () => {
    const strip = (s) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
    const f = "services/api/src/continuation-acceptance.ts";
    const src = strip(readFileSync(f, "utf8"));

    // (1) NO EXECUTION / PLANNER / LLM / TOOL (§16/§17/§18) — acceptance is a pure F76 routing.
    assert.ok(!/\brunAgent\b|runOrchestration|ToolExecutor|ToolPlane|executor\.execute|\.executeStep\(/.test(src), "F88 calls no execution runtime/executor");
    assert.equal((src.match(/runAgent\s*\(/g) || []).length, 0, "F88 invokes runAgent ZERO times");
    assert.ok(!/proposeCognitivePlan|planFromReasoningInput|runCognitiveAgent|ReasoningRequest|authorizeExecutionCandidate|acceptPlanProposal|materializeExecutionCandidate|GovernanceGate|ApprovalStore|approveAgentRun/.test(src), "F88 never plans / reasons / materializes / authorizes — acceptance-only boundary (§17/§18)");
    assert.ok(!/\.gateway|AIGateway|\.infer\s*\(|new\s+OllamaProvider|LocalModelProvider|11434|\/api\/(chat|generate)|ollama/i.test(src), "F88 calls no LLM/gateway/provider (ZERO-LLM §16)");

    // (2) REUSES THE CANONICAL F76 ACCEPTANCE AUTHORITY (§5/§6/§10) — no second objective authority.
    assert.match(src, /proposeCognitiveObjective\s*\(/, "F88 adapts the proposal through the EXISTING F76 proposeCognitiveObjective");
    assert.match(src, /acceptObjectiveProposal\s*\(/, "F88 accepts through the EXISTING F76 acceptObjectiveProposal (canonical authority, no 2nd acceptance)");
    assert.match(src, /from\s+"@kelyos\/contracts"/, "F88 imports the F76/F74 authorities from the contracts barrel (reuse, not redefine)");
    assert.ok(!/class\s+\w*(ContinuationAcceptanceAuthority|ContinuationGovernor|ObjectiveAcceptanceGovernor|SecondObjectiveAcceptance)/.test(src), "F88 creates NO second objective-acceptance authority (NEW_AUTHORITIES=0 §5)");

    // (3) SOURCE-INTEGRITY RE-VERIFICATION VIA F86 (§14) — no second validator/proof/hash.
    assert.match(src, /consumeVerifiedExecutionOutcome\s*\(/, "F88 re-verifies the source outcome through the EXISTING F86 seam (§14)");
    assert.match(src, /from\s+["']\.\/outcome-consumption\.js["']/, "F88 imports the F86 consumption seam (reuse, not redefine)");
    assert.ok(!/validateExecutionOutcome\s*\(|closeVerifiedExecutionOutcome|buildExecutionProof|computeExecutionOutcomeHash|projectExecutionOutcome\s*\(/.test(src), "F88 never re-validates / re-closes / re-proves the outcome (PROOF/VALIDATION authorities stay 1)");
    assert.ok(!/createHash|crypto\.|hashContent\s*\(|sha256/.test(src), "F88 introduces no second hash authority (identity comes from F74 via F76 §12)");

    // (4) NO AUTO-ACCEPTANCE (§7/§9) — an explicit ACCEPT decision is mandatory; else REJECTED.
    assert.match(src, /params\.decision\s*!==\s*["']ACCEPT["']/, "F88 requires an explicit ACCEPT decision (proposal validity != acceptance decision §9)");
    assert.match(src, /NO_EXPLICIT_ACCEPTANCE/, "F88 leaves a proposal unaccepted without an explicit decision (§9)");

    // (5) SEMANTIC FLOOR (§15/§20) — a NOT_VERIFIED continuation is never upgraded to an accepted objective.
    assert.match(src, /SOURCE_NOT_VERIFIED_SUCCESS/, "F88 rejects a NOT_VERIFIED continuation (never upgrades the proof §15)");
    assert.ok(!/state:\s*["']VERIFIED_SUCCESS["']/.test(src), "F88 never fabricates a VERIFIED_SUCCESS state");

    // (6) TENANT ISOLATION (§13) + AUTH fail-closed.
    assert.match(src, /principal\.tenantId/, "F88 takes the authoritative tenant from the principal");
    assert.match(src, /TENANT_MISMATCH/, "F88 rejects a proposal from another tenant");
    assert.match(src, /AUTH_REQUIRED/, "F88 fails closed on a missing principal");

    // (7) SOURCE INTEGRITY + COHERENCE fail-closed (§8.6/§8.7).
    assert.match(src, /SOURCE_INTEGRITY_FAILED/, "F88 rejects when the source outcome fails the F86 integrity re-check");
    assert.match(src, /SOURCE_HASH_MISMATCH/, "F88 rejects when the proposal no longer matches its durable source outcome");

    // (8) F74 OBJECTIVE INVARIANTS re-checked through the EXISTING validators (no 2nd validator).
    assert.match(src, /validateCognitiveObjective\s*\(/, "F88 validates the accepted objective with the EXISTING F74 validator (§8.11)");
    assert.match(src, /validateCognitiveObjectiveAcquisition\s*\(/, "F88 validates the F76 acquisition with the EXISTING validator");

    // (9) NO AUTONOMOUS LOOP (§19) — never reconnects the accepted objective to F78->F84.
    assert.ok(!/while\s*\(|for\s*\(\s*;\s*;\s*\)|\bsetInterval\b|\brecursi|replan|selfReflect|self-heal|\bretry\b/.test(src), "F88 has no autonomous loop/retry/re-plan/self-heal (STOP at accepted objective §19)");

    // (10) NO PERSISTENCE (§20/§24) — nothing is written; objective identity is content-addressed.
    assert.ok(!/deps\.runs|runs\.create|updateRun|insertRun|CREATE TABLE|migrate\(|new\s+\w*Store\b|\.save\(|appendEvent|events\.append|persistMemory|cognitive\.write/.test(src), "F88 persists nothing — reuses no store write and adds no table/store/migration");
    assert.ok(!/process\.env|DATABASE_URL|fetch\s*\(|createServer|\.route\(|addRoute|writeFileSync|node:fs|child_process/.test(src), "F88 reads no env/DB credential, opens no route/network/fs surface");

    // (11) DEPS ARE NARROW — only the F86 consumption dependency (store read) is reachable.
    assert.match(src, /OutcomeConsumptionDeps/, "F88 deps are narrowed to the F86 consumption dependency (no runs/executor/gateway/planner reach)");
    assert.match(src, /from\s+["']\.\/continuation-proposal\.js["']/, "F88 consumes the F87 ContinuationProposal type (acceptance of an existing proposal, not a re-derivation)");

    // (12) RESULT DTO HARD-ZEROES the execution/planner/LLM/agent-run/tool/outcome counters (§16/§17/§18).
    assert.match(src, /executionCalls:\s*0/, "F88 result guarantees executionCalls === 0");
    assert.match(src, /plannerCalls:\s*0/, "F88 result guarantees plannerCalls === 0");
    assert.match(src, /llmCalls:\s*0/, "F88 result guarantees llmCalls === 0");
    assert.match(src, /agentRuns:\s*0/, "F88 result guarantees agentRuns === 0");
    assert.match(src, /toolExecutions:\s*0/, "F88 result guarantees toolExecutions === 0");
    assert.match(src, /outcomeDelta:\s*0/, "F88 result guarantees outcomeDelta === 0");

    // (13) NO SECOND SOURCE OF TRUTH / NO NEW DOMAIN CONTRACT (§21/§6) — the result is services-local.
    assert.match(src, /notASourceOfTruth\s*:\s*true/, "F88 result is explicitly subordinate to the F74 objective authority (single source of truth §21)");
    assert.match(src, /noNewObjectiveAuthority\s*:\s*true/, "F88 asserts it creates no new objective authority (§5)");
    assert.match(src, /f76Canonical\s*:\s*true/, "F88 asserts F76 remains the canonical acceptance authority (§10)");
    const ctFiles = readdirSync("packages/contracts/src").filter((n) => /continuation-acceptance|acceptance-authority|objective-acceptance|second-objective/i.test(n));
    assert.equal(ctFiles.length, 0, "NEW_CONTRACTS === 0 — no continuation-acceptance contract was added to the domain");
    const f88Barrel = readFileSync("packages/contracts/src/index.ts", "utf8");
    assert.ok(!/continuation-acceptance|acceptContinuationProposal|ContinuationAcceptance/i.test(f88Barrel), "the contracts barrel exports NO F88 continuation-acceptance authority (stays services-local)");
  });

  it("14ax. FOUNDATION-89 ACCEPTED OBJECTIVE -> REASONING RE-ENTRY is a thin, INERT F78 compositor — it REUSES the existing, generic F78 toReasoningRequest to re-enter an F88 ACCEPTED CognitiveObjective as a ReasoningRequest, NEVER creates a second reasoning authority (no ContinuationReasoningAuthority/ReentryObjective/ContinuationReasoningAuthority/ObjectiveReentryStore), NEVER plans/reasons downstream (no buildReasoningInput/assembleReasoningInput/proposeCognitivePlan/planFromReasoningInput/runCognitiveAgent — it never calls F79/F80), NEVER calls an LLM/gateway/provider (ZERO-LLM), NEVER authorizes/executes (no runAgent/runOrchestration/ToolExecutor/authorizeExecutionCandidate/materializeExecutionCandidate), NEVER reconnects the request to F78->F84 or recalls F87/F88 (no autonomous loop), NEVER rebuilds objective identity (no computeObjectiveHash/deriveObjectiveId/buildCognitiveObjective/normalizeCognitiveObjective — reentry != a 2nd objective authority), NEVER re-hashes (no createHash/hashContent/sha256 — the request/objective hashes come from F74/F78), persists nothing (NEW_TABLES/STORES/MIGRATIONS=0), tenant ONLY from the authenticated principal (missing => AUTH_REQUIRED, foreign => rejected via F78), NEVER becomes a second source of truth (the result is a services-local DTO marked notASourceOfTruth/f78Canonical/reentryNotPlanning/neverCallsF79F80 — NEW_CONTRACT=0), and exposes no route/network/env surface", () => {
    const strip = (s) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
    const f = "services/api/src/reasoning-reentry.ts";
    const src = strip(readFileSync(f, "utf8"));

    // (1) NO EXECUTION / PLANNER / LLM / TOOL (§8/§9/§10) — re-entry is a pure F78 projection.
    assert.ok(!/\brunAgent\b|runOrchestration|ToolExecutor|ToolPlane|executor\.execute|\.executeStep\(/.test(src), "F89 calls no execution runtime/executor");
    assert.equal((src.match(/runAgent\s*\(/g) || []).length, 0, "F89 invokes runAgent ZERO times");
    assert.ok(!/proposeCognitivePlan|planFromReasoningInput|runCognitiveAgent|buildReasoningInput|assembleReasoningInput|toReasoningInput|authorizeExecutionCandidate|acceptPlanProposal|materializeExecutionCandidate|GovernanceGate|ApprovalStore|approveAgentRun/.test(src), "F89 never plans / assembles a ReasoningInput (F79) / materializes / authorizes — reentry-only boundary (§7/§9)");
    assert.ok(!/\.gateway|AIGateway|\.infer\s*\(|new\s+OllamaProvider|LocalModelProvider|11434|\/api\/(chat|generate)|ollama/i.test(src), "F89 calls no LLM/gateway/provider (ZERO-LLM §8)");

    // (2) REUSES THE EXISTING F78 REASONING AUTHORITY (§5/§6) — no second reasoning authority.
    assert.match(src, /toReasoningRequest\s*\(/, "F89 re-enters through the EXISTING F78 toReasoningRequest (canonical, generic over any accepted objective)");
    assert.match(src, /from\s+"@kelyos\/contracts"/, "F89 imports the F78 authority from the contracts barrel (reuse, not redefine)");
    assert.ok(!/class\s+\w*(ContinuationReasoningAuthority|ReentryObjective|ObjectiveReentryStore|SecondReasoningAuthority|ContinuationReasoningRequest)/.test(src), "F89 creates NO second reasoning/re-entry authority (NEW_AUTHORITIES=0 §6)");

    // (3) NO SECOND OBJECTIVE-IDENTITY / HASH AUTHORITY (§12/§15) — identity comes from F74/F78 via F78.
    assert.ok(!/computeObjectiveHash\s*\(|deriveObjectiveId\s*\(|buildCognitiveObjective\s*\(|normalizeCognitiveObjective\s*\(/.test(src), "F89 never rebuilds a CognitiveObjective identity (reentry != a 2nd objective authority §12)");
    assert.ok(!/createHash|crypto\.|hashContent\s*\(|sha256/.test(src), "F89 introduces no second hash authority (HASH_AUTHORITIES stays 0 new §15)");

    // (4) TENANT FROM THE AUTHENTICATED PRINCIPAL ONLY (§13) + fail-closed.
    assert.match(src, /principal\.tenantId/, "F89 takes the authoritative tenant from the principal");
    assert.match(src, /AUTH_REQUIRED/, "F89 fails closed on a missing principal (§13)");
    assert.match(src, /OBJECTIVE_ABSENT/, "F89 fails closed when no accepted objective is supplied (§12)");

    // (5) NO AUTONOMOUS LOOP / NO RECALL OF F86/F87/F88 / NO F78->F84 RECONNECTION (§11) — critical.
    assert.ok(!/while\s*\(|for\s*\(\s*;\s*;\s*\)|\bsetInterval\b|\brecursi|replan|selfReflect|self-heal|\bretry\b/.test(src), "F89 has no autonomous loop/retry/re-plan/self-heal (STOP at ReasoningRequest §11)");
    assert.ok(!/consumeVerifiedExecutionOutcome|proposeContinuationFromOutcome|acceptContinuationProposal|executeAuthorizedExecution|closeVerifiedExecutionOutcome/.test(src), "F89 never recalls F86/F87/F88 nor re-executes/re-closes (no F78->F84 reconnection §11)");

    // (6) NO PERSISTENCE (§17) — the request is deterministic/reconstructible; nothing is written.
    assert.ok(!/deps\.runs|runs\.create|updateRun|insertRun|CREATE TABLE|migrate\(|new\s+\w*Store\b|\.save\(|appendEvent|events\.append|persistMemory|cognitive\.write/.test(src), "F89 persists nothing — no new table/store/migration (NEW_TABLES/STORES/MIGRATIONS=0 §17)");
    assert.ok(!/process\.env|DATABASE_URL|fetch\s*\(|createServer|\.route\(|addRoute|writeFileSync|node:fs|child_process/.test(src), "F89 reads no env/DB credential, opens no route/network/fs surface");

    // (7) RESULT DTO HARD-ZEROES the LLM/planner/execution/agent-run/tool/outcome counters (§8/§9/§10).
    assert.match(src, /llmCalls:\s*0/, "F89 result guarantees llmCalls === 0");
    assert.match(src, /plannerCalls:\s*0/, "F89 result guarantees plannerCalls === 0");
    assert.match(src, /executionCalls:\s*0/, "F89 result guarantees executionCalls === 0");
    assert.match(src, /agentRuns:\s*0/, "F89 result guarantees agentRuns === 0");
    assert.match(src, /toolExecutions:\s*0/, "F89 result guarantees toolExecutions === 0");
    assert.match(src, /outcomeDelta:\s*0/, "F89 result guarantees outcomeDelta === 0");

    // (8) RE-ENTRY != PLANNING — the result structurally declares it produces NO downstream stage (§7).
    assert.match(src, /reasoningInputCreated:\s*false/, "F89 never creates a ReasoningInput (F79) — reentry-only");
    assert.match(src, /planProposalCreated:\s*false/, "F89 never creates a PlanProposal (F80)");
    assert.match(src, /executionCandidateCreated:\s*false/, "F89 never creates an ExecutionCandidate (F82)");
    assert.match(src, /executionAuthorizationCreated:\s*false/, "F89 never creates an ExecutionAuthorization (F83)");

    // (9) NO SECOND SOURCE OF TRUTH / NO NEW DOMAIN CONTRACT (§14/§6) — the result is services-local.
    assert.match(src, /notASourceOfTruth\s*:\s*true/, "F89 result is explicitly subordinate to the F78 ReasoningRequest authority");
    assert.match(src, /f78Canonical\s*:\s*true/, "F89 asserts F78 remains the canonical reasoning-request authority (§5)");
    assert.match(src, /reentryNotPlanning\s*:\s*true/, "F89 asserts reentry != planning (§7)");
    assert.match(src, /neverCallsF79F80\s*:\s*true/, "F89 asserts it never calls F79/F80 (§11)");
    const ctFiles = readdirSync("packages/contracts/src").filter((n) => /reasoning-reentry|reentry|re-entry|objective-reentry/i.test(n));
    assert.equal(ctFiles.length, 0, "NEW_CONTRACTS === 0 — no reasoning-reentry contract was added to the domain");
    const f89Barrel = readFileSync("packages/contracts/src/index.ts", "utf8");
    assert.ok(!/reasoning-reentry|reenterAcceptedObjective|ReasoningReentry/i.test(f89Barrel), "the contracts barrel exports NO F89 reasoning-reentry authority (stays services-local)");
  });

  it("14ay. FOUNDATION-90 REASONING REQUEST -> REASONING INPUT is a thin, INERT F79 compositor — it REUSES the existing canonical F79 assembleReasoningInput (-> buildReasoningInput) to turn an F89 re-entry ReasoningRequest into a validated ReasoningInput, NEVER creates a second reasoning-input authority (no ContinuationReasoningInput/ReentryReasoningInput/F90ReasoningInput/AcceptedReasoningInput/ReasoningInputV2/SecondReasoningInputAuthority), NEVER calls the contract buildReasoningInput directly (single compositor = assembleReasoningInput), NEVER re-validates/re-hashes independently (no createHash/hashContent/sha256/computeReasoningInputHash/deriveReasoningInputId — the input identity comes from F79), NEVER plans/reasons downstream (no proposeCognitivePlan/planFromReasoningInput/runCognitiveAgent/plannerInputFromReasoningInput — it STOPS at ReasoningInput and never turns it into a PlanProposal), NEVER calls an LLM/gateway/provider (ZERO-LLM), NEVER authorizes/executes (no runAgent/runOrchestration/ToolExecutor/authorizeExecutionCandidate/materializeExecutionCandidate/ApprovalStore), NEVER recalls F87/F88/F89 (no autonomous loop) and NEVER re-derives a ReasoningRequest, persists nothing (NEW_TABLES/STORES/MIGRATIONS=0), tenant ONLY from the authenticated principal (missing => AUTH_REQUIRED, absent request => REQUEST_ABSENT), NEVER becomes a second source of truth (the result is a services-local DTO marked notASourceOfTruth/f79Canonical/reasoningInputNotPlan/neverCallsPlanner — NEW_CONTRACT=0), and exposes no route/network/env/fs surface", () => {
    const strip = (s) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
    const f = "services/api/src/reasoning-input-reentry.ts";
    const src = strip(readFileSync(f, "utf8"));

    // (1) NO EXECUTION / PLANNER / LLM / TOOL (§7) — the boundary is a pure F79 transform.
    assert.ok(!/\brunAgent\b|runOrchestration|ToolExecutor|ToolPlane|executor\.execute|\.executeStep\(/.test(src), "F90 calls no execution runtime/executor");
    assert.equal((src.match(/runAgent\s*\(/g) || []).length, 0, "F90 invokes runAgent ZERO times");
    assert.ok(!/proposeCognitivePlan|planFromReasoningInput|runCognitiveAgent|plannerInputFromReasoningInput|acceptPlanProposal|authorizeExecutionCandidate|materializeExecutionCandidate|GovernanceGate|ApprovalStore|approveAgentRun/.test(src), "F90 never plans / composes planner input / materializes / authorizes — it STOPS at ReasoningInput (§2/§26)");
    assert.ok(!/\.gateway|AIGateway|\.infer\s*\(|new\s+OllamaProvider|LocalModelProvider|11434|\/api\/(chat|generate)|ollama/i.test(src), "F90 calls no LLM/gateway/provider (ZERO-LLM §7)");

    // (2) REUSES THE EXISTING F79 REASONING-INPUT AUTHORITY (§5/§6) — no second authority, single compositor.
    assert.match(src, /assembleReasoningInput\s*\(/, "F90 transforms through the EXISTING F79 assembleReasoningInput compositor");
    assert.match(src, /from\s+"\.\/reasoning-input\.js"/, "F90 imports the F79 compositor (reuse, not redefine)");
    assert.ok(!/buildReasoningInput\s*\(/.test(src), "F90 never calls the contract buildReasoningInput directly — it reuses the single assembleReasoningInput compositor (no 2nd path §5)");
    assert.ok(!/class\s+\w*(ContinuationReasoningInput|ReentryReasoningInput|F90ReasoningInput|AcceptedReasoningInput|ReasoningInputV2|SecondReasoningInputAuthority|ReasoningInputReentryAuthority)/.test(src), "F90 creates NO second reasoning-input authority (NEW_AUTHORITIES=0 §5)");

    // (3) NO SECOND HASH / IDENTITY / VALIDATOR AUTHORITY (§8) — identity comes from F79.
    assert.ok(!/createHash|crypto\.|hashContent\s*\(|sha256/.test(src), "F90 introduces no second hash authority (HASH_AUTHORITIES stays 0 new §8)");
    assert.ok(!/computeReasoningInputHash\s*\(|deriveReasoningInputId\s*\(|computeReasoningRequestHash\s*\(|deriveReasoningRequestId\s*\(|validateReasoningInput\s*\(/.test(src), "F90 never re-derives/re-validates the input fingerprints itself — it reuses F79 output (§8 no second validator)");

    // (4) TENANT FROM THE AUTHENTICATED PRINCIPAL ONLY (§10) + fail-closed.
    assert.match(src, /principal\.tenantId/, "F90 takes the authoritative tenant from the principal");
    assert.match(src, /AUTH_REQUIRED/, "F90 fails closed on a missing principal (§10)");
    assert.match(src, /REQUEST_ABSENT/, "F90 fails closed when no ReasoningRequest is supplied (§9)");

    // (5) NO AUTONOMOUS LOOP / NO RECALL OF F87/F88/F89 / NO DOWNSTREAM RECONNECTION (§14) — critical.
    assert.ok(!/while\s*\(|for\s*\(\s*;*\s*;\s*\)|\bsetInterval\b|\brecursi|replan|selfReflect|self-heal|\bretry\b/.test(src), "F90 has no autonomous loop/retry/re-plan/self-heal (STOP at ReasoningInput §14)");
    assert.ok(!/consumeVerifiedExecutionOutcome|proposeContinuationFromOutcome|acceptContinuationProposal|executeAuthorizedExecution|closeVerifiedExecutionOutcome|reenterAcceptedObjectiveForReasoning/.test(src), "F90 never recalls F86/F87/F88/F89 nor re-derives a request (no loop §14)");

    // (6) NO PERSISTENCE (§13) — the input is deterministic/reconstructible; nothing is written.
    assert.ok(!/deps\.runs|runs\.create|updateRun|insertRun|CREATE TABLE|migrate\(|new\s+\w*Store\b|\.save\(|appendEvent|events\.append|persistMemory|cognitive\.write/.test(src), "F90 persists nothing — no new table/store/migration (NEW_TABLES/STORES/MIGRATIONS=0 §13)");
    assert.ok(!/process\.env|DATABASE_URL|fetch\s*\(|createServer|\.route\(|addRoute|writeFileSync|node:fs|child_process/.test(src), "F90 reads no env/DB credential, opens no route/network/fs surface");

    // (7) RESULT DTO HARD-ZEROES the LLM/planner/execution/agent-run/tool/outcome counters (§7/§13).
    assert.match(src, /llmCalls:\s*0/, "F90 result guarantees llmCalls === 0");
    assert.match(src, /plannerCalls:\s*0/, "F90 result guarantees plannerCalls === 0");
    assert.match(src, /executionCalls:\s*0/, "F90 result guarantees executionCalls === 0");
    assert.match(src, /agentRuns:\s*0/, "F90 result guarantees agentRuns === 0");
    assert.match(src, /toolExecutions:\s*0/, "F90 result guarantees toolExecutions === 0");
    assert.match(src, /outcomeDelta:\s*0/, "F90 result guarantees outcomeDelta === 0");

    // (8) STOP AT REASONING INPUT — the result structurally declares it produces NO downstream stage (§2/§26).
    assert.match(src, /planProposalCreated:\s*false/, "F90 never creates a PlanProposal (F80)");
    assert.match(src, /executionCandidateCreated:\s*false/, "F90 never creates an ExecutionCandidate (F82)");
    assert.match(src, /executionAuthorizationCreated:\s*false/, "F90 never creates an ExecutionAuthorization (F83)");

    // (9) NO SECOND SOURCE OF TRUTH / NO NEW DOMAIN CONTRACT (§11/§5) — the result is services-local.
    assert.match(src, /notASourceOfTruth\s*:\s*true/, "F90 result is explicitly subordinate to the F79 ReasoningInput authority");
    assert.match(src, /f79Canonical\s*:\s*true/, "F90 asserts F79 remains the canonical reasoning-input authority (§5)");
    assert.match(src, /reasoningInputNotPlan\s*:\s*true/, "F90 asserts ReasoningInput != Plan (§26)");
    assert.match(src, /neverCallsPlanner\s*:\s*true/, "F90 asserts it never calls the planner (§7/§14)");
    const ctFiles = readdirSync("packages/contracts/src").filter((n) => /reasoning-input-reentry|reentry.*reasoning.*input|reasoning-input-v2/i.test(n));
    assert.equal(ctFiles.length, 0, "NEW_CONTRACTS === 0 — no reasoning-input-reentry contract was added to the domain");
    const f90Barrel = readFileSync("packages/contracts/src/index.ts", "utf8");
    assert.ok(!/reasoning-input-reentry|materializeReentryReasoningInput|ReasoningInputReentry/i.test(f90Barrel), "the contracts barrel exports NO F90 reasoning-input-reentry authority (stays services-local)");
  });

  it("14az. FOUNDATION-91 REASONING INPUT -> PLANNER reuses the SINGLE existing F80 boundary (planFromReasoningInput -> proposeCognitivePlan) — F91 introduces NO new planner authority / NO parallel planner boundary file / NO second plan contract, the F90 compositor NEVER auto-chains to the planner (STOP at ReasoningInput, no loop), the planner boundary STOPS at the PlanProposal (no auto-acceptance by F81, no materialization/authorization/execution/AgentRun, no parallel LLM/gateway, no re-hash/re-validate), and the real-model path is honestly gated by availability (skip != PASS)", () => {
    const strip = (s) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");

    // (1) SINGLE ReasoningInput->planner boundary + SINGLE planner proposal core (§5 reuse).
    const apiFiles = listTsFiles("services/api/src");
    const boundaryExporters = [];
    const coreExporters = [];
    for (const f of apiFiles) {
      const body = strip(readFileSync(f, "utf8"));
      const norm = f.split(/[\\/]+/).join("/");
      if (/export\s+(async\s+)?function\s+planFromReasoningInput\b/.test(body)) boundaryExporters.push(norm);
      if (/export\s+(async\s+)?function\s+proposeCognitivePlan\b/.test(body)) coreExporters.push(norm);
    }
    assert.deepEqual(boundaryExporters, ["services/api/src/reasoning-input-planner.ts"], "exactly ONE ReasoningInput->planner boundary exists (NEW_PLANNER=0, no parallel seam §5)");
    assert.deepEqual(coreExporters, ["services/api/src/cognitive-planner.ts"], "exactly ONE planner proposal core exists (no second planner authority §5)");

    // (2) F91 added NO new planner-boundary/compositor module (the frontier stays the F80 one).
    const newF91 = readdirSync("services/api/src").filter((n) => /^(f91|reasoning-plan|reasoning-input-to-plan|plan-proposal-boundary|planner-boundary|reasoning-input-planner-v2)/i.test(n));
    assert.deepEqual(newF91, [], "NEW_AUTHORITY=0 — no new ReasoningInput->planner boundary file was created (§5/§111)");

    // (3) The F90 compositor NEVER chains to the planner / never auto-loops (§10 no loop).
    const reentry = strip(readFileSync("services/api/src/reasoning-input-reentry.ts", "utf8"));
    assert.ok(!/planFromReasoningInput|proposeCognitivePlan|runCognitiveAgent|acceptPlanProposal|materializePlanFromAccepted|authorizeExecutionCandidate|executeAuthorizedExecution|runAgent|runOrchestration|ToolExecutor/.test(reentry), "F90 never invokes the planner/acceptance/execution — the chain only reaches the planner as an EXPLICIT, SEPARATE F91 step (§10)");

    // (4) The planner boundary STOPS at the proposal — NO auto-acceptance / execution (§7/§9/§10).
    const boundary = strip(readFileSync("services/api/src/reasoning-input-planner.ts", "utf8"));
    assert.ok(!/acceptPlanProposal|acceptedObjectiveForScope|admitObjectiveCandidate|materializeExecutionCandidate|authorizeExecutionCandidate|executeAuthorizedExecution|closeVerifiedExecutionOutcome|runAgent|runCognitiveAgent|runOrchestration|ToolExecutor|new\s+AgentRun|createRun|\.execute\(/.test(boundary), "F91 boundary never accepts (F81), materializes (F82), authorizes (F83) or executes (F84) — PLAN PROPOSAL != ACCEPTED PLAN (§7/§9)");
    assert.match(boundary, /proposeCognitivePlan\s*\(/, "F91 delegates to the SINGLE existing planner core (reuse, not a second planner §5)");
    assert.ok(!/\.gateway|AIGateway|new\s+OllamaProvider|LocalModelProvider|\bfetch\s*\(|11434|\/api\/(chat|generate)/i.test(boundary), "F91 boundary opens NO parallel LLM/gateway path (the existing planner core owns the single frontier §8)");

    // (5) NO new plan contract / NO new contracts export — the output is the EXISTING F60 PlanProposal.
    const ctPlannerFiles = readdirSync("packages/contracts/src").filter((n) => /f91|reasoning-input-plan|plan-proposal-boundary|reasoning-plan/i.test(n));
    assert.deepEqual(ctPlannerFiles, [], "NEW_CONTRACT=0 — no F91 planner contract was added to the domain");
    const f91Barrel = readFileSync("packages/contracts/src/index.ts", "utf8");
    assert.match(f91Barrel, /export\s+\*\s+from\s*"\.\/planner\.js"/, "the barrel still exports the SINGLE existing PlanProposal contract (F60 planner)");
    assert.ok(!/f91|planFromReasoningInput|ReasoningPlanResult/i.test(f91Barrel), "the contracts barrel exports NO F91 planner-boundary authority (stays services-local)");
  });

  it("14ba. FOUNDATION-92 PLAN PROPOSAL -> PLAN ACCEPTANCE reuses the SINGLE existing F81 acceptance authority (acceptPlanProposal contract gate + acceptPlanFromReasoning runtime seam) — F92 introduces NO new acceptance authority / NO second decision engine / NO new accepted-plan contract, acceptance is NEVER implicit or automatic (no production module invokes the gate, the planner boundary never accepts, no HTTP route consumes it), the accepted plan stays inert and non-authorizing (no materialization F82 / authorization F83 / execution F84 / AgentRun / LLM call), and no second hash or approval authority exists (§5/§6/§7/§8/§12)", () => {
    const strip = (s) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");

    // (1) SINGLE acceptance contract gate + SINGLE runtime seam (§5 reuse: one authority
    //     per concern — NEW_AUTHORITY=0, NEW_ACCEPTANCE_ENGINE=0).
    const ctFiles = listTsFiles("packages/contracts/src");
    const apiFiles = listTsFiles("services/api/src");
    const gateExporters = [];
    const seamExporters = [];
    for (const f of ctFiles) {
      if (/export\s+function\s+acceptPlanProposal\b/.test(strip(readFileSync(f, "utf8")))) gateExporters.push(f.split(/[\\/]+/).join("/"));
    }
    for (const f of apiFiles) {
      if (/export\s+function\s+acceptPlanFromReasoning\b/.test(strip(readFileSync(f, "utf8")))) seamExporters.push(f.split(/[\\/]+/).join("/"));
    }
    assert.deepEqual(gateExporters, ["packages/contracts/src/plan-acceptance.ts"], "exactly ONE plan-acceptance contract gate exists (F81 — no second acceptance engine §5)");
    assert.deepEqual(seamExporters, ["services/api/src/plan-acceptance-boundary.ts"], "exactly ONE plan-acceptance runtime seam exists (F81 — no parallel door §5/§8)");

    // (2) F92 created NO new acceptance module / contract / decision engine (§5 duplicates).
    const newSeams = readdirSync("services/api/src").filter((n) => /^(f92|plan-decision|plan-approval|accepted-plan|plan-acceptance-(v2|f92|engine|authority))/i.test(n));
    assert.deepEqual(newSeams, [], "NEW_AUTHORITY=0 — no new F92 acceptance boundary file was created (§5/§111)");
    const newContracts = readdirSync("packages/contracts/src").filter((n) => /f92|plan-decision|plan-approval/i.test(n));
    assert.deepEqual(newContracts, [], "NEW_CONTRACT=0 — no new F92 acceptance contract was added to the domain");
    const dupSymbols = [];
    for (const f of [...ctFiles, ...apiFiles]) {
      const body = strip(readFileSync(f, "utf8"));
      if (/\b(F92PlanAcceptance|PlanAcceptanceV2|AcceptedPlanV2|AcceptedCognitivePlanV2|acceptPlanV2|SecondAcceptanceAuthority|PlanAcceptanceEngine)\b/.test(body)) dupSymbols.push(f.split(/[\\/]+/).join("/"));
    }
    assert.deepEqual(dupSymbols, [], "no duplicate acceptance authority / accepted-plan V2 symbol exists anywhere in the governed surface (§5)");

    // (3) NO IMPLICIT ACCEPTANCE (§6): the gate has NO production consumer other than the
    //     F81 seam itself, no module auto-chains a proposal into acceptance, and no HTTP
    //     route consumes acceptance — acceptance happens ONLY by an explicit caller call.
    const gateConsumers = [];
    const seamConsumers = [];
    for (const f of apiFiles) {
      const norm = f.split(/[\\/]+/).join("/");
      const body = strip(readFileSync(f, "utf8"));
      if (norm === "services/api/src/plan-acceptance-boundary.ts") continue;
      if (/\bacceptPlanProposal\s*\(/.test(body)) gateConsumers.push(norm);
      if (/\bacceptPlanFromReasoning\s*\(/.test(body)) seamConsumers.push(norm);
    }
    assert.deepEqual(gateConsumers, [], "no runtime module calls the acceptance gate outside the F81 seam — a valid proposal is NEVER accepted automatically (§6)");
    assert.deepEqual(seamConsumers, [], "no runtime module (no route, no planner, no loop) invokes the acceptance seam — no auto-acceptance chain exists (§6/§8)");
    const server = strip(readFileSync("services/api/src/server.ts", "utf8"));
    assert.ok(!/acceptPlan|plan-acceptance|AcceptedCognitivePlan/.test(server), "the HTTP server exposes NO plan-acceptance route (no new public execution/acceptance door §8)");

    // (4) The upstream boundaries never accept (proposal != accepted, no automatic loop).
    const plannerBoundary = strip(readFileSync("services/api/src/reasoning-input-planner.ts", "utf8"));
    assert.ok(!/acceptPlanProposal|acceptPlanFromReasoning|AcceptedCognitivePlan/.test(plannerBoundary), "F91/F80 stops at the PlanProposal and never accepts it (§6/§8 — PLAN PROPOSAL != ACCEPTED PLAN)");
    const f90 = strip(readFileSync("services/api/src/reasoning-input-reentry.ts", "utf8"));
    const f89 = strip(readFileSync("services/api/src/reasoning-reentry.ts", "utf8"));
    assert.ok(!/acceptPlanProposal|acceptPlanFromReasoning/.test(f90) && !/acceptPlanProposal|acceptPlanFromReasoning/.test(f89), "F89/F90 never accept a plan (no autonomous loop back into F81 §10)");

    // (5) The acceptance seam stays ZERO-LLM and opens NO downstream door (§8/§11).
    const seam = strip(readFileSync("services/api/src/plan-acceptance-boundary.ts", "utf8"));
    assert.ok(!/materializeExecutionCandidate|authorizeExecutionCandidate|executeAuthorizedExecution|closeVerifiedExecutionOutcome|runAgent|runOrchestration|runCognitiveAgent|ToolExecutor|new\s+AgentRun|createRun|\.execute\(/.test(seam), "F92 scope never materializes (F82), authorizes (F83) or executes (F84) — no ExecutionCandidate/AgentRun/ToolExecution");
    assert.ok(!/\.gateway|AIGateway|\bprovider\b|new\s+OllamaProvider|\bfetch\s*\(|11434|OLLAMA/i.test(seam), "the acceptance seam makes ZERO LLM/gateway calls (planner_calls_delta and llm_calls_delta must stay 0 during acceptance §11)");
    assert.ok(!/createHash|hashContent|crypto|sha256|ApprovalStore|requireApproval|process\.env|DATABASE_URL|node:fs/.test(seam), "the seam creates no second hash authority, no new approval mechanism, no env/fs surface (§5/§11)");
    assert.match(seam, /acceptPlanProposal\s*\(/, "the seam delegates the entire decision to the SINGLE existing contract gate (reuse, not a second engine §5)");

    // (6) The accepted contract stays inert + non-authorizing; no new status vocabulary.
    const pa = strip(readFileSync("packages/contracts/src/plan-acceptance.ts", "utf8"));
    assert.match(pa, /representation:\s*"ACCEPTED_PLAN"/, "the accepted plan keeps the single existing canonical representation marker");
    assert.ok(!/AUTHORIZED|EXECUTED|ExecutionCandidate|AgentRun|proposalToPlan/.test(pa), "F81 emits no AUTHORIZED/EXECUTED state and never produces an execution candidate (§6/§8 distinctions)");
    assert.ok(!/createHash|crypto\./.test(pa), "the accepted-plan fingerprint reuses the ONE hashContent (no new hash authority §5)");
    const barrel = readFileSync("packages/contracts/src/index.ts", "utf8");
    assert.match(barrel, /export\s+\*\s+from\s*"\.\/plan-acceptance\.js"/, "the barrel still exports the SINGLE existing F81 acceptance contract");
    assert.ok(!/f92|PlanDecision|AcceptanceEngine/i.test(barrel), "the contracts barrel exports NO F92 acceptance authority or decision contract");

    // (7) The next frontier (F82) is guarded against by construction: only an explicitly
    //     ACCEPTED plan may ever be materialized, and F92 never reaches it.
    const matBoundary = strip(readFileSync("services/api/src/plan-materialization-boundary.ts", "utf8"));
    assert.ok(!/acceptPlanProposal|acceptPlanFromReasoning/.test(matBoundary), "F82 never accepts a plan — acceptance (F81) and materialization (F82) stay distinct authorities (§6)");
  });

  it("14bb. FOUNDATION-93 ACCEPTED PLAN -> EXECUTION CANDIDATE reuses the SINGLE existing F82 materialization authority (materializeExecutionCandidate contract gate + materializePlanFromAccepted runtime seam) — F93 introduces NO new materialization authority / NO second materialization engine / NO new candidate contract, materialization is NEVER implicit or automatic (the F81 acceptance seam and contract never call it, no production module invokes the seam, no HTTP route consumes it), it may ONLY consume a valid F81 AcceptedCognitivePlan (representation gate + reused F81 integrity, a raw proposal is rejected), and the seam stays ZERO-LLM/ZERO-planner and opens NO authorization (F83) or execution (F84/AgentRun) door (§4/§5/§6/§7/§9/§10/§14)", () => {
    const strip = (s) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");

    // (1) SINGLE materialization contract gate + SINGLE runtime seam (§5 reuse:
    //     one authority per concern — NEW_AUTHORITY=0, NEW_MATERIALIZATION_ENGINE=0).
    const ctFiles = listTsFiles("packages/contracts/src");
    const apiFiles = listTsFiles("services/api/src");
    const gateExporters = [];
    const seamExporters = [];
    for (const f of ctFiles) {
      if (/export\s+function\s+materializeExecutionCandidate\b/.test(strip(readFileSync(f, "utf8")))) gateExporters.push(f.split(/[\\/]+/).join("/"));
    }
    for (const f of apiFiles) {
      if (/export\s+function\s+materializePlanFromAccepted\b/.test(strip(readFileSync(f, "utf8")))) seamExporters.push(f.split(/[\\/]+/).join("/"));
    }
    assert.deepEqual(gateExporters, ["packages/contracts/src/plan-materialization.ts"], "exactly ONE materialization contract gate exists (F82 — no second engine §5)");
    assert.deepEqual(seamExporters, ["services/api/src/plan-materialization-boundary.ts"], "exactly ONE materialization runtime seam exists (F82 — no parallel door §5/§8)");

    // (2) F93 created NO new materialization module / contract / engine (§5 duplicates).
    const newSeams = readdirSync("services/api/src").filter((n) => /^(f93|candidate-materialization|plan-materialization-(v2|f93|engine|authority)|execution-candidate-(v2|f93))/i.test(n));
    assert.deepEqual(newSeams, [], "NEW_AUTHORITY=0 — no new F93 materialization boundary file was created (§5)");
    const newContracts = readdirSync("packages/contracts/src").filter((n) => /f93|candidate-materialization|execution-candidate-v2/i.test(n));
    assert.deepEqual(newContracts, [], "NEW_CONTRACT=0 — no new F93 candidate/materialization contract was added");
    const dupSymbols = [];
    for (const f of [...ctFiles, ...apiFiles]) {
      const body = strip(readFileSync(f, "utf8"));
      if (/\b(F93ExecutionCandidate|ExecutionCandidateV2|AcceptedPlanV2|SecondMaterializationEngine|MaterializationEngine|MaterializationAuthority|materializeCandidateV2)\b/.test(body)) dupSymbols.push(f.split(/[\\/]+/).join("/"));
    }
    assert.deepEqual(dupSymbols, [], "no duplicate materialization authority / ExecutionCandidate V2 symbol exists anywhere (§5)");

    // (3) NO IMPLICIT MATERIALIZATION (§6/§9): the F81 acceptance seam + contract never
    //     reach materialization, and no other production module calls the F82 seam — a
    //     plan becomes a candidate ONLY through an explicit caller of the existing seam.
    const acceptanceSeam = strip(readFileSync("services/api/src/plan-acceptance-boundary.ts", "utf8"));
    assert.ok(!/materializeExecutionCandidate|materializePlanFromAccepted|ExecutionCandidate/.test(acceptanceSeam), "the F81 acceptance seam never materializes — acceptance != materialization (§6/§9, no implicit candidate)");
    const acceptanceContract = strip(readFileSync("packages/contracts/src/plan-acceptance.ts", "utf8"));
    assert.ok(!/materializeExecutionCandidate|ExecutionCandidate|EXECUTION_CANDIDATE/.test(acceptanceContract), "the F81 accepted-plan contract never produces an ExecutionCandidate (accepted plan != candidate §9)");
    const seamConsumers = [];
    for (const f of apiFiles) {
      const norm = f.split(/[\\/]+/).join("/");
      if (norm === "services/api/src/plan-materialization-boundary.ts") continue;
      if (/\bmaterializePlanFromAccepted\s*\(/.test(strip(readFileSync(f, "utf8")))) seamConsumers.push(norm);
    }
    assert.deepEqual(seamConsumers, [], "no runtime module (no route, no acceptance chain, no loop) auto-invokes the materialization seam (§6/§9)");
    const server = strip(readFileSync("services/api/src/server.ts", "utf8"));
    assert.ok(!/materializePlanFromAccepted|materializeExecutionCandidate|plan-materialization|ExecutionCandidate/.test(server), "the HTTP server exposes NO materialization route (no new public execution door §9)");

    // (4) The seam opens NO downstream door — materialization is NEVER authorization (§9)
    //     and NEVER execution: F93 stops at the inert ExecutionCandidate.
    const seam = strip(readFileSync("services/api/src/plan-materialization-boundary.ts", "utf8"));
    assert.ok(!/authorizeExecutionCandidate|executeAuthorizedExecution|closeVerifiedExecutionOutcome|runAgent|runOrchestration|runCognitiveAgent|ToolExecutor|new\s+AgentRun|createRun|\.execute\(/.test(seam), "F93 scope never authorizes (F83) or executes (F84) — no AgentRun/ToolExecution/Outcome (§9/§14)");

    // (5) The seam is ZERO-LLM / ZERO-planner (§10): it consumes an ALREADY accepted plan.
    assert.ok(!/planFromReasoningInput|proposeCognitivePlan|\.gateway|AIGateway|\bprovider\b|new\s+OllamaProvider|\bfetch\s*\(|11434|OLLAMA/i.test(seam), "the materialization seam makes ZERO planner/LLM/gateway calls (planner_calls_delta and llm_calls_delta must stay 0 §10)");
    assert.ok(!/createHash|hashContent|crypto|sha256|ApprovalStore|requireApproval|process\.env|DATABASE_URL|node:fs/.test(seam), "the seam creates no second hash authority, no approval mechanism, no env/fs surface (§5/§13)");
    assert.match(seam, /materializeExecutionCandidate\s*\(/, "the seam delegates the entire materialization to the SINGLE existing contract gate (reuse, not a second engine §5)");
    assert.match(seam, /principal\.tenantId/, "F93 derives the authoritative tenant from the authenticated principal only (§10)");

    // (6) The gate may ONLY consume a VALID F81 accepted plan — integrity reuses the F81
    //     authorities and a raw proposal / forged object is rejected (fail-closed §6/§7).
    const pm = strip(readFileSync("packages/contracts/src/plan-materialization.ts", "utf8"));
    assert.match(pm, /representation\s*!==\s*"ACCEPTED_PLAN"/, "the gate rejects anything that is not an F81 ACCEPTED_PLAN (a named object alone is not proof §6)");
    assert.match(pm, /NOT_AN_ACCEPTED_PLAN/, "a raw proposal / forged object is refused with a canonical code (§7 fail-closed)");
    assert.match(pm, /computeAcceptedPlanHash\s*\(/, "F93 reuses the F81 accepted-plan integrity (no second integrity authority §5)");
    assert.match(pm, /deriveAcceptedPlanId\s*\(/, "F93 reuses the F81 accepted-plan id derivation");
    assert.ok(!/createHash|sha256|crypto\.\s*createHash/.test(pm), "the materialization contract declares no second crypto/hash authority (§5/§14)");
    assert.match(pm, /hashContent/, "the candidate fingerprint reuses the ONE F18 hashContent");

    // (7) The candidate stays inert + non-authorizing; single export surface, no F93 door.
    assert.ok(!/AUTHORIZED|\bALLOWED\b/.test(pm), "materialization emits no AUTHORIZED/ALLOWED state (readiness != authorization §9)");
    assert.match(pm, /"EXECUTION_CANDIDATE"/, "the candidate keeps the single existing inert canonical representation marker");
    const barrel = readFileSync("packages/contracts/src/index.ts", "utf8");
    assert.match(barrel, /export\s+\*\s+from\s*"\.\/plan-materialization\.js"/, "the barrel still exports the SINGLE existing F82 materialization contract");
    assert.ok(!/f93|MaterializationEngine|ExecutionCandidateV2|CandidateMaterialization/i.test(barrel), "the contracts barrel exports NO F93 materialization authority or candidate contract");
  });

  it("14bc. FOUNDATION-94 EXECUTION CANDIDATE -> EXECUTION AUTHORIZATION reuses the SINGLE existing F83 authorization authority (authorizeExecutionCandidate contract gate + authorizeCandidate runtime seam) — F94 introduces NO new authorization authority / NO second authorization engine / NO new authorization contract or decision enum, the gate consumes ONLY a real F82 ExecutionCandidate (representation gate + reused F82 candidate integrity, a proposal/accepted plan is refused), the authoritative tenant+actor come ONLY from the authenticated principal, the approval signal is reused (NEVER a second ApprovalStore / implicit approval), the decision stays a pure in-memory verdict (ZERO LLM/planner, NO persistence, NO second hash authority), and NO automatic door to F84 execution exists (the seam never calls executeAuthorizedExecution/runAgent/ToolExecutor, no production module auto-chains materialization into authorization) (§4/§5/§6/§7/§8/§9)", () => {
    const strip = (s) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");

    // (1) SINGLE authorization contract gate + SINGLE runtime seam (§5 reuse:
    //     one authority per concern — NEW_AUTHORITY=0, NEW_AUTHORIZATION_ENGINE=0).
    const ctFiles = listTsFiles("packages/contracts/src");
    const apiFiles = listTsFiles("services/api/src");
    const gateExporters = [];
    const seamExporters = [];
    for (const f of ctFiles) {
      if (/export\s+function\s+authorizeExecutionCandidate\b/.test(strip(readFileSync(f, "utf8")))) gateExporters.push(f.split(/[\\/]+/).join("/"));
    }
    for (const f of apiFiles) {
      if (/export\s+function\s+authorizeCandidate\b/.test(strip(readFileSync(f, "utf8")))) seamExporters.push(f.split(/[\\/]+/).join("/"));
    }
    assert.deepEqual(gateExporters, ["packages/contracts/src/execution-authorization.ts"], "exactly ONE authorization contract gate exists (F83 — no second engine §5)");
    assert.deepEqual(seamExporters, ["services/api/src/execution-authorization-boundary.ts"], "exactly ONE authorization runtime seam exists (F83 — no parallel door §5/§6)");

    // (2) F94 created NO new authorization module / contract / engine / decision enum (§5 duplicates).
    const newSeams = readdirSync("services/api/src").filter((n) => /^(f94|candidate-authorization|execution-authorization-(v2|f94|engine|authority)|authorization-decision)/i.test(n));
    assert.deepEqual(newSeams, [], "NEW_AUTHORITY=0 — no new F94 authorization boundary file was created (§5)");
    const newContracts = readdirSync("packages/contracts/src").filter((n) => /f94|candidate-authorization|execution-authorization-v2/i.test(n));
    assert.deepEqual(newContracts, [], "NEW_CONTRACT=0 — no new F94 authorization contract was added");
    const dupSymbols = [];
    for (const f of [...ctFiles, ...apiFiles]) {
      const body = strip(readFileSync(f, "utf8"));
      if (/\b(F94ExecutionAuthorization|ExecutionAuthorizationV2|AuthorizationV2|SecondAuthorizationEngine|AuthorizationPolicyEngine|authorizeCandidateV2|authorizeExecutionCandidateV2)\b/.test(body)) dupSymbols.push(f.split(/[\\/]+/).join("/"));
    }
    assert.deepEqual(dupSymbols, [], "no duplicate authorization authority / ExecutionAuthorization V2 symbol exists anywhere (§5)");
    const eaFiles = ctFiles.filter((f) => /execution-authorization\.ts$/.test(f));
    assert.deepEqual(eaFiles.length, 1, "exactly one execution-authorization contract file exists");
    const eaOnly = strip(readFileSync(eaFiles[0], "utf8"));
    assert.deepEqual([...eaOnly.matchAll(/AUTHORIZATION_DECISIONS\s*=\s*\[/g)].length, 1, "the single decision enum stays unique (no second authorization enumeration §5)");

    // (3) THE GATE CONSUMES ONLY A REAL F82 ExecutionCandidate (§6/§7): representation gate +
    //     reused F82 candidate integrity — a named object alone is never proof.
    assert.match(eaOnly, /representation\s*!==\s*"EXECUTION_CANDIDATE"/, "the gate rejects anything that is not an F82 EXECUTION_CANDIDATE (§6)");
    assert.match(eaOnly, /NOT_AN_EXECUTION_CANDIDATE/, "a proposal / accepted plan / forged object is refused with a canonical code (§7 fail-closed)");
    assert.match(eaOnly, /computeExecutionCandidateHash\s*\(/, "F94 reuses the F82 candidate integrity (no second integrity authority §5/§7.L)");
    assert.match(eaOnly, /deriveExecutionCandidateId\s*\(/, "F94 reuses the F82 candidate id derivation");
    assert.match(eaOnly, /CANDIDATE_HASH_MISMATCH/, "a tampered candidate is refused, never positively defaulted (§7.G)");
    assert.match(eaOnly, /computeAcceptedPlanHash\s*\(/, "the accepted-plan binding reuses the F81 integrity authority (no second plan-integrity gate)");
    assert.ok(!/createHash|sha256|crypto\.\s*createHash/.test(eaOnly), "the authorization contract declares no second crypto/hash authority (§5)");
    assert.match(eaOnly, /hashContent/, "the decision fingerprint reuses the ONE F18 hashContent");

    // (4) TENANT + ACTOR AUTHORITY (§8): the seam takes them ONLY from the authenticated
    //     principal — a candidate-supplied tenant can never override the principal.
    const seam = strip(readFileSync("services/api/src/execution-authorization-boundary.ts", "utf8"));
    assert.match(seam, /expectedTenantId:\s*params\.principal\.tenantId/, "the authoritative tenant comes exclusively from the authenticated principal (§8)");
    assert.match(seam, /actorId:\s*params\.principal\.actorId/, "the authoritative actor comes exclusively from the authenticated principal (§8)");
    assert.match(seam, /\bAUTH_REQUIRED\b/, "a missing principal fails closed before any decision (§8)");
    assert.match(seam, /\bNO_EXECUTION_CANDIDATE\b/, "a halted F82 (null candidate) fails closed — nothing is ever authorized from absence (§7.E)");
    assert.match(seam, /authorizeExecutionCandidate\s*\(/, "the seam delegates the entire decision to the SINGLE existing contract gate (reuse, not a second engine §5)");

    // (5) NO PARALLEL AUTHORIZATION (§6 single path): no production module auto-invokes the
    //     seam — a materialized candidate is NEVER authorized automatically — and no HTTP
    //     route exposes authorization.
    const seamConsumers = [];
    for (const f of apiFiles) {
      const norm = f.split(/[\\/]+/).join("/");
      if (norm === "services/api/src/execution-authorization-boundary.ts") continue;
      if (/\bauthorizeCandidate\s*\(/.test(strip(readFileSync(f, "utf8")))) seamConsumers.push(norm);
    }
    assert.deepEqual(seamConsumers, [], "no runtime module (no route, no materialization chain, no loop) auto-invokes the authorization seam (§6/§9)");
    const server = strip(readFileSync("services/api/src/server.ts", "utf8"));
    assert.ok(!/authorizeCandidate|authorizeExecutionCandidate|execution-authorization/.test(server), "the HTTP server exposes NO F83 authorization route (no new public door §6)");
    const matSeam = strip(readFileSync("services/api/src/plan-materialization-boundary.ts", "utf8"));
    assert.ok(!/authorizeExecutionCandidate|authorizeCandidate/.test(matSeam), "F82 never authorizes — materialization != authorization (§9, no implicit F82->F83 chain)");

    // (6) ZERO LLM / ZERO PLANNER at the seam (§7.N): the decision consumes an ALREADY
    //     materialized candidate; it also performs NO persistence and reads no env/fs.
    assert.ok(!/planFromReasoningInput|proposeCognitivePlan|\.gateway|AIGateway|\bprovider\b|new\s+OllamaProvider|\bfetch\s*\(|11434|OLLAMA/i.test(seam), "the authorization seam makes ZERO planner/LLM/gateway calls (llm_calls_delta and planner_calls_delta must stay 0 §7.N)");
    assert.ok(!/createHash|hashContent|crypto|sha256|ApprovalStore|requireApproval|process\.env|DATABASE_URL|node:fs|Store|persist|save\(|INSERT/.test(seam), "the seam creates no second hash/approval authority, persists nothing, reads no env/fs (§8.1-2 in-memory decision only)");

    // (7) NO AUTOMATIC DOOR TO F84 (§6.5/§15): the seam and contract never reach execution —
    //     even an AUTHORIZED decision triggers NOTHING (AUTHORIZED != EXECUTED).
    assert.ok(!/executeAuthorizedExecution|authorized-execution|closeVerifiedExecutionOutcome|runAgent|runOrchestration|runCognitiveAgent|ToolExecutor|ToolPlane|new\s+AgentRun|createRun|\.execute\(/.test(seam), "the authorization seam never calls F84/an agent/a tool executor — AUTHORIZED never executes (§6.5/§7.O)");
    assert.ok(!/executeAuthorizedExecution|runAgent|AgentRun|ToolExecutor|ToolPlane|governPlan|ResourceGovernor|ApprovalStore/.test(eaOnly), "the authorization contract references no execution/approval runtime (§6/§7)");
    assert.ok(!/"EXECUTED"|"COMPLETED"|"SUCCESS"/.test(eaOnly), "the decision vocabulary never prejudges the future execution outcome (§6.3)");
    assert.match(eaOnly, /"DENIED"/, "DENIED stays a distinct refusal decision (§6.3)");
    assert.match(eaOnly, /"REQUIRES_APPROVAL"/, "REQUIRES_APPROVAL stays distinct from a full authorization (§6.3/§7.J)");
    assert.match(eaOnly, /"AUTHORIZED"/, "AUTHORIZED is emitted only by the single existing gate (§6.3)");
    const barrel = readFileSync("packages/contracts/src/index.ts", "utf8");
    assert.match(barrel, /export\s+\*\s+from\s*"\.\/execution-authorization\.js"/, "the barrel still exports the SINGLE existing F83 authorization contract");
    assert.ok(!/f94|AuthorizationEngine|ExecutionAuthorizationV2|CandidateAuthorization/i.test(barrel), "the contracts barrel exports NO F94 authorization authority");
  });

  it("14bd. FOUNDATION-95 EXECUTION AUTHORIZATION -> F84 AUTHORIZED EXECUTION reuses the SINGLE existing F84 compositor (executeAuthorizedExecution in authorized-execution-boundary.ts) driving the SINGLE existing governed runtime (runAgent) EXACTLY ONCE — F95 introduces NO new execution authority / NO second executor / NO new execution contract, the boundary consumes ONLY a real F83 ExecutionAuthorization (representation gate + decision === AUTHORIZED + reused F83 authorization integrity), enforces candidate/tenant/accepted-plan BINDING with the reused F82/F81 authorities (a foreign / tampered / non-binding / REQUIRES_APPROVAL / DENIED input yields executionCalls === 0), NEVER upgrades an approval or fabricates an authorization, NEVER calls an LLM/planner, opens NO HTTP route, auto-invokes NO F85/F86/continuation, and creates no second hash/execution path (§4/§5/§6/§7/§9)", () => {
    const strip = (s) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
    const ctFiles = listTsFiles("packages/contracts/src");
    const apiFiles = listTsFiles("services/api/src");

    // (1) SINGLE F84 execution compositor + SINGLE existing runtime (§5: NEW_EXECUTION_ENGINE=0).
    const f84Exporters = [];
    for (const f of apiFiles) {
      if (/export\s+(async\s+)?function\s+executeAuthorizedExecution\b/.test(strip(readFileSync(f, "utf8")))) f84Exporters.push(f.split(/[\\/]+/).join("/"));
    }
    assert.deepEqual(f84Exporters, ["services/api/src/authorized-execution-boundary.ts"], "exactly ONE authorized-execution boundary exists (F84 — no second executor §5)");
    const runtimeExporters = [];
    for (const f of apiFiles) {
      if (/export\s+async\s+function\s+runAgent\b/.test(strip(readFileSync(f, "utf8")))) runtimeExporters.push(f.split(/[\\/]+/).join("/"));
    }
    assert.deepEqual(runtimeExporters, ["services/api/src/agent-runtime.ts"], "F84 reuses the SINGLE existing governed runtime runAgent (no second runtime §5/§6)");

    // (2) F95 created NO new execution module / contract / engine / duplicate symbol (§5).
    const newSeams = readdirSync("services/api/src").filter((n) => /^(f95|authorized-execution-(v2|f95|engine|authority)|execution-door)/i.test(n));
    assert.deepEqual(newSeams, [], "NEW_AUTHORITY=0 — no new F95 execution boundary file was created (§5)");
    const newContracts = readdirSync("packages/contracts/src").filter((n) => /f95|authorized-execution-v2|execution-decision/i.test(n));
    assert.deepEqual(newContracts, [], "NEW_CONTRACT=0 — no new F95 execution contract was added");
    const dupSymbols = [];
    for (const f of [...ctFiles, ...apiFiles]) {
      const body = strip(readFileSync(f, "utf8"));
      if (/\b(F95AuthorizedExecution|AuthorizedExecutionV2|ExecutionV2|SecondExecutionEngine|ExecutionAuthorityEngine|executeAuthorizedExecutionV2|ParallelExecutor)\b/.test(body)) dupSymbols.push(f.split(/[\\/]+/).join("/"));
    }
    assert.deepEqual(dupSymbols, [], "no duplicate execution authority / AuthorizedExecution V2 symbol exists anywhere (§5)");

    // (3) THE BOUNDARY CONSUMES ONLY A REAL F83 AUTHORIZATION (§6.1/§7): representation + decision
    //     gate + reused F83/F82/F81 integrity — a named string is never enough.
    const f84 = strip(readFileSync("services/api/src/authorized-execution-boundary.ts", "utf8"));
    assert.match(f84, /representation\s*!==\s*"EXECUTION_AUTHORIZATION"/, "only a real F83 EXECUTION_AUTHORIZATION may execute (§6.1)");
    assert.match(f84, /NOT_AN_EXECUTION_AUTHORIZATION/, "a candidate / plan / forged object is refused with a canonical code (§7.F)");
    assert.match(f84, /authorization\.decision\s*!==\s*"AUTHORIZED"/, "the DECISION must be exactly AUTHORIZED (§6.1/§6.2)");
    assert.match(f84, /NOT_AUTHORIZED/, "DENIED / REQUIRES_APPROVAL are refused, never upgraded (§6.2/§6.3/§7.C-D)");
    assert.match(f84, /computeExecutionAuthorizationHash\s*\(/, "authorization integrity reuses the ONE F83 authority (no second hash §6.4/§5)");
    assert.match(f84, /deriveExecutionAuthorizationId\s*\(/, "authorization id reuses the ONE F83 authority");
    assert.match(f84, /AUTHORIZATION_HASH_MISMATCH|AUTHORIZATION_ID_MISMATCH/, "a tampered authorization is refused (§7.G)");
    assert.match(f84, /computeExecutionCandidateHash\s*\(/, "candidate integrity reuses the ONE F82 authority (§6.4)");
    assert.match(f84, /computeAcceptedPlanHash\s*\(/, "accepted-plan binding reuses the ONE F81 authority (§6.4)");
    assert.ok(!/createHash|sha256|crypto\.|hashContent/.test(f84), "the execution boundary declares NO second crypto/hash authority (§5/§6.4)");

    // (4) BINDING + TENANT (§6.4): a valid authorization cannot be replayed onto another
    //     candidate, and the authoritative tenant comes ONLY from the principal.
    assert.match(f84, /AUTHORIZATION_CANDIDATE_BINDING_MISMATCH/, "the authorization must bind THIS candidate — no F83 replay/bypass (§7.H)");
    assert.match(f84, /TENANT_MISMATCH/, "principal / authorization / candidate must share the authoritative tenant (§6.4/§7.I)");
    assert.match(f84, /principal\.tenantId/, "the tenant authority is the authenticated principal, never the candidate (§6.4)");
    assert.match(f84, /READINESS_NOT_READY|STEP_NOT_READY/, "a non-READY candidate / step never executes (§6.3)");

    // (5) EXACTLY-ONE RUNTIME CALL, fail-closed before the door (§6/§9): the single runAgent
    //     invocation is AFTER every halt check, and every refusal path returns executionCalls 0.
    assert.match(f84, /await\s+runAgent\s*\(/, "F84 drives the existing runtime exactly once (§6)");
    assert.equal([...f84.matchAll(/await\s+runAgent\s*\(/g)].length, 1, "EXACTLY ONE runAgent invocation — never a loop or a second execution (§6.5/§7.P)");
    assert.match(f84, /executionCalls:\s*0/, "a halt reports ZERO execution calls (§9 refused => counters stay 0)");
    assert.match(f84, /executionCalls:\s*1/, "an admitted run reports exactly one call (§9 authorized => the run really happened)");

    // (6) NO LLM / NO FABRICATED AUTHORIZATION / NO SECOND AUTHORIZATION PATH (§5/§6.5).
    assert.ok(!/planFromReasoningInput|proposeCognitivePlan|\.gateway|AIGateway|\bprovider\b|new\s+OllamaProvider|\bfetch\s*\(|11434|OLLAMA/i.test(f84), "the execution boundary makes ZERO planner/LLM/gateway calls (§7.N)");
    assert.ok(!/authorizeExecutionCandidate|authorizeCandidate\s*\(/.test(f84), "F84 NEVER creates an authorization — it only consumes an F83 one (no second authorization path §5/§6.3)");

    // (7) NO AUTOMATIC EXECUTION DOOR / NO AUTO-CONTINUATION (§6.5/§7.L/§7.P): no HTTP route
    //     reaches F84, no production module chains authorization into execution, F84 never
    //     reaches F85/F86 or a continuation, and it never calls runOrchestration directly.
    assert.ok(!/runOrchestration/.test(f84), "F84 never calls the orchestration loop directly — only through the single runAgent runtime (§6)");
    assert.ok(!/closeVerifiedExecutionOutcome|consumeVerifiedExecutionOutcome|proposeContinuationFromOutcome|acceptContinuationProposal/.test(f84), "F84 auto-invokes NO F85/F86/continuation — the frontier STOPS at execution (§3/§6.5)");
    const server = strip(readFileSync("services/api/src/server.ts", "utf8"));
    assert.ok(!/executeAuthorizedExecution|authorized-execution-boundary/.test(server), "the HTTP server exposes NO F84 authorized-execution route (no new public door §6.5)");
    const authSeam = strip(readFileSync("services/api/src/execution-authorization-boundary.ts", "utf8"));
    assert.ok(!/executeAuthorizedExecution|runAgent/.test(authSeam), "F83 never executes — authorization != execution (§6.5, no implicit F83->F84 chain)");
    const f84Consumers = [];
    for (const f of apiFiles) {
      const norm = f.split(/[\\/]+/).join("/");
      if (norm === "services/api/src/authorized-execution-boundary.ts") continue;
      if (/\bexecuteAuthorizedExecution\s*\(/.test(strip(readFileSync(f, "utf8")))) f84Consumers.push(norm);
    }
    assert.deepEqual(f84Consumers, [], "no production module (route / loop / service) auto-invokes the F84 boundary — execution is never implicit (§6.5/§7.P)");
  });

  it("14be. FOUNDATION-96 F84 AUTHORIZED EXECUTION -> F85 EXECUTION OUTCOME & CLOSURE frontier LINK reuses the SINGLE existing F85 seam (closeVerifiedExecutionOutcome in execution-outcome-boundary.ts) consuming the durable F84 run THROUGH the existing tenant-gated store (deps.store.findRun) — F96 introduces NO new outcome/closure authority / NO second closure engine / NO new outcome contract, the F84<->F85 link is the durable agentRunId (the closure reads the run by id and the emitted outcome REFERENCES that exact run: agentRunId + the run's own ExecutionProof runId as proofRunId), the closure NEVER re-executes (runAgent/ToolExecutor/executor) / NEVER re-decides (authorizeExecutionCandidate) / NEVER calls an LLM or planner / NEVER auto-invokes the downstream F86 consumer (consumeVerifiedExecutionOutcome) so the frontier STOPS at the outcome, the integrity re-verification REUSES the existing F83/F82/F81 authorities (no second hash), and no production module chains F84 into F85 automatically (execution never implicitly closes; no HTTP route reaches the seam) (§3/§4/§5/§6.1/§6.5). Guard 14at ALREADY covers the F85 INTERNAL surface (no execution door, no LLM, non-authorizing, existing-integrity reuse, tenant from principal, semantic-floor halts, vertical-as-run persistence, hard-zero DTO); 14be adds ONLY the frontier-LINK + NO-F86-AUTO-CALL + NO-F84->F85-CHAIN increments absent from 14at", () => {
    const strip = (s) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
    const apiFiles = listTsFiles("services/api/src");
    const ctFiles = listTsFiles("packages/contracts/src");

    // (1) THE FRONTIER LINK (§6.1): the F85 seam loads the durable F84 run by agentRunId through the
    //     EXISTING tenant-gated store — it consumes the run, it does not fabricate an outcome.
    const seam = strip(readFileSync("services/api/src/execution-outcome-boundary.ts", "utf8"));
    assert.match(seam, /deps\.store\.findRun\s*\(/, "F85 loads the executed F84 run through the existing tenant-gated store (the durable run is the frontier carrier §6.1)");
    assert.match(seam, /params\.agentRunId/, "the seam keys on the executed agentRunId — the ONLY thing it consumes from F84 (§6.1)");
    assert.match(seam, /agentRunId:\s*run\.agentRunId/, "the emitted outcome carries the EXACT F84 run id (execution<->result link, never a re-derived id §6.1)");
    assert.match(seam, /run\.executionProof/, "the seam surfaces the run's OWN ExecutionProof (no re-derived proof §6.4)");
    assert.match(seam, /run\.verification/, "the seam surfaces the run's OWN verification (no second verification authority §6.4)");
    // the contract binds proofRunId to the existing proof's runId (execution<->result proof link).
    const ct = strip(readFileSync("packages/contracts/src/execution-outcome.ts", "utf8"));
    assert.match(ct, /proof\?\.\.runId|proof\?\.runId\s*\?\?\s*""/, "the outcome's proofRunId is taken from the EXISTING ExecutionProof runId (§6.1 no fabricated provenance)");
    assert.match(ct, /agentRunId:\s*args\.agentRunId/, "the outcome's agentRunId flows from the seam's executed run (single reference, no duplicate AgentRun §5)");

    // (2) NO F86 AUTO-INVOCATION / NO AUTO-CONTINUATION (§6.5) — the frontier STOPS at the outcome.
    //     14at covers F85 internals; it does NOT assert the closure never reaches the F86 consumer.
    assert.ok(!/consumeVerifiedExecutionOutcome|proposeContinuationFromOutcome|acceptContinuationProposal|projectResultForUser/.test(seam), "F85 NEVER auto-invokes the F86 consumer / continuation — the chain STOPS at the outcome (§6.5/§7.P)");
    assert.ok(!/\bwhile\s*\(|\bfor\s*\(\s*;\s*;\s*\)|\bsetInterval\b|\bretry\b|replan|recursi/.test(seam), "F85 closure introduces NO autonomous loop / retry / re-plan (§6.5)");
    assert.ok(!/executeAuthorizedExecution|runAgent|runOrchestration|ToolExecutor|\.execute\(/.test(seam), "F85 opens NO execution door and never re-runs F84 — it only consumes the already-executed run (§6.5)");

    // (3) NO FABRICATED SUCCESS (§6.2/§6.3) — VERIFIED_SUCCESS is gated by GENUINE existing evidence,
    //     and the three fail modes stay DISTINCT: a failed/NOT-verified run CLOSES to NOT_VERIFIED while
    //     absent proof/verification is a fail-closed HALT (no outcome). 14at asserts the halt codes;
    //     14be asserts the three-way DISJOINTness of the closure-state path vs the halt path.
    assert.match(seam, /RUN_NOT_CLOSED/, "only a TERMINAL run closes — a live/unsettled execution never yields an outcome (§6.3)");
    assert.match(ct, /verified\s*&&\s*finalized\s*&&\s*statusCompleted\s*&&\s*allStepsCompleted/, "VERIFIED_SUCCESS requires ALL four evidence flags genuinely true (never presence-only §6.2)");
    assert.match(ct, /NOT_VERIFIED/, "an established failure/incompleteness yields the NOT_VERIFIED closure state (distinct from a halt §6.3)");

    // (4) NO NEW AUTHORITY (§5) — F96 created NO new outcome/closure engine, contract, or parallel path.
    const newSeams = readdirSync("services/api/src").filter((n) => /^(f96|execution-outcome-(v2|f96|engine|authority)|closure-engine|outcome-closure)/i.test(n));
    assert.deepEqual(newSeams, [], "NEW_CLOSURE_ENGINE=0 / NEW_OUTCOME_ENGINE=0 — no new F96 closure/outcome file was created (§5)");
    const newContracts = readdirSync("packages/contracts/src").filter((n) => /f96|execution-outcome-v2|closure-authority/i.test(n));
    assert.deepEqual(newContracts, [], "NEW_CONTRACT=0 — no new F96 outcome/closure contract was added (§5)");
    const closureExporters = [];
    for (const f of apiFiles) {
      if (/export\s+(async\s+)?function\s+closeVerifiedExecutionOutcome\b/.test(strip(readFileSync(f, "utf8")))) closureExporters.push(f.split(/[\\/]+/).join("/"));
    }
    assert.deepEqual(closureExporters, ["services/api/src/execution-outcome-boundary.ts"], "exactly ONE closure seam exists (F85 — no second closure engine §5)");
    const dupSymbols = [];
    for (const f of [...ctFiles, ...apiFiles]) {
      const body = strip(readFileSync(f, "utf8"));
      if (/\b(F96ExecutionOutcome|ExecutionOutcomeV2|ClosureEngineV2|SecondClosureEngine|ParallelOutcomeEngine|closeExecutionOutcomeV2)\b/.test(body)) dupSymbols.push(f.split(/[\\/]+/).join("/"));
    }
    assert.deepEqual(dupSymbols, [], "no duplicate outcome/closure authority symbol exists anywhere (§5)");

    // (5) NO SECOND HASH / INTEGRITY AUTHORITY (§6.4) — the closure REUSES the existing F83/F82/F81
    //     integrity authorities for the optional upstream re-verification (never a parallel hash).
    assert.match(seam, /computeExecutionAuthorizationHash|deriveExecutionAuthorizationId/, "F85 re-verifies the F83 authorization integrity via the ONE existing authority (§6.4)");
    assert.match(seam, /computeExecutionCandidateHash|deriveExecutionCandidateId/, "F85 re-verifies the F82 candidate integrity via the ONE existing authority (§6.4)");
    assert.ok(!/createHash|sha256|crypto\.|hashContent\s*\(/.test(seam), "the F85 seam declares NO second crypto/hash authority (§5/§6.4)");

    // (6) NO AUTOMATIC F84->F85 CHAIN / NO PUBLIC DOOR (§6.5) — the frontier is never implicit:
    //     F84 does not auto-close, no production module consumes F84 output into F85, no HTTP route
    //     reaches the closure seam, and the F86 consumer is not chained by the seam.
    const f84 = strip(readFileSync("services/api/src/authorized-execution-boundary.ts", "utf8"));
    assert.ok(!/closeVerifiedExecutionOutcome|consumeVerifiedExecutionOutcome/.test(f84), "F84 NEVER auto-closes through F86/F85 — authorized execution STOPS at the run (§6.5, no implicit F84->F85 chain)");
    const server = strip(readFileSync("services/api/src/server.ts", "utf8"));
    assert.ok(!/closeVerifiedExecutionOutcome|execution-outcome-boundary/.test(server), "the HTTP server exposes NO F85 closure route (no new public door §6.5)");
    const f85Consumers = [];
    for (const f of apiFiles) {
      const norm = f.split(/[\\/]+/).join("/");
      if (norm === "services/api/src/execution-outcome-boundary.ts") continue;
      if (/\bcloseVerifiedExecutionOutcome\s*\(/.test(strip(readFileSync(f, "utf8")))) f85Consumers.push(norm);
    }
    assert.deepEqual(f85Consumers, [], "no production module (route / loop / service) auto-invokes the F85 closure — closure is never implicit (§6.5/§7.P)");
  });

  it("14bf. FOUNDATION-97 F85 EXECUTION OUTCOME -> F86 OUTCOME CONSUMPTION & RESULT PROJECTION frontier LINK reuses the SINGLE existing F86 consumer (consumeVerifiedExecutionOutcome in outcome-consumption.ts) loading the durable F85 outcome THROUGH the existing tenant-gated store (deps.store.findRun) and the EXISTING F85 validator (validateExecutionOutcome) — F97 introduces NO new consumption/projection authority / NO second consumer engine / NO new projection contract, the F85<->F86 link is the outcome integrity identity carried FORWARD VERBATIM (proofRunId / authorizationId / candidateId / acceptedPlanId / outcomeHash are REFERENCED from the consumed outcome, never re-derived, no second hash), the consumer NEVER auto-invokes the downstream F87 continuation (proposeContinuationFromOutcome / acceptContinuationProposal) so the frontier STOPS at the projection (§6.5), NEVER re-closes / re-proves the F85 outcome (closeVerifiedExecutionOutcome / buildExecutionProof / projectExecutionOutcome), opens NO execution door / LLM / planner, and no production module chains F85 into F86 automatically (the closure never consumes; no HTTP route reaches the consumer) (§3/§4/§5/§6.1/§6.3/§6.5). Guard 14au ALREADY covers the F86 INTERNAL surface (no execution door, no LLM/planner, existing-integrity reuse, tenant from principal, semantic-floor, no persistence, narrow deps, hard-zero DTO, notASourceOfTruth, NEW_CONTRACT=0); 14bf adds ONLY the frontier-LINK INTEGRITY-PASSTHROUGH + NO-F86->F87-AUTO-CALL + NO-F85->F86-CHAIN increments absent from 14au", () => {
    const strip = (s) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
    const apiFiles = listTsFiles("services/api/src");

    // (1) THE FRONTIER LINK + INTEGRITY PASSTHROUGH (§6.1/§6.3): the consumer loads the durable F85
    //     outcome through the EXISTING tenant-gated store + EXISTING F85 validator, and carries the
    //     full identity chain FORWARD VERBATIM (referenced, never re-derived) — NO second hash.
    const consumer = strip(readFileSync("services/api/src/outcome-consumption.ts", "utf8"));
    assert.match(consumer, /deps\.store\.findRun\s*\(/, "F86 loads the closed F85 outcome through the existing tenant-gated store (the durable outcome is the frontier carrier §6.1)");
    assert.match(consumer, /validateExecutionOutcome\s*\(/, "F86 validates with the EXISTING F85 authority (no second validation path §6.3)");
    assert.match(consumer, /proofRunId:\s*outcome\.proofRunId/, "the F84 ExecutionProof runId is carried forward VERBATIM (no re-derivation §6.3)");
    assert.match(consumer, /authorizationId:\s*outcome\.authorizationId/, "the F83 authorization provenance is carried forward VERBATIM (§6.3)");
    assert.match(consumer, /candidateId:\s*outcome\.candidateId/, "the F82 candidate provenance is carried forward VERBATIM (§6.3)");
    assert.match(consumer, /acceptedPlanId:\s*outcome\.acceptedPlanId/, "the F81 accepted-plan provenance is carried forward VERBATIM (§6.3)");
    assert.match(consumer, /outcomeHash:\s*outcome\.outcomeHash/, "the outcome hash is REFERENCED not recomputed (no second hash authority §6.3/§5)");
    assert.ok(!/createHash|sha256|crypto\.|hashContent\s*\(/.test(consumer), "the F86 consumer declares NO second crypto/hash authority (§5/§6.3)");
    assert.match(consumer, /source:\s*"F85\.ExecutionOutcome"/, "the projection names its SINGLE source of truth as the consumed F85 outcome (§6.1)");

    // (2) NO F87 AUTO-INVOCATION (§6.5/§7.P) — the frontier STOPS at the projection. 14au asserts F86
    //     creates no objective/plan, but does NOT name the downstream continuation functions.
    assert.ok(!/proposeContinuationFromOutcome|acceptContinuationProposal|continuation-proposal|continuation-acceptance/.test(consumer), "F86 NEVER auto-invokes the F87 continuation — consumption does not start a continuation (§6.5/§7.P)");
    assert.ok(!/closeVerifiedExecutionOutcome|buildExecutionProof|projectExecutionOutcome|deriveExecutionOutcomeId|computeExecutionOutcomeHash/.test(consumer), "F86 NEVER re-closes / re-proves / re-hashes the F85 outcome — it consumes it (no second closure/proof authority §6.3/§5)");
    assert.ok(!/\bwhile\s*\(|\bfor\s*\(\s*;\s*;\s*\)|\bsetInterval\b|\bretry\b|replan|recursi/.test(consumer), "F86 consumption introduces NO autonomous loop / retry / re-plan (STOP at projection §6.5)");

    // (3) NO NEW AUTHORITY / PARALLEL PATH (§5) — F97 created NO new consumer/projection engine or contract.
    const consumerExporters = [];
    for (const f of apiFiles) {
      if (/export\s+(async\s+)?function\s+consumeVerifiedExecutionOutcome\b/.test(strip(readFileSync(f, "utf8")))) consumerExporters.push(f.split(/[\\/]+/).join("/"));
    }
    assert.deepEqual(consumerExporters, ["services/api/src/outcome-consumption.ts"], "exactly ONE F86 consumer exists (no second consumption engine §5)");
    const newSeams = readdirSync("services/api/src").filter((n) => /^(f97|outcome-consumption-(v2|f97|engine|authority)|result-projection)/i.test(n));
    assert.deepEqual(newSeams, [], "NEW_CONSUMER_ENGINE=0 / NEW_PROJECTION_ENGINE=0 — no new F97 consumption/projection file was created (§5)");
    const newContracts = readdirSync("packages/contracts/src").filter((n) => /f97|outcome-consumption|result-projection|execution-outcome-projection/i.test(n));
    assert.deepEqual(newContracts, [], "NEW_CONTRACT=0 — no new F97 consumption/projection contract was added to the domain (§5)");

    // (4) NO AUTOMATIC F85->F86 CHAIN / NO PUBLIC DOOR (§6.5) — the frontier is never implicit:
    //     the F85 closure never consumes through F86, and no HTTP route reaches the consumer.
    const seam = strip(readFileSync("services/api/src/execution-outcome-boundary.ts", "utf8"));
    assert.ok(!/consumeVerifiedExecutionOutcome|projectResultForUser/.test(seam), "F85 NEVER auto-consumes through F86 — closure STOPS at the outcome (§6.5, no implicit F85->F86 chain)");
    const server = strip(readFileSync("services/api/src/server.ts", "utf8"));
    assert.ok(!/consumeVerifiedExecutionOutcome|outcome-consumption/.test(server), "the HTTP server exposes NO F86 consumption route (no new public door §6.5)");
  });

  it("14bg. FOUNDATION-98 F86 EXECUTION OUTCOME PROJECTION -> F87 CONTINUATION PROPOSAL frontier LINK reuses the SINGLE existing F87 authority (proposeContinuationFromOutcome in continuation-proposal.ts), which ADMIITS its source ONLY through the EXISTING F86 consumer (consumeVerifiedExecutionOutcome imported from ./outcome-consumption.js) — F98 introduces NO new continuation-proposal engine / NO second consumer / NO new continuation contract / NO new acceptance engine; the F86<->F87 link carries the consumed projection integrity FORWARD VERBATIM (proposal.integrity.sourceOutcomeHash REFERENCES projection.integrity.outcomeHash, sourceState mirrors projection.state, proofLevel derives from projection.verified never higher, proposalId DERIVES from the content-addressed outcomeId — no second hash/identity authority); F87 REQUIRES an explicit caller intent (NO_CONTINUATION_INTENT) and a VERIFIED_SUCCESS source (SOURCE_NOT_VERIFIED_SUCCESS semantic floor); F87 NEVER auto-invokes the downstream F88 acceptance (no continuation-acceptance / acceptContinuationProposal) nor crosses F76, so the frontier STOPS at the PROPOSAL; NO HTTP route reaches F87 (no implicit chain). Guard 14av ALREADY covers the F87 INTERNAL surface (F86-seam reuse, no execution/LLM/planner, semantic floor, PROPOSED!=ACCEPTED, no loop, no persistence, narrow deps, hard-zero DTO, NEW_CONTRACT=0) and 14aw covers the F88 acceptance authority; 14bg adds ONLY the F86->F87 frontier-LINK integrity-PASSTHROUGH + the NO-F87->F88-AUTO-CALL + single-canonical-F87-entry + link-DIRECTION increments absent from 14av/14aw (§3/§4/§5/§6/§7.1/§7.3/§7.4/§7.6)", () => {
    const strip = (s) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
    const apiFiles = listTsFiles("services/api/src");
    const f87 = strip(readFileSync("services/api/src/continuation-proposal.ts", "utf8"));

    // (1) FRONTIER LINK (§7.1): F87 admits ONLY through the EXISTING F86 consumer (import + call),
    //     re-validating / re-hashing NOTHING (no second integrity / identity authority).
    assert.match(f87, /from\s+['"]\.\/outcome-consumption\.js['"]/, "F87 imports the F86 consumption seam (the projection->proposal link is reuse, not a redefinition §7.1)");
    assert.match(f87, /consumeVerifiedExecutionOutcome\s*\(/, "F87 admits the source ONLY through the existing F86 consumer (§7.1)");
    assert.ok(!/validateExecutionOutcome\s*\(|closeVerifiedExecutionOutcome|computeExecutionOutcomeHash|createHash|hashContent\s*\(|sha256/.test(f87), "F87 re-validates / re-closes / re-hashes NOTHING (no second integrity/identity authority §7.3)");

    // (2) INTEGRITY PASSTHROUGH (§7.3) — the proposal carries the consumed projection references VERBATIM.
    assert.match(f87, /sourceOutcomeHash:\s*p\.integrity\.outcomeHash/, "the proposal reuses the consumed projection outcomeHash VERBATIM (frontier link, never re-derived §7.3)");
    assert.match(f87, /sourceState:\s*p\.state/, "the proposal mirrors the projection state verbatim (semantic floor §7.1)");
    assert.match(f87, /proofLevel:\s*p\.verified \?/, "proofLevel derives from the projection verified flag, never higher (§7.1)");
    assert.match(f87, /sourceOutcomeId:\s*p\.outcomeId/, "the proposal references the consumed outcomeId (single source of truth §7.3)");
    assert.match(f87, /deriveProposalId/, "proposal identity DERIVES from the existing content-addressed outcomeId (no new identity authority §7.3)");

    // (3) EXPLICIT INTENT + SEMANTIC FLOOR (§7.1/§7.2).
    assert.match(f87, /NO_CONTINUATION_INTENT/, "F87 returns NO_CONTINUATION without an explicit caller intent (no self-generated continuation §7.2)");
    assert.match(f87, /SOURCE_NOT_VERIFIED_SUCCESS/, "F87 only ever proposes from a VERIFIED_SUCCESS source (semantic floor §7.1)");
    assert.match(f87, /intent\.subject/, "F87 reads the continuation subject ONLY from the caller-supplied intent (never infers it from result text §7.2)");

    // (4) NO F87->F88 AUTO-CALL / NO F76 CROSSING (§7.6) — the chain STOPS at the proposal (NEW vs 14av).
    assert.ok(!/continuation-acceptance|acceptContinuationProposal/.test(f87), "F87 NEVER auto-invokes the downstream F88 acceptance boundary (proposal -> STOP §7.6)");
    assert.ok(!/acceptObjectiveProposal|proposeCognitiveObjective|acceptCognitiveObjective|CognitiveObjective\b/.test(f87), "F87 never crosses F76 / creates an objective (proposal != acceptance §7.6)");
    assert.ok(!/\bwhile\s*\(|\bfor\s*\(\s*;\s*;\s*\)|\bsetInterval\b|\bretry\b|replan|recursi/.test(f87), "F87 introduces NO autonomous loop / retry / re-plan (STOP at proposal §7.4)");

    // (5) SINGLE CANONICAL F87 ENTRY + LINK DIRECTION (§6/§7.6).
    const proposalExporters = [];
    for (const f of apiFiles) {
      if (/export\s+(async\s+)?function\s+proposeContinuationFromOutcome\b/.test(strip(readFileSync(f, "utf8")))) proposalExporters.push(f.split(/[\\/]+/).join("/"));
    }
    assert.deepEqual(proposalExporters, ["services/api/src/continuation-proposal.ts"], "exactly ONE F87 proposal authority exists (no second continuation engine §6)");
    const f87Importers = [];
    for (const f of apiFiles) {
      const norm = f.split(/[\\/]+/).join("/");
      if (norm === "services/api/src/continuation-proposal.ts") continue;
      if (/from\s+['"]\.\/continuation-proposal\.js['"]/.test(strip(readFileSync(f, "utf8")))) f87Importers.push(norm);
    }
    assert.deepEqual(f87Importers, ["services/api/src/continuation-acceptance.ts"], "the ONLY importer of the proposal is F88 (downstream acceptance) — the link direction is F87->F88, never F87 auto-calls F88 (§7.6)");

    // (6) NO NEW AUTHORITY / PARALLEL PATH (§6) — F98 created NO new continuation/acceptance engine/contract.
    const newSeams = readdirSync("services/api/src").filter((n) => /^(f98|continuation-proposal-(v2|f98|engine|authority)|projection-to-proposal)/i.test(n));
    assert.deepEqual(newSeams, [], "NEW_CONTINUATION_ENGINE=0 / NEW_ACCEPTANCE_ENGINE=0 — no new F98 continuation/proposal file was created (§6)");
    const newContracts = readdirSync("packages/contracts/src").filter((n) => /f98|continuation-proposal|projection-to-proposal/i.test(n));
    assert.deepEqual(newContracts, [], "NEW_CONTRACT=0 — no new F98 contract was added to the domain (§6)");

    // (7) NO PUBLIC DOOR / NO IMPLICIT F86->F87 CHAIN (§7.4) — the HTTP server exposes no continuation route.
    const server = strip(readFileSync("services/api/src/server.ts", "utf8"));
    assert.ok(!/proposeContinuationFromOutcome|continuation-proposal/.test(server), "the HTTP server exposes NO F87 continuation route (no new public door / implicit chain §7.4)");
  });

  it("14bh. FOUNDATION-99 F87 CONTINUATION PROPOSAL -> F88 EXPLICIT ACCEPTANCE -> F76 ACCEPTED OBJECTIVE frontier LINK reuses the SINGLE existing F88 acceptance authority (acceptContinuationProposal in continuation-acceptance.ts) which turns an explicitly-ACCEPTED F87 proposal into a governed objective ONLY through the canonical F76 authority — F99 introduces NO second acceptance authority / NO second objective identity / NO new acceptance engine or contract. 14aw ALREADY covers the F88 INTERNAL surface (F76 reuse, semantic floor, integrity re-check via F86, no second hash, hard-zero DTO, no loop/persistence) and 14bg covers the F86->F87 link; 14bh adds ONLY the genuinely-new frontier-LINK increments: (a) acceptance REQUIRES a structured objective draft (OBJECTIVE_DRAFT_REQUIRED) so a bare proposal is NEVER silently forced into a full F76 objective; (b) the accepted objective provenance links BACK to the F87 proposal (sourceRef === proposal.proposalId — proposal->objective provenance continuity §6.4); (c) exactly ONE acceptContinuationProposal authority exists and NOTHING in src auto-imports it (no implicit acceptance chain — acceptance only happens on an explicit external call); (d) F88 NEVER imports/invokes the F89 reasoning-reentry module (reenterAcceptedObjectiveForReasoning / reasoning-reentry) — the chain STOPS at the accepted objective with NO automatic reasoning re-entry (§9); (e) NEW_*_for_f99 = 0 and NO HTTP route reaches F88 (§5)", () => {
    const strip = (s) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
    const apiFiles = listTsFiles("services/api/src");
    const f88 = strip(readFileSync("services/api/src/continuation-acceptance.ts", "utf8"));

    // (a) STRUCTURED DRAFT REQUIRED (§6.3/§7.3) — a proposal is never forced into a full objective.
    assert.match(f88, /OBJECTIVE_DRAFT_REQUIRED/, "F88 refuses acceptance without an explicit structured objective draft (the proposal does not silently become an objective §6.3)");
    assert.match(f88, /params\.objectiveDraft/, "F88 reads the objective content ONLY from the caller-supplied structured draft (never invents a governed objective from a bare subject)");

    // (b) PROVENANCE CONTINUITY proposal -> objective (§6.4) — links back to the real F87 proposal.
    assert.match(f88, /sourceRef:\s*proposal\.proposalId/, "the accepted objective provenance sourceRef references the F87 proposalId (traceable to the real proposal/outcome §6.4)");
    assert.match(f88, /from\s+["']\.\/continuation-proposal\.js["']/, "F88 consumes the F87 ContinuationProposal contract (frontier link F87->F88 is reuse, not a redefinition)");

    // (c) SINGLE ACCEPTANCE ENTRY + NO AUTO-IMPORTER (§5/§7.3) — no implicit acceptance path exists.
    const acceptExporters = [];
    for (const f of apiFiles) {
      if (/export\s+(async\s+)?function\s+acceptContinuationProposal\b/.test(strip(readFileSync(f, "utf8")))) acceptExporters.push(f.split(/[\\/]+/).join("/"));
    }
    assert.deepEqual(acceptExporters, ["services/api/src/continuation-acceptance.ts"], "exactly ONE F88 acceptance authority exists (no parallel acceptance path §5)");
    const f88Importers = [];
    for (const f of apiFiles) {
      const norm = f.split(/[\\/]+/).join("/");
      if (norm === "services/api/src/continuation-acceptance.ts") continue;
      if (/from\s+["']\.\/continuation-acceptance\.js["']/.test(strip(readFileSync(f, "utf8")))) f88Importers.push(norm);
    }
    assert.deepEqual(f88Importers, [], "NOTHING in src auto-imports F88 — acceptance only happens through an explicit external call (no implicit acceptance chain §7.3)");

    // (d) NO AUTOMATIC REASONING RE-ENTRY (§9) — the chain STOPS at the accepted objective (F88 never wires F89).
    assert.ok(!/reasoning-reentry|reenterAcceptedObjectiveForReasoning/.test(f88), "F88 NEVER imports/invokes the F89 reasoning-reentry module (acceptance does not auto-re-enter reasoning §9)");
    assert.ok(!/toReasoningRequest/.test(f88), "F88 never calls F78 toReasoningRequest (STOP at the accepted objective §9)");

    // (e) NO NEW AUTHORITY / CONTRACT / PUBLIC DOOR FOR F99 (§5).
    const newSeams = readdirSync("services/api/src").filter((n) => /^(f99|continuation-acceptance-(v2|f99|engine|authority)|proposal-to-objective)/i.test(n));
    assert.deepEqual(newSeams, [], "NEW_ACCEPTANCE_ENGINE=0 — no new F99 acceptance file was created (§5)");
    const newContracts = readdirSync("packages/contracts/src").filter((n) => /f99|proposal-to-objective|acceptance-authority/i.test(n));
    assert.deepEqual(newContracts, [], "NEW_CONTRACT=0 — no new F99 acceptance contract was added to the domain (§5)");
    const server = strip(readFileSync("services/api/src/server.ts", "utf8"));
    assert.ok(!/acceptContinuationProposal|continuation-acceptance|reenterAcceptedObjectiveForReasoning|reasoning-reentry/.test(server), "the HTTP server exposes NO F88 acceptance / F89 reentry route (no new public door / implicit acceptance chain §5)");
  });

  it("14bi. FOUNDATION-100 F88/F76 ACCEPTED OBJECTIVE -> EXPLICIT F89 REASONING RE-ENTRY frontier LINK reuses the SINGLE existing F89 authority (reenterAcceptedObjectiveForReasoning in reasoning-reentry.ts), which is a THIN F78 compositor: it converts an accepted objective into a canonical ReasoningRequest ONLY through the existing toReasoningRequest, forwards the caller provenance VERBATIM, and STOPS at the ReasoningRequest — it never imports/wires the F90 ReasoningInput consumer, never recalls F87/F88, and F100 introduces NO second reentry engine / NO second ReasoningRequest authority / NO new contract. 14ax ALREADY covers the F89 INTERNAL surface (F78 reuse, tenant-from-principal, no planner/LLM/execution, no recall F87/F88, no persistence, hard-zero DTO) and 14bh covers the F88->F89 non-wiring; 14bi adds ONLY the genuinely-new registry-level LINK increments: (a) exactly ONE reenterAcceptedObjectiveForReasoning authority exists; (b) NOTHING in src imports reasoning-reentry (re-entry only happens on an EXPLICIT external call — no implicit reasoning chain); (c) F89 imports NO F90 reasoning-input module (no automatic ReasoningInput / downstream chaining); (d) the accepted-objective provenance is FORWARDED into toReasoningRequest (provenance continuity onto the request); (e) NEW_*_for_f100 = 0 and NO HTTP route reaches F89 (§5/§9)", () => {
    const strip = (s) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
    const apiFiles = listTsFiles("services/api/src");
    const f89 = strip(readFileSync("services/api/src/reasoning-reentry.ts", "utf8"));

    // (a) SINGLE CANONICAL F89 RE-ENTRY AUTHORITY (§5) — no parallel reasoning-request converter.
    const reentryExporters = [];
    for (const f of apiFiles) {
      if (/export\s+function\s+reenterAcceptedObjectiveForReasoning\b/.test(strip(readFileSync(f, "utf8")))) reentryExporters.push(f.split(/[\\/]+/).join("/"));
    }
    assert.deepEqual(reentryExporters, ["services/api/src/reasoning-reentry.ts"], "exactly ONE F89 re-entry authority exists (no second ReasoningRequest converter §5)");

    // (b) NO AUTO-IMPORTER (§6.2/§9) — re-entry only happens on an EXPLICIT external call, never an implicit chain.
    const f89Importers = [];
    for (const f of apiFiles) {
      const norm = f.split(/[\\/]+/).join("/");
      if (norm === "services/api/src/reasoning-reentry.ts") continue;
      if (/from\s+['"]\.\/reasoning-reentry\.js['"]/.test(strip(readFileSync(f, "utf8")))) f89Importers.push(norm);
    }
    assert.deepEqual(f89Importers, [], "NOTHING in src auto-imports F89 — reasoning re-entry only happens through an explicit external call (no implicit chain §6.2/§9)");

    // (c) F89 reuses F78 and does NOT wire the F90 consumer or duplicate conversion (§6.3/§6.5/§9).
    assert.match(f89, /from\s+['"]@kelyos\/contracts['"][\s\S]*toReasoningRequest|toReasoningRequest/, "F89 converts via the canonical existing F78 toReasoningRequest (§6.3)");
    assert.ok(!/reasoning-input|assembleReasoningInput|createReasoningInput/.test(f89), "F89 imports/calls NO F90 ReasoningInput consumer (STOP at the ReasoningRequest, no automatic chaining §6.5/§9)");
    assert.ok(!/proposeContinuationFromOutcome|acceptContinuationProposal/.test(f89), "F89 never recalls F87/F88 (no autonomous loop back §9)");

    // (d) PROVENANCE CONTINUITY (§6.3) — the accepted-objective provenance is forwarded VERBATIM into F78.
    assert.match(f89, /toReasoningRequest\(\s*params\.objective/, "F89 converts the caller-supplied accepted objective (no fabricated objective §6.1)");
    assert.match(f89, /provenance:\s*params\.provenance/, "F89 forwards the caller provenance into F78 (continuation provenance preserved onto the ReasoningRequest §6.3)");

    // (e) NO NEW AUTHORITY / CONTRACT / PUBLIC DOOR FOR F100 (§5).
    const newSeams = readdirSync("services/api/src").filter((n) => /^(f100|reasoning-reentry-(v2|f100|engine|authority)|objective-to-reasoning)/i.test(n));
    assert.deepEqual(newSeams, [], "NEW_REENTRY_ENGINE=0 / NEW_REASONING_REQUEST_AUTHORITY=0 — no new F100 re-entry file was created (§5)");
    const newContracts = readdirSync("packages/contracts/src").filter((n) => /f100|objective-to-reasoning|reentry-authority|reasoning-request-authority/i.test(n));
    assert.deepEqual(newContracts, [], "NEW_CONTRACT=0 — no new F100 re-entry / ReasoningRequest contract was added (§5)");
    const server = strip(readFileSync("services/api/src/server.ts", "utf8"));
    assert.ok(!/reenterAcceptedObjectiveForReasoning|reasoning-reentry/.test(server), "the HTTP server exposes NO F89 re-entry route (no new public door / implicit reasoning chain §5)");
  });

  it("14bj. FOUNDATION-101 ReasoningRequest (F78) -> ReasoningInput (F90) -> STOP frontier AUDIT reuses the SINGLE existing F79 ReasoningInput authority: the canonical `buildReasoningInput` (packages/contracts) is composed by exactly ONE service compositor `assembleReasoningInput` (services/api/src/reasoning-input.ts), which is the ONLY construction path F90 delegates through. 14ay ALREADY covers the F90-INTERNAL surface (delegation to assembleReasoningInput, no direct buildReasoningInput, no second hash/validator, tenant-from-principal, fail-closed ladder, no loop/persistence, hard-zero DTO, STOP markers) and 14az ALREADY covers F90<->planner isolation; 14bj adds ONLY the genuinely-new REGISTRY/LINK increments: (a) exactly ONE canonical buildReasoningInput authority and exactly ONE assembleReasoningInput compositor exist codebase-wide (no parallel ReasoningInput converter); (b) NOTHING in services/api/src imports the F90 reentry module (ReasoningInput is produced only on an EXPLICIT external call — no implicit F89->F90 chain, no runtime consumer); (c) the F90 module reaches NO planner file; (d) the HTTP server exposes NO route to F90; (e) NEW_*_for_f101 = 0 (§5/§6)", () => {
    const strip = (s) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
    const ctFiles = listTsFiles("packages/contracts/src");
    const apiFiles = listTsFiles("services/api/src");

    // (a) SINGLE canonical ReasoningInput authority + SINGLE service compositor (no parallel converter §6 I).
    const ctBuilders = [];
    for (const f of ctFiles) if (/export\s+(async\s+)?function\s+buildReasoningInput\b/.test(strip(readFileSync(f, "utf8")))) ctBuilders.push(f.split(/[\\/]+/).join("/"));
    assert.deepEqual(ctBuilders, ["packages/contracts/src/cognitive.ts"], "exactly ONE canonical ReasoningInput construction authority exists in the domain (NEW_REASONING_INPUT_AUTHORITY=0 §6 I)");
    const apiCompositors = [];
    for (const f of apiFiles) if (/export\s+(async\s+)?function\s+assembleReasoningInput\b/.test(strip(readFileSync(f, "utf8")))) apiCompositors.push(f.split(/[\\/]+/).join("/"));
    assert.deepEqual(apiCompositors, ["services/api/src/reasoning-input.ts"], "exactly ONE service compositor assembleReasoningInput exists (the single path F90 delegates through — no second compositor §6 I)");
    // no service module redefines the contract builder (only re-exports it).
    const apiBuilders = [];
    for (const f of apiFiles) if (/export\s+(async\s+)?function\s+buildReasoningInput\b/.test(strip(readFileSync(f, "utf8")))) apiBuilders.push(f.split(/[\\/]+/).join("/"));
    assert.deepEqual(apiBuilders, [], "no services/api module defines a SECOND buildReasoningInput authority (the contract stays the sole builder §6 I)");

    // (b) NO runtime importer of the F90 reentry module — the boundary is reached ONLY by an explicit external call.
    const f90Importers = [];
    for (const f of apiFiles) {
      const norm = f.split(/[\\/]+/).join("/");
      if (norm === "services/api/src/reasoning-input-reentry.ts") continue;
      if (/from\s+["']\.\/reasoning-input-reentry\.js["']/.test(strip(readFileSync(f, "utf8")))) f90Importers.push(norm);
    }
    assert.deepEqual(f90Importers, [], "NOTHING in services/api/src imports the F90 reentry module (no implicit F89->F90 chain / no runtime consumer — production §6/§9)");

    // (c) the F90 module reaches NO planner file (registry-level complement to the 14az behavioural isolation).
    const f90 = strip(readFileSync("services/api/src/reasoning-input-reentry.ts", "utf8"));
    assert.ok(!/reasoning-input-planner|planFromReasoningInput|plannerInputFromReasoningInput|proposeCognitivePlan/.test(f90), "F90 imports/calls NO planner module or planner-input composer (STOP at ReasoningInput, no F91 chain §6 J)");
    assert.match(f90, /from\s+["']\.\/reasoning-input\.js["']/, "F90 wires ONLY the single F79 compositor");

    // (d) NO public door — the HTTP server exposes no route to F90.
    const server = strip(readFileSync("services/api/src/server.ts", "utf8"));
    assert.ok(!/materializeReentryReasoningInput|reasoning-input-reentry|ReasoningInputReentry/.test(server), "the HTTP server exposes NO F90 ReasoningInput route (no new public door / implicit conversion §5)");

    // (e) NO new F101 authority / compositor / converter / contract (§5 reuse-before-create).
    const newSeams = readdirSync("services/api/src").filter((n) => /^(f101|reasoning-input-(v2|f101|converter|authority)|reasoning-request-to-input)/i.test(n));
    assert.deepEqual(newSeams, [], "NEW_AUTHORITY=0 — no new F101 ReasoningInput boundary/compositor/converter file was created (§5)");
    const newContracts = readdirSync("packages/contracts/src").filter((n) => /f101|reasoning-input-v2|reasoning-request-to-input|parallel-reasoning-input/i.test(n));
    assert.deepEqual(newContracts, [], "NEW_CONTRACT=0 — no new F101 ReasoningInput contract was added (§5)");
  });
});
