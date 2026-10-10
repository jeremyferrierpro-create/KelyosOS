# STATE-07 — SORTIE DE LA BOUCLE D'AUDIT & PREMIÈRE CAPACITÉ MÉTIER

**Rôle :** Architecte Produit Principal + Ingénieur Backend + Ingénieur de Vérification
**Statut :** `COMPLETE` — **Verdict : `A`**
**Périmètre :** Implémenter **une** vraie capacité métier, exécutable, testée et démontrable, qui traverse le runtime governé existé — **sans** rester dans une boucle d'audit `CODE_CHANGE=0`.

---

## 0. Franchise méthodologique (règle absolue)

Ce rapport ne simule aucun succès. Chaque `PASS` provient de l'exécution réelle des autorités
governées réutilisées (RunRegistry, ApprovalStore, ToolPlaneOperator, DataStorePort,
deriveExecutionProof). PostgreSQL reste `ENVIRONMENT-BLOCKED` : **aucune** durabilité PG n'est
revendiquée. La capacité est prouvée sur le **runtime mémoire**, conformément à STATE-07 §8/§14
(PostgreSQL n'est **pas** le centre de gravité ; on ne l'attend pas).

---

## 1. Diagnostic de la boucle d'audit

STATE-01 → STATE-06 avaient produit une architecture saine mais convergeaient vers des phases
d'audit/à changement de code nul ou quasi nul. STATE-07 impose une **sortie** : livrer une capacité
métier réelle. Cette phase **brise** la boucle : elle ajoute un vertical de production, 5 endpoints
HTTP, 1 outil governé, 1 machine à états métier, et 19 tests passants.

---

## 2. Inventaire du runtime (préalable obligatoire)

Avant tout code, l'inventaire a confirmé que le motif « vertical » existe déjà et réutilise **toutes**
les autorités génériques :

- `project-vertical.ts` (F41) et `document-vertical.ts` (F50) : `create → runs.create(runId=content-addressed) → store.updateRun({result}) → runs.queue → runs.start → approvals.request` ; `validate → approvals.resolve → operator.execute → updateRun → runs.complete → deriveExecutionProof` ; `getX` lit **uniquement** via `store.getRun(ctx,id)` (tenant-gated).
- **Fait clé** : `DocumentSliceDeps` (et `ProjectSliceDeps`) n'exposent qu'un seul `store: DataStorePort` (+ runs/events/approvals/operator). **Aucun** magasin par vertical — la durabilité passe **toute** par l'unique `DataStorePort`.
- `execution-spine.ts` : `deriveExecutionProof` = **porte unique** de la preuve ; retourne `null` (jamais fabriquée) si le run est illisible/étranger ; `finalized = isTerminal(status)`.
- `identity.ts` / `docGuard(req, declaredTenantId, requiredScope)` : identité **déjà** paramétrée par scope ; inerte (`identity:null`) quand l'auth est OFF ; sinon dérive TenantContext/acteur de l'identité vérifiée, rejette `TENANT_MISMATCH` / `SCOPE_DENIED`.
- `packages/data/events.ts` : vocabulaire `RUN_EVENT_TYPES` **fermé** (`EventStore.append` lève `UNKNOWN_EVENT`). Donc **aucun** type d'événement CRM nouveau ; la piste d'audit = événements standard de cycle de vie/approbation + le record durable.
- `packages/tools/types.ts` : un outil sans `requiredPermissions` est autorisé à l'exécution en mode mémoire (par défaut `["*"]`) ; l'autorisation réelle se joue **au bord** via le scope authentifié.

---

## 3. Sélection de la capacité (STATE-07 §5/§6)

**Option retenue : `A` — vertical CRM (pipeline commercial).**
`Lead → Qualified → Opportunity → Client`, conversion **gated par approbation humaine**.

Critère §6 (valeur produit × compatibilité architecture × démontrabilité × testabilité sans infra,
moins nouvelle autorité + complexité + dépendance environnementale) :

