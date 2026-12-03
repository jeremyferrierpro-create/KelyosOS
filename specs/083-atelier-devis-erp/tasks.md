# Tasks — 083 Devis → ERP gouverné

> MVP = T001-T012. [P] = parallélisable.

## Phase 1 — Quote pure

- [x] T001 [P] `devis-quote.ts` : `DevisQuoteSchema`/`DevisQuoteLineSchema` (zod), `quantityToHundredths`, `quoteHash` (sha256 canonique)
- [x] T002 [P] `devis-quote.ts` : `quoteToDocumentInput` → `DocumentCreateInput`/`DocumentUpdateInput` (kind quote, contactId, currency, lines centimes int, references project, notes ≤2000, paymentTerms)
- [x] T003 [P] `devis-quote.test.ts` : schémas valides/invalides, hash stable, mapping (1,5→150, taxBps requis, notes bornées, references)

## Phase 2 — Sync ERP

- [x] T004 `devis-erp.ts` : `ensureDevisQuote` (artefact `.engine/devis-quote.json` → sinon LLM borné rôle doc → zod ; invalide → régénère une fois puis `quote_invalid`)
- [x] T005 `devis-erp.ts` : `resolveErpContact` (email match → find ; sinon POST /api/crm/contacts ; client null → `contact_required` nommé)
- [x] T006 `devis-erp.ts` : `syncDevisToErp` (liaison → already_synced via GET confirm / hash changé → PATCH si draft sinon `quote_locked` / sinon POST ; `lastError` persisté avant throw)
- [x] T007 `devis-erp.ts` : `getDevisErpStatus` + `generateDevisErpDoc` (docs/devis-erp.md template)
- [x] T008 `devis-erp.test.ts` : deps injectées — synced/already_synced/quote_locked/contact_required/erp_rejected, lastError persisté

## Phase 3 — Route + verify

- [x] T009 `app/api/atelier/projects/[id]/devis-erp/route.ts` : GET statut (atelierRead) / POST sync (atelierWrite + trustedOrigin)
- [x] T010 `route.test.ts` : garde scope/origine, enveloppe d'erreur nommée
- [x] T011 `docs.ts` : `generateVerificationReport` + section « Devis ERP » (quote/liaison/lastError lus des artefacts)
- [x] T012 `scripts/check-atelier-devis-erp.ts` : sonde pure + `--live` SC-001..004

## Phase 4 — Portes

- [x] T013 tsc+eslint+vitest verts ; evidence + commit + REGISTRE P107 → EN COURS
