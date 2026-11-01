# KELYOS — RAPPORT PHASE 2 · Operator Core et cycle de vie des missions

## 1. Statut global

**VALIDÉE** pour le cœur Operator Core (contrat, cycle de vie, persistance, routes, sécurité).

Deux points sont **en attente d'une décision humaine explicite** et n'ont volontairement pas été forcés, conformément au prompt (§6.8, §7.9, et la liste des arrêts légitimes) :

- **Cockpit** : branchement de l'interface existante au cycle de vie gouverné (voir §12).
- **Logo `kelyos.bat`** : affichage raster du PNG en console (voir §13).

Le reste de la phase est prouvé par exécution réelle (tsc, vitest, build, migration Neon, seed, HTTP en direct).

## 2. Objectif et périmètre

Construire le noyau opérationnel gouverné qui reçoit une demande, crée une **mission persistante**, la fait évoluer à travers un **cycle de vie explicite** et restitue son **état réel**, en s'appuyant sur la frontière de sécurité de la Phase 1.

Périmètre retenu : contrat de mission versionnable + machine à états + persistance scopée par tenant + idempotence + journal d'événements append-only + routes runtime.

Hors périmètre (déclaré, non simulé) : **aucun moteur d'exécution IA**. Phase 2 pose le cycle de vie sans fabriquer d'exécution autonome.

## 3. État initial inspecté

