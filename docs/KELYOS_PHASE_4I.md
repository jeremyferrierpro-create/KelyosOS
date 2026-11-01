# KELYOS — PHASE 4I · Rapport final

**Objet :** Validation TLS réelle, cookies `Secure` et frontière de confiance du reverse proxy (continuité stricte 4F/4G/4H).
**Rôle :** Lead Security Engineer / architecte backend Next.js / responsable de validation technique.
**Date de clôture :** 25 octobre 2026.
Ne remplace ni n'écrase `KELYOS_PHASE_4F.md`, `KELYOS_PHASE_4G.md` ni `KELYOS_PHASE_4H.md`.

---

## 1. Résumé exécutif et verdict

**Verdict : PARTIELLE — les deux objectifs phares (B : `Secure` sur vraie HTTPS ; C : frontière proxy prouvée) restent `BLOCKED`, et ce blocage est confirmé comme *réel* dans cet environnement, pas contournable sans autorisation.**

La mission 4I était de transformer les limites `BLOCKED` de la 4H en preuves réelles **lorsque l'environnement autorisé le permet**. Le constat d'inspection est sans équivoque : **aucun moyen TLS autorisé n'existe ici** (§3). Aucun `Secure` sur vraie poignée de main TLS n'a donc pu être prouvé, et **aucune fabrication ni contournement** n'a été tenté (§0.10/§0.11/§3.123) — c'est le résultat correct et exigé.

Ce que la phase **a** réellement établi, avec preuves à l'appui :

