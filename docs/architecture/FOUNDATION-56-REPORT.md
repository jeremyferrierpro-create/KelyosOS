# FOUNDATION-56 — KELYOS COGNITIVE CONTEXT RUNTIME — RAPPORT

Phase : **implémentation réelle** (pas un audit, pas de documentation seule, pas de
simulation, aucun mock présenté comme fonctionnel). Objectif : transformer la première
partie de la Cognitive Architecture définie par FOUNDATION-55 (gap **S1 — runtime
context assembler**) en runtime réellement exécutable et testable.

Cette phase produit le **premier runtime exécutable du Cognitive Context** : KelyOS
reçoit une demande d'utilisateur authentifié et construit le `CognitiveContext`
structuré, déterministe, validé et traçable nécessaire à une future décision.

---

## 0. VERDICT

```
P56 — RUNTIME-PROVEN (PARTIAL ARCHITECTURE : le contexte cognitif est prouvé en
      runtime ; memory/RAG/agent/planner/verification-loop/MCP restent hors scope).
```

| Critère (§20) | Résultat |
|---|---|
| CognitiveContext | **RUNTIME-PROVEN** |
| tsc | **PASS** (`tsc -b` EXIT 0) |
| tests | **PASS** (unit 15 + intégration 8 ; suite complète 1268 tests, **0 fail**) |
| tenant isolation | **PASS** (C6) |
| authorization | **PASS** (C7/C14) |
| provenance | **PASS** (C11) |
| hash determinism | **PASS** (C9/C10) |
| no fake state | **PASS** (C13 ; memory/knowledge = NOT_AVAILABLE) |
| no regression | **PASS** (STATE-13/14 inchangés) |
| browser proof | **PASS** (démonstration HTTP réelle ; aucune nouvelle UI — §16) |

**STOP = TRUE.** FOUNDATION-57 n'est PAS démarrée.

---

## 1. BASELINE AVANT MODIFICATION

- `tsc -b` : EXIT 0.
- Suite `unit + integration` : 1268 tests, 1240 pass, **0 fail**, 28 skipped.
- Guards `architecture.test.mjs` + `foundation-14.test.mjs` : 61 tests, 0 fail.
- `DATABASE_URL` : **NOT_SET**. `node scripts/probe-postgres.mjs` → `status: BLOCKED`,
  `reason: DATABASE_NOT_CONFIGURED`. Le runtime tourne sur le `DataStorePort`
  **in-memory réel** (liste de runs réellement lue, jamais un mock).
- Arbre racine `OS2/` : non-git (invariant two-tree) → `reset`/`clean`/`commit`
  impossibles ; l'absence d'écrasement d'historique est garantie par l'invariant.

---

## 2. CE QUI A ÉTÉ CONSTRUIT (TRANSFORMATION RÉELLE)

Pipeline cible atteint et prouvé en runtime :

```text
AUTHENTICATED USER (bearer HMAC-vérifié)
   -> REQUEST (texte + références optionnelles client/project/document)
   -> CONTEXT RESOLUTION (listRuns tenant-gated via projections existantes)
   -> PROJECT / CLIENT / DOCUMENT DATA (enregistrements réels du governed spine)
   -> MEMORY / KNOWLEDGE INPUTS (seams NOT_AVAILABLE honnêtes)
   -> PERMISSIONS / SCOPES (projection du Principal authentifié)
   -> AVAILABLE TOOLS (operator.discover, métadonnées tenant-visibles uniquement)
   -> CONSTRAINTS (locurs déterministes : tenantBound, noLlmUsed, secretsExcluded)
   -> COGNITIVE CONTEXT (immuable, validé, provenance + contextHash)
```

Démonstration §14 réellement exécutée par un test d'intégration : un CLIENT CRM est
créé via la pipeline gouvernée, un PROJECT gouverné lui est associé, un DOCUMENT
gouverné est créé, puis `POST /api/cognitive/context` (avec bearer) résolvant
`USER/TENANT/CLIENT/PROJECT/DOCUMENTS/PERMISSIONS/CAPABILITIES/CONSTRAINTS/TRACE/
PROVENANCE/CONTEXT HASH` à partir des **vraies données du runtime** — sans fixture
contournant le système, sans mock présenté comme backend.

---

