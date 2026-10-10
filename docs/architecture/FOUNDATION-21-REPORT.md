# FOUNDATION-21 — REPORT — GRAPH / DIAGRAM ENGINE FOUNDATION

Mode : STRICT / FORENSIC / EVIDENCE-FIRST. Périmètre : contrat FOUNDATION-21 §1–§30, rien d'autre.

## 1. Verdict

**A**

Justification factuelle : audit préalable réellement exécuté (§4/§5), aucun doublon architectural créé (aucun contrat Graph/Diagram préexistant ; GraphIR est un payload additif du root F16 unique), normalisation déterministe `GraphInput→GraphIR` exécutée et prouvée (55 tests F21, 0 fail), validation composée via `validateIr` (F17) sans seconde autorité, échec explicite sur entrée invalide (pas de réparation silencieuse), **politique de cycle par type de graphe** (§9 : cycle accepté par défaut, refusé uniquement pour GANTT — aucune règle DAG globale arbitraire), absence démontrée (statique + dynamique) de réseau, provider IA, Mermaid/PlantUML/Figma/FigJam, renderer HTML/CSS/SVG, filesystem, horloge et aléa, `tsc -b` EXIT 0, régression 725 tests / 0 fail, legacy OS2/OS2 intact (SHA256 vérifié). Aucune génération réelle de diagramme n'est prétendue : les fixtures sont synthétiques et le restent (§24). Aucun PASS fabriqué.

**Corrélation demandée** : l'erreur `Cannot find module './intelligence.js'` était un **diagnostic périmé du language server TypeScript**, pas une rupture de build. Le build composite `tsc -b` (EXIT 0) régénère les `.d.ts` (`dist/intelligence.js`/`.d.ts` présents) contre lesquels le serveur TS résout les imports relatifs ; `graph.ts` compile et résout `./intelligence.js` sans erreur. Diagnostic cleared.

## 2. Audit initial (avant toute modification)

- État de départ mesuré : `tsc -b` EXIT 0 ; **669 tests / 188 suites / 652 pass / 0 fail / 17 skipped** — identique au final F20, aucune dérive (§2 : le rapport ne prime jamais le code ; baseline revérifiée).
- Grep vNext (`packages|services|tests`, hors legacy) : `GraphIR|GraphPayload|GraphNode|GraphEdge|validateGraphIr|normalizeGraph|Diagram|Mermaid|PlantUML|UML|ERD|Flowchart|Gantt` → **0 occurrence**. Aucun contrat de graphe préexistant à réutiliser ou dupliquer.
- Collisions de termes classées : `edge` dans `governor/lifecycle.ts`/`reservation.ts` désigne une **transition** de machine à états (concept distinct, non une arête de graphe IR) → INCOMPATIBLE/non lié, **non touché** (§27). `cyclic/acyclic` dans `design.ts` = logique propre F20. `sequence` dans `contracts/index.ts` = valeur de séquence d'événements.
- Autorités (§5) : `KelyosIr` = 1 définition (intelligence.ts) ; `validateIr` = 1 définition (validator.ts) ; `hashContent`/`canonicalize` = autorité canonique unique F18 (context.ts) ; `Provenance`/`isSerializable`/`validateProvenance`/`makeProvenance` = autorité F16. F21 les **importe**, n'en redéclare aucune. `DesignIr` (F20) et `DocumentIr` (F19) sont des alias `Omit` — `GraphIr` suit le **même** pattern.

## 3. Baseline

| Mesure | F20 (baseline) |
|---|---|
| tsc -b | EXIT 0 |
| tests / suites | 669 / 188 |
| pass / fail / skipped | 652 / 0 / 17 |

Dérive avant modification : **néant**.

## 4. Architecture

Fichiers et responsabilités :
- `packages/contracts/src/graph.ts` (**créé**, ~618 lignes) — triple rôle : (a) contrats `GraphPayload`/`GraphNode`/`GraphEdge`/`GraphInput`, (b) normalisation déterministe `normalizeGraph`, (c) validateurs de couche `validateGraphIr` + `validateGraphInput`. CPU pur sur données plates ; **aucun import IO** (ni `node:*`, ni fs, ni réseau).
- `tests/unit/foundation-21.test.mjs` (**créé**) — 55 tests, 27 suites, groupes F21-01..F21-27.
- `packages/contracts/src/intelligence.ts` (modifié, additif strict) — `IR_TYPES` + `"GRAPH"`.
- `packages/contracts/src/index.ts` (modifié) — barrel +1 (`export * from "./graph.js"`).
- `tests/unit/architecture.test.mjs` (modifié) — guard **14x**.
- `tests/unit/foundation-17.test.mjs` (modifié) — allow-list F17-20 + `graph.ts`.

