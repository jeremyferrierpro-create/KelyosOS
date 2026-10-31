# Feature Specification : Bascule D5 — les outils de développement réellement pilotés depuis le cockpit (commande → exécution réelle → résultat journalisé)

**Feature Branch**: `020-bascule-outils-dev-gouvernes`
**Created**: 2026-10-29
**Status**: spécifiée — voir `specs/REGISTRE.md` § P055
**Input**: User description : « Moteur `#17 browser-dev-tools` — bascule D5 : les commandes du cockpit doivent piloter les outils **réellement enregistrés** dans le registre gouverné du noyau, exécuter pour de vrai, et rendre un résultat **journalisé** ; le bac à sable navigateur devient un repli **étiqueté**, pas le chemin par défaut. »
**Déclencheur** : chaîne de dépendances G4 (`docs/kelyos-transformation/PLAN-IMPLEMENTATION-GLOBAL.md` §4), critère d'acceptation « commande → exécution réelle → résultat journalisé ». `docs/PLAN-ET-REGISTRE-MOTEURS-KELYOS.md` D5 décrète que « les outils navigateur (…) sont un **repli étiqueté**, à terme remplacés par le **Tool Registry gouverné** » ; la ligne `#17` du même document porte « Outils navigateur **non gouvernés** (D5). Critère : passer par #1/#21 ».

## Contexte et terrain mesuré (2026-10-29)

| Mesure | Valeur constatée |
|--------|------------------|
| Outils réellement enregistrés (`buildDefaultRegistry()`, `src/lib/kernel/tools.ts:191`) | **10** : `project.analyze`, `system.info`, `test.sleep` (hors production), `code.execute`, `test.run`, `file.write`, `skill.load`, `doc.query`, `image.analyze`, `code.analyze` |
| Outils déclarés par le catalogue `#17` (`toolRefs`) | 5 : `project.analyze`, `code.execute`, `test.run`, `file.write`, `code.analyze` — **les 5 existent** dans le registre |
| Outils effectivement pilotés depuis l'interface | **2** : `system.info` (2 sites, `useKelyos.ts:934` et `:1073`) et `code.execute` (1 site, `useKelyos.ts:994`, bouton « Run (gouverné) » de `Code.tsx`) |
| `test.run`, `file.write`, `project.analyze`, `code.analyze` pilotés par l'interface | **0 site d'appel** — quatre des cinq outils de `#17` sont hors de portée de l'écran |
| Terminal (`src/components/apps/Terminal.tsx`, 239 lignes) | **0** import du client gouverné, **0** dispatch d'outil serveur. `js`/`py` → bac à sable **navigateur** (`src/lib/runtime/exec`). `ls`/`cat` → store local. `run`/`ask` → macros d'interface |
| Valeurs inventées rendues par le Terminal | `neofetch` : « Agents: **7 online** » (ligne 170) et « Theme: midnight » — non mesurés ; `whoami` : « you — the operator » (ligne 155) — **aucun** rattachement à la session, au tenant ni aux portées réelles |
| Voie d'exécution gouvernée disponible | `createGovernedMission` → `executeGovernedMission(id, tool, args)` → `readGovernedMission` (`src/lib/cockpitClient.ts`), route `POST /api/cockpit/missions/[id]/execute` qui **remonte déjà** `approvalRequired` + vue assainie de l'approbation (ligne 53) |
| Portées de la session de démonstration (`src/lib/kernel/session.ts:39`) | `DEMO_SCOPES = ["mission:read", "mission:write", "tool:execute"]` — suffisantes pour les 5 outils de `#17` (`file.write` exige `mission:write` + `tool:execute`) |
| Garde d'écriture à risque (feature 008, `execution.ts:141`) | un outil `risk: "high"` (`file.write`) **n'est jamais exécuté** sans approbation humaine valide pour l'empreinte exacte ; la mission passe `awaiting_approval`, la demande est persistée dans `kernel_mission_approvals` |
| Routes d'approbation | **existent et sont gouvernées** : `GET /api/missions/:id/approvals` (`mission:read`) et `POST /api/missions/:id/approvals/:approvalId/decision` (`mission:write` + `tool:execute`, `assertTrustedOrigin`, CAS `pending → approved|denied`) |
| Client navigateur pour ces routes | **aucune fonction** — `approvals` n'apparaît que dans la **vue** d'audit (`auditClient.ts`, `MissionAudit.tsx`) : un opérateur qui déclenche une écriture à risque depuis l'écran reste **bloqué sans surface pour décider** |
| Divergence de contrat client ↔ serveur (défaut mesuré 1) | `cockpitClient.ts:10` `GovernedState = "queued" \| "running" \| "completed" \| "failed" \| "cancelled"` alors que `mission.ts:20` `MissionState` inclut **`awaiting_approval`** et que la route l'émet — le client **tape un contrat plus étroit que le serveur** |
| Divergence de contrat client ↔ serveur (défaut mesuré 2) | `cockpitClient.ts:27` `GovernedEvent.type` omet **`approval_required \| approved \| denied`**, déclarés par `mission.ts:97` et émis par `execution.ts:181` — le journal rendu au client est donc amputé d'une partie de sa réalité |
| Interprétation client d'une mission `awaiting_approval` | `interpretCodeResult` (`useKelyos.ts:197`) tombe dans la branche « non terminée » → **`rejected`** avec un motif générique : l'opérateur lit un refus là où le système attend **sa décision humaine** |
| Migration nécessaire | **aucune** : `kernel_missions`, `kernel_mission_events`, `kernel_mission_approvals` existent (0000/0011/0014). Compté : **28** `pgTable(` dans `src/lib/db/schema.ts`, **13** migrations appliquées |
| Groupes de routes `src/app/api` | **20** ; aucun groupe `devtools` — et **aucun n'est nécessaire** (la voie gouvernée missions + approbations existe déjà) |

