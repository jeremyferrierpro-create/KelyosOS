# KelyOS OS2 vNext — STATE-03 · ARCHITECTURAL DECISION & TARGET-STATE RECONCILIATION

**Phase :** STATE-03 — décision architecturale de niveau projet et réconciliation de l’état cible.
**Périmètre :** dépôt réel `c:\Users\jerem\Desktop\OS2`, `OS2/` legacy.
**Statut :** COMPLETE · **Niveau :** lecture seule stricte · **CODE_CHANGE :** 0
**Livrables :** `docs/architecture/STATE-03-REPORT.md`, `docs/architecture/kelyos_vnext_state_03.json`

> **Question centrale :** à partir de l’état réel confirmé par STATE-02, quelle trajectoire architecturale fait passer KelyOS vNext de la fondation prouvée à un véritable produit, dans quel ordre, sans casser la spine gouvernée, sans seconde autorité, sans sur-abstraction ?
>
> **Réponse centrale :** la spine est solide et **capable d’accueillir de nouvelles capacités sans refonte** ; mais KelyOS **n’est pas encore un produit** et **n’est pas prêt pour la production**. Les deux **prérequis réels** qui conditionnent tout le reste ne sont pas de nouvelles verticales ni du UI, mais : **(1) la durabilité PostgreSQL (bloquée par l’environnement, pas par l’architecture — le code est prêt)** et **(2) une identité multi-tenant réellement authentifiée (aujourd’hui un simple en-tête asserti, non authentifié)**. La trajectoire cohérente avec l’état réel est donc **« Durabilité + identité d’abord, puis une capacité à valeur produit (3ᵉ verticale métier BUSINESS/CRM), puis la couche produit/UI »** — la première priorité devant produire un **résultat durable et vérifiable sur une verticale existante**, pour éviter à la fois le piège « infrastructure sans produit » et le piège « cockpit sur backend volage ».

---

## 1. Executive Summary

- **Fondation : SOLIDE.** Spine gouvernée, générique (deux consommateurs réels PROJECT + DOCUMENT depuis F51), fail-closed, 34 gardes, un seul serveur, une seule frontière IA, une seule porte de preuve. (STATE-02 ; §11/§14/§15 de STATE-01.)
- **Architecture : EXTENSIBLE sans refonte.** Le pattern verticale → autorités communes → spine F51 → Artifact/Renderer/Proof → `DataStorePort` est prouvé sur deux domaines distincts ; les gardes sont des allowlists fermées qui **accueillent** une nouvelle capacité sans s’affaiblir.
- **Produit : NON.** Pas de surface applicative multi-utilisateur durable : pas d’authentification réelle (identité assertie par en-tête), persistance active en mémoire, aucune UI/cockpit produit, capabilities métier (CRM/ERP/Voice/Agents) absentes.
- **Production : NON.** `POSTGRES durable = BLOCKED` on-demand (env non fourni) ; pas de TLS/channel-binding explicite dans le pool ; pas d’authN ; mémoire seule au runtime.
- **Décision :** priorité #1 = **rendre une verticale existante durable + authentifiée** (provisionner PG via l’infrastructure déjà écrite + substituer une identité authentifiée à `X-Tenant`), **sans créer d’autorité**. 3ᵉ verticale = **recommandée mais ensuite** (candidat : BUSINESS/CRM à valeur produit). UI/cockpit, Agent, React = **ensuite/plus tard**, jamais d’abord.
- **Garde-fou central :** ne pas confondre *présent sur disque*, *contractuel*, *servi*, *durable*, *produit*. STATE-02 a corrigé STATE-01 précisément sur ces glissements ; STATE-03 décide à partir des faits corrigés.

## 2. Central Question

Voir l’en-tête. Reformulée en critères :
1. Qu’est-ce qui constitue le **kernel générique** vs les **verticales** vs la **couche produit** ?
2. L’architecture actuelle peut-elle accueillir une capacité sans refonte ?
3. PostgreSQL est-il un blocage architectural ou environnemental, et que peut-on développer sans lui ?
4. Une UI/cockpit doit-elle précéder ou suivre durabilité + capacité ?
5. Un Agent/runtime est-il pertinent maintenant ?
6. Quelle est **la** prochaine priorité issue des dépendances réelles (pas d’une préférence) ?

## 3. Central Answer

Synthèse : **continuer à bâtir la capacité de produit, pas seulement l’infrastructure**, mais en commençant par les deux prérequis qui rendent l’infrastructure *signifiante* — durabilité et identité — éprouvés **sur une verticale existante**. Trajectoire = **A → B → C ordonnés par dépendance**, avec la contrainte que la première étape produise une preuve **durable + authentifiée + visible**, pas une nième brique abstraite.

## 4. Methodology

INSPECT → CROSS-CHECK → COMPARE → DECIDE. (§1) Relecture de STATE-01, STATE-02, F49, F50, F40-ROADMAP ; vérification directe dans le code des points structurants (routes servies, `TenantContext`/auth, `postgres/`, spine F51, contracts des plans, skills). Les rapports sont indices ; le code est autorité factuelle. **Aucune exécution de suite** (aucun fichier modifié) ; l’état test est repris de F50 (1283/0/47) et STATE-02, marqué comme tel.

## 5. Evidence Policy

