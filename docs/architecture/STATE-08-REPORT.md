# STATE-08 — PREMIÈRE SURFACE PRODUIT / AGENCY COCKPIT

**Rôle :** Architecte Produit Principal + Ingénieur Full-Stack (frontend minime) + Ingénieur de Vérification
**Statut :** `COMPLETE` — **Verdict : `A`**
**Périmètre :** Transformer les capacités **déjà prouvées** (CRM STATE-07 · PROJECT F41 · DOCUMENT F50) en **une seule surface utilisable par un opérateur**, branchée sur le **vrai backend**. Frontend **vanilla uniquement** (HTML/CSS/ES modules — aucun framework). `AUTHORITIES_ADDED=0` · `CONTRACTS_ADDED=0` · `EVENT_TYPES_ADDED=0` · pas de `UniversalVerticalManager`.

---

## 0. Franchise méthodologique (règle absolue)

Aucun succès simulé. Chaque donnée affichée par le cockpit est **relue depuis une vraie réponse HTTP** du backend governé. Il n'existe **aucun** `isAuthenticated=true` codé, **aucun** utilisateur en dur dans le frontend, **aucun** contournement de `docGuard`, **aucun** endpoint spécial non authentifié. PostgreSQL reste `ENVIRONMENT-BLOCKED` : le cockpit tourne sur le **runtime mémoire** et **ne revendique aucune durabilité**. La démonstration (§9) est exécutée pour de vrai (HTTP + navigateur headless) ; ses `PASS` proviennent de l'exécution réelle des autorités réutilisées.

---

## 1. Sortie de STATE-07 → STATE-08

STATE-07 a livré **une** capacité métier (CRM) prouvée mais **sans interface opérateur**. STATE-08 ne rouvre **pas** la boucle d'audit : elle **productise** l'existant en une surface unique, réellement pilotable, connectée aux routes réelles — exactement la priorité §15/§17 indiquée en fin de STATE-07 (« première surface produit »). Le cockpit n'ajoute **aucune** capacité métier nouvelle ; il **expose** l'existant.

---

## 2. Inventaire du runtime (préalable obligatoire)

Avant tout code, l'inspection a confirmé que chaque briques nécessaire **existe déjà** :

- **Surface statique existante** : `/operator` (F43) est déjà servi en vanilla depuis une **allowlist d'exact-path** (`HUD_ASSETS`/`HUD_MIME`) via `readFile(new URL('../public/${asset}', import.meta.url))` — **aucune** arborescence de dossiers, **aucune** traversée. Le cockpit suit strictement ce précédent.
- **Identité bord (STATE-05)** : `POST /api/auth/token` émet un bearer **seulement** après une vérification scrypt constante (`verifyCredential`) + signature HMAC (`signToken`). `docGuard(req, declaredTenantId, requiredScope)` dérive le `TenantContext` **de l'identité vérifiée**, est **inerte** (`identity:null`) quand l'auth est OFF, et rejette `TENANT_MISMATCH` (403) / `SCOPE_DENIED` (403) / `AUTH_REQUIRED`/`AUTH_INVALID` (401). **Aucune** nouvelle autorité d'identité.
- **Routes CRM (STATE-07)** : entièrement scopées `crm:read`/`crm:write`, machine `NEW→QUALIFIED→OPPORTUNITY→CLIENT` (conversion **gated par approbation**), `leadId`/`contractRef` content-addressed, `ExecutionProof` dérivée par l'unique porte.
- **Routes PROJECT/DOCUMENT** : consultation **par id** tenant-gated (`GET /api/projects/:id` — `tenantId` **déclaré** en query, pas docGuard ; `GET /api/documents/:id` — scope `document:read`). Pas de création de nouvelle fonctionnalité ici.
- **Modèle en lecture HUD (`/api/hud`)** : projetait déjà `crm`/`erp`/`voice`/… mais **pas** `project`/`document`/`knowledge`/`agents`/`postgres` — comblé en §5 avec la taxonomie **fermée** existante.

