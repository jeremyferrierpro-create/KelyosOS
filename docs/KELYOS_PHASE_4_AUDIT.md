# KELYOS — PHASE 4 · ÉTAPE A — Audit & réconciliation non destructive

**Dépôt :** `D:\ALL_JARVIS\aria\` · **Branche :** `main` · **HEAD :** `c200b43`
**Date d'audit :** 2026-10-23 · **Aucune modification fonctionnelle** effectuée à cette étape.

---

## 1. État réel du dépôt

- Travaux des Phases 1–3 **présents mais non commités** : tout `src/lib/kernel/` et
  `src/app/api/runtime/` sont **untracked** (`??`) ; de nombreux fichiers du renommage
  ARIA→KelyOS sont **modified** (`M`). `aria.bat` et `src/store/useAria.ts` sont marqués
  supprimés (`D`) au profit de `kelyos.bat` / `useKelyos.ts`.
- **Aucun commit/push** réalisé (règle §2.10). L'audit est en lecture seule.
- Migrations SQL présentes : `0000_init`, `0001_cool_johnny_blaze`, `0002_kernel_foundation`,
  `0003_kernel_missions` (+ snapshots/journal Drizzle correspondants).

## 2. Rapports de phase disponibles et lus

`KELYOS_PHASE_0_AUDIT.md`, `KELYOS_PHASE_1.md`, `KELYOS_PHASE_2.md`,
`KELYOS_PHASE_3_EXECUTION.md` — lus. Leurs affirmations sont traitées comme **déclarations
à vérifier**, puis revérifiées ci-dessous.

## 3. Fichiers et fonctions impliqués (inspectés)

| Zone | Fichier | Rôle constaté |
|---|---|---|
| Identité/autorisation | `src/lib/kernel/auth.ts` | `resolveAuth` (bearer → principal/tenant/session, fail-closed) + `requireScope`. **Jette le secret côté serveur uniquement.** |
| Contrats | `src/lib/kernel/contracts.ts` | Validation Zod ; inclut `MissionExecuteSchema` (`{tool, args?}`). |
| Opérateur | `src/lib/kernel/operator.ts` | `createMission`/`getMission`/`startMission`/`cancelMission`/`recordTerminal`/`getMissionHistory` — tous tenant-scopés + CAS. |
| Persistance | `src/lib/kernel/missionstore.ts` | `MissionStore` + `InMemoryMissionStore` + `postgresMissionStore()`. |
| Exécution | `src/lib/kernel/execution.ts` | `executeMission` : contrat + boucle `queued→running→(completed\|failed)`. |
| Outils | `src/lib/kernel/tools.ts` | Registre RÉEL lecture seule : `project.analyze`, `system.info` ; `root` fourni par le serveur. |
| Enveloppe/gardes | `src/lib/kernel/http.ts` | `baseContext` + `runGuarded` (enveloppe corrélée, erreurs non sensibles). |
| Routes gouvernées | `src/app/api/runtime/**` | health, identity, demo, missions (liste/création), `[id]`, `[id]/start`, `[id]/cancel`, `[id]/execute`. |
| Cockpit (état) | `src/store/useKelyos.ts` | `runMission` 100 % client ; `hydrateFromNeon` lit les routes **LEGACY** `/api/missions`+`/api/artifacts`. |
| Cockpit (sim) | `src/lib/simEngine.ts` | `planMission`/`simulateOutput`/`smallTalk`/`synthesize` (déterministe). |
| Couche API frontend | `src/lib/api.ts` | Wrappers fetch **sans en-tête d'autorisation** vers `/api/*` legacy. |

## 4. Flux `runMission()` réellement tracé (`useKelyos.ts` L370+)

1. **Déclenchement UI** : `sendChat()` → si `isMission(text)` → `runMission(prompt)`.
2. **Choix moteur** : `brain==="local" && localReady` → `local` ; sinon `brain==="api" &&
   (apiKey || useServerKey)` → `real` ; sinon `sim`. (`engineKind`.)
3. **Plan client** : `planMission(prompt)` (déterministe, **non un LLM**) → `Mission` avec
   `id: nanoid(8)` **local**, `status:"planning"`.
4. **Exécution** : `runTask` par sous-tâche → `sleep(250+random)`, `searchWeb` réel pour
   `sage`, puis `think(os.settings,…)` (appel `/api/chat`, BYO-key proxy) **ou**
   `simulateOutput(...)` si l'LLM renvoie null.
5. **État/erreur** : mis à jour **en mémoire client** (`set`/`patchTask`) ; persisté via
   `zustand persist` → **localStorage** (`name:"kelyos-data"`).
6. **Persistance serveur** : passe par `/api/artifacts` et `/api/missions` **legacy**
   (non authentifiés), **jamais** par `/api/runtime/*` gouverné.

**Conclusion :** `runMission` ne touche **pas** l'Operator Core ni le moteur de Phase 3. Le
plan est déterministe (présenté comme un brain-agnostic, jamais comme un LLM) et la sortie
peut être simulée — **aucun lien avec le cycle gouverné `queued→running→completed`.**

## 5. Modèle d'identité / session réellement présent

- **Kernel (gouverné) :** `kernel_tenants → kernel_principals → kernel_sessions`. Session =
  **jeton bearer opaque**, stocké sous forme `tokenHash = HMAC-SHA256(secret, token)` ; le
  jeton brut n'est **jamais** persisté. Résolution stricte fail-closed. Scopes contrôlés à
  chaque requête.
- **Création de session :** uniquement par `scripts/seed-kernel.ts` (script serveur), qui
  **mint** un jeton et l'**affiche une seule fois**. **Aucune route HTTP ne délivre de session
  au navigateur.** Aucun `login`, aucune API d'émission de session.
- **Utilisateur réel :** **concept ABSENT.** Il n'existe que :
  - *identité de démonstration* : principal `demo-operator` (tenant `kelyos-demo` /
    `kelyos-demo-2`) ;
  - *principal technique* : lignes `kernel_principals` (`kind` = human|agent) ;
  - *utilisateur authentifié navigateur* : **MISSING** ;
  - *tenant/session* : n'existe que côté kernel, inatteignable depuis l'UI.
- **Frontend :** **aucune** identité. `api.ts` n'envoie **aucun** en-tête `Authorization`.
  Les routes legacy sont **publiques, même-origine, sans tenant**.
- **Aucun cookie / `middleware.ts` / mécanisme `httpOnly` / `sameSite`** détecté dans `src`
  (grep : seules occurrences = descriptions DWWM et middleware zustand). **`PROVEN: MISSING`.**

## 6. Relation entre `missions` et `kernel_missions`

- `missions` (legacy) : `projectId`, `title`, `goal`, `plan` (jsonb sous-tâches), `status`
  (`pending|running|completed|failed`), `currentAgent`, `tokensUsed`. Alimentée par le
  cockpit via `/api/missions` et `agentLogs`/`artifacts`. **Sans tenant ni corrélation.**
- `kernel_missions` (gouverné) : `tenantId`, `principalId`, `correlationId`, `contractVersion`,
  `state` (`queued|running|completed|failed|cancelled`), `idempotencyKey` (unique/tenant),
  `result` jsonb, `error` jsonb. Journal `kernel_mission_events` append-only.
- **Elles ne sont pas reliées** (aucune FK ni synchronisation). Deux sources de vérité
  parallèles et disjointes. **Aucune synchronisation bidirectionnelle implicite.**

## 7. Contrats Phase 3 revérifiés (et non supposés sûrs)

- Exécution relue dans `execution.ts` : validation pré-dispatch (outil/permission/args) **avant**
  la mise à `running` ; terminal via CAS ; conflit de terminal concurrent **non écrasé** ;
  erreurs publiques via `toPublicError` (pas de fuite d'interne). **Code conforme au contrat.**
- `tools.ts` : `root` **non contrôlé par l'appelant** ; refus chemin absolu + traversée ;
  outils `real`/`readOnly`. **Conforme.**
- La sécurité des routes n'est **pas** présumée acquise : elle a été **revérifiée en direct**
  (Campagne B exécution, §8) plutôt que supposée.

## 8. Commandes réellement exécutées (rejouées dans CETTE session)

| Commande | Résultat |
|---|---|
| `node node_modules/typescript/bin/tsc --noEmit -p tsconfig.json` | **exit 0** |
| `node node_modules/vitest/vitest.mjs run` (`npm test`) | **85 tests / 10 fichiers passés** (dont 17 exécution) |
| `node node_modules/next/dist/bin/next build` (`npm run build`) | **Compiled successfully** — 8 routes runtime dont `[id]/execute` (1 warning préexistant `/api/dwwm`) |
| `tsx scripts/seed-kernel.ts` (`npm run seed:kernel`) | OK — jetons régénérés, scopes reconciliés (ajout `tool:execute`) |
| `node scripts/campagne-b-execute.mjs` (serveur réel + Neon) | **23 PASS / 0 FAIL** |
| `node scripts/campagne-b.mjs` (non-régression P1/P2) | **27 PASS / 0 FAIL** |
| `curl.exe /api/runtime/health` | **200** |

Scripts réels du dépôt (inspectés dans `package.json`, non inventés) : `dev`, `build`,
`test`, `seed:kernel`, `migrate` (anomalie connue, cf. rapport Phase 2), `e2e`, `verify:pgvector`.

## 9. Écarts rapports ↔ dépôt

- **Aucun écart matériel** constaté : les affirmations P1–P3 (tables, routes, contrats,
  exécution réelle, campagnes) sont **confirmées** par re-jeu dans cet environnement.
- Précision utile : les nombres (85, 23, 27) ont été **rejoués ici**, pas cités par héritage.
- Warning `/api/dwwm` au build : **préexistant, hors périmètre Phase 4** → signalé, non corrigé (§A.9).
- `useAria.ts`/`aria.bat` : supprimés au profit des homologues KelyOS — attendu (renommage).

## 10. Risques

**Bloquants pour le branchement du cockpit (§B) :**
1. **Aucune session navigateur / aucune identité réelle.** Relier l'UI au kernel exige une
   frontière serveur qui délivre une session **sans exposer `KELYOS_RUNTIME_SECRET` ni un
   bearer permanent au navigateur** (règles §2.6, §6). → **Décision d'architecture requise.**
2. **Ne pas confondre principal de démo et utilisateur.** Le principal `demo-operator` ne
   doit pas devenir l'identité implicite de tous (§2.7, interdiction explicite).
3. **Deux modèles de missions disjoints** (`missions` vs `kernel_missions`) : la source de
   vérité de l'exécution gouvernée doit être déclarée ; pas de synchronisation silencieuse.

**Non bloquants (documentés, traitables hors décision) :**
- Routes legacy non authentifiées (hors périmètre immédiat ; à ne pas étendre).
- Affichage cockpit actuel = client/localStorage + plan déterministe ; tout branchement doit
  préserver le rendu (§2.4) et distinguer synthétique vs réel.

## 11. Statuts de capacités (issue de l'audit)

| Capacité | Statut |
|---|---|
| Operator Core + persistance gouvernée | **PROVEN** (re-jeu) |
| Moteur d'exécution réel (outils locaux) | **PROVEN** (Campagne B 23/23) |
| Sécurité/isolation des routes gouvernées | **PROVEN** (401/403/404/409/400 + zéro fuite) |
| Session navigateur pour le cockpit | **MISSING** |
| Identité utilisateur réelle | **MISSING** |
| Branchement cockpit → kernel | **MISSING** (volontaire, attend la décision §B) |
| Cohérence `missions` ↔ `kernel_missions` | **NOT_PROVEN** (aucune relation définie) |

**Aucune modification fonctionnelle n'a été apportée.** La suite (Étape C) est conditionnée
à l'approbation explicite de la décision d'identité/session présentée dans
`KELYOS_PHASE_4_DECISION.md`.

---

## 9. Réconciliation Étape 0 (Phase 4C–E — après approbation explicite)

Revérifié sur le dépôt réel (`main` @ `c200b43`, 100 modifs non commitées **préservées**, aucun
reset/clean/commit). Faits **directement vérifiés en lisant le code** (non rapportés) :

- **`resolveAuth(authorization, store)`** (`auth.ts`) consomme la **valeur texte** de l'en-tête et
  ne dépend d'aucun transport : un BFF **serveur** peut reconstruire `Bearer ${cookie}` et le
  passer inchangé. Expiré/révoqué/inconnu → 401, secret/store absent → 503. **Réutilisable tel
  quel ; pas de second système d'identité.**
- **`KernelStore`** (`store.ts`) est un port **en lecture seule** (`findSessionByTokenHash`,
  `findPrincipal`, `findTenant`, `listDemoTenants`) : **aucune** méthode d'émission/révocation.
  → Un **adaptateur d'écriture étroit** serveur-only est requis, sur `kernel_sessions` **existant**
  (aucune table ajoutée). `generateToken()`/`hashToken()` (`token.ts`) existent et sont réutilisables.
- **`runGuarded(ctx, fn)`** + `baseContext(req)` (`http.ts`) : le contexte d'authentification est
  résolu **dans** le `fn` (échec → enveloppe corrélée). Modèle des routes gouvernées confirmé
  (`missions/route.ts`, `[id]/route.ts`, `[id]/execute/route.ts`).
- **`executeMission(deps)`** (`execution.ts`) : `{store, registry, auth, correlationId, missionId,
  input:{tool,args}, root:process.cwd(), signal}` — `root` et `signal` **fournis par le serveur**,
  jamais par l'appelant. `operator.ts` : `createMission`/`getMission`/`listMissions`/`getMissionHistory`
  tenant-scopés + CAS.
- **Schéma** (`db/schema.ts`) : `kernel_sessions{id,principalId,tenantId,tokenHash(64,unique),
  createdAt,expiresAt?,revokedAt?}` ; `kernel_principals{id,tenantId,label,kind,scopes[]}` ;
  `kernel_tenants{slug unique,isDemo}`. `kernel_missions.result jsonb` + `kernel_mission_events`
  append-only → **persistance sans migration**.
- **Contrats** (`contracts.ts`) : `MissionCreateSchema{request,idempotencyKey?}` et
  `MissionExecuteSchema{tool,args?}` sont des `z.object` → **champs inconnus supprimés** ; le client
  **ne peut pas** injecter `principalId`/`tenantId`/`scopes`.
- **Cockpit** (`useKelyos.ts`) : `runMission()` **entièrement client** (nanoid, `planMission`,
  `simulateOutput`/`think`, `localStorage` via `persist`). `Mission.engine` admet déjà `"real"`. Point
  d'extension propre : **action distincte** `runGovernedMission()`, simulation **conservée**.
- **Scripts réels** (`package.json`) : `test`=vitest run, `build`=next build, `dev`=next dev,
  `seed:kernel`=tsx scripts/seed-kernel.ts. Typecheck via `tsc --noEmit` (aucun script dédié).
- **Binding** : `scripts/launch.ts` → `next dev -p PORT` **sans `-H`** → loopback uniquement en dev.

**Écarts vs rapports antérieurs :** aucun matériel. **Risques d'implémentation identifiés :**
surface d'écriture `kernel_sessions` (→ fail-closed + tests) ; `__Host-` invalide en HTTP local
(→ nom simple + `Secure` seulement si HTTPS/prod) ; émission = **privilèges démo bornés**, non une
authentification (→ `demoEnabled` off/production-refusé + origine + TTL). **Contrôle de référence
rejoué :** `tsc` exit 0 ; suite 85/85 ; build OK ; Campagne B execute 23/23 ; Campagne B P2 27/27
(état du début de session, à re-confirmer après les changements de cette phase).