Distinctions appliquées : IMPLEMENTED / RUNTIME-PROVEN / BROWSER-RUNTIME-PROVEN / CONTRACT-PROVEN / TESTED / BLOCKED / AVAILABLE / MISSING / PROPOSED / UNKNOWN / DEFERRED / OUT OF SCOPE. Ne sont **jamais** déduits : contrat→implémenté, implémenté→runtime, runtime→production. `présent sur disque ≠ actif`, `skill présent ≠ enregistré`, `route déclarée ≠ servie`, `rapport ≠ preuve actuelle`.

## 6. Current Architecture (cartographie des couches, vérifiée dans le code)

```
CLIENT / UI        index.html : #/vnext + HUD + os; /operator static HTML        [BRIDGE — non produit]
      ↓
HTTP / SERVING     services/api/src/server.ts — createServer UNIQUE @4101         [RUNTIME-PROVEN]
      ↓
ROUTING            switch path → run/ai/orchestration/application/intent/tools/
                   approvals/projects/documents/governor/health                    [RUNTIME-PROVEN]
      ↓
APPLICATION        orchestration.ts / application.ts (runGoverned*)               [RUNTIME-PROVEN]
      ↓
GOVERNANCE         Governor decideAdmission (governor.ts) + Risk (risk.ts) +
                   ApprovalStore (approvals.ts)                                    [RUNTIME-PROVEN, single doors]
      ↓
TOOL PLANE         tools.ts ToolRegistry + ToolPlaneOperator + ToolExecutor       [RUNTIME-PROVEN, single door]
      ↓
AI FRONTIER        ai/adapter.ts AIGateway + providers/ollama.ts                   [RUNTIME-PROVEN, single frontier; LLM non-autorité]
      ↓
VERTICAL CAPS      project-vertical.ts · document-vertical.ts                      [RUNTIME-PROVEN ×2]
                   design/graph/voice/business/knowledge/loop                      [CONTRACT-ONLY ×6]
      ↓
ARTIFACT           artifact.ts buildArtifact                                       [RUNTIME-PROVEN, single door]
      ↓
RENDERER           renderer.ts renderArtifact/validate                             [RUNTIME-PROVEN, single door]
      ↓
EXECUTION PROOF    execution-spine.ts deriveExecutionProof → proofFrom             [RUNTIME-PROVEN, generic F51]
      ↓
DATASTORE PORT     data/port.ts DataStorePort (19 méthodes)                        [RUNTIME-PROVEN]
      ↓
MEMORY / POSTGRES  store.ts (active)  /  postgres/{pg-store,repositories,pool,     [MEMORY RUNTIME-PROVEN;
                   config,migrate} (port complet + RLS set_config)                 POSTGRES = READY, DURABLE BLOCKED]
```
**Single doors identifiés :** `validateIr`, `hashContent`, `RiskLevel/classifyRisk`, `Governor.decideAdmission`, `ApprovalStore`, `ToolRegistry/ToolExecutor/ToolPlaneOperator`, `discoverModels`, `AIGateway`+`providers/ollama.ts`, `ModelReservationLedger`, `buildArtifact`, `renderArtifact`, `deriveExecutionProof`, `DataStorePort`, `pg` (pool.ts), `createServer`. Une capacité ajoutée **réutilise** ces portes ; elle n’en crée pas de parallèle (garde 14ag/14ah le vérifie).

## 7. Capability Map

| Capability | Code | Contract | Runtime | Browser | Persistence | Status |
|---|---|---|---|---|---|---|
| PROJECT | ✅ | ✅ | ✅ | ✅ (F44) | memory ✅ / pg ready | **RUNTIME-PROVEN** |
| DOCUMENT | ✅ | ✅ | ✅ | ✗ | memory ✅ / pg ready | **RUNTIME-PROVEN** |
| DESIGN | ✗ | ✅ validate/normalize | ✗ | ✗ | ✗ | CONTRACT-ONLY |
| GRAPH | ✗ | ✅ validate/normalize | ✗ | ✗ | ✗ | CONTRACT-ONLY |
| VOICE | ✗ | ✅ build/validate ×4 | ✗ | ✗ | ✗ | CONTRACT-ONLY (dépend serveurs figés) |
| BUSINESS | ✗ | ✅ party/item/quote/order/invoice/production/workitem | ✗ | ✗ | ✗ | CONTRACT-ONLY (CRM/ERP sémantique) |
| KNOWLEDGE | ✗ | ✅ source/record/context/snapshot | ✗ | ✗ | ✗ | CONTRACT-ONLY (RAG, dépend modèle embeddings) |
| LOOP | bridge `runGovernedDevelopmentLoop` ✅ non-routé | ✅ | ✗ (non servi) | ✗ | ✗ | CONTRACT/CODE — **non-servi** |
| CRM | ✗ | via BUSINESS | ✗ | ✗ | ✗ | MISSING (hors scope) |
| ERP | ✗ | via BUSINESS | ✗ | ✗ | ✗ | MISSING (hors scope) |
| AGENTS | ✗ | ✗ (intelligence/orchestration ≠ agent) | ✗ | ✗ | ✗ | MISSING |

Ne sont extrapolées : aucune cellule. BUSINESS porte déjà une sémantique CRM/ERP **contractuelle** (parties, items, devis/commandes/factures, ordres de production, work items) — fait important pour §14.

