# Data Model — Feature 011 (#05) : projections de mémoire sur le magasin vectoriel #22

**Aucune table, aucune migration.** Ce modèle décrit les **structures calculées** du module pur
`memory.ts` et de son service fidèle. La **persistance RÉELLE** est le magasin **#22** `rag_chunks`
(existant, PROVEN-LIVE P042, **non modifié**) : un souvenir y est stocké comme **document RAG** dont
le champ `source` encode la sémantique mémoire. Tout le reste est **éphémère** (projection/rendu).

## Correspondance souvenir ↔ rag_chunks (#22)

| Champ mémoire (logique) | Où (physique #22) | Note |
|--------------------------|-------------------|------|
| `content` (texte du souvenir) | `rag_chunks.text` (un ou plusieurs chunks) | vectorisé par `ingestDocument` |
| `kind` + `ref` + `tags` | encodés dans `rag_chunks.source` | via `encodeMemorySource` / `decodeMemorySource` |
| `memoryId` | `rag_chunks.documentId` | = `stableDocumentId(tenantId, source)` (#22) |
| isolation tenant | `rag_chunks.tenant_id` (WHERE en SQL) | héritée de #22, jamais fournie par le client |
| `embeddingModel`/`embeddingDimension` | colonnes #22 | modèle local `nomic-embed-text`, dim 768 (verrou #22) |

## Encodage `source` (réversible, déterministe)

Format canonique, **≤ 300** (dans la borne d'ingestion #22) :
```
kelyos-memory:v1|kind=<kind>|ref=<12hex>|tags=<tag,tag,...>
```
- `<kind>` ∈ `MEMORY_KINDS` fermé (`note` par défaut) ; `<ref>` = 12 premiers hex de SHA-256 du contenu **normalisé** ; `tags` = liste CSV **sanitizée** (`[a-z0-9_-]`, ≤ 24/car, ≤ 8 tags, dédoublonnés, ordre stable).
- **`decodeMemorySource(source)`** est **fail-soft** : si `source` ne porte PAS le préfixe `kelyos-memory:v1` (document RAG usuel #22 rappelé), retourne `{ kind:"note", ref:"", tags:[] }` — **aucune** métadonnée inventée, **aucun** rejet (le hit reste un souvenir de type note).

## Types (module pur)

```ts
export const MEMORY_KINDS = ["note", "fact", "preference", "episode"] as const;
export type MemoryKind = (typeof MEMORY_KINDS)[number];

export interface RememberInput {
  content: string;          // texte brut du souvenir (borné, voir caps)
  kind?: MemoryKind;        // défaut "note"
  tags?: string[];          // défault []
}

/** Projection d'un hit #22 en entrée de mémoire typée. */
export interface MemoryEntry {
  ref: string;              // empreinte de contenu (peut être "" si source non-mémoire)
  kind: MemoryKind;
  tags: string[];
  text: string;             // extrait du chunk (borné à l'affichage)
  score: number;            // similarité cosinus #22 (0..1)
  documentId: string;       // = memoryId
  chunkIndex: number;
}

export interface MemoryRecall {
  entries: MemoryEntry[];
  empty: boolean;           // true si 0 hit pertinent (honnête, rien d'inventé)
}

export interface RememberResult {
  memoryId: string;         // documentId #22
  ref: string;
  kind: MemoryKind;
  tags: string[];
  chunksPersisted: number;  // réel (persistés via #22)
  embeddingModel: string;
  embeddingDimension: number;
}

export interface DecodedMemorySource { kind: MemoryKind; ref: string; tags: string[]; }
```

## Invariants

- **I-Fidélité consommatrice (FR-001/SC-003)** : `src/lib/memory/**` n'importe **ni** `@/lib/db`, **ni** `@/lib/rag/store`, **ni** Drizzle. Toute écriture/lecture vectorielle passe par `ingestDocument`/`retrieve`. Vérifié par grep + tests à seams injectés.
- **I-Idempotence (FR-003)** : `ref` = f(normalize(content)) ; `source` = f(kind, ref, tags) ; `documentId` = f(tenant, source) (#22). Mêmes entrées → mêmes identifiants → `upsertChunks` met à jour sans dupliquer.
- **I-Tenant (FR-005)** : `tenantId` provient **uniquement** du serveur (`auth.tenant.id`) ; rappel = filtre SQL #22 ; `documentId` selé par tenant → A≠B même contenu.
- **I-Assainissement (FR-008)** : la projection ne rend **jamais** `tenantId`, `embedding`, ni secret. Champs rendus : `ref`, `kind`, `tags`, `text` (borné), `score`, `documentId`, `chunkIndex`.
- **I-Additivité** : aucune écriture hors `rag_chunks` #22 (via `ingest`) ; aucune mutation d'état mission ; lecture seule côté rappel.

## Caps & bornes (honnêtes)

- `MEMORY_MAX_CONTENT_BYTES = 8_000` : un souvenir est **court** (distinct de la limite `maxDocBytes` #22 = 200 Ko pour les documents) ; dépassement → `invalid_input`.
- `tags` : ≤ 8 ; chacun nettoyé `[a-z0-9_-]` minuscule, ≤ 24 caractères, vides retirés, dédoublonnés, triés (déterminisme d'empreinte `source`).
- rappel : top-k + budget **hérités de #22** (`ragConfig`) — #05 ne redefine aucune limite vectorielle.

## Empreinte de contenu (`deriveMemoryRef`)

SHA-256 hex (utf8) de `normalizeMemoryContent(content)` (trim + effondrement des blancs), **préfixe 12 hex**.
Déterministe : mêmes signaux normalisés → même `ref` ; contenu altéré → `ref` différent. **Ce n'est pas**
une signature à clé ni un GUID client — c'est une **clé d'idempotence** interne, court et non répudiable en lecture.
