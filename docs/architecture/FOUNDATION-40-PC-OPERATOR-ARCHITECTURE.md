# FOUNDATION-40 · 6. PC-OPERATOR-ARCHITECTURE — Controlled Local Computer Operator (+ comms adapters)

> Explicitly **not** "LLM → unlimited PC access". The target is a *governed* operator where every local action is typed, permitted, approved, audited, risk-classified and reversible-where-possible. `CODE_CHANGE = 0`. Nothing here is implemented today; no real send / no real file-write happens in F40.

## 1. The only allowed chain

```text
LLM
 ↓  (proposes)
Tool Intent
 ↓
Risk Classification            classifyRisk (READ/WRITE/SENSITIVE/DESTRUCTIVE/EXTERNAL) — deterministic
 ↓
Permission Check               requiredPermissions[] / permissionResolver — fail-closed
 ↓
User Approval if required      ApprovalStore (VALIDATION REQUIRED for WRITE/DESTRUCTIVE/EXTERNAL)
 ↓
ToolPlaneOperator              THE SOLE EXECUTION DOOR (guards 14j/14k) — never bypassed
 ↓
OS Adapter                     files · terminal · browser · applications  (FUTURE)
 ↓
Execution
 ↓
Proof                          RunRegistry + EventStore → ExecutionProof
```

An **OS adapter is a tool** registered in the single `ToolRegistry`, invoked only through `ToolPlaneOperator`. There is never a second executor and never a direct LLM→system path.

## 2. Capability matrix (target, all FUTURE unless noted)

| Capability | Risk | Approval | Reversible | Status |
|---|---|---|---|---|
| Read a file | READ | AUTO | n/a (no mutation) | NOT_IMPLEMENTED (builtin READ tools exist for domain data, not arbitrary FS) |
| Write a temp file | WRITE | AUTO/PROPOSITION | yes (temp, tracked) | NOT_IMPLEMENTED |
| Write into a project | WRITE | VALIDATION | versioned undo | NOT_IMPLEMENTED |
| Launch a terminal command | SENSITIVE/DESTRUCTIVE | VALIDATION | depends | NOT_IMPLEMENTED |
| Open an IDE / app | WRITE | PROPOSITION | yes | NOT_IMPLEMENTED |
| Drive a browser | EXTERNAL | VALIDATION | partial | NOT_IMPLEMENTED |
| Delete / overwrite | DESTRUCTIVE | VALIDATION (fail-closed default DENY) | only with backup | NOT_IMPLEMENTED |

**No promise of "100 % of the PC" is presented as available.** The target is a *Controlled Local Computer Operator*, not arbitrary access.

## 3. Every capability must be declared as

- **déclarée** (registered tool + skill descriptor),
- **typée** (input/output IR contract, validated through `validateIr`),
- **autorisée** (`requiredPermissions` + tenant gate),
- **auditée** (run + events + ExecutionProof),
- **réversible lorsque possible** (backup/undo contract or explicit NON_REVERSIBLE flag that raises the approval tier),
- **arrêtée par STOP** (honours `LOOP_CONTROL_ACTIONS`),
- **classifiée en risque** (`classifyRisk`).

## 4. Hardware / privacy constraints

Local OS adapters may only invoke models through Governor→Gateway. `MAX_PARALLEL=1` means **one** local action-with-model at a time; PC operations that don't need a model stay deterministic (NO-LLM-FIRST). No silent data egress: any read that could contain secrets must be redacted before it can reach an external provider (`FALLBACK_EXTERNAL` requires opt-in + redaction).

## 5. Communication / Email / Social / Messaging adapters (§11) — future, contract-only

Define adapters as tools behind the **same** chain, but strictly separate *what is contract* from *what works*:

```text
EmailAdapter · SocialAdapter · MessagingAdapter · WhatsAppAdapter
```
For each, before any real use, document:
`contract · provider · authentication · permissions · quotas · cost · availability · ToS · proof`.

Standing rules:
- **"Free" is never an architectural property** — cost/quota/ToS are first-class descriptors.
- Sending anything external is **EXTERNAL risk ⇒ VALIDATION REQUIRED**, always recorded, never silent.
- Only document a channel as *usable* when a real, authorized provider + account actually exist; otherwise it stays `CONTRACT-ONLY` / `NOT_IMPLEMENTED`.
- **No real send in F40** (and none is wired by F41's vertical slice).

## 6. Figma / Vision / Voice provider adapters (same governance)

Figma import, Vision analysis and Voice STT/TTS are **adapters behind the same authorities**, not separate runtimes. For each: port · contract · adapter · permissions · validation · proofs · errors · rollback-if-possible must exist *before* any capability word is used. F40 defines none of them as functional.
- **Figma** — NOT_IMPLEMENTED (discriminant only). Define `FigmaAdapter` as a tool; import = READ (proposal), apply-to-project = WRITE (VALIDATION).
- **Voice** — must join the single pipeline: `Microphone → STT → UserIntent → Kelyos Operator → Response → TTS → Audio`, reusing the same Governor/Gateway/Approval/Proof authorities; frozen ports STT 4104 / TTS 4102 remain unused until real.

## 7. Readiness summary

| Element | Status |
|---|---|
| Sole execution door + risk + approval + proof | PROVEN / RUNTIME-PROVEN |
| OS adapter (files/terminal/browser/apps) | NOT_IMPLEMENTED (design target) |
| Email/Social/Messaging/WhatsApp adapters | NOT_IMPLEMENTED (contract-only future) |
| Figma / Vision / Voice provider runtimes | NOT_IMPLEMENTED / CONTRACT-ONLY |
| "100% PC control" | explicitly NOT claimed — forbidden framing |