## 8. Generic Spine (kernel) vs verticales vs couche produit (§4, séparation stricte)

**KERNEL générique (réutilisable par toute capacité) :** `KelyosIr`+`validateIr`, `hashContent`, `Risk`/`Governor`, `ApprovalStore`, `ToolRegistry`/`ToolExecutor`/`ToolPlaneOperator`, `AIGateway`/`ollama`/`ModelRegistry`/`Ledger`, `buildArtifact`, `renderArtifact`, `deriveExecutionProof`, `DataStorePort`, `orchestration`/`application`, `server`/routing, security (scope tokens, `sanitizeForLog`, CSP), guards.

**Capability-specific (métier, par verticale) :** `project-vertical.ts` (spéc PROJECT, serialize, operator spec step), `document-vertical.ts` (extraction PDF→IR, serializer DOCUMENT). Chacun **consomme** le kernel, ne le redéclare pas.

**Product/application layer (ce qui manque pour être un produit) :** authentification + identité locataire réelle, gestion de session/utilisateur exposée, cockpit/UI durable, workflows orientés utilisateur final, provisioning d’environnement. Aujourd’hui **quasi absent** : seul le HUD statique + index.html bridge existent.

## 9. Product Layer (état réel)

- **Présent :** projection HUD (`/api/hud`), `documentSliceStatus`/`projectSliceStatus` dans `/api/health`, serving markdown/html des artifacts, `/operator` statique.
- **Absent :** login/authN, gestion multi-tenant authentifiée (il y a `TenantContext`/`UserRow(userId,tenantId)` + `assertTenantContext` + cas `UNAUTHORIZED`, **mais aucune dérivation authentifiée de l’identité** — l’en-tête est asserti, pas prouvé), tableau de bord persistant, compteurs d’usage réels.
- Conséquence : la couche produit est un **pont de démonstration**, pas un produit.

## 10. Initial Vision (pré-Foundation, preuves `OS2/README`, `OS2/IDEA.md`)

Cockpit « poste de pilotage » d’une agence de développement web **de bout en bout**, animé par IA/agents, couvrant CRM, ERP, price estimation, requirement→design→code→deploy, Voice, Figma, PC-operator, self-diagnosis/evolution. Vision **durable et cohérente** avec la spine (gouvernance = exigence de la vision, pas accident). La spine est le socle de cette vision ; elle n’en est pas encore l’expression produit.

## 11. Initial Plan (F40-ROADMAP — le plan de dépendances explicite)

`FOUNDATION-40-ROADMAP.md` a **déjà** ordonné la trajectoire par dépendances réelles : PROJECT (1ʳᵉ verticale) → DESIGN/GRAPH → ENGINEERING (FS gated) → KNOWLEDGE → VOICE → AGENTS → PC OPERATOR → BUSINESS (CRM/ERP) → COMMUNICATION → DIAGNOSIS → GOVERNED EVOLUTION ; avec **React @4150 ouvert « seulement si le déclencheur ADR est satisfait »** (§F44) ; et des prérequis transverses : **PG autorisé reproductible en CI**, **STOP-via-HTTP**, **injection du permission resolver**.

> Constat clé : **le plan initial avait raison sur l’ordre** (durabilité/permission en prérequis, UI conditionnelle, capacités métier après la première verticale prouvée). STATE-03 **réconcilie** l’exécution réelle avec ce plan plutôt que d’inventer une nouvelle doctrine.

## 12. Historical Reconciliation (plan F40 vs exécution F41→F51)

| Élément F40 prévu | Réalisé F41–F51 | Écart |
|---|---|---|
| F41 PROJECT 1ʳᵉ verticale | ✅ F41→F46 PROJECT runtime + browser | conforme |
| F42 PG durable | ❌ **BLOCKED** (env) — reporté, non réalisé | **déviation majeure** : la durabilité, prérequis F40, n’est jamais passée au concret |
| F44 UI trigger React @4150 | ❌ React non ouvert ; HUD/index statiques | conforme (déclencheur non atteint) — l’UI n’a **pas** été prématurément bâtie |
| F45+ DESIGN/GRAPH runtime | ❌ restés CONTRACT-ONLY | différé |
| F47 KNOWLEDGE / F48 VOICE | ❌ CONTRACT-ONLY | différé |
| F49 AGENTS/SKILLS runtime | ❌ non réalisé (F54 a jugé la base insuffisante) | différé |
| — | ✅ F50 DOCUMENT 2ᵉ verticale (hors numérotation F40) | **ajout** non prévu : la généricité a été renforcée avant les capacités métier |
| — | ✅ F51 refactor spine générique | **consolidation** non prévue au plan |

Reconciliation : le projet a **over-investi dans la généricité/consolidation** (F50 2ᵉ verticale, F51 refactor, 34 gardes) **au lieu d’encaisser la durabilité (F42) et les capacités métier** que le plan F40 considérait comme suivantes. C’est le diagnostic central de §6 (valeur transfer).

## 13. Target Architecture (réaliste)