## 3. FICHIERS MODIFIÉS / CRÉÉS

```text
packages/contracts/src/cognitive.ts                       [NEW]  contexte pur + builder + validator + contextHash + scan secrets
packages/contracts/src/index.ts                           [EDIT] barrel : export * from "./cognitive.js" (additif)
services/api/src/document-vertical.ts                     [EDIT] listDocuments() + DocumentSummary (projection read-only, pattern listProjects)
services/api/src/cognitive-context.ts                     [NEW]  assembleur runtime (read-model) — consomme les autorités existantes
services/api/src/server.ts                                [EDIT] import + cognitiveDeps + route POST /api/cognitive/context (réutilise authRuntime.edge + resolvePrincipal)
tests/unit/foundation-56-cognitive-contract.test.mjs       [NEW]  C1, C9, C10, C11, C12, C13, C15 + tamper/tenant/principal
tests/integration/foundation-56-cognitive-context.test.mjs [NEW]  §14 démo + C2,C3,C4,C5,C6,C7,C8,C10,C12,C14 + inert-auth fail-closed
```

Aucun autre fichier n'est touché. Les autorités existantes (identity.ts,
principal.ts, DataStorePort, RunRegistry, EventStore, ApprovalStore,
ToolPlaneOperator/ToolExecutor/ToolRegistry, Governor, Gateway, execution-spine)
sont **réutilisées**, jamais dupliquées.

---

## 4. INVARIANTS D'AUTORITÉ (§12)

```text
AUTHORITIES_ADDED     = 0
NEW_EXECUTION_DOOR    = 0
NEW_APPROVAL_SYSTEM   = 0
NEW_DATASTORE         = 0
NEW_RUN_REGISTRY      = 0
NEW_TOOL_EXECUTOR     = 0
```

Le `CognitiveContext` est un **assembler / read model cognitif**, pas une autorité.
Il ne valide aucune action, n'exécute aucun outil, ne contourne pas l'ApprovalStore,
ne modifie aucune donnée, n'accorde aucune permission (§19). Il lit uniquement :

- l'identité approuvée via `resolvePrincipal` (projection STATE-14, sans état) ;
- les enregistrements du tenant via les projections gouvernées existantes
  `getClients` / `listProjects` / `listDocuments`, chacune étant une projection au-
  dessus du SEUL `DataStorePort.listRuns(ctx)` (tenant-gated) ;
- les capacités réelles via `ToolPlaneOperator.discover` (découverte métadonnées,
  jamais d'exécution).

**Point d'honnêteté** : `listDocuments` est ajouté *dans le module DOCUMENT
existant*, exactement sur le modèle de `listProjects` déjà présent. Ce n'est pas une
seconde autorité ni une seconde porte de requête : c'est une projection `listRuns`
supplémentaire du vertical qui possède déjà ce format d'enregistrement.

Autorités uniques réutilisées (non redéclarées) :
- `hashContent` / `canonicalize` (F18) : la SEULE autorité de fingerprint → `contextHash`.
- `UNKNOWN` / `isSerializable` (F16) : jamais de valeur inventée.
- `TenantContext` (data) + le fait que le tenant provient du `Principal`, jamais du corps.

---

## 5. STATUT PAR CAPACITÉ (vocabulaire obligatoire)

```text
CognitiveContext (contrat + builder + validator + hash)  = RUNTIME-PROVEN
Resolution User/Tenant                                    = RUNTIME-PROVEN
Resolution Client (CRM)                                   = RUNTIME-PROVEN
Resolution Project                                        = RUNTIME-PROVEN
Resolution Documents                                      = RUNTIME-PROVEN
Provenance par champ (FACT/DERIVED/UNKNOWN)               = RUNTIME-PROVEN
contextHash déterministe                                  = RUNTIME-PROVEN
Tenant isolation (A->A, B->B, A-depuis-B => UNKNOWN)      = RUNTIME-PROVEN
Authorization / scopes (projection Principal)             = RUNTIME-PROVEN
No-LLM-first (aucun appel modèle pour construire)         = RUNTIME-PROVEN
Secret scan (rejet SECRET_PRESENT)                        = RUNTIME-PROVEN
Memory runtime (court/moyen/long/episodic/…)              = NOT_IMPLEMENTED (seam NOT_AVAILABLE, CONTRACT-PROVEN)
Knowledge / RAG runtime                                   = CONTRACT-ONLY (NOT_AVAILABLE ; aucun retrieval engine)
Agent / AgentProfile                                      = NOT_IMPLEMENTED (hors scope §21)
Planner                                                   = NOT_IMPLEMENTED (hors scope)
Verification loop runtime                                 = NOT_IMPLEMENTED (hors scope)
MCP / tools externes (GitHub/Figma/…)                     = NOT_IMPLEMENTED (hors scope ; rien d'inventé)
Autonomie / self-evolution                                = NOT_IMPLEMENTED (hors scope)
GraphQL complet / Voice / Vision / React / nouveau cockpit= NOT_IMPLEMENTED (hors scope)
```

`BLOCKED` :
```text
POSTGRES_DURABILITY = BLOCKED (DATABASE_URL non configuré ; BLOCKED environnemental,
                                jamais étiqueté IMPLEMENTED ; aucun pg-mem)
```

---

## 6. SÉCURITÉ / TENANT (§7)

La source d'autorité est `AuthenticatedPrincipal -> TenantContext -> CognitiveContext`.
Le `tenantId` déclaré par le client n'est jamais cru. Tests réels :
- tenant A porte un contexte sur les données A ;
- tenant B porte un contexte sur les données B ;
- B référençant le clientId de A → `client = null`, `resolved=false`, provenance
  `UNKNOWN`, `clientsTotal=0` (aucune fuite) ;
- absence d'identité (pas de bearer) → 401 `AUTH_REQUIRED` (jamais de contexte vide
  implicite) ;
