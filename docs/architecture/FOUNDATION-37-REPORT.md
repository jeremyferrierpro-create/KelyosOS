# FOUNDATION-37 — KELYOS DESIGN SYSTEM BRIDGE & HUD VISUAL RECONSTRUCTION

**STATUS = COMPLETE** · **VERDICT = A-COMPLETE / VISUAL-PENDING-HUMAN (L1)** · **STOP = TRUE**

Mode : AUDIT → EXTRACTION → FORMALISATION → IMPLÉMENTATION → TESTS → VALIDATION → RAPPORT → STOP.
Aucune CRM/ERP/Production/Figma/Voice/Vision/agent/provider/DB/autorité backend ajoutée (§0/§26).

---

## 1. Résumé

F36 a livré un HUD **fonctionnellement correct** mais, à la validation humaine, au design
« dashboard sombre avec quelques orbes » **trop éloigné de l'identité KelyOS historique**.
F37 audite le Design System réel de l'ancien système (`OS2/OS2/`, read-only), en **extrait et
normalise les tokens**, crée une **couche de tokens vNext** (`design-system.css`), puis
**reconstruit la surface visuelle du HUD** avec ces tokens — **sans toucher au modèle de
données F36** (`/api/hud`, `state.js` inchangés sur le fond) et **sans aucune dépendance
runtime vers OS2**.

Résultat : palette quasi-noire, orbe sphérique vitré (spéculaire blanc + halo teal→indigo),
cartes glassy `24px` en `backdrop-blur`, labels mono uppercase letter-spaced, pills, glows —
la signature KelyOS. Les données restent **strictement honnêtes** (§10).

---

## 2. Audit initial — INSPECT BEFORE MODIFY (§2)

La règle absolue a été appliquée : **rien n'a été modifié avant d'avoir inspecté les sources
réellement utilisées**.

- `OS2/OS2/index.html` (lu, read-only) charge `css/kelyos.css?v=0.6.6` (feuille réelle,
  2946 lignes) + `css/kelyos-luxe.css`. Polices via Google Fonts : **Sora** (display),
  **Inter** (body), **JetBrains Mono** (données). Aucune n'a été téléchargée (§4.2).
- `OS2/OS2/css/kelyos.css` : bloc `:root` (lignes **3–39**) = autorité des tokens.
- Signature orbe : `.kelyos-orb` + keyframes `orb-breathe/listen/ring/spin/speak`
  (lignes **909–1006**).
- Surface carte : `.card-surface` (132–138) ; point d'état : `.conn-dot`/`.conn-status`
  (369–388) ; orbes d'ambiance : `.orb`/`.orb-1..3` (77–109).
- Référence visuelle humaine : `OS2/OS2/docs/p64.1/.../screenshots/campA-turn1.png` (vue) —
  orbe central cyan/blanc + anneaux cyan/violet, fond quasi-noir, cartes sombres arrondies,
  statuts mono.

**Aucune supposition** : les tokens proviennent des lignes précises du fichier réellement chargé.

## 3. Sources historiques utilisées (read-only)

| Source | Rôle | Usage F37 |
| --- | --- | --- |
| `OS2/OS2/css/kelyos.css` | Design System réel | Extraction tokens (couleurs/géométrie/effets/typo) |
| `OS2/OS2/index.html` | Point d'entrée | Identification des sources + polices chargées |
| `OS2/OS2/docs/p64.1/.../campA-turn1.png` | Capture historique | Référence de comparaison visuelle |
| `OS2/OS2/thinking-orbs` | Visualizer WebGL du hero orb | **OUT_OF_SCOPE runtime** — look recréé en CSS pur |

## 4. Design tokens extraits (§4/§6)

Normalisés sous `--kelyos-*` dans `services/api/public/design-system.css`, **origine documentée
dans l'en-tête du fichier**. Valeurs **extraites**, non inventées (vérifiées par test F37-U02).