**Aucun module `core`** : contrairement à F19 (parse des octets via `node:zlib`), F21 ne fait aucune IO. La normalisation est une transformation pure de données → elle vit dans `@kelyos/contracts`, aux côtés de l'autorité `validateIr` qu'elle compose (même placement que F20). Décision honnête, plus petite que « créer un faux moteur core ».

Chemin conceptuel (§3) :
```
MODEL / TOOL (futur)           → HORS F21 (aucune génération IA ; BLOCKED/NOT_PROVEN §12)
GRAPH INPUT (plat, ids, non   → validateGraphInput (F16 Provenance requise)
  ordonné, cycles possibles)
↓  normalizeGraph() — CPU pur, tri code-point, identité d'arête dérivée, échec explicé
GRAPH IR (nodes+edges canoniques, Politique de cycle = f(kind), pas de DAG global)
   → KelyosIr { irType:"GRAPH", payload: GraphPayload }
↓  validateGraphIr() : compose validateIr (F17 autorité unique) + invariants GRAPH_*
VALIDATED GRAPH IR
→ futur renderer / Mermaid / Figma / Artifact : CONTRÔLÉ PAR GUARD, NON CÂBLÉ (§18/§22)
```

## 5. GraphIR

- **GraphIr** : `type GraphIr = Omit<KelyosIr,"irType"|"payload"> & { irType:"GRAPH"; payload: GraphPayload }` — **alias de narrowing, pas une racine concurrente** (§5). Preuve : guard 14x + F21-26 imposent `Omit<KelyosIr` et zéro `interface GraphIr`.
- **GraphPayload** : `kind` (l'un des 8 types ; ne fait que **qualifier l'intention** et **choisir la politique de cycle**), `nodes` (GraphNode[] **non vide**, ordre canonique trié par `nodeId`), `edges` (GraphEdge[] ; **vide autorisé** — des nœuds isolés sont un graphe valide ; ordre trié par `edgeId`), `contentHash` = `hashContent({kind, nodes, edges})` — réutilisation de la **seule** autorité canonique F18.
- **GraphNode** (§7) : `nodeId` stable, `nodeType ∈ {ENTITY,ACTION,STATE,EVENT,GROUP}` — **taxonomie minimale volontaire** (aucune ontologie gigantesque ; les 8 kinds se rapportent à ces rôles génériques), `label?` (string), `attributes?` (map de primitives JSON : nombre fini / string / booléen / null).
- **GraphEdge** (§8) : `edgeId` stable **ou dérivé du contenu** (`edge_+hash[0..16]`), `sourceId`/`targetId` **devront pointer vers des nœuds existants** (référence inconnue ⇒ rejet), `relationType ∈ {ASSOCIATION,DEPENDENCY,CONTAINMENT,TRANSITION,SEQUENCE}`, `attributes?`.
- **Graph ≠ Design** (§17) : non fusionnés ; deux payloads distincts (`irType` distincts), DesignIR = structure visuelle, GraphIR = relations/structure conceptuelle.
- **Versionnement (§15)** : `irVersion "1"` (liste `SUPPORTED_IR_SCHEMA_VERSIONS` F17 réutilisée) ; version inconnue ⇒ `IR_SCHEMA_VERSION_UNSUPPORTED` (F21-19) ; tampon de couche `GRAPH_VALIDATOR_VERSION "f21.1"`.
- **Codes d'erreur** (§13, format `{code,path,message}` unique) : couche graphe `GRAPH_*` (17), couche entrée `GI_*` (9), couche normalisation `GRAPH_NORMALIZE_*` (6). Les valeurs fautives ne sont jamais réinterpolées dans le texte des erreurs.

## 6. Validator

- **Composition, jamais contournement** (§13) : `validateGraphIr` **importe** `validateIr` (F17) — la racine est tranchée par l'autorité unique, puis la couche ajoute les invariants `GRAPH_*` payload et **re-recalcule** le hash canonique (liaison, non confiance). Guard 14x + F21-27 exigent cet import et interdisent toute redéclaration de `validateIr`/`validateKelyosIr` ou classe `*Validator`.
- **Invariant de racine refusé même si payload valide** : un `irType ≠ "GRAPH"` → `GRAPH_TYPE_MISMATCH` ; payload absent/non-tableau → refus structuré.
- **Pureté** : pas de réseau, DB, fs, provider, horloge, mutation (F21-20/21/22/23, guard 14x).

