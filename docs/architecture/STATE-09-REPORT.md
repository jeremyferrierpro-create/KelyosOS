# STATE-09 — CONSOLIDATION DE LA SURFACE PRODUIT & PURGE DES INTERFACES

**Rôle :** Architecte Produit Principal + Ingénieur Full-Stack (frontend vanilla) + Ingénieur de Vérification
**Statut :** `COMPLETE` — **Verdict : `A`** — **Question finale : `OUI`**
**Périmètre :** **Nettoyage forensique + consolidation frontend.** Les **quatre** surfaces vNext concurrentes de `services/api/public/` (servies depuis la même allowlist `HUD_ASSETS` et re-rendant toutes `/api/hud`) sont **unifiées en UNE surface canonique** — l'**AGENCY COCKPIT** de STATE-08 — servie à la **seule** route d'entrée `GET /`. Le « drive » PROJECT de l'opérateur F43 est **absorbé** dans le panneau Projects du cockpit, en **réutilisant** les routes `/api/projects*` **déjà existantes**. Les interfaces dupliquées / mortes / legacy sont **physiquement supprimées** (pas déplacées). `AUTHORITIES_ADDED=0` · `CONTRACTS_ADDED=0` · `EVENT_TYPES_ADDED=0` · `GUARDS_ADDED=0` · **aucune** nouvelle capacité · **aucun** framework · **aucun** `UniversalVerticalManager`. PostgreSQL reste `ENVIRONMENT-BLOCKED`.

---

## 0. Constat forensique (base des décisions)

Quatre surfaces vNext **en concurrence**, toutes logées dans l'allowlist d'exact-path `HUD_ASSETS`, toutes **multi-roles** :
- **`home.html`** — splash immersive F38, avec une tuile d'état **périmée** (« CRM/ERP NOT IMPLEMENTED ») **fausse** depuis que le CRM est `RUNTIME-PROVEN` (STATE-07) ;
- **`index.html`** — carte-système « control » F36/F37 ;
- **`operator.html`** — surface PROJECT F43 ;
- **`cockpit.html`** — app-shell de STATE-08, **la seule** surface réellement multi-capacités.

Vérification : les **34 gardes d'architecture** n'**épinglent aucune** de ces surfaces HTML (la garde `operator` référence `packages/tools/src/operator.ts`, **pas** `operator.html`). L'HTML `OS2/OS2/**` legacy est **en lecture seule** et **hors périmètre**. Décision : **le cockpit = canonique à `/`** ; le drive PROJECT de l'opérateur est **absorbé** dans le panneau Projects.

---

## 1. Surface canonique & route d'entrée unique

- `GET /` sert **`cockpit.html`** (app-shell canonique : **Dashboard | CRM | Projects | Documents | Settings**).
- `/cockpit` est **conservé** comme **alias** de `cockpit.html` (continuité du test STATE-08 C0) : **même fichier**, **pas** une seconde interface.
- Les anciennes routes primaires `/home`, `/operator`, `/control`, `/hud`, `/hud/` ne sont **plus mappées** → **`404`** (aucune entrée concurrente). Comportement **déterministe**, cohérent avec le mécanisme d'allowlist d'exact-path existant (**aucune** machinerie de redirection n'existe, **aucune** n'est ajoutée).

---

## 2. `services/api/src/server.ts` — remap `HUD_ASSETS` / `HUD_MIME`