---

## 3. Authentification réelle (pilotée par l'environnement, backend uniquement)

`services/api/src/server.ts`, point d'entrée `isMain` :
- Import de `hashCredential` depuis `./identity.js` (le **même** hachage scrypt que le runtime vérifie).
- Nouveau helper `buildBootAuthFromEnv(env)` : quand `KELYOS_AUTH_SECRET` est absent → retourne `null` (démarrage **identique**, auth OFF). Quand il est présent → parse `KELYOS_AUTH_USERS` (tableau JSON `{tenantId, actorId, password, scopes[]}`) en `{tenantId, actorId, passwordHash: hashCredential(password), scopes}` et démarre `startService(port, { auth: { secret, users } })`.
- **Fail-closed** : secret présent mais users absents/vide/JSON malformé ⇒ **leve** ; le `catch` de l'entrée log `{ok:false,error:"AUTH_MISCONFIGURED"}` et pose `process.exitCode=1`. On ne démarre **jamais** un serveur d'authentification avec un secret en dur ou zéro principal.
- **Aucun** littéral de mot de passe / secret introduit dans le code. Exemple **non-secret** de la forme des variables : `scripts/cockpit-auth-env.example.json` (placeholders uniquement).
- Quand l'edge est OFF, le cockpit fonctionne en **mode tenant déclaré** exactement comme `/operator` (détection du `404` de `/api/auth/token`).

---

## 4. Surface statique du cockpit (vanilla, servie par allowlist)

Enregistrée dans `HUD_ASSETS` + `HUD_MIME` (**exact-path uniquement**, aucune balayade de répertoire) : `/cockpit`→`cockpit.html`, `/hud/cockpit.css`, `/hud/cockpit.js`, `/hud/cockpit-view-model.js`. Nouveaux fichiers sous `services/api/public/` :

- **`cockpit.html`** — coquille : en-tête de navigation (Dashboard | CRM | Projects | Documents), panneau de **connexion réel** (tenant / acteur / mot de passe), ligne d'état vivante (texte + pastille + persistance — **jamais** la couleur seule), note d'honnêteté de persistance, conteneurs de sections, et note de pied « backend is the sole authority · memory ≠ durable · no simulated proof ». Réutilise les jetons `design-system.css`.
- **`cockpit-view-model.js`** — module **pur, testable sans DOM** (miroir de `project-operator.js`) : modèles de vue session/tableau de bord, **réflexion** des transitions légales CRM (`NEW→QUALIFIED→OPPORTUNITY` ; tout non-terminal `→LOST` ; `CLIENT` **uniquement** via convert — miroir de `isLegalAdvance`/`convertLead`), et mapping **HTTP→état UI** (loading/success/empty/validation 400/unauthorized 401/forbidden 403/notfound 404/conflict 409/422/server 500). Il **réflète** les règles du backend, n'en **inventé** aucune.
- **`cockpit.js`** — contrôleur DOM mince + pilote de requêtes (**sain pour XSS** : tout texte dynamique via `textContent`, tous les liens via `setAttribute`) :
  - Connexion : `POST /api/auth/token` → bearer gardé **en mémoire de module uniquement** (jamais DOM / localStorage / logs) ; sur `404` (auth OFF) → repli en mode tenant déclaré.
  - Tableau de bord : `GET /api/hud`, rend les lignes de capacités avec les **vrais** labels de la taxonomie.
  - Pipeline CRM : `GET /api/crm/pipeline` ; rendu des étapes depuis les vraies valeurs `stage`.
  - Création : `POST /api/crm/leads` (`company`, `email`, `source` — le vrai `LeadCreateInput`), puis relecture du `view.leadId` renvoyé et rafraîchissement du pipeline. **Aucune** donnée mock.
  - Avancement : boutons proposés **uniquement** pour les transitions légales depuis le `stage` courant ; `POST /api/crm/leads/:id/advance` avec `owner` (QUALIFIED) ou `value`+`currency` (OPPORTUNITY) ; options illégales masquées (le backend reste **seule autorité**).
  - Conversion / approbation : à `OPPORTUNITY` affiche le vrai `conversionApprovalId` `PENDING` ; approve/deny via `POST /api/crm/leads/:id/convert {decision}` ; affiche la `view` renvoyée + la vraie `proof` (`finalized`, `tenantId`, `contractRef`). **Jamais** de conversion côté client ; `ApprovalStore`/`ToolPlaneOperator`/`ExecutionProof` restent dans le backend.
  - Détail lead : `GET /api/crm/leads/:id` — n'affiche que les champs présents dans `CrmView`.
  - Projects/Documents : consultation par id via `GET /api/projects/:id` (`tenantId` déclaré) et `GET /api/documents/:id` (`document:read`) ; montre la vraie vue + preuve renvoyées ; **aucun** nouveau stockage, **aucun** contournement de `DataStorePort`.
  - Tout non-2xx affiche un message lisible ; une erreur backend n'est **jamais** rendue comme un succès.

