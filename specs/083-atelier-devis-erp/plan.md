# Implementation Plan: 083 — Atelier : devis CDC → écriture ERP gouvernée (ex-073e)

**Branch**: `083-atelier-devis-erp` | **Date**: 2026-12-03 | **Spec**: [spec.md](./spec.md) · **Parent**: specs/073 (décomposé) · **Indépendant** de 079-082

**Input**: Feature specification from `specs/083-atelier-devis-erp/spec.md`

## Summary

Relier le devis produit par l'Atelier à l'ERP : une **extraction structurée déclarée** (schéma zod `DevisQuote`, jamais du parsing de prose), un artefact JSON persisté, puis une **écriture gouvernée** via `callGovernedRoute` → `POST /api/erp/documents` (session mintée, scopes et règles ERP jugés par la route elle-même). Idempotence par artefact de liaison `docs/.engine/devis-erp.json` + hash de la quote ; provenance par `references[{kind:"project"}]` + document de liaison `docs/devis-erp.md`. Échec ERP → raison nommée, jamais d'écriture fantôme.

## Technical Context

**Language/Version** : TypeScript 5 / Next.js 16.4.6 — serveur Node.

**Primary Dependencies** :
- `callGovernedRoute` (`src/lib/kernel/governed-route.ts`) — session mintée 5 min, mêmes gardes que la voix (précédent routines/briefing).
- `POST /api/erp/documents` — `DocumentCreateInputSchema` (`src/lib/erp/erp-input.ts`) : `kind:"quote"`, `contactId` **requis**, lignes `{description, quantityHundredths, unitPriceCents, taxBps}`, `references[{kind:"project", value, uri}]`, `paymentTerms`, `notes`, `currency`.
- `POST /api/crm/contacts` — résolution du contact client (scope `crm:write`).
- `prd_project_docs` — artefacts `docs/.engine/devis-quote.json` et `docs/.engine/devis-erp.json` (préfixe réservé 079 : exclus ZIP/UI, lisibles par `getDoc`).
- `generateDevis` (`docs.ts`) — producteur actuel de `docs/devis.md` (prose indicative).
- `callConverse`/rôle `doc` — extraction LLM JSON bornée (patron repli design-tokens 080).

**Storage** : aucune migration. Artefacts JSON dans `prd_project_docs` (body texte), doc de liaison `docs/devis-erp.md` (`generated_by='template'`).

**Testing** : vitest — `devis-quote.test.ts` (pur), `devis-erp.test.ts` (deps injectées : governedFetch, getDoc/upsertDoc), route test ; sonde `scripts/check-atelier-devis-erp.ts`.

**Constraints** :
- **Jamais d'écriture DB directe** : tout passe par `callGovernedRoute` → la route juge scope `erp:write`, TVA pack légal, numérotation serveur.
- **contactId requis** : résolu par contact déclaré dans la quote, sinon find-or-create via `/api/crm/contacts` ; impossible → `blocked` `contact_required`.
- **Idempotence** : `docs/.engine/devis-erp.json` = `{documentId, number, quoteHash, syncedAt}` ; rejeu même hash → `GET /api/erp/documents?id=` vérifie l'existence → `already_synced`, aucun POST.
- **Quote changée** : hash différent + document brouillon → PATCH gouverné ; document émis → `blocked` `quote_locked` (honnête : un devis émis ne se réécrit pas).
- **Budget** : 1 appel LLM max pour la quote (réutilisation artefact), timeouts governed 45 s existants.

**Scale/Scope** : 1 devis par projet ; ≤ 50 lignes (MAX_DOCUMENT_LINES ERP), montants en centimes bornés par le contrat ERP.

## Constitution Check

*GATE: Must pass before Phase 0 research.*

- **Gouvernance ERP préservée** : aucun bypass — la route `/api/erp/documents` reste seule juge (scope, TVA pack, transitions, numérotation). ✅
- **Honnêteté** : `already_synced` seulement si le GET ERP confirme le document ; échec → `lastError` persisté dans la liaison, rapporté par `verification.md`. ✅
- **Provenance bidirectionnelle (FR-002)** : `references[{kind:"project", value:<slug>, uri:<projectId>}]` côté ERP ; `docs/devis-erp.md` + `docs/.engine/devis-erp.json` côté projet. ✅
- **Isolation tenant (FR-006)** : session mintée au `(tenantId, principalId)` du projet ; la route ERP re-scope par `auth.tenant.id` — un tenant B ne peut pas lire la pièce de A (404 uniforme déjà en place). ✅
- **#09 si requis (FR-003)** : la création de brouillon n'exige pas #09 (scope `erp:write` suffit, comme les autres écritures gouvernées) ; si la route l'exige un jour, l'appel existant la rencontre — aucun contournement. ✅

**Écarts identifiés** :

| Écart | Justification |
|---|---|
| Extraction LLM d'une quote structurée | `docs/devis.md` est de la prose indicative ; FR-001 interdit le parsing de prose → artefact JSON zod dédié, déclaré `generated_by` honnête |
| Contact client synthétique possible | `contactId` est requis par le contrat ERP et absent du brief ; find-or-create via route gouvernée, jamais d'insert direct |
| Pas de sous-étape `deliver.*` | la sync est une action explicite (route POST) + rapport verify — pas une étape du pipeline, pour ne pas mélanger écriture ERP et packaging |

## Project Structure

### Documentation (this feature)

```text
specs/083-atelier-devis-erp/
├── spec.md
├── plan.md
├── research.md
├── data-model.md
├── quickstart.md
├── contracts/
│   └── devis-erp.md
└── tasks.md             # /speckit.tasks output
```

### Source Code (repository root)

```text
src/lib/atelier/
├── devis-quote.ts          # NEW — DevisQuoteSchema (zod) + quoteToDocumentInput (pur)
├── devis-quote.test.ts     # NEW
├── devis-erp.ts            # NEW — ensureDevisQuote / resolveContact / syncDevisToErp / getDevisErpStatus
├── devis-erp.test.ts       # NEW — governedFetch + store injectés
└── docs.ts                 # MOD — generateVerificationReport : section « Devis ERP »

src/app/api/atelier/projects/[id]/devis-erp/route.ts       # NEW — GET statut / POST sync
src/app/api/atelier/projects/[id]/devis-erp/route.test.ts  # NEW

scripts/check-atelier-devis-erp.ts                          # NEW — sonde live SC-001..004
```

**Structure Decision** : même projet ; modules `src/lib/atelier` ; la route ERP n'est **pas** modifiée — elle reste l'unique point d'écriture.

## Complexity Tracking

> **Constitution Check passed** — 3 écarts documentés, aucun ne contourne la gouvernance ERP.
