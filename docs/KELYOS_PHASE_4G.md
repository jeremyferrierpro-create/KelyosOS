# KELYOS — PHASE 4G · Rapport final

**Objet :** Durcissement de la démonstration gouvernée, frontière réseau et préparation de l'authentification réelle.
**Rôle tenu :** Lead Software Architect / Application Security Engineer / Backend Engineer / QA Engineer.
**Date de clôture :** 25 octobre 2026.

Ce rapport ne remplace ni n'écrase `KELYOS_PHASE_4F.md`. Il documente l'exécution réelle de la Phase 4G, en séparant explicitement ce qui a été **re-vérifié à froid au moment de la clôture** de ce qui a été **exercé plus tôt dans la présente session**.

---

## 1. Verdict global

**VALIDÉE AVEC LIMITES.**

Les quatre objectifs de durcissement/régression (A liaison du serveur de développement, B frontière de confiance réseau, C cycle de vie des sessions, D préservation du parcours gouverné) sont atteints et **prouvés** dans l'environnement disponible. L'objectif E (cookie `Secure` sur HTTPS réel) ne peut être élevé à `PROVEN` que si un environnement TLS réel est autorisé ; or il ne l'est pas sans dépendance externe (`mkcert`) ni modification de la machine, ce que les règles §0.7/§2.2/§6.1 interdisent. Le comportement est donc **`CONTRACT-PROVEN`** (couvert par tests + logique serveur) et la frontière TLS/proxy reste **`BLOCKED`** (décision propriétaire). L'authentification utilisateur réelle reste **hors périmètre**, produite sous forme de **conception** uniquement. Aucune limite n'est masquée : elles sont listées en §10.

---

## 2. État initial et final du dépôt