```
                    ┌───────────────────────────────────────────┐
   PRODUIT          │  Product/App layer : authN réelle · identité │  ← À CRÉER (manque)
                    │  tenant · cockpit/UI minimal durable        │
                    ├───────────────────────────────────────────┤
   CAPACITÉS        │  KERNEL générique (inchangé, F51)          │  ← DÉJÀ PROUVÉ
                    │  + verticales : PROJECT · DOCUMENT ·        │  ← 3ᵉ verticale
                    │    BUSINESS/CRM (valeur produit) · …         │    métier = NEXT
                    ├───────────────────────────────────────────┤
   INFRA            │  DataStorePort → Memory (dev) · PgDataStore │  ← Pg prêt ; à ACTIVER
                    │  durable + TLS + RLS authentifiée           │
                    └───────────────────────────────────────────┘
```
Règles : le kernel **reste générique** ; chaque capacité est capability-specific ; la couche produit est **spécifique au produit** et ne devient jamais une autorité ; l’infrastructure (PG) est **branchée, pas réécrite**. Aucune abstraction générique nouvelle sans **≥2 consommateurs réels** ou nécessité démontrable (leçon F47→F51 appliquée).

## 14. Option A — Durability First

`PostgreSQL réel → durable proof → tenant isolation → idempotency → production-grade → verticales suivantes`.
- **Avantages :** convertit la frontière honnête unique (`POSTGRES BLOCKED`) en force ; active d’un coup la valeur réelle de la spine (preuve/approbation/lineage **persistants**) ; **risque spine quasi nul** (le `PgDataStore` + RLS + migrations sont déjà écrits — c’est du *câblage*, pas de l’architecture) ; débloque la production.
- **Risques :** **infra sans produit** — 51 phases d’infrastructure pourraient en devenir 52 sans surface utilisateur (§6.7) ; ne livre aucune valeur métier visible en soi ; dépend d’un env externe (provisioning, secrets).
- **Dépendances :** un PostgreSQL autorisé + `DATABASE_URL` + migrations + le harnais F12/F34/F42 existant ; **authN/identité** pour que le multi-tenant soit réel (sinon RLS protège contre un en-tête spoofé, pas contre un attaquant).
- **Valeur business :** indirecte (confiance, conformité, reprise après crash). **Valeur architecturale :** élevée. **Régression :** faible. **Dette :** faible. **Démontrabilité :** forte (reprise après redémarrage). **Coût complexité :** faible en code, moyen en ops.
- **Verdict A :** **PRÉREQUIS, pas une fin.** À faire **en couplant** avec identité + une preuve sur verticale existante, pour ne pas retomber dans infra-sans-produit.

## 15. Option B — Capability First

`2ᵉ famille métier / 3ᵉ verticale → validation du pattern → Agent → UI → PostgreSQL durable`.
- **Avantages :** rapproche le plus vite du **produit initial** (une capacité qui rend un service métier) ; teste la généricité sur un 3ᵉ domaine ; produit une démo à valeur.
- **Risques :** on bâtit la 3ᵉ verticale **sur mémoire volage** → la preuve/lineage ne survivent pas au redémarrage → **dette de durabilité reportée** ; risque de multiplier les verticales avant d’avoir un produit cohérent ; l’Agent **avant** la base (F54 l’a jugé prématuré).
- **Dépendances :** kernel (✅ prêt) ; mais **sans PG**, chaque verticale devra être re-prouvée durable plus tard.
- **Valeur business :** élevée si la capacité choisie est à valeur (BUSINESS/CRM). **Architecturale :** moyenne (valide le pattern). **Régression :** faible (allowlists fermées). **Coût :** moyen.
- **Verdict B :** **le bon *deuxième* pas**, pas le premier — une capacité sans durabilité reste une démo.

## 16. Option C — Product First

`UI/cockpit → auth/tenant → capability métier → persistence → agents`.
- **Avantages :** materialise le produit tôt, utile pour le feedback ; met auth/tenant en tête (qui *sont* des prérequis réels).
- **Risques :** **le plus grave** — cockpit sur backend non durable, non authentifié, mono-en-tête = **château de cartes** ; UI prématurée fige des contrats avant qu’ils soient stables ; contredit le déclencheur ADR F40 (React @4150 *seulement si* trigger). **Sur-abstraction UI** possible.
- **Dépendances :** dépend en réalité de A (durability) + B (capacité) pour être signifiant.
- **Valeur immédiate perçue :** haute ; **valeur réelle :** faible tant que A/B absents. **Coût :** élevé (frontend + dettes). 
- **Verdict C :** **REJETÉ en premier.** La couche produit doit suivre, pas précéder.

## 17. PostgreSQL Decision (§9)

- `architecture PostgreSQL = READY` (PgDataStore complet, RLS via `set_config('app.tenant_id', $1, true)`, migrations `migrate.ts`, harness F12/F34/F42 historique).
- `environment PostgreSQL = BLOCKED` — **naturellement environnemental/opérationnel** : aucune `DATABASE_URL` provisionnée (`ls .env*` vide au scope vNext), pas d’instance autorisée. Ce n’est **ni** architectural **ni** technique.
- Que peut-on développer **sans** PG : toute la logique de capacité (IR, validation, gouvernance, artifact, renderer, preuve), les verticales, l’UI, les tests runtime-memory. Ce qu’on **ne peut pas honnêtement** prouver sans PG : la **durabilité** (survie redémarrage), la **preuve durable**, l’**idempotence multi-process**, l’**isolation RLS sous charge réelle**, la production.
- **Décision :** provisionner PG est **la première action à haute leverage / bas risque**, car le code est prêt et c’est le seul item *permanent-blocking* pour la production. Traiter comme **ENV-BLOCKED → PROVISION**, pas comme chantier d’ingénierie.

