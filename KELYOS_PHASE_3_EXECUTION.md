# KELYOS — PHASE 3 : Premier moteur d'exécution réel

**Périmètre :** transformation de la fondation Operator Core (Phase 2) en un système
capable de conduire **au moins un parcours de mission réellement opérationnel, gouverné,
persistant et vérifiable**, avant tout branchement du cockpit.

---

## 1. Statut global

**VALIDÉE.** Une mission traverse désormais réellement le cycle `queued → running →
(completed | failed)` en appelant **effectivement** un outil local de lecture, en
persistant un résultat **réel et relisible**, et en distinguant strictement l'échec du
succès. Les trois campagnes passent. Aucune capacité n'est déclarée à tort.

## 2. État initial inspecté (réconciliation non destructive — §4)

- Git / dépôt : travaux Phase 2 présents ; aucun réutilisé depuis un ancien OS2.
- `KELYOS_PHASE_1.md` / `KELYOS_PHASE_2.md` lus ; leurs affirmations traitées comme
  **rapportées**, puis revérifiées.
- Contrats `mission.ts`, `missionstore.ts`, `operator.ts` relus : `recordTerminal` était
  explicitement **réservé à un moteur réel** — c'est la couture réutilisée ici.
- Routes `/api/runtime/missions/*` vérifiées ; frontière de sécurité Phase 1 intacte.
- Migrations 0002/0003 et bookkeeping Drizzle : confirmés appliqués en base de dev Neon.
- Seed relu et idempotent ; scopes reconciliés sur les principaux existants.
- Suite rapportée 68 tests revérifiée ; Campagne B Phase 2 relancée en direct (27 PASS).
- Cockpit (`useKelyos.ts` / `simEngine.ts`) inspecté **sans modification** : toujours
  simulé (`runMission`/`planMission`/`simulateOutput`) — non branché, comme déclaré.

### Matrice des capacités (issue de la réconciliation)

| Capacité | Statut constaté | Preuve |
|---|---|---|
| Operator Core | PROVEN (revérifié) | tsc + 14 tests operator + Campagne B 27/27 |
| Persistance des missions | PROVEN | Neon, relecture via GET après exécution |
| Authentification et isolation | PROVEN | Campagne B/C : 401/403/404 inter-tenant |
| **Exécution réelle d'outils** | **PROVEN (cette phase)** | Appel effectif + résultat persisté/relisible |
| Inférence LLM locale | NON ÉVALUÉE | Hors périmètre Phase 3 |
| Inférence cloud | NON ÉVALUÉE | Aucune autorisation ; aucun appel payant |
| Branchement du cockpit | NON RÉALISÉ (volontaire) | Phase 4, après preuve moteur |
| Affichage du logo PNG | PROVEN (rendu raster console) | System.Drawing + ANSI 24-bit, 4 branches |

