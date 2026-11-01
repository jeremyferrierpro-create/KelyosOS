# KELYOS — PHASE 4H · Rapport final

**Objet :** Sécurisation du transport, des cookies et de la frontière de confiance réseau (continuité stricte 4F/4G).
**Rôle :** Lead Security Engineer / architecte backend Next.js / responsable de validation technique.
**Date de clôture :** 25 octobre 2026.
Ne remplace ni n'écrase `KELYOS_PHASE_4F.md` ni `KELYOS_PHASE_4G.md`.

---

## 1. Résumé exécutif et verdict

**Verdict : VALIDÉE AVEC LIMITES.**

L'inspection a révélé un **défaut réel** introduit par l'interprétation de la Phase 4G : `isSecureRequest()` lisait `req.nextUrl.protocol === "https:"` en prétendant ne plus faire confiance à `X-Forwarded-Proto`, **mais** Next.js 16.2.6 construit précisément `nextUrl.protocol` **à partir** de cet en-tête client. Une requête HTTP directe envoyant `x-forwarded-proto: https` faisait passer le cookie de session en `Secure` (prouvé en vif, §9). Le test unitaire 4G masquait ce fait en fabriquant un objet au `protocol` forcé.

Correction : la décision de transport est désormais prise **uniquement** par une configuration **serveur, explicite et par défaut éteinte** — jamais par un en-tête client seul. Le contournement est **prouvé fermé sur le trajet réel**, et les deux échappatoires d'opérateur (proxy de confiance déclaré ; HTTPS direct forcé) sont **prouvées fonctionnelles** en vif. Les garanties 4F/4G sont préservées ; toutes les campagnes et la non-régression sont vertes.

La **limite** qui empêche `VALIDÉE` simple : la promotion de `Secure` sur une **vraie poignée de main TLS** ne peut être prouvée sans infrastructure TLS autorisée (`mkcert`/CA/dépendance), interdite par §0.7/§4.147 → statut **BLOCKED** pour ce point précis (§10/§12).

---

## 2. État Git avant/après (aucun commit)

| Élément | Avant | Après |
|---|---|---|
| Branche | `main` | `main` (inchangée) |
| HEAD | `c200b43` | `c200b43` (inchangé) |
| Commits totaux | 23 | 23 (**0 ajouté**) |
| Commit / push / déploiement | — | **Aucun** (§0.3) |
| Entrées `git status` | ~111 | ~111 (travaux antérieurs préservés) |
| `.env.local` | non suivi, **sans** `KELYOS_DEMO_ENABLED` / `KELYOS_TRUST_PROXY` / `KELYOS_COOKIE_SECURE` | **inchangé** → défaut fail-closed |

Aucun fichier utilisateur écrasé ou supprimé. Les flags de transport ont uniquement été passés en **process env** des serveurs de test, jamais écrits dans `.env.local`.

---

## 3. État initial du dépôt et fichiers inspectés

