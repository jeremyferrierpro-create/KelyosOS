# ARIA — Stéphane Delgado (research note)

> STATE-14 §17 OPTIONAL deliverable. ARIA is **NOT implemented** in KelyOS. This note only
> records what could be found in reliable PUBLIC sources at the time of STATE-14, and strictly
> separates fact from inference. No hypothesis is presented as a fact. KelyOS's product VISION
> may later draw inspiration from an "always-on personal assistant" idea; that is a future
> decision, out of scope for STATE-14 (which builds identity/authorization, not ARIA).

## Method / provenance
Gathered from public web search only (2026-10). Sources found were personal-channel snippets,
not technical documentation. Because the public record is thin and non-architectural, the honest
result is that most of ARIA's real technical design is **UNKNOWN**.

---

## OBSERVED  (directly stated in a public source; low interpretation)
- Stéphane Delgado maintains public channels (YouTube `@stephanedelgado`, site
  `stephanedelgado.fr`) describing himself around digital marketing / SEO / AI / automation.
- A public YouTube item is titled along the lines of: *"I created Aria, my custom AI-powered
  Jarvis"*.
- A public social post is titled *"ARIA qui je suis ?"* ("ARIA, who am I?"), i.e. Aria is
  presented as a first-person assistant persona.

## DOCUMENTED  (repeated / corroborated across the public sources)
- "Aria" is presented as a **personal, custom AI assistant** (the analogy used is "Jarvis"),
  associated with Stéphane Delgado.
- The framing places it in the everyday-productivity / personal-agent space rather than a
  published, versioned software library.

## INFERRED  (reasonable reading of the above; explicitly NOT asserted as fact)
- Aria is likely an **aggregated personal assistant** wiring together models + tools + memory
  around one user, consistent with the "custom Jarvis" description.
- It plausibly emphasizes voice / ambient interaction and automation of routine tasks.
  These are *inferences from the marketing framing*, not from any technical specification.

## UNKNOWN  (cannot be responsibly stated from available evidence)
- Internal architecture, data model, orchestration, identity/tenant or authorization design.
- Which models/providers, tool surface, memory/persistence, or deployment topology are used.
- Whether any of it is open-source, reusable, or interoperable with KelyOS.
- Any security properties, isolation guarantees, or governance mechanisms.

---

## Relationship to KelyOS (fact, not aspiration)
- KelyOS STATE-14 established an edge identity + authorization foundation
  (`services/api/src/identity.ts`, `services/api/src/principal.js`, `/api/auth/token`,
  `/api/auth/me`) over its OWN governed runtime. This foundation has **NO dependency on, and
  NO claim about, ARIA**.
- No ARIA component is imported, referenced or required anywhere in the KelyOS vNext code.
- If a future STATE chooses to build a KelyOS personal-assistant layer, this identity foundation
  (User → Tenant → Membership → Role → Scopes → Resource) is the intended substrate; ARIA would
  remain a separate product, and this note would need re-verification against then-current,
  reliable sources.

*This document makes no claim without proof. Where the record was insufficient, the item is
listed under UNKNOWN rather than guessed.*