## User Scenarios

### US1 — Une commande du shell pilote un outil réel du registre (P1)

1. **Given** une session (réelle ou de démonstration) portant `tool:execute`, **When** je saisis une commande de développement (`js`, `test`, `inspect`, `analyze`, `write`), **Then** elle est convertie en une **invocation d'outil enregistré** dans le registre du noyau, exécutée **pour de vrai côté serveur**, et le résultat **relu après exécution** m'est rendu — jamais une sortie fabriquée ni un succès supposé.
2. **Given** une commande que le shell ne sait pas piloter, **When** je la saisis, **Then** elle est **refusée avec un motif explicite** et n'ouvre **aucune** mission.
3. **Given** un outil dont le schéma serveur rejette les arguments (code vide, chemin hors périmètre, dépassement de borne), **When** je l'invoque, **Then** le refus est rendu **tel quel**, et l'argument fautif n'est jamais envoyé « en espérant que ».

### US2 — Le résultat est journalisé, pas seulement affiché (P1)

1. **Given** une exécution gouvernée terminée, **When** le shell rend le résultat, **Then** il affiche aussi le **journal persisté** de la mission (événements horodatés `created → started → completed|failed`, identifiant de mission et identifiant de corrélation) — lu depuis la route gouvernée, pas reconstitué par le client.
2. **Given** une mission en échec réel, **When** je la relis, **Then** l'écran montre l'**état et le code d'erreur persistés**, et n'affiche aucun résultat simulé à la place.
3. **Given** une exécution terminée, **When** j'ai besoin du détail audité, **Then** le journal rendu est cohérent avec l'audit `#24` de la même mission (mêmes événements, même corrélation).

### US3 — Une écriture à risque demande ma décision, à l'écran (P1)

1. **Given** une commande d'écriture (`write`), **When** je l'exécute, **Then** l'outil n'est **pas appelé** : la mission passe `awaiting_approval`, une demande `pending` est persistée, et **aucun octet** n'est écrit sur le disque.
2. **Given** cette demande, **When** j'approuve puis relance la commande, **Then** l'outil s'exécute **une seule fois** et la mission atteint un état terminal cohérent.
3. **Given** cette même demande, **When** je refuse, **Then** la mission est clôturée `failed` sur motif humain, et le fichier n'est **jamais** écrit.
4. **Given** une demande soumise par un autre tenant, **When** je tente de la lire ou de la décider, **Then** `404` — indistinguable d'une demande inexistante.

