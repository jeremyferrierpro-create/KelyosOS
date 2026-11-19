# Plan — 064 Coffre mémoire persistant + skills AIDF en base (P088)

> Spec : `spec.md` (FR-001..011, SC-001..006, D1–D4, OQ-1..3).
> Déclinaison de specs/060 FR-029/030. Plan rédigé le 16/11/2026.

## 1. Contexte et faisabilité mesurée

- **Mémoire actuelle** : `src/lib/voice/voice-kv.ts` = KV session-only,
  injecté via `kvPromptContext` dans `system-prompt.ts`. Le contrat vocal
  `memory.remember/forget/list` **existe déjà** — P088 change le backend,
  pas le catalogue (D3).
- **Skills AIDF** : `.aidf/registry/skills.yaml` + `.qoder/skills/*/SKILL.md`
  — lecture fichier au boot/route, index en base = cache requêtable (D2).
- **Gouvernance réutilisée** : `runGuarded`, `resolveAuth`,
  `requireScope`, `assertTrustedOrigin`, enveloppe `{ok,data}` ; portées
  `runtime:read` (search), `tool:execute` (reindex #09).
- **Migration** : prochain numéro libre `drizzle/0039_*` (dernier = 0038).
  Appliquer via le patron `scripts/apply-00NN.mjs` (jamais drizzle-kit
  migrate — leçon P072).

## 2. Modèle de données (data-model.md à produire à tasks)

```sql
voice_memory_facts (
  id uuid pk, tenant_id uuid fk, principal_id uuid fk,
  category text check in ('fait','préférence','projet','contact','contrainte'),
  key text, value text, sensitive boolean default false,
  source text ('vocal'|'texte'|'outil'),
  expires_at timestamptz null, revoked_at timestamptz null,
  created_at, updated_at, unique(tenant_id, principal_id, key)
)
aidf_skills_index (
  id uuid pk, skill_id text unique, name text, description text,
  path text, status text, version text, content_hash text,
  allowed_roles text[], indexed_at timestamptz, source_hash text
)
```

## 3. Contrats API

| Route | Scope | Rôle |
|---|---|---|
| `GET /api/voice/memory` | `voice:read` | liste les faits du principal (non révoqués, non expirés) |
| `POST /api/voice/memory` | `voice:write` | upsert fait ; `sensitive=true` → file #09 |
| `DELETE /api/voice/memory/:id` | `voice:write` | révocation (`revoked_at`) + audit — jamais de DELETE physique |
| `GET /api/skills/search?q=` | `runtime:read` | recherche bornée, status ≠ BLOCKED/OUTDATED |
| `POST /api/skills/reindex` | `tool:execute` | reconstruit l'index ; audit + #09 si >N skills nouveaux |

## 4. Phases de réalisation (tasks à découper)

- **P1 Coffre** : migration 0039 + `src/lib/memory/vault.ts` (pur :
  catégories, dédoublonnage, expiration) + routes `/api/voice/memory*`
  + bascule `voice-kv` → vault pour `memory.*` (session KV conservée
  comme cache court terme ? — **décision à trancher en tasks : OQ-1
  principal-only v1**) + audit.
- **P2 Skills** : `src/lib/skills/indexer.ts` (lit yaml+SKILL.md, hash,
  statuts AIDF) + routes `/api/skills/*` + hook boot (reindex si hash
  `skills.yaml` changé) + brancher la recherche dans le contexte des
  modèles de code (`/api/brain/ollama` role=code ? ou outil dédié —
  **à trancher**).
- **P3 Preuves** : SC-001..006 — isolation tenant en base réelle,
  oubli audité, recherche skills, idempotence reindex, non-régression.

## 5. Risques et verrous

- **Isolat ion tenant** : toutes les requêtes vault/index filtrent
  `tenant_id` serveur — jamais client (invariant constitution).
- **Prompt budget** : le coffre injecté est plafonné (~1 500 car.) —
  `kvPromptContext` borné réutilisé.
- **Secrets** : `.aidf/` peut contenir des chemins internes — la route
  search ne retourne que métadonnées + extrait borné, jamais le fichier
  entier.
- **OQ-1/2/3 non tranchées** : v1 = principal seul (proposition), TTL
  90 j glissants, table séparée du RAG (proposition) — à confirmer avant
  tasks.