---

## 5. Projection du tableau de bord (aucune nouvelle autorité)

Extension de `hudSnapshot().capabilities` avec des lignes de **classification honnête**, dans la `HUD_STATE_TAXONOMY` **fermée** :

| id | label | state | source |
|---|---|---|---|
| `project` | PROJECT (F41) | `RUNTIME-PROVEN` | project-vertical + DataStorePort + ExecutionProof |
| `document` | DOCUMENT (F50) | `RUNTIME-PROVEN` | document-vertical + DataStorePort + ExecutionProof |
| `knowledge` | Knowledge / RAG | `CONTRACT-ONLY` | contracts (no runtime consumer) |
| `postgres` | PostgreSQL durability | `BLOCKED` | `ENVIRONMENT-BLOCKED - cockpit runs on the ${data.backend} runtime; durable-on-demand NOT claimed` |
| `agents` | Agents | `NOT_IMPLEMENTED` | none (out of STATE-08 scope) |

Les lignes existantes (`crm`, `erp`, `data`, `voice`, …) sont **inchangées**. Vérifié contre `tests/e2e/foundation-36-hud.test.mjs` et `tests/unit/foundation-36-state.test.mjs` : le test E04 **lit le `/api/hud` réel** et sélectionne par `id` ; l'ajout de lignes vraies ne **fait pas** passer de `NOT_IMPLEMENTED` à un état supérieur et n'affaiblit **aucune** assertion de taxonomie. `foundation-36-state.test.mjs` (projection pure, snapshot synthétique) est **inchangé**.

---

## 6. Architecture — aucune nouvelle autorité (§ respectés)

```
cockpit (vanilla, présentation)  --HTTP-->  server.ts (routes existantes, docGuard, /api/auth/token)
   GET /api/hud            -> projection READ-MODEL (aucune autorité)
   POST /api/crm/*         -> crm-vertical -> RunRegistry / ApprovalStore / ToolPlaneOperator
                              -> DataStorePort -> deriveExecutionProof
   GET /api/projects/:id   -> project-vertical (consultation)
   GET /api/documents/:id  -> document-vertical (consultation)
```

Interdits respectés : **pas** de framework (vanilla), **pas** de `UniversalVerticalManager`, **pas** de seconde autorité, **pas** de nouveau contrat IR, **pas** de nouveau type d'événement, **pas** de nouvelle garde. Le cockpit est **présentation/orchestration uniquement** ; le backend reste la **seule** autorité. `AUTHORITIES_ADDED=0` · `CONTRACTS_ADDED=0` · `EVENT_TYPES_ADDED=0`.

---

## 7. Tests (proportionnés au produit réellement construit)

### 7.1 Unitaire — `tests/unit/state08-cockpit-view-model.test.mjs` (15 / 15 PASS)
Légalité des transitions reflétant le backend, mapping HTTP→état UI, projection du tableau de bord depuis un snapshot HUD synthétique, notes de persistance, invariants « ne rien fabriquer » (view-model sans DOM).

