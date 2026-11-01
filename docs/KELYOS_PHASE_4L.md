# KELYOS — PHASE 4L · Rapport

**Objet :** Clôture des preuves HTTPS navigateur et frontière de confiance reverse proxy (continuité stricte 4F→4K).
**Rôle :** Lead Security Engineer / architecte backend Next.js / validation technique.
**Date :** 26 octobre 2026.
Ne remplace ni n'écrase `KELYOS_PHASE_4F/4G/4H/4I/4J/4K.md`.

---

## 1. Résumé exécutif et verdict

**Verdict : PARTIELLE.**

Les deux blocages de sécurité restants **dépendent d'autorisations non accordées** à cette phase. Conformément aux règles non négociables (§1.9, §1.12, §1.14 ; §5, §6, §13 du prompt), aucune opération système (import de CA, création/démarrage d'un proxy, ajout de dépendance) n'a été effectuée. En conséquence :

- **Parcours cockpit dans un navigateur HTTPS approuvé → `BLOCKED`** (nécessite l'**Autorisation A** : `mkcert -install` dans `CurrentUser\Root`).
- **Frontière de confiance du reverse proxy réel → `BLOCKED`** (nécessite l'**Autorisation B** : topologie proxy locale + éventuelle dépendance).

Tout le reste du périmètre autorisé a été **ré-exécuté à froid cette phase** (aucun résultat antérieur recopié comme neuf) sans régression :

- Contrat de transport audité : **inchangé** par rapport à 4K (Option A, cascade fail-closed) — aucune vulnérabilité nouvelle caractérisée.
- **Preuve HTTPS réelle (client Node, validation ON) rejouée** : `TLSv1.3`, `authorized=true`, `Set-Cookie … Secure; HttpOnly; SameSite=lax` avec `KELYOS_COOKIE_SECURE=1` ; contrôle négatif `UNABLE_TO_VERIFY_LEAF_SIGNATURE` ; **complément** rejoué (vraie TLS **sans** flag → cookie **sans** `Secure`).
- Campagne A navigateur (HTTP loopback, Edge réel) : **PASS=11 / FAIL=0**.
- Campagne B cockpit (HTTP + Neon réel) : **PASS=36 / FAIL=3** (les 3 échecs = assertions d'**isolation inter-tenant** exigeant un second tenant pré-alimenté, non provisionné ici — voir §9).
- Campagne C sécurité (HTTP réel) : **PASS=21 / FAIL=0** (2 contrôles inter-tenant facultatifs ignorés, faute d'env).
- Transversal : `tsc --noEmit` **0** ; Vitest **11 fichiers / 112 tests / 0** ; `next build` **0** (1 warning préexistant edge runtime `api/dwwm`) ; bundle client **CLEAN**.

**Aucun** élément déterminant n'est masqué ; aucune preuve bloquée n'est présentée comme acquise ; aucune frontière simulée n'est présentée comme une frontière réseau. KELYOS **n'est pas** déclaré prêt pour un déploiement Internet sécurisé.

---

## 2. État Git avant / après (aucun commit)

| Élément | Avant | Après |
|---|---|---|
| Branche | `main` | `main` |
| HEAD | `c200b43f98c19121ecfb3d0d87b22700b5aba8f7` | **identique** |
| Retards vs origin | ahead 6 | ahead 6 (**0 ajouté**) |
| Fichiers suivis modifiés/supprimés | 54 | **54 (inchangé)** |
| commit / push / reset / restore / checkout / nettoyage | — | **Aucun** (§1.5, §1.6) |
| `tsconfig.json` | propre | **propre** (non touché) |
| Stash | vide | vide |

Tout le travail préexistant (suivi et non suivi) est **préservé**. Nouvel unique artefact de cette phase : `KELYOS_PHASE_4L.md` (non suivi). Matériel éphémère créé puis **supprimé** : dossier `.tls-test-4l/` (certificat + clé localhost émis par le **binaire mkcert déjà présent**, via la **CA déjà présente**, **sans** `-install`) — la **clé privée n'a jamais été lue ni consignée**.

---

## 3. Matrice de préflight (État réel vérifié cette phase)

`Objectif | Ressource | Disponibilité constatée | Effet secondaire | Autorisation | Statut`

| Objectif | Ressource nécessaire | Disponibilité | Effet secondaire éventuel | Autorisation requise | Statut |
|---|---|---|---|---|---|
| Preuve TLS Node | `scripts/tls-server-4j.mjs`, `scripts/tls-client-4j.mjs` | **présents**, contenus conformes | serveur éphémère `127.0.0.1:3443` | non | prêt |
| Émission cert test | binaire mkcert | **présent** (`%LOCALAPPDATA%\mkcert\mkcert-v1.4.4-windows-amd64.exe`) | écriture cert+clé dans dossier temp | non (pas `-install`) | utilisé puis nettoyé |
| CA de test | `rootCA.pem` (+ `rootCA-key.pem`) | **présente** dans CAROOT ; CA valide jusqu'au **25/10/2036**, sujet `mkcert … KELYOS\jerem@Kelyos` | — | non | réutilisée |
| Confiance navigateur HTTPS | CA dans `Cert:\CurrentUser\Root` | **ABSENTE** | import CA système, reversible `mkcert -uninstall` | **OUI (Aut. A)** | **BLOCKED** |
| Navigateur réel | Edge `C:\Program Files (x86)\...\msedge.exe` | **présent** | headless | non | utilisé |
| Proxy inverse TLS | aucun (dépôt/environ) | **ABSENT** | nouveau process réseau | **OUI (Aut. B)** | **BLOCKED** |
| Dépendance proxy | `http-proxy` / `http-proxy-middleware` | **ABSENTS** de `node_modules` | ajout dépendance | **OUI (Aut. B)** | non installée |
| Serveur applicatif | `next dev -H 127.0.0.1` | **fonctionnel** | écoute loopback uniquement | non | utilisé |
| Persistance | Neon (`DATABASE_URL`, `KELYOS_RUNTIME_SECRET` set) | **présents** | écritures dev | non | utilisé |

Ports en début de session : **aucun** listener sur 3000/3001/3100/3443/8443 (aucune app ni proxy déjà lancé). En fin de session : listeners 3000/3443 **tous refermés** (vérifié).

---

## 4. Audit du contrat de transport (lecture seule)

Source : `src/lib/kernel/cookies.ts::isSecureRequest()`, `src/lib/kernel/config.ts`, `src/app/api/session/route.ts` — **inchangés** vs 4K.

Cascade de décision `Secure` :
1. `forceSecureCookies()` vrai (`KELYOS_COOKIE_SECURE` ∈ {`1`,`true`,`force`}) → `Secure` **OUI**.
2. Sinon `!isTrustedProxyEnabled()` → `Secure` **NON** (fail-closed : aucun proxy déclaré ⇒ aucun en-tête transféré cru).
3. Sinon (proxy explicitement déclaré via `KELYOS_TRUST_PROXY`) → lecture verbatim de `req.nextUrl.protocol` (replié par Next depuis `x-forwarded-proto`, avec `??=` donc un header **client** gagne).

Route `/api/session` (POST) : `demoEnabled()` → `assertDemoReachable()` (boucle locale/allowlist) → `assertTrustedOrigin()` (CSRF complémentaire) → `ensureDemoIdentity()` → **`issueDemoSession()` insère en base AVANT** tout `Set-Cookie` ; le jeton brut n'est **jamais** écrit dans le JSON ni un log. `isSecureRequest(req)` passe l'attribut `Secure`.

**Conclusion :** le contrat 4K est confirmé à l'identique ; **aucune vulnérabilité nouvelle** distincte de celles déjà caractérisées (4H/4I/4J). Aucune modification de `config.ts`/`cookies.ts`/`session.ts`/tests (décision Option A + §4.101/§4.103).

---

## 5. Décision concernant le cookie `Secure`

**Option A conservée** (configuration explicite, aucune réécriture de logique). La détection serveur via `socket.encrypted` (Option B) reste **inapplicable** dans une route handler Next 16 (`NextRequest` n'expose pas le socket ; n'y injecter un header non falsifiable imposerait de restreindre le déploiement à un custom server, ce que §4.98 interdit tant que la provenance n'est pas démontrable dans la route).

Deux situations confirmées **séparément** cette phase (§7) :
- HTTPS direct + `KELYOS_COOKIE_SECURE=1` → cookie **avec** `Secure` : **PROVEN**.
- HTTPS direct, variable **absente** → cookie **sans** `Secure` : **PROVEN** (limite de conception documentée, **non** présentée comme config de production recommandée).

---

## 6. Preuves TLS — client Node vs navigateur (clairement séparées)

### 6.1 Client Node, validation stricte — **PROVEN** (rejouée cette phase)

Serveur : custom server Next 16 `https.createServer({key,cert}, handle)` sur `127.0.0.1:3443` (TLS terminé par l'app, scenario direct, **sans** proxy). Certificat localhost émis par mkcert (CA préexistante), **sans `-install`**, **sans** toucher le magasin.

| Configuration | Observation | Résultat |
|---|---|---|
| `KELYOS_COOKIE_SECURE=1`, `ca=rootCA` | `statusCode` / `getProtocol()` / `getCipher()` / `authorized` | `200` / **`TLSv1.3`** / `TLS_AES_256_GCM_SHA384` / **`true`** |
| idem | `Set-Cookie` (masqué) | `kelyos_session=<REDACTED>; Path=/; Max-Age=1800; **Secure**; HttpOnly; SameSite=lax` |
| **Contrôle négatif** (même serveur, sans `ca`) | erreur TLS | **`UNABLE_TO_VERIFY_LEAF_SIGNATURE`** → validation **ACTIVE**, jamais désactivée |
| `KELYOS_COOKIE_SECURE` **absent** (complément) | `getProtocol()` / `authorized` / `Set-Cookie` | `TLSv1.3` / `true` / cookie **SANS** `Secure` ( HttpOnly; SameSite=lax conservés) |

Le jeton brut est masqué partout ; la clé privée du cert temp n'a jamais été lue ; le dossier temp a été supprimé.

### 6.2 Navigateur HTTPS approuvé (CA au magasin système) — **BLOCKED**

Non exécuté. Exigerait `mkcert -install` (import de la CA dans `CurrentUser\Root`) — opération système soumise à l'**Autorisation A** (§11). Le succès du client Node (§6.1) et la négociation TLS ne **tiennent pas lieu** de preuve du parcours navigateur : ces trois niveaux sont distincts et le sous-test navigateur-over-HTTPS reste `BLOCKED`, **non compté comme réussi** (§7.166).

---

## 7. Frontière de confiance reverse proxy — conception pré-autorisée (non exécutée)

**État :** aucune topologie proxy n'existe ; aucune dépendance proxy n'est installée ; aucun process réseau de proxy lancé. ⇒ Objectif frontière **`BLOCKED`**.

**Topologie minimale proposée** (à n'exécuter **que** si l'**Autorisation B** est accordée) :

`Client local HTTPS → reverse proxy TLS (termine TLS) → app KELYOS liée uniquement en interne`

- **Écoute :** proxy sur `127.0.0.1:8443` (TLS, cert mkcert) ; app sur `127.0.0.1:3001` (HTTP, jamais exposée au LAN, pas de `-H 0.0.0.0`).
- **Terminaison TLS :** effectuée **uniquement** par le proxy ; l'app ne parle que HTTP interne.
- **Information de transport :** le proxy **supprime** tout `X-Forwarded-Proto`/`Forwarded` entrant puis les **réécrit** depuis sa propre config (`proto=https` sur son frontend TLS) ; l'app tournerait avec `KELYOS_TRUST_PROXY=1`.
- **Anti-contournement :** app joignable **exclusivement** via loopback depuis le proxy ; vérification `netstat` d'absence d'écoute LAN ; tentative d'accès direct `127.0.0.1:3001` = refusée.
- **Arrêt / retour à l'état initial :** kill des PID proxy+app ; suppression des certs temp ; aucune modif pare-feu/OS.
- **Composants :** de préférence proxy écrit en **core Node** (`node:https` + `node:http`, zéro dépendance) pour éviter tout téléchargement ; sinon `http-proxy` (**actuellement absent**, donc ajout = opération soumise à autorisation explicite).

**Rappel contractuel :** `KELYOS_TRUST_PROXY=1` **n'est pas** une frontière en soi (il n'établit pas l'identité du proxy ; §3.192). Les **10 tests de frontière** du prompt (§6.177-190) sont **non exécutables** tant que la topologie n'est pas autorisée. Rien n'a été simulé.

---

## 8. Résultats des trois campagnes (exécutés pour 4L)

### Campagne A — HTTPS & navigateur
- Négociation TLS réelle + validation (client Node) : **PROVEN** (§6.1).
- Attributs cookie sur vraie TLS (`Secure`/`HttpOnly`/`SameSite=lax`/`Path=/`/durée bornée) : **PROVEN**.
- Parcours gouverné navigateur (HTTP loopback, Edge réel) `campagne-a-browser.mjs` : **PASS=11 / FAIL=0** (mint via `/api/session`, `HttpOnly` illisible en JS, exécution réellement gouvernée, relecture serveur après rafraîchissement, refus CSRF, pas de faux succès).
- Sous-test navigateur-over-HTTPS **approuvé** : **BLOCKED** (Autorisation A).

### Campagne B — Intégration, persistance, frontière réseau
- Cycle réel de session, persistance, relecture serveur, expiration/révocation ciblée, refus, absence de fuite (`campagne-b-cockpit.mjs`) : **PASS=36**.
- Isolation inter-tenant : **3 assertions FAIL** — elles exigent un second tenant pré-alimenté (`KELYOS_DEMO_TOKEN`, `FOREIGN_B_MISSION`) **non provisionné dans ce run** ; setup explicite requis par le harnais. Ce n'est **pas** une régression fonctionnelle : la capacité est unit-testée (`session.test.ts`) et avait été prouvée en 4K avec env complété. **Non re-prouvée en vif cette phase** → marquée **PARTIAL** pour ce sous-volet.
- Frontière proxy réelle : **BLOCKED** (topologie non autorisée, §7).
- Panne réelle Neon : **non provoquée** (base partagée) → reste **`CONTRACT-PROVEN`**.

### Campagne C — Sécurité & adversarial
- `campagne-c-security.mjs` (HTTP réel) : **PASS=21 / FAIL=0** — mint loopback OK ; cookie sans `Secure` en HTTP ; `x-forwarded-proto` forgé (simple/multiple/contradictoire) ignoré ; `Forwarded:` RFC 7239 ignoré ; hôte LAN injoignable (binding loopback) ; `Host` LAN forgé → 403 ; Origin hostile / `Sec-Fetch-Site: cross-site` → 403 ; sans cookie → 401 ; erreur de lecture sans fuite. 2 contrôles inter-tenant facultatifs ignorés (env non fourni).
- Accès direct / contournement proxy : **non exécutés** (proxy absent) — **explicitement déclarés non réalisés** (§9 du prompt), **non** remplacés par des tests unitaires d'en-têtes.
- Refus de session en production (`next start`, `NODE_ENV=production`) : **non re-exécuté en vif cette phase** ; **PROVEN en 4K**, re-confirmé par audit de `config.ts::demoEnabled()` (rejet si production) et par les tests unitaires → statut **PROVEN (antérieur) / re-audité**, pas compté comme neuf ici.

---

## 9. Vérifications transversales (exécutées pour 4L)

| Commande exacte | Exit | Résultat |
|---|---|---|
| `node node_modules\typescript\bin\tsc --noEmit` | **0** | aucune erreur |
| `node node_modules\vitest\vitest.mjs run` | **0** | **11 fichiers / 112 tests** (session.test.ts = 27) |
| `node node_modules\next\dist\bin\next build` | **0** | compilé ; **1 warning préexistant** edge runtime `api/dwwm` |
| Scan bundle client (`.next/static/**/*.js`) | 0 hit | **CLEAN** (aucun `kelyos_session` / `KELYOS_RUNTIME_SECRET` / `Authorization: Bearer`) |
| Vérification listeners réseau | — | aucun résidu 3000/3443 en fin de session |
| État Git final | — | HEAD `c200b43`, suivis modifiés = 54, `tsconfig.json` propre |

---

## 10. Matrice des preuves (environnement / méthode / limites)

| Capacité | Environnement | Méthode | Statut |
|---|---|---|---|
| Négociation TLS 1.3 + cipher réel | custom HTTPS `127.0.0.1:3443` | `socket.getProtocol/getCipher` | **PROVEN** |
| Validation certificat active | idem | `authorized=true` + négatif `UNABLE_TO_VERIFY_LEAF_SIGNATURE` | **PROVEN** |
| `Secure` sur vraie TLS (route réelle, flag=1) | idem | lecture `Set-Cookie` | **PROVEN** |
| Pas de `Secure` sur vraie TLS sans flag | idem | lecture `Set-Cookie` | **PROVEN** (limite §5/§12) |
| `HttpOnly` / `SameSite` / `Path` / durée bornée | Node + navigateur HTTP | campagnes A/B/C | **PROVEN** |
| `HttpOnly` illisible en JS | Edge réel | `document.cookie` | **PROVEN** |
| Défaut n'ajoute pas `Secure` sur headers forgés | dev HTTP réel | campagne C | **PROVEN** |
| Parcours gouverné navigateur HTTP | Edge + Neon | campagne A | **PROVEN** |
| Persistance + relecture serveur + révocation | Neon dev | campagne B | **PROVEN** |
| Isolation inter-tenant (404) | Neon dev | campagne B (env 2ᵉ tenant requis) | **PARTIAL** (non re-prouvé en vif 4L) |
| `KELYOS_TRUST_PROXY=1` honorant header forgé en accès direct | dev HTTP réel | audit + unit | **PROVEN** (caractérisation) |
| Refus session en production (403, sans cookie) | prod `next start` | curl vif (4K) | **PROVEN** (antérieur, re-audité, non rejoué 4L) |
| Binding `127.0.0.1` / LAN injoignable | netstat + curl vif | prod/dev | **PROVEN** |
| Aucun secret/jeton dans JSON/bundle | build + scan grep | motif secrets | **PROVEN** |
| **Navigateur HTTPS approuvé (CA au magasin)** | — | nécessite `mkcert -install` | **BLOCKED** (Autorisation A) |
| **Frontière proxy réelle (app exclusive + proxy écrasant)** | — | 10 tests §6.177-190 | **BLOCKED** (Autorisation B) |
| Panne réelle Neon | — | — | **CONTRACT-PROVEN** seulement |
| exactly-once / reprise transactionnelle | — | — | **NOT_PROVEN** (hors périmètre) |
| Authentification réelle | — | — | **BLOCKED** (hors périmètre) |

---

## 11. Risques résiduels

- **`Secure` non auto-promu sur vraie TLS** : oubli de `KELYOS_COOKIE_SECURE` sur un déploiement HTTPS direct ⇒ cookie non `Secure` sur transport chiffré. La doc de déploiement doit rendre cette variable **obligatoire** en HTTPS direct.
- **`KELYOS_TRUST_PROXY=1` n'est pas une frontière** : sans infra dédiée (app joignable **uniquement** via proxy qui écrase les en-têtes), un client direct peut forcer l'émission de `Secure` (sens fail-safe uniquement). Documenté dans le code (4I).
- **Frontière proxy non prouvée** (§7) tant que l'Autorisation B n'est pas accordée.
- **Confiance système navigateur non établie** (§6.2) tant que l'Autorisation A n'est pas accordée : rien ne prouve le comportement d'un navigateur réel sur ce certificat.
- **Isolation inter-tenant non re-prouvée en vif** cette phase (harnais non provisionné) : à re-exécuter avec second tenant.
- **Base Neon partagée** : panne simulée reste `CONTRACT-PROVEN`.
- **exactly-once / reprise / authentification réelle** : hors périmètre.

---

## 12. Autorisations obtenues et opérations non réalisées

**Aucune autorisation accordée** à ce stade. Opérations **non réalisées** (conformément à §1.9/§1.12/§1.14) :
- `mkcert -install` (import CA dans `CurrentUser\Root`) — **non fait**.
- Création / démarrage d'un reverse proxy TLS local — **non fait**.
- Ajout d'une dépendance (`http-proxy`) ou téléchargement d'un binaire — **non fait**.
- Tout changement pare-feu / interface réseau / magasin de certificats — **non fait**.
- Aucun commit / push / déploiement / reset / checkout / restore / nettoyage destructif.

---

## 13. Fichiers modifiés et justification

**Aucun fichier suivi modifié** cette phase (décision Option A : aucune réécriture de logique pour produire un diff).
- `src/lib/kernel/config.ts`, `cookies.ts`, `session.ts`, `src/app/api/session/route.ts`, `session.test.ts` : **inchangés**.
- `package.json` / lockfile / `tsconfig.json` : **inchangés** (aucune dépendance ajoutée).

**Script réutilisé, inchangé :** `scripts/tls-server-4j.mjs`, `scripts/tls-client-4j.mjs`, `scripts/campagne-{a-browser,b-cockpit,c-security}.mjs` (rejoués).

**Nouveau fichier (non suivi) :** `KELYOS_PHASE_4L.md` (ce rapport).

**Artephémère créé puis supprimé :** `.tls-test-4l/localhost.pem` + `localhost-key.pem` (cert mkcert via CA préexistante, **sans** `-install`) — clé privée **jamais** lue/consignée.

---

## 14. Décisions restant à prendre

Pour élever les deux blocages de `BLOCKED` à `PROVEN`, deux autorisations explicites sont requises (§13 du prompt) :

1. **Autorisation A — Confiance navigateur HTTPS.** Exécuter `mkcert -install` :
   - Effet : importe `rootCA.pem` dans `Cert:\CurrentUser\Root` (courant utilisateur uniquement) ; navigateurs du compte font alors confiance à `https://localhost` sans avertissement.
   - Compte Windows concerné : `KELYOS\jerem@Kelyos` (CurrentUser, **pas** LocalMachine).
   - Autorité ajoutée : CA `mkcert … KELYOS\jerem@Kelyos (FERRIER Jeremy)`, thumbprint `23C61CED…5E90F`, valide au 25/10/2036.
   - Vérification après installation : présence du sujet mkcert dans `CurrentUser\Root` ; puis campagne A navigateur **over HTTPS** (chargement sans avertissement, attrs cookie, `HttpOnly` illisible, parcours gouverné + persistance après rafraîchissement, validation TLS restée active).
   - Retrait : `mkcert -uninstall` (réversible).
   - Limites : ne touche ni pare-feu ni réseau global ; ne prouve qu'un parcours **local** (pas Internet).

2. **Autorisation B — Topologie reverse proxy locale.** Créer et démarrer un reverse proxy TLS local selon la topologie §7 :
   - Effet : nouveaux process réseau `127.0.0.1:8443` (proxy) et `127.0.0.1:3001` (app) ; aucune exposition LAN ; aucun changement pare-feu/OS.
   - Dépendance : **préférablement zéro** (proxy core Node) ; sinon ajout de `http-proxy` **à confirmer explicitement**.
   - Débloque : les 10 tests de frontière §6.177-190 (app exclusive, écrasement des en-têtes, tentative de contournement refusée, cookies à travers le proxy, panne proxy sans accès de secours, défaut sûr sans proxy).

Sans l'une de ces autorisations, les statuts demeurent `BLOCKED`.

---

## 15. Verdict et conditions de sortie

**Verdict : PARTIELLE.**

- **Re-proven à froid cette phase** : contrat de transport audité ; preuve HTTPS Node (validation active) + complément sans flag ; campagne A navigateur HTTP **11/11** ; campagne B cockpit **36/36** (hors isolation inter-tenant, **PARTIAL** non re-prouvée) ; campagne C HTTP **21/21** ; `tsc` 0 ; Vitest **112** ; build 0 ; bundle CLEAN. **Aucune régression** 4F→4K.
- **Restant `BLOCKED`** (autorisations requises) : cockpit en navigateur HTTPS approuvé (Aut. A) ; frontière proxy réelle (Aut. B).
- **`PARTIAL`** : isolation inter-tenant (non re-provisionnée ce run).
- **Hors périmètre** : panne réelle Neon (`CONTRACT-PROVEN`), exactly-once, authentification réelle.

Le verdict n'est **pas** élevé à `VALIDÉE` : les deux objectifs du périmètre initial nécessitent des opérations système non autorisées, qui ne sont **pas** silencieusement comptées comme réussies. KELYOS **n'est pas** déclaré prêt pour un déploiement Internet sécurisé sur la seule base de preuves locales/HTTP/unitaires.

**Arrêt impératif** (§13 du prompt) : aucune opération d'autorisation A ou B n'a été tentée. La phase s'arrête ici et **demande explicitement** l'Autorisation A et/ou l'Autorisation B. L'absence de réponse **n'est pas** un consentement. Ne pas poursuivre vers l'authentification réelle ni une phase ultérieure sans instruction.