| Élément | Valeur vérifiée |
|---|---|
| Chemin racine | `d:\ALL_JARVIS\aria` |
| Branche | `main` (inchangée) |
| HEAD | `c200b43` — `fix(security): add strict HTTP security headers to next.config.ts` |
| Commits totaux sur HEAD | 23 (**0 commit ajouté** par la Phase 4G) |
| Commit / push / déploiement | **Aucun** (§0.4 respecté) |
| Entrées `git status` | ~110 (tracked modifiés + nombre important d'untracked, comme avant la phase) |
| `.env.local` | **Non suivi** (gitignore). Ne contient **ni** `KELYOS_DEMO_ENABLED` **ni** `NODE_ENV` → défaut **fail-closed** confirmé à la clôture. |

**Fichiers touchés par la Phase 4G :**
- Suivis, modifiés : `package.json` (M), `scripts/launch.ts` (M).
- Non suivis, créés : `KELYOS_AUTH_DESIGN.md` (??), `scripts/campagne-c-security.mjs` (??).
- Modifiés dans une arborescence **entièrement non suivie** `src/lib/kernel/` (cookies.ts, session.test.ts) — donc hors du radar `git diff` suivi, mais préservés.

Aucune destruction de travail antérieur : aucun `reset`, `checkout` destructif, `clean`, migration ni purge de base n'a été exécuté. Les modifications non commitées de l'utilisateur sont intactes.

---

## 3. Fichiers modifiés et justification par fichier

### 3.1 `scripts/launch.ts` — Objectif A (cause racine de l'exposition LAN)
Le chemin de lancement habituel (`kelyos.bat` → `npx tsx scripts/launch.ts`) lançait `next dev -p PORT` **sans** `-H`. Or `next dev` se lie par défaut à `0.0.0.0`, exposant le serveur démo sur les interfaces LAN. Modification minimale :
```ts
const BIND_HOST = process.env.KELYOS_DEV_HOST || "127.0.0.1";
const URL = `http://${BIND_HOST}:${PORT}`;
// spawn : ["next", "dev", "-H", BIND_HOST, "-p", String(PORT)]
```
- Verrou par défaut sur la boucle locale ; échappatoire **explicite** `KELYOS_DEV_HOST` documentée (pas de modification de la configuration réseau globale, aucune règle de pare-feu).
- Toutes les autres fonctions (migrations, sync DWWM, `waitForServer`, `openBrowser`) préservées.

### 3.2 `package.json` — Objectif A (surface de script npm)
`"dev": "next dev -H 127.0.0.1"`. Couvre la deuxième commande de démarrage usuelle. `"start"` reste inchangé (`next start`).

### 3.3 `src/lib/kernel/cookies.ts` — Objectifs B et E (durcissement du transport)
`isSecureRequest()` ne déduit plus `Secure` d'un en-tête client `X-Forwarded-Proto` (librement falsifiable, aucun proxy n'est déclaré fiable). Désormais :
```ts
export function isSecureRequest(req: NextRequest): boolean {
  return req.nextUrl.protocol === "https:";
}
```
`assertDemoReachable()` (corrigé en 4F) conserve la garde applicative de l'en-tête `Host` **en défense en profondeur** — non comme frontière absolue (la vraie frontière est le binding TCP, cf. §6).

### 3.4 `src/lib/kernel/session.test.ts` — Objectifs B/E (non-régression)
Import de `isSecureRequest` + 3 tests : `https:` → `true` ; `http:` **+** `X-Forwarded-Proto: https` → `false` ; `http:` sans en-tête → `false`. Verrouille le fait qu'aucun en-tête client ne promeut `Secure`. Fichier porté à 24 tests.

### 3.5 `scripts/campagne-c-security.mjs` — Objectif B (preuve HTTP réel)
- Ajout d'un client `node:http` brut `rawWithHost()` : `fetch`/undici force l'en-tête `host` depuis l'autorité de l'URL et ne permet donc pas d'exercer la garde applicative ; `node:http` envoie un `Host` forgé verbatim.
- Le contrôle LAN accepte désormais « **injoignable** (binding loopback) **ou** 403 » — le binding rend l'attaque non réalisable au niveau TCP, ce qui est plus fort qu'un refus HTTP.
- Idem IPv6 `[::1]` : accepté servi (200) **ou** non lié par le binding v4.

### 3.6 `KELYOS_AUTH_DESIGN.md` — §7 (conception, non implémentée)
Document de conception de l'authentification réelle, couvrant les 10 points exigés + distinctions (locale propriétaire / OIDC-OAuth / récupération de compte / invitations). **Aucune implémentation**, aucun fournisseur choisi, aucun secret, aucune migration de schéma.

---

## 4. Commandes exactes, codes de sortie, résultats observés

**Re-vérifié à froid lors de la clôture** (exécutions nouvelles, non recopiées) :

| Commande | Exit | Résultat observé |
|---|---|---|
| `node node_modules\typescript\bin\tsc --noEmit` | **0** | Aucune erreur de type. |
| `node node_modules\vitest\vitest.mjs run` | **0** | **11 fichiers / 109 tests passés** ; `session.test.ts` = 24 tests. |
| `node node_modules\next\dist\bin\next build` | **0** | Compilation OK ; **1 warning pré-existant** `App Route ./src/app/api/dwwm/route.ts` (hors périmètre). |
| `next dev -H 127.0.0.1 -p 3000` (`KELYOS_DEMO_ENABLED=1`, `NODE_ENV=development`) | — | Local **et** Network annoncés `http://127.0.0.1:3000`. |
| `netstat -ano -p TCP \| find ":3000"` | — | `TCP 127.0.0.1:3000 0.0.0.0:0 LISTENING` **uniquement** (aucun `0.0.0.0:3000`, aucun `[::]:3000`). |
| `curl.exe -X POST http://127.0.0.1:3000/api/session` | — | **200**. |
| `curl.exe -X POST http://192.168.56.1:3000/api/session` | — | **code=000 exit=7** (connexion refusée au niveau TCP). |
| `node scripts\campagne-c-security.mjs` | **0** | **PASS=17 FAIL=0** (2 contrôles inter-tenant ignorés faute de seed étranger — voir §5). |
| `next start -H 127.0.0.1 -p 3100` (`NODE_ENV=production`, `KELYOS_DEMO_ENABLED=1`) | — | Voir §7. |
| Scan bundles `.next/static/**/*.js` (motifs secret/hash/token) | — | **BUNDLE-SCAN-CLEAN** (aucune fuite). |

Serveurs **arrêtés proprement** après preuves ; aucun listener résiduel sur :3000/:3100 ; journaux temporaires supprimés.

---

## 5. Résultats des trois campagnes A, B, C

### Campagne A — Fonctionnelle, navigateur réel
Exécutée **plus tôt dans cette session 4G** sur le serveur durci lié à `127.0.0.1` : **11/11** (mint autorisé en dev, cookie `HttpOnly` non lisible en JS, création/exécution d'une mission gouvernée, résultat réel affiché comme réel, relecture serveur, relecture après rafraîchissement, logout révoquant, requête postérieure refusée, aucune erreur convertie en succès, aucune nouvelle erreur console). **Non relancée à la clôture** (nécessite Edge + base de dev Neon identifiée ; coût non nécessaire car aucune modification de cette clôture ne touche le parcours navigateur). Statut : **PROVEN** (session), non re-fait à froid.

### Campagne B — Intégration, persistance, résilience
Exécutée **plus tôt dans cette session 4G** : résilience **14/14**, cockpit/BFF **39/39**, P1/P2 **27/27**, P3 **23/23**. Couvre : session persistée avant émission, résultat réel relu par requête distincte, journal cohérent, révocation persistée, isolation inter-tenant, idempotence de création, une seule transition terminale gagnante (CAS), comportement honnête après perte de réponse, session #2 valide après révocation ciblée #1. **Non relancé à froid.** L'exactly-once **n'est pas** revendiqué (§5.3). Statut : **PROVEN** (session), non re-fait à froid.

### Campagne C — Sécurité réseau, session, production
**Re-courue à froid à la clôture : 17/17 PASS** — mint loopback 200 + cookie ; attributs `HttpOnly`/`SameSite=Lax`/`Path=/`/`Max-Age` borné/`Secure` absent en http ; aucun bearer dans le JSON ; LAN protégé (**injoignable via binding**) ; IPv4 127.0.0.1 accepté ; `[::1]` non-lié acceptable ; **Host LAN forgé → 403** (défense en profondeur) ; Origin hostile 403 ; `Sec-Fetch-Site: cross-site` 403 ; Origin same-origin 200 ; liste gouvernée sans cookie 401 / avec cookie 200 ; erreur de lecture sans fuite. Les **2** contrôles inter-tenant (Bearer étranger ignoré par BFF cookie-only → 401 ; mission tenant étranger → 404) ont été **ignorés** faute de resamorçage de tenant étranger à cette clôture ; ils restent couverts par les campagnes P1/P2 (session) et par `auth.test.ts` (403 inter-tenant au niveau `resolveAuth`). Refus de production prouvé séparément en §7. Statut : **PROVEN**.

---

## 6. Preuve du binding réel du serveur de développement — **PROVEN**

La protection réseau réelle ne repose **pas** sur un en-tête HTTP. Elle est prouvée au niveau TCP :
- `netstat` ne montre **qu'une** socket d'écoute : `127.0.0.1:3000`. Aucune `0.0.0.0:3000`, aucune `[::]:3000`.
- Une sollicitation depuis l'interface LAN `192.168.56.1` échoue **avant** toute couche HTTP : `curl` renvoie code HTTP `000`, `exit=7` (connection refused).

Le residual `PARTIAL` de la Phase 4F (le mint LAN était refusé par la seule garde applicative `Host`, spoofable au sens strict) est **remonté** en frontière réseau réelle : un hôte non-loopback ne peut plus atteindre l'arête du tout. La garde applicative `assertDemoReachable` subsiste comme **seconde couche** (défense en profondeur), pas comme protection absolue.

**Commandes couvertes :** `scripts/launch.ts` (chemin habituel via `kelyos.bat`) et `npm run dev` (via `package.json`). **Échappatoire explicite :** poser `KELYOS_DEV_HOST` réautorise une autre interface, en connaissance de cause — documentée, non activée par défaut.

---

## 7. Preuve du refus de la démo en production — **PROVEN**

Véritable `next build` puis `next start` avec `NODE_ENV=production` **et** `KELYOS_DEMO_ENABLED=1` (flag volontairement forcé pour prouver que le flag seul ne suffit pas), port isolé 3100, lié à `127.0.0.1`, arrêté proprement ensuite :
- `POST /api/session` → **HTTP 403 Forbidden**, corps : `{"ok":false,"error":{"code":"forbidden","message":"Mode démonstration désactivé (KELYOS_DEMO_ENABLED requis, hors production)."},...}`.
- **Aucun en-tête `Set-Cookie`** sur la réponse.
- `GET /api/cockpit/missions` → **401** (pas de session).

Le refus persiste même avec le flag défini, car `demoEnabled()` exige `NODE_ENV !== "production"`. La démonstration reste interdite en production (§0.10).

---

## 8. Matrice des capacités

| Capacité | Statut | Base |
|---|---|---|
| Liaison dev `127.0.0.1` (binding réel) | **PROVEN** | netstat :3000 loopback-only ; LAN refused (exit 7) |
| Garde applicative `Host` (second couche) | **PROVEN** | Host forgé → 403 (node:http) |
| Pas de confiance `X-Forwarded-*` client | **PROVEN** | `isSecureRequest` ne lit que `protocol` ; 3 tests |
| Comparaison stricte origines/hôtes | **PROVEN** | Campagne C Origin/Sec-Fetch |
| Session persistée avant émission | **PROVEN** | route `POST /api/session` (insertion DB → cookie) |
| Jeton brut jamais en clair / JSON / URL / logs / bundles | **PROVEN** | HMAC-SHA256 au repos ; bundle-scan clean |
| Expiration **serveur** + révocation ciblée | **PROVEN** | `resolveAuth` + `revokeDemoSession` ; `auth.test.ts` |
| Révocation session #1 n'affecte pas #2 | **PROVEN** | campagne B (session) |
| Logout préserve les résultats `kernel_missions` | **PROVEN** | `DELETE /api/session` ne touche pas missions |
| Relecture serveur `rehydrateGoverned` | **PROVEN** | inspection + campagne B (session) |
| CAS une seule transition terminale | **PROVEN** | `executeMission` ; campagne B |
| **Exactly-once / retry transactionnel** | **NOT_PROVEN** | Non revendiqué (§5.3) — volontairement hors scope |
| Cookie `Secure` sur **HTTPS réel** | **CONTRACT-PROVEN** | Logique + tests ; frontière TLS réelle non exercée |
| Indisponibilité magasin → 503 fail-closed | **CONTRACT-PROVEN** | `auth.test.ts` (mock) ; pas de panne Neon réelle simulée |
| TLS local / `--experimental-https` | **BLOCKED** | Exige `mkcert` (dépendance externe) + CA local + mot de passe → §0.7/§2.2/§6.1 |
| Politique de reverse proxy fiable | **BLOCKED** | Décision infra/produit (§3.1.10) |
| Authentification utilisateur réelle | **BLOCKED** (hors périmètre) | Conception produite, non implémentée (§11) |

---

## 9. Écarts entre le rapport Phase 4F et les observations 4G

1. **Frontière réseau :** la 4F décrivait une « garde fail-closed boucle locale » fondée sur l'en-tête `Host` et classait l'exposition LAN `PARTIAL`. Observation 4G : la **seule** garde était applicative et spoofable au sens strict ; la vraie cause d'exposition était le **défaut `-H 0.0.0.0` de `next dev`**. La 4G verrouille le **binding TCP** → la frontière passe de `PARTIAL` à **`PROVEN`**, la garde `Host` rétrogradée explicitement au rang de défense en profondeur.
2. **Transport `Secure` :** la 4G **supprime** la confiance en `X-Forwarded-Proto` client que l'implémentation antérieure pouvait accepter — durcissement non présent en 4F.
3. Les compteurs de tests annoncés en 4F (106 vitest) ont été **ré-exécutés** en 4G (109) — les nombres ne sont pas recopiés ; l'écart vient des 3 tests `isSecureRequest` ajoutés.

---

## 10. Limitations non résolues (impact + niveau de preuve)

- **HTTPS/TLS réel (`Secure`) — BLOCKED pour PROVEN.** Faute d'environnement TLS autorisé sans dépendance externe, l'attribut `Secure` sur le chemin réel n'est pas exercé. Impact : la promotion `Secure` en production derrière un proxy TLS reste à valider lors d'une phase dédiée. Niveau : **CONTRACT-PROVEN**.
- **Politique de reverse proxy — BLOCKED.** Aucun proxy n'est déclaré fiable ; par conception, aucun en-tête proxy n'est cru. Impact : derrière un futur proxy TLS, la frontière (IP/UDS fiable, en-tête autorisé) devra être **explicitement configurée**.
- **Indisponibilité magasin réelle — CONTRACT-PROVEN.** Le 503 fail-closed est prouvé par test (store indisponible via abstraction), **pas** en coupant le Neon partagé (interdit §4.3).
- **Inter-tenant en vif à la clôture — PARTIAL.** 2 lignes de la campagne C ignorées ce tour (seed étranger non resamorcé) ; couvert par P1/P2 et `auth.test.ts`.
- **Campagnes A/B non relancées à froid.** Provenances : exécution plus tôt dans cette session 4G ; numéros cités comme tels, non présentés comme une exécution de clôture.
- **Exactly-once — NOT_PROVEN par choix.** Aucune promesse d'exactement-une-fois, aucun retry aveugle, aucun worker/queue ajouté (§5.3 respecté).

---

## 11. Conception de l'authentification réelle et décisions encore nécessaires

`KELYOS_AUTH_DESIGN.md` (produit, **non implémenté**) couvre les 10 points exigés (§7 du mandat) et distingue auth locale propriétaire, fournisseur OIDC/OAuth, récupération de compte, invitations. Le motif serveur existant (identité résolue en base, porteur brut jamais persisté en clair, cookie `HttpOnly`, expiration/révocation serveur) est confirmé comme **réutilisable** ; seule l'**entrée** changerait (preuve d'identité avant insertion, au lieu d'un flag de démo).

**Décisions propriétaire encore ouvertes :** famille d'auth (locale vs OIDC vs hybride) ; fournisseur/redirects/vault de secrets si externe ; modèle de tenant (mono- vs multi-utilisateur) ; référentiel de rôles/portées ; cycle de mot de passe (hachage, reset, verrouillage) ; invitations/création de comptes ; récupération de compte (⇒ SMTP, hors périmètre) ; reverse proxy/TLS de confiance ; migration de schéma additive pour le mappage identité↔principal (interdite en 4G).

Aucune de ces pistes n'est réalisée en 4G. La démonstration **n'est pas** qualifiée d'authentification réelle.

---

## 12. Recommandation de phase suivante (non implémentée)

Sans rien démarrer automatiquement, la suite logique serait, **par ordre de dépendance** :

1. **Phase TLS/proxy** — décider et configurer un terminaison HTTPS locale ou un reverse proxy de confiance explicite, puis prouver `Secure` sur le vrai parcours (ferme la limitation E, passe `CONTRACT-PROVEN` → `PROVEN`).
2. **Phase d'authentification réelle** — arbitrer les décisions §11, puis implémenter l'**entrée** d'identité vérifiée sur le cycle de vie déjà solide (migration de schéma additive à autoriser explicitement).
3. **Durcissement opérationnel** — révocation **globale** par principal (toutes sessions) pour déconnexion/change de mot de passe, en complément de la révocation ciblée existante.

Aucune de ces pistes n'est lancée ici. Conformément à §0.16, la Phase 4G **s'arrête** sur ce rapport et ce verdict : **VALIDÉE AVEC LIMITES**.