Aucune régression détectée ; aucune correction préalable requise hors ajout du scope
`tool:execute` au seed (nécessaire pour autoriser l'exécution par le jeton de démo).

## 3. Objectif et périmètre

**Objectif (§5) :** boucle d'exécution serveur minimale, sûre, extensible, conduisant une
mission de `queued` à un résultat final **réel**, ou à un échec correctement enregistré.

**Dans le périmètre :** contrat d'exécution, registre d'outils réel en lecture seule,
boucle d'exécution, concurrence/reprise, trois campagnes, rapport de preuves, rendu logo.

**Hors périmètre (délibérément) :** agents multiples, moteurs métier, LLM, RAG, vision,
voice, CRM/ERP, branchement cockpit.

## 4. Fichiers créés ou modifiés

**Créés :**
- `src/lib/kernel/tools.ts` — registre d'outils réels (READ-ONLY) : `project.analyze`, `system.info`.
- `src/lib/kernel/execution.ts` — contrat d'exécution + boucle `executeMission`.
- `src/app/api/runtime/missions/[id]/execute/route.ts` — POST exécution governed.
- `src/lib/kernel/execution.test.ts` — 17 tests (Campagnes A + C + concurrence).
- `scripts/campagne-b-execute.mjs` — harnais HTTP+Neon d'exécution réelle (23 vérifs).
- `scripts/render-logo.ps1` — rendu raster console du logo (System.Drawing, ANSI 24-bit).

**Modifiés :**
- `src/lib/kernel/contracts.ts` — ajout `MissionExecuteSchema` (`{ tool, args? }`).
- `src/lib/kernel/index.ts` — barrel : export `./tools`, `./execution`.
- `scripts/seed-kernel.ts` — SCOPES : ajout `SCOPE.toolExecute`.
- `kelyos.bat` — bloc identité : appel au rendu raster + repli textuel (réversible).

## 5. Contrats et architecture implémentés

**§5.1 Contrat d'exécution.** Réutilise intégralement les types, erreurs, permissions et
corrélation du kernel. L'exécuteur n'accède jamais à un autre tenant : il passe par
`getMission`/`startMission`/`recordTerminal` (opérateur tenant-scopé + CAS). L'entrée est
validée (`MissionExecuteSchema`, puis schéma propre à l'outil). Résultat ou erreur
structurée, délais (`withTimeout`) et annulation (`AbortSignal`) sont explicites ; l'audit
persisté porte `{ tool, risk, readOnly, real, args, durationMs, correlationId }`.

**§5.2 Registre d'outils.** Chaque outil déclare : id stable, description, schéma d'entrée
validé, permissions, niveau de risque, `readOnly`, `real`, délai max, respect de
l'annulation. Outils choisis : **locaux, non destructifs, vérifiables** :
- `project.analyze` : marche réelle du système de fichiers sous une **racine fournie par
  le serveur** (jamais contrôlée par l'appelant), refus absolute/traversée, histogramme
  d'extensions et octets **lus depuis le disque réel**.
- `system.info` : faits d'exécution réels (plateforme, Node, CPU, mémoire, uptime).

Aucun faux outil à succès systématique.

**§5.3 Boucle d'exécution.** Ordre garanti, **fail-closed** :
1. lecture tenant-scopée + existence (404/503 avant tout changement) ;
2. existence outil (sinon `invalid_input` 400, **avant dispatch**) ;
3. autorisation `tool:execute` + scopes outil (sinon 403, **avant dispatch**) ;
4. validation des arguments (sinon 400, **avant dispatch**) ;
5. `startMission` queued→running (CAS ; illégal → 409, l'outil n'est pas lancé) ;
6. exécution **réelle** sous `withTimeout(ms, signal)` ;
7. succès → `completed` avec résultat audité ; échec/timeout/annulation → `failed` avec
   erreur structurée non sensible ;
8. écriture terminale via CAS ; en cas de conflit (annulation concurrente gagnante),
   l'état réellement persisté est **retourné, jamais écrasé**.

Une requête HTTP n'est pas maintenue pour une opération longue non bornée : le timeout
d'outil est maîtrisé ; une exécution asynchrone distribuée est volontairement reportée
(pas d'infrastructure disproportionnée).

**§5.4 Concurrence et reprise.** Traité et testé : double démarrage (409, un seul
s'exécute), timeout (failed `timeout`), annulation en cours de route (résultat trop tardif
→ conflit CAS respecté, `cancelled` conservé), persistance du résultat (CAS), magasin
absent (503). **Aucune garantie exactly-once n'est revendiquée** — la limite est explicite :
l'état est conservé et consultable, sans relance aveugle.

## 6. Migrations et données de démonstration

- **Aucune migration** ajoutée en Phase 3 : le schéma existant suffit (`kernel_missions.result`
  jsonb + `kernel_mission_events`). Additif respecté, aucune table recréée, aucune donnée de
  dev supprimée, aucune base de production touchée.
- Seed : seule évolution = scope `tool:execute` reconcilié sur le principal de démo.
  Déterministe et réexécutable ; données de démo isolées par tenant ; résultats de démo
  Phase 2 toujours **étiquetés** synthétiques (non produits par un moteur réel).

## 7. Commandes réellement exécutées

- `tsc --noEmit -p tsconfig.json` → **exit 0** (aucune erreur).
- `vitest run` → **85 tests / 10 fichiers, tous passés** (dont 17 nouveaux en exécution).
- `next build` → **Compiled successfully**, 8 routes runtime (dont `[id]/execute`).
- `tsx scripts/seed-kernel.ts` → seed OK, jetons régénérés, scopes reconciliés.
- `node scripts/campagne-b-execute.mjs` (serveur réel + Neon) → **23 PASS / 0 FAIL**.
- `node scripts/campagne-b.mjs` (non-régression P1/P2) → **27 PASS / 0 FAIL**.
- `powershell -File scripts/render-logo.ps1` (branches présent/absent/espaces/VT) → OK.

## 8. Résultats des trois campagnes

- **Campagne A (fonctionnelle) :** exécution réelle `project.analyze`/`system.info` →
  `completed` avec résultat conforme à l'audit ; erreur d'outil → `failed` (résultat nul,
  aucun succès fabriqué) ; KernelError propagée ; timeout → `failed` ; événements
  cohérents `created → started → completed`. **PROVEN** (unitaire).
- **Campagne B (intégration/persistance) :** HTTP réel → outil appelé effectivement,
  résultat **relisible via une nouvelle requête**, journal cohérent, non-régression P1.
  **PROVEN** (23/23 live Neon).
- **Campagne C (sécurité/adversariale) :** sans token → 401 ; principal sans `tool:execute`
  → 403 **avant dispatch** ; outil inconnu / args invalides → 400 **avant dispatch**
  (mission reste `queued`, jamais bloquée `running`) ; inter-tenant → 404 ; double
  démarrage → 409 ; traversée de chemin → `failed` ; **aucun secret/stack** dans les
  réponses. **PROVEN** (unitaire + live).

## 9. Preuves HTTP et base de données

- `POST /api/runtime/missions/:id/execute {tool:"system.info"}` → 200, `state=completed`,
  `result.audit.real=true`, `result.output.platform/nodeVersion` réels.
- `GET /api/runtime/missions/:id` (requête distincte) → même `completed` + `output.platform`
  identique → **persistance démontrée en base de dev Neon**.
- `POST .../execute {tool:"project.analyze", args:{subpath:"src"}}` → `completed`,
  `output.fileCount > 0` (faits disque réels).
- Traversée `../../../../Windows` → `state=failed`, `error.code=invalid_input`, `result=null`.

## 10. Vérifications de sécurité

- Fail-closed partout : auth, tenant, scopes, store absent.
- Isolation inter-tenant sur l'exécution (404, existence non révélée).
- `root` du système de fichiers **fourni par le serveur** (`process.cwd()`), jamais par
  l'appelant ; refus chemins absolus et traversées.
- Timeout + annulation bornent l'exécution ; une erreur ne devient jamais un succès.
- Aucun secret runtime dans les réponses ni les logs (test de fuite regex dans la
  Campagne B live ; `runGuarded` ne sérialise que le message public).
- Outils `real=true` et `readOnly=true` ; aucun mode démo presented comme réel.

## 11. État du cockpit et régressions éventuelles

- Cockpit **non branché** (conforme à la consigne §6 : ne pas connecter l'interface à un
  exécuteur qui vient à peine d'être prouvé, sans décision d'identité/session).
- **Aucune régression** : Campagne B Phase 2 toujours 27/27 ; 85 tests verts ; build OK.
- Mécanisme simulé (`runMission`/`simulateOutput`) laissé en place, non remplacé.

## 12. État du logo et du lancement local (§8)

- **Rendu raster réel dans la console** via `scripts/render-logo.ps1` : `System.Drawing`
  (bibliothèque système) + séquences ANSI 24-bit + blocs demi-caractère ▀. **Aucune
  dépendance externe, aucune visionneuse/fenêtre séparée.**
- Compatibilité vérifiée avant adoption : rendu activé seulement si terminal ANSI 24-bit
  détecté (`WT_SESSION`/`TERM_PROGRAM`/`COLORTERM`) ; sinon **repli propre sur bannière
  textuelle**. Le script sort toujours en code 0 → jamais fatal au lancement.
- Branches testées : **présent** (raster en VT, bannière hors VT), **absent** (bannière),
  **chemin avec espaces** (rendu correct), **lancement normal** (bat atteint la suite).
- `kelyos.bat` : toutes les commandes et leur ordre préservés ; bloc identité additif et
  réversible, chemins robustes `%~dp0`.

## 13. Capacités non prouvées

- Inférence LLM (locale ou cloud) : non évaluée cette phase.
- Planification, décision/gouvernance, orchestration multi-agents, mémoire/RAG, vision,
  voice, domaines métier : non construits (hors périmètre).
- Exécution **asynchrone longue durée** avec reprise distribuée : non implémentée (le
  parcours prouvé est synchrone et borné par un timeout) ; limite documentée.

## 14. Risques résiduels

- Exécution synchrono-blocante : un outil lent est borné par timeout, mais une exécution
  réellement longue nécessiterait une file/worker (non ajouté, pour éviter une
  infrastructure disproportionnée sans besoin prouvé).
- `process.cwd()` comme racine de lecture : adapté au déploiement actuel ; à rendre
  explicite en configuration si le périmètre de lecture change.
- Le rendu console dépend du support ANSI 24-bit du terminal ; hors VT, seule la bannière
  textuelle s'affiche (limitation documentée, non dissimulée).

## 15. Critères de sortie et résultats

| Critère §5 | Résultat |
|---|---|
| Une mission traverse réellement le cycle | **VALIDÉ** |
| Un outil est appelé effectivement | **VALIDÉ** (system.info, project.analyze) |
| Résultat persistant et vérifiable | **VALIDÉ** (relecture GET, Neon) |
| Échecs distincts des succès | **VALIDÉ** (failed ≠ completed) |
| Sécurité préservée | **VALIDÉ** (401/403/404/409/400, anti-traversée, zéro fuite) |
| Trois campagnes passent | **VALIDÉ** (A + C unitaires, B 23/23 live) |
| Rapport avec preuves réelles | **VALIDÉ** (§7–§9) |

## 16. Phase suivante autorisée

**Phase 4 — Intégration minimale du cockpit (§6).** Le chemin d'exécution serveur étant
prouvé, le branchement minimal peut être préparé. **Point de décision requis avant toute
modification frontend :** l'authentification du cockpit (navigateur) ne doit exposer ni
`KELYOS_RUNTIME_SECRET` ni un jeton bearer permanent. Cela implique une **décision
d'architecture identité/session** (stratégie de session côté serveur, périmètre du principal
réel vs principal de démonstration). Conformément à §6, les options seront présentées avec
une recommandation la plus sûre avant d'agir — ce n'est pas un contournement.