### US4 — Le repli navigateur reste, mais il est étiqueté (P1)

1. **Given** une commande que le noyau sait exécuter, **When** je ne demande rien de particulier, **Then** le chemin **gouverné** est celui qui s'exécute (bascule D5).
2. **Given** le bac à sable navigateur, **When** je l'invoque (`--local`), **Then** il s'exécute toujours, clairement **annoncé comme non gouverné**, sans journal ni persistance, et son résultat n'est jamais rendu dans l'habillage d'un résultat du noyau.
3. **Given** Python, **When** je le lance, **Then** le shell dit la vérité : **aucun outil serveur Python n'existe** → exécution navigateur uniquement, jamais une simulation de voie gouvernée.

### US5 — Le shell ne raconte plus rien qu'il ne mesure (P1)

1. **Given** `whoami`, **When** je le saisis, **Then** il rend l'identité **résolue par le serveur** (libellé et type de principal, slug et caractère démo du tenant, portées effectives, mode et expiration, ou le motif d'anonymat) — relue de `GET /api/session`, jamais déduite d'un stockage local.
2. **Given** `neofetch`, **When** je le saisis, **Then** aucun chiffre affiché n'est codé en dur : ce que la session ne permet pas de mesurer est **dit indisponible**, pas inventé.
3. **Given** une liste d'artefacts ou de missions, **When** elle est rendue, **Then** sa **source** est dite (store local de la session vs base gouvernée).

### US6 — Rien ne franchit une frontière qui n'a pas été accordée (P1)

1. **Given** une principal sans `tool:execute`, **When** il tente une commande pilotée, **Then** le refus vient du **serveur** (`403`), et l'interface affiche le message serveur tel quel.
2. **Given** une écriture cross-site, **When** elle arrive, **Then** `assertTrustedOrigin` la refuse **avant** toute résolution de session — et l'approbation comme la décision sont des écritures.
3. **Given** une lecture de mission ou d'approbation **sans session**, **When** elle arrive, **Then** `401`.

## Edge Cases

- commande vide, inconnue, ou argument manquant → usage affiché, **aucune** mission créée.
- code JavaScript au-delà de la borne serveur (`> 10 000` caractères) → refus **avant** appel réseau, motif porté par la borne.
- `test` ciblant un chemin hors du dépôt (`..`, absolu) → refus au parsage côté shell **et** `invalid_input` serveur si la garde client saute : le serveur reste seul juge.
- mission `awaiting_approval` relue par le client → verdict **« en attente de décision humaine »**, jamais `rejected` ni `completed`.
- décision envoyée sur une demande déjà décidée, expirée ou d'un autre tenant → `409`/`refus fail-closed`/`404`, message serveur rendu tel quel.
- relance d'une commande après refus (`denied`) → la mission clôturée ne se rejoue pas : la relance crée une **nouvelle** mission (aucune réécriture d'un terminal).
- session expirée en cours de route → les panneaux sèchent (aucune donnée d'une identité qui n'est plus la bonne), le shell ne fabrique aucun `whoami`.
- `execution` dont l'outil lève une erreur technique (`internal`, `unavailable`) → état terminal `failed` persisté, code et message assainis affichés.

## Requirements

### Fonctionnelles

