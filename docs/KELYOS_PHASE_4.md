# KELYOS — PHASE 4 : Cockpit gouverné (session démo, BFF, exécution réelle)

## 1. Statut final

**VALIDÉE (périmètre démo approuvé).** Le parcours `cockpit → session démo contrôlée → BFF → kernel → outil réel → persistance → relecture → révocation` fonctionne contre le serveur et la base de développement Neon réels. L'authentification utilisateur **réelle** reste **BLOCKED** (non créée, non simulée), conformément à la décision.

Critères de sortie (§11 du mandat) : tous satisfaits pour le périmètre démo. Voir §17 pour les statuts capacité par capacité.

## 2. Résumé du parcours réellement implémenté

Un principal de démonstration dédié (`cockpit-demo`) et un tenant isolé (`kelyos-cockpit-demo`) sont créés **côté serveur**. Une session courte est écrite dans `kernel_sessions` (jeton haché HMAC-SHA256, jamais en clair) ; le navigateur ne reçoit qu'un cookie `HttpOnly`. Le cockpit appelle un BFF mince qui relit ce cookie, le reconstruit en `Authorization: Bearer …` **uniquement serveur**, puis délègue à `resolveAuth` + `requireScope` + l'Operator Core + `executeMission`. Un outil réel en lecture seule (`system.info`) est exécuté, l'état et le résultat sont persistés dans `kernel_missions` / `kernel_mission_events` et relus par une requête distincte. Le logout révoque la session persistée et purge le cookie.

Ce que cette phase prouve : un parcours de cockpit vers un moteur réel d'exécution d'outils gouvernés. Elle **ne prétend pas** qu'une IA a planifié ou développé un projet.

## 3. État initial et écarts par rapport à l'audit

- Dépôt vérifié : branche `main`, HEAD `c200b43`, ~100 modifications non commitées **préservées** (aucun reset/checkout/commit/push).
- **Écart corrigé (important) :** l'audit antérieur supposait `next dev` confiné à la boucle locale. L'observation réelle contredit cette hypothèse : le démarrage affiche `Network: http://192.168.56.1:3000`, donc le serveur **peut** être joignable au-delà de la boucle locale. `NODE_ENV !== "production"` ne restreint donc pas l'exposition réseau. **Mesure correctrice appliquée :** garde réseau fail-closed `assertDemoReachable()` — l'émission de session n'admet que des hôtes de boucle locale (`localhost`, `127.0.0.1`, `::1`), ou une allowance explicite `KELYOS_DEMO_ALLOWED_ORIGINS`. Toute autre hôte → `403`. Documenté ici honnêtement comme correction d'hypothèse.
- Aucun autre écart matériel : les contrats relus (`resolveAuth`, `requireScope`, `runGuarded`, `generateToken`/`hashToken`, `KernelStore` en lecture seule, `executeMission`, contrats, schémas) correspondent à l'audit.

## 4. Décision d'identité appliquée

