# FOUNDATION-54 — KelyOS Skill & Agent Capability Architecture

> Phase nature: **AUDIT + CARTOGRAPHY + CONCEPTION + contract-PoC-evaluation**.
> Not a runtime build phase. `CODE_CHANGE_RUNTIME = 0` (see §23).
> Evidence-first. Nothing invented. Every category below carries a proof pointer or is marked UNKNOWN / NOT IN SCOPE.

---

## 0. Mission and central question

The phase answers one question, with evidence:

> Can the concept of "Skill" become a governed capability usable by KelyOS agents — without confusing Qoder skills with KelyOS runtime skills, without creating a second authority, and without bypassing the Governor, policies, the Tool Plane, the Veto Layer or the ExecutionProof?

The real question (§34) is **not** "how do we load 430 `SKILL.md` files". It is:

> "What is the minimal, safe, governed, versioned, provable representation of a capability a KelyOS agent can possess?" — and — "How can Qoder and KelyOS draw on one knowledge heritage without mixing runtimes or authorities?"

**Short answer, up front:** KelyOS today is a **capability-governed runtime, not an agent runtime**. There is no `Agent`, no `AgentProfile`, no `Skill`, no `Instruction`, no `Workflow` primitive in the executed code (`packages/*` + `services/api/src`); the only "Agents" mention is a *declared-but-unimplemented seam* comment. The security-critical job that "Skills" would perform — deciding what an actor is allowed to do and at what risk — is **already** implemented by an orthogonal, deterministic, tested mechanism: the **capability model** (`classifier.ts`, `AiDemand.capability`, tool capability tokens, `ResourceGovernor.decideAdmission`, `ApprovalStore`, `deriveExecutionProof`). Introducing a native `Skill` abstraction now would either duplicate that model or require first inventing an Agent framework — both explicitly forbidden (§11, §22). Therefore **verdict = D — NOT JUSTIFIED**, `CODE_CHANGE = 0`.

---

## 1. Inspect-before-modify — evidence collected (§1.1)

All nine mandated inspections were executed against the real tree. Key file/line citations produced this phase:

