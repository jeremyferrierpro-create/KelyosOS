# FOUNDATION-18 — Context / Knowledge Foundation — RAPPORT

## 1. Objectif

Construire exclusivement le socle déterministe Context/Knowledge : contrats pour
sources de connaissance, records, provenance, portée tenant, versions, états,
sélection déterministe, assemblage et snapshot de contexte traçable/reproductible.
Chaîne conceptuelle établie contractuellement :

```
SOURCE → KNOWLEDGE RECORD → CONTEXT ITEM → CONTEXT SNAPSHOT → AI REQUEST
```

Aucun moteur futur implémenté (Document/Vision/RAG/Agents/CRM/ERP — §17-§19).
Le non-câblage runtime décidé en F17 est **respecté et renforcé** (§16) : aucune
modification de `AiResult → KelyosIr → Validator`.

## 2. Audit initial (avant toute modification)

Baseline mesurée : `tsc -b` **EXIT 0** ; `npm test` **495/130/478/0/17** — identique
au F17 final, dérive nulle.

- Contrats F16 (`intelligence.ts`), Validator F17 (`validator.ts`), exports barrel inspectés.
- Recherche de doublons : `KnowledgeSource|KnowledgeRecord|ContextItem|ContextSnapshot|ContextPolicy|KnowledgeStore|ContextStore|ContextBuilder|buildContext` → **0 résultat** dans packages/services : le socle manquait réellement ; aucun équivalent à préserver.
- Autorités existantes réutilisables identifiées :
  - **Provenance** F16 (`Provenance` + `validateProvenance` + sentinel `UNKNOWN`) → réutilisée, **pas de second système de provenance** (§8) ;
  - **Tenant** : principe `TENANT_MISSING` déjà autorité dans contracts (lignes 351/552/628 de index.ts) et `resolveTenant` assigné serveur dans orchestration → F18 prolonge ce principe, jamais de fallback client ;
  - **Hash canonical** : pattern repo établi `createHash("sha256")` + clés triées (orchestration.ts `canonical/planHash`) → réaligné, avec pré-vérification `isSerializable` (ne jamais hasher une représentation non déterministe, §13) ;
  - **Sérialisabilité** : `isSerializable` (autorité unique F16/F17) réutilisée.
- Accès directs fs/DB/réseau dans le futur périmètre : aucun existant.
- Bypass Governor : Governor/Gateway/runtime non touchés ; vérifié en sortie (guard 14u).
- Tests F16/F17 : 50 + 55 + 20 suites vérifiés passants avant modification.

## 3. Architecture avant

Chaîne gouvernée F15/F16 intacte ; contrats IR/Validator F17 non câblés ;
**aucune représentation contractuelle du contexte** : `AIRequest.context` (F16)
n'était qu'un `readonly {sourceId, summary?}[]` sans définition de ce que désigne
`sourceId`, sans tenant, sans snapshot.

## 4. Architecture après

```
KnowledgeSource ─┐
                 ├─(validate structurels, knowledge.ts)
KnowledgeRecord ─┘
      ↓  buildContextSnapshot(policy explicite, context.ts — pur)
ContextSnapshot (figé, hashé, identifiable, reproductible)
      ↘ (mapping futur vers AIRequest.context — NON câblé, phases futures)
```
Aucune fusion de concepts (§3 mission) : Source ≠ Record ≠ Item ≠ Snapshot ≠
AIRequest ≠ AiResult ≠ IR ≠ Exécution ≠ Preuve. Le snapshot n'est pas stocké :
contrat de données uniquement (persistance = phase future).

## 5. Contrats créés / modifiés

**Créés** (`packages/contracts/src/knowledge.ts`, `context.ts`, barrel only) :
- `KnowledgeSource` : sourceId (identifiant logique — pas d'uri : l'ingestion est
  un moteur futur), tenantId, kind (`DOCUMENT|DATABASE|USER_INPUT|SYSTEM|GENERATED|UNKNOWN`
  — liste DÉRIVÉE des exemples conceptuels §8 collapsed sur l'existant, incluant le
  sentinel UNKNOWN), version, status (`ACTIVE|ARCHIVED`), createdAt optionnel producteur.