- **FR-001** — Toute commande de développement pilotée depuis l'interface est **convertie en une invocation d'un outil présent dans le registre gouverné du noyau** ; une commande sans outil correspondant est refusée **avant** création de mission.
- **FR-002** — L'exécution est **réelle** : le résultat rendu provient de la **relecture** de la mission persistée après exécution, et un succès n'est jamais affirmé sans le verdict `ok` de l'outil lu du noyau.
- **FR-003** — Le **journal** de la mission (événements append-only horodatés, identifiant de mission, identifiant de corrélation, durée mesurée) est **affiché avec le résultat** ; il est lu depuis la route gouvernée, jamais reconstitué côté client.
- **FR-004** — Une écriture à risque (`risk: "high"`) **n'est jamais exécutée** sans décision humaine **explicite** : demande persistée, mission `awaiting_approval`, zéro octet écrit. La reprise est un **nouvel** appel humain après approbation ; le refus clôture en `failed`.
- **FR-005** — L'interface expose la **liste des demandes d'approbation** d'une mission et la **décision** (approuver / refuser) via les routes gouvernées existantes, avec les portées serveur exigées (`mission:read` pour lire ; `mission:write` + `tool:execute` pour décider).
- **FR-006** — Le contrat de client **n'est jamais plus étroit que celui du serveur** : les états et les types d'événements que le noyau peut émettre (`awaiting_approval`, `approval_required`, `approved`, `denied`) sont typés côté client et **verrouillés par test** contre le contrat serveur.
- **FR-007** — Le repli navigateur reste **préservé** et devient **opt-in explicite** ; il est étiqueté « non gouverné » à l'aller comme au retour, et n'utilise jamais l'habillage graphique d'un résultat du noyau.
- **FR-008** — Aucune valeur affichée par le shell n'est codée en dur quand elle est mesurable : identité, tenant, portées et expiration viennent du **serveur** ; ce qui n'est pas mesurable est **dit indisponible**.
- **FR-009** — Les bornes d'arguments appliquées au shell sont **celles du schéma serveur** (longueur de code, longueur de chemin, cible d'analyse, contenu d'écriture), exprimées à un seul endroit et **comparées par test** au schéma réel de l'outil.
- **FR-010** — Un outil que le noyau ne possède pas n'est **jamais** simulé : Python gouverné, par exemple, reste `BLOCKED` et le dit.
- **FR-011** — Le tenant vient de la session côté serveur ; une mission, un journal ou une approbation d'un autre tenant est `404`, indistinguable d'une absence.
- **FR-012** — La bascule est **additive dans l'interface existante** : aucune nouvelle `AppId`, aucune nouvelle coquille d'OS, aucun nouveau thème ; `Code.tsx` conserve ses deux voies déjà distinguées.

### Non fonctionnelles

- **FR-013** — Aucune migration, aucune table nouvelle, aucune route nouvelle si la voie gouvernée existe déjà : réutiliser `kernel_missions`, `kernel_mission_events`, `kernel_mission_approvals` et les routes `cockpit/missions` + `missions/[id]/approvals`.
- **FR-014** — Aucun LLM dans la boucle de décision du shell ni dans l'interprétation des résultats (`ADR-0001`) : grammaire de commande, conversion d'arguments, interprétation et rendu du journal sont des **fonctions pures** déterministes.
- **FR-015** — Aucune régression : `runGovernedOrchestrated`, `state-machine.ts`, le journal LOT 16, la garde d'approbation #09 (`execution.ts`) et les contrats `#23`/`#25`/`#14`/`#15`/`#16` déjà `PROVEN-LIVE` restent intacts.
- **FR-016** — La preuve live est exécutée contre **Neon réel**, avec tenants éphémères et **vrais** outils du registre, assertions étiquetées, nettoyage des fichiers écrits et **résidu zéro vérifié**.
- **FR-017** — Les messages serveur sont rendus **tels quels** ; aucune reformulation qui adoucirait un refus ou masquerait un échec.

## Entités