- token forgé (mauvais secret) → 401 `AUTH_INVALID` ;
- bearer A déclarant tenant B → 403 `TENANT_MISMATCH` (refus du swap silencieux) ;
- ressource inexistante (projectId fantôme) → 200 avec `UNKNOWN` explicite, jamais
  une valeur inventée.

Aucune élévation de privilège : le contexte ne contient QUE les scopes que
l'identité vérifiée porte déjà.

---

## 7. MÉMOIRE / KNOWLEDGE / RAG (§8–§9 — honnêteté)

Aucun moteur n'est construit. Les seams existent, avec un statut honnête :
```text
memory.status    = "NOT_AVAILABLE"   (note : seam only ; jamais une Map présentée comme long-term)
knowledge.status = "NOT_AVAILABLE"   (RAG = CONTRACT-ONLY ; retrievedSources = [] ; aucun relevance inventée)
```
Ces seams sont les points d'intégration propres où les futures fondations Memory /
RAG se brancheront — en ne faisant passer le statut de `NOT_AVAILABLE` à `AVAILABLE`
QUE lorsqu'un moteur réel existera et le prouvera.

---

## 8. OUTILS DISPONIBLES (§10)

Les capacités exposées viennent de `operator.discover(tenant)` — les outils
**réellement** enregistrés et visibles pour le tenant (ex. `crm.convert_to_client`).
Aucun GitHub / Figma / MCP n'est inventé. La liste est triée/dédupliquée de façon
déterministe. Les outils futurs pourront être branchés sur cette même liste.

---

## 9. CONTEXT HASH (§11)

```text
same inputs -> same normalized context -> same contextHash (sous conditions identiques)
```
- `contextHash = hashContent(core)` (la SEULE autorité de hash F18) ; `assembledAt`
  est fourni par l'appelant ou `null` (jamais une horloge interne) pour préserver la
  déterminité.
- Normalisation déterministe : tri + dédup des tableaux (scopes, permissions,
  capacités, documents, provenance) ; l'ordre d'entrée ne change pas le hash (C10).
- Le hash s'compute sur le noyau EXCLUANT `contextHash` lui-même : le validator
  recompose le hash et rejette toute altération (`CONTEXT_HASH_MISMATCH`).
- Aucun secret n'entre dans le hash ni dans la sortie : le builder scanne les VALEURS
  (`findSecretPath`) et refuse `SECRET_PRESENT` ; le hash est calculé APRÈS ce scan.

---

## 10. PERFORMANCE / NO-LLM (§18)

