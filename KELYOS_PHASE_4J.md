# KELYOS — PHASE 4J · Rapport final

**Objet :** Preuve HTTPS réelle, frontière de confiance proxy et durcissement du contrat de transport (continuité stricte 4F→4I).
**Rôle :** Lead Security Engineer / architecte backend Next.js / validation technique.
**Date de clôture :** 25 octobre 2026.
Ne remplace ni n'écrase `KELYOS_PHASE_4F/4G/4H/4I.md`.

---

## 1. Résumé exécutif et verdict

**Verdict : PARTIELLE — progrès réel : l'Objectif B (`Secure` sur vraie HTTPS) passe de `BLOCKED` (4I) à `PROVEN` ; l'Objectif C (frontière de confiance du reverse proxy) reste `BLOCKED` faute de topologie autorisée.**

La phase 4I avait déclaré qu'« aucun moyen TLS autorisé n'existe ». L'inspection 4J (§33 : ne pas tenir un rapport antérieur pour preuve de l'état actuel) a **révisé ce point** : un moyen **déjà présent** existe — un binaire `mkcert` v1.4.4 **et une autorité locale (rootCA) déjà dans le CAROOT**, **mais non installée dans le magasin de confiance système**. Exploitant ce moyen **sans rien télécharger, sans `mkcert -install`, sans modifier le magasin système, et en gardant la validation des certificats ACTIVE**, la phase a établi une **preuve TLS réelle** du cookie `Secure` sur une **vraie négociation TLS 1.3** servant la **vraie** route `/api/session` de Next.js.

- **Objectif B — PROVEN** : handshake réel `TLSv1.3 / TLS_AES_256_GCM_SHA384`, `socket.authorized = true` (vérification de chaîne contre la CA connue), route réelle appelée, `Set-Cookie` réellement observé contenant **`Secure`**, avec contrôle négative prouvant que la validation n'est **pas** désactivée.
- **Objectif C — BLOCKED** : aucune topologie proxy n'existe dans le dépôt/lenvironnement ; aucun proxy n'a été inventé ni démarré (§3.156/§3.193). La limite caractérisée en 4I (`KELYOS_TRUST_PROXY=1` non suffisant seul) est **re-confirmée** et maintenue.
- **Durcissement (§4)** : **aucun changement de logique** — `isSecureRequest()` (4H) est déjà le bon fail-closed ; §4.211 dit ne pas le réécrire sans nécessité. La preuve a **confirmé** le comportement attendu sur vraie TLS (§6 : le `Secure` n'est émis que si l'opérateur déclare le mode HTTPS direct).
- **Préservation (§5)** : toutes les garanties 4F→4I re-validées à froid (campagnes A navigateur 11, B cockpit 39, C sécurité 23, refus prod, binding `127.0.0.1`, bundle clean, tsc/vitest/build).

Le verdict n'est pas élevé à `VALIDÉE` : un objectif phare (frontière proxy réelle) demeure `BLOCKED` et n'est **pas** silencieusement exclu (§9.356) — il est nommément déclaré avec ses prérequis (§14).

---

## 2. État Git avant/après (aucun commit)

| Élément | Avant | Après |
|---|---|---|
| Branche | `main` | `main` |
| HEAD | `c200b43` | `c200b43` |
| Commits totaux | 23 | 23 (**0 ajouté**) |
| Commit / push / déploiement / reset / nettoyage | — | **Aucun** (§0.3) |
| `.env.local` | sans drapeaux de transport | **inchangé** (défaut fail-closed) |

Churn `tsconfig.json` auto-infligé par `next dev` **annulé** (`git checkout --`). Fichiers ajoutés par la phase (non suivis, sans secret) : `scripts/tls-server-4j.mjs`, `scripts/tls-client-4j.mjs` (harnais de preuve réutilisable), `KELYOS_PHASE_4J.md`. Matériel éphémère **supprimé** après preuve : dossier `.tls-test-4j/` (cert + clé privée locale) — la clé **n'a jamais été lue ni consignée**.

---

## 3. État de l'infrastructure et outils réellement disponibles

