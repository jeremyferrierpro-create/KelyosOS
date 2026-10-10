# FOUNDATION-17 — KelyOS IR + Validator Foundation — RAPPORT

## 1. Verdict

**A** — Socle IR + Validator Foundation établi, certifié par preuves déterministes.
Aucune exigence critique convertie arbitrairement en PASS ; les limites externes sont
classées précisément en §13/§15.

## 2. Objectif

Construire exclusivement le socle commun `SOURCE → MODEL/TOOL RESULT → KELYOS IR →
VALIDATOR → VALIDATED IR → ADAPTER/RENDERER → ARTIFACT` : une seule autorité IR,
un Validator Foundation déterministe, provider-agnostic, sans exécution ni autorisation.
Aucun sous-système F18+ (Vision/RAG/Agents/Document/Graph/UI…) n'a été implémenté.

## 3. Audit préalable (SOURCE OF TRUTH : CODE > TESTS > CONTRATS > RAPPORT F16)

Baseline avant modification (mesurée, pas supposée) :

- `tsc -b` : **EXIT 0** ;
- `npm test` : **439 tests / 110 suites / 422 pass / 0 fail / 17 skipped** — identique au F16 final, dérive nulle.

### IR existant (avant F17)

- Autorité unique : `interface KelyosIr` déclarée **seulement** dans
  `packages/contracts/src/intelligence.ts` (grep exhaustif hors `OS2/OS2` et dist ;
  guard 14s verrouille déjà toute re-déclaration dans governor/runtime/services/routing/tools/core).
- Champs avant F17 : `irVersion`, `irType` (discriminant IR_TYPES), `sourceIds`,
  `provider`, `model`, `modelVersion`, `createdAt`, `confidence`, `validationStatus`,
  `payload`. **Pas d'identifiant d'instance (`irId`), pas de champ `provenance`,
  pas de liste de versions de schéma supportées.**
- Validation existante : `validateKelyosIr` structurelle (fail-closed, pure, sans LLM).
- Consommateurs réels : barrel `index.ts` (`export *`), guard 14s, tests F16 uniquement.
  **Aucun import de `KelyosIr` dans packages/governor, packages/runtime ou services/api.**

### Validator existant (avant F17)

- Aucune classe ni module `Validator` nulle part dans le vNext (grep : 0 résultat).
- Other-plane validators, indépendants et non fusionnés : `validateToolResult` (contracts),
  routing Layers 1/2/3 (chaînes), `validateContract` (security), `parseToolArgs` (tools).
  Aucun ne touche l'IR ; aucun effet de bord.

### Duplications

- `KelyosIr` : 1 définition. `Provenance` : 1 définition. `AiResult` : 1 définition.
  `validateIr` : 0 avant F17 — le socle manquait réellement (§9 : « créer… uniquement si
  l'audit démontre qu'il manque » — démontré).

### Constat forensic important

