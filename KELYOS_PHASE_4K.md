# KELYOS — PHASE 4K · Rapport final

**Objet :** Clôture du contrat de transport — cookie `Secure`, validation navigateur HTTPS et frontière de confiance proxy (continuité stricte 4F→4J).
**Rôle :** Lead Security Engineer / architecte backend Next.js / validation technique.
**Date de clôture :** 25 octobre 2026.
Ne remplace ni n'écrase `KELYOS_PHASE_4F/4G/4H/4I/4J.md`.

---

## 1. Résumé exécutif et verdict

**Verdict : PARTIELLE.** Le contrat de transport est **audité** cas par cas (matrice §5, 8 configurations), la **preuve HTTPS réelle** est **re-exécutée à froid** et reste **PROVEN** (TLSv1.3, `authorized=true`, `Set-Cookie` avec `Secure` sur la vraie route `/api/session`, contrôle négatif `UNABLE_TO_VERIFY_LEAF_SIGNATURE`). Le **complément contractuel** est également re-exécuté : sur vraie TLS sans `KELYOS_COOKIE_SECURE`, le cookie sort **sans** `Secure` — ce qui documente la limite de conception et le risque résiduel.

- **§4 Décision `Secure` — Option A retenue.** L'Option B (détection serveur via `socket.encrypted`) est **architecturalement indisponible** dans une route handler Next 16 (`NextRequest` n'expose pas le socket Node ; seul un custom server l'aurait, et il faudrait restreindre le déploiement à ce mode, ce qui n'est pas la topologie actuelle). §4.98 l'interdit explicitement tant que la provenance du signal n'est pas démontrable dans la route. §4.101/§4.103 : la solution la plus simple qui respecte l'architecture est de **maintenir la configuration explicite** et de **ne pas réécrire la logique** pour produire un diff.
- **Aucun changement de logique.** `isSecureRequest()`, `config.ts`, `cookies.ts`, `session.ts` et la route `/api/session` restent **identiques à la fin 4J**. Les documents 4I/4J caractérisent déjà les limites (`KELYOS_TRUST_PROXY=1` n'est pas une frontière en soi, `Secure` non auto-promu sur vraie TLS en l'absence du flag) ; ces constats sont **re-validés** en §5/§7.
- **Campagne A** : HTTPS réel **PROVEN** (client Node à validation stricte), navigateur HTTP **11/11**, navigateur-over-HTTPS-approuvé **BLOCKED** (exigerait `mkcert -install` sans autorisation).
- **Campagne B** : cockpit **39/39**, résilience **14/14**, P1/P2 **27/27**, exécution **23/23** (HTTP + Neon réel). Les 8 tests de frontière proxy §3.168 restent **BLOCKED** (aucune topologie autorisée).
- **Campagne C** : sécurité HTTP **23/23** (en-têtes forgés ignorés, `Forwarded:` RFC 7239 ignoré, valeurs multiples/contradictoires ignorées, LAN injoignable, origine/CSRF), refus prod **403 + aucun cookie** (avec et sans `x-forwarded-proto` forgé), cockpit **401**, binding **127.0.0.1 uniquement**, bundle **CLEAN**.
- **Non-régression** : `tsc --noEmit` 0, Vitest **11 fichiers / 112 tests** (session.test.ts = 27), `next build` 0 avec **1 warning préexistant** `api/dwwm` (§0.15 non corrigé).

Le verdict **n'est pas** élevé à `VALIDÉE` : deux éléments du périmètre initial restent `BLOCKED` faute d'autorisation (frontière proxy réelle, confiance navigateur pour HTTPS local), et ils sont **nommément déclarés** (§9.356 du prompt 4J ; §11 du prompt 4K) sans être silencieusement exclus. **Aucun** élément déterminant n'est masqué.

---

## 2. État Git avant/après (aucun commit)

| Élément | Avant | Après |
|---|---|---|
| Branche | `main` | `main` |
| HEAD | `c200b43` | `c200b43` |
| Commits totaux | 23 | 23 (**0 ajouté**) |
| Commit / push / déploiement / reset / nettoyage / checkout / restore | — | **Aucun** (§1.6, §9) |
| `tsconfig.json` | propre | **propre** (non touched : aucun `next dev` sur la voie qui auto-édite ce fichier) |
| `.env.local` | sans drapeaux de transport | **inchangé** (défaut fail-closed) |

