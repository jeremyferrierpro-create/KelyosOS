# Tâches — 025 · P061 (les connecteurs sortent du dépôt sans quitter la garde)

**Entrée** : `spec.md` (US1–US6, FR‑001..FR‑020, D1–D10, A1–A5) · `plan.md` ·
`contracts/connector-gateway.md`
**Règle** : une tâche n'est cochée qu'avec sa preuve exécutée. Aucun commit, aucun push.
**Rupture ratifiée** : D4 — `/api/chat` refuse la clé du navigateur et exige une session (29/10/2026).

## Phase 1 — Table fermée et assainissement (pur, aucune I/O)

- [ ] T001 `src/lib/kernel/types.ts` : `SCOPE.connectorRead = "connector:read"` (**18 → 19**) ;
      `DEFAULT_REAL_USER_SCOPES` **inchangé** (A3) — test qui échoue si la portée y entre.
- [ ] T002 Créer `src/lib/connectors/declarations.ts` : `ConnectorId`, `ConnectorDeclaration`
      (`id`, `kind`, `label`, `host`, `ops`, `keyName`, `timeoutMs`, `maxBytes`, `mode: "read"`),
      table **fermée** des **11** connecteurs du plan § 3, `connectorById`, `describeConnector`,
      `connectorPaidKeys()` (les 11 clés orphelines soldées : 6 consommées, 2 URI, 3 OAuth).
- [ ] T003 Créer `src/lib/connectors/sanitize.ts` : `redactSecrets`, `assertNoSecret`,
      `boundBody(bytes, maxBytes)` (dépassement ⇒ `upstream_too_large`, jamais de troncature muette),
      `sanitizeUpstreamError(status, body, secrets)`.
- [ ] T004 Écrire `declarations.test.ts` + `sanitize.test.ts` : id/hôte hors liste refusés, **aucune**
      opération mutante, aucune URL client possible, 11 clés soldées, la clé ne survit à aucun chemin
      (data, message, trace), en-tête jamais rendu, borne dépassée = erreur.

## Phase 2 — Passerelle et service

- [ ] T005 Créer `src/lib/connectors/credentials.ts` : `readCredential(keyName)` →
      `{ value } | { missing }` ; `resolveServerApiKey(provider)` **déplacé** depuis `/api/chat`
      (même comportement : `settings` chiffré, `decryptSecret`).
- [ ] T006 Créer `src/lib/connectors/gateway.ts` : `callUpstream(decl, op, params, { fetchImpl })` —
      **seul** `fetch` sortant de connecteur, délai réel (`AbortSignal.timeout(decl.timeoutMs)`),
      borne de taille, erreurs typées (`upstream_timeout`, `upstream_too_large`, `upstream_error`,
      `upstream_unreachable`), `trace` (durée, taille, corrélation) **sans** secret.
- [ ] T007 Créer `src/lib/connectors/service.ts` : `listConnectors()` (état serveur
      `configured`/`blocked`+`missing`/`reserved`) et `runConnector(id, op, params)` → `ConnectorResult`
      (politique `kind` → portée, refus `connector_unknown`/`op_unknown`/`mode_mutant`, `blocked`
      **avant** tout `fetch`).
- [ ] T008 Écrire `gateway.test.ts` (fetch injecté) + `service.test.ts` : délai réel, borne, erreurs
      typées, **0** `fetch` si `blocked`, `kind` → portée, id forgé refusé.

## Phase 3 — Route, client pur

- [ ] T009 Créer `src/app/api/connectors/route.ts` : `GET` (liste) + `POST` (exécution) sous
      `runGuarded`, `SCOPE.connectorRead` pour `kind: "operator"`, session seule pour `kind: "product"`,
      refus du noyau **verbatim**, corps et codes du contrat § 2.
- [ ] T010 Créer `src/lib/connectorClient.ts` : `parseConnectorList`, `parseConnectorResult`
      (fail-fermé : un corps inattendu n'est jamais un succès).
- [ ] T011 Écrire `route.test.ts` (401 sans session, 403 sans portée, 200 avec, `blocked` exact,
      `400` sur `url` fourni) + `connectorClient.test.ts` (5 formes, aucun succès deviné).

## Phase 4 — Fermeture des trois voies ouvertes (D4)

- [ ] T012 Réécrire `src/app/api/chat/route.ts` **mince** : `runGuarded` (session), `apiKey` refusé
      (`400 invalid_request`, motif écrit), appel par la passerelle (`llm.openai`/`llm.anthropic`),
      `ratelimit` conservé ; le module `resolveServerApiKey` n'existe plus **ici**.
- [ ] T013 `src/lib/runtime/realEngine.ts` : n'envoie plus `apiKey` ; un `401` est **dit** à l'écran
      (pas un échec muet).
- [ ] T014 `src/app/api/search/route.ts` : session + `ratelimit` ; `search.tavily` si
      `TAVILY_API_KEY` (**absente** aujourd'hui ⇒ chemin déclaré mais `blocked`), sinon
      `search.duckduckgo` + `search.wikipedia` **déclarés** ; les 3 `fetch` directs disparaissent.
- [ ] T015 `src/app/api/image/route.ts` : session ; hôte **constant déclaré**
      `image.pollinations.ai` ; paramètres bornés ; seule sortie **binaire** tolérée.
- [ ] T016 Écrire `chat/route.test.ts` (401 anonyme **sans** `fetch` sortant, `apiKey` refusé, clé
      serveur utilisée) + `egress.test.ts` (aucun `fetch` tiers hors passerelle dans `src/app/api`,
      liste d'exceptions **écrite** : `image.pollinations`).

## Phase 5 — Écran (additif) et preuves

- [ ] T017 Créer `src/components/apps/ConnectorsSection.tsx` : trois états honnêtes, aucun secret,
      aucun appel au montage hors ouverture de l'écran, bouton « éprouver » (appel **le moins
      intrusif** : `models`/`me`).
- [ ] T018 `src/components/apps/Settings.tsx` : monte la section (rien d'autre).
- [ ] T019 Écrire `scripts/verify-connectors-live.ts` : opérateur **réel** provisionné **avec**
      `connector:read` ; 401 anonyme + mouchard **0** ; `blocked` sans clé + mouchard **0** ; un appel
      **réel** minimal par fournisseur configuré (`models`/`me`, **aucun** prompt, **aucune** donnée) ;
      isolation 2 tenants ; **résidu 0** ; sortie **sans** clé.
- [ ] T020 Écrire `e2e/connectors-settings.spec.ts` : section visible, trois états, **aucun** secret
      dans le DOM ni `localStorage`, anonyme refusé.
- [ ] T021 Corriger `src/lib/catalogue/engines.ts` : `#28` limitation **corrigée** (passerelle
      d'intégration livrée) ; `#20` limitation réécrite **sans** relève de statut (D9) ; preuves
      exactes ; **statut relevé seulement si** la preuve live passe.

## Phase 6 — Portes et registre

- [ ] T022 `tsc --noEmit` EXIT 0 ; vitest ciblé vert ; suite complète ≥ **2094** ; `eslint` 0 erreur
      sur les fichiers touchés ; `audit-catalogue-evidence.ts` 0 violation ; `src/lib/catalogue` vert.
- [ ] T023 `specs/REGISTRE.md` : § P061 (statut **mesuré**, preuves, limites **dites**, défauts
      trouvés) ; index P061 mis à jour ; journaux temporaires supprimés ; **aucun** commit.