- `KnowledgeRecord` : recordId, sourceId, tenantId, version, content (opaque sérialisable,
  PAS un IR), contentHash (sha256 canonical — intégrité + autorité de hash unique),
  provenance (`Provenance` F16, REQUISE comme objet ; lignée inconnue = UNKNOWN, jamais inventée),
  status (`ACTIVE|SUPERSEDED|ARCHIVED`), createdAt optionnel.
- `ContextItem` : conservations intégrales de recordId/sourceId/tenantId/version/hash/provenance
  + **copie embarquée du contenu** (immuabilité rétro-active §12).
- `ContextSnapshot` : snapshotId dérivé du contenu (`cs_ + hash[0..16]`), schemaVersion "1",
  tenantId, items figés ordonnés, snapshotHash, builtAt (`string | null` — null = UNKNOWN,
  jamais une horloge), policyId.
- `ContextPolicy` : policyId, tenantId OBLIGATOIRE (§7 aucun fallback), allowedKinds?,
  maxItems, maxContentChars, requireKnownProvenance?, selectionOrder (`RECORD_ID_ASC`, seul
  ordre supporté — un ranking sémantique serait du futur moteur §18).
- `buildContextSnapshot` : sélection → exclusions traçables (`excluded[]` avec raisons) →
  ordre déterministe → bornes (REFUS, jamais troncature) → assemblage `structuredClone` +
  `deepFreeze` → hash canonique.
- Validateurs structurels : `validateKnowledgeSource/Record/ContextItem/ContextSnapshot`
  (fail-closed, `ValidationResult`, version `f18.1`).
- Codes d'erreurs enregistrés : `CONTEXT_ERROR_CODES` (14 codes stables).

**Modifiés** : `index.ts` — 2 lignes de barrel uniquement.
**Aucune modification** : intelligence.ts, validator.ts, governor, runtime, services.

## 6. Invariants démontrés

- Une seule autorité de provenance (F16) — import, jamais re-déclaration (14u, F18-18).
- Une seule autorité IR/Validator (F16/F17) inchangée (F18-18 régresse les deux validators).
- Tenant : policy tenant explicite obligatoire ; mélange de tenants = **refus dur du build**
  (jamais un drop silencieux) ; record/source/policy tenants cohérents exigés (F18-04/05).
- Déterminisme : ordre de vérifications fixe, tri code-point `recordId`, aucune horloge
  (proof dynamique `Date.now` gelé), aucun random (F18-08..11, 14u).
- Immuabilité : snapshot/item/contenu profondément figés ; mutation de la source après
  build sans effet sur le snapshot historique (F18-07/12).
- Hash : canonicalisation à clés triées + pré-check sérialisabilité strict ; `snapshotId`
  dérivé du `snapshotHash` (identité liée au contenu) (F18-13).
- Context Policy ≠ Governor : la politique sélectionne du contexte, n'admet aucune
  ressource IA, n'exécute rien ; zéro couplage de code vérifié (F18-16/17, 14u).

## 7. Tests

`tests/unit/foundation-18.test.mjs` : F18-01..F18-18 — **40 tests, 40 pass, 0 fail**.
Aucun test artificiel hors contrat ; chaque groupe correspond à une exigence §21.
Données synthétiques uniquement : **aucun test F18 ne prétend prouver un provider,
un stockage ou une infrastructure** (§25). Points de preuve notables :
- F18-15 dynamique : `fetch` empoisonnée + `Date.now` neutralisé → build réussit quand même ;
- F18-05 : `snapshot === null` sur mélange de tenants (refus, pas filtrage) ;
- F18-12 : mutation `rec.content.text` post-build → snapshot inchangé.

## 8. Résultats

Socle Context/Knowledge : **existant réellement** (2 modules + barrel), cohérent avec
F16/F17 (réutilisation provenance/serialisable/ValidationResult), déterministe, pur,
tenant-aware, snapshot reproductible par hash.

## 9. Régression

| | F17 | F18 | Delta |
|---|---|---|---|
| tsc -b | EXIT 0 | **EXIT 0** | — |
| tests | 495 | **536** | +41 (40 F18 + 1 guard 14u) |
| suites | 130 | **148** | +18 (18 describes F18) |
| pass | 478 | **519** | +41 |
| fail | 0 | **0** | — |
| skipped | 17 | **17** | aucun test supprimé/désactivé/affaibli |