Fichiers **non suivis préexistants** préservés : `KELYOS_AUTH_DESIGN.md`, `KELYOS_PHASE_4F/4G/4H/4I/4J.md`, `scripts/campagne-*.mjs`, `scripts/seed-kernel.ts`, `scripts/tls-server-4j.mjs`, `scripts/tls-client-4j.mjs`, `src/lib/kernel/*`. Nouveaux artefacts de cette phase : `KELYOS_PHASE_4K.md` (ce rapport). Matériel éphémère créé **et supprimé** pendant la phase : dossier `.tls-test-4k/` (cert + clé locale émis par mkcert via la CA préexistante ; clé **jamais** lue ni consignée).

---

## 3. État réel des outils et de l'infrastructure

| Ressource | Constat | Conséquence |
|---|---|---|
| `openssl` sur `PATH` | absent | pas de mint CLI |
| `selfsigned` / `node-forge` / `peman` / `@root` | absents de `node_modules` | pas de fabrication de cert via JS lib |
| Certificats dans le dépôt | aucun | rien de pré-positionné à committer |
| Binaire `mkcert` v1.4.4 | **présent** (caché dans `%LOCALAPPDATA%\mkcert\`) | outil TLS **déjà installé** (moyen existant) |
| CA locale `rootCA.pem` + `rootCA-key.pem` | **présente** dans le CAROOT | chaîne de test préexistante |
| CA dans le magasin système (`Cert:\CurrentUser\Root` / `LocalMachine\Root`) | **absente** | `mkcert -install` = hors autorisation (§5 4K, §1.7) |
| Topologie reverse proxy (caddy/nginx/`http-proxy`/config) | **aucune** dans le dépôt/environ | Objectif frontière proxy non démontrable sans en créer une → **BLOCKED** |
| Next.js | `16.2.6` (Turbopack), React 19, TypeScript strict | idoine |
| Node.js | `v24.21.0` (pile TLS BoringSSL pour `https`) | client TLS à validation active |
| `curl.exe` Windows | Schannel (pas OpenSSL) ; `--cacert` **non fiable** pour CA locale | client Node requis pour la preuve de validation |

Aucun téléchargement, aucune installation système, aucune modification du magasin, aucun changement pare-feu n'a été effectué (§1.7, §9).

---

## 4. Audit du contrat de transport

**Comment la décision est prise** — source : `src/lib/kernel/cookies.ts::isSecureRequest()` (4H/4I), inchangé en 4K.

1. **`forceSecureCookies()` true** → `Secure` **OUI** (déclaration explicite serveur : `KELYOS_COOKIE_SECURE` ∈ {`1`,`true`,`force`}, parsing strict).
2. Sinon, **`isTrustedProxyEnabled()` false** → `Secure` **NON** (fail-closed : aucun proxy déclaré, donc **aucun** en-tête de transfert n'est cru).
3. Sinon (proxy **explicitement** déclaré) → lecture **verbatim** de `req.nextUrl.protocol`, que Next.js plie depuis `x-forwarded-proto` (et **pas seulement** : le socket est repli en `??=`, donc un header **client** gagne).

**Ce que Next.js 16.2.6 fait en interne** : `base-server.ts` applique `req.headers['x-forwarded-proto'] ??= socket.encrypted ? 'https' : 'http'`, puis `route-module.ts` construit `nextUrl` depuis ce header. Conséquence : `req.nextUrl.protocol` n'est **pas** une preuve TLS par défaut — il reflète soit le socket, soit un header client. Le contrat 4H/4I **ne le lit que si l'opérateur déclare explicitement un proxy** (`KELYOS_TRUST_PROXY=1`).

**Ce que la route `/api/session` fait** : après `demoEnabled()`, `assertDemoReachable(req)` (boucle locale/allowlist stricte), `assertTrustedOrigin(req)` (CSRF complémentaire, pas identité), `ensureDemoIdentity()` puis **`issueDemoSession()` insère en base AVANT** tout `Set-Cookie`. Le jeton brut n'est **jamais** écrit dans le JSON ni dans un log.

**Contrôle de cohérence de la configuration** (§4 Option A « vérification de configuration ») : le projet **n'ajoute pas** de refus dur au démarrage pour trois raisons cumulatives —
1. §4 Option A rend l'ajout conditionnel (« *si* justifié **et** compatible ») ;
2. §5 impose de re-valider que la prod refuse le mode démo par POST 403 **et** que le binding reste `127.0.0.1` : un refus **au boot** sur `(NODE_ENV=production ∧ !KELYOS_COOKIE_SECURE ∧ !KELYOS_TRUST_PROXY)` **casserait** la re-validation de ces garanties (qui s'exécutent justement en prod **sans** ces drapeaux, en HTTP local) ;
3. une simple WARN au boot serait **non-fonctionnelle** (l'opérateur peut l'ignorer, ce qui ne règle pas le risque), et le prompt §4.103 dit : « Ne pas modifier la logique uniquement pour produire un diff ».

La **protection effective** reste donc documentaire et contractuelle : le **déploiement HTTPS direct doit expliciter `KELYOS_COOKIE_SECURE=1`** ; en cas d'oubli, le risque documenté §12 s'applique (cookie non `Secure` sur transport réellement chiffré).

---

## 5. Matrice des configurations

Statuts `PROVEN` = observé en vif cette phase ou en 4I/4J re-rejouée ; `CONTRACT-PROVEN` = assertion unitaire sans exécution live correspondante ; `BLOCKED` = infrastructure non autorisée.

| # | Configuration | Transport réel | En-tête client | Décision `Secure` attendue | Décision observée | Preuve | Statut |
|---|---|---|---|---|---|---|---|
| 1 | défaut (`KELYOS_COOKIE_SECURE` absent, `KELYOS_TRUST_PROXY` absent) | HTTP direct | aucun | `false` | `false` | campagne C vif (23/23) | **PROVEN** |
| 2 | défaut | HTTP direct | `X-Forwarded-Proto: https` forgé | `false` (header client ignoré) | `false` | campagne C vif + unit `session.test.ts` (4H) | **PROVEN** |
| 3 | défaut | HTTP direct | `Forwarded: for=…;proto=https` forgé (RFC 7239) | `false` | `false` | campagne C vif (check ajouté 4I) | **PROVEN** |
| 4 | défaut | HTTP direct | `X-Forwarded-Proto: https,http` (multiples/contradictoires) | `false` | `false` | campagne C vif | **PROVEN** |
| 5 | `KELYOS_COOKIE_SECURE=1` | **HTTPS réel** (TLSv1.3) | aucun | `true` | `true` | tls-client-4j rejoué : `authorized=true` + `Set-Cookie ; Secure` | **PROVEN** |
| 6 | `KELYOS_COOKIE_SECURE` absent | **HTTPS réel** (TLSv1.3) | aucun | `false` (config explicite requise, §4.203) | `false` | tls-client-4j avec `cookieSecure=off` : TLS validé mais cookie sans `Secure` | **PROVEN** (limite documentaire §12) |
| 7 | `KELYOS_TRUST_PROXY=1` | HTTP direct (client joignant l'app **sans** proxy) | `X-Forwarded-Proto: https` forgé | honoré **verbatim** → `true` (mais le drapeau **n'est pas** une frontière) | `true` | unit `session.test.ts` CONTRACT-PROVEN + live 4I/4J | **PROVEN** (caractérisation) |
| 8 | `KELYOS_TRUST_PROXY=1` | Derrière un **vrai** proxy TLS qui **écrase** `X-Forwarded-Proto`/`Forwarded`, app joignable **uniquement** via loopback/UDS | n'importe quelle valeur forgée côté client | `true` sur transport réel, `false` côté HTTP amont proxy | **non testable** : aucune topologie autorisée | — | **BLOCKED** (§6, §13) |

**Note** : ne pas confondre la présence de `Secure` avec la preuve d'une connexion TLS. Ce sont deux propriétés indépendantes :
- ligne 5 : TLS réel prouvé (`socket.getProtocol=TLSv1.3`, `cipher=TLS_AES_256_GCM_SHA384`, `authorized=true`) **et** `Secure` présent — deux faits séparés ;
- ligne 6 : TLS réel prouvé **sans** `Secure` ;
- ligne 7 : `Secure` **sans** TLS réel ( spoof possible si le drapeau est mal à propos activé).

---

## 6. Décision motivée concernant le cookie `Secure` (Option A vs B)

**Option A retenue** (config explicite conservée, aucune modification de code) :

- La cascade actuelle est **correcte** pour les scénarios réellement à portée : défaut fail-closed (lignes 1-4), HTTPS direct (ligne 5), proxy déclaré (ligne 7). §4.101 « la solution la plus simple qui respecte les propriétés de sécurité et l'architecture actuelle ».
- **Option B (détection serveur du transport)** : dans Next 16 route handlers, `req` est un `NextRequest` web-standard qui **n'expose pas** `req.socket`. Le seul endroit où le signal `socket.encrypted` est disponible est le **custom server** Node (`https.createServer({key,cert}, handler)`) — et y injecter un header interne non falsifiable imposerait : (a) de **biffer** tout header entrant portant le même nom pour éviter la confusion, (b) de **restreindre le déploiement** au custom server (ce qui exclurait `next start`), (c) de modifier l'architecture de transport. §4.98 interdit cette voie tant que la provenance du signal n'est pas démontrée **dans la route**. Conséquence : **Option B non applicable ici sans refonte majeure**, non autorisée par §1.7/§1.11/§1.13.
- **Le prompt §4.103 impose** : « Ne pas modifier la logique uniquement pour produire un diff. » → aucun changement.
- **Validation durcie au boot** (§4 Option A 3ᵉ puce) : **non ajoutée**, pour les trois raisons en §4 ci-dessus. Le risque est traité par **documentation + audit matrix** (§5) et par **preuve négative explicite** (§7 ligne 6) ; il n'est pas traité par code.

**Justification de non-modification** : `isSecureRequest()` est déjà le **bon** fail-closed pour les scénarios autorisés ; les lignes 5 et 6 de la matrice sont **prouvées** en vif, et la limite de la ligne 7 est **déjà documentée** dans le code (commentaire Phase 4I §7 en `config.ts::isTrustedProxyEnabled()` ; caveat Phase 4I en `cookies.ts::isSecureRequest()`). Rien à changer.

---

## 7. Preuve HTTPS (Node) et preuve navigateur — clairement séparées

### 7.1 HTTPS réel, client Node à validation stricte — **PROVEN** (re-exécuté)

Mise en œuvre : `scripts/tls-server-4j.mjs` (custom server Next 16, `https.createServer({key,cert}, handle)`, loopback `127.0.0.1:3443`, `dev=true` avec `KELYOS_DEMO_ENABLED=1`) + `scripts/tls-client-4j.mjs` (Node `https.request({ca: rootCA, servername: 'localhost'})`, `rejectUnauthorized` par défaut = **ACTIF**). Certificat `localhost` émis par le **binaire mkcert déjà présent** avec la **CA déjà présente** — sans `-install`, sans changement du magasin système.

| Observation (vraie connexion) | Valeur |
|---|---|
| `socket.getProtocol()` | **`TLSv1.3`** |
| `socket.getCipher().name` | `TLS_AES_256_GCM_SHA384` |
| `socket.authorized` | **`true`** (vérification de chaîne réussie) |
| Issuer pair | `mkcert development CA` |
| Subject pair | `mkcert development certificate` (OU `KELYOS\jerem@Kelyos`) |
| `POST /api/session` (route réelle) | **`200`** |
| `Set-Cookie` (masqué) | `kelyos_session=<REDACTED>; Path=/; Expires=Sun, 25 Oct 2026 19:44:43 GMT; Max-Age=1800; **Secure**; HttpOnly; SameSite=lax` |
| **Contrôle négatif** (même serveur, **sans** `ca`) | erreur **`UNABLE_TO_VERIFY_LEAF_SIGNATURE`** — la validation est **ACTIVE**, jamais désactivée |

Complément contractuel (vraie TLS, config par défaut — sans `KELYOS_COOKIE_SECURE`) : `TLSv1.3` + `authorized=true` observés, **mais** `Set-Cookie` **sans** `Secure`. Confirme que l'app **n'auto-promeut pas** `Secure` depuis le `socket.encrypted` serveur ; l'opérateur doit déclarer explicitement (ligne 6 de la matrice §5).

Le jeton brut n'est consigné nulle part (masqué `<REDACTED>`), ni ici ni dans les logs serveur. Le dossier `.tls-test-4k/` (cert + clé privée) a été **supprimé** après preuve ; la clé **n'a jamais été lue ni écrite** dans un rapport ou un log.

### 7.2 Preuve navigateur (HTTP loopback, Edge / `puppeteer-core`) — **PROVEN**

`scripts/campagne-a-browser.mjs` : `MODE=NOMINAL · CAMPAGNE A (NAVIGATEUR) · PASS=11 FAIL=0`.

Recouvre : mint navigateur via `POST /api/session`, état terminal UI, exécution réellement gouvernée, `HttpOnly` **illisible en JS**, relecture serveur après rafraîchissement, pas de faux succès réseau, refus CSRF, absence de session quand démo désactivée.

### 7.3 Preuve navigateur en HTTPS approuvé (CA dans le magasin système) — **BLOCKED**

Non exécutée. Nécessiterait `mkcert -install`, ce qui **importe la CA dans `Cert:\CurrentUser\Root`** — opération système §1.7/§5 explicite : « Ne pas exécuter `mkcert -install`, ne pas importer de CA et ne pas modifier le magasin de certificats. Si la confiance du navigateur empêche le test, conserver ce sous-test au statut `BLOCKED` et demander une autorisation explicite. Ne pas contourner l'erreur de certificat. » → sous-test `BLOCKED`, **non compté comme réussi** (§7.166).

**La preuve Node (§7.1) et la preuve navigateur (§7.2) restent deux résultats distincts**, comme l'exige §5.127.

---

## 8. Résultats des trois campagnes

### Campagne A — HTTPS & navigateur
- HTTPS réel avec client Node à validation stricte : **PROVEN** (§7.1).
- Parcours gouverné navigateur (HTTP loopback) : **PASS=11/11**.
- Sous-test navigateur-over-HTTPS-approuvé : **BLOCKED** (consentement §13.1 requis).

### Campagne B — Intégration, persistance, frontière réseau
- Cockpit gouverné HTTP+Neon : **PASS=39/39** (attrs, 401 sans cookie, origine 403, isolation inter-tenant 404, révocation ciblée, relecture serveur, pas de fuite).
- Résilience : **PASS=14/14**.
- P1/P2 BFF (`campagne-b.mjs`) : **PASS=27/27**.
- Exécution (`campagne-b-execute.mjs`) : **PASS=23/23**.
- Indisponibilité réelle de Neon : **non provoquée** sur base partagée, reste **`CONTRACT-PROVEN`** (§7.174).
- Frontière proxy (§6.145-158 du prompt) : **BLOCKED** — aucune topologie n'existe, aucune n'a été inventée.

### Campagne C — Sécurité & adversarial (rejouée à froid)
- `campagne-c-security.mjs` : **PASS=23 FAIL=0** (HTTP réel, inclut contrôles `x-forwarded-proto` forgé, `Forwarded:` RFC 7239, valeurs multiples/contradictoires, mint LAN protégé, origine/CSRF, isolation par port IPv4/IPv6, absence de fuite sur erreur de lecture).
- Production (`next start` `NODE_ENV=production` `KELYOS_DEMO_ENABLED=1` forcé, `127.0.0.1:3100`) :
  - `netstat` : **127.0.0.1:3100 uniquement**.
  - `POST /api/session` (plain) → **HTTP/1.1 403 Forbidden**, **aucun `Set-Cookie`**.
  - `POST /api/session` + `x-forwarded-proto: https` forgé → **HTTP/1.1 403 Forbidden**, **aucun `Set-Cookie`**.
  - `GET /api/cockpit/missions` sans cookie → **status=401**.
  - `POST /api/session` via LAN `192.168.56.1:3100` → **code=000 exit=7** (injoignable).
- Bundle client `.next/static/**/*.js` : **CLEAN** (aucun motif `kelyos_session`, `KELYOS_RUNTIME_SECRET` ou `Bearer <hex64>`).

---

## 9. Résultats TypeScript / Vitest / build (exécutés pour 4K)

| Commande | Exit | Résultat |
|---|---|---|
| `node node_modules\typescript\bin\tsc --noEmit` | 0 | aucune erreur |
| `node node_modules\vitest\vitest.mjs run` | 0 | **11 fichiers / 112 tests** (`session.test.ts` = 27) |
| `node node_modules\next\dist\bin\next build` | 0 | compile ; **1 warning préexistant** `src/app/api/dwwm/route.ts` (§1.15, non corrigé) |

---

## 10. État du proxy et preuves de sa frontière

**Topologie proxy réellement définie** : **aucune** (§3.154). Ni caddy, ni nginx, ni `http-proxy`, ni configuration dans le dépôt. Aucun accès HTTPS inversé n'existe, aucun pare-feu ne route quoi que ce soit.

**Par conséquent** : les 8 tests-frontière du prompt §3.168 (client → HTTPS → proxy → app ; accès direct non autorisé ; en-têtes écrasés par le proxy ; falsifications ; cohérence cookies ; erreurs sûres ; défaut sûr sans proxy ; `KELYOS_TRUST_PROXY` insuffisant seul) sont **non exécutables**. **§6.156 est explicite** : « Aucune création ou aucun démarrage de proxy avant autorisation explicite. » → **BLOCKED** ; la caractérisation applicative (ligne 7 §5) **est** en place et re-validée (§8 Campagne C) ; la caractérisation d'infrastructure (ligne 8 §5) reste **BLOCKED**.

**Plan pré-autorisé** (à exécuter **uniquement** si l'opérateur donne §13.2 ; rien n'est lancé en 4K) :

1. Lier l'app Next sur `127.0.0.1:3001` uniquement, sans exposition LAN (pas de `-H 0.0.0.0`) ;
2. Démarrer un reverse proxy TLS local (par exemple un petit serveur Node `http-proxy` en écoute sur `127.0.0.1:8443` ; le binaire/dépendance reste à **autoriser**) ;
3. Configurer le proxy pour **supprimer** tout `x-forwarded-proto` / `Forwarded` entrant **puis** les **réécrire** avec la valeur issue de la configuration serveur du proxy (`https` sur son frontend TLS) ;
4. Exposer au client uniquement `https://localhost:8443` ; le proxy **ne** transmet **pas** l'adresse directe de l'app ;
5. Tenter un accès direct à `127.0.0.1:3001` avec `x-forwarded-proto: https` forgé : doit rester `Secure` absent (proxy non déclaré au niveau infra) OU, si l'opérateur active `KELYOS_TRUST_PROXY=1`, **le proxy** doit apparaître comme seule source des en-têtes ;
6. Vérifier la cohérence : même valeur de cookie `Secure` à travers les 5 variantes d'en-têtes falsifiés côté client.

Tant que ce plan n'est pas **explicitement autorisé et exécuté**, l'Objectif frontière proxy reste `BLOCKED` ; **le code ne peut pas, à lui seul, distinguer un vrai proxy d'un client direct** (§3.181, §3.191).

---

## 11. Matrice des preuves

| Capacité | Environnement | Méthode | Statut |
|---|---|---|---|
| Vraie négociation TLS 1.3 + cipher réel | custom HTTPS server local | `socket.getProtocol()` / `getCipher()` | **PROVEN** |
| Validation du certificat active (non désactivée) | idem | `socket.authorized=true` + contrôle négatif `UNABLE_TO_VERIFY_LEAF_SIGNATURE` | **PROVEN** |
| `Secure` sur vraie HTTPS (route réelle) | idem, `KELYOS_COOKIE_SECURE=1` | observation `Set-Cookie` | **PROVEN** |
| Sur vraie TLS sans flag → pas de `Secure` (défaut) | idem, sans flag | observation `Set-Cookie` | **PROVEN** (documente §4.203) |
| Cookie attrs `HttpOnly` / `SameSite=Lax` / `Path=/` + durée bornée | navigateur HTTP + HTTPS réel | campagnes A + §7.1 | **PROVEN** |
| Défaut n'ajoute pas `Secure` sur headers client forgés (mode défaut) | dev HTTP réel | campagne C | **PROVEN** |
| `KELYOS_TRUST_PROXY=1` honorant un header forgé en accès direct (flag non suffisant seul) | dev HTTP réel | campagne C + unit `session.test.ts` 4I | **PROVEN** (caractérisation) |
| Frontière proxy réelle (app exclusive + proxy écrasant) | — | — | **BLOCKED** (topologie §10) |
| Cockpit dans navigateur HTTPS approuvé (CA en magasin système) | — | — | **BLOCKED** (consentement `mkcert -install` requis) |
| Session insérée avant émission ; pas de cookie si refus | Neon dev | campagne B cockpit | **PROVEN** |
| Expiration + révocation ciblée ; session #2 valide | Neon dev | campagne B (cockpit + resilience) | **PROVEN** |
| Isolation inter-tenant (404) | Neon dev | campagne B cockpit + C | **PROVEN** |
| Refus démo prod (403, sans cookie) même flag forcé | prod réel `next start` | curl vif | **PROVEN** |
| Binding `127.0.0.1` ; LAN injoignable | netstat + curl vif | prod + dev | **PROVEN** |
| Aucun secret/jeton dans JSON/bundle | prod build + scan grep `.next/static/**/*.js` | motif `kelyos_session` / `KELYOS_RUNTIME_SECRET` / bearer hex | **PROVEN** |
| Indisponibilité magasin → 503 fail-closed | unit (mock) | vitest | **CONTRACT-PROVEN** |
| exactly-once / reprise transactionnelle | — | — | **NOT_PROVEN** (hors périmètre) |
| Authentification réelle | — | — | **BLOCKED** (hors périmètre) |

---

## 12. Risques résiduels

- **`Secure` non auto-promu sur vraie TLS.** Une erreur d'oubli de `KELYOS_COOKIE_SECURE` sur un déploiement HTTPS direct réel produirait un cookie **non** `Secure` sur une connexion chiffrée. Atténuation : la documentation de déploiement doit rendre cette variable **obligatoire** pour HTTPS direct ; le refus d'ajouter une validation boot est justifié §4/§6.
- **`KELYOS_TRUST_PROXY=1` n'est pas une frontière.** Utilisé sans l'infrastructure correspondante (app joignable autrement que via le proxy), il permet à un client direct de faire émettre `Secure` (et donc **uniquement** d'ajouter l'attribut, jamais de le retirer à du vrai TLS : sens *fail-safe*). Documenté dans le code (4I, §7) ; re-observé en 4K.
- **Frontière proxy non prouvée.** §10 ; sans proxy réel autorisé, les 8 tests §3.168 ne peuvent pas être exécutés.
- **Confiance système navigateur non établie.** La CA mkcert locale n'est pas dans `Cert:\CurrentUser\Root`. Les preuves HTTP-over-TLS via client Node à validation stricte sont complètes, mais **rien ne prouve** le comportement d'un navigateur réel sur ce certificat auto-signé-approuvé. §7.3 `BLOCKED`.
- **Base Neon partagée.** Toute panne simulée reste `CONTRACT-PROVEN` (§8 Campagne B ; §7.174).
- **exactly-once / reprise transactionnelle** : hors périmètre (`NOT_PROVEN`).
- **Authentification réelle** : hors périmètre.

---

## 13. Décisions et autorisations encore nécessaires (§12 du prompt — STOP sans exécution)

Pour élever les deux points restants, les opérations **système** suivantes nécessitent un **consentement explicite**. **Aucune n'a été exécutée** en 4K ; je **m'arrête avant** :

1. **Confiance navigateur (Cockpit HTTPS en navigateur).** Autoriser **`mkcert -install`** (binaire **déjà présent**, CA **déjà générée**) :
   - **Effet** : importe `rootCA.pem` dans **`Cert:\CurrentUser\Root`** de Windows ; les navigateurs du **courant utilisateur** font alors confiance à `https://localhost` sans avertissement. **Réversible** via `mkcert -uninstall`.
   - **Portée** : CurrentUser uniquement (pas `LocalMachine`) ; ne touche **ni pare-feu** **ni** configuration réseau globale. **Preuve débloquée** : campagne A browser-over-HTTPS (attributs + parcours gouverné sur TLS réelle en navigateur).
   - **Statut actuel** : la preuve HTTPS par client Node à validation stricte est **PROVEN** (§7.1) ; le `-install` n'ajouterait **que** le volet navigateur.
2. **Frontière proxy réelle.** Autoriser la **mise en place et le démarrage d'un reverse proxy TLS local** (par exemple un petit serveur Node `http-proxy`, ce qui implique d'**ajouter** la dépendance si elle est absente — à confirmer) **et** valider le **plan de topologie** §10 (app liée loopback uniquement, proxy écrasant les en-têtes de transfert, aucune exposition LAN). Permet d'exécuter les 8 tests §3.168.
   - **Effet** : nouveau processus réseau local ; pas de changement pare-feu/OS prévu. **Preuve débloquée** : frontière proxy `BLOCKED → PROVEN`.