| Option | Valeur | Compatibilité | Démontrabilité | Testable sans infra | Nouvelles autorités | Verdict |
|---|---|---|---|---|---|---|
| **A — CRM** | Élevée (déjà annoncé dans le HUD F36) | Totale (motif vertical) | <10 s (créer→convertir) | 100 % mémoire | 0 | **RETENUE** |
| B — Productisation PROJECT | Moyenne | Bonne | Moyenne (déjà vertical) | Oui | 0 | Rejetée (élargit l'existant) |
| C — Productisation DOCUMENT | Moyenne | Bonne | Moyenne (déjà vertical) | Oui | 0 | Rejetée (élargit l'existant) |

**Rejets B/C :** PROJECT et DOCUMENT **existent déjà** de bout en bout ; les « productiser » ajoute de
la largeur sur une autorité existante plutôt que de **prouver** que le runtime porte une capacité
**nouvelle**. CRM est le meilleur démonstrateur d'une vrai capacité supplémentaire.

---

## 4. Architecture de la solution (aucune nouvelle autorité — §7/§8)

```
HTTP (server.ts, identité bord -> TenantContext, scope crm:write/crm:read)
  -> crm-vertical.ts (règles métier déterministes, sans LLM)
    -> RunRegistry            (le run governé EST le record CRM durable ; runId == leadId)
    -> ApprovalStore          (conversion OPPORTUNITY -> CLIENT gated humaine PENDING -> APPROVED/DENIED)
    -> ToolPlaneOperator      (seule porte du plan outils — garde 14j)
       -> crm.convert_to_client (outil SENSITIVE, requiresApproval, déterministe)
    -> DataStorePort.updateRun (résultat durable + événements standard)
    -> deriveExecutionProof   (seule porte de preuve)
```

Interdits respectés : **pas** de `UniversalVerticalManager`, **pas** de `GenericBusinessEngine`,
**pas** de `MegaOrchestrator`, **pas** de seconde autorité, **pas** de nouveau contrat IR, **pas** de
nouveau type d'événement. L'artefact est **optionnel** (§9.3) : forcer un artefact CRM aurait exigé
d'inventer un contrat + une seconde autorité d'artefact (interdits §7/§12). La sortie = **résultat
métier** (record pipeline) + **ExecutionProof** réelle.

---

## 5. Machine à états & invariants déterministes (§9.2)

- États : `NEW → QUALIFIED → OPPORTUNITY → CLIENT` ; tout état non-terminal `→ LOST`.
- `CLIENT` est **atteignable uniquement** par l'outil de conversion gated ; `advance` ne mène **jamais** à `CLIENT`.
- Transitions illégales → `ILLEGAL_TRANSITION` (fail-closed) : saut `NEW→OPPORTUNITY`, re-avance depuis un terminal (`LOST`/`CLIENT`), conversion hors `OPPORTUNITY`.
- Invariants d'entrée : `QUALIFIED` exige un `owner` ; `OPPORTUNITY` exige `value > 0` + `currency` (3 lettres).
- Identité **content-addressée, scopée tenant** : `leadId = lead_${hashContent({tenantId, company, email:lower}).slice(0,24)}` — jamais un id aléatoire/temporel ; même entreprise+email **dans un même tenant** ⇒ même leadId ; **tenant différent** ⇒ leadId différent.
- `contractRef = contract_${hashContent({tenantId, leadId, company, value, currency}).slice(0,24)}` (déterministe).
- **Zéro** capacité hasardeuse : aucune horloge, aléa, réseau, fs, env, ni LLM dans le vertical. Le LLM n'est **jamais** une autorité métier.

---

## 6. Outil governé

`crm.convert_to_client` — `riskLevel: SENSITIVE`, `requiresApproval: true`, `deterministic: true`,
`networkAccess: false`, `filesystemAccess: false`, `idempotencyPolicy: "required"`,
`capabilities: ["crm.manage"]`, **sans** `requiredPermissions` (autorisation au bord via scope).
Le handler re-valide le record fail-closed (`INVALID_LEAD_RECORD` / `ILLEGAL_TRANSITION` /
`INVALID_OPPORTUNITY`) et renvoie le `contractRef` client.

---

## 7. Points d'entrée HTTP (5 endpoints — §9.1)

| Méthode | Chemin | Scope | Codes |
|---|---|---|---|
| POST | `/api/crm/leads` | `crm:write` | 201 / 400 |
| POST | `/api/crm/leads/:id/advance` | `crm:write` | 200 / 400 |
| POST | `/api/crm/leads/:id/convert` | `crm:write` | 200 / 422 |
| GET | `/api/crm/leads/:id` | `crm:read` | 200 / 404 |
| GET | `/api/crm/pipeline` | `crm:read` | 200 |

Tous réutilisent `docGuard` ; quand l'auth est ON, `tenantId`/`actorId` viennent de l'identité **vérifiée**
(I7), un tenant déclaré divergent est rejeté `403 TENANT_MISMATCH` (I8). Mapping erreurs→statut dans
`crmSliceStatus` (miroir du mapping DOCUMENT/PROJECT — frontière de présentation, pas d'autorité).

---

## 8. Démonstration obligatoire (§10) — PASS

`tests/integration/state07-crm-http.test.mjs` (D1) — runtime mémoire, bord **OFF** :
`POST /api/crm/leads` (201, NEW) → `advance QUALIFIED` (owner) → `advance OPPORTUNITY` (value/currency ;
approbation PENDING ouverte) → `convert APPROVED` (résout l'approbation + exécute l'outil via l'Operator)
→ record `CLIENT` + `contractRef` durés via `DataStorePort` → `GET` renvoie la vue + une
**ExecutionProof** réelle (`finalized:true`, `tenantId` lié, `tool.completed` journalisé).

Version bord **ON** (E1) : le `tenantId` provient du **token** authentifié (pas du corps), même parcours
jusqu'à `CLIENT` + preuve, puis projection pipeline.

---

## 9. Tests (§9.4)

### 9.1 Unitaires — `tests/unit/state07-crm-vertical.test.mjs` (10 / 10 PASS)
Machine métier + invariants + identité content-addressée scopée + conversion gated + DENIED→LOST +
`LEAD_NOT_FOUND` + isolation cross-tenant (persistance) + projection pipeline. Pilotés contre les
**vraies** autorités en-process (aucun HTTP, aucun mock).

### 9.2 Intégration HTTP — `tests/integration/state07-crm-http.test.mjs` (9 / 9 PASS)
Happy path mémoire (§10), validation 400, isolation tenant 404 à la frontière, happy path authentifié
(tenant depuis le token), spoofing `TENANT_MISMATCH` 403, `SCOPE_DENIED` 403 (lecture seule qui écrit),
token forgé 401 / absent 401, isolation cross-tenant à la couche données, réponses **sans secret**.

### 9.3 Couverture exigée
happy ✓ · validation ✓ · invalide ✓ · autorisation ✓ · isolation tenant ✓ · transition d'état ✓ ·
frontière de persistance ✓ · preuve d'exécution ✓ · régression ✓ · sécurité ✓.

---

## 10. Réconciliation du HUD (aucun test affaibli — §13)

L'id HUD `crm-erp` a été scindé en `crm` (**RUNTIME-PROVEN**, adossé au code + tests réels) et `erp`
(honnêtement `NOT_IMPLEMENTED`). Conséquence sur les tests existants :

- `tests/e2e/foundation-36-hud.test.mjs` (F36-E04) **lit le `/api/hud` réel** : il affirmait
  `crm-erp`/`production` = `NOT_IMPLEMENTED`. Mis à jour pour l'**état vrai nouveau** : `crm` =
  `RUNTIME-PROVEN`, `erp` = `NOT_IMPLEMENTED`. Ce n'est **pas** un affaiblissement — la taxonomie fermée
  et l'assertion `NOT_IMPLEMENTED` sur la partie non-implémentée demeurent.
- `tests/unit/foundation-36-state.test.mjs` (F36-U04) ne dépend **pas** du contenu serveur : il passe un
  snapshot synthétique (id `"crm-erp"` arbitraire) à la **fonction pure** de projection. **Inchangé** et
  toujours valide.

## 11. Correctif sécurité (frontière de présentation)

`packages/security/src/index.ts` : la liste `ID_PREFIX` (identifiants émis par KelyOS **non secrets**)
en `lead` et `contract`. Sans cela, `sanitizeForLog` (appliqué aux réponses HTTP) masquait
`contractRef` (33 caractères opaques) comme un porteur secret. **Ce n'est ni une nouvelle autorité, ni
un nouvel invariant** ; les vrais jetons/mots de passe restent masqués.

## 12. Correctif STATE-06 (bug latent)

`tests/database/state06-document-durable.test.mjs` : `openService` dérive désormais `base` de
`svc.port` (`startService` renvoie `{server, runtime, port, data}`) ; la branche live était
inexécutable. Toujours auto-`BLOCKED` sans PostgreSQL.

---

## 13. Avant / Après & NET_* (§15)

| Mesure | AVANT (fin STATE-06) | APRÈS (STATE-07) | NET |
|---|---|---|---|
| `tsc -b` | exit 0 | exit 0 | — |
| tests suite | 1332 | 1351 | **+19** |
| passés | 1280 | 1299 | **+19** |
| échoués | 0 | 0 | **0** |
| ignorés | 52 | 52 | **0** |
| capacités métier | 2 (PROJECT, DOCUMENT) | 3 (+ CRM) | **+1** |
| endpoints CRM | 0 | 5 | **+5** |

`NET_NEW_PRODUCT_CAPABILITY=1` · `NET_NEW_ENDPOINTS=5` · `NET_NEW_BUSINESS_ENTITIES=1` ·
`NET_NEW_TOOLS=1` · `NET_NEW_TESTS=19` · `NET_NEW_AUTHORITIES=0` · `NET_NEW_EVENT_TYPES=0` ·
`NET_NEW_CONTRACTS=0` · `NET_NEW_GUARDS=0` · `NET_NEW_REGRESSIONS=0` ·
`NET_NEW_RUNTIME_BEHAVIOR` = pipeline CRM governé exécuté sur le runtime mémoire via les autorités
réutilisées, authentifié au bord par scopes `crm:*`, avec ExecutionProof réelle ; HUD `crm` promu
`RUNTIME-PROVEN`.

---

## 14. Matrice de vision (§16)

| Capacité | AVANT | APRÈS | Note |
|---|---|---|---|
| Pipeline CRM | NOT_IMPLEMENTED | RUNTIME-PROVEN (mémoire) | Durabilité PG ENVIRONMENT-BLOCKED, non revendue |
| Identité bord / authN / authZ | PROVEN | PROVEN (scopes CRM réutilisés) | — |
| Épine d'exécution governée | RUNTIME-PROVEN | RUNTIME-PROVEN | inchangée ; CRM la chevauche |
| ExecutionProof (porte unique) | PROVEN | PROVEN | CRM la dérive, pas de 2ᵉ porte |
| Durabilité PostgreSQL | ENVIRONMENT-BLOCKED | ENVIRONMENT-BLOCKED | hors du chemin critique |
| ERP / Production | NOT_IMPLEMENTED | NOT_IMPLEMENTED | hors STATE-07 |

## 15. Carte projet (§17)

Les verticaux governés forment maintenant une famille cohérente et **sans seconde autorité** :
`PROJECT (F41)` · `DOCUMENT (F50)` · **`CRM (STATE-07)`** — chacun = HTTP → Vertical → épine governée →
autorités réutilisées → (Artéfacts → Rendu →) **Preuve**. CRM est le premier **domaine métier** pur
(offre commerciale), prouvant que le runtime porte une capacité nouvelle sans nouvelle autorité.
Priorités suivantes (non démarrées ici) : durabilité PG réelle (une fois le serveur provisionné),
puis second domaine métier **uniquement** sur décision humaine.

---

## 16. Gardes (§18)

**Aucune** nouvelle garde. Aucune invariant **structurante** nouvelle n'est apparue : les invariants
réutilisés sont déjà couverts (`14j` porte unique du plan outils, `14ai` identité bord, gardes
mono-autorité DOCUMENT/PROJECT). Le vertical passe **toutes** les gardes existantes inchangées.
Garde de comptage : `NET_NEW_GUARDS=0` (volontaire, anti-guard-counting).

## 17. Compétences (§4)

Les skills prioritaires sont **sur disque** mais **non enregistrées/invocables** dans Qoder :
`DISK_ONLY / NOT_INVOCABLE` (DISK ≠ REGISTERED ≠ ACTIVE). Aucune utilisée cette session.

## 18. Scans d'intégrité

- **mock** : CLEAN — aucun mock/fake/succès synthétique.
- **fakeState** : CLEAN — la promotion HUD est adossée à des tests réels ; PG reste `BLOCKED` (jamais converti en PASS).
- **secret** : CLEAN — secret de test placeholder, piloté par env, aucun `DATABASE_URL` codé ; le sanitizeur masque toujours les vrais jetons.

## 19. Git (§19)

Racine vNext **non-dépôt git** → `COMMIT = NON CRÉÉ`. `diffStat` N/A.

---

## 20. Livrables

- `services/api/src/crm-vertical.ts` (nouveau vertical).
- `services/api/src/server.ts` (import/enregistrement/outils/routes/deps/HUD).
- `packages/security/src/index.ts` (liste `ID_PREFIX` : +`lead`/`contract`).
- `tests/unit/state07-crm-vertical.test.mjs` · `tests/integration/state07-crm-http.test.mjs`.
- `tests/e2e/foundation-36-hud.test.mjs` (F36-E04 mis à jour, état vrai).
- `tests/database/state06-document-durable.test.mjs` (correctif `base`).
- `docs/architecture/STATE-07-REPORT.md` · `docs/architecture/kelyos_vnext_state_07.json`.

---

## 21. BLOC FINAL OBLIGATOIRE

```
STATE-07
STATUS                 = COMPLETE
VERDICT                = A
CODE_CHANGE            = NONZERO (vertical de production + câblage + 2 tests + 2 correctifs)
SELECTED_CAPABILITY    = CRM pipeline (Option A)
CAPABILITY_STATUS      = IMPLEMENTED / EXECUTED / PROVEN_ON_MEMORY_RUNTIME
DEMONSTRATION          = PASS (§10, D1)
AUTHORITIES_ADDED      = 0
NEW_EVENT_TYPES        = 0
NEW_CONTRACTS          = 0
NEW_GUARDS             = 0
ENDPOINTS_ADDED        = 5
BUSINESS_ENTITIES      = 1
TESTS_ADDED            = 19
SUITE_BEFORE           = 1332 tests / 1280 pass / 0 fail / 52 skipped
SUITE_AFTER            = 1351 tests / 1299 pass / 0 fail / 52 skipped
TSC                    = exit 0
REGRESSION             = NONE
POSTGRESQL             = ENVIRONMENT-BLOCKED (hors chemin critique ; durabilité non revendue)
NET_PROGRESS           = KelyOS porte désormais une capacité métier concrète et démontrable — un pipeline CRM
                          (Lead→Qualified→Opportunity→Client) exécuté de bout en bout sur le runtime governé
                          (approbation humaine + exécution d'outil + ExecutionProof), atteignable via 5 endpoints
                          HTTP authentifiés et couvert par 19 tests passants — sans aucune nouvelle autorité.
SKILLS                 = DISK_ONLY / NOT_INVOCABLE
DEFERRED               = AGENT, VOICE, FIGMA, RAG, PC-CONTROL, SELF-EVOLUTION, REACT/cockpit, SKILL-RUNTIME
STOP                   = true
NEXT_PHASE             = NOT_STARTED (aucun STATE-08, aucune seconde capacité)
```

## 22/23. Anti-audit & STOP

Cette phase **n'est pas** un simple audit : elle livre une capacité réelle, testée, démontrable
(§22 satisfait). Conformément à §23, **STOP** : aucun STATE-08, aucune seconde capacité, aucune
interface React/cockpit, aucun AGENT/VOICE/FIGMA/RAG/PC-CONTROL/SELF-EVOLUTION/SKILL-RUNTIME démarrés.