- `isStrOrNull` dans intelligence.ts a un **nom trompeur** (elle teste number-or-null)
  mais un **unique usage correct** (confidence de l'IR). Preuve dynamique : suite F16
  50/50 après rebuild frais. Conformément à §5 (« ne rien refactorer sans nécessité
  démontrée »), **non renommé** ; documenté ici.
- Le chemin `AI Result → Kelyos IR → Validator` **n'existait pas comme câblage
  d'exécution** avant F17 : les contrats étaient formalisés (F16) mais non consommés
  par le runtime. F17 construit le socle de validation ; le câblage d'un producteur
  d'IR relève des phases futures (§14 : ne pas implémenter).

## 4. Architecture avant F17

```
runControlledInference → Governor.decide → Gateway.request → Provider.infer
                                     ↓
                         InferenceResult (strings bruts)
                         [contrats KelyosIr/validateKelyosIr disponibles, NON câblés]
```

## 5. Architecture après F17

```
… chaîne gouvernée F15/F16 INTACTE (aucune modification) …
+ socle disponible, pur et non câblé (volontaire, §14) :
  candidate IR (inconnue) → validateIr(contexte explicite) → IrValidationResult figé
```

## 6. Kelyos IR (évolution strictement additive — F16 non cassé)

- `irId?: string` : identité d'instance (§7) — optionnelle dans le contrat de base pour
  garder valides les racines pré-F17, **exigée par la politique Foundation**.
- `provenance?: Provenance` : lignée explicite (§7/§8) — absente reste absente,
  UNKNOWN reste UNKNOWN.
- `SUPPORTED_IR_SCHEMA_VERSIONS = ["1"]` : versionnage de schéma **explicite**.
- `isSerializable` exportée : une seule autorité de sérialisabilité structurelle.
- Preuve non-régression : le suite F16 (dont F16-13 `validateKelyosIr`) passe inchangée.

## 7. Validator Foundation (`packages/contracts/src/validator.ts`, nouveau)

Entrée : `validateIr(input, context?)` → `IrValidationResult extends ValidationResult`
avec `issues: {code, path, message}[]` + `warnings` + `validatorVersion: "f17.1"`.
Résultat **Object.freeze** (aucune mutation en aval possible).

Contrôles §9 dans l'ordre fixe (déterminisme) :
1. structure manifestement invalide (`IR_NOT_OBJECT`) ;
2. **composition** de l'autorité structurelle de base `validateKelyosIr`
   (`IR_BASE_STRUCTURE_INVALID`) — pas de duplication des règles enum ;
3. identité d'instance (`IR_IDENTITY_MISSING` / `IR_IDENTITY_INVALID`, chemin `irId`) ;
4. version de schéma connue (`IR_SCHEMA_VERSION_UNSUPPORTED`) ;
5. provenance selon contrat (`IR_PROVENANCE_INVALID`) si présente ;
6. cohérence interne provider/model/irVersion racine ↔ provenance
   (`IR_INCOHERENT_*`) — **UNKNOWN ne clash jamais** ;
7. invariants déclarés (validationStatus non-VALIDATED ⇒ warning, jamais réécriture) ;
8. sérialisabilité de l'IR entier (`IR_NOT_SERIALIZABLE`).

Contexte explicite `{requireIdentity, supportedVersions}` ; défauts documentés dans le
code, **jamais** lus dans l'environnement (§12).

**Validation ≠ réparation (§10)** : `validateIr` ne mute jamais l'entrée ; **aucune
fonction `repair()` n'existe** en F17 (prouvé statiquement) — si elle devient nécessaire
elle devra être séparée explicitement.

**Validation ≠ autorisation (§4.5)** : aucun code, aucune permission, aucune décision
Governor dans le module ; la séparation Governor/authorization prouvée en F16 reste
inchangée (fichiers governor non touchés).

**Validation ≠ exécution (§4.4)** : module pur ; gardes statiques + dynamique §15.

## 8. Invariants

- Une seule autorité IR : 1 définition de `KelyosIr` (guard 14s + test F17-18).
- Une seule autorité `validateIr` + zéro classe `*Validator` parallèle (guard 14t + F17-19).
- Provider-agnostic : `validator.ts` n'importe que `./index.js` (type) et
  `./intelligence.js` (preuve dynamique F17-12 : liste d'imports exacte).
- Deterministic : mêmes entrée+contexte → résultat identique, ordre d'erreurs stable,
  **aucune source de temps** dans le module (F17-10).
- `ValidationResult` F16 cohérent : `ok`/`errors` conservent leur sens ; extensions
  additives uniquement (§23-9).
- Aucun bypass : le socle n'est branché à aucune porte d'exécution ; `runControlledInference`,
  governor, gateway **non modifiés** (git-visible : hors liste de fichiers modifiés).

## 9. Tests (`tests/unit/foundation-17.test.mjs`)

F17-01 → F17-20 couverts, **55 tests, 55 pass, 0 fail**. Chaque exigence §15 a son
bloc nommé. Points notables :
- F17-11 : `globalThis.fetch` empoisonnée → validation inchangée (preuve dynamique) ;
- F17-15 : `structuredClone` avant/après identiques sur IR valide ET invalide ;
- F17-16 : sentinelle secrète dans le payload n'apparaît jamais dans le résultat ;
- F17-12 : layering prouvé — `validateKelyosIr` accepte `irVersion:"2"` (structure)
  que `validateIr` refuse (politique) : composition, pas duplication.

## 10. Régression

| | F16 (final) | F17 (final) | Delta |
|---|---|---|---|
| tsc -b | EXIT 0 | **EXIT 0** | — |
| tests | 439 | **495** | +56 (55 F17 + 1 guard 14t) |
| suites | 110 | **130** | +20 (20 describes F17) |
| pass | 422 | **478** | +56 |
| fail | 0 | **0** | — |
| skipped | 17 | **17** | 0 (aucun test désactivé) |

Aucun test supprimé, aucun test désactivé, aucune régression.
Suite d'architecture : 19 → **20** (14s intact, 14t ajouté).

## 11. Architecture guards

Seul guard nécessaire ajouté : **14t** — pureté du Foundation (pas de fetch/11434/
Ollama/Governor/fs/env/horloge/eval), **composition obligatoire** de `validateKelyosIr`,
autorité `validateIr` unique, aucune classe `*Validator`, barrel unique surface
d'import. Aucun guard décoratif ; 14s (F16) conservé inchangé.

## 12. Preuves

| Affirmation | Niveau |
|---|---|
| Autorité IR unique (1 définition) | **PROVEN** (F17-18 + 14s) |
| Validator déterministe (same input → same result, sans horloge) | **PROVEN** (F17-10) |
| Aucun réseau/DB/filesystem/provider dans le Validator | **PROVEN** (F17-11..14 dynamiques+statiques, 14t) |
| Validation ≠ exécution ≠ autorisation | **PROVEN** (pureté + Governor non touché + F16-09 inchangé) |
| Identité/version/provenance explicites | **CONTRACT-PROVEN** (F17-02/03/08/09) |
| Erreurs structurées exploitables (code/path/message) | **PROVEN** (F17-16) |
| Aucun repair silencieux | **PROVEN** (F17-15 + absence d'export repair) |
| Non-régression F16 | **PROVEN** (régression 0 fail) |
| Legacy intact | **MEASURED** (`OS2\OS2\.env` SHA256 = C7EEAF90…5CF5C, identique F16) |
| Production réelle d'IR par un modèle local | **BLOCKED** (hérité F16 : Ollama UP, 0 modèle CERTIFIED installé ; non contourné, §20) |
| Rendu/artifact réel depuis un IR validé | **NOT_PROVEN** (hors périmètre F17, adapters = phases futures) |
| Consommation runtime du socle | **UNKNOWN/par design** : non câblé volontairement (§14) |

## 13. Risques restants

- Le socle est **non câblé** : un IR produit par une inférence réelle n'existe pas encore
  (dépend d'un modèle installé — état mesuré F16 inchangé). Risque : divergence future au
  câblage ; mitigé par garde 14t + Validators F17.
- `ValidationResult.validatorVersion` est un champ partagé par deux couches (f16.1 / f17.1) :
  documenté, nécessaire pour distinguer la couche décisionnelle.
- Nom trompeur `isStrOrNull` conservé (see §3) : dette de lisibilité mineure, non refactorée
  sans nécessité démontrée.

## 14. Fichiers modifiés

- **Modifié** `packages/contracts/src/intelligence.ts` — additif F17 : `irId?`,
  `provenance?`, `SUPPORTED_IR_SCHEMA_VERSIONS`, export `isSerializable`. Raison : §7/§8.
- **Créé** `packages/contracts/src/validator.ts` — Validator Foundation. Raison : §9-§12
  (audit : manquait réellement).
- **Modifié** `packages/contracts/src/index.ts` — `export * from "./validator.js"` seul changement.
- **Créé** `tests/unit/foundation-17.test.mjs` — 55 tests F17-01..F17-20.
- **Modifié** `tests/unit/architecture.test.mjs` — ajout du guard 14t (19 → 20).
- **Créé** ce rapport + `docs/architecture/kelyos_vnext_foundation_17.json`.
- **Aucun fichier supprimé. `OS2/OS2` intact. Governor/Gateway/Runtime/services non touchés.**

## 15. Limites

- F17 est contractuel/déterministe : aucune capacité provider réelle n'est prouvée ici ;
  un mock n'est pas une infrastructure (§19).
- Les payload-concretizations (DocumentIR, VisualAnalysisIR…) sont préparées par extension
  `irType`/`payload` mais **non définies** — défense d'inventer des structures sans besoin réel.

## 16. Backlog / FUTURE (non codé)

`VisualAnalysisIR`, `DocumentIR`, `DesignIR`, `GraphIR`, `DataIR`, `ProjectIR`,
`ArtifactIR` ; adapter/renderer post-validation ; câblage runtime
`AiResult → producteur d'IR → validateIr` ; registre de versions de schéma multi-âges ;
`repair()` explicitement séparée si un besoin démontré apparaît.

## 17. Verdict final

**A** — KelyOS IR + Validator Foundation : socle unique, déterministe, provider-agnostic,
pur, sans réparation silencieuse, sans fusion validation/autorisation/exécution,
régression F16 intacte (0 fail), `tsc -b` EXIT 0, legacy INTACT. Les éléments non
démontrables hors périmètre sont classés BLOCKED/NOT_PROVEN/UNKNOWN sans conversion.

## 18. STOP

**STOP = TRUE.** FOUNDATION-18 non commencée. Attendre l'analyse du rapport par
l'architecte principal.