| Ressourve | Constat | Conséquence |
|---|---|---|
| `openssl` sur `PATH` | **absent** | pas de mint CLI direct |
| `selfsigned` / `node-forge` / `peman` / `@root` | **absents** de `node_modules` | pas de dépendance de fabrication de cert |
| Certificats dans le dépôt | **aucun** | rien de pré-positionné à committer |
| `mkcert` binaire v1.4.4 | **présent** (caché dans `%LOCALAPPDATA%\mkcert`, non sur `PATH`) | outil TLS **déjà installé** = moyen existant |
| CA locale (`rootCA.pem` + `rootCA-key.pem`) | **présente** dans le CAROOT | chaîne de test préexistante |
| CA **dans le magasin système** | **NON** (CurrentUser/Root & LocalMachine/Root : aucun émetteur mkcert) | la confiance système exigerait `mkcert -install` → **hors autorisation** (§0.7/§43) |
| Topologie reverse proxy (caddy/nginx/proxy Node/config) | **aucune** dans le dépôt/environ | Objectif C non démontrable sans en créer une → **BLOCKED** |

Aucun téléchargement, aucune installation, aucune modification de magasin système, aucun changement pare-feu réseau n'a été effectué (§0.6/§0.7/§0.10).

---

## 4. Résultat du préflight TLS (§2)

Le préflight a conclu qu'un **moyen existant** permettait une preuve TLS **avec validation activée**, sans opération système non autorisée :