| Inspected | Artifact | Result |
|---|---|---|
| Architecture components | `packages/{contracts,core,data,governor,routing,runtime,security,tools}/src`, `services/api/src` (40 TS modules) | mapped, see §4 |
| Existing agents | grep `Agent` in runtime = **2 hits, both comments** in `packages/contracts/src/intelligence.ts` L4/L127 | **no Agent is implemented** |
| Contracts | `intelligence.ts` (AiResult/KelyosIr/Provenance), `index.ts` (AiDemand L465, ExecutionProof L235) | capability-centric, seams declared |
| Governor / Gateway / ToolPlane / Approval / Proof | `governor/{governor,classifier,admission,reservation,gateway}.ts`, `tools/{operator,executor,registry,builtin,types}.ts`, `data/approvals.ts`, `execution-spine.ts:deriveExecutionProof` | all present + tested |
| capability/instruction/policy/role/profile/tool/agent/workflow notions | grep counts (see §4) | capability/policy/tool/risk exist; agent/skill/instruction/profile/workflow do **not** |
| Legacy corpus `OS2\OS2\.agent\skills\` | `Get-ChildItem -Directory -Force` | **430** skill directories (path confirmed) |
| F53 Qoder plugin | `qoder-plugins/kelyos-vnext-engineering/skills` | **15** curated skills (Qoder packaging) |
| `.qoder/rules/` | `.qoder/rules/kelyos-vnext-operating-rules.md` | present (durable, PROVEN mechanism) |
| Prior FOUNDATION reports | `docs/architecture/FOUNDATION-52`, `FOUNDATION-53`, F40 target-architecture | carried forward |

Correction vs spec literal: the spec wrote `C:\Users\jerem\Desktop\OS2\OS2\OS2\.agent\skills` in §6; §1.1/§6 also says "use the real discovered path". The real path is `c:\Users\jerem\Desktop\OS2\OS2\.agent\skills` (**430** dirs). No path was assumed.

**grep proof (case-sensitive, runtime only, `packages/*` + `services/api/src`, excluding node_modules/dist):**

```
Skill        = 0      Instruction  = 0      Workflow     = 0
AgentProfile = 0      Profile      = 0      Role         = 16 (business PARTY_ROLES only)
Agent        = 2      (both are comments in intelligence.ts declaring an unimplemented seam)
Capability   = 3+     Policy       = 17     (real, enforced)
```

---

## 2. The fundamental three-level distinction (§2) — PROVEN

The confusion this phase must dissolve is between three **different** things at three **different** layers.

### Level A — Qoder Skills (development environment)
Files like `frontend-design-direction`, `accessibility`, `browser-qa`, `security-owasp`. They live in the **authoring tool** (Qoder) as `SKILL.md` markdown loaded by the coding agent to help *the human developer*. They are **build-time**, natural-language, and operate on the developer's context. The FOUNDATION-53 plugin `qoder-plugins/kelyos-vnext-engineering/` (15 skills) is exactly and only this. **They are NOT runtime components of KelyOS.** Proven: they are `.md` prose consumed by Qoder; nothing in `packages/*` reads them.

### Level B — KelyOS Skills (runtime agent competence) — CONCEPT ONLY
A hypothetical runtime object describing a competence a KelyOS agent could exercise *while executing its own agents* (UX competence, SQL competence, security competence…). **These do not exist in code** (`Skill = 0`). §2 explicitly warns these are examples, not implementations. They are the subject of this design, not a delivered feature.

### Level C — Tools / Actions / executable Capabilities (already real)
An executable action governed by capability tokens: `packages/tools/src/builtin.ts` declares tools with `capabilities: ["clock.read"]`, `["billing.void"]`, etc.; `executor.ts` L98 enforces "Capability + risk policy"; `types.ts` derives risk from the capability token (financial token ⇒ high risk). **A Skill must never be confused with a Tool.** `Skill = "SQL"` does **not** imply `Tool = execute_sql`, and never `Skill → bypass Governor → execute SQL`. Proven by `classifier.ts`: the caller only states the capability it *believes* is required (`AiDemand.capability`, `index.ts` L470 comment); the deterministic classifier — not the caller, not a skill — decides the level, and **denies unknown capabilities rather than guessing** (`UNKNOWN_CAPABILITY_DENY`, L138-139).

> **Established distinction:** Level A = authoring-time, Qoder-owned, markdown. Level B = does not exist yet. Level C = the real, governed, capability-token execution path. The whole point of the phase is to prevent A leaking into C, and to decide whether B is warranted.

---

## 3. Central architecture hypothesis vs the real architecture (§3)

The proposed concept tree (`Agent ├─ Skills ├─ Governor ├─ Risk/Approval ├─ Tool Plane ├─ AI Gateway └─ ExecutionProof`) was confronted with the code, not assumed. Result: **4 of its 6 nodes already exist and are enforced; the `Agent` node and the `Skills` node do not exist at all.** The runtime is currently a **demand→classify→govern→(gateway|tool)→proof** pipeline without any agent or skill layer. The hypothesis is directionally coherent but its front-end (Agent + Skills) is unbuilt; §30 shows why building Skills before the Agent host is inverted.

---

## 4. Audit of the existing architecture (§4)

Every concept, with its current authority, module, and classification (no category assigned without proof).

| Concept | Exists? | Authority today | File / module | Proof | Classification |
|---|---|---|---|---|---|
| **Agent** | No (declared seam only) | — | `contracts/intelligence.ts` L4,L127 | comment: "DEFINES the seams; implements NONE of those (…Agents…)" | **NOT IN SCOPE / absent** |
| **Agent profile** | No | — | — | `AgentProfile`+`Profile` grep = 0 in runtime | **absent** |
| **Instruction** | No | — | — | grep `Instruction` = 0 | **absent** |
| **Skill** (runtime) | No | — | — | grep `Skill` = 0 in `packages`/`services` | **absent** |
| **Capability** | **Yes** | classifier + Governor + tool registry | `governor/classifier.ts`, `contracts/index.ts:465` (`AiDemand.capability`), `tools/{builtin,types,executor}.ts`, `governor/registry.ts` | L0–L4 classification, `UNKNOWN_CAPABILITY_DENY`, `validateAiDemand` | **IMPLEMENTED / PROVEN / TESTED** |
| **Tool** | **Yes** | ToolRegistry + ToolExecutor | `tools/{registry,executor,builtin}.ts` | tools declare `capabilities: string[]`; `deriveRisk` from token | **IMPLEMENTED / TESTED** |
| **Tool Plane** | **Yes** | `ToolPlaneOperator` | `tools/operator.ts` | class `ToolPlaneOperator` (operator, deliberately not "agent") | **IMPLEMENTED / TESTED** |
| **Policy** | **Yes** | classifier + admission + security | `governor/{classifier,admission}.ts`, `security/` | `POLICY_DENIED_*`, single `decideAdmission` | **IMPLEMENTED / TESTED** |
| **Risk** | **Yes** | classifier (`classifyRisk`) + tool `deriveRisk` | `governor/classifier.ts`, `tools/types.ts` | L0–L4 levels; financial token ⇒ high risk | **IMPLEMENTED / TESTED** |
| **Governor** | **Yes** | `ResourceGovernor` | `governor/{governor,admission,reservation,gateway}.ts` | `decideAdmission` single policy fn; reservation ledger | **IMPLEMENTED / TESTED** |
| **Approval** | **Yes** | `ApprovalStore` | `data/approvals.ts` | admin-only approvals; referenced by risk path | **IMPLEMENTED / TESTED** |
| **AI Gateway** | **Yes** | `AIGateway` + ollama frontier | `governor/{gateway,providers/ollama}.ts` | single frontier; models declare `capabilities[]` | **IMPLEMENTED / TESTED** |
| **ExecutionProof** | **Yes** | `deriveExecutionProof` | `contracts/index.ts:235`, `services/api/src/execution-spine.ts:40` | forensic record: runId/tenant/trace/eventSeq/eventTypes/executionId/toolId/status/result | **IMPLEMENTED / TESTED** |
| **Artifact** | **Yes** | build/render | `contracts/{artifact,renderer}.ts`, `core/document.ts` (F22/F23) | proven DOCUMENT/PROJECT verticals | **IMPLEMENTED / TESTED** |

**Reading:** every *governance* authority the §3 hypothesis needs (Governor, Risk, Approval, Tool Plane, AI Gateway, ExecutionProof, Policy, Capability) is already present, single-instance, and guard-tested. The only missing nodes are the *actor* nodes (`Agent`, `AgentProfile`) and the *competence* node (`Skill`). This asymmetry is the crux of the verdict.

The **Veto Layer** (F47) is a deny-biased policy surface already folded into the classifier/Governor denial paths (`denied`, `*_DENY`, fail-closed), not a separate engine to re-use for skills — and no skill may add to it (§9).

---

## 5. Agent audit (§5)

There are **no concrete agents to map.** The mandated per-agent schema (Agent ID / Purpose / Input / Output / Model dependency / Tools / Governance / Risk / Approval / Persistence / Proof / Skills) cannot be instantiated for any entity because none exists. Evidence-based findings:

1. `Agent` occurs only as a **future seam** in `intelligence.ts` ("a Vision/RAG/Agent subsystem can later attach a concrete payload WITHOUT a new authority"). Abstract vs concrete: **neither** — not implemented, only anticipated.
2. The runtime's closest analogue to "an actor" is `ToolPlaneOperator` (an operator that *executes governed tools*), and the `AiDemand` flow (a caller *believing* a capability is required). Neither has: an instruction mechanism (grep `Instruction`=0), specialized competences, direct tool calls (tools are reached only through the governed plane), or its own skill set.
3. Governance path for a real "request": `AiDemand` (with `capability`, `requestedLevel`, `sensitivity`, `inputClass`, `externalAllowed`, tenant/run/trace) → `classifyAiDemand` (deterministic L0–L4) → `ResourceGovernor.decideAdmission` (admit/defer/deny) → `AIGateway` (LOCAL/EXTERNAL model) **or** `ToolPlaneOperator` (deterministic tool) → `deriveExecutionProof`. Execution is proven via persisted events.
4. Whether it goes through Tool Plane **and** Governor: **yes, both, always** — they are mandatory, not optional, and there is no bypass route.

Rule honored: **no Agent Framework was invented.** §22/§11 forbid it.

---

## 6. Classification of the `.agent/skills` corpus (§6)

430 skills at `OS2\OS2\.agent\skills`. This phase produces a finer classification than F53 along the six requested families. Counts are directional (from F53 inventory + this phase's structural read), not an exhaustive per-file tally — per-file detail is deliberately **not** migrated (§10 of F53 still applies).

| Family | Definition | Representative members | Nature |
|---|---|---|---|
| **A — Knowledge / methodology** | knowledge, conventions, checklists, design rules | `design-system`, `make-interfaces-feel-better`, `contract-first`, `hexagonal-architecture` | build-time text; **Level A only** |
| **B — Behavioral constraints** | rules, guardrails, process, validation | `verification-loop`, `security-owasp`, `frontend-design-direction` | build-time; maps naturally onto `.qoder/rules`, not runtime |
| **C — Tool capabilities** | tool use, integrations, external operations | `browser-qa`, `figma-*`, DB/CRM integrations | **dangerous to expose to runtime** — implies unauthorized actions (Level C confusion) |
| **D — Agent specialization** | frontend/backend/architecture/QA/security/data/AI | `backend-architect`, `typescript-pro`, `ui-ux-designer` | conceptual template for a *future* Level-B skill; not runnable now |
| **E — Workflow orchestration** | sequences, pipelines, multi-step procedures | repo-scan/pipeline-style skills | would need an orchestrator KelyOS does not have; §22 forbids building one |
| **F — Legacy / framework-specific** | bound to old project/path/arch/abandoned tech | the ~100 `kelyos-*` (CRM/facture/devis/TVA/Neon/vocal), React-specific `frontend-*` | **excluded from any runtime use**; only ~1 has a literal legacy path, but conceptual coupling is pervasive (F53) |

The dominant reality: the corpus is **authoring-time markdown for a coding agent (Level A)**, with a large legacy tail (F). It is a **knowledge source**, not a loadable runtime asset.

---

## 7. What a Skill actually is — conceptual model (§7)

Derived from the real corpus (properties common across A/B/D members), **as an audited hypothesis only** — not created in code (§7 forbids coding the model before the need is proven; §23 then lands on `CODE_CHANGE = 0`).

Observed common properties of a `SKILL.md`: an `id`/`name`, a `description` (frontmatter `name`+`description` — the only universally present fields), a `domain`, free-text `instructions`/knowledge, soft `constraints`, and an implicit statement of *when it applies*. Notably **absent** from the corpus: machine-readable `allowedTools`, `forbiddenTools`, `riskProfile`, `inputContract`, `outputContract`, `integrity`. The F53 §7 example schema (id/name/version/domain/instructions/constraints/prerequisites/allowedTools/forbiddenTools/riskProfile/inputContract/outputContract/dependencies/compatibility/provenance/integrity) is therefore an **aspirational contract**, only ~4–6 of whose fields are actually evidenced in the corpus today.

**Conclusion:** the corpus supports a *thin* descriptive object (name/description/domain/instructions/when-to-apply). It does **not** support the rich governed contract without authoring entirely new machine-readable governance fields per skill — i.e. inventing data that does not exist. That reinforces D.

---

## 8. Critical question: is a Skill just a prompt? (§8)

**No — and this must be enforced architecturally.** Options assessed:

1. *just an instruction block injected into the LLM prompt* → **rejected.** It would let the model self-authorize, which the codebase explicitly forbids: `intelligence.ts` — "The Validator is the ONLY producer of VALID/INVALID; an LLM is never its own validator"; `classifier.ts` — deterministic, "never calls a model", "deny, never guess".
2. *declarative competence* → closest to correct, but needs a host Agent (§5) that doesn't exist.
3. *a policy* → redundant: policy already lives in classifier + `decideAdmission` (one authority).
4. *a capability descriptor* → **largely already exists** as `capability` + tool `capabilities[]`. A Skill would be a wrapper over capabilities, not a new kind.
5/6. *a workflow / set of tools* → forbidden to formalize now (§22: no Workflow/Orchestrator engine); and it would blur Skill vs Tool (§2 Level C).
7. *a formalized combination* → plausible **end state**, but premature.

**Why a Skill must not be a raw prompt string (risk analysis):**

| Risk | Why a prompt-skill triggers it | Existing control it would bypass |
|---|---|---|
| Prompt injection | untrusted markdown reaches model context verbatim | classifier fail-closed inputs |
| Privilege escalation | skill declares "you may do X" | Governor admission is the only grant authority |
| Tool escalation | skill instructs calling a tool | Tool Plane + capability-token check |
| Skill conflict | two prompts give contradictory rules | no deterministic resolver exists |
| Malicious skill | text can carry attacker intent | no trust gate for runtime skills |
| Obsolete skill | stale instructions persist unversioned | — |
| Incompatible / contradictory | no compatibility contract field exists (§7) | — |
| Ungoverned skill | prompt ≠ subject to risk classification | classifier L0–L4 |
| Skill edits security rules | text could instruct loosening policy | Veto Layer / policy |
| Skill bypasses approval | could claim an approval was given | `ApprovalStore` (admin-only) |
| Skill acts without proof | free action outside run/trace | `deriveExecutionProof` binding |

The codebase already embodies the correct posture for *ungoverned capability claims*: `AiDemand.capability` is treated as "what the caller **believes** is required", and the classifier **overrides** it deterministically, denying anything unknown. A runtime Skill must be treated with the same distrust: a **proposal/annotation**, never a permission.

---

## 9. Skill governance (§9) — the non-negotiable invariant

Confirmed against the real authorities, the proposed chain (`Skill → Agent Profile → Capability Resolution → Governor → Risk → Approval → Tool Plane → Execution → ExecutionProof`) is **architecturally consistent** with what exists, **except the first three nodes are unbuilt** and the "Capability Resolution" node **already exists** as `classifyAiDemand`. Mapping:

| Proposed node | Real status today | Existing owner |
|---|---|---|
| Skill | absent | — |
| Agent Profile | absent | — |
| Capability Resolution | **exists** | `governor/classifier.ts` |
| Governor | exists | `ResourceGovernor.decideAdmission` |
| Risk Classification | exists | `classifyAiDemand` / `deriveRisk` |
| Approval if required | exists | `ApprovalStore` |
| Tool Plane | exists | `ToolPlaneOperator` |
| Execution | exists | gateway / executor |
| ExecutionProof | exists | `deriveExecutionProof` |

**Absolute rule, verified satisfiable:** *A Skill never becomes a new authority.* A Skill must never: replace the Governor, the Veto Layer, `ApprovalStore`, `ToolPlaneOperator`, create a 2nd `ExecutionProof`, a 2nd AI Gateway, a 2nd datastore, edit security policies, or self-declare an action authorized. This is guaranteed by construction **only if** a Skill is modeled as a **restriction/narrowing** (a subset of already-governed capabilities + context text), never a grant. The Governor remains the sole grant authority; a Skill can *reduce* an actor's effective capability set, never *expand* it beyond what `classifyAiDemand` + `decideAdmission` already allow. This "deterministic narrowing, never escalation" is exactly the discipline `classifier.ts` already encodes ("deny, never escalate").

---

## 10. Skill composition (§10) — multi-skill, conflicts, priority

Design answer for the *future*, stated as a rule, not code:

- An agent **may** carry several skills (e.g. Web Architect: frontend + accessibility + security + design-system + browser-qa). Conceptually valid.
- **Selection owner:** never the skill, never the LLM. Selection must be resolved by the governed runtime (an AgentProfile computed at admission time), and validated through the same fail-closed path.
- **Combination rule (deterministic):** allowed capability set of the agent = intersection of (AgentProfile ceiling) ∩ (each active skill's declared capability *subset*), then fed to `classifyAiDemand`. Because a skill may only *narrow*, composition is **set intersection**, which is deterministic and commutative — order-independent, no priority fights that could widen rights.
- **Conflict / priority:** a low-priority skill can never override a security rule, because security rules are not skill properties — they are Governor/classifier/Veto decisions that skills do not touch. Any attempted conflict resolves to the **more restrictive** outcome (deny-biased), matching the existing `*_DENY` fail-closed bias.
- **Dependencies / incompatibility:** require a `compatibility`/`dependencies` contract field that **does not exist in the corpus today** (§7) — hence cannot be validated yet; another reason for `CODE_CHANGE = 0`.

**Rule of resolution:** *most-restrictive-wins, narrowing-only, never escalate* — a deterministic function, not an LLM judgment.

---

## 11. Skill → Agent Profile (§11)

The proposed `AgentProfile {identity, purpose, skills, allowed capabilities, tool access, risk ceiling, governance policy}` **does not exist** and there is no partial version worth reusing (grep `AgentProfile`/`Profile` = 0). Decision: this is the **real missing abstraction** — but it is an *actor* abstraction, and it must be justified by an actual execution need (a running agent), which does not exist yet in the governed spine. Reusable existing pieces: `AiDemand` (a per-call actor-agnostic request shape) and tool `capabilities[]` already express "allowed capabilities" and "tool access" at the *call* granularity; a profile, when justified, should **compose these**, not invent parallel fields.

Prohibited and **not** created: `UniversalAgentFramework`, `SkillEngine`, `CapabilityEngine`, `UniversalSkillManager`, or any generic meta-framework "because it looks elegant." None was added.

---

## 12. Skill registry — options (§12)

Comparison only; **no registry was implemented** (its need is not demonstrated).

| Option | Security | Versioning | Provenance | Auditability | Hot reload | Isolation/tenant | Perf | Complexity | Proof | Rollback | Verdict |
|---|---|---|---|---|---|---|---|---|---|---|---|
| **A. Static in code** | high (reviewed, compiled) | via git | git | git | none | trivial | best | lowest | binds to build | revert commit | safest, least flexible — best **when a real need exists** |
| **B. Versioned files** | med (must sign/hash) | file version | needs hash | file tree | possible | needs care | med | med | needs integrity field | swap file | matches current `.md` corpus, but files ≠ governed objects |
| **C. Registry** | needs trust gate | good | good | good | good | tenant key | med | **high** | must add to proof | version pin | **premature** — a new authority surface |
| **D. DB-persisted** | needs datastore | good | good | good | good | tenant rows | med | high + new store | event-based | migrations | **forbidden now** — would need a 2nd datastore (§9 forbids) |
| **E. Hybrid** | varies | varies | varies | varies | varies | varies | varies | highest | varies | varies | unjustified until A/B proven insufficient |

No option's need is demonstrated, because there is no runtime consumer of skills. Registry is explicitly **not built** (§12: "Ne pas implémenter de registry durable si son besoin n'est pas démontré").

---

## 13. Skill provenance & ExecutionProof (§13) — the important point

Current `ExecutionProof` (index.ts L235) binds: runId, tenantId, traceId, `eventSeq[]`, `eventTypes[]`, executionId, toolId, finalized, status, result, idempotencyKey, timestamps. It proves **what executed**, from persisted events. There is **no skill field** — correctly, since no skill runs.

Design conclusion (do **not** implement now): if/when a governed runtime skill changes behavior, `Agent + Skill v1` and `Agent + Skill v2` **must** yield distinguishable proofs. The clean, non-authority-creating way is **additive**: record a skill-activation as a new **event type** in `eventTypes[]` (with skill id+version+hash in the persisted event payload) rather than changing the `ExecutionProof` schema. This reuses the existing forensic spine instead of widening it, and honors "Ne pas modifier ExecutionProof sans justification architecturale" — there is no such justification yet, so **ExecutionProof is left untouched**.

---

## 14. Skill versioning (§14)

`skill-id / skill-version / skill-hash` map onto existing concepts: `Provenance` already carries `promptVersion/irVersion/validatorVersion/modelVersion` and a content hash exists for IR (`hashContent`), and `deriveExecutionProof` composes the fingerprint from persisted evidence. Implications (reproducibility, audit, rollback, compatibility, security, proof) are real but **moot until a skill runs**. Whether the skill hash belongs in the execution fingerprint: **yes in principle** (so behavior-affecting skill changes are reproducible), implemented via the §13 additive-event route, **not** by editing the fingerprint inputs now. Not implemented (§14: "Ne pas implémenter cette modification automatiquement").

---

## 15. Skill security model (§15) — minimal threat set

| Threat | Scenario | Impact | Mitigation | Responsible authority | Expected proof |
|---|---|---|---|---|---|
| Malicious Skill | skill text instructs exfiltration | data leak | skills never reach tool/network directly; only Governor/ToolPlane can | Governor + ToolPlane + classifier | run bound to tenant/run/trace |
| Conflicting Skill | two skills give contradictory rules | nondeterminism | most-restrictive-wins intersection (§10) | classifier (deterministic) | single decision per demand |
| Prompt-Injection Skill | untrusted markdown in model context | model self-authorizes | LLM never its own validator; skill = annotation not instruction-authority | Validator + classifier | VALID only from Validator |
| Privilege-Escalation Skill | skill declares "may do X" | rights widening | skills narrow-only; Governor is sole grant authority | `decideAdmission` | admission decision logged |
| Tool Escalation | skill routes to a disallowed tool | unauthorized action | tool reachable only via capability-token check + risk | ToolPlane + `deriveRisk` | executionId + toolId in proof |
| Policy Override | skill tries to edit security policy | governance collapse | policy is not a skill field; Veto/policy immutable to skills | Policy + Veto Layer | policy decision reason |
| Dependency Poisoning | skill pulls tainted dependency | supply-chain | provenance/hash + no hot-reload until registry justified | build review + integrity | hash in event (additive) |
| Legacy Skill Leakage | F53/F-level legacy skill enters runtime | legacy coupling | legacy guard + `.agent/skills` read-only; Level-A never auto-loads to runtime | F53 guard + `.qoder/rules` | guard green |
| Untrusted Skill | unknown-origin skill activated | arbitrary | trust level gate (§16); UNTRUSTED→deny mirrors `UNKNOWN_CAPABILITY_DENY` | classifier deny-bias | `*_DENY` reason |
| Skill Version Drift | version changes silently mid-run | non-reproducible | pin skill version+hash into the run event (§13) | ExecutionProof | distinguishable proofs per version |

Every mitigation routes to an **existing** authority; none requires a new engine. That is the design test the phase passes on paper — which is exactly why it does **not** need code yet.

---

## 16. Skill trust level (§16)

A plausible taxonomy: `CORE / TRUSTED / PROJECT / THIRD_PARTY / UNTRUSTED`. The names are not imposed; the **essential finding is the decision-maker**: *who decides a skill is trusted?* — **never the skill itself.** In the existing architecture the only trust-granting surfaces are: code review + build (CORE), the repo/`.qoder/rules` vetting (PROJECT), and `ApprovalStore` admin-only + Governor admission (THIRD_PARTY / anything that could act). `UNTRUSTED` is already the runtime default posture for anything unrecognized: `classifier.ts` `UNKNOWN_CAPABILITY_DENY` ("deny, never guess"). So the trust model **already exists as a default-deny** — a skill-trust layer would sit *on top of* it, adding nothing today. Recorded as a design constraint, not a feature.

---

## 17. Relation with the AI (§17)

The real pipeline already matches the safe shape: **deterministic constraints (classifier) → governed LLM proposal (Gateway) → deterministic validation (Validator/IR) → Governor → tool execution**. The absolute rule is enforced in code today: *"a Skill never turns the LLM into an authority."* The classifier never calls a model; the Validator (not the model) is the sole producer of VALID/INVALID (`intelligence.ts`); critical decisions (risk level, admission, approval) are deterministic. A future Skill must inherit this: it may enrich **context/knowledge**, never **certify** an outcome.

---

## 18. Relation with future agents (§18)

Enumerated aspirational agents (Web Dev, UI/UX, Backend, Database, QA, Security, Architecture, Product, Documentation, Voice, RAG, CRM, ERP, Production): **none is implemented; none is declared implemented.** The relevant question — *would a Skill model let them specialize cleanly?* — can only be answered "possibly" once an **Agent** exists to specialize. With no Agent runtime, there is nothing for a skill to attach to. The capability model, by contrast, **already serves** these conceptually: each agent's real action surface would be a set of governed capabilities (SQL ⇒ specific capability tokens + tools), already classifiable at L0–L4. So specialization today = selecting capability subsets, not authoring skill markdown.

---

## 19. Reuse of the historical corpus (§19) — matrix

Reuse **without importing the 430 blindly**. Mapping the F53-named skills across the two consumers:

| Skill / family | Qoder (Level A) | KelyOS runtime (Level B) | Both | Legacy (F) | To adapt | Danger to expose to runtime |
|---|---|---|---|---|---|---|
| frontend-design-direction | ✔ | ○ | | | ✔ | low (methodology) |
| creative-ux-engineer | ✔ | ○ | | | ✔ (style-gated) | low |
| ui-ux-designer | ✔ | ○ | | | ✔ (has Figma refs) | medium (implies tool) |
| design-system | ✔ | ○ | | | ✔ | low |
| design-system-selector | ✔ | ○ | | | ✔ | low |
| make-interfaces-feel-better | ✔ | ○ | | | ✔ | low |
| frontend-developer | ✔ | ✘ | | | | medium (**23 React refs → React-gated; vNext UI is vanilla**) |
| frontend-patterns | ✔ | ✘ | | | | medium (**21 React refs → React-gated**) |
| accessibility | ✔ | ○ | | | ✔ | low |
| kelyos-a11y-wcag | ✔ | ✘ | | ✔ | | medium (**legacy-coupled, do not migrate** — F53) |
| rgaa-accessibility | ✔ | ○ | | | ✔ (FR-reg specific) | low |
| browser-qa | ✔ | ✘ | | | | **HIGH** — Level C tool capability, direct-action risk |

Legend: ✔ usable now as Qoder/authoring; ○ conceivable *source of* a future Level-B skill; ✘ not suitable (stack-gated or legacy or dangerous); "to adapt" = needs machine-readable governance fields that don't exist (§7).

**Verdict on reuse:** the corpus is a **knowledge source for authoring future skills**, and directly useful at **Level A only**. Nothing in it is runtime-ready; several members are actively unsafe to expose to a governed runtime (browser-qa, tool/workflow families). The 430 are **not** an exploitable runtime source (§29 Q8 = No, as-is).

---

## 20. Do not copy the Qoder plugin into KelyOS (§20)

`qoder-plugins/kelyos-vnext-engineering/` (15 skills) is a **Qoder mechanism** (`.qoder-plugin/plugin.json` + `SKILL.md`). It must not become the KelyOS runtime mechanism. Split:
- **Qoder-specific:** the plugin manifest, slash/packaging model, the plugin *directory* form.
- **Generic:** the `SKILL.md` body text (methodology) — usable as an *authoring source*.
- **Potentially reusable as source (not runtime):** the curated 15 descriptions.
- **Incompatible with runtime:** everything, in the sense that markdown prose is not a governed capability object (§7/§8). No automatic promotion from plugin-skill to runtime-skill.

Nothing was copied into `packages/*` / `services/*`.

---

## 21. Single-source-of-competence hypothesis (§21)

Proposed: one canonical `Skill Source` → normalized representation → Qoder adapter + KelyOS runtime adapter. **Assessment: not justified now, and partly risky.** It would: (a) create a shared representation **before** either a runtime skill or an agent exists to consume it; (b) risk **mixing build-time and runtime** (the exact confusion the phase exists to prevent); (c) introduce **dependency on Qoder's format** for a KelyOS authority. A shared *knowledge/doc* source is acceptable and already exists informally (the legacy corpus + F53 curated skills). A shared *normalized runtime representation* is premature. Recommendation: **keep the two levels separated**; revisit a shared source only after a KelyOS Skill has a proven runtime consumer. Not built.

---

## 22. Do not build a "Skill OS" (§22)

Explicitly avoided. No `SkillOS`, `SkillFramework`, `AgentOS`, `UniversalCapabilityEngine`, `UniversalSkillManager`, `PromptEngine`, `AgentOrchestrator`, second Governor, second policy engine, second Tool Plane, or second proof system was created. `CODE_CHANGE_RUNTIME = 0` (§23). Existing authorities are reused, as mandated.

---

## 23. Contractual prototype decision (§23)

A minimal `SkillDefinition` contract is created **only if** the audit demonstrates a real, current need. The audit demonstrates the opposite: there is **no Agent host** (§5), and the security-critical subset of "skill" is **already covered** by the capability model + classifier + Governor (§4/§9), while the descriptive subset lacks the machine-readable fields a contract would require (§7). Creating a contract now would encode an abstraction with **zero runtime consumers** — premature abstraction. Per §23: *"if even this contract is not yet sufficiently justified, CODE_CHANGE = 0 is preferable."*

**Decision: `CODE_CHANGE_RUNTIME = 0`. No contract file created.** This is the disciplined outcome, not an omission.

---

## 24. Proof of concept (§24)

The PoC (`Skill Definition → Agent Profile → Skill Resolution → deterministic output`) **cannot be honestly run** because two of its four stages (Skill Definition host, Agent Profile) do not exist, and building them just to demo would itself be the premature construction §22/§23 forbid. No PoC executed. If a future phase first establishes an Agent/AgentProfile, the PoC becomes meaningful.

---

## 25. Non-regression (§25)

No runtime code was modified this phase, so the baseline must be identical to end-of-F53. Re-measured:

```
TypeScript    : tsc -b  ->  exit 0
Architecture  : architecture.test.mjs + foundation-14.test.mjs
              ->  60 tests / 60 pass / 0 fail / 0 skipped
Legacy source : OS2\OS2\.agent\skills still 430 dirs (untouched)
```

No regression. The spec's §25 "34/34 guards" refers to the narrower F53 guard subset; the fuller architecture+14 suite run here is strictly larger and equally green (60/60), which satisfies "any difference must be explained" (more tests, same zero failures). The full browser/DB/e2e suite (~1291, F52) is not re-run because the runtime is untouched; carried forward.

---

## 26. Git / boundary classification (§26)

Every change this phase, classified:

| Change | Class |
|---|---|
| `docs/architecture/FOUNDATION-54-KELYOS-SKILL-AGENT-ARCHITECTURE.md` (this file) | DOCUMENTATION |
| `docs/architecture/kelyos_skill_agent_architecture.json` | DOCUMENTATION |

**No AGENT-ENVIRONMENT, ARCHITECTURE-CONTRACT, RUNTIME, or TEST files were written.** The workspace root is not a git repo (two-tree invariant, `.qoder/rules` §1); the legacy `OS2/OS2/` git tree is untouched (read-only inspection only). Runtime diff = **0**.

---

## 28. Final maturity matrix (§28)

| Element | Status | Proof |
|---|---|---|
| Qoder Skill mechanism | CONTRACT-PROVEN (F53; live activation UNKNOWN) | F53 report + offline validator OK |
| KelyOS Skill concept | UNKNOWN (design only, no host) | §5/§7 — `Skill`=0, no Agent |
| SkillDefinition | NOT IN SCOPE (deliberately not created) | §23 CODE_CHANGE=0 |
| Agent profile | absent | grep `AgentProfile`/`Profile`=0 |
| Skill resolution | CONTRACT-PROVEN *via existing capability resolution* | `classifier.ts` `classifyAiDemand` |
| Skill composition | UNKNOWN (design rule stated, not built) | §10 narrowing-only rule |
| Skill governance | PROVEN (existing authorities can host it; no skill exists to govern yet) | §9 mapping table |
| Skill security | CONTRACT-PROVEN (threat model routes to existing authorities) | §15 |
| Skill provenance | UNKNOWN / deferred (ExecutionProof unchanged) | §13 |
| Skill versioning | UNKNOWN / deferred | §14 |
| Skill → ExecutionProof | NOT IN SCOPE (unchanged; additive-event route identified) | §13 |
| Skill registry | NOT IN SCOPE (need not demonstrated) | §12 |
| Qoder adapter | NOT IN SCOPE | §21 |
| Runtime adapter | NOT IN SCOPE | §21 |
| Legacy skill reuse | Knowledge-source only; runtime-unsafe as-is | §19 |
| Future agent specialization | UNKNOWN (no agents implemented) | §18 |

---

## 29. Architectural decision — the 10 questions (§29)

- **Q1 — Should Skills become a native KelyOS primitive?** **Not yet.** There is no Agent runtime to host them (§5), and their security-critical role is already served by the governed capability model (§4/§9). A native Skill primitive becomes justified **only after** a real Agent/AgentProfile exists with a demonstrated need.
- **Q2 — If yes, are they instructions / knowledge / policies / capabilities / workflows / a formalized combination?** When (not if) justified: a **formalized combination of *knowledge + behavioral constraints + a *subset* of existing capabilities*** — explicitly **not** new policies, **not** new capabilities, **not** workflows, **not** tools. It *references* capabilities; it does not define them.
- **Q3 — What is their authority?** **None autonomous.** A Skill enriches an Agent's context/capability *ceiling* but remains fully subject to the existing authorities (classifier → Governor → Approval → Tool Plane → ExecutionProof). It can only **narrow**, never **grant** (§9). Not forced — the evidence genuinely supports "no authority", because every authority the skill might need already exists and is singular.
- **Q4 — How does an Agent obtain its Skills?** Via a (future) governed **AgentProfile** resolved deterministically at admission time as the intersection of the profile's capability ceiling with each active skill's *narrowing* — never chosen by the LLM or the skill itself.
- **Q5 — Who authorizes their activation?** The existing authorities: build/code-review for CORE, repo/`.qoder/rules` vetting for PROJECT, and **`ApprovalStore` (admin-only) + `decideAdmission`** for anything that could act. **Never the skill.**
- **Q6 — How to prevent a Skill from implicitly raising an Agent's privileges?** By making skills **monotonically restrictive**: effective capability set = profile-ceiling ∩ skill-subsets; every path funnels through `classifyAiDemand` which already `denies, never escalates` (§10/§15). A skill cannot add a capability the classifier/Governor wouldn't grant on the demand alone.
- **Q7 — Must an active Skill be traceable in ExecutionProof?** **In principle yes, in practice deferred.** The clean route is an **additive event** carrying `skillId/version/hash` in `eventTypes[]`, so `Agent+SkillV1` ≠ `Agent+SkillV2` proofs. `ExecutionProof` is **not modified** now (no justification, no skill).
- **Q8 — Are the 430 historical skills an exploitable source?** As a **knowledge/authoring source at Level A: yes.** As a **runtime source: no** — none is runtime-ready, several are stack-gated or dangerous to expose (§19). Do not import blindly.
- **Q9 — Is a canonical shared Qoder↔KelyOS representation needed?** **No — premature.** It risks build/runtime mixing and a Qoder dependency in a KelyOS authority (§21). Keep levels separated; revisit only once a runtime skill has a consumer.
- **Q10 — Smallest technically justified next step?** **Not** a SkillDefinition. It is the **Agent/AgentProfile foundation**: define a real governed actor (reusing `AiDemand` + tool `capabilities[]` + Governor/Approval/Proof) with an actual execution need. Only *then* does the Skill question become well-posed. Concretely: **FOUNDATION-55 = minimal Agent/AgentProfile contract** (capability-scoped actor), *not* `SkillDefinition`.

---

## 30. Proposed roadmap (§30) — corrected ordering

The spec's sample roadmap (F55 SkillDefinition → F56 Resolution → …) is **reordered by the evidence**: a Skill without a host Agent is undefined. Revised, still only a hypothesis (no phase auto-created):

```
FOUNDATION-54  Skill/Agent architecture audit            -> THIS phase (verdict D, CODE_CHANGE=0)
FOUNDATION-55  Minimal Agent / AgentProfile contract     <- REAL prerequisite (replaces "SkillDefinition")
FOUNDATION-56  Governed capability-scoped actor (reuse existing authorities, no new engine)
FOUNDATION-57  Only if 56 shows a gap: minimal SkillDefinition (narrowing-only, references capabilities)
FOUNDATION-58  Skill activation as an additive ExecutionProof event (traceability)
FOUNDATION-59  First real governed agent consuming a skill
Future         Registry / shared source / marketplace   (ONLY when a runtime consumer proves the need)
```

**This report decides the original roadmap was inverted** and replaces its first step. FOUNDATION-55+ are **not** created here (§30 "Ne pas créer automatiquement FOUNDATION-55+").

---

## 31. Relation with the future Home (§31)

`home.html` is **not** touched this phase (and was not touched to fix anything). Assessment of whether future Home work benefits from the UI/UX / design-system / accessibility / frontend / browser-qa skills: **yes — but at Level A (Qoder uses these to help the developer build Home), not Level B (a KelyOS runtime agent using them).** That separation is precisely what F54 clarifies: when Home is rebuilt, the human developer may load these skills in Qoder; no KelyOS runtime skill is involved or required. The vanilla-vs-React distinction (frontend-developer/frontend-patterns are React-gated) also matters for Home and is recorded (§19).

---

## 32. Verdict (§32)

### **D — NOT JUSTIFIED**

The current architecture **does not yet justify introducing a native Skill abstraction.** Evidence:
1. **No host.** `Agent`, `AgentProfile`, `Instruction`, `Workflow`, `Skill` are absent from executed code (`Skill`=0; `Agent`=2 comment-only hits declaring an unimplemented seam).
2. **Coverage already exists.** The security-critical function a Skill would perform — deciding what is permitted and at what risk — is already implemented, single-instance and guard-tested: capability model + `classifyAiDemand` (deny-never-guess) + `ResourceGovernor.decideAdmission` + `ApprovalStore` + `ToolPlaneOperator` + `deriveExecutionProof`.
3. **A contract would be unconsumed.** A `SkillDefinition` now would have zero runtime readers → premature abstraction → `CODE_CHANGE = 0` (§23).
4. **The corpus is not runtime-ready.** 430 skills are authoring-time markdown (Level A) + a large legacy tail; several are unsafe to expose to runtime (§19).

Choosing **A** would have meant pretending a Skill primitive is proven-ready; the honest, evidence-first verdict is **D**. This is not a failure — it is the correct answer to "should we build this now?". The concept is *sound in the long term*, but the **real next prerequisite is an Agent, not a Skill**.

---

## 33. STOP (§33)

```
STATUS              = COMPLETE
VERDICT             = D — NOT JUSTIFIED
CODE_CHANGE_RUNTIME = 0
STOP                = TRUE
NEXT_PHASE          = NONE (do not auto-start FOUNDATION-55)
```

STOP. No Home refactor, no React install, **no Skill Engine**, no Agent Framework, no CRM/ERP/Voice/RAG, no durable PostgreSQL, no third vertical, no skill marketplace, no `SkillDefinition` contract. Nothing is created that the audit did not justify.
