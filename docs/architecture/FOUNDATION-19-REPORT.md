# FOUNDATION-19 — REPORT — DOCUMENT ENGINE FOUNDATION

Mode : STRICT / FORENSIC / EVIDENCE-FIRST. Périmètre : contrat FOUNDATION-19 §1–§29, rien d'autre.

## 1. Verdict

**A**

Justification factuelle : audit préalable réalisé (§2), absence de doublon démontrée, DocumentIR défini comme payload du root unique, provenance F16 réutilisée sans seconde abstraction, extraction déterministe réellement exécutée sur octets et prouvée par tests (54 tests F19, 0 fail), validation déterministe composée via `validateIr` (F17) sans seconde autorité, erreurs structurées sans réparation silencieuse, absence de réseau/provider/filesystem arbitraire démontrée statiquement et dynamiquement, `tsc -b` EXIT 0, régression 591 tests / 0 fail, legacy OS2/OS2 intact (SHA256 vérifié). Toutes les limites sont classées honnêtement (§9) ; aucun PASS n'a été fabriqué.

## 2. Audit préalable (avant toute modification)

- État de départ mesuré : `tsc -b` EXIT 0 ; **536 tests / 148 suites / 519 pass / 0 fail / 17 skipped** — identique au final F18, aucune dérive.
- Grep vNext (`packages|services|tests`, hors legacy) : `DocumentIR|DocumentSource|DocumentParser|DocumentExtractor|pdfjs|pdf-parse|%PDF` → **0 occurrence**. Aucune capacité documentaire préexistante ; rien à réutiliser, rien à dupliquer.
- Dépendances : racine = `typescript` + `@types/node` uniquement ; `packages/core` = **zéro dépendance** ; seule dépendance runtime du monorepo = `pg` (packages/data). **Aucune bibliothèque PDF n'existe** → décision §23 documentée au §4.
- `packages/core/src/index.ts` : identité « deterministic tools… No model, no network » → placement naturel de l'extracteur. Le tsconfig de `core` référence déjà `../contracts` ; liens workspace `node_modules/@kelyos/*` présents.
- Fixtures existantes : uniquement sous `OS2/OS2` (legacy IMMUTABLE, interdit comme dépendance implicite §22) → fixtures vNext créées (§2).
- Tests existants sur `IR_TYPES` : assertions par `includes` seulement → ajout additif `"DOCUMENT"` sans risque de régression (vérifié a posteriori : F16 50/50).

## 3. Modifications

**Créés** :
- `packages/contracts/src/document.ts` — contrat DocumentIR (payload + validateurs de couche, codes `DOCUMENT_*`, version `f19.1`).
- `packages/core/src/document.ts` — extracteur déterministe bytes→DocumentIR (`extractDocument`), `node:zlib` + `node:crypto` uniquement.
- `tests/fixtures/f19-fixtures.mjs` — constructeurs PDF synthétiques minimaux et déterministes (§19 : simple, multi-page avec /Kids inversé, FlateDecode, /Info, variantes malformées).
- `tests/unit/foundation-19.test.mjs` — 54 tests, groupes F19-01..F19-16.
- `docs/architecture/FOUNDATION-19-REPORT.md`, `docs/architecture/kelyos_vnext_foundation_19.json`.

**Modifiés** :
- `packages/contracts/src/intelligence.ts` — additif strict : `IR_TYPES` + `"DOCUMENT"` (commentaire de doctrine F16 étendu). Aucun champ, aucun validateur, aucun comportement existant modifié.
- `packages/contracts/src/index.ts` — barrel +1 ligne (`export * from "./document.js"`).
- `packages/core/src/index.ts` — +1 `export * from "./document.js"`.
- `tests/unit/architecture.test.mjs` — guard **14v** ajouté ; régularisation de 14s : le scan « re-déclaration » exige désormais une **forme de définition** (`interface|type|class KelyosIr… [{=]`) — un import `type KelyosIr,` n'est pas une déclaration concurrente. L'invariant d'origine est **conservé, non affaibli**.
- `tests/unit/foundation-17.test.mjs` — F17-18 : même régularisation « définition vs import » ; F17-20 : la liste d'importateurs autorisés de `validator.js` devient `[barrel, document.ts]` car §15 **exige** que la couche documentaire compose `validateIr`. Aucun test supprimé ni désactivé.

**Supprimés** : aucun. **Intacts** : Governor, Gateway, `decideAdmission()`, OllamaProvider, ResourceGovernor, Authorization, ExecutionProof, orchestration runtime, validator.ts, knowledge.ts, context.ts, OS2/OS2 legacy.

## 4. Architecture — chemin documentaire réel

