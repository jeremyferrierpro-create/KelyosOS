# Contrat — Passerelle de connecteurs (`GET`/`POST /api/connectors`)

**Unité** : `specs/025` · P061 · **Version du contrat** : 1.0 (29/10/2026)
**Portée** : lecture seule (D7). Session obligatoire. `SCOPE.connectorRead` pour tout connecteur
`kind: "operator"` ; session seule pour `kind: "product"`.
**Invariant de vérité** : un appel ne rend `ok` que si une réponse a **réellement** été reçue et
assainie. Un fournisseur sans clé rend `blocked` ; il ne rend **jamais** un résultat simulé.

## 1. `GET /api/connectors`

Liste les connecteurs **déclarés** avec leur état réel, calculé côté serveur.

**Garde** : session + `connector:read`. Sans session → `401` (corps du noyau, verbatim). Sans portée
→ `403` (corps du noyau, verbatim).

**Réponse `200`**

```json
{
  "connectors": [
    { "id": "search.serpapi", "kind": "operator", "label": "Recherche web (SerpAPI)", "state": "configured", "ops": ["search"] },
    { "id": "llm.gemini", "kind": "operator", "label": "Complétion (Gemini)", "state": "blocked", "missing": ["GEMINI_API_KEY"], "ops": ["models", "complete"] },
    { "id": "llm.openai", "kind": "product", "label": "Assistant (OpenAI)", "state": "reserved", "ops": ["complete"] }
  ],
  "generatedAt": "2026-10-29T12:00:00.000Z"
}
```

| `state` | sens exact |
|---|---|
| `configured` | la clé requise est présente **et** le connecteur est déclaré lecture seule |
| `blocked` | la clé requise est **absente** ; `missing` porte son **nom**, jamais sa valeur |
| `reserved` | `kind: "product"` : capacité du produit, pas un outil d'opérateur ; l'éprouver depuis Réglages est refusé |

**Interdits** : aucune valeur de clé, aucun fragment, aucune longueur de clé, aucun nom d'en-tête
sortant, aucune URL complète. `state` n'est **jamais** calculé par le client (FR‑016).

## 2. `POST /api/connectors`

```json
{ "id": "llm.gemini", "op": "models", "params": {} }
```

**Corps accepté** : seuls `id` (littéral **fermé**), `op` (littéral **fermé** pour cet `id`),
`params` (objet dont **seules** les clés déclarées sont lues, chacune bornée). Toute autre clé de
`params` est **ignorée**, jamais transmise. `url`, `host`, `method`, `headers`, `body` **n'existent
pas** dans le contrat : un client qui les envoie est refusé (`400 invalid_request`), et le refus est
un fait observable.

### 2.1 Succès — `200`

```json
{
  "status": "ok",
  "id": "llm.gemini",
  "op": "models",
  "data": { "…": "réponse assainie, bornée, sans clé" },
  "trace": { "durationMs": 412, "bytes": 18321, "correlationId": "…" }
}
```

- `data` est la réponse du fournisseur **assainie** : aucune clé, aucun en-tête de requête.
- `trace.bytes` est la taille **réellement reçue** ; elle peut être inférieure à la borne.

### 2.2 Clé absente — `503`

```json
{ "status": "blocked", "id": "search.serpapi", "missing": ["SERPAPI_API_KEY"], "retryable": false,
  "message": "Ce connecteur n'est pas configuré : la clé SERPAPI_API_KEY est absente côté serveur. Aucune requête n'a été émise." }
```

- **Aucune requête sortante** n'est émise (vérifié par mouchard).
- `retryable: false` : ce n'est pas une panne passagère ; réessayer ne changera rien.

### 2.3 Refus de politique — `403`

Corps du noyau, **verbatim** (FR‑018), `code: "forbidden"`. Trois motifs possibles :

| motif | condition |
|---|---|
| `connector_unknown` | `id` absent de la table fermée |
| `op_unknown` | `op` absent pour cet `id` |
| `mode_mutant` | une opération d'écriture est demandée (aucune n'existe en v1) |

