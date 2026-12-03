# Data Model — 083 devis CDC → écriture ERP gouvernée

Aucune migration. Deux artefacts JSON + un doc de liaison dans `prd_project_docs`.

## `DevisQuote` (`devis-quote.ts`, zod — source déclarée)

```ts
const DevisQuoteLineSchema = z.object({
  description: z.string().trim().min(1).max(500),
  quantity: z.number().positive(),               // converti en quantityHundredths
  unitPriceCents: z.number().int().min(0),
  taxBps: z.number().int().min(0).max(10000),    // requis — jamais inventé
});

const DevisQuoteSchema = z.object({
  currency: z.enum(CURRENCIES).default("EUR"),
  client: z.object({
    name: z.string().trim().min(1).max(200),
    email: z.string().trim().email().optional(),
    phone: z.string().trim().max(40).optional(),
  }).nullable(),                                  // null = non déclaré
  lines: z.array(DevisQuoteLineSchema).min(1).max(50),
  paymentTermsDays: z.number().int().min(0).max(365).nullable(),
  paymentTermsText: z.string().trim().max(500).nullable(),
  acompte: z.object({
    percentBps: z.number().int().min(0).max(10000).optional(),
    amountCents: z.number().int().min(0).optional(),
  }).nullable(),
  conditions: z.string().trim().max(1500).nullable(),
});
```

`quantityHundredths = Math.round(quantity * 100)` — conversion pure, testée (1,5 → 150 ; 0,001 → refus amont par `positive` + arrondi vérifié ≤ MAX).

## Artefacts persistés

| Chemin | generated_by | Contenu |
|---|---|---|
| `docs/.engine/devis-quote.json` | `llm:doc-engine` | `DevisQuote` validé + `generatedAt` + `model` |
| `docs/.engine/devis-erp.json` | `template` | `{documentId, number, quoteHash, contactId, syncedAt, lastError?}` |
| `docs/devis-erp.md` | `template` | doc lisible : numéro ERP, id, date, empreinte quote, conditions — **le CDC référence l'id ERP** (FR-002) |

`quoteHash` = sha256 JSON canonique de `DevisQuote` (clés triées) — détermine `already_synced` vs resync.

## `DocumentCreateInput` produit (`quoteToDocumentInput`)

```ts
{
  kind: "quote",
  contactId,                       // résolu — jamais deviné
  currency: quote.currency,
  paymentTermDays: quote.paymentTermsDays ?? undefined,
  paymentTerms: quote.paymentTermsText ?? undefined,
  notes: `Projet Atelier « ${project.name} » (${project.slug}) — ${quote.conditions ?? ""}`.slice(0,2000),
  references: [{ kind: "project", value: project.slug, uri: project.id }],
  lines: quote.lines.map(l => ({
    description: l.description,
    quantityHundredths: Math.round(l.quantity * 100),
    unitPriceCents: l.unitPriceCents,
    taxBps: l.taxBps,
  })),
}
```

Acompte → texte dans `notes` (jamais d'écriture financière — hors périmètre).

## Flux `syncDevisToErp(projectId, scope, deps)`

```
1. ensureDevisQuote : getDoc(.engine/devis-quote.json) → parse zod
   absent → callConverse borné (rôle doc) → zod validate → upsertDoc
   invalide → KernelError quote_invalid (raison nommée, pas de retry infini)
2. liaison = getDoc(.engine/devis-erp.json) optionnelle
3. contactId = resolveContact(quote.client, scope)   // voir contracts
   échec → lastError=contact_required persisté → throw
4. input = quoteToDocumentInput(quote, contactId, project)
5. si liaison && quoteHash égal :
     GET /api/erp/documents?id= → ok → return {status:"already_synced", document}
                                   404 → recréer (liaison périmée)
   si liaison && hash différent :
     GET document → status==="draft" → PATCH /api/erp/documents?id= {lines, notes…}
                  → sinon throw quote_locked
   sinon POST /api/erp/documents
6. ok → upsert liaison JSON + generateDevisErpDoc (template) → return {status:"synced", document}
7. governed ok:false → lastError persisté → throw KernelError erp_*
```

## Statut (`getDevisErpStatus`)

Lit les artefacts : `{quote: present|absent|invalid, liaison: {documentId, number, syncedAt, quoteHash} | null, lastError: string | null, erpReachable?: boolean}` — `verification.md` section « Devis ERP » rend cet état, jamais inventé.