1. Émettre une feuille `localhost` signée par la **CA déjà présente** via le **binaire déjà présent** (`mkcert … localhost 127.0.0.1 ::1`) — **sans** `-install`. Résultat : `localhost.pem` + `localhost-key.pem` (CA-signés, valides jusqu'en 2029). ni auto-signé « artisanal », ni CA réimplémentée.
2. Servir la **vraie app Next.js** en HTTPS via l'**API documentée** du custom server Next 16 (`node_modules/next/dist/docs/01-app/02-guides/custom-server.md`) : `next({dev})` → `https.createServer({key,cert}, handle)`. Terminaison TLS **directe par l'app** (scénario B) — **pas** un reverse proxy.
3. Client : **Node** (pile TLS BoringSSL, pas Schannel) avec option `ca = rootCA` → **validation stricte active** (contrôle négative en §6).

Le choix d'`https.createServer` direct (plutôt que `next dev --experimental-https`) est délibéré : la voie Next intégrée **exécute `mkcert -install`**, ce qui **installe la CA dans le magasin système** — opération interdite sans autorisation (§43). La voie retenue n'y touche jamais.

---

## 5. Modifications de code et justification

- **Aucune modification de logique applicative.** `config.ts` / `cookies.ts` / `session.ts` / les routes restent **identiques à la fin 4I**. §4.211 : pas de réécriture d'`isSecureRequest()` sans correction nécessaire ; la preuve (§6) confirme que sa sémantique est correcte sur vraie TLS.
- **Ajouts de preuve (non suivis, sans secret)** : `scripts/tls-server-4j.mjs` (serveur HTTPS ephemeral), `scripts/tls-client-4j.mjs` (client à validation). Conservés pour re-productibilité ; **ne** contiennent **ni** secret **ni** clé **ni** jeton.

Le contrat de transport validé : mode par défaut = confiance **aucune** dans les en-têtes client (re-prouvé §7) ; HTTPS direct = `Secure` **uniquement** si l'opérateur déclare `KELYOS_COOKIE_SECURE` **et** que la terminaison TLS est réelle (**prouvé en vif §6**) ; mode proxy = **non activable de façon sûre sans frontière réseau** (**BLOCKED §7-C**).

---

## 6. Preuve TLS réelle + observation du cookie sur HTTPS réel — **PROVEN**

Environnement : `next@16.2.6` custom server HTTPS, `dev=true` (donc `demoEnabled` actif), `KELYOS_DEMO_ENABLED=1`, `KELYOS_COOKIE_SECURE=1`, écoute `127.0.0.1:3443`. Client Node `https` avec `ca=rootCA` (`rejectUnauthorized` par défaut = ACTIF).

| Observation (vraie connexion) | Valeur | Preuve apportée |
|---|---|---|
| `socket.getProtocol()` | **`TLSv1.3`** | véritable négociation TLS (§2.1) |
| `socket.getCipher().name` | `TLS_AES_256_GCM_SHA384` | suite TLS réelle |
| `socket.authorized` | **`true`** | certificat **validé** contre la CA (§2.2) |
| Issuer pair | `mkcert development CA` | vérification de chaîne, pas d'aveuglement |
| `POST /api/session` (route réelle) | **`200`** | parcours réel, non mock (§2.3) |
| `Set-Cookie` (masqué) | `kelyos_session=<REDACTED>; Path=/; Max-Age=1800; **Secure**; HttpOnly; SameSite=lax` | `Secure` réellement émis sur HTTPS + attributs conformes (§2.5/§2.6) |
| **Contrôle négative** (même serveur, **sans** `ca`) | erreur **`UNABLE_TO_VERIFY_LEAF_SIGNATURE`** | la validation est **ACTIVE**, jamais désactivée (§0.8/§2.2) |

**Complément contractuel (vraie TLS, config par défaut)** : en relançant le **même** serveur HTTPS **sans** `KELYOS_COOKIE_SECURE`, la connexion TLSv1.3 validée émet un cookie **sans** `Secure`. Conclusion honnête : le design **n'auto-promeut** pas `Secure` depuis le `socket.encrypted` serveur ; il exige la **déclaration explicite** de l'opérateur — conformément à §4.203 (« configuré explicitement »). Noté en limite (§13), **pas** corrigé (§4.211).

Le jeton brut n'est consigné nulle part (masqué `<REDACTED>`), ni ici ni dans les logs.

---

## 7. Résultats des trois campagnes

### Campagne A — HTTPS réel & navigateur
- **HTTPS réel (client HTTP à validation) : PROVEN** (§6) — TLS1.3 + `Secure` + validation active + contrôle négative.
- **Parcours gouverné navigateur (HTTP loopback) : PASS=11/11** (`campagne-a-browser.mjs`, Edge/`puppeteer-core`, dépendance déjà présente) — mint navigateur, état terminal, résultat réel gouverné, `HttpOnly` illisible en JS, relecture serveur après rafraîchissement, pas de faux succès réseau.
- **Sous-test explicitement `BLOCKED` (non compté comme réussi)** : chargement du cockpit dans un **vrai navigateur en HTTPS approuvé**. Cela nécessiterait que la CA mkcert soit dans le **magasin système** (`mkcert -install`) → opération non autorisée (§43). La preuve browser-over-HTTPS reste donc `BLOCKED` ; seule la preuve par client HTTP validé (§6) est `PROVEN`.

### Campagne B — Reverse proxy & frontière réseau
- **`BLOCKED`** : aucune topologie proxy réelle/autorisée n'existe. Aucun proxy fictif n'a été créé (§6.270/§3.156).
- **Re-confirmation applicative (trajet HTTP réel, sans proxy)** : en mode par défaut, les en-têtes forgés (`x-forwarded-proto`, `Forwarded` RFC 7239, valeurs multiples/contradictoires) **ne** promeuvent **pas** `Secure` (23/23 campagne C). En `KELYOS_TRUST_PROXY=1` avec accès direct, un client forge `x-forwarded-proto` → `Secure` ajouté (sens *fail-safe*, pas de dégrade) : le drapeau **n'est pas une frontière** — caractérisation 4I **maintenue**.
- Les 8 tests de frontière réseau §3.168 sont **non exécutables** sans proxy réel → `BLOCKED`.

### Campagne C — Sécurité & non-régression (rejouée à froid)
| Suite | Résultat |
|---|---|
| `campagne-c-security.mjs` (HTTP réel, inclut contrôle `Forwarded:`) | **PASS=23 FAIL=0** |
| `campagne-b-cockpit.mjs` (HTTP + Neon : attrs, 401, origine 403, isolation 404, revoke ciblée, relecture serveur, pas de fuite) | **PASS=39 FAIL=0** |
| Production (`next start`, `NODE_ENV=production`, `KELYOS_DEMO_ENABLED=1` forcé, `127.0.0.1:3100`) | `POST /api/session` → **403, aucun Set-Cookie** ; en-tête forgé → même 403 ; cockpit → **401** ; LAN `192.168.56.1` → **code=000 exit=7** ; `netstat` = **127.0.0.1:3100 uniquement** |
| Bundle client `.next/static/**/*.js` | **CLEAN** |

---

## 8. Résultats TypeScript / Vitest / build (ré-exécutés pour 4J)

| Commande | Exit | Résultat |
|---|---|---|
| `node node_modules\typescript\bin\tsc --noEmit` | 0 | aucune erreur |
| `node node_modules\vitest\vitest.mjs run` | 0 | **11 fichiers / 112 tests** (`session.test.ts`=27) |
| `node node_modules\next\dist\bin\next build` | 0 | compile ; **1 warning préexistant** `api/dwwm` (§0.15 : **non corrigé**) |

---

## 9. Matrice des preuves (environnement + méthode + statut)

| Capacité | Environnement | Méthode | Statut |
|---|---|---|---|
| **Vraie négociation TLS** (TLSv1.3, cipher réel) | custom HTTPS server local | client Node `socket.getProtocol/getCipher` | **PROVEN** |
| **Validation du certificat ACTIVE** (non désactivée) | idem | `socket.authorized=true` + contrôle négative `UNABLE_TO_VERIFY_LEAF_SIGNATURE` | **PROVEN** |
| **`Secure` sur vraie HTTPS** (route réelle) | idem, `KELYOS_COOKIE_SECURE=1` | observation `Set-Cookie` réelle | **PROVEN** |
| Cookie attrs `HttpOnly/SameSite=Lax/Path=/` + durée bornée | navigateur réel + HTTPS réel | campagnes A + §6 | **PROVEN** |
| Défaut n'auto-promeut pas `Secure` même sur vraie TLS (config explicite requise) | custom HTTPS, sans flag | observation | **PROVEN** (documente §4.203) |
| En-têtes transférés forgés ignorés (mode par défaut) | dev HTTP réel | campagne C | **PROVEN** |
| `KELYOS_TRUST_PROXY=1` non suffisant seul (spoof direct → Secure ajouté, fail-safe) | dev HTTP réel | campagne C (4I, re-confirmé) | **PROVEN** (caractérisation) |
| **Frontière proxy réelle** (app non-directement-joignable + proxy écrasant les en-têtes) | — | — | **BLOCKED** (aucune topologie autorisée) |
| **Cockpit dans navigateur en HTTPS approuvé** (CA dans magasin système) | — | — | **BLOCKED** (exigerait `mkcert -install` = consentement) |
| Session insérée avant émission ; pas de cookie si refus | Neon dev | campagne B cockpit | **PROVEN** |
| Expiration + révocation ciblée ; session #2 valide | Neon dev | campagne B (4I) | **PROVEN** |
| Isolation inter-tenant (404) | Neon dev | cockpit 39/C | **PROVEN** |
| Refus démo prod (403, sans cookie) même flag forcé | prod réel `next start` | curl | **PROVEN** |
| Binding `127.0.0.1` ; LAN injoignable | netstat + curl | réel | **PROVEN** |
| Aucun secret/jeton dans JSON/bundle | prod build + scan | grep | **PROVEN** |
| Indisponibilité magasin → 503 fail-closed | unit (mock) | vitest | **CONTRACT-PROVEN** |
| exactly-once / reprise transactionnelle | — | — | **NOT_PROVEN** (hors périmètre) |
| Authentification réelle | — | — **BLOCKED** (hors périmètre) |

---

## 10. Limites et risques résiduels

- **Frontière proxy = `BLOCKED`.** Correcte **uniquement** derrière une infra qui (1) rend l'app joignable **exclusivement** via le proxy et (2) fait **écraser** par le proxy `X-Forwarded-Proto`/`Forwarded`. Cette infra n'existe pas ici ; le code ne peut pas, à lui seul, distinguer proxy vs client direct (§3.191 : ne pas fonder la vérification sur `Host`/`Origin`/`XFP`). Documenté en risque dans le code (4I, §7).
- **`Secure` non auto-promu sur vraie TLS.** Une erreur d'oubli de `KELYOS_COOKIE_SECURE` sur un déploiement HTTPS réel donnerait un cookie **non** `Secure` sur une connexion chiffrée. Atténuation possible (à décider) : honorer `socket.encrypted` (signal serveur, non contrôlable par le client) en plus du drapeau — **non implémenté** ici (§4.203 privilégie l'explicite ; §4.211 évite une réécriture sans nécessité).
- **Confiance système navigateur = `BLOCKED`** (nécessite `mkcert -install`).
- **Base Neon partagée** : panne réelle non provoquée → magasin indispo = `CONTRACT-PROVEN`.

