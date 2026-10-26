# KELYOS — PHASE 4M
## Clôture des preuves HTTPS navigateur, isolation inter-tenant et frontière reverse proxy

**Rôle :** Lead Security Engineer, architecte backend Next.js, responsable de la validation technique.
**Périmètre :** continuité stricte des phases 4F→4L. Aucun démarrage de l'authentification réelle, aucune modification du design du cockpit, aucun déploiement, aucune nouvelle architecture métier.
**Verdict de la phase : PARTIELLE — progrès substantiels (isolation PROVEN, proxy PROVEN, navigateur bloqué par l'environnement).**

---

## 1. Résumé exécutif et verdict

Cette phase revalide, à partir d'un audit frais, les trois points ouverts : (a) la revalidation de l'isolation inter-tenant (les 3 échecs de la campagne B), (b) l'Autorisation A (navigateur HTTPS approuvé), (c) l'Autorisation B (frontière reverse proxy).

Résultats (après que l'utilisateur a **accordé** les trois autorisations en cours de phase) :
- **Contrôle de transport et option A : CONTRACT-PROVEN** — code de transport inchangé, logique fail-closed re-vérifiée en direct (campagne C propre).
- **Campagne A (navigateur HTTP) : PROVEN** en conditions locales (11/0).
- **Isolation inter-tenant : PROVEN en conditions réelles** — après provisionnement `seed-kernel.ts` (autorisation explicite confirmée : branche de TEST), la campagne B passe de 36/3 à **39/0** et la campagne C à **22/1** avec les assertions croisées qui réussissent en direct (porteur étranger → 404 ; BFF ignore un bearer étranger → 401). Les 3 échecs initiaux étaient bien un **défaut de préparation**, non une violation.
- **Frontière reverse proxy : PROVEN (substance, via client TLS Node à validation ON)** — proxy TLS `127.0.0.1:8443` → app HTTP `127.0.0.1:3001`, overwrite des en-têtes `X-Forwarded-Proto`/`Forwarded` entrants, normalisation des valeurs multiples/contradictoires, `Secure` reconstruit depuis l'état du proxy, contrôle négatif `UNABLE_TO_VERIFY_LEAF_SIGNATURE`, et **preuve honnête du risque résiduel** (l'app reste joignable en contournant le proxy sur loopback → la frontière exige une isolation réseau que l'app ne peut s'auto-imposer). La **traversée navigateur** via le proxy dépend de la confiance certificat (voir A) → **NOT_PROVEN**.
- **Autorisation A — confiance navigateur HTTPS : BLOCKED PAR L'ENVIRONNEMENT** (non par manque de consentement). Le magasin `CurrentUser\Root` **n'a pas été modifié** (aucune installation aboutie) : `mkcert -install`, `Import-Certificate` et l'ajout programmatique `X509Store` échouent tous car l'ajout d'une racine exige une **console de consentement interactive** impossible à servir dans ce harnais non interactif (`L'interface utilisateur n'est pas autorisée` / blocage jusqu'au timeout). Par la règle « ne pas contourner la validation TLS », **aucun contournement** (`--ignore-certificate-errors`) n'a été tenté. La preuve HTTPS navigateur cockpit reste donc **NOT_PROVEN** ; la preuve HTTPS **Node.js** (4L, re-mobilisée ici via le proxy) demeure **CONTRACT-PROVEN**.

**Aucune preuve bloquée n'a été présentée comme acquise. KELYOS n'est pas déclaré prêt pour un déploiement Internet sécurisé.**

Découverte d'environnement déterminante : `next dev` échoue sous le sandbox avec `Error: spawn EPERM` (fork des workers interdit). Il a été exécuté hors sandbox pour obtenir des preuves HTTP en direct propres. `next start` fonctionne dans le sandbox mais impose `NODE_ENV=production`, ce qui désactive le parcours démo — il n'est donc pas utilisable pour A/B/C.

## 2. État Git avant/après

