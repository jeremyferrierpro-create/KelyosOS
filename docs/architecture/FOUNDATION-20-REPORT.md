# FOUNDATION-20 — REPORT — VISION / DESIGN ENGINE FOUNDATION

Mode : STRICT / FORENSIC / EVIDENCE-FIRST. Périmètre : contrat FOUNDATION-20 §1–§29, rien d'autre.

## 1. Verdict

**A**

Justification factuelle : audit préalable réellement exécuté (§5), aucun doublon architectural créé (aucun contrat Design/Visual préexistant ; le DesignIR est un payload additif du root F16 unique), normalisation déterministe VisualAnalysis→DesignIR exécutée et prouvée (77 tests F20, 0 fail), validation composée via `validateIr` (F17) sans seconde autorité, échec explicite en cas d'entrée invalide (pas de réparation silencieuse), absence démontrée (statique + dynamique) de réseau, provider vision, Figma, renderer HTML/CSS, filesystem, horloge et aléa, `tsc -b` EXIT 0, régression 669 tests / 0 fail, legacy OS2/OS2 intact (SHA256 vérifié). Aucune compréhension visuelle réelle n'est prétendue : les fixtures sont synthétiques et le restent (§23). Aucun PASS fabriqué.

## 2. Audit initial (avant toute modification)