| Token vNext | Valeur | Origine historique (`kelyos.css`) |
| --- | --- | --- |
| `--kelyos-bg-1` | `#0a0a13` | `--bg` |
| `--kelyos-bg-0` | `#010208` | fond BIOS |
| `--kelyos-surface` | `rgba(255,255,255,.045)` | `--panel` |
| `--kelyos-glass-deep` | `rgba(12,16,30,.62)` | `--glass-deep` |
| `--kelyos-border` | `rgba(255,255,255,.09)` | `--border` |
| `--kelyos-text` | `#eef0f6` | `--text` |
| `--kelyos-text-muted` | `#9ba0b4` | `--text-dim` |
| `--kelyos-text-faint` | `#666c82` | `--text-faint` |
| `--kelyos-teal` | `#4fd6be` | `--teal` (accent IA / connecté) |
| `--kelyos-indigo` | `#8b93f8` | `--indigo` (système / thinking) |
| `--kelyos-cyan` | `#7df0d8` | highlight `state-speaking` |
| `--kelyos-amber` | `#e8a33d` | `--amber` (warning/listening) |
| `--kelyos-red` | `#f0797d` | `--red` (error/blocked) |
| `--kelyos-pink` | `#e879c9` | `--pink` (accent secondaire) |
| `--kelyos-r-lg/md/sm/pill` | `24/16/11/99px` | `--r-lg/md/sm/pill` |
| `--kelyos-blur` | `22px` | `.card-surface` backdrop-filter |
| `--kelyos-glow-teal/strong/indigo/amber/red` | box-shadows | `.kelyos-orb` / `.conn-dot` |
| `--kelyos-orb-body` | radial specular + teal→indigo | `.kelyos-orb` (909–918) |
| `--kelyos-font-display/body/mono` | Sora/Inter/JetBrains (+ fallbacks locaux) | polices chargées |

## 5. Mapping historique → vNext (§6)

- `.kelyos-orb` (idle) → `.orb-body` vNext : **même** spécularité `35% 35%`, **même** corps
  `radial(teal→indigo)`, **même** glow teal. `orb-breathe` → `kelyos-breathe` (décoratif).
- `state-thinking` (conic spin) + `orb-ring` (expansion) → **uniquement** `[data-visual="active"]`
  (activité réelle). **DÉCORATIF ≠ SÉMANTIQUE** préservé (§8/§14).
