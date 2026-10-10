# FOUNDATION-22 — REPORT — FIGMA / ARTIFACT ENGINE FOUNDATION

Mode : STRICT / FORENSIC / EVIDENCE-FIRST. Périmètre : contrat FOUNDATION-22 §0–§31, rien d'autre.

## 1. Verdict

**A**

Justification factuelle : audit préalable réellement exécuté (§2), **aucun contrat Artifact/renderer/adapter préexistant** dans l'arbre vNext (grep `Artifact|renderer|adapter|Figma|FigJam|Mermaid|PlantUML|SVG|HTML|CSS|export` sur `packages|services|tests`, hors legacy = uniquement des mentions hors périmètre dans des commentaires et l'« adapter » backend Ollama, concept distinct du Gateway), donc F22 crée un contrat **unique** et n'en duplique aucun. L'Artifact Contract est **sérialisable, déterministe, provider/Figma/filesystem/réseau/horloge/aléa-indépendant** (prouvé statiquement + dynamiquement), **dérivé d'un IR VALIDÉ via `validateIr` composé** (aucun contournement, aucun second validator), **traçable** (`sourceIrId`/`sourceIrType` LUS depuis l'IR réel, jamais pris du demandeur), **immuable** (payload deep-cloné, sortie deep-frozen), **fail-closed** (22 codes structurés). **Aucun renderer réel, aucun adapter externe, aucun accès Figma, aucun câblage runtime** : les types `FIGMA…JSON` ne sont que des **discriminants de destination** (§6) et `ArtifactRenderer`/`ArtifactAdapter` sont des **interfaces non implémentées** (§12). `tsc -b` EXIT 0, régression **765 tests / 0 fail** (+40 vs F21), legacy `OS2/OS2` intact (SHA256 vérifié). Aucune exécution externe n'est prétendue : rien de ce qui dépasse F22 n'a été converti en PASS.

## 2. État initial

Baseline revérifiée AVANT toute modification (le rapport ne prime jamais le code) :

| Mesure | F21 (baseline) |
|---|---|
| `tsc -b` | EXIT 0 |
| tests / suites | 725 / 215 |
| pass / fail / skipped | 708 / 0 / 17 |

Dérive avant modification : **néant** — la baseline mesurée est identique au final F21 annoncé.

## 3. Audit pré-modification (§2)