## 18. UI Decision (§10)

État réel : `/operator` statique, HUD (`/api/hud`, read-model, « UI never authority »), `index.html` bridge, serving markdown/html. **Pas de cockpit produit.**
- **Option 1 — Vanilla / serveur existant :** coût architectural **nul** (aucune dépendance, pas de 2ᵉ frontend) ; suffit pour un cockpit minimal consommant les routes servies ; limité pour du interactif riche.
- **Option 2 — React intégré au système existant :** plus riche, mais introduit build/toolchain et le risque de *seconde autorité de rendu* si mal isolé ; **doit rester une vue** des autorités, jamais un état parallèle. Coût moyen. Le trigger ADR F40 (React @4150) n’est **pas** atteint.
- **Option 3 — Nouvelle couche frontend séparée :** **coût le plus élevé + risque de fork** du serving (2ᵉ serveur/autorité) ; NON justifié.
- **Recommandation :** **ne pas décider React parce qu’une UI future est nécessaire.** Pour l’instant : **Option 1** (vanilla consommant l’API servie) suffit pour rendre un résultat durable visible ; React/Option 2 **seulement** quand une capacité métier stable + durable + authentifiée l’exige (déclencheur ADR). L’UI vient **après** A+B.

## 19. Agent Decision (§11)

KelyOS possède **Tool**, **LLM** (gateway), **Orchestration** — mais **pas** Agent. Absents : `Agent`, `AgentProfile`, runtime, execution, memory, tools propres, governance agent, lifecycle. Orchestration/intelligence ≠ Agent (confusion explicitement évitée, cf. F54).
> **Est-il pertinent de construire un Agent maintenant ?** **NON.** F54 a verdict **D — NOT JUSTIFIED** : le prérequis réel est la **base** (durabilité + identité + ≥1 capacité métier stable), pas le Skill ni l’Agent. Construire un Agent maintenant = sur-abstraire une autorité d’exécution au-dessus d’une spine non durable et non authentifiée. **DIFFÉRÉ** après A (+ une capacité B).

## 20. Skills / Qoder Decision (§12)

Disque : `.qoder/rules/kelyos-vnext-operating-rules.md` (**ACTIF** — ce contrat est appliqué) ; `qoder-plugins/kelyos-vnext-engineering/` avec `plugin.json` + ~15 `SKILL.md` (**PRÉSENTS mais NON ENREGISTRÉS** — `qodercli` introuvable, donc *invocabilité = UNKNOWN*). `.agents/skills/typesafe-ai` présent. Distinction appliquée : **présent sur disque ≠ enregistré ≠ actif ≠ invocable.**
- **Décision :** **ne pas modifier le système de skills/Qoder** dans STATE-03 (règle §23). Les skills ne sont **pas** le facteur limitant du produit ; ils relèvent de l’Agent (différé). Utilité future : un sous-ensemble de skills (ex. typesafe/governance) sera utile **après** qu’une capacité durable existe. **Aucune action maintenant.**

## 21. Third Vertical Decision (§14)

**Une 3ᵉ verticale est-elle nécessaire ?** Oui pour prouver la généricité **et** livrer de la valeur produit — mais **après** durabilité (sinon dette). Candidats réalistes (contrats **déjà écrits**, §7) :

| Candidat | Distance vs PROJECT/DOC | Nouvelles contraintes | Nouvelles autorités | Valeur démonstrative | Valeur produit | Teste la généricité | Coût |
|---|---|---|---|---|---|---|---|
| **BUSINESS (CRM/ERP)** | grande (parties, devis, production) | financial ⇒ VALIDATION ; possible send externe | aucune (réutilise) | forte (domaine vraiment autre) | **élevée (cœur vision)** | **oui, fort** | moyen |
| **GRAPH (arch/MCD/UML)** | moyenne | renderer déterministe (Mermaid/texte) | aucune | forte (renderer réel) | moyenne | oui | moyen |
| **DESIGN (Figma-like)** | moyenne | dépend source externe (Figma) | aucune | moyenne | moyenne | partiel | moyen+ |
| **VOICE** | grande | serveurs figés 4104/4102 externes | aucune | faible seule | moyenne | oui mais externe | élevé |
| **KNOWLEDGE (RAG)** | grande | modèle embeddings certifié | aucune | moyenne | moyenne | oui mais externe | élevé |

**Recommandation (sans implémenter) :** **BUSINESS** comme 3ᵉ verticale — c’est le domaine où la **valeur produit initiale** (CRM/ERP/price estimation) vit, le plus susceptible de **tester la vraie généricité** (workflow à sensation financière, donc approval/VALIDATION), **sans dépendance externe** (contrairement à Voice/Knowledge/Design). **GRAPH** en alternative purement architecturale (teste un renderer déterministe réel sans externe). **Ne pas l’implémenter ici.**

## 22. Technical Debt (§16)