- **Objectif D — PROVEN en vif** : sur le chemin par défaut, un client HTTP direct ne peut promouvoir `Secure` par **aucun** en-tête de transfert (`x-forwarded-proto`, `Forwarded:` RFC 7239, valeurs multiples/contradictoires). Le fail-closed 4H est re-prouvé sur trajet réel.
- **Objectif C — caractérisé et prouvé en vif** : `KELYOS_TRUST_PROXY=1` **honore la valeur forwardée verbatim** ; un client **direct** (l'app n'étant joignable qu'en loopback, donc « direct ») envoyant `x-forwarded-proto: https` obtient bien un cookie `Secure`. **Le drapeau n'est donc pas une frontière à lui seul** ; sa sûreté dépend d'une infrastructure (app joignable **uniquement** via un proxy qui **écrase** les en-têtes entrants). Frontière proxy réelle = `BLOCKED` (aucune topologie proxy autorisée). Le risque est désormais **documenté dans le code** (§7/`config.ts`/`cookies.ts`).
- **Objectif E — PROVEN** : toutes les garanties 4F/4G/4H sont re-vérifiées vertes (campagnes A/B/C, refus prod, binding `127.0.0.1`, isolation, absence de fuite).
- **Non-régression — PROVEN** : `tsc` 0 ; Vitest **112** (11 fichiers, `session.test.ts`=27) ; `next build` 0 (1 warning préexistant hors périmètre) ; bundle client **CLEAN** ; aucun commit/push.

Aucun défaut logique de transport n'a été trouvé à corriger : la décision 4H était déjà le bon fail-closed. La contribution 4I est **de la preuve réelle + une caractérisation honnête de la limite proxy + une documentation de risque**, pas une correction.

---

## 2. État Git avant/après (aucun commit)

| Élément | Avant | Après |
|---|---|---|
| Branche | `main` | `main` (inchangée) |
| HEAD | `c200b43` | `c200b43` (inchangé) |
| Commits totaux | 23 | 23 (**0 ajouté**) |
| Commit / push / déploiement / reset | — | **Aucun** (§0.3) |
| `.env.local` | non suivi, **sans** `KELYOS_DEMO_ENABLED`/`KELYOS_TRUST_PROXY`/`KELYOS_COOKIE_SECURE` | **inchangé** → défaut fail-closed |

Le churn auto-infligé à `tsconfig.json` par `next dev` (reformatage + ajout de `.next/dev/dev/types/**/*.ts`) a été **annulé** (`git checkout -- tsconfig.json`) pour que l'arbre ne reflète que les modifications voulues. Les fichiers de cette phase (`src/lib/kernel/*`, `scripts/campagne-*.mjs`, `KELYOS_PHASE_4I.md`) sont **non suivis** (déjà `??`), donc la base non commitée antérieure est préservée intégralement.

---

## 3. Inspection de l'environnement TLS — raison du blocage (Objectif B)

Objectif B exigeait une **vraie** connexion HTTPS avec validation **sans la désactiver** et **sans installer `mkcert`/CA/dépendance** (§0.6/§0.7/§3.119/§3.121). Constat d'inspection :

- `openssl` **absent** du `PATH` (et absent des emplacements Git standard).
- **Aucune** dépendance de fabrication de certificat : `selfsigned`, `node-forge`, `peman`, `@root` = absents de `node_modules`.
- **Aucun** certificat (`*.pem`/`*.crt`/`*.key`) dans le dépôt.
- Node.js v24.21.0 : `crypto` expose `X509Certificate` (**parser uniquement**) et `generateKeyPairSync` (clés) — **mais aucune API native pour signer/mint un certificat X.509**. Fabriquer un certificat ex nihilo reviendrait à réimplémenter une autorité de certification → explicitement hors autorisation.
- Le **seul** chemin HTTPS intégré de Next.js 16.2.6 — `next dev --experimental-https` → `createSelfSignedCertificate()` (`node_modules/next/dist/esm/lib/mkcert.js`) — **télécharge le binaire `mkcert` depuis GitHub** (`releases/.../mkcert-…-windows-…exe`) **puis exécute `mkcert -install`**, qui **installe une autorité racine locale dans le magasin de confiance du système d'exploitation**. C'est précisément ce qu'interdisent §0.6 (infra externe/téléchargement), §0.7 (certificat de confiance système) et §3.121 (ne pas installer mkcert/CA sans autorisation).

**Décision : Objectif B = `BLOCKED`, non contourné.** Aucun téléchargement, aucune installation de CA, aucune validation désactivée, aucun certificat artisanal. La promotion `BLOCKED → PROVEN` requiert **une autorisation explicite** pour l'un de : (a) autoriser `next dev --experimental-https` (télécharge mkcert + installe une CA locale de confiance système), ou (b) fourniture d'une chaîne `openssl`/certificat approuvé + CA de test. Cette autorisation n'est pas accordée par le présent mandat.

---

## 4. Objectif A — architecture de transport réellement supportée

Aucun reverse proxy, conteneur ni configuration TLS n'existe dans le dépôt ; la cible de déploiement est **indéfinie**. Seul le scénario A est réellement présent ; B/C sont déclarables par configuration mais **non démontrables** ici.

| Scénario | Terminaison TLS | Qui connaît le protocole réel | Source de confiance | App joignable directement ? | `Secure` attendu | Config manquante | Statut preuve |
|---|---|---|---|---|---|---|---|
| **A** Dev HTTP loopback | aucune (http) | le serveur (`socket.encrypted`=false) | aucune | oui (loopback) | `false` | n/a | **PROVEN** (vif §6/§7) |
| **B** HTTPS direct à l'app | dans le process Next | l'opérateur (déclaration) | `KELYOS_COOKIE_SECURE` | oui | `true` si force | aucune CA/outil TLS autorisé | logique **PROVEN** ; vraie poignée de main **BLOCKED** |
| **C** HTTPS via reverse proxy | au proxy | le proxy, **si déclaré fiable** | `KELYOS_TRUST_PROXY` → schéma forwardé | **doit être NON** (sinon spoofable) | suit le proxy | aucune topologie proxy | mécanisme **PROVEN** ; frontière réelle **BLOCKED** |
| **D** Prod sans transport fiable | n/a | n/a | n/a | n/a | **aucun cookie** (mint refusé) | n/a | **PROVEN** (vif §8) |

Aucune topologie fictive n'a été créée pour faire passer un test (§2.94).

---

## 5. Modifications réalisées, fichier par fichier

Aucune **logique** de transport n'a été modifiée (la 4H était correcte). Ajouts de preuve et de documentation :

- **`src/lib/kernel/config.ts`** (+9 l., doc uniquement) — le bloc `isTrustedProxyEnabled()` documente explicitement (§7/Obj C) que le drapeau **honore la valeur forwardée verbatim**, qu'un client direct peut la forger, que `Host`/`Origin`/`X-Forwarded-Proto` **ne sont pas** des preuves d'identité du proxy, et que son usage sûr exige une infra (app joignable **uniquement** via un proxy qui **écrase** les en-têtes). « Risque documenté, pas une config de prod recommandée ».
- **`src/lib/kernel/cookies.ts`** (+5 l., commentaire uniquement) — caveat 4I sur l'étape 3 de `isSecureRequest()` : la confiance proxy n'est sûre que derrière une topologie non-directement-joignable ; non auto-vérifiable par l'app.
- **`src/lib/kernel/session.test.ts`** (+1 cas, 26→27) — cas **CONTRACT-PROVEN** : drapeau posé, une valeur forwardée forgée est honorée (`isSecureRequest` → `true`), ce qui **prouve que le drapeau n'est pas suffisant seul**.
- **`scripts/campagne-c-security.mjs`** (+1 contrôle HTTP réel) — en-tête `Forwarded: proto=https` forgé, proxy non déclaré → cookie **NON** `Secure` (Obj D, variante RFC 7239).

Non modifiés : `session.ts`, `auth.ts`, `token.ts`, la route `/api/session`, la route cockpit, l'UI, `package.json`, `launch.ts`, `next.config.ts`. **Aucune dépendance ajoutée, aucune migration, aucun téléchargement, aucune installation de CA.**

---

## 6. Preuves en vif — transport HTTP réel (Objectifs C & D)

Sonde `curl.exe` sur le serveur de dev lié à `127.0.0.1:3000`, `KELYOS_DEMO_ENABLED=1`. Le port et le processus ont été vérifiés libres avant démarrage (§1). Jetons bruts **non consignés** (§0.5).

| Probe (trajet HTTP réel) | Flag | Attribute `Secure` ? | Conclusion | Statut |
|---|---|---|---|---|
| http nu | défaut | **absent** | contrat A | PROVEN |
| http + `x-forwarded-proto: https` forgé | défaut | **absent** | spoof fermé | PROVEN |
| http + `Forwarded: for=…;proto=https` forgé | défaut | **absent** | spoof RFC 7239 fermé | PROVEN |
| http + `x-forwarded-proto: https,http` contradictoire | défaut | **absent** | aucune valeur ne promeut | PROVEN |
| http nu | `KELYOS_TRUST_PROXY=1` | **absent** | http réel respecté | PROVEN |
| http + `x-forwarded-proto: https` **de la part d'un client DIRECT** | `KELYOS_TRUST_PROXY=1` | **PRÉSENT** | **le drapeau n'est pas une frontière** (spoof direct possible) | PROVEN |

Lecture honnête du dernier cas : forger `Secure` sur une connexion http **ajoute** l'attribut (sens *fail-safe* pour la confidentialité — un navigateur ne renvoie pas un cookie `Secure` sur http) ; cela ne **dégrade** jamais un cookie devant être `Secure` sur une vraie HTTPS (ce rôle appartient au proxy qui écrase l'en-tête). La conclusion de sécurité est donc : **`KELYOS_TRUST_PROXY=1` seul n'apporte aucune garantie** ; il n'est correct que si l'app n'est pas directement joignable et si le proxy réécrit l'en-tête — conditions d'infrastructure **non réunies/prouvées ici** → frontière proxy `BLOCKED`.