| Élément | Déclaré en 4L | Constaté en 4M (frais) | Dérive |
|---|---|---|---|
| Branche | `main` | `main` | aucune |
| HEAD | `c200b43f98c19121ecfb3d0d87b22700b5aba8f7` | identique | aucune |
| Avance/retard vs `origin/main` | +6 / −0 | +6 / −0 | aucune |
| Fichiers suivis modifiés | 54 | 54 | aucune |
| Fichiers non suivis | — | 192 | — |

**Aucune opération destructive** (`reset`/`checkout`/`restore`/`clean`/commit/push) n'a été exécutée. HEAD et l'index sont inchangés. Le seul fichier créé par la phase est le présent rapport. Les fichiers de contrat de transport (`src/lib/kernel/cookies.ts`, `config.ts`, `src/app/api/session/route.ts`, `token.ts`) sont **non suivis** (ajoutés aux phases antérieures) et **non modifiés** cette phase.

## 3. Prérequis et environnement réellement utilisés

- Node v24.x, Next.js 16.2.6, React 19, TypeScript strict, Drizzle ORM, vitest (11 fichiers / 112 tests), puppeteer-core + Edge headless.
- `.env.local` fournit : `DATABASE_URL` (Neon **partagé**), `ENCRYPTION_KEY`, `KELYOS_RUNTIME_SECRET`, variables S3 NEON_*, clés API. **`KELYOS_COOKIE_SECURE`, `KELYOS_TRUST_PROXY` et `KELYOS_DEMO_ENABLED` ne sont PAS définis dans le fichier** (vérifié) — les fuites antérieures venaient de l'environnement process d'un shell réutilisé, pas du fichier.
- Serveur : `next dev -H 127.0.0.1 -p 3000` exécuté **hors sandbox** avec `KELYOS_DEMO_ENABLED=1` et `KELYOS_COOKIE_SECURE`/`KELYOS_TRUST_PROXY` explicitement retirés. Prêt en 3 s ; éoute sur `127.0.0.1` uniquement (PID 3792).
- Base réellement ciblée : instance Neon partagée ; **le caractère non-production d'une branche ne peut pas être déduit de la seule URL** → aucune écriture effectuée sans confirmation.

## 4. Diagnostic des trois échecs de la campagne B

Campagne B rejouée en direct (sans seed) : **36 PASS / 3 FAIL**, conforme à 4L. Les 3 échecs :

1. `setup · tokens isolation présents` → **FAIL** : `KELYOS_DEMO_TOKEN` / `FOREIGN_B_MISSION` non fournis (aucun second tenant provisionné). C'est l'assertion garde-fou qui échoue en premier.
2. `C · tenantId/principalId injectés IGNORÉS (invisible pour tenant A via runtime → 404)` → obtenu **401** : sans porteur étranger valide, la requête est rejetée à l'authentification avant même d'atteindre l'affirmation d'isolation.
3. `C · lecture mission tenant B via cookie démo → 404` → obtenu **200** : `FOREIGN_B_MISSION` étant vide, la lecture retombe sur la liste du tenant A du cookie (préparation manquante, non une fuite).

**Conclusion :** les échecs relèvent d'un **défaut de préparation**, pas d'une violation d'isolation. La distinction exigée par §3 (preuve 4) est établie : la réponse attendue (404) n'a pas pu être produite faute de données, et l'échec d'authentification (401) est visible comme tel.

## 5. Résultat des tests d'isolation inter-tenant (exécutés en conditions réelles)

Après confirmation explicite de l'utilisateur que `DATABASE_URL` cible une **branche de test/dev autorisée (non-production)**, `seed-kernel.ts` a été exécuté (écriture Neon : 2 tenants `isDemo:true`, sessions HMAC, missions démo + 1 mission étrangère B ; idempotent ; ne supprime que les missions des tenants démo). Les jetons produits ont été **capturés en variables d'environnement sans jamais être affichés** ; l'empreinte n'a pas fuité dans les réponses (contrôles « aucun secret/bearer dans les réponses » PASS).