| Debt | Impact | Severity | Evidence | Trigger for fixing | Timing |
|---|---|---|---|---|---|
| Durabilité non activée (PG BLOCKED) | preuve/lineage ne survivent pas au restart ; pas de prod | **élevée** | F42/F17 STATE-02 ; `DATABASE_URL` absente | avant tout usage multi-utilisateur réel | **NOW** |
| Identité non authentifiée (`X-Tenant` asserti) | isolation RLS contournable par spoofing ; mono-tenant en pratique | **élevée** | auth grep : aucun login/jwt/session | avant prod / avant 2ᵉ tenant | **NOW** |
| Pas de TLS / channel-binding dans le pool | secret en clair sur le réseau | **moyenne+** | `pool.ts` : aucune option `ssl` | dès qu’une instance PG distante existe | avec NOW |
| LOOP bridge écrit mais non servi | capacité contractuelle morte ; confusion | faible | `runGovernedDevelopmentLoop` non routé | quand Agent/evolution (différé) | LATER |
| `proofFrom` dupliqué vs spine F51 | résiduel de refactor | faible | STATE-02 §11 (guard 14ah vérifie l’absence de privée) | nettoyé par F51 ; vigilance | DONE/monitor |
| Skills non enregistrés (agent-bundle) | skills déclarés mais pas invocables | faible | `qodercli` introuvable | si on s’appuie sur skills | avec Agent (différé) |
| Divergence numérotation F40↔F41–51 | lisibilité du plan | faible | §12 | réaligner le plan, pas le code | documentation |

## 23. Over-engineering Risks (§15)

| Tendance prématurée | Verdict | Raison |
|---|---|---|
| `UniversalVerticalManager` / framework de verticale | **REJECT** | 2 verticales ne prouvent pas qu’une abstraction commune d’orchestration de verticale soit nécessaire |
| Abstraction de serving/proof générique supplémentaire | **REJECT** | F51 a déjà la porte unique ; ne pas sur-extraire au-delà |
| Agent framework complet maintenant | **DEFER** | base non durable/non authentifiée (F54 = D) |
| Self-evolution / GOVERNED EVOLUTION | **DEFER** | nécessite un produit existant à faire évoluer |
| Orchestration universelle | **KEEP (existant)** | déjà contractuelle ; ne pas l’étendre sans consommateur |
| Nouvelle plateforme frontend (React séparé) | **REJECT maintenant** | trigger ADR non atteint ; Option 1 suffit |
| Multiplication des FOUNDATION-5x/6x | **REJECT** | créer des phases pour prolonger la numérotation = dérive ; on décide, on ne remplit pas |
| Nouvelles autorités | **REJECT** | invariant une-seule-autorité ; toute capacité réutilise les portes |
| Abstraction sans consommateur | **REQUIRES EVIDENCE** | règle des ≥2 consommateurs |

## 24. Roadmap (NOW / NEXT / LATER, avec dépendances) (§13/§18)

```text
CURRENT STATE (spine générique prouvée ×2 · mémoire · identité assertie · PG READY mais BLOCKED)
     │
     ├── PREREQ-1 : provisionner PostgreSQL (env + migrations + harnais F12/F34/F42)  [ENV-BLOCKED → PROVISION]
     ├── PREREQ-2 : identité locataire AUTHENTIFIÉE (remplacer l’assertion d’en-tête)  [MISSING → BUILD, sans autorité]
     └── DECISION  : verrouiller la capacité produit cible (BUSINESS/CRM)              [à trancher par l’humain]
             │
             ▼
NEXT 1 (fondu PREREQ-1+2) : PROJECT ou DOCUMENT prouvé DURABLE + AUTHENTIFIÉ + résultat visible
             │            (+ TLS/channel-binding dès instance distante)
             ▼
NEXT 2 : 3ᵉ verticale BUSINESS/CRM sur la spine (pattern validé, valeur produit, durable)
             │
             ▼
INTEGRATION : cockpit/UI minimal (vanilla) consommant l’API servie — après stabilité
             │
             ▼
LATER (CONDITIONNEL) : Agent runtime · Voice/Knowledge/Design/Graph · React@4150 · PC-operator · Skills enregistrés · CRM/ERP complets · Self-evolution
```
Catégories : **DONE** (kernel, PROJECT, DOCUMENT, Artifact/Renderer/Proof, DataStorePort) · **PROVEN** (gouvernance, tool plane, AI frontier) · **BLOCKED** (PG durable on-demand = env) · **PREREQUISITE** (provisionner PG · authN réelle · TLS) · **NEXT** (durable+auth sur verticale existante · 3ᵉ verticale BUSINESS) · **LATER** (UI cockpit, Graph/Design, Knowledge/Voice) · **DEFERRED** (Agent, self-evolution, PC-operator, React) · **CONDITIONAL** (React trigger ADR, Voice externes) · **OUT OF SCOPE** (implémentation en STATE-03).

## 25. Final Cartography (§19)