- `.card-surface` → `.kelyos-card` + panneaux `.hud-panel/.hud-loop/.hud-status`.
- `.conn-dot` → `.kelyos-dot` (+ `.orb-state` texte : jamais couleur seule, §13).
- `.orb/.orb-1..3` (glows d'ambiance) → `.hud-bg .bg-orb-1..3` (profondeur).

## 6. Modifications effectuées

**Nouveau — Design System :**
- `services/api/public/design-system.css` — couche de tokens unique + primitives (`.kelyos-card`,
  `.kelyos-label`, `.kelyos-mono`, `.kelyos-btn`, `.kelyos-dot`) + keyframes `kelyos-breathe/ring/spin`
  + `prefers-reduced-motion` + `html[data-motion="off"]`. **189 lignes.**

**Restylé (visuel uniquement) :**
- `services/api/public/hud.css` — **réécrit** pour **consommer les tokens** (aucun hex d'identité
  en dur, aucun `:root` concurrent) ; orbes vitrés signature, halo respirant, ring passif sur le
  core, connecteurs indigo, fond quasi-noir + glows d'ambiance. Responsive 900/720 conservé.
- `services/api/public/index.html` — lien `design-system.css` **avant** `hud.css` ; orbes
  d'ambiance `.hud-bg` ; structure sémantique + a11y F36 inchangées.
- `services/api/public/state.js` — **ajout pur** `VISUAL_STATES` (7 seaux §8) + `visualState()`
  (totalement non-ascendant) ; `buildViewModel` porte `visual`. **Aucun changement de données.**
- `services/api/public/hud.js` — pose `data-visual` sur core/orbs ; masque la hint d'empty-state à
  la sélection. **Flux de données `/api/hud` inchangé.**

**Backend (minimal, lecture seule) :**
- `services/api/src/server.ts` — **2 lignes** : `/hud/design-system.css` ajouté à la allowlist
  `HUD_ASSETS` + MIME. **Aucune autorité, aucun état, aucune logique métier.**

**Fixes défauts (trouvés en validation) :** hint empty-state persistante masquée ; ring passif
statique sur le core (évocation du hero multi-anneaux, non-fake).

## 7. Architecture (§17) — inchangée

```
REAL BACKEND AUTHORITIES → /api/hud → state.js → DESIGN SYSTEM TOKENS → HUD COMPONENTS → SURFACE
```
Le Design System n'est **pas** une autorité : il ne calcule aucun état, ne invente aucun état,
ne fabrique aucune activité. `visualState()` ne fait que **projeter** un token déjà produit
côté serveur vers un seau visuel, **sans jamais monter** un niveau de preuve.

## 8. Tests (§18)

- `tests/unit/foundation-37-design.test.mjs` — **F37-U01..U09** : tokens présents ; **valeurs
  = source historique** (non inventées) ; `hud.css` piloté par tokens (aucun hex d'identité,
  pas de `:root` `--c-` concurrent) ; `visualState` total + non-ascendant + « active » réservé
  aux états réellement en cours ; **aucune dépendance runtime OS2 / CDN / police distante /
  `url()` distant** ; **aucun secret** ; animation sémantique gateée sur active + reduced-motion ;
  responsive conservé + `buildViewModel` porte le seau visuel ; gardes des 2 fixes de défauts.
- `tests/e2e/foundation-37-hud.test.mjs` — **F37-E01..E05** (serveur réel, `deterministicEnv()`) :
  `design-system.css` servi en `text/css` ; page qui charge les tokens **avant** `hud.css` ;
  **read-model inchangé et honnête** (memory ⇒ persistence NOT_PROVEN, voice CONTRACT-ONLY,
  governor RUNTIME-PROVEN, activeRun null) ; **aucune capacité plus « vivante » que prouvé** ;
  traversal refusé sur le nouvel asset (404).

Aucun test existant supprimé, désactivé ni affaibli.

## 9. Validation visuelle (§19) — LIMITATION L1

Le serveur vNext a été **réellement lancé** (`PORT=4111`, backend memory, `zeroModelAtBoot`) et
le HUD servi. Un sous-agent Browser a **réellement vu l'image de référence historique** et
**mesuré les styles calculés** du HUD (tokens appliqués : fond `#0a0a13→#010208`, corps d'orbe
spéculaire→teal→indigo, halo `kelyos-breathe`, carte `rgba(255,255,255,.043)` + `blur(22px)` +
`radius 24px`, labels JetBrains Mono uppercase letter-spaced, **0 erreur console**, Voice =
« Contract only / NOT available »).

**Mais AUCUNE capture d'écran du HUD n'a pu être produite** : `NATIVE_BROWSER_VIEWPORT_UNAVAILABLE`
(`visibilityState=hidden`, viewport non redimensionnable, clic natif timeout) — même limite qu'en
F36. **Conformément à §19/§22, le PASS visuel n'est PAS déclaré sur la seule base du DOM.** La
similarité visuelle est **PROVEN au niveau des tokens mesurés**, mais la **validation humaine de
rendering = NON PROUVÉE (L1)**. Le bouton de prévisualisation est laissé ouvert pour le contrôle
humain.

## 10. Accessibilité (§13) — préservée

Navigation clavier + Tab + focus-visible (ring indigo sur `.orb-body`), équivalent **textuel** de
chaque état (label + System Status `aria-live`), sémantique HTML (`header/main/aside/footer`,
boutons réels), `aria-label` par orbe, **aucun état porté par la seule couleur**, `prefers-reduced-motion`
+ bascule manuelle `motion`. Le Design System **ne dégrade pas** l'a11y (les glows/anneaux sont
`aria-hidden`).