---

## 11. Autorisations / décisions manquantes (demande de consentement précise — §10)

Pour élever les deux points restants, les opérations **système** suivantes nécessitent un **consentement explicite**. **Aucune n'a été exécutée** ; je **m'arrête avant** de les lancer :

1. **Élever la confiance navigateur (Cockpit HTTPS en navigateur).** Autoriser **`mkcert -install`** (binaire **déjà présent**, CA **déjà générée**) :
   - **Effet** : importe `rootCA.pem` dans le magasin **`Cert:\CurrentUser\Root`** de Windows ; les navigateurs/clients du **courant utilisateur** feront alors confiance à `https://localhost` sans avertissement. **Réversible** via `mkcert -uninstall`.
   - **Portée** : courant utilisateur uniquement (pas `LocalMachine`) ; ne touche ni pare-feu ni réseau global. **Preuve débloquée** : campagne A browser-over-HTTPS (attributs + parcours gouverné sur TLS réelle).
   - **Statut actuel** : la preuve TLS est déjà **PROVEN** via client Node à validation stricte (§6) ; le `-install` n'ajouterait que le volet navigateur.
2. **Valider la frontière proxy (Objectif C).** Autoriser la **mise en place et le démarrage d'un reverse proxy TLS local** (ex. un proxy Node `http-proxy` ou un binaire dédié) **et** une **décision de topologie** : app liée sur `127.0.0.1`/UDS **inaccessible directement**, proxy en écoute sur `localhost`+TLS, **écrasant** `X-Forwarded-Proto`/`Forwarded` entrants. Permettrait d'exécuter les 8 tests §3.168 et la tentative d'accès direct contournant le proxy.
   - **Effet** : nouveau processus réseau local ; aucune modification pare-feu/OS prévue. **Preuve débloquée** : frontière proxy `BLOCKED → PROVEN`.