### 7.2 Intégration HTTP — `tests/integration/state08-cockpit-http.test.mjs` (8 / 8 PASS)
Démarre le **vrai** serveur derrière l'identité bord **ON** (`startService(0, { auth: { secret, users } })`, principes `writerA`/`viewerA`/`writerB`) et l'edge **OFF** :
- C0 `GET /cockpit` sert du HTML depuis l'allowlist ; chemins `/hud/..` non-listés → 404 (pas de traversée) ;
- C1 pipeline sans bearer → 401 `AUTH_REQUIRED`, token forgé → 401 `AUTH_INVALID` ;
- C2 scénario complet piloté jusqu'à `CLIENT` + `ExecutionProof` réelle (`finalized:true`, `tenantId` lié, `contractRef`) ;
- C3 token en lecture seule qui écrit → 403 `SCOPE_DENIED` (mais lit) ;
- C4 spoofing de tenant → 403 `TENANT_MISMATCH` ;
- C5 consultation PROJECT/DOCUMENT réutilise les routes governées (lecture d'un document absent → 404 honnête) ;
- O1/O2 repli auth OFF (mode tenant déclaré, `/api/auth/token` inert 404) + lignes HUD honnêtes dans la taxonomie fermée ; réponses **sans secret**.

### 7.3 Navigateur E2E — `tests/e2e/state08-cockpit-browser.test.mjs` (3 / 3 PASS)
Playwright sur Edge système headless (réutilise le motif de `foundation-46-browser.test.mjs`) : charge `/cockpit`, se connecte, navigue Dashboard→CRM, crée un lead, le voit dans le pipeline, l'avance et **pousse l'approbation de conversion jusqu'à `CLIENT` avec une preuve visible**, en **assertionnant sur le vrai texte rendu** (aucun fixture).

### 7.4 Non-régression
`tsc -b` → **exit 0**. Suite complète `node --test` → **1377 tests / 1325 pass / 0 fail / 52 skipped** (référence STATE-07 : 1351 / 1299 / 0 / 52 → **+26 tests, +26 passants**). Les suites PostgreSQL restent `skipped` comme dans STATE-07. **Aucun** test existant affaibli pour obtenir le vert.

---

## 8. Démonstration réelle (HTTP + navigateur) — PASS

- **HTTP** — `scripts/cockpit-demo.mjs` (non-secret, jetable) démarre le **vrai** serveur avec l'auth **ON pilotée par environnement** et conduit un scénario CRM complet par `fetch` : **15/15 checks PASS** — le shell HTML est servi ; le login **rejette** un mauvais identifiant (401 `CREDENTIAL_INVALID`) puis **émet un vrai bearer** ; pipeline sans bearer → 401 ; création → 201 (`lead_…`) ; `NEW→QUALIFIED→OPPORTUNITY` ; `convert APPROVED → CLIENT` avec **`ExecutionProof` réelle** (`finalized:true`, `contract_…`) ; relecture `CLIENT` ; spoofing de tenant → 403 `TENANT_MISMATCH` ; lignes HUD honnêtes (`project`/`document` = `RUNTIME-PROVEN`, `postgres` = `BLOCKED`, `agents` = `NOT_IMPLEMENTED`).
- **Navigateur** — les 3 tests E2E du §7.3 passent (connexion, parcours complet jusqu'à `CLIENT` + preuve visible, erreur 404 honnête).

Chaque état affiché provient d'une réponse HTTP réelle ; rien n'est pré-calculé ni simulé.

---

## 9. Avant / Après & NET_* 

| Mesure | AVANT (fin STATE-07) | APRÈS (STATE-08) | NET |
|---|---|---|---|
| `tsc -b` | exit 0 | exit 0 | — |
| tests suite | 1351 | 1377 | **+26** |
| passés | 1299 | 1325 | **+26** |
| échoués | 0 | 0 | **0** |
| ignorés | 52 | 52 | **0** |
| surface produit opérateur | 0 (routes seules) | 1 (Agency Cockpit) | **+1** |
| endpoints **nouvelles** | — | 0 | **0** (le cockpit consomme l'existant) |

`NET_NEW_PRODUCT_SURFACE=1` · `NET_NEW_TESTS=26` · `NET_NEW_ENDPOINTS=0` · `NET_NEW_AUTHORITIES=0` · `NET_NEW_EVENT_TYPES=0` · `NET_NEW_CONTRACTS=0` · `NET_NEW_GUARDS=0` · `NET_NEW_REGRESSIONS=0` ·
`NET_NEW_RUNTIME_BEHAVIOR` = le CRM/PROJECT/DOCUMENT **déjà prouvés** deviennent **pilotables par un opérateur** via une surface vanilla authentifiée par l'identité bord réelle, avec projection honnête de l'état système dans le HUD — sans aucune nouvelle autorité.

---

## 10. Matrice de vision

| Capacité | AVANT | APRÈS | Note |
|---|---|---|---|
| Surface opérateur (cockpit) | absente | **présente** (vanilla, branchée backend réel) | présentation uniquement, aucune autorité |
| Authentification bord réelle | PROVEN (routes) | PROVEN + **utilisable** (écran de login) | pilotée par env, fail-closed |
| Pipeline CRM | RUNTIME-PROVEN | RUNTIME-PROVEN (désormais pilotable UI) | inchangé côté autorité |
| PROJECT / DOCUMENT | RUNTIME-PROVEN | RUNTIME-PROVEN + **consultables** UI | `RUNTIME-PROVEN` ajouté au HUD |
| Connaissance / RAG | (non projeté) | CONTRACT-ONLY | honest |
| Agents | (non projeté) | NOT_IMPLEMENTED | honest |
| PostgreSQL | ENVIRONMENT-BLOCKED | ENVIRONMENT-BLOCKED (`BLOCKED` au HUD) | durabilité **non** revendue |

---

## 11. Scans d'intégrité

- **mock / fake data** : CLEAN — le cockpit ne contient **aucune** donnée de démo ; tout est relu du backend.
- **fake auth** : CLEAN — aucun `isAuthenticated` en dur, aucun token/user en dur dans le frontend ; login = `/api/auth/token` réel (scrypt + HMAC) ou repli déclaré explicite.
- **fakeState** : CLEAN — les lignes HUD sont adossées à l'état réel ; PG reste `BLOCKED` ; `agents`/`knowledge` restent honnêtes.
- **secret** : CLEAN — aucun secret/mot de passe en dur dans le code ni dans l'exemple (`*.example.json` placeholders) ; les réponses restent sans secret ; le bearer de session vit **en mémoire uniquement**.
- **XSS** : tout rendu dynamique passe par `textContent` / `setAttribute`.

---

## 12. Git

Racine vNext **non-dépôt git** → `COMMIT = NON CRÉÉ`.

---

## 13. Livrables

- `services/api/src/server.ts` (édité : import `hashCredential` ; `buildBootAuthFromEnv` + boot `isMain` fail-closed ; enregistrement assets `HUD_ASSETS`/`HUD_MIME` ; lignes HUD `project`/`document`/`knowledge`/`postgres`/`agents`).
- `services/api/public/cockpit.html` · `cockpit.css` · `cockpit.js` · `cockpit-view-model.js` (nouveaux).
- `tests/unit/state08-cockpit-view-model.test.mjs` · `tests/integration/state08-cockpit-http.test.mjs` · `tests/e2e/state08-cockpit-browser.test.mjs` (nouveaux).
- `scripts/cockpit-auth-env.example.json` (exemple **non-secret**) · `scripts/cockpit-demo.mjs` (démonstration HTTP réelle).
- `docs/architecture/STATE-08-REPORT.md` · `docs/architecture/kelyos_vnext_state_08.json`.

---

## 14. Limitations connues

- Persistance = **mémoire uniquement** (PostgreSQL `ENVIRONMENT-BLOCKED`) ; le cockpit l'affiche honnêtement et ne revendique aucune durabilité.
- PROJECT/DOCUMENT exposés en **consultation par id** uniquement (aucune création/listing dans le cockpit) — choix délibéré anti-élargissement d'autorité.
- En mode edge **OFF** (défaut sans env provisioning), le cockpit fonctionne en **tenant déclaré** comme `/operator` ; le login réel nécessite `KELYOS_AUTH_SECRET` + `KELYOS_AUTH_USERS`.

---

## 15. BLOC FINAL OBLIGATOIRE

```
STATE-08
STATUS                 = COMPLETE
VERDICT                = A
CODE_CHANGE            = NONZERO (surface produit + câblage auth HUD + 3 fichiers de tests + demo)
PRODUCT_SURFACE        = Agency Cockpit (vanilla) — Dashboard / CRM / Projects / Documents
ROUTES_USED            = /api/auth/token · /api/crm/leads · /api/crm/leads/:id/advance · /api/crm/leads/:id/convert
                         /api/crm/pipeline · /api/crm/leads/:id · /api/projects/:id · /api/documents/:id · /api/hud
CAPABILITIES_EXPOSED   = CRM (create/advance/convert with real approval + proof) · PROJECT (consult) ·
                         DOCUMENT (consult) · SYSTEM STATUS (HUD read model)
AUTHENTICATION         = REAL, env-driven (KELYOS_AUTH_SECRET + KELYOS_AUTH_USERS), fail-closed;
                         bearer held in memory only; declared-tenant fallback when edge OFF
DEMONSTRATION          = PASS (HTTP scripts/cockpit-demo.mjs 15/15 + browser e2e 3/3)
TESTS                  = 26 new (15 unit + 8 integration + 3 browser) — all pass
SUITE_BEFORE           = 1351 tests / 1299 pass / 0 fail / 52 skipped
SUITE_AFTER            = 1377 tests / 1325 pass / 0 fail / 52 skipped
TSC                    = exit 0
REGRESSION             = NONE (no existing test weakened)
POSTGRESQL             = ENVIRONMENT-BLOCKED (cockpit runs on the memory runtime; durability NOT claimed)
SECURITY               = CLEAN (no fake login, no hardcoded principal, no docGuard bypass, XSS-safe render, secret-free)
AUTHORITIES_ADDED      = 0
CONTRACTS_ADDED        = 0
EVENT_TYPES_ADDED      = 0
GUARDS_ADDED           = 0
UNIVERSAL_MGR          = NOT created
NET_PROGRESS           = les capacités CRM/PROJECT/DOCUMENT déjà prouvées sont réunies en UNE surface
                         opérateur unique, réellement branchée sur le backend et authentifiée par l'identité
                         bord existante — premier produit pilotable, sans aucune nouvelle autorité.
NEXT_RECOMMENDATION    = (audit non relancé) provisionner un PostgreSQL légitime pour la durabilité réelle,
                         puis étendre la surface SEULEMENT sur décision humaine.
STOP                   = true
NEXT_PHASE             = NOT_STARTED (aucun STATE-09, aucune seconde capacité métier)
```

## 16/17. Anti-audit & STOP

Cette phase **n'est pas** un audit : elle livre une **surface produit réellement pilotable**, testée et démontrée (§8 satisfait). Conformément à la règle anti-boucle, **aucun** nouvel « état d'audit » n'est recommandé. Conformément à §17, **STOP** : aucun STATE-09, **aucune** seconde capacité métier, **aucun** AGENT/VOICE/FIGMA/RAG/ERP, **aucune** migration de framework, **aucun** contournement de `docGuard`, **aucun** provisioning PostgreSQL démarrés.

**Question finale — Le cockpit est-il une vraie surface produit utilisable, branchée sur le backend réel sans données ni authentification simulées ?** **OUI** — prouvé par la démonstration HTTP réelle (15/15, incluant login réel → CRM jusqu'à `CLIENT` avec `ExecutionProof` authentique) et les tests navigateur (3/3 rendus depuis de vraies réponses).
