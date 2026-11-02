# Tâches — 025 · P061 (les connecteurs sortent du dépôt sans quitter la garde)

**Entrée** : `spec.md` (US1–US6, FR‑001..FR‑020, D1–D10, A1–A5) · `plan.md` ·
`contracts/connector-gateway.md`
**Règle** : une tâche n'est cochée qu'avec sa preuve exécutée. Aucun commit, aucun push.
**Rupture ratifiée** : D4 — `/api/chat` refuse la clé du navigateur et exige une session (29/10/2026).

## Phase 1 — Table fermée et assainissement (pur, aucune I/O)

- [x] T001 `src/lib/kernel/types.ts` : `SCOPE.connectorRead = "connector:read"` (**18 → 19** ; écart mesuré : la table comptait en réalité 20 clés → 21, consigné au test épinglé) ;
      `DEFAULT_REAL_USER_SCOPES` **inchangé** (A3) — test qui échoue si la portée y entre.
- [x] T002 Créer `src/lib/connectors/declarations.ts` : `ConnectorId`, `ConnectorDeclaration`
      (`id`, `kind`, `label`, `host`, `ops`, `keyName`, `timeoutMs`, `maxBytes`, `mode: "read"`),
      table **fermée** des **11** connecteurs du plan § 3, `connectorById`, `describeConnector`,
      `connectorPaidKeys()` (les 11 clés orphelines soldées : 6 consommées, 2 URI, 3 OAuth).
- [x] T003 Créer `src/lib/connectors/sanitize.ts` : `redactSecrets`, `assertNoSecret`,
      `boundBody(bytes, maxBytes)` (dépassement ⇒ `upstream_too_large`, jamais de troncature muette),
      `sanitizeUpstreamError(status, body, secrets)`.
- [x] T004 Écrire `declarations.test.ts` + `sanitize.test.ts` : id/hôte hors liste refusés, **aucune**
      opération mutante, aucune URL client possible, 11 clés soldées, la clé ne survit à aucun chemin
      (data, message, trace), en-tête jamais rendu, borne dépassée = erreur.

## Phase 2 — Passerelle et service

- [x] T005 Créer `src/lib/connectors/credentials.ts` : `readCredential(keyName)` →
      `{ value } | { missing }` ; `resolveServerApiKey(provider)` **déplacé** depuis `/api/chat`
      (même comportement : `settings` chiffré, `decryptSecret`).
- [x] T006 Créer `src/lib/connectors/gateway.ts` : `callUpstream(decl, op, params, { fetchImpl })` —
      **seul** `fetch` sortant de connecteur, délai réel (`AbortSignal.timeout(decl.timeoutMs)`),
      borne de taille, erreurs typées (`upstream_timeout`, `upstream_too_large`, `upstream_error`,
      `upstream_unreachable`), `trace` (durée, taille, corrélation) **sans** secret.
- [x] T007 Créer `src/lib/connectors/service.ts` : `listConnectors()` (état serveur
      `configured`/`blocked`+`missing`/`reserved`) et `runConnector(id, op, params)` → `ConnectorResult`
      (politique `kind` → portée, refus `connector_unknown`/`op_unknown`/`mode_mutant`, `blocked`
      **avant** tout `fetch`).
- [x] T008 Écrire `gateway.test.ts` (fetch injecté) + `service.test.ts` : délai réel, borne, erreurs
      typées, **0** `fetch` si `blocked`, `kind` → portée, id forgé refusé.

## Phase 3 — Route, client pur

- [x] T009 Créer `src/app/api/connectors/route.ts` : `GET` (liste) + `POST` (exécution) sous
      `runGuarded`, `SCOPE.connectorRead` pour `kind: "operator"`, session seule pour `kind: "product"`,
      refus du noyau **verbatim**, corps et codes du contrat § 2. (Succès § 1/§ 2.1 rendus en
      `NextResponse` **à la racine** — sinon `runGuarded` les envelopperait ; écart vérifié contre le
      contrat écrit, route + client + tests alignés dessus.)