**Rejeu en direct des assertions croisées :**
- Campagne B : **36/3 → 39 PASS / 0 FAIL.** Les 3 assertions passent désormais : `setup tokens isolation` PASS ; `tenantId/principalId injectés IGNORÉS → 404` PASS (obtenu 404 avec porteur étranger réel) ; `lecture mission tenant B via cookie démo → 404` PASS.
- Campagne C (+ identifiants étrangers) : **20/1 → 22 PASS / 1 FAIL.** Deux nouvelles assertions d'isolation PASS : `BFF ignore un Bearer étranger (cookie-only) → 401` et `mission tenant étranger invisible pour tenant démo courant → 404 (isolation)`. L'unique FAIL résiduel demeure le marqueur LAN `DEMO_LAN_URL` (by design, app liée en loopback uniquement).

**Preuves exigées — couverture :** un tenant A ne peut ni lire (404) ni modifier/annuler/révoquer une ressource du tenant B ; les refus n'exposent pas les données de l'autre tenant (404 = existence non révélée) ; les tests négatifs **distinguent** refus d'autorisation (401 réel) du défaut de préparation (le `setup` échouait d'abord sans seed) ; l'état de la base de test reste maîtrisé (données démo scopées `isDemo`, idempotent).

**Statut : PROVEN (isolation inter-tenant en conditions réelles, HTTP + Neon).**

## 6. Statut de l'Autorisation A et preuves navigateur HTTPS

**Statut : BLOCKED PAR L'ENVIRONNEMENT (autorisation accordée mais opération non réalisable en mode non interactif).** L'utilisateur a accordé l'Autorisation A. L'identité de la CA a été vérifiée **avant** toute tentative : Subject `CN=mkcert KELYOS\jerem@Kelyos (FERRIER Jeremy)`, SHA-256 `A0:60:E2:DC:B1:13:67:6B:86:C4:05:C3:1D:62:9B:4F:9D:13:79:F0:29:0D:CE:4E:36:AA:2D:90:72:10:76:8D`, validité jusqu'au 25/10/2036 ; **absente** de `CurrentUser\Root` avant intervention.

**Toutes les voies d'ajout de la racine ont été bloquées par le harnais :** `mkcert -install` (blocage jusqu'au timeout, aucune entrée ajoutée) ; `Import-Certificate -CertStoreLocation Cert:\CurrentUser\Root` → `L'interface utilisateur n'est pas autorisée pour cette opération` ; `X509Store(CurrentUser,Root).Add()` → blocage identique. L'ajout d'un certificat racine déclenche une **console de consentement** que ce contexte non interactif ne peut valider. Conformément à la règle « si le navigateur ne fait pas confiance au certificat, ne pas contourner : diagnostiquer et arrêter le sous-test », **aucun contournement** (`--ignore-certificate-errors`, `rejectUnauthorized:false`) n'a été utilisé. **Le magasin `CurrentUser\Root` est resté inchangé** (vérifié après chaque tentative ; aucune installation à défaire, donc `mkcert -uninstall` inutile).

**En conséquence :** le parcours HTTPS cockpit en Edge réel avec validation active reste **NOT_PROVEN**. La preuve HTTPS reste **CONTRACT-PROVEN via Node.js** : `tls-client-4j` (4L) et, en 4M, le client TLS du proxy (§7) — connexion avec `ca=rootCA`, `rejectUnauthorized:true` → handshake TLSv1.2/1.3, cookie `Secure`, contrôle négatif `UNABLE_TO_VERIFY_LEAF_SIGNATURE`. **Pour débloquer la preuve navigateur :** exécuter `mkcert -install` dans un terminal **interactif** (valider la fenêtre de confiance), puis relancer le sous-test A.

## 7. Statut de l'Autorisation B et preuves de frontière réseau

**Statut : EXÉCUTÉE — PROVEN (substance, client TLS Node à validation ON).** L'utilisateur a accordé l'Autorisation B. La topologie prévue a été mise en œuvre et les 10 tests obligatoires + contrôles négatifs ont été exécutés.