Sans l'une de ces autorisations, les statuts demeurent respectivement `BLOCKED`.

---

## 12. Écarts avec les phases antérieures

1. **4I affirmait « aucun moyen TLS autorisé ».** **4J révise** : un moyen **existe** (mkcert binaire + CA préexistants). En l'exploitant **sans** toucher au magasin système et **sans** désactiver la validation, l'Objectif B est passé `BLOCKED` → **`PROVEN`**. La révision illustre §33 (« ne pas tenir le rapport antérieur pour preuve de l'état actuel »).
2. **Aucun changement de logique** n'était nécessaire : la décision 4H/4I s'est révélée correcte sur vraie TLS (preuve §6 + complément §6).
3. Vitest **112** (inchangé vs 4I) ; campagnes re-exécutées à froid (non recopiées).

---

## 13. Recommandation pour l'étape suivante (sans l'implémenter)

1. Obtenir le **consentement** §11.1 (`mkcert -install` en CurrentUser) pour clore le volet **navigateur** de la preuve HTTPS.
2. Décider/armer la **topologie proxy** §11.2 pour élever l'Objectif C.
3. Option de durcissement à arbitrer : honorer `socket.encrypted` (signal serveur) comme promoteur de `Secure` en sus du drapeau explicite, si l'on veut éviter l'oubli de config sur HTTPS réel.
4. Ne **pas** déclarer KELYOS prêt pour un déploiement Internet sécurisé tant que la frontière proxy (C) et la confiance navigateur ne sont pas démontrées (§10.372).

**Arrêt impératif après 4J** (§10.360) : aucune authentification réelle, aucun `-install`, aucun téléchargement, aucune installation de CA/proxy, aucun changement réseau global ne sont engagés.

**Verdict final : PARTIELLE.** Objectif B `PROVEN` (vraie TLS1.3, validation active, `Secure` émis sur la route réelle) via des moyens préexistants et non destructifs ; Objectif C `BLOCKED` (aucune topologie proxy autorisée) ; navigateur-en-HTTPS-approuvé `BLOCKED` (consentement §11.1 requis) ; garanties 4F→4I intégralement re-validées ; aucun commit, aucune fuite de secret.