**Aucune entité nouvelle.** L'unité manipule des entités déjà persistées et déjà prouvées : `Mission` (`kernel_missions`), `MissionEvent` (`kernel_mission_events`, append-only), `Approval` (`kernel_mission_approvals`, CAS `pending → approved|denied`), `ToolDefinition` (registre en mémoire, `buildDefaultRegistry()`). Ajouts côté code : une **grammaire de commande** pure (commande ⇄ `{toolId, args}`), un **verdict d'exécution** pur (succès réel / erreur d'exécution réelle / refus gouverné / **attente de décision humaine**) et une **vue d'approbation** parsée fail-fermée.

## Architecture (cinq étages, patron en vigueur)

module **PUR** (`src/lib/devtools/commands.ts` — grammaire, conversion d'arguments, bornes ; `src/lib/devtools/verdict.ts` — interprétation du résultat **persisté** et rendu du journal ; `src/lib/devtools/devtools-input.ts` — bornes d'entrée) → **client pur** (`src/lib/approvalClient.ts` pour liste/décision via les routes gouvernées existantes ; `src/lib/cockpitClient.ts` élargi **additivement** pour `awaiting_approval`, les événements d'approbation et la vue `approvalRequired`) → **magasin** (`useKelyos` : exécution gouvernée générique d'outil + décision d'approbation, garde anti-double-soumission conservée) → **vue additive** (`src/components/apps/Terminal.tsx` : commandes gouvernées par défaut, repli navigateur étiqueté `--local`, `whoami`/`neofetch` mesurés, rendu du journal ; `Code.tsx` inchangé dans sa double voie déjà séparée). **Pas de nouvelle route, pas de migration.**

## Success Criteria

- `tsc --noEmit` ⇒ **EXIT 0** ; suite Vitest ⇒ **0 échec**, socle 1543 tests maintenu + apports de l'unité.
- Preuve live `scripts/verify-devtools-live.ts` : **100 % d'assertions OK** contre **Neon réel** avec les outils **réellement enregistrés**, rejouable, fichiers d'épreuve supprimés, **résidu zéro** (missions, événements, approbations des tenants éphémères comptés à 0).
- **0** commande pilotée vers un outil absent du registre : un test d'invariant compare la liste des commandes annoncées à `buildDefaultRegistry()` et rougit si l'une ne résout pas — ou si le risque/la lecture seule déclarés divergent de la définition réelle.
- **0** octet écrit sur disque avant une décision humaine ; **exactement 1** écriture après approbation ; **0** après refus.
- **0** divergence de vocabulaire entre le client et le serveur sur les états et les événements de mission (test de contrat) ; **0** « succès » affirmé sans `ok:true` relu.
- **0** valeur codée en dur dans `whoami`/`neofetch` qui prétende mesurer la session.
- Le moteur `#17` du catalogue passe de `IMPLEMENTED`/`CONTRACT-PROVEN` (limitation « outils navigateur non gouvernés ») à un statut **mesuré** avec preuves réelles, et l'invariant G1 (`evidence.test.ts`) reste vert.

## Out of Scope

Édition de fichiers multi-lignes depuis le shell (l'outil serveur accepte un contenu long par API ; le shell reste sur une ligne littérale) · exécution **gouvernée** de Python (aucun outil serveur Python n'existe — `BLOCKED` assumé) · nouvelle route d'inventaire du registre d'outils (la liste des commandes est verrouillée par test contre le registre réel, pas exposée par API) · `git` (aucun outil `git.*` n'est enregistré : le promettre serait un moteur fantôme) · orchestration multi-étapes et plan dynamique (`#01`/`#03`, hors D5) · **preuve navigateur** capturée (aucun écran Playwright ajouté — déclarée `NON_PROVEN`, comme en 016/018/019) · i18n autre que français.

## Assumptions

- **La bascule D5 se fait par la voie gouvernée existante**, non par une API nouvelle : `missions → execute → read` est `PROVEN-LIVE` et porte déjà la garde d'approbation (#09) et le journal append-only (#24). Ajouter un endpoint ferait un second chemin de vérité.
- **Le shell est la surface naturelle de « commande → exécution → journal »** : c'est ce que l'écran d'ARIA propose déjà comme point d'entrée texte (`Terminal.tsx`), et `Code.tsx` conserve sa voie gouvernée déjà prouvée — aucune raison de démanteler l'un pour construire l'autre.
- **Un contrat client plus étroit que le contrat serveur est un défaut**, pas une simplification : il transforme une attente de décision humaine en refus apparent (§4 du mandat). Il doit être corrigé et verrouillé, pas documenté.
- **Annoncer une commande suppose un outil enregistré** : l'invariant est dans ce sens-là (le shell ne promet que ce que le noyau peut faire), parce que le registre peut légitimement compter plus d'outils que le shell n'en pilote.
- **Contenu d'écriture littéral** : pas d'interprétation d'échappements (ambiguïté avec les chemins Windows `C:\…`), donc une écriture = une ligne. C'est une limite **dite**, pas un silence.