- État de départ mesuré : `tsc -b` EXIT 0 ; **591 tests / 164 suites / 574 pass / 0 fail / 17 skipped** — identique au final F19, aucune dérive.
- Grep vNext (`packages|services|tests`, hors legacy) : `VisualAnalysis|DesignIR|DesignPayload|BoundingBox|Viewport|Typography|designToken|normalizeVisual` → **0 occurrence**. Aucun contrat de design préexistant à réutiliser ou dupliquer.
- Autorités (§5.4) : `KelyosIr` = 1 définition (intelligence.ts) ; `validateIr` = 1 définition (validator.ts) ; `hashContent`/`canonicalize` = 1 autorité canonique F18 (context.ts) ; `Provenance`/`isSerializable` = 1 autorité F16. F20 les **importe**, n'en redéclare aucune.
- **Découverte §5.3 — infrastructure vision préexistante** : la capacité `vision` est DÉCLARÉE (`AI_TASKS` inclut `"vision"`), routée par mot-clé (`routing/index.ts` motif L2 `/\bvision\b|image|screenshot|capture/`) et mappée à un modèle (`runtime/index.ts : defaultModelFor("vision") → "moondream:1.8b"` ; `governor/registry.ts` et `providers/ollama.ts` listent la capability `vision`). **Ce n'est PAS un bypass** au sens §5.3 : c'est la surface d'inférence gouvernée (Governor→Gateway→Ollama) qui produit un `AiResult`/`KelyosIr` générique ; elle n'a **aucun** chemin vers Figma/HTML/filesystem/artifact-direct, et **aucune** connexion à un DesignIR (qui n'existait pas). F20 prépare le contrat réceptacle sans la câbler (§14).
- Liens workspace `node_modules/@kelyos/*` présents ; `packages/contracts` build déjà en place → aucun changement de `package.json` nécessaire (§26, zéro install).

## 3. Baseline

| Mesure | F19 (baseline) |
|---|---|
| tsc -b | EXIT 0 |
| tests / suites | 591 / 164 |
| pass / fail / skipped | 574 / 0 / 17 |

Dérive avant modification : **néant**.

## 4. Architecture introduite

Fichiers et responsabilités :
- `packages/contracts/src/design.ts` (**créé**, ~565 lignes) — triple rôle : (a) contrats `DesignPayload`/`DesignElement`/`VisualAnalysis`, (b) normalisation déterministe `normalizeVisualAnalysis`, (c) validateurs de couche `validateDesignIr` + `validateVisualAnalysis`. CPU pur sur données plates ; **aucun import IO** (ni `node:*`, ni fs, ni réseau).
- `tests/unit/foundation-20.test.mjs` (**créé**) — 77 tests, 24 suites, groupes F20-01..F20-24.
- `packages/contracts/src/intelligence.ts` (modifié, additif strict) — `IR_TYPES` + `"DESIGN"`.
- `packages/contracts/src/index.ts` (modifié) — barrel +1 (`export * from "./design.js"`).
- `tests/unit/architecture.test.mjs` (modifié) — guard **14w**.
- `tests/unit/foundation-17.test.mjs` (modifié) — allow-list F17-20 + `design.ts`.

**Aucun module `core`** : contrairement à F19 (qui parse des octets via `node:zlib`), F20 ne fait aucune lecture de bytes/image. La normalisation est une transformation pure de données → elle vit dans `@kelyos/contracts`, aux côtés de l'autorité `validateIr` qu'elle compose. Décision honnête et plus petite que « créer un faux moteur core ».

Chemin conceptuel (§4 du contrat) :
```
IMAGE / VISUAL SOURCE        → HORS F20 (aucune IO image ; BLOCKED/NOT_PROVEN §9)
VISUAL ANALYSIS (plat, ids,   → validateVisualAnalysis (F16 Provenance requise)
  estimations, cycles possibles)
↓  normalizeVisualAnalysis() — CPU pur, order code-point, échec explicite
DESIGN IR (arbre imbriqué,     → KelyosIr { irType:"DESIGN", payload: DesignPayload }
  acyclique par construction)
↓  validateDesignIr() : compose validateIr (F17 autorité unique) + invariants DESIGN_*
VALIDATED DESIGN IR
→ futur renderer / Figma / Artifact : CONTRÔLÉ PAR GUARD, NON CÂBLÉ (§14/§17/§18)
```

## 5. Contrats (§6–§15)

- **DesignIr** : `type DesignIr = Omit<KelyosIr,"irType"|"payload"> & { irType:"DESIGN"; payload: DesignPayload }` — **alias de narrowing, pas une racine concurrente** (§5.4). Preuve : le guard 14w et F20-24 imposent `Omit<KelyosIr` et zéro `interface DesignIr`.
- **DesignPayload** : `viewport{width>0,height>0,unit "PX"}`, `orientation` (ABSENT sauf déclaration explicite ; doit **cohérer** avec les dimensions — vérifié, jamais dérivé : dériver = réparation silencieuse), `roots` (DesignElement[] **non vide**, ordonné), `contentHash` = `hashContent({viewport, orientation??null, roots})` — réutilisation de la **seule** autorité canonique F18.
- **DesignElement** : `elementId` stable, `category ∈ {FRAME,TEXT,IMAGE,SHAPE,GROUP,ICON,CONTROL}` (**COMPONENT exclu** : aucun système de composants en F20 — pas de type spéculatif), `geometry?` (x,y,width,height **finis**, width/height ≥ 0 ; ABSENT si non observé), `style?` (hex minuscule, opacity 0..1, fontSize>0, fontWeight entier 1..1000, cornerRadius/padding ≥ 0), `text?`, `children` **imbriqué** — l'imbrication rend le multi-parent et le cycle **structurellement impossibles** (§9, prouvé F20-06).
- **VisualAnalysis** : entrée **plate** référencée par id, avec `confidence` par élément et `provenance` F16 **obligatoire**. `VisualAnalysis ≠ DesignIR` (§12) : elle PEUT être cyclique/incohérente — c'est précisément pourquoi la normalisation échoue en fermé. Les estimations `confidence` **ne sont pas copiées** dans l'IR (une estimation n'est pas un fait structurel observé).
- **Versionnement (§15)** : `irVersion "1"` (liste `SUPPORTED_IR_SCHEMA_VERSIONS` F17 réutilisée, pas de système parallèle) ; version inconnue ⇒ `IR_SCHEMA_VERSION_UNSUPPORTED` (F20-16) ; absente ⇒ refus base ; tampon de couche `DESIGN_VALIDATOR_VERSION "f20.1"`.
- **Codes d'erreur** (§14, format `{code,path,message}` unique) : couche design `DESIGN_*` (14), couche analyse `VA_*` (10), couche normalisation `NORMALIZE_*` (5). Erreurs jamais bruyantes : les valeurs fautives ne sont pas réinterpolées dans le texte (F20-21).

## 6. Preuves

| Exigence | Test | Niveau |
|---|---|---|
| Construction minimale valide + arbre imbriqué | F20-01 (nesting, ordre racines, UNKNOWN absent non inventé, refus analysis vide) | PROVEN |
| DesignIR valide passe par la chaîne composée | F20-02 (`validateDesignIr` ok + `validateIr` ok sur la même racine) | PROVEN |
| Type/structure invalide rejeté | F20-03 (null/tableau, `DESIGN_TYPE_MISMATCH`, unit non supportée, hash forcé/tamponné) | PROVEN |
| Identifiants dupliqués rejetés | F20-04 (`NORMALIZE_DUPLICATE_ID` ; + référence partagée ⇒ `VA_NOT_SERIALIZABLE`) | PROVEN |
| Parent inexistant rejeté | F20-05 (`NORMALIZE_PARENT_UNKNOWN`, rien re-racine silencieusement) | PROVEN |
| Cycle rejeté | F20-06 (`NORMALIZE_CYCLE`, auto-parent ; arbre imbriqué = mono-occurrence) | PROVEN |
| Géométrie invalide rejetée | F20-07 (null/champs absents/négatifs/strings ; style ; catégorie inconnue) | PROVEN |
| NaN / Infinity rejetés | F20-08 (tous axes géométrie + viewport + style ; garde finie `Number.isFinite`) | PROVEN |
| Ordre déterministe | F20-09 (ordre d'entrée sans effet ; tri code-point, pas locale) | PROVEN |
| Hash/canonicalisation déterministe | F20-10 (sha256 recalculé indépendant ; ordre de clés sans effet ; contenu⇒hash⇒irId lié) | PROVEN |
| Mutation rétroactive impossible | F20-11 (graphe deep-frozen ; clone détaché tamponné refusé par le hash, original intact) | PROVEN |
| Entrée non mutée | F20-12 (analyse byte-identique post-normalisation ; rien d'aliasé) | PROVEN |
| Provenance conservée | F20-13 (deep-equal mais `structuredClone`, refus si absente/malformée via F16) | PROVEN |
| UNKNOWN conservé | F20-14 (écho provider déclaré ; auto-identification si UNKNOWN ; `createdAt` absent⇒UNKNOWN, horloge non appelée ; confidence jamais agrégée) | PROVEN |
| Version supportée / inconnue | F20-15 / F20-16 (`IR_SCHEMA_VERSION_UNSUPPORTED`, incohérence `IR_INCOHERENT_IR_VERSION`) | PROVEN |
| Sans réseau | F20-17 (scan + `fetch` empoisonné pendant normalize+validate) | PROVEN |
| Sans filesystem | F20-18 (0 import fs/path/os/env ; ids « chemin » inoffensifs) | PROVEN |
| Sans horloge | F20-19 (aucun `Date/random/UUID/performance` ; `Date.now` empoisonné, sortie inchangée) | PROVEN |
| Sans provider | F20-20 (aucun ollama/figma/11434/gateway ; un provider déclaré est une donnée morte) | PROVEN |
| Secrets absents des erreurs | F20-21 (valeurs fautives non réinterpolées ; erreurs bornées) | PROVEN |
| VisualAnalysis→DesignIR déterministe | F20-22 (répétition identique octet-à-octet ; champs observés verbatim, non observés absents ; 4 éléments, aucun perdu/dupliqué) | PROVEN |
| Échec en fermé sur analyse invalide | F20-23 (null/scalaire/tableau/fonction/dépassement plafond ⇒ refus structurés, jamais de throw) | PROVEN |
| Aucune seconde autorité | F20-24 (1 `KelyosIr`, 1 `validateIr`, `DesignIr`=alias unique, `validateDesignIr`/`normalizeVisualAnalysis` uniques, composition `import validateIr` obligatoire) | PROVEN |
| Régression sans régression | §8 + baseline identique F19 | MEASURED |

## 7. Sécurité (§19)

- **Fail closed** : aucune fallback implicite ; toute entrée invalide/incohérente/cyclique/surdimensionnée/non sérialisable est un refus structuré (`ok:false`, codes), jamais une troncature ni une réparation (§13/§16).
- **Aucun provider direct** : le normalizer n'appelle jamais un modèle ; un `provider` déclaré dans la provenance est une donnée echoée, pas une invocation (F20-20).
- **Aucun réseau / fs / horloge / aléa** : prouvé statiquement (whitelist d'imports 14w : exactement `./context.js`, `./intelligence.js`, `./validator.js`) et dynamiquement (fetch + Date.now empoisonnés).
- **Aucun Figma, aucun renderer HTML/CSS** : vérifié par le guard 14w (`figma|FigJam|renderHtml|innerHTML|<html|toCss|createElement|React|Vue|Tailwind` absents).
- **Aucun secret** dans logs/erreurs/IR/fixtures/rapports : erreurs citent codes/paths ; aucune interpolation de valeur fautive ni lecture de `DATABASE_URL`/tokens.
- **Sûreté structurelle** : plafonds déterministes `DESIGN_MAX_ELEMENTS` (2000) et `DESIGN_MAX_DEPTH` (64) — dépassement = refus, jamais tronquage (F20-23).

## 8. Régression F19 → F20

| Mesure | F19 | F20 | Delta |
|---|---|---|---|
| tsc -b | EXIT 0 | EXIT 0 | — |
| tests | 591 | **669** | +78 |
| suites | 164 | **188** | +24 |
| pass | 574 | **652** | +78 |
| fail | 0 | **0** | — |
| skipped | 17 | 17 | — |

Delta entièrement expliqué : +77 tests F20 + 1 guard 14w = **+78** ; +24 suites = 24 describes F20-01..F20-24. **Aucun test supprimé, désactivé ni affaibli.** Un seul guard existant a été **régularisé sans affaiblissement** : F17-20, la liste d'importateurs autorisés de `validator.js` passe de `[document.ts, index.ts]` à `[design.ts, document.ts, index.ts]`, car §14 **exige** que `design.ts` compose `validateIr` (motif identique à celui accepté pour `document.ts` en F19). L'invariant « rien hors de `packages/contracts` n'importe `validator.ts` directement » est conservé.

## 9. Guards (§21)

- **Ajouté — 14w** (suite architecture 22→23) : pureté de `design.ts` (pas de réseau/fs/db/env/horloge/aléa), absence de provider vision / Figma / renderer HTML-CSS / exécution de code, unicité d'autorité (import de `validateIr` + `hashContent` obligatoires ; zéro re-déclaration de `KelyosIr`/`Provenance` ; `DesignIr` via `Omit` ; pas de classe `*Validator`), whitelist d'imports exacte `[./context.js, ./intelligence.js, ./validator.js]`, **aucun câblage runtime** (scan de consommateurs `normalizeVisualAnalysis|validateDesignIr|VisualAnalysis|DesignPayload|DesignIr` sur governor/runtime/services/routing/tools/core = `[]`), ré-export barrel.
- **Gardés intacts** : 14s, 14t, 14u, 14v (F19).
- **Régularisé sans affaiblir** : F17-20 (voir §8).

## 10. Limitations classées (§23, honnêteté)

- **BLOCKED** : réutiliser une **vraie** analyse visuelle de modèle. La capacité `vision` existe mais ne produit que des `AiResult` via la frontière Ollama préexistante ; le chemin `vision provider → VisualAnalysis → DesignIR → Governor` n'est **pas** câblé (conforme §14) et **aucun modèle vision certifié** n'est prouvé installé. Rien de ce BLOCKED n'a été converti en PASS.
- **NOT_PROVEN** : qu'un modèle comprenne réellement une interface (les fixtures sont des exemples structurels synthétiques, **jamais** des images) ; fidélité d'un DesignIR normalisé vs sortie d'un vrai outil de design (Figma/bibliothèques de composants non intégrés §17/§18) ; exactitude d'un renderer/adapter (aucun renderer n'existe — hors F20) ; performance à grand volume d'éléments au-delà des plafonds ; inférence de coordonnées/espacement depuis des pixels (aucune IO image en F20).
- **MEASURED** : baseline, régression, `tsc -b` EXIT 0, SHA256 legacy.
- **UNKNOWN** : aucun — toute question ouverte est classée BLOCKED ou NOT_PROVEN ci-dessus.

## 11. Backlog (uniquement les éléments réellement identifiés — non implémentés)

1. Câbler `VisualAnalysis` (issu d'un vrai modèle vision certifié) → `DesignIR` sous contrat explicite d'une phase future.
2. Adapters/renderers `DesignIR → Artifact/Exécution` (HTML/CSS/Figma) en aval du Validator uniquement.
3. Systèmes de tokens (spacing/typographie/couleur) et catégorie `COMPONENT` dès qu'un vrai système de composants est justifié.
4. Ingest d'image + fidélité coordonnées/OCR (BLOCKED/NOT_PROVEN en F20).
5. Documenter la striccté « référence partagée = cycle » de `isSerializable` (F16) — décision only, aucun changement de code.
6. Persistance des DesignIR + pont Knowledge.

## 12. Legacy

`OS2/OS2` : aucun accès en écriture, aucune lecture comme dépendance, aucune copie. Vérification §24 : `OS2\.env` SHA256 = `C7EEAF90063A98AF00E1820D6DAAC43947E6B3A7BB8D3E08C3B62BB92585CF5C` — **inchangé, INTACT**. (Hash comparé ; aucun secret affiché.)

## 13. STOP

**STOP = TRUE.** FOUNDATION-20 terminée. **FOUNDATION-21 : NOT STARTED.** Aucune implémentation supplémentaire dans ce cycle ; zéro dépendance installée ; aucun modèle vision ajouté ; aucun Figma ; aucun renderer ; aucun câblage runtime. Attendre l'analyse de l'architecte principal du présent rapport.