## 11. Responsive (§12)

Desktop : HUD radial. ≤900px : colonne latérale empilée, scène réduite. ≤720px : la carte radiale
devient une **grille d'orbes lisible** (connecteurs/positionnement absolu abandonnés), **données
inchangées** — adaptation structurée, pas un simple shrink.

## 12. Sécurité (§24)

- `OS2/.env` SHA256 **BEFORE == AFTER** = `C7EEAF90063A98AF00E1820D6DAAC43947E6B3A7BB8D3E08C3B62BB92585CF5C`.
- `OS2_MODIFIED = NO` (OS2/OS2 uniquement **lu**, jamais écrit) ; `OS2_SECRETS_USED = NO`.
- Scan des fichiers F37 (front + server + tests) pour des **mots-génériques de chaîne de
  connexion uniquement** : `postgresql://`, `postgres://`, `DATABASE_URL`, `sslmode=`,
  `channel_binding`, `api_key`, `Bearer`, `password=` :
  **aucune valeur de secret**. Seules occurrences = **commentaires** préexistants `DATABASE_URL` dans
  `server.ts` et les **listes de détection** des tests (mots-génériques, jamais de fragment
  identifiant l'instance). Les 5 fichiers frontend = 0 correspondance.
- Aucun `url()`/CDN/police distante chargé ; aucun `innerHTML` depuis les données serveur.

## 13. Régression (§25)

| Étape | Résultat |
| --- | --- |
| `tsc -b --force` | **EXIT 0** |
| architecture guard 14ac + F26-45 + F27-33 | **verts** (server.ts = 0 token de loop ; `developmentLoopStages()` intact) |
| F36 (unit + e2e) | **verts** (modèle de données inchangé) |
| F37 (unit 9 + e2e 5) | **14/14 verts** |
| Suite complète (mode défaut) | **1141 tests / 511 suites / 1096 pass / 0 fail / 45 skipped / 0 todo** |

Ligne de base pré-F36 = 1113/1068 ; +14 (F36) = 1127/1082 ; **+14 (F37) = 1141/1096**. **0 régression.**
Aucune autorité backend déplacée.

## 14. Limites

- **L1 — Validation visuelle humaine NON PROUVÉE** : capture d'écran impossible dans l'environnement
  (`NATIVE_BROWSER_VIEWPORT_UNAVAILABLE`). Similarité **prouvée au niveau des tokens calculés**, pas
  au niveau du rendu perçu. À confirmer humainement via la prévisualisation.
- **L2 — Polices distantes non chargées** : Sora/Inter/JetBrains documentés, **fallbacks locaux**
  appliqués (pas de téléchargement, §4.2). Le rendu dépend des polices installées sur le poste.
- **L3 — Différences d'IA volontaires** : la référence historique est une coque 3-colonnes avec
  **nav latérale + chat + agents** ; le HUD F37 est la **Control Surface radiale** demandée par
  F37 §7 (les composants chat/nav/métier sont **OUT_OF_SCOPE §26**). Ce n'est pas une régression.

## 15. Classification des preuves (§22)

| Élément | Classification |
| --- | --- |
| Audit du Design System historique | **PROVEN** (lignes sources citées) |
| Tokens extraits = valeurs historiques | **MEASURED / PROVEN** (test F37-U02) |
| Couche tokens unique, hud.css piloté par tokens | **PROVEN** (F37-U03) |
| `visualState` non-ascendant, « active » réservé | **PROVEN** (F37-U04) |
| Indépendance runtime OS2 (aucun CDN/url/import distant) | **PROVEN** (F37-U05) |
| Absence de secret dans les fichiers F37 | **PROVEN** (F37-U06 + scan §24) |
| `/api/hud` inchangé & honnête (memory) | **RUNTIME-PROVEN** (F37-E03/E04, serveur réel) |
| Servage `design-system.css` + ordre de chargement | **RUNTIME-PROVEN** (F37-E01/E02) |
| Régression 0 (1141/1096/0 fail) | **MEASURED** |
| `OS2/.env` intact (BEFORE==AFTER) | **MEASURED** |
| Similarité visuelle (tokens mesurés) | **PROVEN** |
| **Validation visuelle humaine du rendu** | **NOT_PROVEN (L1)** |
| Polices réellement rendues | **NOT_PROVEN (L2)** |

## 16. Verdict

**FOUNDATION-37 = COMPLETE.** Audit réalisé ; Design System historique identifié ; tokens formalisés
dans une couche unique ; HUD **réellement restylé** avec ces tokens ; **données backend F36 conservées**
et honnêtes ; tests verts ; architecture intacte ; OS2 intact ; aucun secret exposé. La **validation
visuelle humaine est explicitement déclarée comme limitation (L1)** — **non convertie en PASS** (§19/§22).

**VERDICT = A-COMPLETE / VISUAL-PENDING-HUMAN.**

## 17. Réponses aux 4 questions (§29)

- **Q1 — Que contient réellement le Design System historique ?** Une feuille unique réellement
  chargée (`kelyos.css`) : palette quasi-noire (`#0a0a13`/`#010208`) + verres (`--panel`,
  `--glass`), accents **teal `#4fd6be` / indigo `#8b93f8` / amber / red / pink**, texte
  `#eef0f6/#9ba0b4/#666c82`, rayons `24/16/11/99`, `blur(22px)`, glows, **signature d'orbe vitrée**
  (spéculaire + radial teal→indigo + ring expansion + spin conic), typographies Sora/Inter/JetBrains
  Mono, labels mono uppercase letter-spaced, points d'état. Le hero orb central est un **visualizer
  WebGL** (`thinking-orbs`), hors runtime.
- **Q2 — Qu'a réellement été récupéré/reconstruit dans vNext ?** Les **tokens normalisés**
  (`--kelyos-*`) dans `design-system.css` (valeurs vérifiées = source), et une **reconstruction CSS
  pure** de la signature (orbes vitrés, halos, rings, connecteurs, cartes glassy, fond d'ambiance,
  typo). **Aucune copie du CSS historique, aucun asset copié, aucune dépendance runtime.**
- **Q3 — Le HUD F37 ressemble-t-il réellement au KelyOS historique ?** **Au niveau des tokens
  calculés : OUI** (fond, orbe glow teal+indigo + halo, cartes glassy 24px, labels mono uppercase,
  pills, accent — mesurés par le sous-agent, 0 erreur console). **Au niveau du rendu perçu par un
  humain : NON ENCORE CERTIFIÉ** (capture bloquée, L1). Différences d'IA intentionnelles (radial vs
  3-colonnes chat) — hors périmètre §26.
- **Q4 — Ce qui reste conceptuel / non prouvé ?** La **validation visuelle humaine** (L1) ; le
  **rendu réel des polices** distantes non téléchargées (L2) ; l'équivalence **pixel** avec le hero
  WebGL (recréé en CSS, non identique) ; « visuellement similaire » n'est **pas** « identique ».

## STOP (§30)

```
FOUNDATION-37
STATUS   = COMPLETE
VERDICT  = A-COMPLETE / VISUAL-PENDING-HUMAN (L1)
STOP     = TRUE
FOUNDATION-38 = NOT STARTED
```

Une phase. Une transformation visuelle. Une preuve. Puis STOP.

> Opérationnel : le serveur de démo tourne sur `http://127.0.0.1:4111` (backend memory).
> Pour l'arrêter : `Get-NetTCPConnection -LocalPort 4111 | % { Stop-Process -Id $_.OwningProcess -Force }`.