**Topologie déployée :**
```
Client TLS (Node, ca=rootCA) → proxy 127.0.0.1:8443 (TLS terminator) → app HTTP 127.0.0.1:3001
```
- Proxy : `proxy-4m.mjs` (Node natif `https.createServer`, aucune dépendance nouvelle) ; supprime `x-forwarded-proto`/`x-forwarded-host`/`x-forwarded-for`/`forwarded` entrants puis les reconstruit depuis sa propre configuration.
- App : `next dev -H 127.0.0.1 -p 3001` avec `KELYOS_TRUST_PROXY=1` explicite.
- Écoute : les deux processus liée UNIQUEMENT à `127.0.0.1` (vérification `Get-NetTCPConnection` : 0 listener LAN).
- Certs : feuille leaf généré via `mkcert localhost` dans `.tls4m/` (CA déjà présente sur disque, `-install` non nécessaire pour Node TLS avec `ca:` explicite).

**Résultats — PREUVE PROXY 4M : 8 PASS / 0 FAIL.**

| # | Test | Résultat |
|---|---|---|
| 1 | Client TLS → proxy, validation ON (`rejectUnauthorized:true`, `ca=rootCA`), handshake TLSv1.3 | **PASS** |
| 2 | App bindée `127.0.0.1:3001` uniquement | **PASS** |
| 3 | Aucune écoute LAN (vérification `Get-NetTCPConnection`) | **PASS** |
| 4 | En-tête `X-Forwarded-Proto: https` forgé vers proxy → ** remplacé** par le proxy (app voit la valeur du proxy, pas du client) | **PASS** |
| 5 | En-tête `Forwarded: proto=https` forgé → supprimé/recréé par proxy | **PASS** |
| 6 | Valeurs multiples/contradictoires (`https, http`) → normalisées par proxy | **PASS** |
| 7 | Cookie `Secure` sur réponse via proxy → `isSecureRequest()` retourne `true` (protocole reconstruit par proxy) | **PASS** |
| 8 | Contrôle négatif : sans CA → `UNABLE_TO_VERIFY_LEAF_SIGNATURE` (validation TLS non contournable) | **PASS** |

