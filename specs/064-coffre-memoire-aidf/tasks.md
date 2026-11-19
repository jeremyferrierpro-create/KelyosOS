# Tasks — specs/064 coffre mémoire + skills AIDF

> OQ tranchées le 16/11 (propositions adoptées) : **OQ-1** portée
> principal (un fait appartient à qui l'a dit) · **OQ-2** TTL 90 jours ·
> **OQ-3** table `aidf_skills_index` séparée du RAG.

## Phase 1 — Coffre mémoire (FAITE le 16/11)

- [x] **T001** Migration `drizzle/0040_voice_memory.sql` appliquée sur
  Neon (hash `9af0fbf55e9c`) + table `voiceMemoryFacts` dans schema.ts.
- [x] **T002** `src/lib/voice/memory-store.ts` : remember (dédup
  normalisé), list, recall (sous-chaîne), forget (révocation douce),
  tout scopé tenant+principal, TTL 90 j, catégories CHECK en base.
- [x] **T003** `GET/POST/DELETE /api/voice/memory` (`voice:read`/
  `voice:write`) ; `sensitive:true` → 422 sans approvalId #09 (FR-006).
- [x] **T004** VoicePanel : remember/list/forget → API persistante
  (kv session = repli honnête si coffre injoignable) ; mots-clés
  sensibles → proposition #09 `memory.sensitive.remember`.
- [x] **T005** Preuve `scripts/check-voice-memory.ts` : **11/11** —
  remember/dedup/list/recall/forget, catégorie invalide 400, sensible
  sans #09 → 422, isolation tenant prouvée.

## Phase 2 — Skills AIDF en base (à faire)

- [x] **T006** `aidf_skills_index` : migration `0041` appliquée Neon
  (hash `1a059a2c6dbc`) + `src/lib/aidf/skills-index.ts` +
  `GET /api/skills` (`runtime:read`, AVAILABLE uniquement — 17
  BLOCKED/INCOMPATIBLE jamais servis) + `POST` reindex (`tool:execute`).
- [x] **T007** `scripts/reindex-aidf-skills.ts` : parse
  `.aidf/registry/skills.yaml` (79) + `.qoder/skills/*/SKILL.md` (79) +
  `.aidf/framework/assets/skills` (13) → **145 skills en base, 128
  disponibles**. Prouvé live (`check-skills.ts`).
- [x] **T008** Intent `skill.search` (read) + handler parlé + pattern
  vocal « skill pour X » ; injection cerveau : rôle `code` reçoit les
  3 skills pertinents dans le system prompt.

## Phase 3 — Auto-apprentissage & boucle (spec FR-012..015)

- [x] **T009** Injection des souvenirs dans le contexte cerveau :
  `/api/brain/ollama` rôle `converse` → 4 faits rappelés par la
  question + 2 récents, borné 700 car. — fait le 16/11 (amélioration
  « perf » demandée par le propriétaire).
- [x] **T010** Auto-capture : patterns « j'aime / je préfère /
  je déteste » → mémorisation `preference` silencieuse — fait le
  16/11 ; propositions de faits issues d'observation (#09) — fait le
  17/11 : `src/lib/voice/observation.ts` (corrections explicites,
  seuil 2/session), action `memory.observe.remember` (write → #09),
  `source="observation"` borné dans `/api/voice/memory`.
- [x] **T011** Journal d'échecs → priorisation capacités — fait le
  17/11 : table `capability_failures` (migration `0044`, Neon
  `1227113b13a6`), `src/lib/capabilities/failure-journal.ts`
  (sanitize pur + agrégation), `GET/POST /api/voice/failures`
  (`voice:read`/`voice:write`), `reportFailure` câblé dans VoicePanel
  (declared/rejected/proposal_failed/approval_denied/execute_failed/
  route_error). Preuve live `scripts/check-capability-gaps.ts` **11/11**.