---

## 7. Résultats — Campagne C (sécurité, transport, production)

**Campagne C HTTP réel : PASS=23 FAIL=0** sur le serveur de dev par défaut, incluant le nouveau contrôle `Forwarded:` (RFC 7239) et les contrôles 4H/4F (attributs cookie, Host LAN forgé → 403, Origin hostile/cross-site → 403, 401 sans cookie, isolation inter-tenant 404, BFF ignore bearer étranger, aucune fuite secret/stack).

**Production réelle** (`next build` puis `next start -H 127.0.0.1 -p 3100`, `NODE_ENV=production`, `KELYOS_DEMO_ENABLED=1` **forcé**) :

| Vérification | Résultat | Statut |
|---|---|---|
| `netstat -ano` | **uniquement** `TCP 127.0.0.1:3100 … LISTENING` (ni `0.0.0.0`, ni `[::]`) | PROVEN |
| `POST /api/session` | **403 Forbidden**, **aucun `Set-Cookie`** | PROVEN |
| `POST /api/session` + `x-forwarded-proto: https` forgé | même **403**, aucun cookie | PROVEN |
| `GET /api/cockpit/missions` | **401** | PROVEN |
| `curl` LAN `192.168.56.1:3100` | code HTTP `000`, `exit=7` (TCP refusé — binding loopback) | PROVEN |