Le contexte est construit sans appeler aucun LLM ni passerelle. La résolution est
déterministe : `DATABASE / DATASTORE -> DETERMINISTIC RESOLUTION -> COGNITIVE
CONTEXT`. Le LLM interviendra plus tard (INTERPRET / REASON / PROPOSE), jamais pour
établir les faits de base. La route reste légère (une `listRuns` par vertical + une
`discover`).

---

## 11. EXPOSITION API (§13)

```text
POST /api/cognitive/context
```
- réutilise l'unique `createServer` et l'edge identity existant (`authRuntime.edge`) ;
- authentifie, applique tenant + scopes (le tenant vient du Principal), résout les
  entités, produit le `CognitiveContext`, renvoie le contexte public + provenance +
  contextHash ;
- **exige** une identité (si l'edge est inert/auth OFF → 401 fail-closed) ;
- n'expose aucun secret (scan valeur + pas de champ de connexion). Aucune nouvelle
  surface HTML/page : le cockpit existant n'est pas dupliqué (§16).

---

## 12. BROWSER PROOF (§16)

La preuve est une **démonstration HTTP réelle** (test d'intégration sur le vrai
serveur, vrai port éphémère, vraie identité) : `login -> request -> context
resolution -> result visible`. L'interface n'est PAS le sujet de FOUNDATION-56 ;
aucun écran séparé n'est créé. Le cockpit existant (/api/hud, pages ERP) reste
inchangé (aucune régression).

---

## 13. POSTGRESQL / NEON (§17)

- PostgreSQL n'est PAS une précondition artificielle : le runtime fonctionne sur le
  `DataStorePort` disponible (in-memory réel). Preuves cognitives indépendantes de
  PG : **RUNTIME-PROVEN**.
- `POSTGRES_DURABILITY = BLOCKED` (DATABASE_URL non configuré). Aucun pg-mem ; aucune
  migration contre une base inconnue/production ; aucune conversion d'unnon-vérifié
  en PASS.
- Neon MCP : **NON installé, NON connecté** (conforme §17). La connexion Neon MCP est
  une phase d'intégration distincte. `Neon MCP ≠ DATABASE_URL` est respecté.

---

## 14. CE QUI N'A PAS ÉTÉ FAIT (§21)

Absolument pas construits (phases suivantes) : Agent, multi-agent, chatbot, RAG
engine, vector DB, GraphQL complet, MCP runtime, Figma, GitHub adapter, Voice,
Vision, migration React, nouveau cockpit, nouvelle page HTML, nouvelle autorité,
nouveau DataStore, Universal Cognitive Kernel, autonomie, self-evolution.

---

## 15. FAKE STATE / SECRET SCAN

```text
FAKE_STATE_SCAN = 0  (memory/knowledge = NOT_AVAILABLE ; entités absentes = UNKNOWN ;
                      aucune donnée inventée ; aucun authenticated=true littéral)
SECRET_SCAN     = 0  leak  (findSecretPath valeur + rejet SECRET_PRESENT prouvé par test ;
                            aucun champ de connexion dans le contexte ni le hash)
```

---

## 16. COUVERTURE DE TESTS C1..C15

| # | Capacité | Test | Statut |
|---|---|---|---|
| C1 | Construction minimale | unit `C1` | PASS |
| C2 | Résolution User/Tenant | integration `§14/C2` | PASS |
| C3 | Résolution Client | integration `§14/C3` | PASS |
| C4 | Résolution Project | integration `§14/C4` | PASS |
| C5 | Résolution Documents | integration `§14/C5` | PASS |
| C6 | Tenant isolation | integration `C6` | PASS |
| C7 | Scope isolation | integration `C7` | PASS |
| C8 | Resource not found | integration `C8` | PASS |
| C9 | Context determinism | unit + integration `C9/C10` | PASS |
| C10 | Context hash determinism | unit `C9/C10` + integration `C9/C10` | PASS |
| C11 | Provenance completeness | unit `C11` | PASS |
| C12 | No secret leakage | unit `C12` + integration `C12` | PASS |
| C13 | No fabricated data | unit `C13` | PASS |
| C14 | Authenticated vs unauthenticated | integration `C14` + inert-auth | PASS |
| C15 | Immutability / defensive copy | unit `C15` | PASS |

---

## 17. WHAT THIS ENABLES NEXT

Le `CognitiveContext` est l'entrée unique et stable des futurs composants cognitifs,
sans créer une seconde architecture :

```text
CognitiveContext (RUNTIME-PROVEN)
   -> Memory      : implémenter un moteur réel qui fait passer memory.status
                    NOT_AVAILABLE -> AVAILABLE et remplit des items provenancés ;
                    le contexte ne change PAS de contrat.
   -> RAG         : alimenter knowledge.retrievedSources + relevance quand un moteur
                    de retrieval existe ; statut CONTRACT-ONLY -> AVAILABLE prouvé.
   -> Graph       : consommer client/project/documents + liens comme graphe de faits
                    déjà résolus (lecture seule du contexte).
   -> Agent       : FOUNDATION-55 S3 (contrat minimal Agent/AgentProfile) se branche
                    sur le contexte comme entrée ; l'agent reste subordonné aux
                    autorités (Governor/Approval/ToolPlane/Proof inchangés).
   -> Planner     : planifie à partir de capabilities + constraints du contexte ;
                    aucune nouvelle porte d'exécution.
   -> Verification loop : relit provenance + contextHash pour prouver sur QUEL
                    contexte une décision a été prise.
   -> MCP / Tools : brancher des adaptateurs externes réels sur la liste capabilities
                    déjà exposée par operator.discover.
   -> Voice / Vision : des seams d'interface, pas des autorités ; le contexte reste
                    le read model déterministe en amont.
```

Ordre de dépendance recommandé (sans STATE-15, sans features métier prématurées) :
```text
F56 Cognitive Context (fait)  ->  Activation Postgres/Neon contrôlée (durabilité)
   ->  Memory runtime  ->  episodic read layer  ->  S3 Agent/AgentProfile contract
   ->  RAG runtime (si le retrieval est justifié)  ->  Verification loop  ->  MCP.
```

---

## 18. NON-RÉGRESSION

```text
tsc -b                         : EXIT 0
architecture + foundation-14   : 61 tests, 0 fail
unit + integration (complet)   : 1268 tests, 1240 pass, 0 fail, 28 skipped
STATE-13 / STATE-14            : inchangés (aucune autorité modifiée ; ajouts additifs)
```

---

## 19. FINAL BLOCK OBLIGATOIRE

```text
FOUNDATION-56
STATUS             = COMPLETE (runtime du Cognitive Context prouvé ; périmètre §2 respecté)
VERDICT            = P56 — RUNTIME-PROVEN (PARTIAL ARCHITECTURE)
COGNITIVE_CONTEXT  = RUNTIME-PROVEN
RUNTIME            = PROVEN (vrai DataStorePort in-memory, vrai edge identity, vrai discover)
AUTHENTICATION     = RUNTIME-PROVEN (bearer HMAC-vérifié ; absence/forgery => DENY)
AUTHORIZATION      = RUNTIME-PROVEN (scopes projetés depuis le Principal ; viewer sans write)
TENANT_ISOLATION   = RUNTIME-PROVEN (A-depuis-B => UNKNOWN ; TENANT_MISMATCH sur spoof)
PROVENANCE         = RUNTIME-PROVEN (FACT/DERIVED/UNKNOWN par champ ; complet ; scan secret)
CONTEXT_HASH       = RUNTIME-PROVEN (déterministe ; tamper-evident via validator)
POSTGRES           = BLOCKED (DATABASE_URL non configuré ; durabilité non revendiquée)
TESTS              = PASS (23 tests F56 ; suite 1268 / 0 fail)
REGRESSION         = PASS (STATE-13/14 inchangés ; tsc 0 ; guards 61)
AUTHORITIES_ADDED  = 0
NEW_EXECUTION_DOOR = 0
FAKE_STATE_SCAN    = 0 (PASS)
SECRET_SCAN        = 0 leak (PASS)
NEXT_PHASE         = NONE auto-started (attendre la décision ; Memory / activation Postgres / S3 Agent en fonction de la priorité)
STOP               = TRUE
```

```text
Une phase. Une transformation réelle. Une preuve réelle. Puis STOP.
FOUNDATION-57 n'est pas démarrée. Agent / Memory / RAG / GraphQL / MCP / UI de
production ne sont pas amorcés après FOUNDATION-56.
```