- **Option retenue pour cette phase : session de démonstration contrôlée** (transport cookie `HttpOnly` + BFF), validée par le `resolveAuth` existant.
- Identité **déterminée serveur** : tenant démo explicite, principal démo dédié `cockpit-demo`, scopes **strictement** `mission:read`, `mission:write`, `tool:execute` (aucun scope d'administration, aucun `identity:read`, aucun accès transversal).
- Le client ne fournit **aucun** `principalId`/`tenantId`/`scope`/`role` capable d'influencer l'identité : les schémas `z.object` de création/exécution **strippe** les clés inconnues (prouvé en §11 Campagne C).
- **Un cookie `HttpOnly` seul ne constitue pas une authentification** : il s'agit d'une session de démonstration bornée (TTL court, fail-closed, révocable), pas d'une identité utilisateur réelle.
- **Authentification utilisateur réelle = BLOCKED** (aucun compte réel, OIDC/OAuth, SMTP ni service payant créés ou simulés).

## 5. Fichiers créés et modifiés

**Créés :**
| Fichier | Rôle |
|---|---|
| `src/lib/kernel/session.ts` | Adaptateur d'écriture **étroit**, serveur-only, sur `kernel_sessions` existant : `ensureDemoIdentity()`, `issueDemoSession()`, `revokeDemoSession()`. Aucune nouvelle table, aucune migration. |
| `src/lib/kernel/cookies.ts` | Transport cookie + gardes serveur : `sessionBearer()`, `sessionToken()`, `isSecureRequest()`, `setSessionCookie()`, `clearSessionCookie()`, `assertTrustedOrigin()`, `assertDemoReachable()`. |
| `src/app/api/session/route.ts` | `POST` émission fail-closed + `DELETE` logout/révocation. |
| `src/app/api/cockpit/missions/route.ts` | BFF `GET` (liste) / `POST` (création). |
| `src/app/api/cockpit/missions/[id]/route.ts` | BFF `GET` (lecture, `?history=1`). |
| `src/app/api/cockpit/missions/[id]/execute/route.ts` | BFF `POST` → `executeMission`. |
| `src/lib/cockpitClient.ts` | Client navigateur same-origin (fetch + cookies), **sans** bearer, **sans** import serveur. |
| `src/lib/kernel/session.test.ts` | Campagne A — 19 tests unitaires (règles isolées fail-closed). |
| `scripts/campagne-b-cockpit.mjs` | Campagne B/C — harnais d'intégration live (HTTP + Neon). |

**Modifiés (additifs, non destructifs) :**
| Fichier | Modification |
|---|---|
| `src/lib/kernel/config.ts` | Ajout `demoEnabled()`, `demoSessionTtlMs()`, `SESSION_COOKIE`, `hostNoPort()`, `isLoopbackHost()`, `demoAllowedHosts()`. |
| `src/lib/types.ts` | `Mission.governed?: boolean` (flag additif, optionnel). |
| `src/store/useKelyos.ts` | Action `runGovernedMission()` + helpers (`governedStatus`, `taskStatusFrom`, `renderGoverned`). `runMission()`/simulation **intactes**. |
| `src/components/apps/Agents.tsx` | Bouton secondaire « Noyau » (`launchGoverned`), étiquette moteur `Noyau gouverné · réel`. Design préservé. |
| `.env.local` | Ajout **temporaire** de `KELYOS_DEMO_ENABLED=1` pour la campagne live, **puis retiré** (état final fail-closed restauré). |
| `KELYOS_PHASE_4_AUDIT.md` | §9 réconciliation Étape 0. |

## 6. Cycle de session (détail)

1. `demoEnabled()` : refus si `KELYOS_DEMO_ENABLED != "1"` ou `NODE_ENV == "production"` (défaut fermé).
2. `assertDemoReachable(req)` : hôte de boucle locale uniquement (ou allowance explicite) → sinon `403`.
3. `assertTrustedOrigin(req)` : rejet cross-site / `Origin` ≠ hôte → `403`.
4. `ensureDemoIdentity()` : tenant démo + principal `cockpit-demo` (select-then-insert, scopes exacts `DEMO_SCOPES`).
5. `generateToken()` → `hashToken()` (HMAC-SHA256 serveur) → **insertion `kernel_sessions` d'abord** (ordre critique : aucun cookie si l'écriture DB échoue ; `unavailable` remonté).
6. `setSessionCookie()` posé sur la réponse, `Max-Age` = TTL borné serveur.
7. Corps de réponse = statut public uniquement (`mode`, `principal`, `expiresAt`, `authenticated`) — **jamais** le jeton brut.
- TTL borné serveur `[60 s, 30 min]` (défaut 30 min) ; le client ne peut pas l'allonger.
- `DELETE` : `assertTrustedOrigin` → `revokeDemoSession()` (propage `503` si échec persistant — jamais de faux succès) → `clearSessionCookie()`.

## 7. BFF et contrôles (détail)