Sans l'une de ces autorisations, les statuts demeurent `BLOCKED`. §11.241-243 : le verdict global **reste** `PARTIELLE` tant que le proxy et la confiance navigateur ne sont pas autorisés/prouvés.

---

## 14. Liste exacte des fichiers modifiés (et justification)

**Aucun fichier suivi n'est modifié en 4K.**
- `src/lib/kernel/config.ts`, `src/lib/kernel/cookies.ts`, `src/lib/kernel/session.ts`, `src/app/api/session/route.ts` : **inchangés** par rapport à la fin 4J (décision §4/§6 : Option A, aucune modification de logique pour produire un diff).
- `src/lib/kernel/session.test.ts` : **inchangé** (les 27 tests couvrent déjà la matrice §5 pertinente, y compris le cas CONTRACT-PROVEN 4I sur la non-suffisance du drapeau proxy).
- `KELYOS_AUTH_DESIGN.md` : **inchangé** — la décision de transport n'a pas évolué ; §8.336 du prompt 4J/§10 du prompt 4K : ne l'actualiser **que** si une décision technique réelle change son contenu, ce qui n'est pas le cas ici.
- `package.json` / lockfile : **inchangés** (aucune dépendance ajoutée).
- `tsconfig.json` : **non touched** par le `next dev` de cette phase (vérifié via `git status`).