- [x] T010 Créer `src/lib/connectorClient.ts` : `parseConnectorList`, `parseConnectorResult`
      (fail-fermé : un corps inattendu n'est jamais un succès).
- [x] T011 Écrire `route.test.ts` (401 sans session, 403 sans portée, 200 avec, `blocked` exact,
      `400` sur `url` fourni) + `connectorClient.test.ts` (5 formes, aucun succès deviné).

## Phase 4 — Fermeture des trois voies ouvertes (D4)

- [x] T012 Réécrire `src/app/api/chat/route.ts` **mince** : `runGuarded` (session), `apiKey` refusé
      (`400 invalid_request`, motif écrit `apiKey_navigateur`), appel par la passerelle
      (`llm.openai`/`llm.anthropic`), `ratelimit` conservé — **écart mesuré** : l'ancienne route n'avait
      aucun limiter (consigné dans l'en-tête de `route.ts`) ; le module `resolveServerApiKey` n'existe
      plus **ici**.
- [x] T013 `src/lib/runtime/realEngine.ts` : n'envoie plus `apiKey` ; un `401` est **dit** à l'écran
      (pas un échec muet — sentinel `AUTH_LOST` dans `useKelyos.ts`, rendu à la chaîne de réponse).
- [x] T014 `src/app/api/search/route.ts` : session + `ratelimit` — **écarts consignés dans l'en-tête
      du fichier** : `search.tavily` n'existe pas dans la table fermée du contrat (11 connecteurs) et
      le limiter du noyau est celui des tentatives de connexion, pas des appels API ; chemin réel :
      `search.duckduckgo` + `search.wikipedia` **déclarés** ; les 3 `fetch` directs disparaissent.
- [x] T015 `src/app/api/image/route.ts` : session ; hôte **constant déclaré**
      `image.pollinations.ai` ; paramètres bornés ; seule sortie **binaire** tolérée.
- [x] T016 Écrire `chat/route.test.ts` (401 anonyme **sans** `fetch` sortant, `apiKey` refusé, clé
      serveur utilisée) + `egress.test.ts` (aucun `fetch` tiers hors passerelle dans `src/app/api`,
      liste d'exceptions **écrite** : `image.pollinations` — vérifiée vide car l'image passe désormais
      par la passerelle ; la liste écrite et vide est la garde).

## Phase 5 — Écran (additif) et preuves

- [x] T017 Créer `src/components/apps/ConnectorsSection.tsx` : trois états honnêtes, aucun secret,
      aucun appel au montage hors ouverture de l'écran, bouton « éprouver » (appel **le moins
      intrusif** : `models`/`me`). (Table fermée des opérations d'essai dans le fichier ; un
      connecteur sans essai non intrusif n'a pas de bouton, et la raison est affichée.)
- [x] T018 `src/components/apps/Settings.tsx` : monte la section (rien d'autre).
- [x] T019 Écrire `scripts/verify-connectors-live.ts` : opérateur **réel** provisionné **avec**
      `connector:read` ; 401 anonyme + mouchard **0** ; `blocked` sans clé + mouchard **0** ; un appel
      **réel** minimal par fournisseur configuré (`models`/`me`, **aucun** prompt, **aucune** donnée) ;
      isolation 2 tenants ; **résidu 0** ; sortie **sans** clé. (Joué VERTE 2026-11-01, exit 0,
      `log/logs-p061-live5.log` : 200 RÉELS gemini/groq/openrouter ; xai 400 et figma 401 RELAYÉS
      typés/assainis — scorecard nommé, pas de complaisance ; `blocked` rendu observable par retrait
      temporaire de `SERPAPI_API_KEY` car les six clés opérateurs sont présentes ; borne openrouter
      portée à 8 MiB après 413 MESURÉ sur le catalogue réel.)
- [x] T020 Écrire `e2e/connectors-settings.spec.ts` : section visible, trois états, **aucun** secret
      dans le DOM ni `localStorage`, anonyme refusé. (Joué VERTE 2026-11-01 : 3/3 en 18,9 s contre
      le serveur de dev réel + Neon réel, sans interception réseau, `log/logs-p061-e2e.log` ;
      anti-fuite comparée aux valeurs RÉELLES des clés.)
- [x] T021 Corriger `src/lib/catalogue/engines.ts` : `#28` limitation **corrigée** (passerelle
      d'intégration livrée) ; `#20` limitation réécrite **sans** relève de statut (D9) ; preuves
      exactes ; **statut relevé seulement si** la preuve live passe. (Fait : `#28`
      `CONTRACT-PROVEN → PROVEN-LIVE` sur preuve live VERTE ; `#20` reste `SCAFFOLDED/NOT_PROVEN`,
      limitation réécrite sans statut par complaisance ; `audit-catalogue-evidence.ts` exit 0,
      0 violation ; 109/109 tests catalogue verts, dont « chemins cités par un PROVEN-LIVE existent ».)

## Phase 6 — Portes et registre

- [x] T022 `tsc --noEmit` EXIT 0 (**fait** 01/11/2026) ; vitest ciblé vert (**fait** : 80/80 phases 3–4, catalogue 109/109) ;
      suite complète ≥ **2094** (**signée le 02/11/2026**, remise au vert obtenue par C-106 T015/T022 le 31/10–01/11) ;
      `eslint` 0 erreur sur les fichiers touchés (**fait**, `ESLINT_EXIT=0`) ; `audit-catalogue-evidence.ts` 0 violation (**fait**) ;
      `src/lib/catalogue` vert (**fait**).
      → **porte agrégée rejouée le 02/11/2026** (la case était retenue par « la verte complète n'est
      signable qu'après la remise au vert C-106 » — les **8** rouges préexistants étaient
      `erp/inbound.test.ts` ×7 et `erp/repository.test.ts` ×1 ; ils ne sont plus) :
      `npx tsc --noEmit` → **TSC_EXIT=0** · `npx eslint .` → **ESLINT_EXIT=0** (0 erreur,
      **49 warnings** préexistants, dits) · `npx vitest run` → **2739 passed / 22 skipped / 0 échec**
      (197 fichiers passés, 4 ignorés, `Duration 32.86s`) · `npx tsx scripts/audit-catalogue-evidence.ts`
      → **AUDIT_EXIT=0**, **0** violation d'invariant · `npx vitest run src/lib/catalogue/evidence.test.ts`
      → **9 passed / 0 failed**. Journaux : `log/v0-gate-tsc.log`, `log/v0-gate-eslint.log`,
      `log/v0-gate-evidence.log`. Seule réserve restante, hors de cette case : le catalogue signale
      **#20 `cloud-llm-gateway`** comme « SCAFFOLDED alors qu'une preuve existe » → traité par
      **C-120 / `specs/041`** (audit du catalogue), pas par complaisance de statut.
- [x] T023 `specs/REGISTRE.md` : § P061 créé (statut **mesuré**, preuves nommées, limites **dites**, défauts trouvés : 413 openrouter mesuré, `blocked` rendu injouable par les 6 clés présentes, écart d'enveloppement `runGuarded` corrigé contre le contrat) ; index P061 mis à jour (ligne 120) ; journaux temporaires supprimés (`logs-p061-live` à `live4` gardés ? **non** : supprimés — seuls `live5` et `e2e` subsistent comme preuves citées) ; **aucun** commit. (Fait 01/11/2026.)