## 7. Normalisation

`normalizeGraph(input, {irId?,createdAt?})` (§14) :
1. validation de forme (`validateGraphInput`) — sinon refus structurés ;
2. unicité des `nodeId` (`GRAPH_NORMALIZE_DUPLICATE_NODE`) ;
3. plafonds (`GRAPH_MAX_NODES` 5000, `GRAPH_MAX_EDGES` 20000) — dépassement = refus, jamais troncature ;
4. résolution des arêtes : intégrité référentielle (`GRAPH_NORMALIZE_SOURCE_UNKNOWN` / `_TARGET_UNKNOWN`) + identité d'arête déterministe (fournie ou dérivée), dédoublonnage (`GRAPH_NORMALIZE_DUPLICATE_EDGE`) ;
5. **politique de cycle par kind** (§9) : `requiresAcyclic(kind)` uniquement pour GANTT ⇒ détection de cycle DFS itératif à ordre fixe ; cycle détecté = `GRAPH_CYCLE_FORBIDDEN` (jamais masqué par réordonnancement/suppression) ;
6. assemblage canonique : `nodes` triés par `nodeId`, `edges` triés par `edgeId` (tri code-point, hors locale) ; `contentHash` = `hashContent({kind,nodes,edges})` ; IR **deep-frozen** de bout en bout.
- **Défauts d'identité** : `irId = graph_+contentHash[0..16]` sauf si fourni ; `sourceIds = [input.inputId]`.
- **Cohérence par construction** (leçon F19/F20 appliquée proactivement) : les champs racine `provider/model/modelVersion` **ÉCHOT** la provenance ; auto-identification (`kelyos-core` / `graph-normalize-v1` / `f21.1`) uniquement sur `UNKNOWN` → aucun rejet `IR_INCOHERENT_*` ce cycle.
- **Aucune horloge** : `createdAt` fourni par l'appelant sinon `UNKNOWN`. **Aucune agrégation** : `confidence` racine reste `null`.
- **Entrée jamais mutée** (sortie clonée via `structuredClone`) ; aucune réparation silencieuse.

## 8. Preuves

