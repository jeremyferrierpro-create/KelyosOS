# FOUNDATION-25 — RAPPORT D'IMPLÉMENTATION (CRM / ERP / PRODUCTION FOUNDATION)

## 1. Verdict

**A** — Le **Business Domain Foundation** est établi : modèle métier commun,
générique, déterministe, sérialisable, immuable, traçable, tenant-isolant,
fail-closed et **mono-autoritaire**. Il ne câble **aucun** runtime et ne crée
**aucune** autorité parallèle. `tsc -b --force` EXIT 0 ; suite complète verte
(**fail 0**, 926/383/909/0/17) ; guard 14ab vert ; OS2 intact.

- **Phase** : FOUNDATION-25 (socle contractuel métier).
- **Rôle** : implémenteur strict.
- **Mode** : STRICT / FORENSIC / EVIDENCE-FIRST.
- **STOP** : **TRUE** — FOUNDATION-26 = NOT STARTED.

---

## 2. Scope

Définir les **contrats métier fondamentaux** permettant de représenter, de
manière déterministe :

```text
Organisation / Tenant -> Party (PERSON|ORGANIZATION) -> PartyRole[] (Customer/Supplier/Contact/…)
   -> BusinessItem (PRODUCT|SERVICE) -> CommercialDocument (QUOTE|ORDER|INVOICE)
   -> ProductionOrder -> WorkItem -> ResourceReference
```

F25 **ne construit PAS** un CRM/ERP/Production complet : aucune exécution, aucun
workflow, aucune intégration. DOMAINES, pas RUNTIMES (§11).

---

## 3. Audit initial (avant toute modification)

- Arborescence réellement inspectée : `packages/contracts/src/*`, `packages/*`,
  `tests/*`, `docs/architecture/*`.
- Recherche des concepts métier (`Customer|Client|Contact|Supplier|Vendor|Party|
  Person|Organization|Company|Product|Service|Item|Catalog|Order|Quote|Invoice|
  Commercial|Stock|Inventory|Warehouse|Production|WorkOrder|Task|Resource|Project|
  CRM|ERP`) dans `packages/` (hors legacy/dist) : **AUCUN** contrat métier
  préexistant. Les seules occurrences sont non pertinentes (`/Type /Catalog` =
  en-tête PDF dans `core/document.ts`).