```text
KELYOS vNext
│
├── GOVERNED SPINE (générique, RUNTIME-PROVEN, F51)
│   ├── KelyosIr · validateIr · hashContent
│   ├── Risk · Governor.decideAdmission · ApprovalStore
│   ├── ToolRegistry · ToolPlaneOperator · ToolExecutor
│   ├── AIGateway · providers/ollama · ModelRegistry · Ledger   (LLM ≠ autorité)
│   ├── buildArtifact · renderArtifact · deriveExecutionProof
│   ├── DataStorePort · orchestration/application · server@4101 (createServer UNIQUE)
│   └── security (scope tokens · sanitizeForLog · CSP) · 34 guards (14a→14ah)
│
├── RUNTIME-PROVEN VERTICALS
│   ├── PROJECT (code+runtime+browser, memory durable)
│   └── DOCUMENT (code+runtime, memory durable)
│
├── CONTRACT-ONLY (×6)  design · graph · voice · business · knowledge · loop(non-servi)
│
├── PRODUCT / APP LAYER  ◀── LE MANQUE POUR ÊTRE UN PRODUIT
│   ├── AUTHENTIFICATION réelle           MISSING
│   ├── identité TENANT authentifiée       PARTIAL (asserti, non authN)
│   ├── cockpit / UI durable               MISSING (HUD/bridge = pont de démo)
│   └── workflows orientés utilisateur     MISSING
│
├── INFRASTRUCTURE
│   ├── Memory (RUNTIME-PROVEN, actif)
│   └── PostgreSQL PgDataStore (READY ; DURABLE = BLOCKED env ; TLS absent)
│
└── FUTURE / DEFERRED
    ├── Agent runtime (DEFER — F54 = D)   · Skills enregistrés (disk ≠ actif)
    ├── CRM/ERP complets (via BUSINESS)   · Voice/Knowledge/Design/Graph runtime
    ├── React@4150 (CONDITIONNEL, trigger ADR) · PC-operator · Self-evolution
```

## 26. Maturity Matrix (§20)

| Domaine | Implémenté | Runtime | Contract | Browser | Durable | Production |
|---|--:|--:|--:|--:|--:|--:|
| Spine | ✅ | ✅ | ✅ | — | ❌ (memory) | ❌ |
| Governance | ✅ | ✅ | ✅ | — | ❌ | ❌ |
| AI | ✅ | ✅ | ✅ | — | ❌ | ❌ (1 provider) |
| PROJECT | ✅ | ✅ | ✅ | ✅ | ❌ | ❌ |
| DOCUMENT | ✅ | ✅ | ✅ | ✗ | ❌ | ❌ |
| Artifact | ✅ | ✅ | ✅ | — | ❌ | ❌ |
| Renderer | ✅ | ✅ | ✅ | — | ❌ | ❌ |
| Proof | ✅ | ✅ | ✅ | — | ❌ | ❌ |
| PostgreSQL | ✅ | ✅(harness) | ✅ | — | **BLOCKED** | ❌ |
| Auth | ✗ | ✗ | ✗ | ✗ | ✗ | ❌ |
| Multi-tenant | ✅(data) | ✅(assert) | ✅ | — | ❌ | ❌ (non authN) |
| UI | partiel | bridge | ✗ | HUD | ❌ | ❌ |
| Agent | ✗ | ✗ | ✗ | ✗ | ✗ | ❌ |
| CRM | ✗ | ✗ | ✅(business) | ✗ | ✗ | ❌ |
| ERP | ✗ | ✗ | ✅(business) | ✗ | ✗ | ❌ |

## 27. Unknowns (§21)

- **UNKNOWN-01** — Durabilité PG sous env autorisé réel aujourd’hui. Why unknown : aucune `DATABASE_URL` provisionnée ; preuves F04B/F12/F34 **historiques**. Impact : bloque production. How to resolve : provisionner + rejouer le harnais.
- **UNKNOWN-02** — Comportement TLS/channel-binding en transit. Why unknown : non paramétré dans `pool.ts`, non testé. Impact : sécurité réseau. How to resolve : config `ssl` + test contre instance distante.
- **UNKNOWN-03** — En-tête `X-Tenant` : une authN amont existe-t-elle en déploiement (reverse-proxy) ? Why unknown : le code assertit, neauthentifie pas. Impact : isolation réelle. How to resolve : décider du périmètre authN (interne vs edge).
- **UNKNOWN-04** — Skills Qoder invocables. Why unknown : présents non enregistrés (`qodercli` absent). Impact : faible (différé). How to resolve : enregistrer quand la base produit existe.
- **UNKNOWN-05** — État actuel de la suite (1283/0/47 = F50). Why unknown : non rejouée en STATE-03 (lecture seule, aucun fichier modifié). Impact : moyen (propreté). How to resolve : lancer `npm test` avant toute implémentation.
- **UNKNOWN-06** — Capacité produit cible définitive (BUSINESS vs GRAPH). Why unknown : décision business/marché, pas déductible du code. Impact : oriente la 3ᵉ verticale. How to resolve : arbitrage humain (§28 E).

## 28. Verdict (5 avis séparés, non fusionnés) (§22)