| Exigence | Test | Niveau |
|---|---|---|
| Construction GraphIR minimale valide | F21-01 (3 nœuds, hash 64-hex, `irId` dérivé ; nodes vides refusés) | PROVEN |
| GraphIR valide passe la chaîne composée | F21-02 (`validateGraphIr` ok + round-trip + `validateIr` ok) | PROVEN |
| Node invalide rejeté | F21-03 (`GI_NODE_INVALID` entrée ; `GRAPH_NODE_INVALID` IR) | PROVEN |
| Node ID dupliqué rejeté | F21-04 (`GRAPH_NORMALIZE_DUPLICATE_NODE` ; `GRAPH_DUPLICATE_NODE_ID`) | PROVEN |
| Edge invalide rejeté | F21-05 (`GI_EDGE_INVALID` forme/objet) | PROVEN |
| Source inexistante rejetée | F21-06 (`GRAPH_NORMALIZE_SOURCE_UNKNOWN` ; `GRAPH_SOURCE_UNKNOWN`) | PROVEN |
| Target inexistante rejetée | F21-07 (`GRAPH_NORMALIZE_TARGET_UNKNOWN` ; `GRAPH_TARGET_UNKNOWN`) | PROVEN |
| Type de node inconnu rejeté | F21-08 (`GI_NODE_INVALID` ; `GRAPH_NODE_TYPE_UNKNOWN`) | PROVEN |
| Type d'edge inconnu rejeté | F21-09 (`GI_EDGE_INVALID` ; `GRAPH_RELATION_TYPE_UNKNOWN`) | PROVEN |
| Structure non sérialisable rejetée | F21-10 (fonction ⇒ `GI_NOT_SERIALIZABLE` ; `GRAPH_NOT_SERIALIZABLE`) | PROVEN |
| Déterminisme de normalisation | F21-11 (répétition byte-identique + deepEqual) | PROVEN |
| Hash identique pour structure canonique identique | F21-12 (sha256 canonique indépendant = `contentHash`) | PROVEN |
| Ordre canonique indépendant de l'entrée | F21-13 (tableaux inversés ⇒ même IR trié/hash/irId ; ordre des clés attributs sans effet) | PROVEN |
| Entrée non mutée | F21-14 (input byte-identique post-normalisation ; provenance non aliasée) | PROVEN |
| Mutation externe sans effet rétroactif | F21-15 (IR deep-frozen, écriture lève ; clone détaché tamponné ⇒ `GRAPH_HASH_MISMATCH`) | PROVEN |
| Provenance conservée | F21-16 (deep-equal mais clonée ; absente ⇒ refus F16) | PROVEN |
| UNKNOWN conservé | F21-17 (auto-identification si UNKNOWN ; écho si déclaré ; `createdAt` absent⇒UNKNOWN, horloge non appelée ; `confidence` null) | PROVEN |
| Version supportée | F21-18 (`irVersion "1"` ok) | PROVEN |
| Version inconnue rejetée | F21-19 (`irVersion "2"` ⇒ `IR_SCHEMA_VERSION_UNSUPPORTED`) | PROVEN |
| Validation sans réseau | F21-20 (scan + `fetch` empoisonné) | PROVEN |
| Validation sans filesystem | F21-21 (0 import fs/path/os/env ; whitelist imports exacte) | PROVEN |
| Validation sans horloge | F21-22 (aucun `Date/random/UUID/performance` ; `Date.now` empoisonné, sortie inchangée) | PROVEN |
| Validation sans provider | F21-23 (aucun ollama/gateway ; provider déclaré = donnée morte) | PROVEN |
| Cycle accepté quand le kind l'autorise | F21-24 (WORKFLOW + STATE cycliques ⇒ ok + validation ok) | PROVEN |
| Cycle refusé quand une contrainte l'interdit | F21-25 (GANTT cyclique ⇒ `GRAPH_CYCLE_FORBIDDEN` normalize + validator ; GANTT acyclique accepté — pas d'interdiction globale) | PROVEN |
| Aucune seconde autorité IR | F21-26 (1 `interface KelyosIr` ; `GraphIr`=alias Omit, 0 `interface GraphIr`) | PROVEN |
| Aucun second validator racine | F21-27 (1 `export function validateIr` ; `graph.ts` le compose, redéclare rien) | PROVEN |
| Régression sans régression | §11 + baseline identique F20 | MEASURED |

## 9. Sécurité (§25)

- **Fail closed** : aucun fallback implicite ; forme invalide, référence pendante, doublon, type inconnu, non-sérialisable, version inconnue, cycle interdit ⇒ refus structurés (`ok:false`, codes), jamais troncature ni réparation.
- **Aucun provider direct** : le normalizer n'appelle jamais un modèle ; un `provider` déclaré dans la provenance est une donnée échoée, pas une invocation (F21-23).
- **Aucun renderer / outil de diagramme** : guard 14x vérifie l'absence de `figma|FigJam|Mermaid|PlantUML|SVG|HTML|CSS|React|Vue|Tailwind` — le rendu est explicitement hors F21 (§18).
- **Aucun réseau / fs / horloge / aléa** : prouvé statiquement (whitelist d'imports 14x : exactement `./context.js`, `./intelligence.js`, `./validator.js`) et dynamiquement (`fetch` + `Date.now` empoisonnés).
- **Aucun secret** dans logs/erreurs/IR/fixtures/rapports : erreurs citent codes/paths ; aucune valeur fautive réinterpolée ; aucune lecture `DATABASE_URL`/token.
- **Aucune exécution arbitraire** : pas de `eval`/`new Function`/`child_process` (guard 14x).
- **Sûreté structurelle** : plafonds déterministes `GRAPH_MAX_NODES`/`GRAPH_MAX_EDGES` — dépassement = refus, jamais tronquage.

## 10. Guards (§22)

- **Ajouté — 14x** (suite architecture 23→24) : pureté de `graph.ts` (pas de réseau/fs/db/env/horloge/aléa), absence de provider IA / Figma / FigJam / Mermaid / PlantUML / renderer HTML-CSS-SVG / exécution de code, unicité d'autorité (imports obligatoires de `validateIr` + `hashContent` ; zéro re-déclaration de `KelyosIr`/`Provenance` ; `GraphIr` via `Omit`, pas d'`interface GraphIr` ; pas de classe `*Validator`), whitelist d'imports exacte `[./context.js, ./intelligence.js, ./validator.js]`, **aucun câblage runtime** (scan de consommateurs `normalizeGraph|validateGraphIr|GraphPayload|GraphInput|GraphIr` sur governor/runtime/services/routing/tools/core = `[]`), ré-export barrel.
- **Gardés intacts** : 14s, 14t, 14u, 14v, 14w.
- **Régularisé sans affaiblir** : F17-20 (voir §11).