Inspectés en lecture (§1) : `KELYOS_PHASE_4F.md`, `KELYOS_PHASE_4G.md`, `KELYOS_AUTH_DESIGN.md`, `package.json`, `scripts/launch.ts`, `kelyos.bat`, `src/lib/kernel/{config.ts,cookies.ts,session.ts,auth.ts,token.ts}`, `src/app/api/session/route.ts`, la route BFF cockpit, `src/store/useKelyos.ts`, les tests `session.test.ts`/`auth.test.ts`, et les scripts de campagne A/B/C. **Documentation Next.js réelle** consultée : `node_modules/next/dist/docs/.../16-proxy.md` (le « Proxy » Next = middleware, **non** un reverse proxy — aucune inférence d'API inventée) et le **code source** du runtime (`base-server.js`, `route-module.js`, `next-server.js`, `resolve-routes.js`) pour établir le modèle de transport réel.

Dépendances TLS présentes : **aucune** (`mkcert`/CA/proxy absents du lockfile).

---

## 4. Contrat de transport retenu et hypothèses explicites

Aucun reverse proxy n'est configuré ni retenu dans ce dépôt ; la cible de déploiement est **indéfinie**. Le contrat couvre donc les scénarios réellement présents et rend les autres explicites et explicites-seulement-par-configuration.

| Scénario | Terminaison TLS | Composant connaissant le protocole réel | Source de confiance du protocole | `Secure` attendu | Config manquante/incohérente | Démonstration |
|---|---|---|---|---|---|---|
| **A** Dev HTTP loopback | aucune (http) | le serveur lui-même (`socket.encrypted`=false) | **aucune** (http réel) | `false` | n/a | **PROVEN** (vif §8/§9) |
| **B** HTTPS direct à l'app | dans le process Next | le serveur (opérateur) | **`KELYOS_COOKIE_SECURE`** (déclaration opérateur) | `true` si force posée | sans force → `false` (échec fermé local) | **PROVEN** (logique + vif §9 ; vraie poignée de main **BLOCKED**) |
| **C** HTTPS via reverse proxy | au proxy | le proxy, **si explicitement déclaré fiable** | **`KELYOS_TRUST_PROXY`** → alors `x-forwarded-proto` du proxy | suit le schéma-forwardé du proxy | sans déclaration → en-tête ignoré (`false`) | **PROVEN** (mécanisme, vif §9) ; proxy réel **BLOCKED** |
| **D** Prod sans transport fiable | n/a | n/a | n/a | **aucun cookie** (mint démo refusé) | refus 403 | **PROVEN** (vif §9) |

**Hypothèses :** (1) `X-Forwarded-Proto` n'est **jamais** cru d'un client direct ; (2) aucun proxy n'est présumé fiable ; (3) la démo reste interdite en production ; (4) `Secure` n'est jamais désactivé en production pour « faire passer un test ».

---

## 5. Modifications réalisées, fichier par fichier

- **`src/lib/kernel/config.ts`** (+32 l.) — ajoute deux interrupteurs serveur, ** explicites et par défaut OFF**, validés dur (`"1"`/`"true"`, sinon `false`) : `forceSecureCookies()` (`KELYOS_COOKIE_SECURE`) et `isTrustedProxyEnabled()` (`KELYOS_TRUST_PROXY`). Documente la cause racine (pliage `x-forwarded-proto` → `nextUrl.protocol`).
- **`src/lib/kernel/cookies.ts`** (réécriture `isSecureRequest`) — décision en cascade : force opérateur → sinon si proxy de confiance non déclaré alors `false` → sinon seulement, `req.nextUrl.protocol === "https:"`. Le chemin par défaut (ni force, ni proxy déclaré) **ne lit aucune donnée client**. Commentaire de contrat complet.
- **`src/lib/kernel/session.test.ts`** (bloc transport réécrit, 3 → 5 cas) — forged https sans proxy fiable → `false` ; http nu → `false` ; `KELYOS_TRUST_PROXY=1` → honore le schéma ; `KELYOS_COOKIE_SECURE=1` → force `Secure` ; valeurs malformées → échec fermé.
- **`scripts/campagne-c-security.mjs`** (+3 contrôles HTTP réel) — mint avec `x-forwarded-proto` forgé → cookie **NON** `Secure` ; en-tête multiple/contradictoire → **NON** `Secure`.

Non modifiés : `session.ts`, `auth.ts`, `token.ts`, la route `/api/session`, la route cockpit, `useKelyos.ts`, `launch.ts`, `package.json`, l'UI. Aucun ajout de dépendance, aucune migration, aucun changement de contrat public.

---

## 6. Décisions de sécurité et justification

1. **Ne pas lire le protocole depuis une donnée client.** Preuve source : `base-server.js` applique `req.headers['x-forwarded-proto'] ??= …` — le `??=` **préserve** la valeur envoyée par le client ; `route-module.js`/`next-server.js` construisent ensuite l'URL à partir de `x-forwarded-proto … .includes('https')`. Donc `req.nextUrl.protocol` est **influençable par le client**.
2. **Confiance proxy = explicite, jamais implicite.** Conformément à §3.3/§3.100 : sans `KELYOS_TRUST_PROXY` déclaré, aucune « politique de confiance proxy » n'est appliquée. On n'invente ni proxy ni frontière.
3. **`Secure` = opt-in serveur.** Un déploiement HTTPS réel l'obtient par `KELYOS_COOKIE_SECURE` (connaissance serveur), pas par déduction. Le local HTTP garde `Secure=false` (parcours utilisable, §4.4).
4. **Ordre de la route `/api/session` conservé :** `demoEnabled()` → `assertDemoReachable()` → `assertTrustedOrigin()` → `ensureDemoIdentity()` → `issueDemoSession()` (insertion DB **avant** cookie) → `setSessionCookie(...)`. Aucun cookie si refus/échec d'insertion. L'absence d'`Origin` (appel non-navigateur) est autorisée à traverser vers l'arête réelle, où la **session serveur validée** reste la seule autorité (l'en-tête n'est jamais une identité).

---

## 7. Résultats — Campagne A (navigateur réel, démarrage, fonctionnel)

Serveur de dev lié à `127.0.0.1`, `KELYOS_DEMO_ENABLED=1`, Edge via `puppeteer-core` (aucune dépendance ajoutée). **PASS=11 FAIL=0** : mint via le navigateur, état terminal affiché, résultat **réel** étiqueté gouverné (non simulé), sortie réelle `system.info`, création/exécution/relecture par le BFF, relecture distincte (`?history=1`), **cookie `HttpOnly` illisible en JS**, protection UX pendant l'exécution, résultat réel préservé après rafraîchissement (relecture serveur vs cache local), aucune erreur console. Le `Secure` reste absent en http local (cookie utilisable) — cohérent avec le contrat A.

## 8. Résultats — Campagne B (intégration, persistance, résilience)

Contre le **Neon de développement** identifié (via `DATABASE_URL` de `.env.local`), après resamorçage **additif et idempotent** du seed de démo (`seed-kernel.ts`, démo uniquement, jamais prod) pour fournir les fixtures d'isolation inter-tenant. **Tous verts :**
- Cockpit gouverné : **39/39** (nominal + `Secure` absent en http + persistance Neon relu + CAS 409 + refus sans cookie + origine hostile 403 + bearer étranger ignoré 401 + **isolation inter-tenant 404** + logout purge le cookie et révoque en base, sans supprimer les missions).
- Résilience : **14/14** (jetons distincts hachés, création concurrente idempotente, une seule transition terminale gagnante, état relu après perte de réponse, révocation **ciblée** laissant la session #2 valide).
- P1/P2 : **27/27** ; Exécution : **23/23**.
Aucune garantie exactly-once ni reprise transactionnelle n'est affirmée.

## 9. Résultats — Campagne C (sécurité, transport, production)

**Campagne C HTTP réel : PASS=20 FAIL=0** sur le serveur de dev par défaut, dont les 3 nouveaux contrôles de transport. Probes live complémentaires (`curl`) :

| Probe ( trajet réel ) | Résultat | Statut |
|---|---|---|
| http nu, sans en-tête → cookie | `HttpOnly; SameSite=lax; Path=/; Max-Age=1800` — **sans** `Secure` | PROVEN |
| http + `x-forwarded-proto: https` forgé (**défaut, proxy non déclaré**) | cookie **toujours sans `Secure`** → **spoof fermé** | PROVEN |
| http + `x-forwarded-proto: https,http` contradictoire | sans `Secure` | PROVEN |
| `KELYOS_TRUST_PROXY=1` + `x-forwarded-proto: https` | `Secure` **présent** (schéma-forwardé honoré) | PROVEN (mécanisme) |
| `KELYOS_TRUST_PROXY=1`, http nu | **sans** `Secure` | PROVEN |
| `KELYOS_COOKIE_SECURE=1`, http nu | `Secure` **présent** (force opérateur) | PROVEN (mécanisme) |
| **Production** `next build` + `next start` (`NODE_ENV=production`, `KELYOS_DEMO_ENABLED=1`), port isolé 3100, `127.0.0.1` | `POST /api/session` → **403**, **aucun `Set-Cookie`** ; `x-forwarded-proto` forgé → même refus ; cockpit → **401** | PROVEN |

**Binding réseau réel (§7 Objectif F)** : `netstat` sur les serveurs lancés montre **uniquement** `TCP 127.0.0.1:{3000|3100} … LISTENING` (ni `0.0.0.0`, ni `[::]`) ; sollicitation LAN `192.168.56.1` → `curl` code HTTP `000`, `exit=7` (refus TCP). La garde applicative `Host` reste en **défense en profondeur** (403 sur Host forgé), jamais comme frontière absolue. Serveurs **arrêtés proprement** ; aucun listener résiduel.

**Bundle scan** (`.next/static/**/*.js`, motifs `KELYOS_RUNTIME_SECRET`/`tokenHash`/`kelyos_session=<hex>`/clé privée) : **CLEAN**. Aucun secret/jeton en clair dans le bundle client ni dans ce rapport.

## 10. Résultats TypeScript / Vitest / build / non-régression

| Commande | Exit | Résultat |
|---|---|---|
| `node node_modules\typescript\bin\tsc --noEmit` | 0 | aucune erreur |
| `node node_modules\vitest\vitest.mjs run` | 0 | **11 fichiers / 111 tests passés** (dont `session.test.ts` = 26) |
| `node node_modules\next\dist\bin\next build` | 0 | compile ; **1 warning préexistant** `App Route ./src/app/api/dwwm/route.ts` (hors périmètre, signalé non corrigé, §9) |
| Campagnes A/B/C | 0 | voir §7–§9 (les 3 FAIL cockpit initiaux = précondition de seed manquante, levée par le seed §8, **non** une régression) |

---

## 11. Matrice des preuves (statuts + environnements)

| Capacité | Environnement | Statut |
|---|---|---|
| `X-Forwarded-Proto` d'un client direct ne promeut plus `Secure` | dev HTTP réel + prod réel | **PROVEN** |
| Décision `Secure` par config serveur explicite (proxy déclaré / force) | dev HTTP réel (mécanisme) | **PROVEN** (logique d'arête) |
| Cookie `Secure` sur **vraie** poignée de main TLS | — | **BLOCKED** (infra TLS non autorisée : `mkcert`/CA/dep) |
| Cookie `HttpOnly`/`SameSite=Lax`/`Path=/`/`Max-Age` borné | navigateur réel + HTTP réel | **PROVEN** |
| Aucun jeton dans le JSON / les bundles | prod build + scan | **PROVEN** |
| Session insérée avant émission ; pas de cookie si échec/refus | code + Neon de dev (campagne B) | **PROVEN** |
| Expiration + révocation **ciblée** serveur ; session #2 survivante | Neon de dev (résilience) | **PROVEN** |
| Indisponibilité magasin → 503 fail-closed | unit (mock) | **CONTRACT-PROVEN** |
| Isolation inter-tenant (404) | Neon de dev (cockpit/P1-P2) | **PROVEN** |
| Refus démo en production (403, sans cookie) | prod réel `next start` | **PROVEN** |
| Binding `127.0.0.1` ; LAN injoignable | netstat + curl réels | **PROVEN** |
| Garde applicative `Host` (defense in depth) | HTTP réel (node:http) | **PROVEN** |
| Proxy de confiance réel configuré | — | **BLOCKED** (décision infra, aucun proxy retenu) |
| exactly-once / retry transactionnel | — | **NOT_PROVEN** (hors périmètre, §0.11) |
| Authentification utilisateur réelle | — | **BLOCKED** (hors périmètre, conception seule) |

---

## 12. Limites, dépendances manquantes, risques résiduels

- **TLS réel absent** → `Secure` sur vraie HTTPS non prouvé sur le trajet chiffré. Dépendance manquante : une terminaison TLS locale/test **autorisée** (une CA/`mkcert` est refusée ici). Décision requise : approuver un moyen TLS de test, ou accepter `CONTRACT-PROVEN`/`BLOCKED`. Impact résiduel faible pour les scénarios retenus (A http local, D prod refusé), mais **à fermer avant tout déploiement HTTPS.**
- **Politique proxy — BLOCKED.** Le mécanisme d'honoration du schéma-forwardé n'est actif que derrière `KELYOS_TRUST_PROXY` ; la frontière réelle (quelle IP/UDS = proxy fiable) reste à définir par l'infrastructure.
- **Indisponibilité magasin = CONTRACT-PROVEN** (mock), panne Neon réelle non provoquée (sécurité de la base partagée).
- **Unverified-by-design :** exactly-once, reprise transactionnelle, workers/files — hors périmètre.

---

## 13. Écarts avec les phases 4F/4G

1. **4G affirmait** que `isSecureRequest` « ne déduit plus `Secure` de `X-Forwarded-Proto` ». **Réalité 4H (source + vif) :** en lisant `req.nextUrl.protocol`, 4G **déléguait** cette confiance au pliage d'en-tête fait par Next.js. Le spoof HTTP direct était donc possible. 4H corrige et **prouve la fermeture en vif**.
2. Le test unitaire 4G (`fakeReq({ protocol:"http:", "x-forwarded-proto":"https" })` → `false`) donnait une **fausse assurance** : il fabriquait un `protocol` que le runtime réel ne produit jamais dans ce cas. 4H aligne les tests sur le vrai modèle **et** ajoute la preuve HTTP réelle (une preuve de transport ne vient pas d'un test de fonction).
3. Compte Vitest : **109 (4G) → 111 (4H)** (−3 +5 cas transport). Non recopié : ré-exécuté.
4. `KELYOS_AUTH_DESIGN.md` §7 mentionnait « `Secure` selon transport réellement observé » ; la précision 4H (le protocole observé **n'est pas** déductible d'un en-tête client, seulement d'une config serveur/proxy déclaré) y est alignée.

---

## 14. Commandes exécutées et codes de sortie (sans secrets)

```
git rev-parse --abbrev-ref HEAD            # main
git rev-parse --short HEAD                 # c200b43   (23 commits, 0 ajouté)
node node_modules\typescript\bin\tsc --noEmit            # exit 0
node node_modules\vitest\vitest.mjs run                  # exit 0 (111 tests)
node node_modules\next\dist\bin\next build               # exit 0 (1 warning préexistant)
node node_modules\next\dist\bin\next dev -H 127.0.0.1 -p 3000    # KELYOS_DEMO_ENABLED=1
node scripts\seed-kernel.ts                              # fixtures démo (additif, idempotent)
node node_modules\next\dist\bin\next start -H 127.0.0.1 -p 3100 # NODE_ENV=production, flag=1
node scripts\campagne-a-browser.mjs        # exit 0 (11/11)
node scripts\campagne-b-cockpit.mjs        # exit 0 (39/39)
node scripts\campagne-b-resilience.mjs     # exit 0 (14/14)
node scripts\campagne-b.mjs                # exit 0 (27/27)
node scripts\campagne-b-execute.mjs        # exit 0 (23/23)
node scripts\campagne-c-security.mjs       # exit 0 (20/20)
netstat -ano -p TCP | Select-String ':3000|:3100'        # 127.0.0.1 uniquement, LISTENING
curl.exe -X POST http://192.168.56.1:3100/api/session    # code 000, exit 7 (LAN refusé)
```
Aucun jeton, cookie, secret ni valeur sensible n'est consigné ici ni dans les rapports.

---

## 15. Recommandation de phase suivante (sans l'implémenter)

1. **Approbation d'un moyen TLS de test** (CA locale/`mkcert` ou terminaison autorisée) pour élever `Secure` de `BLOCKED` → `PROVEN` sur une vraie HTTPS, puis valider le scénario C derrière un **proxy de confiance explicitement configuré** (frontière IP/UDS + en-tête).
2. **Phase d'authentification réelle** — arbitrer les décisions de `KELYOS_AUTH_DESIGN.md` §10, puis brancher une identité **vérifiée** sur le cycle de vie déjà solide.
3. **Révocation globale par principal** (déconnexion/change de secret) en complément de la révocation ciblée.

Aucune de ces pistes n'est engagée ici. **Arrêt impératif après la Phase 4H** (§0.13/§13) : la phase d'authentification réelle et toute tâche suivante ne sont **pas** démarrées.

**Verdict final : VALIDÉE AVEC LIMITES** — frontière de confiance réseau et contrat de transport corrigés et prouvés en vif ; `Secure` sur vraie TLS reste `BLOCKED` faute d'infrastructure autorisée.
