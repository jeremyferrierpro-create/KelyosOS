# Quickstart — 083 devis CDC → écriture ERP gouvernée

## Niveau 1 — modules purs (vitest)

```bash
npx vitest run src/lib/atelier/devis-quote.test.ts src/lib/atelier/devis-erp.test.ts
```

Attendu : schémas zod (ligne valide/invalide, taxBps requis), `quoteHash` stable, `quoteToDocumentInput` (centimes int, references projet, notes bornées), `syncDevisToErp` avec `governedFetchFn` mocké — synced / already_synced (GET confirme) / quote_locked / contact_required / erp_rejected — et `lastError` persisté.

## Niveau 2 — compilation

```bash
npx tsc --noEmit && npx eslint src/lib/atelier src/app/api/atelier
```

## Niveau 3 — sonde live (projet jetable, Ollama + next dev)

```bash
npx tsx scripts/check-atelier-devis-erp.ts --live
```

- Projet → specify (devis.md généré) → `ensureDevisQuote` produit `docs/.engine/devis-quote.json`.
- `POST /devis-erp` → `synced` → document `quote` visible via `GET /api/erp/documents?id=` (scope `erp:read` du même principal).
- Rejeu POST → `already_synced` — **un seul document** (comptage GET liste kind=quote).
- Route ERP simulée en échec (mock ou principal sans `erp:write`) → erreur nommée + `lastError` dans la liaison + section verify.
- Tenant B : GET `/api/erp/documents?id=` avec session tenant B → 404 (isolation déjà prouvée par la route, vérifiée ici).

## Niveau 4 — SC mesurés

| SC | Mesure |
|---|---|
| SC-001 | document `quote` en base ERP + visible GET route (sonde) |
| SC-002 | rejeu → `already_synced`, comptage = 1 (sonde) |
| SC-003 | échec → raison nommée dans réponse + `lastError` + verification.md |
| SC-004 | tenant B → 404/`erp_rejected`, aucune fuite |

## Niveau 5 — régression

```bash
npx vitest run src/lib/atelier src/app/api/erp src/lib/erp
```

Routes ERP et tests existants verts — la route n'est pas modifiée.