### 2.4 Requête invalide — `400`

`code: "invalid_request"` : `id`/`op` absents, `params` non objet, tentative de fournir `url`/`host`/
`method`/`headers`/`body`, ou paramètre hors bornes déclarées.

### 2.5 Erreurs de sortie — typées, jamais muettes

| code | HTTP | sens |
|---|---|---|
| `upstream_timeout` | `504` | le délai **déclaré** du connecteur est dépassé ; `trace.timeoutMs` nomme la durée |
| `upstream_too_large` | `413` | la réponse dépasse la borne déclarée ; **aucun** corps partiel n'est rendu |
| `upstream_error` | `502` | le fournisseur a répondu un statut non-2xx ; `upstreamStatus` porte **son** statut, `message` est un motif **assaini** |
| `upstream_unreachable` | `502` | aucune réponse (DNS, refus de connexion) ; le motif réseau est normalisé |

**Interdits dans tous les cas** : la valeur d'une clé, l'URL sortante complète (elle peut contenir la
clé en query, cf. `serpapi` et `gemini`), les en-têtes sortants, le corps de la requête envoyée.

## 3. Paramètres déclarés (v1)

| connecteur · op | paramètres lus | bornes |
|---|---|---|
| `search.serpapi` · `search` | `q` (texte UTF‑8), `num` (entier) | `q` 1..400 caractères, `num` 1..10 (défaut 5) |
| `llm.gemini` · `models` | — | — |
| `llm.gemini` · `complete` | `prompt`, `model` | `prompt` 1..4 000, `model` dans une liste **fermée** (`gemini-2.0-flash`, `gemini-1.5-flash`) |
| `llm.groq` · `models` | — | — |
| `llm.groq` · `complete` | `prompt`, `model` | `prompt` 1..4 000, `model` liste fermée (`llama-3.1-8b-instant`) |
| `llm.openrouter` · `models` | — | — |
| `llm.xai` · `models` | — | — |
| `design.figma` · `me` | — | — |
| `llm.openai` · `complete` | `system`, `prompt`, `history` | `prompt` 1..4 000, `history` ≤ 10 tours de 4 000 |
| `llm.anthropic` · `complete` | idem `llm.openai` | idem |
| `search.duckduckgo` · `search` | `q` | `q` 1..400 |
| `search.wikipedia` · `search` | `q`, `lang` | `q` 1..400, `lang` dans une liste fermée (`fr`, `en`) |

Un paramètre absent prend son **défaut déclaré** ; un paramètre hors borne rend `400
invalid_request` (**pas** une troncature silencieuse).

## 4. Cas négatifs obligatoires (tous testés)

1. Anonyme → `401`, **0** requête sortante.
2. Session sans `connector:read` sur un connecteur `operator` → `403`, **0** requête sortante.
3. Clé absente → `503 blocked`, **0** requête sortante.
4. `id` forgé (`"llm.mon-fournisseur"`) → `403 connector_unknown`, **0** requête sortante.
5. `url` fourni dans `params` → `400 invalid_request`, **0** requête sortante.
6. `op` mutant (`"write"`) → `403 mode_mutant`, **0** requête sortante.
7. Réponse au-delà de la borne → `413`, **aucun** corps partiel.
8. Délai dépassé → `504` avec `timeoutMs`.
9. Erreur du fournisseur → `502` avec `upstreamStatus`, message **assaini**.
10. Toute réponse, toute trace et tout message : **zéro** occurrence d'une valeur de clé.

## 5. Compatibilité

- `/api/chat` conserve **son** URL et son corps `{ provider, system, prompt, history }`, mais
  **refuse** désormais `apiKey` (D4) : un corps portant `apiKey` rend `400 invalid_request` avec le
  motif « la clé ne peut pas venir du navigateur ». Sans session : `401`.
- `/api/search` et `/api/image` conservent leurs URL et leurs paramètres ; ils exigent une session.
- Aucune de ces trois routes ne change de **forme** de réponse en succès : seul le refus s'ajoute.
