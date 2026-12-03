# Contracts — 083 devis CDC → écriture ERP gouvernée

## `devis-quote.ts` (pur)

```ts
export const DevisQuoteSchema: z.ZodType<DevisQuote>;
export function quoteHash(quote: DevisQuote): string;            // sha256 JSON canonique
export function quoteToDocumentInput(
  quote: DevisQuote, contactId: string, project: { id: string; name: string; slug: string },
): DocumentCreateInput | DocumentUpdateInput;
export function quantityToHundredths(q: number): number;         // ×100, entier, borné
```

Invariants : aucun montant en float vers l'ERP (centimes int) ; `taxBps` requis par ligne ; `references` toujours porte le projet ; `notes` ≤ 2000 car.

## `devis-erp.ts`

```ts
export interface DevisErpDeps extends GenerateDocDeps {
  governedFetchFn?: typeof governedFetch;       // défaut callGovernedRoute
  callConverseFn?: typeof callConverse;
  getDocFn?: typeof getDoc; upsertDocFn?: typeof upsertDoc;
  listDocsMetaFn?: typeof listDocsMeta;
}

export async function ensureDevisQuote(
  project: ProjectLike, scope: Scope, deps?: DevisErpDeps,
): Promise<{ quote: DevisQuote; source: "artifact" | "llm" }>;

export async function resolveErpContact(
  client: DevisQuote["client"], scope: Scope, deps?: DevisErpDeps,
): Promise<{ contactId: string; created: boolean }>;

export async function syncDevisToErp(
  projectId: string, scope: Scope, deps?: DevisErpDeps,
): Promise<{
  status: "synced" | "already_synced" | "patched";
  document: { id: string; number: string | null; status: string };
}>;

export async function getDevisErpStatus(
  projectId: string, scope: Scope, deps?: DevisErpDeps,
): Promise<DevisErpStatus>;
```

### `resolveErpContact` — règles exactes

1. `client?.email` → `GET /api/crm/contacts?…` (query bornée par la route) → match email insensible à la casse → contact trouvé.
2. Sinon `POST /api/crm/contacts` `{name: client.name, email?, phone?}` → `contactId` créé (`created:true`).
3. `client === null` → `GET /api/crm/contacts` : **exactement 1 contact** → proposition non silencieuse ? **Non** — `KernelError` `contact_required` : « aucun client déclaré dans la quote et choix d'un contact CRM serait arbitraire — créez le contact ou enrichissez le brief ». Honnêteté.
4. Toute erreur governed → `KernelError` `contact_unavailable` + raison HTTP.

### Erreurs nommées (`reason`)

| reason | Condition |
|---|---|
| `quote_invalid` | artefact JSON présent mais zod refuse (corrompu) — jamais de retry LLM silencieux sur artefact pourri ? **Si** : artefact invalide → régénération LLM une fois, puis erreur si re-invalide |
| `contact_required` / `contact_unavailable` | R-3 |
| `erp_unavailable` | governed `ok:false` status 0/5xx |
| `erp_rejected` | governed `ok:false` 4xx — message route propagé (jamais de reformulation) |
| `quote_locked` | hash changé + document non-brouillon |
| `quote_unchanged` | info, pas une erreur |

## Route `devis-erp/route.ts`

```
GET  → atelierRead → getDevisErpStatus → { quote, liaison, lastError }
POST → assertTrustedOrigin + atelierWrite → syncDevisToErp
       → 200 { status, document } | erreur KernelError nommée
```

Le `scope` passé à `callGovernedRoute` = `{tenantId: auth.tenant.id, principalId: auth.principal.id}` — la session mintée porte les scopes du principal ; un principal sans `erp:write` reçoit le 403 de la route ERP, propagé tel quel (`erp_rejected`).

## `docs.ts` — section verify

`generateVerificationReport` ajoute « Devis ERP » :
- quote absente → « non générée — POST …/devis-erp pour extraire »
- quote présente, pas de liaison → « extraite, non synchronisée »
- liaison → `Devis ERP synchronisé : <number> (<documentId>)` ou `dernière erreur : <lastError>`

## Invariants

1. Zéro import `src/lib/erp/*` côté écriture — seulement les **types** (`DocumentCreateInput`) sont importés (contrat, pas implémentation).
2. `already_synced` exige le GET ERP confirmant le document — jamais déduit de la liaison seule.
3. `lastError` persisté **avant** de throw — la preuve d'échec survit au process.
4. `docs/devis-erp.md` régénéré à chaque sync réussie (idempotent, `template`).
5. Aucun montant flottant : `unitPriceCents` int ; `quantityHundredths` int ; conversions testées.