## 10. Architecture guards

Seul guard nécessaire ajouté : **14u** — pureté knowledge/context (IO/horloge/random/
provider/Governor exclus, commentaires neutralisés), dépendances de `context.ts`
strictement `{node:crypto, ./intelligence.js, ./knowledge.js}`, **interdiction de
câblage runtime prématuré** (consommateurs hors contracts = 0), ré-exports barrel,
non-ré-déclaration des autorités F16/F17. 14s/14t conservés (suite 20 → 21).

## 11. Sécurité

- Aucun secret, token, DATABASE_URL ou prompt sensible dans les contrats, les erreurs
  ou les hashs (les messages ne citent que ids/limites — F18-14) ;
- aucune nouvelle surface de logging (F18-14) ; compatibilité `sanitizeForLog` :
  inchangée car aucune logging touché ;
- `node:crypto` sha256 : computation CPU pure, pattern déjà autorisé dans le repo ;
  aucune valeur sensible hachée par le socle lui-même (contenu = données knowledge).

## 12. Provenance — 13. Tenant isolation

Voir §6 ; réutilisation intégrale du contrat F16 (§8 mission) : `UNKNOWN` reste
`UNKNOWN` ; `requireKnownProvenance` est une exigence de politique, pas une invention
de valeur. Tenant : triple vérification record↔source↔policy, refus dur du mélange.

## 14. Limites

- Le socle est contractuel/déterministe : la persistance des records, l'ingestion, le
  mapping snapshot→`AIRequest.context` et le retrieval sont des phases futures ;
- `maxContentChars` borne la taille canonique (proxy de coût), pas une mesure token
  exacte (la tokenization dépend d'un modèle — hors périmètre §15) ;
- `selectionOrder` unique `RECORD_ID_ASC` : suffisant pour F18, extensible additivement.

## 15. BLOCKED

- Réutilisation réelle d'un snapshot dans une inférence locale : **BLOCKED** (hérité
  F16 : Ollama UP, 0 modèle CERTIFIED installé — statut respecté, non contourné §15).

## 16. NOT_PROVEN

- Persistance/stabilité du plan knowledge en conditions réelles (aucun stockage branché,
  par conception §16) ;
- performance à grande échelle de `buildContextSnapshot` (non mesurée, non requise).

## 17. UNKNOWN

- Rien d'non-classé en suspens : toute origine inconnue reste le sentinel `UNKNOWN`
  du contrat (§8), jamais une valeur par défaut.

## 18. Fichiers modifiés

- `packages/contracts/src/index.ts` (+2 : barrel `knowledge.js`, `context.js`). Seule
  modification de fichier existant (justification : surface d'export unique du plan).
- `tests/unit/architecture.test.mjs` (+guard 14u).

## 19. Fichiers créés

- `packages/contracts/src/knowledge.ts` (contrats + validateurs structurels) ;
- `packages/contracts/src/context.ts` (policy + builder + canonicalisation/hash) ;
- `tests/unit/foundation-18.test.mjs` (40 tests) ;
- ce rapport + `docs/architecture/kelyos_vnext_foundation_18.json`.

## 20. Fichiers supprimés

Aucun.

## 21. Justification de chaque modification

Voir §5, §18, §19 — chaque champ de contrat porte sa justification inline (§6 mission :
aucun champ ajouté « parce que possible »).

## 22. Verdict

**A** — Context/Knowledge Foundation réellement établie : contrats cohérents F16/F17,
sélection/assemblage déterministes prouvés, provenance conservée et jamais inventée,
isolation tenant démontrée (refus dur), snapshot immuable reproductible par hash,
zéro seconde autorité, zéro bypass Governor, zéro IO cachée, régression 0 fail,
`tsc -b` EXIT 0, legacy INTACT (`OS2\OS2\.env` SHA256 = C7EEAF90…5CF5C inchangé).
Les capacités hors périmètre restent honnêtement BLOCKED/NOT_PROVEN.

## 23. STOP

**STOP = TRUE.** FOUNDATION-19 non commencée. Document Engine non implémenté.
Attendre l'audit indépendant par l'architecte principal.