- **A — Fondation : SOLIDE.** Spine gouvernée, générique (2 consommateurs), fail-closed, fortement gardée, prouvée. Classification : **CONFIRMED (code)**.
- **B — Architecture : OUI, extensible sans refonte.** Le kernel accueille une capacité via réutilisation des portes ; les gardes sont des allowlists fermées conçues pour cela (F50 a prouvé l’ajout d’une 2ᵗᵉ verticale sans toucher au kernel). Classification : **CONFIRMED**.
- **C — Produit : NON.** Aucune surface applicative durable, authentifiée, multi-utilisateur à valeur métier end-to-end ; HUD/bridge = démonstration. Classification : **NOT A PRODUCT**.
- **D — Production : NON.** Durabilité BLOCKED on-demand, authN absente, TLS absent, mémoire active. Classification : **NOT PRODUCTION-READY**.
- **E — Prochaine étape (décision à prendre maintenant) :** **verrouiller l’ordre** — (1) provisionner PG + (2) identité authentifiée, éprouvés **conjointement sur une verticale existante**, *puis* (3) 3ᵉ verticale BUSINESS. L’arbitrage **humain** requis : la capacité produit cible (UNKNOWN-06) et le périmètre d’authN (UNKNOWN-03).

## 29. Deliverables

- `docs/architecture/STATE-03-REPORT.md` (ce document).
- `docs/architecture/kelyos_vnext_state_03.json` (machine).
- **CODE_CHANGE = 0** strictement respecté : deux fichiers de documentation créés, aucun autre.

## 30. Final Architectural Recommendation (§17)

> **RECOMMENDED_NEXT_STEP :** Rendre **une verticale existante (PROJECT ou DOCUMENT) durable et authentifiée** : provisionner PostgreSQL (env + migrations + harnais F12/F34/F42 déjà écrits), substituer une **identité locataire authentifiée** à l’assertion `X-Tenant`, ajouter **TLS/channel-binding** au pool, et **prouver** un cycle complet (run→approval→artifact→proof) **survie au redémarrage** — **sans aucune nouvelle autorité**.
>
> **WHY :** ce sont les deux **prérequis réels** (durabilité + identité) qui rendent la valeur de la spine (preuve/approbation/lineage) *signifiante* et débloquent la production ; les réaliser **sur une verticale existante** force un résultat **visible** et évite le piège « infrastructure sans produit ». Levier maximal, risque minimal (le code PG est prêt — câblage, pas architecture).
>
> **PREREQUISITES :** instance PG autorisée + `DATABASE_URL` ; décision du périmètre authN (UNKNOWN-03) ; rejouer la suite (UNKNOWN-05).
>
> **WHAT_NOT_TO_DO :** ne **pas** créer de 3ᵉ verticale maintenant ; ne **pas** bâtir de cockpit/React ; ne **pas** construire l’Agent ; ne **pas** toucher skills/`.qoder` ; ne **pas** affaiblir les gardes ; ne **pas** inventer d’abstraction sans ≥2 consommateurs ; ne **pas** configurer l’implémentation en STATE-03.
>
> **SUCCESS_CRITERIA :** preuve ExecutionConservation vérifiée après redémarrage process sur tenant authentifié ; cross-tenant nié par authN (non par en-tête) ; 0 régression de suite ; 0 nouvelle autorité ; gardes verts.

---

```text
STATE-03
STATUS = COMPLETE
VERDICT = A=CONFIRMED(solid) · B=EXTENSIBLE-NO-REFOCUS · C=NOT-A-PRODUCT · D=NOT-PRODUCTION-READY · E=DECIDE-ORDER(durability+auth first)
CODE_CHANGE = 0

FOUNDATION = SOLID / CONFIRMED (code)
ARCHITECTURE = EXTENSIBLE sans refonte (allowlists fermées, kernel réutilisable)
PRODUCT = NON — pas de surface durable/authentifiée/métier
PRODUCTION_READINESS = NON — PG BLOCKED · authN absente · TLS absent · mémoire active

CURRENT_VERTICALS = PROJECT (runtime+browser) · DOCUMENT (runtime)   [×2]
CONTRACT_ONLY = 6 (design, graph, voice, business, knowledge, loop-non-servi)
BLOCKED = PostgreSQL durable (ENV) — 0 blocker architectural
MISSING = authN réelle · cockpit produit · Agent · capabilities métier runtime · TLS · enregistrement skills

RECOMMENDED_NEXT_STEP = Verticale existante DURABLE + AUTHENTIFIÉE (PG + identité + TLS), sans nouvelle autorité
ALTERNATIVE = Capability First (3ᵉ verticale BUSINESS) si la durabilité ne peut être provisionnée immédiatement
DEFERRED = Agent · self-evolution · PC-operator · React@4150 · Voice/Knowledge/Design · CRM/ERP complets

POSTGRES = ARCHITECTURE READY · ENVIRONMENT BLOCKED → PROVISION (priorité 1)
UI = VANILLA après durabilité+capacité · React CONDITIONNEL (trigger ADR) · NON maintenant
AGENT = DEFER (F54 = D — base insuffisante)
SKILLS = présents non enregistrés · NE PAS MODIFIER (hors scope STATE-03)

UNKNOWN_COUNT = 6
EVIDENCE_COVERAGE = HIGH sur spine/verticals/PG-readiness · MOYENNE sur suite actuelle (non rejouée) et authN edge

STOP = TRUE
NEXT_PHASE = NOT_STARTED
```

**STOP.** STATE-03 produit une **carte décisionnelle**, pas une implémentation. STATE-04 n’est pas proposé. La prochaine action est un **arbitrage humain** : provisionner la durabilité + l’identité, et trancher la capacité produit cible.