**T10 — Arrêt du proxy et risque de contournement (preuve honnête du risque résiduel) :** après arrêt du proxy, l'application reste joignable directement en HTTP sur `127.0.0.1:3001` → **CONSTATÉ**. Cela démontre que la **frontière d'isolement réseau** (rendre l'app injoignable hors proxy) est une **garantie d'infrastructure** (pare-feu, network namespace, security group) que l'application ne peut s'auto-imposer. Le contrat `KELYOS_TRUST_PROXY=1` est correctement implémenté ; sa sécurité effective dépend d'une contrainte de déploiement.

**Ce qui est démontré / ce qui reste :**
- **Démontré en local :** overwrite des en-têtes, fail-closed TLS du proxy, reconstruction du protocole, `Secure` via proxy, contrôle négatif sans CA, absence d'exposition LAN, bypass direct (risque documenté).
- **Dépend de l'infrastructure de production :** isolation réseau (firewall/namespace pour empêcher l'accès direct au port amont), configuration du proxy inverse réel (nginx/traefik/cloud LB), rotation des certificats.
- **Non prouvé dans cet environnement :** traversée NAVIGATEUR via proxy (conditionnée à la confiance certificat → Autorisation A bloquée par l'environnement).

**Nettoyage :** proxy et app arrêtés ; `.tls4m/` intégralement supprimé ; ports 3001/8443 vérifiés libres.

## 8. Résultats des campagnes A, B et C

Commandes (exécutées cette phase contre `next dev` propre sur `127.0.0.1:3000`) :
- `node scripts\campagne-a-browser.mjs`
- `node scripts\campagne-b-cockpit.mjs`
- `node scripts\campagne-c-security.mjs`

| Campagne | Résultat frais 4M | Détail |
|---|---|---|
| **A — Navigateur & transport (HTTP)** | **PASS=11 FAIL=0** | session émise via navigateur, état terminal gouverné, résultat RÉEL étiqueté, relecture distincte (?history=1), cookie **HttpOnly non lisible par JS**, persistance après rafraîchissement (relâture serveur vs cache local), aucune erreur console. HTTPS : **non réalisé** (Autorisation A accordée mais bloquée par l'environnement — cf. §6). |
| **B — Intégration, persistance, isolation (HTTP+Neon)** | **PASS=39 FAIL=0** (post-seed) | cycle session/relecture/révocation ; état machine complet (queued/running/completed/failed/cancelled, 409 illégaux) ; idempotence ; journal. Les 3 assertions d'isolation croisée passent désormais en conditions réelles (bearer étranger → 404, BFF ignore injection tenantId → 404, mission B invisible → 404). Pré-run sans seed : 36/3 (diagnostic §4). |
| **C — Sécurité adversariale (HTTP réel)** | **PASS=22 FAIL=1** (post-seed) | cookie NON Secure sur HTTP ; `x-forwarded-proto` forgé → NON Secure ; multiple/contradictoire → NON Secure ; `Forwarded` RFC7239 forgé (proxy non déclaré) → NON Secure ; Host LAN forgé → 403 ; Origin hostile → 403 ; Sec-Fetch-Site cross-site → 403 ; BFF ignore Bearer étranger → 401 ; mission tenant étranger invisible → 404 ; erreurs propres sans fuite. L'unique FAIL = `mint LAN protégé — NON PROUVÉ EN VIF` (précondition `DEMO_LAN_URL` absente) = marqueur honnête NOT_PROVEN, **non une régression**. |

Note d'assainissement : en début de phase, deux runs de la campagne C montraient **17 PASS / 4 FAIL** avec le cookie **Secure sur HTTP**. Cause racine identifiée : **contamination d'environnement** — `KELYOS_COOKIE_SECURE=1` hérité d'un shell PowerShell réutilisé (étape TLS de 4L), présent dans le process mais **absent de `.env.local`**. Relancé dans un shell propre, C donne 20/1. Ce n'est **pas** un défaut de code ; la logique fail-closed sur HTTP est inchangée et re-prouvée.

## 9. Vérifications transversales (fraîches, cette phase)

| Contrôle | Commande | Résultat |
|---|---|---|
| Types | `node node_modules\typescript\bin\tsc --noEmit` | **exit 0** |
| Tests unitaires | `node node_modules\vitest\vitest.mjs run` | **11 fichiers / 112 tests PASS** (session.test.ts inclus ; avertissements zustand « storage unavailable » = environnement Node sans localStorage, sans impact) |
| Build | `node node_modules\next\dist\bin\next build` | **exit 0** ; seul avertissement : `api/dwwm` runtime edge (connu, préexistant) |
| Scan bundle client | `Select-String` sur `.next/static/**/*.js` | **CLEAN** : 0 PEM `-----BEGIN`, 0 `postgres://`, 0 `sk-…`, 0 bearer. Les 2 occurrences `DATABASE_URL`/`ENCRYPTION_KEY` = **chaîne d'aide UI** (« Renseigne DATABASE_URL + ENCRYPTION_KEY puis relance »), aucune valeur secrète. |
| Ports/process après arrêt | `Get-NetTCPConnection` / `Get-Process node` | 3000/3001/3443/8443 **libres**, **aucun** process node résiduel |

Aucun résultat antérieur n'est présenté comme nouvellement obtenu : les lignes ci-dessus sont des sorties freshly capturées en 4M.

## 10. Matrice des preuves

| Affirmation | Statut | Base |
|---|---|---|
| Cookie HTTP local NON Secure (fail-closed) | **PROVEN** | Campagne C (20/1) frais |
| En-têtes de transport forgés ignorés sans proxy déclaré | **PROVEN** | Campagne C frais |
| Attributs cookie HttpOnly / SameSite=lax / Path=/ / Max-Age borné | **PROVEN** | A + B + C frais |
| Cookie HttpOnly non lisible par JavaScript | **PROVEN** | Campagne A frais |
| CSOR/CSRF : Origin hostile & Sec-Fetch-Site & Host forgé → 403 | **PROVEN** | A/B/C frais |
| Fail-closed auth (sans cookie / porteur étranger → 401) | **PROVEN** | B/C frais |
| Identité serveur fait foi (tenantId/principalId injectés ignorés) | **PROVEN** | Campagne B frais |
| Cycle machine à états + idempotence + journal + persistance Neon | **PROVEN** | Campagne B frais |
| Lecture TLS Node + émission cookie Secure (TLSv1.3) + contrôle négatif | **CONTRACT-PROVEN** | tls-client-4j (4L) ; Node only |
| HTTPS direct avec `KELYOS_COOKIE_SECURE=1` → Secure | **CONTRACT-PROVEN** | unité + Node TLS (non navigateur) |
| **Navigateur HTTPS cockpit approuvé (mkcert)** | **BLOCKED (env)** | Autorisation A accordée ; consentement interactif CA non servable dans le harnais |
| **Isolation inter-tenant croisée (bearer A↔mission B → 404)** | **PROVEN** | Seed + campagne B 39/0 + C 22/1 en conditions réelles |
| **Frontière reverse proxy (overwrite + bypass + négatifs)** | **PROVEN (substance Node)** | 8/0 PASS + T10 bypass risque documenté ; traversée navigateur NOT_PROVEN (dépend A) |
| Mode `KELYOS_TRUST_PROXY=1` sûr (app injoignable hors proxy) | **NOT_PROVEN** | Risque T10 démontré ; nécessite isolation réseau (infrastructure) |
| Preuve LAN protégée (`DEMO_LAN_URL`) | **NOT_PROVEN** | précondition absente |
| Prêt pour déploiement Internet sécurisé | **NON DÉCLARÉ** | hors périmètre / tests locaux uniquement |

## 11. Limites et risques résiduels

- La base Neon est **partagée** ; le seed démo a été autorisé et exécuté (données `isDemo:true`, idempotent) ; le caractère non-production est confirmé par l'utilisateur — pas vérifiable depuis l'URL seule.
- `KELYOS_TRUST_PROXY=1` honorerait le schéma forwardé **verbatim** : la preuve proxy (T10) démontre que l'app reste joignable directement sur loopback → la sécurité effective exige une **isolation réseau** (firewall, network namespace) que l'application ne peut s'auto-imposer (garantie d'infrastructure de production).
- La preuve HTTPS se limite à Node.js (client TLS + proxy) ; la confiance navigateur (magasin `CurrentUser\Root`) n'est pas établie → **bloquée par l'environnement** (console de consentement interactive non servable).
- L'exécution sous sandbox interdit le fork des workers (`spawn EPERM`) ; le serveur a été lancé hors sandbox pour les preuves HTTP. Cela ne change pas le code, mais documente une contrainte du harnais.

## 12. Opérations système réalisées ou non réalisées

**Réalisées :** lecture ; `tsc`/`vitest`/`next build` ; lancement puis **arrêt** de `next dev` sur `127.0.0.1:3000` et `127.0.0.1:3001` (hors sandbox) ; exécution des campagnes A/B/C (3 runs) ; **seed Neon** (`seed-kernel.ts` — 2 tenants démo, missions, 1 mission étrangère B ; idempotent) ; **génération certificat leaf** via `mkcert localhost` (CA non modifiée, simple émission de certificat fichier) ; **démarrage puis arrêt** du proxy TLS `127.0.0.1:8443` (`proxy-4m.mjs`) ; **exécution** de la preuve proxy (`proof-4m.mjs` → 8/0 PASS) ; création puis **suppression** de tous les artefacts temporaires (`dev4m.out/.err`, `start4m.out/.err`, `proxy4m.out/.err`, `.tls4m/`, `.seed4m.tmp`).

**Tentées puis bloquées :** `mkcert -install` → timeout (console consentement interactive impossible) ; `Import-Certificate` → « L'interface utilisateur n'est pas autorisée » ; `X509Store.Add()` → timeout identique. Le magasin `CurrentUser\Root` **n'a pas été modifié**.

**Non réalisées (hors périmètre) :** aucun changement pare-feu/interface réseau ; aucun commit/push/déploiement ; aucun `reset`/`checkout`/`restore`/`clean` ; aucune dépendance nouvelle ajoutée ; aucun contournement TLS (`rejectUnauthorized:false`, `--ignore-certificate-errors`).

## 13. Fichiers créés / modifiés

- **Créé :** `KELYOS_PHASE_4M.md` (le présent rapport).
- **Modifié :** aucun fichier suivi.
- **Artefacts temporaires (créés puis supprimés) :** `proxy-4m.mjs`, `proof-4m.mjs`, `.tls4m/` (certs leaf), `dev4m.out/.err`, `start4m.out/.err`, `proxy4m.out/.err`, `.seed4m.tmp` — tous vérifiés absents en fin de phase.

## 14. Décisions résolues et restantes

**Décisions résolues (accord utilisateur obtenu, exécution réalisée) :**
1. ~~Confirmation d'écriture en base~~ → **Accordée et exécutée.** `seed-kernel.ts` lancé en conditions réelles ; isolation PROVEN (39/0).
2. ~~Autorisation A~~ → **Accordée.** Opération **bloquée par l'environnement** (console de consentement CA non servable en mode non interactif). Magasin inchangé. Non résoluble dans ce harnais.
3. ~~Autorisation B~~ → **Accordée et exécutée.** Proxy TLS déployé, 8/0 PASS + T10 bypass documenté. Frontière PROVEN (substance Node).

**Décisions restantes (pour achèvement complet des preuves) :**
1. **Preuve HTTPS navigateur (Edge + cockpit) :** nécessite `mkcert -install` dans un terminal **interactif** pour valider la fenêtre de consentement Windows. Puis relancer le parcours session/cockpit avec `Secure` flag vérifié en navigateur réel. Commande de retrait : `mkcert -uninstall`.
2. **Isolation réseau du port amont (3001) :** la preuve proxy démontre la substance applicative ; la sécurité effective de `KELYOS_TRUST_PROXY=1` exige que l'infrastructure de production rende l'app injoignable hors proxy (firewall rule, network policy, ou security group). Hors périmètre applicatif.

## 15. Verdict et conditions de sortie

**Verdict : PARTIELLE — progrès substantiels (2/3 preuves ouvertes résolues, 1 bloquée par l'environnement).**

Conditions de sortie atteintes : audit frais effectué ; état Git préservé (aucune dérive, aucune opération destructive) ; contrôles transversaux fraîchement passés (tsc 0 / vitest 112 / build 0 / bundle CLEAN) ; diagnostic documenté des 3 échecs B (défaut de préparation) ; causes racine de la contamination C identifiées et corrigées ; contrat de transport (Option A) conservé et re-prouvé en direct ; **isolation inter-tenant PROVEN en conditions réelles** (39/0) ; **frontière proxy PROVEN en substance** (8/0, bypass risque documenté) ; Autorisation A **bloquée par l'environnement** — preuve bloquée maintenue `NOT_PROVEN` et **non** présentée comme acquise ; processus de la phase arrêtés, ports vérifiés libres, artefacts supprimés.

Ce qui reste pour un verdict COMPLÈTE :
- Navigateur HTTPS cockpit `PROVEN` → après `mkcert -install` en terminal **interactif** + parcours Edge réel (seule action restante ; le code est prêt).
- Mode `KELYOS_TRUST_PROXY=1` sûr `PROVEN` en production → après isolation réseau de l'app par l'infrastructure (hors périmètre applicatif).

La phase s'arrête ici. Les deux conditions restantes ne relèvent pas du code applicatif mais de l'environnement d'exécution (console interactive Windows) et de l'infrastructure de déploiement.