- `"/": "home.html"` → **`"/": "cockpit.html"`**.
- **Retraits des mappings** : `/home`, `/home/`, `/hud/home.html`, `/hud/home.css`, `/hud/home.js` ; `/hud`, `/hud/`, `/hud/index.html`, `/control`, `/control/`, `/hud/hud.css`, `/hud/hud.js`, `/hud/state.js` ; `/operator`, `/operator/`, `/hud/operator.html`, `/hud/operator.css`, `/hud/operator.js`, `/hud/project-operator.js`.
- **Conservés** : `/`, `/cockpit`, `/cockpit/`, `/hud/cockpit.html`, `/hud/cockpit.css`, `/hud/cockpit.js`, `/hud/cockpit-view-model.js`, `/hud/design-system.css`.
- `HUD_MIME` : retirés `index.html` / `home.*` / `hud.*` / `state.js` / `operator.*` / `project-operator.js` ; conservés `cockpit.*` + `design-system.css`.
- Le commentaire FOUNDATION-38 au-dessus de `HUD_ASSETS` est **réécrit** en formulation STATE-09 « canonical cockpit ».
- **Inchangés** : le read-model `/api/hud`, **toutes** les routes `/api/*`, et `hudSnapshot()` (la surface de contrôle et le cockpit consommaient le **même** endpoint ; l'endpoint **survit**).

---

## 3. Absorption du drive PROJECT dans le panneau Projects du cockpit

Réutilisation **exacte** des routes `/api/projects` **déjà** pilotées par `operator.js` (**aucune** nouvelle autorité/endpoint).

- **`cockpit.html`** — au-dessus du formulaire de consultation par id, un drive **« New PROJECT »** : textarea `requirement` (`#requirement`), Submit (`#ask-submit`, dans `#ask-form`), bouton **opt-in** « Propose with local AI (governed) » (`#ai-submit` → `/api/projects/propose`), détail de la proposition (`#proposal-region` / `#proposal-dl`), boutons de décision Approve/Reject (`#approve` / `#reject` → `ApprovalStore` du backend), liens d'artefact (Markdown / HTML / run-events, `#artifact-links`) + corps Markdown (`<pre id="artifact-md">`), et **région de preuve** (`#proj-proof-region` / `#proj-proof-dl`). Consultation par id conservée pour un projet existant. Tenant/acteur proviennent de la **session** du cockpit (connexion), cohérent avec le reste de la coquille.
- **`cockpit.js`** — portage de `submitProject`, `submitProjectWithAI`, `decideProject`, du chargement Markdown de l'artefact et d'une lecture de contexte `/api/tools` (miroir de `operator.js`), via `api()` + `authHeaders()` — **fonctionne** avec un bearer (auth ON) **et** en repli tenant déclaré (auth OFF). **Tout** texte dynamique via `textContent`, **tous** liens via `setAttribute` (**sain pour XSS**, comme le contrôleur existant). La preuve PROJECT utilise `#proj-proof-region` / `#proj-proof-dl` pour **éviter toute collision** avec la région de preuve CRM (`#proof-region`).
- **`cockpit-view-model.js`** — **intégration** des helpers ** purs ** actuellement dans `project-operator.js` : `PHASE_LABEL`, `derivePhase`, `canDecide`, `buildProposalViewModel`, `buildArtifactLinks` (réutilisant le `buildProofViewModel` **existant** du cockpit). Module **sans DOM** conservé.
- **`cockpit.css`** — styles des nouvelles sections du drive + du panneau Settings (réutilisation des jetons `design-system.css`).
- **Inchangés** depuis STATE-08 : CRM, consultation Documents, Dashboard, authentification.

Un panneau **Settings/System** (`#settings-view`, boutons `data-view="settings"`) **absorbe** le rôle « honnête d'état système » que jouaient `home`/`index` : identité, système (backend mémoire, persistance **non durable**, PostgreSQL `BLOCKED`), et capacités (mêmes lignes que le HUD).

---

## 4. Suppression physique (vérifiée morte / dupliquée / legacy après remap)

**11 fichiers supprimés** de `services/api/public/` : `home.html`, `home.css`, `home.js`, `index.html`, `hud.css`, `hud.js`, `state.js`, `operator.html`, `operator.css`, `operator.js`, `project-operator.js`.
**Conservés (surface active = 5 fichiers)** : `cockpit.html`, `cockpit.css`, `cockpit.js`, `cockpit-view-model.js`, `design-system.css`.
Avant suppression, grep de l'arbre survivant : `state.js` n'est **importé que** par `hud.js` (tous deux supprimés) ; `design-system.css` est **référencé par** `cockpit.html` (conservé). **Aucune** relocalisation vers `legacy/` / `archive/` — purge **réelle**.

---

## 5. Migration des tests (re-pointage vers le canonique ; retraite de ce qui est vraiment supprimé)

- **`tests/e2e/foundation-36-hud.test.mjs`** : E01–E06 (`/api/hud` JSON, états honnêtes) **inchangés**. E07 (_was `/hud/` → index.html_) **réécrit** pour affirmer que `/` sert le cockpit et que les assets canoniques résolvent ; vérifications de traversée **conservées**.
- **`tests/e2e/foundation-37-hud.test.mjs`** : E01 (`design-system.css`), E03/E04 (honnêteté `/api/hud`), E05 (traversée) **conservés**. E02 **réécrit** : le cockpit à `/` lie `design-system.css` **avant** `cockpit.css` (couche de jetons d'abord).
- **`tests/e2e/foundation-38-home.test.mjs`** : **supprimé** (son sujet `home.html` est retiré) ; ses assertions encore valides (`/api/hud` honnête + traversée + no-OS2/no-remote) sont **reprises** dans le test d'intégration STATE-09.
- **`tests/e2e/foundation-43-operator.test.mjs`** : le `describe` **F43-F** (flux backend `/api/projects` via HTTP — **prouve le flow, indépendant de la page**) et les checks traversée/XSS ciblant `project-vertical` sont **conservés** ; le `describe` **F43-E** (service des assets `/operator` + audit statique de `operator.js`/`project-operator.js`) est **supprimé** (fichiers retirés) ; l'import `readFileSync` devenu inutile est retiré. Les assertions équivalentes réapparaissent ciblant le contrôleur du cockpit.
- **`tests/e2e/foundation-44-browser.test.mjs`, `foundation-45-browser.test.mjs`, `foundation-46-browser.test.mjs`** : `page.goto(base+"/operator")` **re-pointé** vers le flow canonique (`/` → connexion → nav Projects), en **préservant** la couverture propre à chacun — F44 approve→artefact→preuve + no-pageerror + responsive ; F45 opt-in governé `/api/projects/propose` ; F46 chemin de rejet / rendu. Sélecteurs mis à jour vers les ids du panneau Projects ; sélecteurs de preuve vers `#proj-proof-region` / `#proj-proof-dl`. F44 : titre BR01, rechargement BR13 (session mémoire-only → re-gate), BR14 (/operator `404`) retraite, BR15 en-tête `/Projects/`.
- **`tests/unit/foundation-38-home.test.mjs`, `tests/unit/foundation-36-state.test.mjs`** : **supprimés** (sujets `home` + `state.js` retirés).
- **`tests/unit/foundation-43.test.mjs`** : imports des modules ** purs ** re-pointés vers `cockpit-view-model.js` (`PROJECT_PHASES`, etc.) ; **mêmes invariants** (no-fabrication, dérivation de phase, liens d'artefact) ; assertions `ExecutionProof` adaptées au jeu de champs **partagé** du `buildProofViewModel` du cockpit (`Run`/`Tenant`/`Finalized`/`Tool`/`Execution`/`Status`).
- **`tests/unit/foundation-37-design.test.mjs`** : **réécrit** en audit statique jetons `design-system.css` + surface cockpit (toutes références `state.js` / `hud.css` / `index.html` / `hud.js` / `buildViewModel` / `visualState` retirées).
- **`tests/unit/foundation-48-reuse.test.mjs`** : R6 (lisait `project-operator.js` supprimé) re-pointé vers `cockpit-view-model.js` (`buildProofViewModel`). **7/7 PASS**.
- **`tests/unit/state08-cockpit-view-model.test.mjs`** et **`tests/integration/state08-cockpit-http.test.mjs`** (C0) restent **verts** (alias `/cockpit` conservé).

**Aucun** test existant n'a été **affaibli** pour obtenir le vert : seuls les tests dont la surface-sujet a été **réellement remplacée** sont re-pointés ou retirés, avec une **couverture équivalente préservée**.

---

## 6. Nouveaux tests STATE-09

- **`tests/integration/state09-surface-consolidation.test.mjs`** (**9 tests**) : `GET /` sert `cockpit.html` (`text/html`, référence `/hud/cockpit.js`, atteint projects + settings) ; `/home`, `/operator`, `/control`, `/hud`, `/hud/` → `404` ; assets retirés (`/hud/home.js`, `/hud/hud.js`, `/hud/state.js`, `/hud/operator.js`, `/hud/project-operator.js`, …) → `404` ; `/cockpit` alias `200` ; traversée → `404` ; `/hud/design-system.css` + `/hud/cockpit.*` → `200` ; `/api/hud` reste le read-model honnête (memoire `persistence.state=NOT_PROVEN`, `governor/crm/project/document=RUNTIME-PROVEN`, `voice=CONTRACT-ONLY`, `postgres=BLOCKED`, `agents/erp=NOT_IMPLEMENTED`, `activeRun=null`, **aucune** exécution active fabriquée). **Contrôle anti-duplication (§19)** : `readdirSync` de `services/api/public/` — fichiers supprimés **absents**, **seul** `cockpit.html` parmi les `*.html`, **aucun** fichier survivant ne référence un asset supprimé (`/hud/<x>`, `./<x>`, `"/<x>"`), `cockpit.css` consomme `var(--kelyos-…)` (>20), `cockpit.html` ne lie que des assets survivants (no-framework / no-remote / no-OS2).
- **`tests/e2e/state09-canonical-browser.test.mjs`** (**2 tests**, Playwright/Edge, réutilise le motif boot/launch STATE-08) : ouvrir `/`, se connecter (repli tenant déclaré), **Dashboard** (statuts réels dont `CRM RUNTIME-PROVEN`), **CRM** create→pipeline, **Projects** drive submit→approve→artefact+`ExecutionProof` (assertion sur texte réellement rendu : `Awaiting human validation`, `Cahier des charges`, `COMPLETED`), **Documents** consult (`404` honnête), **Settings/System** (`memory` / `not persistent`), retour Dashboard, et **`errors == []`** ; BR02 — `/operator`, `/home`, `/control`, `/hud/` → `404` (aucune entrée concurrente). Le `BLOCKED`-skip automatique n'intervient **que** si le binaire navigateur est **réellement** indisponible (documenté au §8).

---

## 7. Démonstration & non-régression

- **Navigateur** — `state09-canonical-browser.test.mjs` **2/2 PASS** (Edge/`msedge` **disponible** ; le run échouerait honnêtement si le binaire manquait — jamais un skip pour feindre le vert). Le flow **mono-surface** est **prouvé** dans le navigateur.
- **`tsc -b`** → **exit 0** (`dist/server.js` régénéré avec `"/": "cockpit.html"`).
- **Suite complète** `node --test --test-concurrency=1` (fichiers énumérés via `Get-ChildItem -Recurse tests -Filter *.test.mjs`) → **1359 tests / 1307 pass / 0 fail / 52 skipped**. Référence STATE-08 : **1377 / 1325 / 0 / 52** → **−18 tests / −18 passants** (les tests des surfaces supprimées excèdent les tests STATE-09 ajoutés ; **couverture équivalente** re-pointée, pas perdue). Les suites PostgreSQL restent `skipped`. **Note de robustesse** : en exécution **parallèle**, `F28-RT-02` peut flamber (contention sur l'**unique** emplacement du modèle governé) ; il **passe en isolation** et la suite est **verte en `--test-concurrency=1`** — **aucune** régression STATE-09.

---

## 8. Matrice de consolidation (FILE / BEFORE / DECISION / REASON)

| FILE | BEFORE | DECISION | REASON |
|---|---|---|---|
| `home.html` | splash F38 + tuile d'état | **DEAD_FILES_REMOVED** | doublon de rôle vs cockpit ; tuile « CRM/ERP NOT IMPLEMENTED » **FAUSSE** (CRM `RUNTIME-PROVEN` depuis STATE-07) |
| `home.css` / `home.js` | styles/logique de splash | **DEAD_FILES_REMOVED** | servis uniquement par `/home` (route retirée) |
| `index.html` | carte-système « control » F36/37 | **DUPLICATES_REMOVED** | rôle d'état absorbé par Dashboard + Settings du cockpit (même `/api/hud`) |
| `hud.css` / `hud.js` | styles/logique control | **DEAD_FILES_REMOVED** | sujets de `index.html` ; aucune autre importation |
| `state.js` | view-model de `hud.js` | **DEAD_FILES_REMOVED** | importé **uniquement** par `hud.js` (tous deux supprimés) ; helpers purs absorbés ailleurs |
| `operator.html` / `operator.css` | surface PROJECT F43 | **DUPLICATES_REMOVED** | drive **absorbé** dans le panneau Projects du cockpit (mêmes routes `/api/projects*`) |
| `operator.js` | contrôleur PROJECT | **FILES_MERGED → `cockpit.js`** | logique de pilotage portées dans le contrôleur du cockpit |
| `project-operator.js` | helpers purs PROJECT | **FILES_MERGED → `cockpit-view-model.js`** | `PHASE_LABEL`/`derivePhase`/`canDecide`/`buildProposalViewModel`/`buildArtifactLinks` intégrés |
| `cockpit.html` | app-shell STATE-08 | **RETAINED (canonique)** | **+** drive Projects **+** panneau Settings/System |
| `cockpit.js` | contrôleur STATE-08 | **RETAINED** | **+** contrôleur du drive PROJECT **+** `loadSettings` |
| `cockpit-view-model.js` | view-model STATE-08 | **RETAINED** | **+** helpers purs PROJECT (module sans DOM) |
| `cockpit.css` | styles STATE-08 | **RETAINED** | **+** sections drive + settings |
| `design-system.css` | jetons | **RETAINED** | lié en premier par `cockpit.html` (couche de jetons) |

---

## 9. BLOC FINAL OBLIGATOIRE

```
STATE-09
STATUS                    = COMPLETE
VERDICT                   = A
PRODUCT_SURFACE_STATUS    = CONSOLIDATED
CANONICAL_INTERFACE       = Agency Cockpit (services/api/public/cockpit.html) — Dashboard | CRM | Projects | Documents | Settings
CANONICAL_ENTRY_ROUTE     = GET / -> cockpit.html  (alias /cockpit -> même fichier ; continuité STATE-08 C0)
LEGACY_INTERFACES_REMOVED = home.html (splash F38) ; index.html (control map F36/37) ; operator.html (PROJECT surface F43)
LEGACY_INTERFACES_RETAINED= (none — aucun doublon conservé « au cas où »)
MOCKS_REMOVED             = 0 (le cockpit n'a jamais contenu de mock ; rien à retirer)
FAKES_REMOVED             = 1  (tuile « CRM/ERP NOT IMPLEMENTED » de home.html = FAKE-vs-reality ; CRM RUNTIME-PROVEN depuis STATE-07)
DUPLICATES_REMOVED        = 3  (home / index / operator — surfaces en concurrence de rôle avec le cockpit)
DEAD_FILES_REMOVED        = 8  (home.css, home.js, hud.css, hud.js, state.js, operator.css + opérateur .html/.js déjà comptés — voir matrice §8)
ACTIVE_FRONTEND_FILES     = 5  (cockpit.html, cockpit.css, cockpit.js, cockpit-view-model.js, design-system.css)
REAL_RUNTIME_SURFACES     = 1  (le cockpit, servi à "/", branché sur /api/hud + /api/crm* + /api/projects* + /api/documents*)
FILES_SCANNED             = 16 (services/api/public/* avant purge : 11 supprimés + 5 conservés)
FILES_REMOVED             = 11
FILES_MERGED              = 2  (project-operator.js -> cockpit-view-model.js ; operator.js -> cockpit.js)
FILES_RETAINED            = 5
FILES_RECLASSIFIED        = 2  (rôle « état système » de home/index -> Dashboard + Settings ; rôle PROJECT d/operator -> panneau Projects)
ROUTES_REMOVED            = /home /home/ /operator /operator/ /control /control/ /hud /hud/  (+ /hud/<11 assets supprimés>)
ROUTES_RETAINED           = /  /cockpit  /cockpit/  /hud/cockpit.html  /hud/cockpit.css  /hud/cockpit.js  /hud/cockpit-view-model.js  /hud/design-system.css
TESTS_UPDATED             = F36-E07 (rewritten), F37-E02 (rewritten), F43-E (removed, F43-F kept), F44/F45/F46-browser (re-pointed to / -> sign in -> Projects), unit F43 (retargeted), unit F37-design (rewritten), unit F48 R6 (re-pointed)
TESTS_ADDED               = state09-surface-consolidation (9) + state09-canonical-browser (2) = 11
TESTS_DELETED             = e2e/foundation-38-home, unit/foundation-38-home, unit/foundation-36-state (sujets réellement retirés)
SUITE_BEFORE              = 1377 tests / 1325 pass / 0 fail / 52 skipped (STATE-08)
SUITE_AFTER               = 1359 tests / 1307 pass / 0 fail / 52 skipped (--test-concurrency=1)
TSC                       = exit 0
FULL_SUITE                = 1359 / 1307 pass / 0 fail / 52 skipped
BROWSER_DEMO              = PASS (state09-canonical-browser 2/2 ; Edge/msedge disponible ; no-pageerror ; mono-surface prouvé)
POSTGRESQL                = ENVIRONMENT-BLOCKED (cockpit sur runtime mémoire ; durabilité NON revendue)
REGRESSION                = NONE (aucun test existant affaibli ; F28-RT-02 = contention modèle governé en parallèle, PASS en isolation / concurrency=1)
SECURITY                  = CLEAN (XSS-safe textContent/setAttribute ; aucune référence d'asset mort ; no-framework/no-remote/no-OS2 ; /api/hud sans secret)
AUTHORITIES_ADDED         = 0
CONTRACTS_ADDED           = 0
EVENT_TYPES_ADDED         = 0
GUARDS_ADDED              = 0
UNIVERSAL_MGR             = NOT created (forbidden)
BACKEND_SOLE_AUTHORITY    = true (le cockpit est présentation/orchestration uniquement)
NET_PROGRESS              = NET_AUTHORITIES=0 · NET_CONTRACTS=0 · NET_EVENT_TYPES=0 · NET_GUARDS=0 · NET_ENDPOINTS=0 · NET_CAPABILITIES=0 ·
                           NET_INTERFACES=1->1 (4 surfaces concurrentes unifiees en UNE canonique) · NET_FILES_REMOVED=11 · NET_TESTS=1359 (-18 vs STATE-08) · NET_REGRESSIONS=0.
NEXT_RECOMMENDATION       = (audit non relancé) provisionner un PostgreSQL légitime pour la durabilité réelle, puis n'étendre la surface QUE sur décision humaine.
STOP                      = true
NEXT_PHASE                = NOT_STARTED (aucun STATE-10)
```

---

## 10. Garde-fous respectés & STOP

**Aucune** nouvelle capacité / autorité / contrat / type d'événement / garde ; **pas** de `UniversalVerticalManager` ; **pas** de nouvelle page HTML remplaçant une ancienne (le cockpit **existait** — il **absorbe**) ; **pas** de relocalisation `legacy/` / `archive/` (purge **physique**) ; le backend reste la **seule** autorité ; le cockpit est **présentation/orchestration uniquement**. Conformément à la règle anti-boucle, **aucun** nouvel « état d'audit » n'est recommandé. **STOP après rapport + verdict** : **aucun** STATE-10.

**Question finale — Existe-t-il désormais UNE seule surface produit canonique, prouvée en navigateur, sans interface concurrente ni donnée simulée ?** **OUI** — prouvé par `state09-canonical-browser` (2/2 : `/` → connexion → Dashboard/CRM/Projects (submit→approve→artefact+`ExecutionProof` réelle)/Documents/Settings, `errors == []`, et `/operator` `/home` `/control` `/hud/` → `404`), corroboré par le contrôle anti-duplication §19 (un seul `*.html` servi, zéro référence d'asset mort) et la suite complète `0 fail`.