## 11. Régression F20 → F21

| Mesure | F20 | F21 | Delta |
|---|---|---|---|
| tsc -b | EXIT 0 | EXIT 0 | — |
| tests | 669 | **725** | +56 |
| suites | 188 | **215** | +27 |
| pass | 652 | **708** | +56 |
| fail | 0 | **0** | — |
| skipped | 17 | 17 | — |

Delta entièrement expliqué : +55 tests F21 + 1 guard 14x = **+56** ; +27 suites = 27 describes F21-01..F21-27. **Aucun test supprimé, désactivé ni affaibli.** Un seul guard existant a été **régularisé sans affaiblissement** : F17-20, la liste d'importateurs autorisés de `validator.js` passe de `[design.ts, document.ts, index.ts]` à `[design.ts, document.ts, graph.ts, index.ts]`, car §13 **exige** que `graph.ts` compose `validateIr` (motif identique à ceux acceptés pour `document.ts` en F19 et `design.ts` en F20). L'invariant « rien hors de `packages/contracts` n'importe `validator.ts` directement » est conservé.

## 12. Limitations classées (§24, honnêteté)

- **BLOCKED** : réutiliser une **vraie** sortie de modèle (vraies exigences → `GraphInput` par un modèle certifié). Le plan graphe n'est **pas** câblé à un provider par F21 (§18/§19, aucun câblage prématuré) et **aucun modèle certifié** n'est prouvé produisant un `GraphInput` valide. Rien de ce BLOCKED n'a été converti en PASS.
- **NOT_PROVEN** : qu'un modèle génère correctement un diagramme à partir d'exigences réelles (fixtures = exemples structurels synthétiques, **jamais** de vraies exigences) ; fidélité d'un `GraphIR` vs sortie Mermaid/Figma/PlantUML réelle (adapters non intégrés §18) ; exactitude d'un renderer/adapter (aucun renderer n'existe — hors F21) ; performance à grand volume de nœuds/arêtes au-delà des plafonds ; layout/géométrie automatiques (aucune coordonnée, aucun rendu) ; calcul d'ordonnancement/dates Gantt (les primitives temporelles sont de la représentation uniquement ; pas de scheduler §16).
- **MEASURED** : baseline, régression, `tsc -b` EXIT 0, SHA256 legacy.
- **UNKNOWN** : aucun — toute question ouverte est classée BLOCKED ou NOT_PROVEN ci-dessus.

## 13. Backlog (uniquement ce qui appartient aux phases futures)

1. Câbler une vraie sortie de modèle certifié → `GraphInput` → `GraphIR` sous contrat explicite d'une phase future.
2. Adapters/renderers `GraphIR → Artifact/Exécution` (Mermaid/SVG/Figma) en aval du Validator uniquement.
3. Types de nœuds/relations additionnels dès qu'un besoin de diagramme concret les justifie (taxonomie gardée minimale en F21).
4. Primitives temporelles Gantt au-delà de la représentation (dates, jalons) sous un contrat d'ordonnancement explicite — **pas** de scheduler en F21.
5. Persistance des GraphIR + pont Knowledge.
6. Dérivation de layout/géométrie (relève d'une phase renderer).

## 14. Legacy

`OS2/OS2` : aucun accès en écriture, aucune lecture comme dépendance, aucune copie. Vérification §26 : `OS2\.env` SHA256 = `C7EEAF90063A98AF00E1820D6DAAC43947E6B3A7BB8D3E08C3B62BB92585CF5C` — **inchangé, INTACT**. (Hash comparé ; aucun secret affiché.)

## 15. STOP

**STOP: TRUE**

**FOUNDATION-22: NOT STARTED**

Aucune implémentation supplémentaire dans ce cycle ; zéro dépendance installée ; aucun modèle IA ajouté ; aucun renderer (Mermaid/Figma/SVG/HTML/CSS) ; aucun câblage runtime. Attendre l'analyse de l'architecte principal du présent rapport.
