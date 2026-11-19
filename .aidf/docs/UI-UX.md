---
doc: UI-UX
status: VALIDATED
version: 0.2.0
source: kelyos-repo-audit
updated: 2026-11-13
validated_by: jerem
---

# UI / UX Specification

> **Status: DRAFT → pending VALIDATED.** Describes the existing interface;
> no accessibility conformance is claimed (no audit performed).

## 1. Design principles

- macOS-style web desktop metaphor: menu bar, dock, floating windows, spaces.
- Honest states: UI surfaces real backend states (probe results, mission
  status, auth state) — never decorative fake success.
- Governed actions are explicit: proposals and approvals are visible UI
  objects, not hidden side effects.
- French-first product language.
- Consistent design system: cinematographic, realistic, immersive.

## 2. Design system

| Token / component | Value / location | Source | Status |
|---|---|---|---|
| Colour palette | dark theme CSS vars `--bg-0..3`, `--line` | `src/app/globals.css` | existing |
| Typography | system/Next defaults + Tailwind classes | globals.css, Tailwind 4 | existing |
| Spacing scale | Tailwind 4 default scale | tailwindcss v4 | existing |
| Components | window manager, dock, menu bar, app surfaces, settings panels | `src/components/{apps,os,ui}` | existing |
| Motion | framer-motion ^12 | package.json | existing |

## 3. Screens and states

| Screen | Route | Purpose | States covered | Evidence |
|---|---|---|---|---|
| Desktop shell | `/` | windowed app host | loading (boot), ready, error tiles | src/components/os, Boot |
| Settings | in-shell app | connectors, brain models, prefs | forms, probe states, errors | AppConnectorsSection, Settings |
| Business apps (CRM/ERP/Mail/Agenda/…) | in-shell windows | domain workflows | list/detail, governed actions | src/components/apps |
| Auth gate | session-aware | login/logout | unauthenticated → 401 surfaces | api/auth, session-gate |

## 4. Interaction rules

- Navigation model: spatial desktop — apps open as windows; dock + menu bar +
  spotlight for launching; no page-router navigation between apps.
- Feedback and latency: optimistic UI where safe; governed actions show
  pending/approval states; errors named, not generic.
- Destructive actions: governed approval flow (proposal → consent) rather than
  silent execution.
- Keyboard and focus: standard DOM order; no custom focus-trap audit done.

## 5. Accessibility

Target: none formally declared — **no WCAG/RGAA audit performed**.

| Requirement | Implementation | Verification | Status |
|---|---|---|---|
| Colour contrast | dark palette, not audited | — | NOT_PROVEN |
| Keyboard navigation | DOM-native, not audited | — | NOT_PROVEN |
| Screen reader semantics | not audited | — | NOT_PROVEN |
| Reduced motion | framer-motion without audit | — | NOT_PROVEN |
| Form labels and errors | standard inputs, not audited | — | NOT_PROVEN |

## 6. Responsive behaviour

| Breakpoint | Layout | Navigation | Known limitations |
|---|---|---|---|
| Desktop-first | fixed windowing desktop | dock/menu bar | mobile/tablet not a target |

## 7. Content and microcopy

- Tone: direct, technical, French; honest about states (« Déclaré ≠ connecté »).
- Error message pattern: named error codes surfaced to UI (e.g. connector
  validation messages).
- Localisation: French UI strings hardcoded; no i18n framework.

## 8. Validation record

| Field | Value |
|---|---|
| Validated by | pending — requires `aidf docs status UI-UX VALIDATED --by <name>` |
| Date | pending |
| Accessibility evidence | none — NOT_PROVEN, no audit |