- Arborescence inspectée : `packages/contracts/src` (autorité F16–F21 : `intelligence.ts`, `validator.ts`, `context.ts`, `knowledge.ts`, `document.ts`, `design.ts`, `graph.ts`, barrel `index.ts`), `packages/{core,governor,routing,runtime,security,tools,data}`, `services/api`, `tests/{unit,integration,e2e,database}`.
- Recherche de code Artifact/renderer/adapter/Figma/Mermaid/PlantUML/SVG/HTML/CSS/export/génération : **aucun contrat Artifact n'existe**. Les occurrences sont (a) des commentaires de non-responsabilité dans `graph.ts`/`design.ts`/`document.ts`, (b) l'« adapter » du backend Ollama derrière la frontière Gateway (`governor/providers/ollama.ts`) — **concept INCOMPATIBLE/hors sujet** (un adapter de transport IA, pas un adapter d'artifact), **non touché** (§27).
- Interfaces/contracts existants à **réutiliser** (non redéclarés) : `KelyosIr` + `IrType`/`IR_TYPES` (intelligence.ts), `validateIr` (validator.ts, autorité racine unique F17), `Provenance`/`makeProvenance`/`validateProvenance`/`isSerializable`/`UNKNOWN` (intelligence.ts, autorité F16), `hashContent`/`canonicalize` (context.ts, autorité de hash canonique unique F18).
- Doublons d'autorité : aucun à conserver ; F22 **importe** ces autorités, n'en redéclare aucune.
- Imports IR→IO : vérifié qu'aucun IR (document/design/graph) n'accède au filesystem/réseau/Figma/provider/runtime ; F22 n'introduit aucun tel accès.
- F16–F21 propriétaires : inchangés. Décision §5/§114 : **aucun contrat Artifact n'existant**, F22 en crée **un seul**, additif.

## 4. Contrats existants (réutilisés, non dupliqués)

| Autorité | Fichier | Rôle F22 |
|---|---|---|
| `KelyosIr`, `IrType`, `IR_TYPES` | intelligence.ts | source référencée (`sourceIrId`/`sourceIrType`) ; **jamais étendue** |
| `validateIr` | validator.ts | **composée** par `buildArtifact` pour la porte IR→Artifact (§9) |
| `Provenance`, `makeProvenance`, `validateProvenance` | intelligence.ts | provenance de l'artifact (§8) — **aucun second mécanisme** |
| `isSerializable` | intelligence.ts | sérializabilité payload/metadata/artifact (§14/§5) |
| `hashContent` / `canonicalize` | context.ts | `contentHash` + `artifactId` dérivé (§13/§16) — **aucun second hash** |

## 5. Fichiers modifiés

- `packages/contracts/src/index.ts` — barrel **+1** export (`export * from "./artifact.js"`), commentaire additif. Surface d'import unique.
- `tests/unit/architecture.test.mjs` — guard **14y** ajouté + import `ARTIFACT_TYPES` depuis dist.
- `tests/unit/foundation-17.test.mjs` — allow-list **F17-20** régularisée : +`artifact.ts` (motif : §9 exige que l'Artifact Engine **compose** `validateIr` ; motif identique à document.ts/design.ts/graph.ts). L'invariant « rien hors `packages/contracts` n'importe `validator.ts` directement » est **conservé**.

`packages/contracts/src/intelligence.ts` **NON modifié** : un artifact n'est **pas** un `irType`. Aucun `"ARTIFACT"` ajouté à `IR_TYPES` → **pas de quatrième/dernière racine IR** (§20/§30).

## 6. Fichiers ajoutés

- `packages/contracts/src/artifact.ts` (créé, ~525 lignes) — Artifact Contract + builder déterministe + couche de validation artifact + interfaces `ArtifactRenderer`/`ArtifactAdapter` (**déclarées, non implémentées**). CPU pur sur données plates ; **aucun import IO** (whitelist exacte `./context.js`, `./intelligence.js`, `./validator.js`).
- `tests/unit/foundation-22.test.mjs` (créé) — **39 tests / 36 suites**, groupes F22-01..F22-35 + surface de codes.
- Le dist (`packages/contracts/dist/artifact.js`/`.d.ts`) est régénéré par `tsc -b` (artefact de build, non source).

## 7. Fichiers supprimés

**Aucun.**

## 8. Artifact Contract (§5)

`interface Artifact` — sérialisable, déterministe, indépendant provider/Figma/filesystem/réseau/horloge/aléa :

```text
artifactId      : `artifact_<contentHash[0..16]>`  (dérivé du contenu, §16)
artifactType    : l'un des 9 discriminants de destination (§6)
artifactVersion : "1" (SUPPORTED_ARTIFACT_SCHEMA_VERSIONS ; inconnue ⇒ refus)
sourceIrId      : identité de l'IR source (LUE depuis l'IR validé, §7/§19)
sourceIrType    : irType de l'IR source (Lu depuis l'IR ; doit être un IrType valide)
payload         : représentation sérialisable (écho deep-cloné du payload IR sauf override) ; JAMAIS des octets rendus
provenance      : autorité F16 UNIQUE (héritée de l'IR sinon makeProvenance)
metadata        : sac de primitives JSON (sérialisable, tri de clés sans effet)
contentHash     : hashContent sur {artifactType, artifactVersion, sourceIrId, sourceIrType, payload, metadata}
```

Conventions de nommage : camelCase + `{ok, errors, issues[{code,path,message}], validatorVersion}` **identiques** aux couches F17/F19/F20/F21. Aucune seconde convention inventée.

## 9. Relation IR → Artifact (§3/§19)

```text
IR validé (validateIr, F17)
   ↓  buildArtifact() : lis sourceIrId=ir.irId, sourceIrType=ir.irType depuis l'IR RÉEL
Artifact specification (Artifact)
   ↓  validateArtifact(artifact[, sourceIr]) : contrat + re-bind du hash + cross-check traçabilité
Artifact
   → [futur] Adapter / Renderer : CONTRÔLÉ PAR GUARD, NON CÂBLÉ (§11/§12/§27)
```

`sourceIrId`/`sourceIrType` ne sont **jamais** pris du demandeur : ils sont **lus depuis l'IR** ayant passé `validateIr`. Un `UNKNOWN`/absent ne peut donc jamais devenir une source connue (§7). Traçabilité observable : `sourceIrId → artifactId → artifactType` (§19), prouvée en F22-31.

## 10. Validation (§9)

- **Composition, jamais contournement** : `buildArtifact` **importe** et exécute `validateIr(ir)` ; si l'IR n'est pas `ok`, refus structuré (`ART_SOURCE_IR_INVALID` + les `issues` racines propagées). Aucun artifact ne naît d'un IR non validé.
- `validateArtifact` est une couche **distincte et plus étroite** (contrat de la représentation artifact), **pas** un second validateur racine : il ne re-déclare ni `validateIr` ni `validateKelyosIr`, n'introduit aucune classe `*Validator` (guard 14y + F22-29).
- Frontière explicite : `validateIr()` → IR validé → `buildArtifact`/`validateArtifact` → contrat artifact. La revalidation interne du builder (« binding, not trust ») recalcule le hash canonique.

## 11. Provenance (§8)

- Réutilisation du **seul** mécanisme F16 (`Provenance` + `makeProvenance` + `validateProvenance`). Aucun second système.
- Héritée de `ir.provenance` si présente, sinon `makeProvenance({})`.
- UNKNOWN **conservé** : `source`/`promptVersion` restés UNKNOWN ne sont pas inventés (F22-07). `confidence` racine reste `null`.
- `createdAt` absent → **UNKNOWN**, jamais une date fabriquée ; l'horloge n'est **jamais** appelée (`Date.now` empoisonné sans effet, F22-08/23).
- Auto-identification `kelyos-core`/`artifact-build-v1`/`f22.1` **uniquement** sur les champs `UNKNOWN` (leçon F19/F20/F21) ; aucune valeur fautive réinterpolée dans les messages.

## 12. Déterminisme (§13/§15/§16)

- `artifactId` et `contentHash` dérivent du **hash canonique unique** `hashContent` (F18) sur un objet canonique construit **identiquement** par le builder et le validateur.
- Interdictions absentes : `Date.now`, `new Date`, `Math.random`, `randomUUID`, `performance.now`, PID/machine-id, sortie dépendante du réseau.
- Répétition byte-identique (F22-09) ; ordre des clés metadata sans effet (canonicalize trie les clés, F22-34) ; `artifactId` distinct pour contenu distinct (F22-10).

## 13. Immutabilité (§14)

- L'IR source n'est **jamais** muté : snapshot byte-identique avant/après génération (F22-11) ; l'IR normalisé F21 est deep-frozen (écriture lève `TypeError`).
- Le payload artifact est un **clone detaché** (`structuredClone`/round-trip JSON), jamais une alias mutable de l'IR (F22-12).
- L'artifact retourné est **deep-frozen de bout en bout** (payload, provenance, metadata, objet racine).

## 14. Adapters (§10/§12)

- `interface ArtifactAdapter` : **contrat à signature déterministe** (`artifactType` + `adapt(request) → result`), **volontairement NON IMPLÉMENTÉ**. Responsabilité déclarée = traduction d'un Artifact Contract vers une cible externe/format cible (futurs FigmaAdapter/FigJamAdapter/MermaidAdapter).
- **Aucun adapter externe réel** introduit (F22-28 ; guard 14y : aucun `export function adapt/push/upload/deliver`, aucun réseau).

## 15. Renderers (§10/§12)

- `interface ArtifactRenderer` : **contrat** (`artifactType` + `render(request) → {ok, content, errors}`), **NON IMPLÉMENTÉ**. Responsabilité déclarée = matérialisation déterministe d'un artifact dans un format de sortie.
- **Aucun renderer réel** (F22-27 ; guard 14y : pas de `renderHtml|innerHTML|<html|<svg|toSvg|toCss|createElement|document.write|React|Vue|Tailwind`, aucun `export function render/materialize`).
- Séparation Adapter ≠ Renderer respectée ; aucune architecture inutile ajoutée.

## 16. Discriminants de destination (§6)

`ARTIFACT_TYPES = [FIGMA, FIGJAM, MERMAID, PLANTUML, SVG, HTML, CSS, JSON, DOCUMENT]` — **neuf déclarations**, pas neuf moteurs/validators/renderers. Un audit n'a trouvé **aucune taxonomie artifact préexistante** à conserver ; la taxonomie du contrat est donc retenue telle quelle et documentée ici.

## 17. Tests F22 (§22)

Suite : `tests/unit/foundation-22.test.mjs` — **39 tests / 36 suites**, 0 fail. Groupes :

| Groupe | Contrat prouvé | Niveau |
|---|---|---|
| F22-01 | artifact valide minimal + artifact n'est pas un `irType` | PROVEN |
| F22-02 | `artifactId` absent → `ART_ID_MISSING` | PROVEN |
| F22-03 | `artifactType` absent → `ART_TYPE_MISSING` | PROVEN |
| F22-04 | version inconnue → `ART_SCHEMA_VERSION_UNSUPPORTED` | PROVEN |
| F22-05 | source IR sans identité → refus ; `sourceIrId` absent → `ART_SOURCE_IR_ID_MISSING` | PROVEN |
| F22-06 | `sourceIrType` incohérent vs IR réel → `ART_SOURCE_IR_TYPE_INCOHERENT` | PROVEN |
| F22-07 | provenance UNKNOWN conservée | PROVEN |
| F22-08 | `createdAt` absent → UNKNOWN (horloge non appelée) | PROVEN |
| F22-09 | déterminisme bit-identique | PROVEN |
| F22-10 | `artifactId` déterministe = `artifact_<hash[0..16]>` | PROVEN |
| F22-11 | mutation IR source impossible | PROVEN |
| F22-12 | absence d'alias mutable | PROVEN |
| F22-13 | payload non sérialisable → `ART_PAYLOAD_NOT_SERIALIZABLE` | PROVEN |
| F22-14 | metadata non sérialisable → `ART_METADATA_INVALID` | PROVEN |
| F22-15 | type d'artifact inconnu → `ART_TYPE_UNSUPPORTED` | PROVEN |
| F22-16/17/18 | DOCUMENT / DESIGN / GRAPH acceptés comme sources | PROVEN |
| F22-19 | IR invalide → `ART_SOURCE_IR_INVALID` | PROVEN |
| F22-20 | validation racine obligatoire (version/base refusées) | PROVEN |
| F22-21 | aucun accès réseau (statique + `fetch` empoisonné) | PROVEN |
| F22-22 | aucun accès filesystem (whitelist imports exacte) | PROVEN |
| F22-23 | aucun accès horloge (`Date.now` empoisonné, sortie inchangée) | PROVEN |
| F22-24 | aucun accès aléatoire (`Math.random`/`randomUUID` empoisonnés) | PROVEN |
| F22-25 | aucun provider IA | PROVEN |
| F22-26 | aucun appel Figma (FIGMA = déclaration uniquement) | PROVEN |
| F22-27 | aucun renderer réel | PROVEN |
| F22-28 | aucun adapter externe réel | PROVEN |
| F22-29 | aucun second Validator | PROVEN |
| F22-30 | aucun second Artifact Authority / IR root | PROVEN |
| F22-31 | traçabilité `sourceIrId → artifactId` (IR réel F21) | PROVEN |
| F22-32 | régression DOCUMENT/DESIGN/GRAPH + `validateIr` intact | PROVEN |
| F22-33 | sérialisation round-trip + revalidation | PROVEN |
| F22-34 | déterminisme avec ordre d'entrée différent (clés metadata) | PROVEN |
| F22-35 | fail-closed (null/[]/{}/string/number, sans throw) | PROVEN |

Les tests vérifient le **contrat** (refus structurés, déterminisme, immutabilité, composition), pas la simple existence des fichiers.

## 18. Architecture guards (§23)

- **Ajouté — 14y** (suite architecture 24→25) : pureté `artifact.ts` (réseau/fs/db/env/horloge/aléa absents), absence de couplage provider IA, **absence d'intégration Figma réelle** (`@figma`/`figma.com`/`api.figma`/`from "*figma"` — le token `FIGMA` n'apparaît que comme déclaration), absence de renderer/adapter implémenté, absence d'exécution arbitraire, unicité d'autorité (compose `validateIr`, réutilise `hashContent`, ne re-déclare ni `KelyosIr`/`Provenance`, **n'étend pas `KelyosIr`** = pas de seconde racine IR, pas de `class *Validator`), **whitelist d'imports exacte** `[./context.js, ./intelligence.js, ./validator.js]`, **aucun câblage runtime** (scan consommateurs `buildArtifact|validateArtifact|ARTIFACT_TYPES|ArtifactRenderer|ArtifactAdapter|ArtifactPayload|artifact_` sur governor/runtime/services/routing/tools/core = `[]`), ré-export barrel.
- **Gardés intacts** : 14a..14x (dont 14x graph, 14w design).
- **Régularisé sans affaiblir** : F17-20 (voir §5).
- Distinction honnête codée dans 14y : « déclarer une destination (FIGMA…) » ≠ « joindre Figma ». Le guard interdit les motifs d'**intégration/exécution**, autorise les **chaînes de discriminant**.

## 19. Régression F21 → F22 (§24)

| Mesure | F21 | F22 | Delta |
|---|---|---|---|
| `tsc -b` | EXIT 0 | EXIT 0 | — |
| tests | 725 | **765** | +40 |
| suites | 215 | **251** | +36 |
| pass | 708 | **748** | +40 |
| fail | 0 | **0** | — |
| skipped | 17 | 17 | — |

Delta entièrement expliqué : **+39 tests F22 + 1 guard 14y = +40** ; **+36 suites** = 36 describes F22 (35 groupes F22-NN + 1 suite « F22 codes »). **Aucun test supprimé, désactivé ni affaibli** ; un seul guard (F17-20) **régularisé** sans affaiblissement de son invariant.

## 20. Dépendances

- **0 dépendance installée.** Whitelist d'imports de `artifact.ts` strictement `{./context.js, ./intelligence.js, ./validator.js}` — aucune nouvelle dépendance npm, aucun SDK, aucun `node:*` direct (le hash vient de `context.ts`, qui encapsule déjà `node:crypto`).
- `package.json` / lockfiles non modifiés pour les ensembles de dépendances.

## 21. Intégrité OS2/OS2 (§25)

Aucun accès en écriture, aucune lecture comme dépendance, aucune copie/import implicite, aucune récupération de secret. Vérification : `OS2\.env` SHA256 = `C7EEAF90063A98AF00E1820D6DAAC43947E6B3A7BB8D3E08C3B62BB92585CF5C` — **inchangé, INTACT** (hash comparé ; aucun contenu affiché).

## 22. BLOCKED

- Produire un **vrai** artifact externe (Figma/Mermaid/SVG/HTML/…) à partir d'une spécification artifact : **hors F22 par construction** (§11/§12/§17/§27). L'accès externe (token Figma, MCP, réseau, fs) reste un **mécanisme d'accès** d'une phase future, jamais introduit ici. Rien de ce BLOCKED n'a été converti en PASS.

## 23. NOT_PROVEN

- Fidélité d'un artifact vs une sortie réelle (Figma/Mermaid/PlantUML/SVG/HTML) : **aucun renderer/adapter n'existe** en F22 (hors périmètre).
- Rendu effectif / octets de sortie / import dans Figma : **non prouvé** (aucune implémentation ; interfaces déclarées uniquement).
- Performance à grand volume de payloads artifact : non mesurée (aucune agrégation de rendu).
- Layout/géométrie/dates : héritées des phases IR amont, non ré-éprouvées en F22.

## 24. UNKNOWN

- **Aucun** champ de contrat n'est laissé UNKNOWN par omission : toute information absente est **explicitement** UNKNOWN (provenance) ou refusée (fail-closed). Aucune question ouverte non classée : les limites sont déclarées BLOCKED/NOT_PROVEN ci-dessus.

## 25. Limites

- F22 s'arrête au **socle contractuel Artifact Engine**. La chaîne `IR → Artifact Contract` est définie et testée ; `Artifact → Adapter/Renderer → exécution externe` est **architecturalement déclarée mais non réalisée**.
- L'artifact est une **représentation**, jamais une exécution : non envoyé, non persisté, non déployé, non écrit sur disque automatiquement (§17).

## 26. Backlog (phases futures, non implémentées ici)

1. `ArtifactRenderer` concrets (MermaidRenderer, SvgRenderer, HtmlRenderer…) en aval du Validator uniquement.
2. `ArtifactAdapter` concrets (FigmaAdapter, FigJamAdapter…) derrière un mécanisme d'accès explicitement autorisé (token/MCP/réseau).
3. Brancher une vraie sortie de modèle certifié → IR → `buildArtifact` sous contrat explicite d'une phase future.
4. Persistance/delivery des artifacts + pont EventStore, sous l'autorité existante.
5. Taxonomie de destination additionnelle si un besoin concret le justifie (additif, jamais une seconde racine).

## 27. Minimal change (§26)

Strictement **additif**. Non touchés : Governor, Gateway, `decideAdmission()`, ToolRegistry, ToolExecutor, EventStore, orchestration, validator central (`validator.ts`), Context/Knowledge, Document/Vision/Graph Engines, `intelligence.ts` (aucun `irType` ajouté). Seules modifications hors ajout : barrel (+1 export), guard 14y, allow-list F17-20 (justifiée en §5).

## 28. Conclusion

Le socle contractuel, déterministe et testable de l'Artifact Engine et de ses frontières (IR / artifact / adapter / renderer / destination / validation / provenance) est **établi et prouvé**, **sans connexion externe et sans câblage runtime**. `SOURCE / IR → ARTIFACT CONTRACT → ADAPTER / RENDERER CONTRACT` est architecturalement défini et testé ; aucune exécution externe réelle n'a été introduite.

```text
F16 Governor → F17 IR+Validator → F18 Context/Knowledge → F19 Document IR
→ F20 Design IR → F21 Graph IR → F22 Artifact Contract → [STOP]
```

## 29. STOP

**STOP = TRUE**

**FOUNDATION-23 = NOT STARTED**

Aucune implémentation supplémentaire dans ce cycle ; zéro dépendance installée ; aucun modèle IA ajouté ; aucun renderer (Mermaid/Figma/SVG/HTML/CSS) ; aucun adapter externe ; aucun câblage runtime. Attendre l'analyse de l'architecte principal du présent rapport.