```
DOCUMENT SOURCE (bytes abstraits, jamais un chemin)
↓  extractDocument() — @kelyos/core, CPU pur (node:zlib, node:crypto)
DOCUMENT ADAPTER / EXTRACTOR (scannage d'objets PDF, streams bruts ou FlateDecode,
opérateurs texte BT/ET/Tj/TJ/'/" T*/Td/TD, /Info réel)
↓  KelyosIr { irType:"DOCUMENT", payload: DocumentPayload }
DETERMINISTIC VALIDATION — validateDocumentIr() : compose validateIr (F17, autorité
unique) puis invariants du payload ; codes DOCUMENT_* ; version f19.1
↓
VALIDATED DOCUMENT IR
→ KNOWLEDGE-COMPATIBLE REPRESENTATION : contrat seulement (le payload est
sérialisable/validable ; aucune transformation Document→Knowledge automatique, §13)
```

**Décisions documentées (§3/§23)** :
- **PDF retenu** : format pertinent du contexte KelyOS et techniquement supportable sans dépendance externe. **Zéro dépendance installée** (scan §4 : aucune lib PDF existante ; l'écriture d'un extracteur borné en CPU pur est le chemin minimal honnête). L'installation d'une bibliothèque externe aurait été une décision d'architecture spéculative masquée en « outil ».
- **DocumentIR n'est PAS une nouvelle autorité IR** : c'est le payload concret d'un `irType "DOCUMENT"` du root F16 — doctrine F16 verbatim (« an additive payload… never a second IR authority »).
- **Cohérence par construction** : les champs racine `provider/model/modelVersion` **ÉCHOT** la provenance appelante ; l'engine ne s'auto-identifie (`kelyos-core` / `pdf-text-extract-v1`) que là où la provenance est `UNKNOWN`. Découverte réelle en test : la politique de cohérence F17 (`IR_INCOHERENT_PROVIDER`) a **refusé** la première version de l'engine — c'est la preuve que le validator fonctionne ; l'engine a été corrigé, pas le validator.
- **Garde-fous structurels** : entrée = `Uint8Array` (une chaîne de type chemin est refusée `DOC_INPUT_INVALID` — l'engine n'est jamais une primitive d'accès filesystem) ; plafond d'octets refusé sans troncature ; plafond `%%EOF` ; `/Count` vs `/Kids` incohérent refusé ; références non résolues refusées ; **les échecs par page** (stream corrompu, /Contents manquant) deviennent des `extractionWarnings` **explicites** et la page reste vide — jamais de texte inventé (décision §7 : erreur explicite + traçabilité ; le document partiellement extractible reste honnête car les warnings sont validables et non vides).

## 5. Preuves

| Exigence | Preuve | Niveau |
|---|---|---|
| Contrat DocumentIR défini et sérialisable | document.ts ; F19-02/03 (dont rejet `DOCUMENT_NOT_SERIALIZABLE`) | CONTRACT-PROVEN |
| Unicité autorité IR | F19-15 : exactement 1 `interface KelyosIr` et 1 `function validateIr` ; `DocumentIr` = alias `Omit<KelyosIr…>` ; guard 14v | PROVEN |
| Validation sans bypass | F19-14 : composition statique `import { validateIr }` ; racine violée ⇒ échec même avec payload valide ; engine jamais auto-certifié (`validationStatus:"UNVALIDATED"`, unique assignation) | PROVEN |
| Provenance réutilisée (pas de 2ᵉ système) | F19-04 : deep-equal de la provenance appelante, `structuredClone` (pas d'aliasing), aucun appel `makeProvenance` dans l'engine | PROVEN |
| UNKNOWN jamais inventé | F19-05 : champs /Info absents = ABSENTS (clés = `["formatVersion"]` seulement) ; `createdAt` absent ⇒ `UNKNOWN` ; métadonnées présentes copiées verbatim | PROVEN |
| Hash contenu déterministe | F19-06 : `sourceHash` = sha256 recalculé indépendamment sur les octets exacts ; `irId = doc_+hash[0..16]` ; contenus distincts ⇒ hashes distincts | PROVEN |
| Ordre documentaire stable | F19-07 : pages suivent `/Kids` (fixture à Kids inversés), indices blockIndex/elementIndex contigus, FlateDecode ≡ brut | PROVEN |
| Répétabilité bit-à-bit | F19-08 : deux extractions mêmes entrées ⇒ `JSON.stringify` identique + deepEqual | PROVEN |
| Fail-closed entrées invalides | F19-09 : chaîne-chemin, vide, non-PDF, trop volumineux ⇒ refus structurés ; aucun fallback | PROVEN |
| Documents malformés | F19-10 : tronqué, sans /Root, /Count incohérent, /Kids non résolu ⇒ refus ; stream corrompu / /Contents manquant ⇒ warnings explicites, page vide | PROVEN |
| Absence de mutation silencieuse | F19-11 : octets et provenance inchangés post-extraction ; mutation post-extraction de la provenance appelante sans effet sur l'IR | PROVEN |
| Absence de réseau | F19-12 : scan statique + fetch empoisonné pendant extraction réussie | PROVEN |
| Absence de provider IA | F19-13 : import whitelist `[ @kelyos/contracts, node:crypto, node:zlib ]` ; aucun nom de provider dans le code exécutable | PROVEN |
| Absence de filesystem arbitraire | F19-16 : aucun `node:fs`/`process.cwd`/`process.env` ; seuls des octets abstraits entrent ; erreurs ne renvoient jamais le contenu | PROVEN |
| Régression sans régression | §7 ci-dessous + baseline identique F18 avant modification | MEASURED |

## 6. Tests

- Avant : 536 / 148 / 519 / 0 fail / 17 skipped (F18 final, vérifié en début de phase).
- Suite F19 seule : **54 tests, 54 pass, 0 fail** (groupes F19-01..F19-16, noms mappés §18).
- Après : voir §7.

## 7. Régression F18 → F19

| Mesure | F18 | F19 | Delta |
|---|---|---|---|
| tsc -b | EXIT 0 | EXIT 0 | — |
| tests | 536 | **591** | +55 |
| suites | 148 | **164** | +16 |
| pass | 519 | **574** | +55 |
| fail | 0 | **0** | — |
| skipped | 17 | 17 | — |

Delta expliqué : +54 tests F19 + 1 guard 14v = +55 ; +16 suites = 16 describes F19-01..F19-16. Aucun test supprimé, désactivé ou affaibli. Deux guards F17 ont été **régularisés** (sans être dévoyés de leur objet) : F17-18 distingue désormais définition vs import de type ; F17-20 autorise explicitement le frère compositionnel `document.ts` — exigence directe de §15. Les invariants protégés (autorité unique, surface d'import unique vers l'extérieur de contracts) restent vérifiés.

## 8. Sécurité

- **Filesystem** : l'engine ne peut pas ouvrir de chemin — une chaîne est refusée (F19-09/16, PROVEN). Aucun `node:fs` dans les deux modules (guard 14v).
- **Réseau** : aucune primitive réseau ; fetch empoisonné n'altère pas l'extraction (F19-12).
- **Provider/Ollama/cloud** : imports whitelist CPU-purs uniquement (F19-13, 14v). L'interdiction §12 est structurellement verrouillée.
- **Secrets / logs** : aucune nouvelle surface de log ; les issues citent ids/longueurs, jamais le contenu (F19-16 : marqueur de contenu absent des erreurs ; §17 respecté).
- **Malformations / volumétrie** : entrées binaires invalides et surdimensionnées refusées avec codes structurés (DOC_*) ; pas de décompression non plafonnée : refus avant parsing au-delà de `maxBytes` (défaut 8 MiB).
- **Déterminisme** : pas d'horloge, pas d'aléa, pas d'UUID (scan 14v + F19-06/08).

## 9. Limites classées (honnêteté §25)

- **BLOCKED** : réutilisation du DocumentIR dans une inférence réelle — hérité F16/F18 : Ollama UP, 0 modèle certifié installé ; le chemin Document→Context→AIRequest→Governor n'existe pas et n'a **pas** été câblé (conforme §14).
- **NOT_PROVEN** : fidélité d'extraction sur **PDF réels du commerce** — les fixtures sont des PDF synthétiques conçus en phase ; xref/tables d'objets, chiffrement, object streams, formulaires, polices au-delà Latin-1/UTF-16BE, tableaux, images, coordonnées/localisation ne sont **pas** prouvés (non implémentés, non simulés) ; performance à grande échelle ; dérivation Document→Knowledge (hors F19).
- **MEASURED** : baseline/régression, SHA256 legacy.
- **UNKNOWN** : aucun — toute question ouverte a été classée BLOCKED ou NOT_PROVEN ci-dessus plutôt qu'ignorée.

## 10. Backlog (strictement hors périmètre démontré)

1. Transformation DocumentIR→`KnowledgeRecord`/chunking (la « representation knowledge-compatible » de §2 est contrat-only en F19 ; F13 interdit l'automatisme).
2. Parsing basé table xref + object streams + fichiers linéarisés ; prise en charge de filtres additionnels (ASCII85 etc.) ; gestion chiffrement.
3. Extraction structurée avancée : coordonnées, titres→arborescence, tableaux, images ; OCR (cloud interdit §12 — local uniquement, phase future).
4. Formats non-PDF (TXT/MD/DOCX/HTML) : la liste `DOCUMENT_SOURCE_FORMATS` est extensible en additif.
5. Câblage runtime Document→Context→AIRequest — uniquement sous contrat explicite d'une phase future (garde 14v le refuse tant qu'il n'existe pas).
6. Persistance des IR documentaires (aucune DB câblée, volontairement).

## 11. Legacy

`OS2/OS2` : aucun accès en écriture, aucune lecture comme dépendance, aucune copie. Vérification §22 : `OS2\.env` SHA256 = `C7EEAF90063A98AF00E1820D6DAAC43947E6B3A7BB8D3E08C3B62BB92585CF5C` — **inchangé, INTACT**. (Le hash est comparé ; aucun secret affiché.)

## 12. STOP

**STOP = TRUE.** FOUNDATION-19 terminée. FOUNDATION-20 non commencée ; aucune implémentation supplémentaire proposée dans ce cycle ; aucune dépendance installée ; aucun modèle ajouté ; aucun câblage runtime ajouté. Attendre l'analyse de l'architecte principal du présent rapport.
