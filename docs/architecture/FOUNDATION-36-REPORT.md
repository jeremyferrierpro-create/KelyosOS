# FOUNDATION-36 — KELYOS HUD / CONTROL SURFACE FOUNDATION

> Verdict : **A — COMPLETE** · Frontend réel construit sur la stack réellement présente (vanilla HTML/CSS/ES-modules servis par le serveur `node:http` existant) · `DEPENDENCIES_ADDED = 0` · `NEW_AUTHORITY = 0` · `SECRETS_EXPOSED = 0` · Full suite **1127 / 1082 pass / 0 fail / 45 skipped** · `STOP = TRUE` · FOUNDATION-37 = NOT STARTED.

---

## 1. OBJECTIF

Construire la première véritable interface KelyOS vNext : une **Control Surface / HUD**
connectée aux capacités **réellement** disponibles, sans jamais présenter une information
comme réelle si le backend ne la fournit pas (§4 "PAS DE FAUSSE ACTIVITÉ").

## 2. AUDIT §1 — INSPECT BEFORE MODIFY (réalisé AVANT toute modification)

Arborescence réellement inspectée (monorepo vNext à la racine, `git = NOT_APPLICABLE`, la
racine n'est pas un dépôt git) :

| Question §1 | Réponse mesurée |
|---|---|
| Frontend réellement présent ? | **AUCUN** dans le monorepo vNext. Les seuls `.html` (OS2/index.html, OS2/exemple_orbes/*, OS2/thinking-orbs/*) sont dans le sous-arbre **legacy `OS2/`**, HORS LIMITES et déconnecté du vNext. |
| Framework frontend ? | **Aucun** (pas de React/Vue/Next/Vite/Tailwind). §1 impose de ne PAS supposer. |
| Système de build ? | `tsc -b` (TypeScript composite). Aucun bundler frontend. |
| Stack réelle | Node ≥ 22, ESM, TypeScript, serveur HTTP brut `services/api/src/server.ts` (port unique 4101, `zeroModelAtBoot`). `node:test` pour les tests. |
| devDependencies racine | `typescript`, `@types/node` **uniquement** → pas de harness DOM/browser (jsdom/playwright absent du vNext). |
| Mécanismes CSS/design system existants | Aucun côté vNext. HUD construit de zéro, vanilla. |
| UI KelyOS partielle existante ? | Non (vNext). |

**Conséquence de l'audit** : la stack réellement présente est un serveur HTTP brut sans
couche statique. Construire le HUD suppose (a) servir des fichiers statiques depuis CE
serveur, (b) exposer un read-model. Aucune dépendance nouvelle n'est justifiée (§24) : le
HUD est du HTML/CSS/JS vanilla, et le read-model réutilise les autorités existantes.

## 3. SOURCES DE DONNÉES RÉELLES UTILISÉES (§12 reuse : existing source → service → contract → minimal endpoint)

Endpoints **existants** audités et considérés comme autorités : `/api/health` (backend +
`governor.getState()` + `store.counts()`), `/vnext/governor/state`, `/api/ai/state`
(governor/reservation/`gateway.providerId`/calls), `/api/ai/models` (`registry.listModels()`,
`isCertified()`, `gateway.discoverModels()`), `/api/runs/*`, `/api/approvals/*`.

Aucun endpoint ne fournissait un agrégat "état système complet" → un **seul endpoint
minimal en lecture seule** a été ajouté : `GET /api/hud` (priorité §12 = minimal read-only).

Sources projetées dans `/api/hud` : `ResourceGovernor.getState()`, `gateway.providerId`,
`gateway.discoverModels()`, `registry.isCertified("qwen3:1.7b")`, `store.backend`,
`store.counts()`, et le vocabulaire des étapes du loop lu **à travers le pont F27**
(`development-loop.ts::developmentLoopStages()`).

## 4. CORRECTION ARCHITECTURALE RESPECTÉE (guard 14ac / F26-45 / F27-33)

Le HUD a besoin des étapes du Development Loop (§9). Un premier essaI les importait via
`LOOP_STAGES` directement dans `server.ts`. Les gardes d'architecture **14ac**, **F26-45**,
**F27-33** imposent que **`services/api/src/development-loop.ts` soit l'unique consommateur
runtime du contrat de loop**. Le import dans `server.ts` a donc fait échouer ces 3 tests.

Correction appliquée **sans affaiblir aucun test** : le pont F27 (déjà l'unique consommateur
sanctionné) expose un accesseur lecture seule `developmentLoopStages()` ; `server.ts` lit les
étapes **à travers ce pont** et ne contient plus aucun token gardé
(`runDevelopmentLoop|DevelopmentLoopInput|DevelopmentLoopResult|LOOP_STAGES|LOOP_CONTROL_ACTIONS|LOOP_VALIDATOR_VERSION|loop_` → 0 occurrence dans server.ts, vérifié par grep). Aucune autorité
parallèle créée.

## 5. FICHIERS CRÉÉS / MODIFIÉS

Modifiés (production, minimal) :
- `services/api/src/server.ts` — import `readFile` (node:fs/promises) ; constantes HUD
  (`CANONICAL_LOCAL_MODEL`, `HUD_STATE_TAXONOMY`, `HUD_CORE_STATES`, `HUD_ASSETS`, `HUD_MIME`) ;
  projection `hudSnapshot()` (read-model secret-free) ; routes `GET /api/hud` + service des
  assets **par allowlist exacte de chemins** (aucune marche de répertoire, anti-traversal).
- `services/api/src/development-loop.ts` — import `LOOP_STAGES` + `export developmentLoopStages()`
  (accesseur lecture seule ; reste l'unique consommateur du contrat).

Créés (frontend vanilla, hors limite `OS2/` non touchée) :
- `services/api/public/index.html` — squelette sémantique, orbe central, région live, panneau
  contextuel, pipeline, statut texte (équivalent a11y).
- `services/api/public/hud.css` — design system "mission control" (palette d'états, halos,
  pulse décoratif vs activité sémantique, focus-visible, `prefers-reduced-motion`, responsive
  desktop/tablette/mobile).
- `services/api/public/state.js` — module **pur** (projection `buildViewModel`, taxonomies
  §6/§8, `safeState`, `isSemanticActive`) ; sans DOM → testable en `node:test`.
- `services/api/public/hud.js` — contrôleur vanilla : fetch `/api/hud` → `buildViewModel` →
  rendu ; **textContent uniquement** (pas d'injection) ; clic/Tab → panneau ; polling
  suspendu quand l'onglet est caché + `pagehide` cleanup ; respect du réglage OS
  reduced-motion.

Tests créés :
- `tests/unit/foundation-36-state.test.mjs` — F36-U01..U06 (sémantique d'états, pas de
  surclassement, déterminisme).
- `tests/e2e/foundation-36-hud.test.mjs` — F36-E01..E08 (read-model honnête sur HTTP réel,
  memory ⇒ NOT_PROVEN, certification sans faux RUNNING, CONTRACT-ONLY non présenté comme
  runtime, NO ACTIVE RUN, absence de secrets, service statique, refus de traversal).

## 6. ÉTATS RÉELS (projection honnête) — mesuré sur le serveur live (backend memory)

```
backend memory · core IDLE · ai READY · persist NOT_PROVEN
governor RUNTIME-PROVEN · ai-core READY · data NOT_PROVEN · development CONTRACT-ONLY ·
vision CONTRACT-ONLY · voice CONTRACT-ONLY · crm-erp NOT_IMPLEMENTED · production NOT_IMPLEMENTED
```

- **AI Core = READY** est un signal **réel** : `gateway.discoverModels()` a découvert
  `qwen3:1.7b` sur l'Ollama local de la machine (F28 certifié). READY = découvert, non
  résident. Il devient RUNNING **uniquement** si `governor.residentModel` est posé. Sans
  découverte ⇒ **UNKNOWN** (jamais un READY fabriqué).
- **Data = NOT_PROVEN** sous memory : le HUD ne prétend PAS la durabilité. Sous le PostgreSQL
  autorisé F34 (`backend === "postgres"`), la même projection renverrait CONNECTED — mais F36
  n'a pas été autorisé à réactiver la base, et l'état memory est rendu honnêtement.
- **Voice/Vision/Development = CONTRACT-ONLY** ; le panneau affiche explicitement "A contract
  exists; no runtime is connected — NOT available to use." (§8 ne mélange pas existence de
  contrat et disponibilité runtime).
- **CRM/ERP/Production = NOT_IMPLEMENTED** (§25 hors périmètre F36).
- **Development Loop = NO ACTIVE RUN** ; les 9 étapes F26 sont listées, aucune marquée faite.

## 7. ANIMATIONS (§14) — décoratif vs sémantique

- Décoratif (peut boucler) : halo idle doux, rotation lente de l'anneau central, grille de
  fond. Ces éléments ne prétendent pas que le système travaille.
- Sémantique (piloté par la donnée) : la pulse forte d'un orbe et le dash animé de son
  connecteur n'apparaissent que si `isSemanticActive(state)` = RUNNING/EXECUTING/PROCESSING,
  dérivé de l'état réel renvoyé par `/api/hud`. CONTRACT-ONLY/UNKNOWN/NOT_IMPLEMENTED
  n'ont AUCUNE animation d'activité (§4).
- `prefers-reduced-motion: reduce` coupe toute animation/transition ; un bouton `motion:`
  permet le forcer ; le réglage OS est respecté par défaut.

## 8. PERFORMANCE / A11Y / RESPONSIVE / SÉCURITÉ

- Perf : polling 4 s **suspendu** via `visibilitychange`, timers nettoyés à `pagehide` ;
  aucun canvas/WebGL (CSS/SVG suffisent, §15) ; `x-content-type-options: nosniff`,
  `cache-control: no-cache`.
- A11y (§16) : orbes = `<button>` atteignables au Tab avec focus-visible ; région
  `aria-live="polite"` ; **chaque état est doublé d'un libellé texte** (jamais la couleur
  seule) ; une **liste texte "System Status"** reprend tout l'état pour un utilisateur sans
  vision ; skip-link ; `lang="en"`. Vérifié par inspection a11y du sous-agent navigateur.
- Responsive (§17) : radial complet en desktop ; ≤900px le panneau passe sous la carte ;
  ≤720px les connecteurs SVG se masquent et les orbes deviennent une **grille empilée**
  (adaptation structurée, mêmes données).
- Sécurité (§10/§22) : `/api/hud` et l'index ne contiennent **aucun** secret (scan de marqueurs
génériques de chaîne de connexion — schéma `postgresql://`/`postgres://`, mot-clé
`DATABASE_URL`, `sslmode=`, `channel_binding` ⇒ 0 occurrence ; les fragments identifiants
d'une instance réelle ne sont jamais écrits dans un fichier) ; le read-model ne lit jamais
`process.env` ; le prompt n'est jamais projeté ; les assets statiques sont servis par
**allowlist exacte** — `/hud/nope.css`, `/hud/../package.json`, `/.env`, `/public/state.js`
⇒ 404 (F36-E08).

## 9. RÉGRESSION (§12/§22)

| Mesure | Valeur |
|---|---|
| `tsc -b --force` | EXIT 0 |
| Suite complète (défaut, sans DB) | **1127 tests / 509 suites / 1082 pass / 0 fail / 45 skipped / 0 todo** |
| Baseline pré-F36 | 1113 / 507 / 1068 / 0 fail / 45 skipped |
| Delta | +14 tests (exactement F36-U01..06 + F36-E01..08), +2 suites, **0 régression** |
| Gardes architecture (14ac/14ad/…) + F26/F27 | **135/135/0** après correction (le import `LOOP_STAGES` dans server.ts qui les cassait a été routed via le pont F27) |
| Suites F34 durables (F29-RT, F30-RT) | inchangées (aucune altération du chemin d'inférence/durabilité ; BLOCKED/skipped en mode défaut, comme avant F36) |
| OS2/.env SHA256 | `C7EEAF90063A98AF00E1820D6DAAC43947E6B3A7BB8D3E08C3B62BB92585CF5C` **inchangé** |
| git | NOT_APPLICABLE (racine non-dépot) |

## 10. VALIDATION VISUELLE (§26)

Serveur réel démarré (`node services/api/dist/server.js`, backend memory, port 4101) et HUD
ouvert via le sous-agent navigateur. **Preuve fonctionnelle** (via snapshot a11y + géométrie
DOM + entrées clavier réelles) : orbe central 168×168 + 8 orbes satellites positionnées
radialement ; 8 lignes SVG de connexion ; halos/anneaux ; coloration par état (READY vert,
RUNTIME-PROVEN teal, CONTRACT-ONLY bleu, NOT_PROVEN gris, NOT_IMPLEMENTED ardoise) ; clic/Tab
sur "AI Core" ⇒ panneau State=Ready / Detail "qwen3:1.7b · certified true · installed true" /
Source "registry.isCertified + gateway.discoverModels" ; clic "Voice" ⇒ "Contract only /
NOT available to use" ; liste System Status conforme ; scan secrets propre ; 0 erreur console.
Le **preview navigateur** est exposé à l'utilisateur (bouton du panneau d'outils).

**Limite L1** : la capture PNG n'a pas pu être produite automatiquement — la vue navigateur
IDE n'était pas visible/focusée (`NATIVE_BROWSER_VIEWPORT_UNAVAILABLE`, viewport hidden) et
le redimensionnement réel (desktop ≥1400 / mobile 390) a été bloqué par la fenêtre ancrée.
Les règles responsive ont donc été vérifiées en lecture du CSS, non rendues pixel. Aucun PASS
visuel n'est revendiqué au-delà de ce qui a été observé.

## 11. DÉPENDANCES / AUTORITÉ (§13/§24)

- **0 dépendance ajoutée** (vanilla ; harness test = node:test existant ; pas de lib
  d'orbes/graphes/animation — CSS/SVG suffisent).
- **0 nouvelle autorité** : le HUD est un **read model** ; le frontend ne recalcule aucun
  état métier/sécurité (la projection est serveur, dans `hudSnapshot()` ; `state.js` ne fait
  que traduire des tokens déjà produits, avec `safeState` qui refuse tout surclassement).
- Aucun accès DB direct depuis l'UI ; aucun contournement des services gouvernés ; aucune
  dépendance directe à Ollama depuis l'UI (le HUD passe par `/api/hud`).

## 12. GARD (noyau §23)

Une nouvelle invariance est effectivement introduite : **"le HUD est un read model
secret-free servi par allowlist, et le frontend n'est jamais une autorité"**. Elle est
couverte par des tests ciblés réels (F36-E01 shape/taxonomie fermée, F36-E02 NOT_PROVEN en
memory, F36-E03 pas de faux RUNNING, F36-E04 CONTRACT-ONLY non surclassé, F36-E06 absence de
secrets, F36-E07/E08 service statique + refus traversal, F36-U02/U05 pas de surclassement
côté client) plutôt que par un guard artificiel. Le guard d'architecture 14ac existant
(unique consommateur du loop) a été **préservé**, pas contourné (cf. §4).

## 13. CLASSIFICATION §28 (honnête)

| Élément | Classe |
|---|---|
| Serveur HTTP unique servi le HUD + `/api/hud` | **RUNTIME-PROVEN** (démarré, `/api/hud` 200, polling réel observé) |
| Projection d'état Governor (getState réel) | **RUNTIME-PROVEN** |
| AI Core qwen3:1.7b certifié | **PROVEN** (registry F28) |
| AI Core "READY" (modèle découvert) | **RUNTIME-PROVEN** (discoverModels sur Ollama local réel) |
| AI Core "CURRENTLY EXECUTING" | **NOT_PROVEN** (residentModel null en défaut) |
| Persistance CONNECTED/durable | **NOT_PROVEN** sous memory (serait CONNECTED sous la base autorisée F34, non réactivée ici) |
| Orbes interactives (clic/Tab → panneau) | **MEASURED** (via a11y/DOM + frappe clavier réelle) |
| Rendu HUD (orbes, halos, connecteurs, responsive) | **PROVEN** (DOM/CSS) ; capture PNG **NOT_PROVEN** (viewport hidden) — L1 |
| Development / Vision / Voice | **CONTRACT-ONLY** (contrats F26/F20-F21/F24 ; pas de runtime) |
| CRM / ERP / Production | **NOT_IMPLEMENTED** (hors F36, §25) |
| Reduced-motion respecté | **IMPLEMENTED / PROVEN** (CSS + JS matchMedia + bascule) |
| Aucun secret exposé | **MEASURED** (scan 0 occurrence) |

Jamais "UI exists" n'est transformé en "feature operational" : Voice/Vision/Développement sont
affichés CONTRACT-ONLY, et l'exécution IA en cours est NOT_PROVEN tant qu'aucun modèle n'est
résident.

## 14. LIMITES

- **L1** : capture PNG non produite (vue navigateur IDE non visible/focusée + resize bloqué) ;
  validation visuelle faite par snapshot a11y + géométrie DOM + CSS lu, preview fourni.
- **L2** : l'état "PostgreSQL CONNECTED" du HUD n'a pas été **prouvé à l'exécution** dans
  F36 (base non réautorisée pour cette phase UI) ; la projection memory est rendue NOT_PROVEN
  honnêtement. La durabilité réelle reste prouvée par F29/F30/F34.
- **L3** : les orbes CRM/ERP/Production/Agents restent des emplacements déclarés
  NOT_IMPLEMENTED ; aucun bouton simulé (§21).

## 15. VERDICT

`FOUNDATION-36 = COMPLETE` — **A**.

Critères §27 :
- KelyOS vNext possède une **vraie interface HUD** ✅ (serveur réel, page rendue) ;
- le HUD est **réellement exécuté** ✅ (serveur démarré, `/api/hud` servi et pollé) ;
- les orbes sont **réellement interactives** ✅ (clic/Tab → panneau, vérifié) ;
- les états sont **reliés aux données réellement disponibles** ✅ (projection des autorités ;
  AI READY car modèle réellement découvert ; memory ⇒ NOT_PROVEN) ;
- **aucun état fictif** présenté comme réel ✅ (CONTRACT-ONLY / NOT_IMPLEMENTED / NO ACTIVE RUN ;
  pas de faux RUNNING/CPU/GPU/logs) ;
- **aucune autorité backend dupliquée** ✅ (read model ; guard 14ac préservé) ;
- **aucun secret exposé** ✅ (scan 0) ;
- **suite existante reste verte** ✅ (1127/1082/0 fail, 0 régression).

## 16. STOP (§30)

```
FOUNDATION-36 = COMPLETE
STOP          = TRUE
FOUNDATION-37 = NOT STARTED
```

Pas de CRM/ERP, pas de Figma, pas de Voice runtime, pas de nouvel agent, pas d'installation de
modèle, pas de continuation automatique. Une phase. Un HUD read-model. Une preuve. Puis STOP.