- `KELYOS_PHASE_1.md` lu ; 12 modules kernel, 3 routes (`health`, `identity`, `demo`), 3 tables (`kernel_tenants`, `kernel_principals`, `kernel_sessions`), 27 tests, migration 0002 appliquée.
- Schéma Drizzle inspecté : la table `missions` du cockpit **ne satisfait pas** le contrat gouverné (pas de `tenantId`, pas de `correlationId`, pas de machine à états explicite, pas de CAS). Décision justifiée : **nouvelles tables additives** `kernel_missions` / `kernel_mission_events`, sans doublon fonctionnel avec `missions` (cette dernière reste la table métier du cockpit).
- `runMission` ( [`src/store/useKelyos.ts`](file:///d:/ALL_JARVIS/aria/src/store/useKelyos.ts) L370 ) identifié comme **simulation navigateur** via `planMission`/`simulateOutput` ( [`src/lib/simEngine.ts`](file:///d:/ALL_JARVIS/aria/src/lib/simEngine.ts) ) — non présenté comme exécuteur réel.
- `kelyos.bat` : 27 lignes, `npx tsx scripts/launch.ts` depuis `%~dp0`. `public/logo.png` présent (~153 Ko).
- Base Neon de développement accessible.

## 4. Fichiers créés / modifiés

**Créés**
- [`src/lib/kernel/mission.ts`](file:///d:/ALL_JARVIS/aria/src/lib/kernel/mission.ts) — contrat + machine à états (`canTransition`, `assertTransition`, `isTerminal`, `MISSION_STATES`, `MissionRecord`, `MissionEvent`).
- [`src/lib/kernel/missionstore.ts`](file:///d:/ALL_JARVIS/aria/src/lib/kernel/missionstore.ts) — port `MissionStore` + adaptateurs InMemory et Postgres/Neon (CAS `WHERE id AND tenant AND state=expected`).
- [`src/lib/kernel/operator.ts`](file:///d:/ALL_JARVIS/aria/src/lib/kernel/operator.ts) — `createMission`, `getMission`, `listMissions`, `startMission`, `cancelMission`, `recordTerminal`, `getMissionHistory`.
- Routes governed : [`missions/route.ts`](file:///d:/ALL_JARVIS/aria/src/app/api/runtime/missions/route.ts) (POST create + GET list), [`missions/[id]/route.ts`](file:///d:/ALL_JARVIS/aria/src/app/api/runtime/missions/[id]/route.ts) (GET + `?history=1`), [`[id]/start/route.ts`](file:///d:/ALL_JARVIS/aria/src/app/api/runtime/missions/[id]/start/route.ts), [`[id]/cancel/route.ts`](file:///d:/ALL_JARVIS/aria/src/app/api/runtime/missions/[id]/cancel/route.ts).
- Tests : [`src/lib/kernel/operator.test.ts`](file:///d:/ALL_JARVIS/aria/src/lib/kernel/operator.test.ts) (Campagnes A & C).
- Scripts : [`scripts/campagne-b.mjs`](file:///d:/ALL_JARVIS/aria/scripts/campagne-b.mjs) (harness HTTP réel), [`scripts/apply-migrations.mjs`](file:///d:/ALL_JARVIS/aria/scripts/apply-migrations.mjs) (voir §6).
- Migration [`drizzle/0003_kernel_missions.sql`](file:///d:/ALL_JARVIS/aria/drizzle/0003_kernel_missions.sql).

**Modifiés**
- [`src/lib/db/schema.ts`](file:///d:/ALL_JARVIS/aria/src/lib/db/schema.ts) — tables additives `kernelMissions` + `kernelMissionEvents` (+ types exportés).
- [`src/lib/kernel/types.ts`](file:///d:/ALL_JARVIS/aria/src/lib/kernel/types.ts) — `SCOPE.missionRead` = `mission:read`, `SCOPE.missionWrite` = `mission:write`.
- [`src/lib/kernel/errors.ts`](file:///d:/ALL_JARVIS/aria/src/lib/kernel/errors.ts) — `KernelError.conflict` (409).
- [`src/lib/kernel/contracts.ts`](file:///d:/ALL_JARVIS/aria/src/lib/kernel/contracts.ts) — `MissionCreateSchema`.
- [`src/lib/kernel/index.ts`](file:///d:/ALL_JARVIS/aria/src/lib/kernel/index.ts) — barrel (mission, missionstore, operator).
- [`scripts/seed-kernel.ts`](file:///d:/ALL_JARVIS/aria/scripts/seed-kernel.ts) — seed Phase 2 (2 tenants, 5 missions tenant A couvrant tous les états via vraies transitions, 1 mission tenant B étrangère ; **réconciliation des scopes** du principal à chaque exécution).
- [`kelyos.bat`](file:///d:/ALL_JARVIS/aria/kelyos.bat) — bloc d'identité + vérification d'existence du logo (non disruptif).
- [`package.json`](file:///d:/ALL_JARVIS/aria/package.json) — script `seed:kernel`.

**Supprimés** : aucun.

## 5. Architecture et contrats réellement implémentés

- **Contrat de mission** (`MissionRecord`, `contractVersion = 1`) : `id`, `tenantId`, `principalId`, `correlationId`, `request`, `state`, `idempotencyKey`, `result`, `error {code,message}`, `createdAt`, `startedAt`, `updatedAt`, `finishedAt`.
- **Cycle de vie** : `queued → running → {completed | failed | cancelled}` ; `queued → cancelled`. États terminaux `completed`/`failed`/`cancelled` **sans transition sortante**.
- **Interdiction** : une mission n'est **jamais** `completed` du seul fait que le HTTP s'est terminé — `recordTerminal` n'est **exposé par aucune route HTTP** ; il n'est appelé que par l'opérateur/le seed. Un POST `/start` ne fabrique aucun succès : la mission reste `running` tant qu'aucun exécuteur réel (absent en Phase 2) n'enregistre l'issue.
- **CAS** : chaque transition est un `UPDATE ... WHERE state = expected` ; si l'état ne correspond plus, la mutation renvoie `null` → aucune écriture ni événement dupliqué.
- **Journal** : `kernel_mission_events` append-only (type, fromState→toState, correlationId, at), distinct de l'état courant et du résultat métier.
- **Frontière Phase 1** : chaque route passe par `runGuarded` (corrélation + enveloppe `{ok,data,error,correlationId}` + fail-closed) puis `resolveAuth` + `requireScope`.

## 6. Migrations et état réel d'application

- `0003_kernel_missions.sql` : **strictement additive** — `CREATE TABLE` ×2, `ALTER TABLE ADD CONSTRAINT` (FK) ×3, `CREATE INDEX` ×4, `CREATE UNIQUE INDEX` ×1 (`uq_kernel_missions_tenant_key`). Aucune opération destructive.
- **Constat d'environnement** : `drizzle-kit migrate` exécute le SQL contre Neon puis **s'interrompt avant d'écrire la ligne de bookkeeping** `__drizzle_migrations` (les tables 0002 existaient sans être enregistrées). L'historique réel était donc incohérent (0000 + 0001 enregistrés uniquement).
- **Correction maîtrisée** : [`scripts/apply-migrations.mjs`](file:///d:/ALL_JARVIS/aria/scripts/apply-migrations.mjs) applique 0003 instruction par instruction (additif, sans `DROP`/`ALTER` de colonnes existantes) puis **répare le bookkeeping** pour 0002 et 0003 avec le hash sha256 exact du fichier (schéma vérifié : le hash de 0001 enregistré correspond à `sha256(0001.sql)`). Un futur `migrate` verra un historique cohérent et ne ré-appliquera pas.
- **Vérification DB réelle** : tables présentes `kernel_missions`, `kernel_mission_events` (+ celles de Phase 1). `__drizzle_migrations` = 0000, 0001, 0002, 0003.

## 7. Données de démonstration et périmètre

- Seed **déterministe et réexécutable**, périmètre **développement uniquement**, **isolé par tenant**.
- 2 tenants demo (A, B) ; principal `demo-operator` par tenant avec scopes `runtime:read`, `identity:read`, `demo_tenant:read`, `mission:read`, `mission:write`.
- 5 missions tenant A couvrant les 5 états, produites **via les vraies transitions de l'opérateur** (non insert direct) ; 1 mission tenant B étrangère pour la preuve d'isolation.
- Token brut affiché **une seule fois** (hash HMAC-SHA256 au repos).

## 8. Commandes exécutées

```
node node_modules/typescript/bin/tsc --noEmit                 # exit 0
node node_modules/vitest/vitest.mjs run                       # 9 files / 68 tests passés
node node_modules/next/dist/bin/next build                    # Compiled successfully, 6 routes runtime
node scripts/apply-migrations.mjs                             # 0003 appliqué (9 statements), bookkeeping réparé
node node_modules/tsx/dist/cli.mjs scripts/seed-kernel.ts     # exit 0 (seed Phase 2)
node scripts/campagne-b.mjs                                    # 27 PASS / 0 FAIL (HTTP réel + Neon)
# test kelyos.bat : branches présent/absent + chemin avec espaces (voir §13)
```

## 9. Résultats des trois campagnes

- **Campagne A — fonctionnelle** (vitest, InMemory) : création + trim, idempotence par clé, cycle `queued→running→completed` avec historique, `failed` avec erreur structurée, `cancelled` terminal, machine à états (transitions légales/interdites), `assertTransition` → 409. **PASS**.
- **Campagne B — intégration & persistance** (live HTTP + Neon) : création/lecture HTTP, persistance réelle, retrouvabilité, cohérence état↔API, traçabilité par `correlationId`, seed réexécutable, non-régression Phase 1. **27 PASS / 0 FAIL**.
- **Campagne C — sécurité & adversarial** (vitest + live) : sans jeton → 401, jeton invalide → 401, accès inter-tenant → 404 (existence non révélée), transition illégale → 409, terminal re-transition → 409, `request` vide → 400, store absent → 503, CAS mono-mutation. **PASS**.
- Totaux kernel : **41 tests** (foundation 12, auth 15, operator 14) ; suite complète **68/68**.

## 10. Preuves d'intégration HTTP et base de données

- Persistance vérifiée en base : `MISSIONS_BY_STATE = cancelled:1, completed:1, failed:1, queued:2, running:1` ; `EVENTS_BY_TYPE = created:6, started:3, completed:1, failed:1, cancelled:1` ; **6 missions / 12 événements**. Les compteurs d'événements sont **cohérents** avec la machine à états (3 `started` pour completed/failed/running ; created = nb de missions ; un seul événement terminal par mission terminale).
- HTTP réel : liste scopée tenant (toutes les missions du tenant A), création `queued` corrélée, idempotence (même `id`), `start`→`running`, `cancel`→`cancelled`, `history` renvoyant created/started/cancelled, `correlationId` propagé et égal à l'en-tête `x-kelyos-correlation-id`.
- En-tête de corrélation présent sur toutes les réponses (200/4xx).

## 11. Résultats de sécurité

- Fail-closed : absence de secret / store indisponible → 503 ; absence/invalidité de jeton → 401 ; scope manquant → 403.
- Isolation inter-tenant : lecture/annulation d'une mission d'un autre tenant → **404** (existence non révélée), prouvé en live sur la mission étrangère du tenant B.
- Secrets **uniquement serveur** (`.env.local`, non suivie) ; tokens HMAC-hachés au repos, affichés une seule fois.
- Aucune fuite de détail interne : enveloppe d'erreur standard ; erreurs structurées `{code,message}`.
- Validation d'entrée par contrat Zod ; corps JSON invalide / `request` vide → 400.

## 12. Vérification de la préservation de l'interface

- **Aucun fichier UI/cockpit n'a été modifié par la Phase 2** (composants `os/`, `apps/`, `simEngine.ts`, `useKelyos.ts` inchangés dans ce travail). Zéro régression visuelle par construction.
- Le point d'intégration est le suivant : `runMission` ( [`useKelyos.ts`](file:///d:/ALL_JARVIS/aria/src/store/useKelyos.ts) L370 ) reste la **simulation navigateur** du cockpit, adossée à la table métier `missions`. L'Operator Core gouverné vit derrière `/api/runtime/missions` avec jeton bearer scopé tenant.
- **Branchement complet non effectué volontairement** : le faire maintenant exigerait (a) qu'un navigateur reçoive un **jeton runtime** (nouvelle surface d'identité, décision non triviale), et (b) un **exécuteur** pour conduire `running → completed` ; sans lui, les missions gouvernées resteraient bloquées à `running` — ce qui **dégraderait l'UX** et contreviendrait à l'interdiction de faire passer un état pour un autre. Ce cas tombe sous §6.8 (« modification visuelle significative → s'arrêter et demander une décision »).
- Statut capacité : **CONTRACT-PROVEN** (la couture d'intégration est définie et documentée) ; **swap UI = NON_FAIT** (différé, délibéré). En l'absence de branchement, la clause « sans régression visuelle significative » est satisfaite.

## 13. État du lancement local et du logo

- `kelyos.bat` **modifié de façon additive et réversible**, toutes les commandes/variables/ordre de démarrage d'origine préservés.
- Bloc inséré après `cd /d "%~dp0"` : chemin robuste `%~dp0public\logo.png`, **test d'existence**, ligne d'identité KelyOS affichant le chemin du logo si présent, message clair « introuvable … lancement poursuit » sinon.
- **Tests effectués** : branche *présent* → `... \public\logo.png` affiché ; branche *absent* → message + poursuite ; **chemin contenant des espaces** (`_space test`) → `%~dp0` résout correctement ; le lancement réel (`npx tsx scripts/launch.ts`) reste inchangé/fonctionnel.
- **Limite honnête** : un PNG **ne peut pas être rendu comme image raster dans une console Windows classique** sans (a) ouvrir une visionneuse/fenêtre externe — ce qui **change l'expérience de lancement** (§7.9 → décision requise), ou (b) une dépendance externe de conversion (§7.8 interdit). **Aucune dépendance installée, aucune visionneuse ouverte, aucun faux affichage revendiqué.** Le rendu raster réel est donc **en attente de décision** (§17 / questions à l'utilisateur).
- Statut capacité : identité + existence + robustesse = **PROVEN** ; affichage raster PNG en console = **BLOCKED** (bloque sur une décision humaine explicite, non contourné par simulation).

## 14. Limites et fonctionnalités non prouvées

- **Pas d'exécution autonome** : aucun moteur ne pilote `running → completed/failed` ; `recordTerminal` est réservé (seed/futur exécuteur), non exposé en HTTP. `completed`/`failed` réels = **MISSING** (volontairement hors Phase 2).
- **Cockpit non branché** au cycle gouverné (voir §12).
- **Pas de garantie exactly-once d'exécution** (aucun exécuteur) ; l'idempotence prouvée porte sur la **création** par clé.
- Affichage raster du logo en console non réalisé (voir §13).

## 15. Risques résiduels

- `drizzle-kit migrate` reste peu fiable dans cet environnement (bookkeeping) ; `apply-migrations.mjs` est la parade maîtrisée — à conserver tant que l'outil n'est pas corrigé.
- Le seed réexécutable régénère les sessions/tokens à chaque course ; consommation de tests à adapter (capturer les tokens en sortie).
- `mission:read`/`mission:write` accordés à un principal de type `human` demo ; la granularité agent vs humain reste à préciser aux phases de gouvernance.

## 16. Critères de sortie (avec résultat)

| # | Critère | Résultat |
|---|---|---|
| 1 | Contrat de mission défini et versionnable | **VALIDÉ** (`contractVersion=1`) |
| 2 | Cycle de vie cohérent, protégé contre transitions interdites | **VALIDÉ** (CAS + 409, tests A/C) |
| 3 | Persistance prouvée sur la base de développement | **VALIDÉ** (Neon réel : 6 missions / 12 événements) |
| 4 | Routes HTTP testées réellement | **VALIDÉ** (Campagne B 27/27) |
| 5 | Authentification et tenant fonctionnels | **VALIDÉ** (401/403/404/503) |
| 6 | Trois campagnes satisfaisantes | **VALIDÉ** (A, B, C) |
| 7 | Routes et tests Phase 1 restent valides | **VALIDÉ** (68/68, identity/demo/health 200) |
| 8 | Cockpit branché sans régression visuelle significative | **PARTIEL** — cockpit préservé à l'identique (aucune régression) ; branchement **différé, décision requise** (§12) |
| 9 | Limites d'exécution explicites | **VALIDÉ** (§14 ; `recordTerminal` non exposé) |
| 10 | Rapport contenant preuves et blocages | **VALIDÉ** (ce document) |

## 17. Prochaine phase autorisée

Le cœur de la Phase 2 est **VALIDÉ**. La progression vers la Phase 3 est technique, mais **deux décisions humaines** sont requises avant de pouvoir fermer intégralement les points §6.8 et §7.9 :

1. **Méthode d'affichage du logo** en console (bannière texte seule / ouverture d'une visionneuse / autre) — la deuxième option modifie l'expérience de lancement.
2. **Stratégie de branchement du cockpit** au cycle gouverné (différer jusqu'à l'exécuteur / brancher maintenant malgré l'absence d'exécution / autre).

Conformité : aucune recopie OS2, aucun redessin du cockpit, aucune fonctionnalité simulée présentée comme réelle.