Serveurs **arrêtés proprement** ; `netstat` post-arrêt : **aucun listener résiduel**.
**Bundle scan** (`.next/static/**/*.js`, motifs `KELYOS_RUNTIME_SECRET`/`tokenHash`/`kelyos_session=<hex>`/clé privée) : **CLEAN**.

---

## 8. Résultats — Campagne A (navigateur réel) & Campagne B (intégration/persistance/résilience)

- **Campagne A — PASS=11 FAIL=0** (Edge via `puppeteer-core`, dépendance déjà présente). Le `Secure` reste absent sur http local (cohérent contrat A). Les sous-tests **HTTPS navigateur** de §8-A sont **BLOCKED** (pas de TLS autorisé, §3) et **n'ont pas été remplacés par du simulé**.
- **Campagne B — tous verts** contre le Neon de développement, après resamorçage **additif/idempotent** (`seed-kernel.ts`, démo uniquement, jamais prod) :
  - Cockpit gouverné : **39/39** (mint + `Secure` absent en http + persistance Neon relue + CAS 409 + refus sans cookie + origine hostile 403 + bearer étranger 401 + **isolation inter-tenant 404** + purge cookie/révocation ciblée).
  - Résilience : **14/14** (jetons distincts hachés, création concurrente idempotente, une seule transition terminale gagnante, état relu après perte de réponse, révocation ciblée laissant la session #2 valide).
  - P1/P2 : **27/27** ; Exécution : **23/23**.

Aucune garantie exactly-once ni reprise transactionnelle n'est affirmée ; l'indisponibilité réelle de Neon n'a **pas** été provoquée (base partagée) → reste `CONTRACT-PROVEN` (mock) en §10.

---

## 9. Non-régression (ré-exécutée à froid, non recopiée)

| Commande | Exit | Résultat |
|---|---|---|
| `node node_modules\typescript\bin\tsc --noEmit` | 0 | aucune erreur |
| `node node_modules\vitest\vitest.mjs run` | 0 | **11 fichiers / 112 tests** (`session.test.ts`=27) |
| `node node_modules\next\dist\bin\next build` | 0 | compile ; **1 warning préexistant** `api/dwwm` (hors périmètre, signalé non corrigé) |
| Campagnes A/B/C | 0 | 11 · 39/14/27/23 · 23 |
| Bundle scan | — | CLEAN |

---

## 10. Matrice des preuves (statut + environnement + méthode)

| Capacité | Environnement | Méthode | Statut |
|---|---|---|---|
| En-tête forwardé d'un client direct ne promeut pas `Secure` (défaut) | dev HTTP réel + prod réel | curl/netstat | **PROVEN** |
| `Forwarded:` RFC 7239 forgé ignoré (défaut) | dev HTTP réel | curl | **PROVEN** |
| Valeurs multiples/contradictoires ignorées (défaut) | dev HTTP réel | curl | **PROVEN** |
| Décision `Secure` par config serveur explicite (force / proxy déclaré) | dev HTTP réel | curl | **PROVEN** (logique d'arête) |
| **`Secure` sur VRAIE poignée de main TLS** | — | — | **BLOCKED** (aucun moyen TLS autorisé : mkcert/CA/openssl/dépêche §0.6/§0.7/§3.121) |
| **Vraie négociation TLS observée** | — | — | **BLOCKED** (prérequis certificat non autorisé) |
| Frontière proxy : app joignable uniquement via proxy réécrivant l'en-tête | — | — | **BLOCKED** (aucune topologie proxy autorisée) |
| Spoof `Secure` possible en client direct **quand le drapeau est posé** | dev HTTP réel | curl | **PROVEN** (caractérise la limite ; drapeau ≠ frontière) |
| Cookie `HttpOnly`/`SameSite=Lax`/`Path=/`/`Max-Age` borné | navigateur réel + HTTP réel | campagne A/C | **PROVEN** |
| Aucun jeton dans JSON/bundles | prod build + scan | grep | **PROVEN** |
| Session insérée avant émission ; pas de cookie si échec/refus | Neon dev | campagne B | **PROVEN** |
| Expiration + révocation **ciblée** ; session #2 survivante | Neon dev | campagne B | **PROVEN** |
| Isolation inter-tenant (404) | Neon dev | campagne B/C | **PROVEN** |
| Indisponibilité magasin → 503 fail-closed | unit (mock) | vitest | **CONTRACT-PROVEN** |
| Refus démo en prod (403, sans cookie) même flag forcé | prod réel | curl | **PROVEN** |
| Binding `127.0.0.1` ; LAN injoignable | netstat + curl | réel | **PROVEN** |
| exactly-once / retry transactionnel | — | — | **NOT_PROVEN** (hors périmètre) |
| Authentification réelle | — | — | **BLOCKED** (hors périmètre) |

---

## 11. Limites, dépendances manquantes, risques résiduels

- **TLS réel absent (Objectif B)** — Dépendance manquante : un moyen TLS **autorisé** (CA locale/`mkcert`, ou `openssl` + certificat, ou terminaison approuvée). Décision requise de l'utilisateur. Tant qu'elle manque, `Secure` sur vraie HTTPS et « vraie négociation TLS » demeurent `BLOCKED`. **Risque résiduel :** non quantifiable sur HTTPS réel ici, mais le fail-closed http (chemin par défaut) est prouvé sûr.
- **Frontière proxy (Objectif C)** — `KELYOS_TRUST_PROXY=1` n'est pas une frontière ; il ne doit être activé que lorsque l'infra garantit (1) app non directement joignable (bind loopback/UDS derrière le proxy) et (2) proxy écrasant les en-têtes forwardés entrants. **Cette infra n'existe pas/ n'est pas prouvée ici** → `BLOCKED`. **Risque résiduel :** si le drapeau est activé avec une app directement exposée, un client peut forcer `Secure` (sens fail-safe, pas de dégrade) — documenté dans le code.
- **Indisponibilité magasin = `CONTRACT-PROVEN`** (mock) ; panne Neon réelle non provoquée (sécurité de la base partagée).
- **Unverified-by-design :** exactly-once, reprise transactionnelle, workers/files.

---

## 12. Combinaisons de configuration & comportement (Objectif F)

| Configuration | Effet sur `Secure` | Usage attendu | Verdict |
|---|---|---|---|
| aucune des deux | `false` (chemin par défaut, ignore tout en-tête forwardé) | Dev HTTP loopback (A) | **Recommandé / fail-closed** |
| `KELYOS_COOKIE_SECURE=1` | `true` (force, indépendant de tout en-tête) | Déploiement HTTPS direct (B) | **Sûre** si le transport est réellement HTTPS |
| `KELYOS_TRUST_PROXY=1` | `nextUrl.protocol === "https:"` (honneur verbatim) | Derrière proxy déclaré fiable (C) | **Risque** si l'app est directement joignable ; exige infra |
| `KELYOS_TRUST_PROXY=1` **sans** protection réseau | spoofable par client direct (prouvé §6) | — | **Invalide sans frontalière réseau** |
| valeur malformée (`yes`, `0`, vide) | traitée `false` (parsif strict `"1"`/`"true"`) | — | **Fail-closed** |
| prod, `KELYOS_DEMO_ENABLED=1` forcé | mint refusé (403), aucun cookie | — | **Fail-closed (D)** |

`.env.local` n'a **pas** été modifié ; les drapeaux n'ont été passés qu'en process-env des serveurs de test (§0.5).

---

## 13. Écarts avec les phases 4F/4G/4H

1. La 4H avait **corrige** le spoof et marqué le `Secure`-sur-vraie-TLS `BLOCKED`. La 4I **confirme** que ce blocage est réel dans cet environnement (inspection `mkcert.js`/`openssl`/`node:crypto`) et ne le lève pas, faute d'autorisation — conformément à §3.123 (« ne pas contourner »).
2. La 4H présentait `KELYOS_TRUST_PROXY` comme mécanisme honorant le proxy. La 4I **caractérise sa limite** : non suffisant seul, spoofable en client direct (prouvé en vif), et **documente le risque dans le code** (§7/`config.ts`).
3. Aucun défaut de logique découvert : la décision 4H reste inchangée ; la 4I ajoute preuve (`Forwarded`), test de contrat (honneur verbatim) et documentation de risque.
4. Compte Vitest : **111 (4H) → 112 (4I)** (+1 cas transport). Non recopié : ré-exécuté.

---

## 14. Commandes exécutées et codes de sortie (sans secrets)

```
git rev-parse --short HEAD                     # c200b43  (23 commits, 0 ajouté)
node node_modules\typescript\bin\tsc --noEmit  # exit 0
node node_modules\vitest\vitest.mjs run        # exit 0 (112 tests)
node node_modules\next\dist\bin\next build     # exit 0 (1 warning préexistant api/dwwm)
node node_modules\next\dist\bin\next dev -H 127.0.0.1 -p 3000     # KELYOS_DEMO_ENABLED=1 ; puis +KELYOS_TRUST_PROXY=1
node node_modules\next\dist\bin\next start -H 127.0.0.1 -p 3100   # NODE_ENV=production, KELYOS_DEMO_ENABLED=1
node node_modules\tsx\dist\cli.mjs scripts/seed-kernel.ts         # fixtures démo (additif, idempotent)
node scripts\campagne-a-browser.mjs       # exit 0 (11/11)
node scripts\campagne-b-cockpit.mjs       # exit 0 (39/39)
node scripts\campagne-b-resilience.mjs    # exit 0 (14/14)
node scripts\campagne-b.mjs               # exit 0 (27/27)
node scripts\campagne-b-execute.mjs       # exit 0 (23/23)
node scripts\campagne-c-security.mjs      # exit 0 (23/23)
netstat -ano -p TCP | Select-String ':3100' # 127.0.0.1 uniquement, LISTENING
git checkout -- tsconfig.json              # annulation du churn auto next dev
```
Aucun jeton, cookie, secret ni valeur sensible n'est consigné ici ni dans ce rapport.

---

## 15. Recommandation de phase suivante (sans l'implémenter)

1. **Décision d'autorisation TLS** — approuver un moyen TLS réel (CA locale/`mkcert` ou `openssl` + certificat approuvé, ou terminaison autorisée) pour élever l'Objectif B de `BLOCKED` → `PROVEN` (vraie négociation + observation `Set-Cookie Secure`). Ne pas le faire sous ce mandat (§0.6/§0.7).
2. **Topologie proxy explicite** — si un reverse proxy est retenu, prouver que l'app n'est joignable **que** via celui-ci et que le proxy **écrase** `X-Forwarded-Proto`/`Forwarded` ; alors seulement valider la frontière C.
3. **Authentification réelle** — phase distincte ; hors périmètre 4I.

**Arrêt impératif après la Phase 4I** (§0.13/§13) : aucune tâche suivante (ni l'authentification réelle, ni l'installation d'une CA/TLS) n'est engagée.

**Verdict final : PARTIELLE.** Les garanties de transport fail-closed, les cookies sur le chemin réel, le refus de production et la préservation 4F/4G/4H sont **PROVEN** ; les deux objectifs phares exigeant une infrastructure TLS/proxy — `Secure` sur vraie HTTPS (B) et frontière de confiance du proxy (C) — restent **BLOCKED** et requièrent une autorisation que ce mandat ne donne pas.