- Autorités transversales vérifiées et **réutilisées** : `Provenance` /
  `makeProvenance` / `validateProvenance` / `isSerializable` / `UNKNOWN`
  (intelligence.ts F16) ; `hashContent` (context.ts F18) ; `tenantId` — **champ
  requis non vide** (convention index.ts `TENANT_MISSING`, §12 : **aucun** nouveau
  mécanisme d'isolation créé).
- Doublons vérifiés : pas de taxonomie concurrente, pas de validateur métier
  existant, pas de système d'identité métier existant.
- Vérification des collisions `export *` : `Party|Person|Organization|Product|
  Service|Item|Order|Quote|Invoice|Production|WorkItem|Business` **non utilisés**
  comme symboles exportés → noms `Business*` / `Commercial*` / `Production*` /
  `Work*` / `BusinessResourceReference` choisis.

---

## 4. État avant F25 (baseline re-mesurée)

```text
tsc -b  : EXIT 0
tests   : 867
suites  : 334
pass    : 850
fail    : 0
skipped : 17
```

Identique au final F24. Aucune dérive avant modification.

---

## 5. Contrats créés (`packages/contracts/src/business.ts`)

| Contrat | Rôle | Section |
|---|---|---|
| `BusinessParty` { partyId, tenantId, partyType(PERSON\|ORGANIZATION), displayName, status, version, provenance, metadata, contentHash } | abstraction générique d'une partie (§5) | F25-01/02/03 |
| `BusinessPartyRole` { roleId, tenantId, sourcePartyId, roleType(CUSTOMER\|SUPPLIER\|CONTACT\|PARTNER\|EMPLOYEE), version, … } | **association** rôle↔party : ONE party, MANY roles (§6) | F25-04..07 |
| `BusinessItem` { itemId, tenantId, itemType(PRODUCT\|SERVICE), label, reference, unit, description, status, version, … } | produit/service, sans catalogue (§8) | F25-08/09 |
| `CommercialDocument` { documentId, tenantId, documentType(QUOTE\|ORDER\|INVOICE), counterpartyId, lines[], sourceDocumentId, status, version, … } | socle documentaire (§9) | F25-10..13 |
| `CommercialDocumentLine` { lineId, itemId, quantity, unit } | ligne rattachée à un Item validé | F25-16 |
| `ProductionOrder` { orderId, tenantId, itemId, quantity, unit, sourceDocumentId, status, version, … } | primitive production (§10) | F25-14 |
| `WorkItem` { workItemId, tenantId, productionOrderId, label, sequence, status, resourceReferences[], … } | unité de travail | F25-15 |
| `BusinessResourceReference` { referenceId, tenantId, kind, targetId } | référence opaque à une ressource | F25-15/17 |

Builders : `buildBusinessParty`, `buildBusinessPartyRole`, `buildBusinessItem`,
`buildCommercialDocument`, `buildProductionOrder`, `buildWorkItem`.
Validators de couche : `validateBusinessParty`, `validateBusinessPartyRole`,
`validateBusinessItem`, `validateCommercialDocument`, `validateProductionOrder`,
`validateWorkItem`.

---

## 6. Autorités réutilisées (jamais dupliquées)

- **Provenance** (F16) : `makeProvenance` / `validateProvenance` / `UNKNOWN` /
  `isSerializable` — l'UNIQUE provenance. Aucun `BusinessProvenance`/
  `CrmProvenance`/`ErpProvenance`/`ProductionProvenance` (§13, F25-40).
- **hashContent** (F18) : l'UNIQUE hash. Aucun `businessHash`/`crmHash`/
  `erpHash`/`productionHash` (§15, F25-41).
- **tenantId** : la CONVENTION champ-requis existante (`TENANT_MISSING`). Aucun
  nouveau mécanisme d'isolation, aucune `interface Tenant` (§12, F25-39).
- **Aucun** import de `validator.js` (pas de bypass de la validation IR) et aucun
  second `validateIr`/`validateKelyosIr`/`validateAiResult`/`validateArtifact`
  (§14, F25-42). Import whitelist exacte : `{ ./context.js, ./intelligence.js }`.

---

## 7. Invariants démontrés

- **Déterminisme** : ids dérivés du contenu (`party_`/`role_`/`item_`/`cdoc_`/
  `prodorder_`/`workitem_`/`resref_`/`line_` + `hashContent[0..16]`), provenance
  exclue du noyau de hash. Répétition byte-identique (F25-29), indépendance de
  l'ordre des clés (F25-30). **Aucune** horloge, **aucun** `Math.random`
  (F25-35/36,Date.now/Math.random empoisonnés inertes).
- **Immutabilité** : pipeline input → clone → normalise → valide → hashe →
  deep-freeze → output. `metadata` cloné (spread) puis gelé ; `lines` /
  `resourceReferences` reconstruits. `input !== output`, **aucun alias** mutable,
  l'objet de l'appelant n'est **jamais** gelé (F25-27/28).
- **Sérialisabilité** : tous les contrats survivent `JSON.stringify`/`parse` sans
  perte (F25-31). Aucune fonction/classe/socket/stream/bytes en sortie.
- **Fail-closed** : tenant absent/invalide, type/version/statut/id inconnu,
  référence inter-tenant, ligne non-Item, ressource sans targetId, metadata non
  sérialisable → `{code, path, message}`, **sans throw ni réparation silencieuse**
  (F25-18..24, F25-32).
- **Traçabilité** : `sourcePartyId`/`counterpartyId`/`itemId`/
  `productionOrderId`/`sourceDocumentId` lus **depuis les sources validées**
  (jamais depuis la request) (F25-16/47).
- **Séparation** (§22) : Party ≠ User ≠ Tenant ; Item ≠ Artifact ; CommercialDocument
  ≠ DocumentIR ; ProductionOrder ≠ ExecutionProof (F25-43..46).

---

## 8. Tests

`tests/unit/foundation-25.test.mjs` — **58 tests / 49 suites / 0 fail**, couvrant
F25-01..F25-48 (+ F25-49 intégrité des autorités réutilisées) : contrat valide
par concept, relations valides/invalides, taxonomie fail-closed (tenant, type,
version, statut, id, payload, provenance/UNKNOWN), déterminisme, immutabilité,
non-aliasing, round-trip JSON, absence réseau/fs/horloge/aléa/provider/câblage,
absence de secondes autorités (tenant/provenance/hash/validator), séparations
structurelles, traçabilité de bout en bout, versioning déterministe. Fixtures
**synthétiques** : elles prouvent le **CONTRAT**, non une exécution réelle.

---

## 9. Guard d'architecture

**Ajouté : 14ab** (`FOUNDATION-25 business plane`) dans
`tests/unit/architecture.test.mjs`. Il contrôle le source stripé de `business.ts` :
aucune pureté violée (pas de `fetch`/WebSocket/`node:net`/fs/db/env, pas
d'horloge/aléa, pas d'`eval`/`child_process`, pas de provider/AI/gateway, pas de
UI/`React`/`document.`/`express`/`listen`), **aucun primitive d'exécution**
(`scheduler`/`queue`/`worker`/`cron`/`MRP`/`IoT`/`machine control`/`orchestrat`/
`automat`), **aucune logique** pricing/TVA/compta/facturation/PDF/paiement/stock,
**aucune** re-déclaration `KelyosIr`/`Provenance`/`AiResult`/`AIRequest`/
`Artifact`/`Document`, **aucun** second `validateIr`/…/`*Validator`/`businessHash`,
**aucun** runtime/governor/eventstore/permission CRM/ERP/Production parallèle ;
**exige** l'import de `hashContent` + `validateProvenance`, **interdit**
`validator.js` et `index.js`, impose la whitelist `{./context.js, ./intelligence.js}`,
vérifie **zéro consommateur** runtime et le re-export barrel. 14aa et tous les
guards antérieurs inchangés (non affaiblis).

---

## 10. Régression (F24 → F25)

| Mesure | F24 | F25 | Delta |
|---|---|---|---|
| tests | 867 | 926 | **+59** |
| suites | 334 | 383 | **+49** |
| pass | 850 | 909 | **+59** |
| fail | 0 | 0 | 0 |
| skipped | 17 | 17 | 0 |
| tsc -b | EXIT 0 | EXIT 0 | — |

Delta entièrement expliqué : +58 (fichier F25) +1 (guard 14ab) = **+59 tests** ;
+49 describes F25 = **+49 suites**. **Aucun** test supprimé, désactivé ou affaibli.
Suite architecture : 27 → 28 tests.

---

## 11. Fichiers modifiés

- `packages/contracts/src/index.ts` — ajout **additif** d'un bloc de commentaire +
  `export * from "./business.js";`. Aucun autre export existant altéré.
- `tests/unit/architecture.test.mjs` — ajout **additif** du guard **14ab**.

## 12. Fichiers créés

- `packages/contracts/src/business.ts`
- `tests/unit/foundation-25.test.mjs`
- `docs/architecture/FOUNDATION-25-REPORT.md` (présent rapport)
- `docs/architecture/kelyos_vnext_foundation_25.json`

## 13. Fichiers supprimés

**Aucun.**

---

## 14. Dépendances

```text
dependencies_before == dependencies_after   (0 installation)
business.ts n'importe que ./context.js + ./intelligence.js (modules du projet)
```

## 15. Runtime wiring

**Aucun.** Les contrats métier ne sont consommés par aucun package runtime
(gouvernorat/runtime/routing/tools/core/services-api). Le flux cible
(USER → CORE → CONTEXT → REQUEST → GOVERNOR → TOOLS → OBSERVATION → PROOF)
n'est **pas** câblé en F25 (§24). Guard 14ab + F25-38 le vérifient.

---

## 16. Sécurité

Aucun accès réseau/fs/db/env, aucune horloge, aucun aléa, aucun provider, aucune
exécution de code, aucune UI/API server, aucun scheduler/queue/worker. Les erreurs
citent des **codes/paths**, jamais une interpolation de valeur (§14). Fail-closed
démontré (F25-18..24/32).

---

## 17. Tenant isolation (§12)

Chaque objet métier porte un `tenantId` **requis non vide** (fail-closed,
`BUSINESS_TENANT_MISSING`). Les associations lisent le tenant **depuis la source
validée** et refusent toute référence inter-tenant (`BUSINESS_CROSS_TENANT`) :
rôle dont le tenant diffère du party ; ligne dont l'item diffère du tenant du
counterparty ; référence ressource cross-tenant. **Aucun** nouveau mécanisme
d'isolation introduit (réutilisation de la convention existante).

---

## 18. Provenance (§13)

Réutilisation de l'**unique** `Provenance` F16. `lineageProvenance` hérite/conserve
la lignée et estampille `validatorVersion = "f25.1"`. **L'horloge n'est jamais
lue** ; `source`/`provider`/`model`/`createdAt`/`confidence` **jamais inventés**
(restent `UNKNOWN`/`null`). Aucune `BusinessProvenance` parallèle.

---

## 19. Classification des preuves (§30)

- **PROVEN** : les cinq niveaux du modèle (Party/Role/Item/Document/Order/Work/
  Resource) déterministes, sérialisables, immuables, traçables, tenant-isolants,
  fail-closed ; conservation de la provenance/UNKNOWN ; répétition byte-identique ;
  indépendance de l'ordre des clés ; round-trip JSON ; absence réseau/fs/horloge/
  aléa/provider/runtime-wiring ; autorités uniques (tenant/provenance/hash/
  validator) intactes ; séparations Party/Item/Document/Order vs User/Artifact/
  DocumentIR/ExecutionProof.
- **CONTRACT-PROVEN** : les champs des contrats `Business*` + validateurs de couche
  `BUSINESS_*` + discriminants (PARTY_TYPES/PARTY_ROLES/BUSINESS_ITEM_TYPES/
  COMMERCIAL_DOCUMENT_TYPES/BUSINESS_STATUSES) + `BusinessResourceReference`.
- **MEASURED** : baseline 867/334/850/0/17 ; final 926/383/909/0/17 ; tsc -b --force
  EXIT 0 ; F25 58/49/58/0 ; OS2 `.env` SHA256 inchangé.
- **BLOCKED** : toute persistance réelle (DB), tout accès fournisseur, toute
  exécution métier — hors périmètre par construction. Rien de BLOCKED n'a été
  converti en PASS.
- **NOT_PROVEN** : CRM opérationnel, ERP opérationnel, Production opérationnelle,
  facturation réelle, stock réel, comptabilité, workflow réel, automation,
  persistance base de données, multi-user runtime, UI, API, permissions métier
  runtime, CRM/ERP/production assistés par IA — tous **NOT_PROVEN** (§31).
- **UNKNOWN** : ∅ (aucune donnée pertinente au périmètre non mesurée ; les notions
  non fournies restent UNKNOWN/null par contrat).

---

## 20. BLOCKED

Persistance vers une base, appel réseau/fournisseur, exécution d'une opération
métier réelle : **impossibles par construction** dans le périmètre F25 (aucun IO).
Non convertis en PASS.

---

## 21. NOT_PROVEN

Voir §19. Aucun contrat déclaratif n'a été présenté comme une fonctionnalité CRM/
ERP/Production « qui marche en production ».

---

## 22. UNKNOWN

∅.

---

## 23. Limitations (§7)

- Les identifiants sont **dérivés du contenu** (`*_prefix_<hash>`). Conséquence
  honnête : deux entités de même tenant avec un contenu intégralement identique
  produiraient le **même** id. L'unicité repose donc sur la distinctivité du
  contenu/metadata, **pas** sur une séquence globale, un horodatage ou un aléa
  (tous proscrits ici). Documentée, non masquée.
- `sourceDocumentId` est une **relation explicite** opaque (QUOTE→ORDER→INVOICE),
  **pas** un workflow : aucune transition n'est implémentée (§17).
- `sequence` d'un `WorkItem` est un index fourni par l'appelant, **jamais** une
  décision d'ordonnancement (§10).
- La validation de l'existence d'une référence vers une entité non chargée n'est
  possible que **structurellement** (id non vide, tenant cohérent via les sources
  validées) : il n'existe aucun registre de résolution en F25.

---

## 24. Backlog futur

- Implémentations CRM/ERP/Production réelles **derrière** les portes contractuelles
  `validateBusiness*`, sous les uniques autorités Provenance/hash/tenant.
- Mécanisme d'accès (DB/fournisseur) explicitement autorisé — future **phase
  d'accès**, jamais F25.
- Câblage USER → CORE → CONTEXT → BUSINESS REQUEST → GOVERNOR → TOOLS → OBSERVATION
  → PROOF sous un contrat runtime futur explicite.
- Étendues du modèle (rôles, types de documents, unités) uniquement quand un besoin
  concret le justifie (additif, jamais une taxonomie racine concurrente).

---

## 25. Verdict final

**A** — KelyOS possède désormais un **modèle métier commun, déterministe,
traçable, validable et réutilisable** sur lequel CRM, ERP et Production pourront
être construits **sans créer de runtime ni d'autorités parallèles**. Priorité
respectée : SECURITY > INTEGRITY > ARCHITECTURE > DETERMINISM > OBSERVABILITY >
TESTABILITY > FUNCTIONALITY > PERFORMANCE > UX > AESTHETICS. Verdict **non forcé** :
les capacités opérationnelles CRM/ERP/Production demeurent **NOT_PROVEN/BLOCKED**.

---

## 26. STOP

```text
STOP = TRUE
FOUNDATION-26 = NOT STARTED
```

Aucun CRM/ERP/Production runtime, aucune UI, aucune base de données, aucune
automation, aucun agent n'a été commencé. Le travail s'arrête après ce rapport.