Chaque route BFF : `dynamic="force-dynamic"`, `baseContext` + `runGuarded` (corrélation + enveloppe), lecture du cookie serveur (`sessionBearer`), `resolveAuth`, `requireScope` selon l'opération, puis appel direct aux abstractions internes (aucun HTTP interne, aucune seconde machine à états, aucune ré-implémentation d'autorisation). Les mutations (`POST`/`execute`) appellent `assertTrustedOrigin`. `execute` délègue à `executeMission` (`tool:execute` + gardes pré-dispatch enforceés **à l'intérieur**), avec `root` fourni **serveur** (`process.cwd()`, jamais caller-contrôlé) et `signal` propagé. Erreurs traduites par les contrats publics existants ; aucune divulgation de jeton, secret, stack ou SQL.

Le BFF ignore délibérément un en-tête `Authorization` fourni par le client : seul le cookie gouverne (prouvé : un bearer étranger sur `/api/cockpit/...` → `401`).

## 8. Branchement cockpit (détail)

`runGovernedMission(prompt)` construit une mission locale marquée `engine:"real"`, `governed:true`, `status:"running"`, puis : `ensureDemoSession()` → `createGovernedMission(request, idempotencyKey)` → `executeGovernedMission(id, "system.info")` → `readGovernedMission(id, true)` (**relecture** persistée) → mise à jour d'état à partir du `state` serveur rechargé. En cas d'échec `GovernedError`, l'état est `failed` avec code+message et mention explicite « Aucun résultat simulé n'est substitué ». `finally` remet `activeMissionId:null`. L'affichage (`renderGoverned`) présente l'audit réel (real/readOnly/durée/corrélation) et la sortie JSON. La simulation (`runMission`) reste un chemin distinct, jamais étiqueté réel.

## 9. Relation `missions` ↔ `kernel_missions`

`kernel_missions` = **source de vérité unique** des missions gouvernées ; `kernel_mission_events` = journal append-only. La table historique `missions` reste inchangée pour ses consommateurs. Aucune synchronisation bidirectionnelle. La projection cockpit lit depuis `kernel_missions` (via le BFF), conserve l'ID de mission gouvernée comme référence, et n'écrit jamais la mission gouvernée dans la table historique. Zéro migration.

## 10. Commandes réellement exécutées et codes de sortie

| Commande | Résultat |
|---|---|
| `node node_modules/typescript/bin/tsc --noEmit` | `TSC_EXIT=0` |
| `node node_modules/vitest/vitest.mjs run` | `Test Files 11 passed`, `Tests 104 passed` (dont `session.test.ts` 19/19) |
| `node node_modules/next/dist/bin/next build` | `✓ Compiled successfully`, `BUILD_EXIT=0`, 4 routes Phase 4 enregistrées |
| `node node_modules/tsx/dist/cli.mjs scripts/seed-kernel.ts` | Seed idempotent (tenants/missions démo recréés uniquement) |
| `node scripts/campagne-b-cockpit.mjs` | `PASS=39 FAIL=0` |
| `node scripts/campagne-b.mjs` (P1/P2 non-régression) | `PASS=27 FAIL=0` |
| `node scripts/campagne-b-execute.mjs` (P3 non-régression) | `PASS=23 FAIL=0` |
| `POST /api/session` (drapeau retiré) | `403 forbidden` (envelope + correlationId, sans secret) |

Le build n'a qu'**un seul warning**, préexistant et hors périmètre : `src/app/api/dwwm/route.ts` (présent avant la Phase 4).

## 11. Résultats détaillés des campagnes A / B / C

**Campagne A — fonctionnelle (unitaire, 19/19) :** `demoEnabled()` absent/`0`/`true`/production → refus ; `=1`+dev → autorisé. TTL borné `[60 s,30 min]`. `assertTrustedOrigin` : cross-site et `Origin`≠hôte → `403`, same-origin et sans-`Origin` → OK. Reconstruction cookie→bearer (`Bearer abc123` / `null`). Adaptateur d'écriture **fail-closed** sans DB/secret → `{code:"unavailable"}` pour `ensureDemoIdentity`/`issueDemoSession`/`revokeDemoSession`. `DEMO_SCOPES` exactement `["mission:read","mission:write","tool:execute"]`, aucun `admin`. Garde réseau : `hostNoPort`/`isLoopbackHost` (IPv4/IPv6/nommé), boucle locale admise, `192.168.56.1` refusé, hôte allowlisté admis.

**Campagne B — intégration & persistance (live Neon, extraits) :** cookie émis `HttpOnly`/`SameSite=lax`/`Path=/`/`Max-Age` borné ; **aucun bearer dans le corps** ; identité `cockpit-demo` nommée serveur. Création → `queued` ; **re-soumission idempotente → même id** (pas de doublon). `execute system.info` → `200`, `completed`, `result.audit.real===true`, `output.platform` string, `nodeVersion` `v…`. **Relecture par requête distincte** → `completed` + `output` identique (persistance Neon). Journal `created→started→completed`. `DELETE` → `revoked:true`, cookie purgé, puis **accès avec l'ancien jeton → `401`**.

**Campagne C — sécurité/adversarial (live) :** sans cookie → `401` (create/execute/read). `Origin` hostile → `403` ; `Sec-Fetch-Site: cross-site` → `403`. Champs injectés `tenantId`/`principalId`/`scopes`/`role` : **ignorés** — la mission reste lisible par le cookie démo, et **invisible pour le tenant A via runtime → `404`** ; de plus un bearer étranger sur le BFF → `401`. Isolation inter-tenant : lecture mission tenant B via cookie démo → `404` (non-divulgation). Outil inconnu → `400`, mission reste `queued`. Traversée `../../../../Windows` → `failed` + `invalid_input`, `result` nul. Double exécution (terminale) → `409`. **Aucun secret/bearer/stack** dans l'ensemble des réponses. Émission désactivée → `403` (live, §10). Émission en production → refusée (`demoEnabled`, unitaire).

## 12. Preuves de persistance et de relecture

Exécuté en live : après `execute`, une `GET /api/cockpit/missions/:id` **distincte** retourne `state:"completed"` et un `result.output.platform` identique à celui de l'exécution → écriture relue depuis `kernel_missions` (Neon), pas depuis l'état local. Historique (`?history=1`) contient bien `created`, `started`, `completed`.

## 13. Preuves de révocation

`DELETE /api/session` → `200 {revoked:true}` + cookie expiré. Réutilisation immédiate de la valeur du jeton révoqué (`GET … {cookie: ancien}`) → `401` : `resolveAuth` refuse la session dont `revokedAt` est posé en base. La révocation est donc **persistée**, pas seulement locale.

## 14. Vérifications de sécurité et d'absence de fuite

- Jeton brut : présent **uniquement** dans `Set-Cookie`, jamais dans le JSON, les logs ni les erreurs (prouvé par le harnais : absence du jeton dans le corps).
- `HttpOnly` : le cookie est illisible en JavaScript ; le BFF le lit serveur.
- Aucun import serveur dans `cockpitClient.ts` → rien de privilégié dans le bundle ; le client n'envoie jamais d'`Authorization`.
- Secret : `KELYOS_RUNTIME_SECRET` reste côté serveur ; aucune réponse ne contient `KELYOS_RUNTIME_SECRET`/`tokenHash`/stack (regex `leakRe` sur toutes les réponses → aucun match).
- Scopes : least-privilege, contrôlés **à chaque opération** serveur.
- Origine/CSRF : contrôles **complémentaires** (non identitaires), conformément au mandat.

## 15. Non-régression et préservation visuelle

- P1/P2/P3 rejoués verts : `campagne-b.mjs` 27/0, `campagne-b-execute.mjs` 23/0.
- Suite complète `vitest` 104/104 ; `tsc` 0 ; `build` 0.
- Interface : **aucune refonte**. Fenêtres, Dock, Spotlight, couleurs, animations, logo, navigation intacts. Ajouts strictement localisés : bouton secondaire « Noyau » dans `Agents.tsx`, étiquette moteur, action store additionnelle. `runMission()`/simulation préservés.

## 16. Limites et risques résiduels

- **Périmètre = démonstration isolée** : identité serveur fixe, non une authentification multi-utilisateurs.
- Outils réels limités à la **lecture seule** (`system.info`, `project.analyze`) ; aucune commande destructive/arbitraire.
- `assertDemoReachable` s'appuie sur l'hôte de la requête ; derrière un proxy/ingress, la confiance réseau dépendrait d'une `KELYOS_DEMO_ALLOWED_ORIGINS` explicite — à ne configurer qu'en réseau maîtrisé.
- Reprise exactly-once non garantie : si une exécution est `running` et que la requête tombe, le cockpit relit l'état persisté sans relancer aveuglément ; aucune promesse de reprise transactionnelle n'est faite.
- Le chemin UI (clic réel dans le cockpit) n'a pas été piloté par un navigateur automatisé ; la couche frontend est prouvée par `tsc` + `build` + lecture de code, et le parcours complet l'est au niveau HTTP/Neon par le harnais.

## 17. Matrice des capacités

| Capacité | Statut |
|---|---|
| Émission de session fail-closed (`demoEnabled`) | **PROVEN** (unit + live 403/200) |
| Identité démo + tenant déterminés serveur | **PROVEN** |
| Cookie `HttpOnly`/`SameSite=Lax`/`Path=/`/`Max-Age` borné | **PROVEN** |
| Aucun bearer en JS / bundle / corps JSON | **PROVEN** |
| Validation par `resolveAuth` (transport cookie serveur) | **PROVEN** |
| Scopes least-privilege vérifiés à chaque opération | **PROVEN** |
| Création mission gouvernée (BFF → Operator Core) | **PROVEN** |
| Idempotence (même clé → même id) | **PROVEN** |
| Exécution outil réel (`system.info`), `audit.real===true` | **PROVEN** |
| Persistance + relecture (`kernel_missions`, Neon) | **PROVEN** |
| Journal append-only (`created/started/completed`) | **PROVEN** |
| Refus double exécution terminale (409) | **PROVEN** |
| Échec honnête (outil inconnu 400 ; traversée failed) | **PROVEN** |
| Isolation inter-tenant (404, non-divulgation) | **PROVEN** |
| Champs client injectés ignorés | **PROVEN** |
| Origine hostile / CSRF (403) | **PROVEN** |
| Refus sans cookie (401) | **PROVEN** |
| Garde réseau boucle-locale (403 LAN) | **CONTRACT-PROVEN** (unit + observation du binding) |
| Révocation persistée + refus post-révocation (401) | **PROVEN** |
| Refus en production | **CONTRACT-PROVEN** (logique unit ; non exécuté sous `NODE_ENV=production` réel) |
| Magasin indisponible → erreur, jamais faux succès | **CONTRACT-PROVEN** (unit `unavailable`) |
| Préservation visuelle / simulation distinguée | **PROVEN** (build + revue de code) |
| Authentification utilisateur réelle | **BLOCKED** (volontaire — hors périmètre) |
| Pilotage navigateur automatisé du clic cockpit | **NOT_PROVEN** (prouvé au niveau HTTP/Neon) |

## 18. Prochaine étape recommandée

Si l'on veut faire évoluer la démo vers une véritable identité utilisateur (décision **attendue**, non prise ici) : introduire un mécanisme d'établissement d'identité initial de confiance (comptes réels ou OIDC), avec sessions longue durée, rotation/refresh, et périmètre réseau maîtrisé — sans réutiliser le principal `cockpit-demo` comme identité réelle. En attendant, la Phase 4 fournit une passerelle cockpit↔noyau gouverné **prouvée, bornée et réversible**, avec `kernel_missions` comme source de vérité.

**Aucune donnée réelle supprimée, aucun commit, push ni déploiement effectué.** L'état `.env.local` final est revenu au défaut fail-closed (`KELYOS_DEMO_ENABLED` absent).