**Fichiers non suivis ajoutés en 4K** :
- `KELYOS_PHASE_4J.md` (déjà créé en 4J ; inchangé) ;
- `KELYOS_PHASE_4K.md` : **ce rapport** (nouveau).

**Scripts réutilisés (non suivis, préexistants, inchangés)** :
- `scripts/tls-server-4j.mjs` (custom HTTPS server Next 16), `scripts/tls-client-4j.mjs` (client Node à validation stricte) — **conservés** (§9.210) car éprouvés et sans secret ;
- `scripts/campagne-a-browser.mjs`, `scripts/campagne-b-cockpit.mjs`, `scripts/campagne-b-resilience.mjs`, `scripts/campagne-b.mjs`, `scripts/campagne-b-execute.mjs`, `scripts/campagne-c-security.mjs`, `scripts/seed-kernel.ts` — **conservés** et rejoués.

**Artephémère créé et supprimé pendant 4K** :
- `.tls-test-4k/localhost.pem`, `.tls-test-4k/localhost-key.pem` — émis via le **binaire mkcert déjà présent** (aucun `-install`, aucune modification du magasin) ; **supprimés** après la preuve TLS ; clé privée **jamais** lue ni consignée.

---

## 15. Verdict et conditions de sortie de phase

**Verdict : PARTIELLE.**

- **Acquis re-valider à froid** : contrat de transport audité cas par cas (§5), preuve HTTPS réelle avec validation active **re-produite** (§7.1), complément HTTPS-sans-`Secure` **re-observé** (§7.1 / ligne 6 matrice), parcours navigateur HTTP **11/11** (§7.2), cockpit/résilience/P1-P2/exécution **103/103** (§8-B), sécurité HTTP **23/23** et refus production + binding LAN + bundle **CLEAN** (§8-C). `tsc` 0, Vitest **112**, build 0 (warning préexistant non corrigé). **Aucune régression** des garanties 4F→4J.
- **Restant `BLOCKED`** : **frontière proxy réelle** (topologie non autorisée, §10/§13.2), **cockpit dans navigateur HTTPS approuvé** (nécessite `mkcert -install`, §7.3/§13.1).
- **Restant `NOT_PROVEN` / hors périmètre** : panne réelle Neon (`CONTRACT-PROVEN` seulement), exactly-once, authentification réelle.

**Conditions de sortie** (§11.241-243) : le prompt autorise `VALIDÉE` **uniquement** si les objectifs inclus dans le périmètre autorisé sont réellement démontrés. Le périmètre autorisé par les §1.7/§1.10/§5.125/§6.156 de 4K **exclut** les opérations système (`mkcert -install`, proxy, pare-feu). Les preuves disponibles dans ce périmètre sont **toutes PROVEN** ; les preuves hors périmètre restent explicitement `BLOCKED` et **ne sont pas** silencieusement comptées comme réussies (§7.166). Le verdict est donc **`PARTIELLE`**, pas `VALIDÉE`.

**KELYOS n'est pas** déclaré prêt pour un déploiement Internet sécurisé : les préconditions de frontière proxy et de transport explicite ne sont pas toutes démontrées dans cet environnement (§11.245).

---

**Arrêt impératif après 4K** (§12.247-258) : aucun `-install`, aucun téléchargement, aucune installation de CA ou de proxy, aucune dépendance ajoutée, aucun changement pare-feu ou de configuration réseau, aucune authentification réelle, aucun commit, push, déploiement, reset ou nettoyage. Si l'étape suivante exige l'une de ces opérations, une **décision explicite** est requise (§13) avant toute exécution.

**Prochaine action recommandée** (sans l'exécuter) : décider §13.1 (`mkcert -install` CurrentUser, pour clore le volet navigateur de la preuve HTTPS) **et/ou** autoriser §13.2 (topologie proxy) pour élever l'Objectif frontière. Sinon, rester à `PARTIELLE` sans déclarer KELYOS prêt pour Internet.
