# KELYOS — PHASE 4F · Rapport de consolidation

**Objet :** preuve navigateur RÉELLE, résilience, et vérification de sécurité réseau/session/production du parcours gouverné démo.

`cockpit → session démo contrôlée → BFF → kernel → outil réel → persistance Neon → relecture → révocation`

---

## 1. Statut global

**VALIDÉE** pour le périmètre de démonstration gouvernée.

- Le parcours utilisateur est désormais prouvé dans un **vrai navigateur automatisé** (Edge via `puppeteer-core`, déjà présent — aucune dépendance ajoutée) : §4.
- La persistance, la relecture et la révocation passent sur **Neon réel** : §5, §6.
- **Aucun résultat simulé** n'est présenté comme réel ; les cas de panne (erreur réseau, démo désactivée, perte de réponse, concurrence) produisent un comportement **honnête** : §5, §7.
- Le refus de la démo en **production** est maintenant prouvé par un **véritable démarrage local de production** (`next build` + `next start`, `NODE_ENV=production`) — statut relevé de `CONTRACT-PROVEN` à `PROVEN` : §9.
- **Un défaut réseau reproductible** (§6.2) a été découvert et corrigé, avec test de non-régression : §10.
- L'authentification utilisateur réelle reste **BLOCKED** (hors périmètre).
- `KELYOS_DEMO_ENABLED` est **absent** de `.env.local` (fail-closed) ; **aucun commit, push ou déploiement** ; HEAD inchangé.

---

## 2. État du dépôt — avant et après

| | Avant Phase 4F | Après Phase 4F |
|---|---|---|
| Branche / HEAD | `main` @ `c200b43` | `main` @ `c200b43` (**aucun commit**) |
| Entrées modifiées/non suivies | ~105 (travaux 4C–E préservés) | 108 (travaux préservés + scripts/harness 4F) |
| `.env.local` | sans activeur démo | **sans activeur démo** (fail-closed) ; gitignoré |
| Outillage navigateur | `puppeteer-core ^25.1.0` présent (non exploité pour la preuve) | exploité pour la preuve réelle (Edge) |

Aucune donnée supprimée, aucune réinitialisation, aucune migration, aucun code OS2, aucune refonte visuelle du cockpit.

---

## 3. Commandes exécutées et codes de sortie

| Commande | Résultat | Code |
|---|---|---|
| `node node_modules\typescript\bin\tsc --noEmit` | aucune erreur | `0` |
| `node node_modules\vitest\vitest.mjs run` | 11 fichiers / **106 tests passés** | `0` |
| `node node_modules\next\dist\bin\next build` | **Compiled successfully** · 12 routes Phase 4 · 1 avertissement préexistant (`api/dwwm`, hors périmètre) | `0` |
| `node scripts/campagne-a-browser.mjs` (nominal) | **11/11** | `0` |
| `INJECT_NETWORK_ERROR=1 …campagne-a-browser.mjs` | **5/5** | `0` |
| `EXPECT_DEMO_DISABLED=1 …campagne-a-browser.mjs` | **4/4** | `0` |
| `node scripts/campagne-b-resilience.mjs` | **14/14** | `0` |
| `node scripts/campagne-b-cockpit.mjs` | **39/39** | `0` |
| `node scripts/campagne-b.mjs` (P1/P2) | **27/27** | `0` |
| `node scripts/campagne-b-execute.mjs` (P3) | **23/23** | `0` |
| `node scripts/campagne-c-security.mjs` | **18/18** | `0` |
| `next start -H 127.0.0.1 -p 3200` (`NODE_ENV=production`, `KELYOS_DEMO_ENABLED=1`) → `POST /api/session` | **403 refusé**, aucun cookie | arrêt propre |

Tous les harnais de Campagne B/C ont été **rejoués après le correctif §6.2** (cookies.ts) : résultats inchangés, tout au vert.

---

## 4. Résultats détaillés des campagnes A, B, C

### Campagne A — parcours navigateur réel (§4)
Pilotage d'Edge via `puppeteer-core` (aucune dépendance ajoutée). Scénario nominal 15 étapes : boot → ouverture Agents → saisie → clic « Noyau » → `POST /api/session` → création/exécution/relecture via le BFF → affichage du résultat RÉEL. **11/11.**

### Campagne B — intégration / persistance / résilience (§5)
- `campagne-b-cockpit.mjs` (parcours nominal HTTP+Neon, tenant, journal, cookies) : **39/39.**
- `campagne-b-resilience.mjs` (concurrence, perte de réponse, multi-onglets) : **14/14.**
- Non-régression P1/P2/P3 rejouée : **27/27** et **23/23.**

### Campagne C — sécurité réseau / session / production (§6)
- HTTP réel live (`campagne-c-security.mjs`) : **18/18.**
- Démarrage production local réel (§9) : refus prouvé.

---

## 5. Preuves du parcours navigateur (Campagne A)

Checks PASS en conditions réelles (render observé, pas d'HTTP isolé) :
- session démo émise **par le navigateur** (`POST /api/session` → 200) ;
- cockpit affiche un **état terminal** du parcours gouverné ;
- résultat RÉEL étiqueté « Noyau gouverné · réel » (jamais simulé), sortie `system.info` = faits système Node (plateforme/version/arch) ;
- création + exécution + relecture passent **par le BFF**, relecture distincte `?history=1` ;
- cookie de session **non lisible** par JavaScript (`document.cookie`) → HttpOnly effectif côté client ;
- garde UX pendant l'exécution (bouton désactivé ou déjà terminé) ;
- **après rafraîchissement**, le résultat reste le RÉEL persisté et une **relecture serveur** est observée (vs cache local) ;
- **aucune erreur console/JavaScript** liée au parcours (filtrage favicon/ResizeObserver/DevTools).

Scénarios d'erreur (aucun faux succès, aucun simulé présenté comme réel) :
- **erreur réseau pendant la création** (`setRequestInterception` → abort du POST `/api/cockpit/missions`) : **5/5** — échec honnête, pas de « Mission complete », pas de sortie réelle inventée ;
- **démo désactivée** (`KELYOS_DEMO_ENABLED=0`) : **4/4** — refus honnête, aucune donnée système réelle présentée comme succès.

---

## 6. Preuves de persistance et de relecture (Campagne B)

Sur **Neon de développement réel** (aucun mock comme preuve de persistance) :
- la session n'est émise qu'**après insertion persistante** (jeton = hash en base) ; deux émissions → deux jetons distincts ;
- mission créée → `queued`, exécutée → `completed` **confirmé par relecture serveur** ; `result.audit.real === true` ;
- le résultat est **relisible par une requête distincte** et **présent après rafraîchissement** ;
- journal `kernel_mission_events` cohérent créé→démarré→terminé ;
- **révocation persistante** : après logout, accès refusé (401) — révocation enregistrée en base.

---

## 7. Concurrence et perte de réponse (Campagne B · résilience)

- **Création concurrente** sur même `idempotencyKey` → **même identifiant** (aucun doublon).
- **Exécution concurrente** sur une même mission → **une seule transition réussie (200)**, l'autre refusée **(409)** — le CAS du noyau empêche la double transition ; l'état persisté relu est `completed` **exactement une fois**, `audit.real === true`.
- **Perte de réponse** (fetch avorté ~1 ms après l'émission) : l'état relu **après coup** est un état **réel** du cycle (`queued`/`running`/`completed`/`failed`/`cancelled`) — `completed` n'est affirmé **que si** le résultat réel est présent. **Aucune ré-invention** d'état, **aucun retry aveugle**.
- **Multi-onglets / sessions concurrentes** : la révocation est **CIBLÉE par session** (par `tokenHash`), **non globale** — révoquer la session #1 laisse la session #2 valide (200). Politique réelle **documentée**, non modifiée.
- **Aucune garantie exactly-once** n'est affirmée (le moteur ne la fournit pas) : on prouve seulement l'absence de **double transition** et la **relecture honnête**.
- **Magasin indisponible** : `session.ts` (adaptateur d'écriture) refuse en fail-closed (`code: unavailable`) — prouvé par unit test (session.test.ts) ; marqué `CONTRACT-PROVEN` (pas d'arrêt de Neon réel en conditions de prod).

---

## 8. Résultats de sécurité réseau (§6.2 / §6.3) — HTTP réel

Frontière réseau (`assertDemoReachable`) :
- **mint refusé depuis un hôte LAN** (`192.168.56.1:3000`) → **403, aucun cookie** (fail-closed) ;
- mint accepté depuis **loopback** `localhost`, `127.0.0.1` et **IPv6 `[::1]`** → 200 ;
- hôte explicitement autorisable via `KELYOS_DEMO_ALLOWED_ORIGINS` (unit) ;
- garde d'origine **complémentaire** (non identitaire) : `Origin` hostile → 403 ; `Sec-Fetch-Site: cross-site` → 403 ; même origine → atteint l'arête réelle (200) ; appel non-navigateur (sans `Origin`) → arête réelle ;
- aucun `x-forwarded-*` client n'est cru pour la frontière.

Cookie & authentification :
- `HttpOnly` · `SameSite=Lax` · `Path=/` · `Max-Age` borné `[60s,30min]` · `Secure` **conditionné au transport** (absent en http local) ;
- **aucun bearer/jeton** dans le corps JSON (ni URL, ni logs, ni bundles — cf. §13) ;
- routes protégées : sans cookie → **401** ; avec cookie → 200 ;
- **BFF ignore un `Authorization: Bearer` étranger** (cookie-only) → **401** ;
- **inter-tenant** : mission d'un tenant étranger **invisible** via la route runtime porteuse du bearer → **404** ;
- **aucune fuite** de secret / stack / SQL dans les réponses d'erreur.

> Rappel : `Origin`/`Sec-Fetch-Site`/`Host` sont des contrôles **complémentaires**, jamais une preuve d'identité. L'identité vient **uniquement** de la session validée côté serveur. La garde réseau est un **deterrent de joignabilité**, pas une frontière absolue (voir §10 et §13).

---

## 9. Démarrage local de production (§6.4) — **PROVEN**

Preuve réelle (et non un test unitaire) :
1. `next build` → **Compiled successfully** (12 routes Phase 4) ;
2. `next start -H 127.0.0.1 -p 3200` avec **`NODE_ENV=production` ET `KELYOS_DEMO_ENABLED=1`** dans l'environnement du serveur ; le lien affiché est **`http://127.0.0.1:3200`** (Local == Network → **loopback uniquement**) ;
3. `POST /api/session` → **403 Forbidden** — message : « Mode démonstration désactivé (KELYOS_DEMO_ENABLED requis, hors production). » — **le drapeau explicite n'ouvre PAS la démo en production** ;
4. **aucun `Set-Cookie`** dans la réponse (aucune session émise) ; en-têtes de sécurité présents (`X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`, `Permissions-Policy`) ;
5. `GET /api/cockpit/missions` sans cookie → **401** ;
6. **arrêt propre** du serveur.

Le refus de production passe donc de `CONTRACT-PROVEN` (Phase 4C–E) à **`PROVEN`** (exécution réelle).

---

## 10. Anomalies trouvées et corrections effectuées

### A1 — §4.13 : relecture serveur absente au rafraîchissement (défaut fonctionnel)
- **Scénario** : après rechargement, le cockpit affichait le résultat gouverné depuis le cache localStorage persistant, **sans relecture serveur** → la valeur réellement persistée (et un changement côté serveur) n'était pas resynchronisée.
- **Cause racine** : aucune relecture de `kernel_missions` (source de vérité) au boot.
- **Correction (périmètre frontend autorisé, purement additive)** : `rehydrateGoverned()` dans `src/store/useKelyos.ts` (relit l'état RÉEL de chaque mission gouvernée depuis le BFF, tolère la session absente/expirée en conservant le réel affiché), branchée dans `src/components/os/Desktop.tsx` après `hydrateFromNeon()`.
- **Non-régression** : le check navigateur « relecture serveur au rafraîchissement » passe désormais (campagne A 11/11).

### A2 — §6.2 : garde réseau contournable, le mint LAN était AUTORISÉ (défaut de sécurité)
- **Reproduction** : `POST /api/session` avec en-tête `Host: 192.168.56.1:3000` (ou `evil.example`) renvoyait **200 + cookie**.
- **Cause racine** : `assertDemoReachable()` lisait `req.nextUrl.host || req.headers.get("host")`. Or Next normalise `req.nextUrl.host` sur la **liaison du serveur** (boucle locale en dev), même lorsqu'un client LAN a adressé le serveur par son IP ; le repli sur l'en-tête `host` était donc du **code mort** et la garde ne refusait jamais.
- **Correction** : `assertDemoReachable()` considère désormais l'**en-tête `host` entrant comme signal autoritaire** (`req.headers.get("host") || req.nextUrl.host`) et **ferme** si non-loopback/non-autorisé. Un navigateur same-origin envoie le même hôte que celui utilisé → le dev loopback passe toujours.
- **Non-régression** : 2 nouveaux tests unitaires (`session.test.ts`) — refus d'un `host` LAN même quand `nextUrl.host` est loopback ; acceptance d'un `host` loopback. Preuve live : `campagne-c-security.mjs` « mint refusé depuis LAN → 403 » **PASS** ; curl `Host: 192.168.56.1` → 403 et `Host: localhost` → 200.
- **Limite résiduelle assumée** : l'en-tête `Host` est **contrôlé par le client** et peut être **usurpé** (`Host: localhost` depuis le LAN). C'est un **deterrent de joignabilité**, pas une frontière absolue : la **frontière dure** est d'attacher le serveur de dev à la boucle locale (`next dev -H 127.0.0.1`), et la démo est **refusée en production** (§9). Documenté en §13.

---

## 11. Fichiers modifiés (Phase 4F)

| Fichier | Type | Rôle |
|---|---|---|
| `src/lib/kernel/cookies.ts` | Correction sécurité | `assertDemoReachable()` : signal `host` entrant autoritaire, fail-closed (A2) |
| `src/lib/kernel/session.test.ts` | Test non-régression | +2 tests garde réseau (A2) |
| `src/store/useKelyos.ts` | Correction fonctionnelle | `rehydrateGoverned()` (A1) |
| `src/components/os/Desktop.tsx` | Câblage | branchement `rehydrateGoverned()` au boot (A1) |
| `scripts/campagne-a-browser.mjs` | Nouveau harness | preuve navigateur réelle (nominal / erreur-réseau / démo-désactivée) |
| `scripts/campagne-b-resilience.mjs` | Nouveau harness | concurrence, perte de réponse, multi-onglets |
| `scripts/campagne-c-security.mjs` | Nouveau harness | sécurité réseau/session HTTP réelle |

`KELYOS_PHASE_4.md` (rapport 4C–E) et les harnais préexistants (`campagne-b*.mjs`) sont conservés intacts.

---

## 12. Non-régression P1/P2/P3

Rejouée **après les correctifs** A1/A2, serveurs relancés en mode démo (drapeau passé au process uniquement) :

| Suite | Résultat |
|---|---|
| `campagne-b.mjs` (P1/P2 — identité, tenant, CAS transitions, journal, validation) | **27/27** |
| `campagne-b-execute.mjs` (P3 — exécution réelle, audit, traversée de chemin, fuites) | **23/23** |
| `campagne-b-cockpit.mjs` (BFF/cookie/révocation/fuites) | **39/39** |

Aucune régression introduite : `tsc` 0, `vitest` 106/106, `build` 0.

---

## 13. Limitations restantes

- **Authentification utilisateur réelle** : **BLOCKED** (hors périmètre — aucune OIDC/OAuth/SMTP). La session démo n'est **pas** une preuve d'identité.
- **Frontière réseau de dev** : la garde `host` est un deterrent **usurpable** ; la **frontière dure** nécessite `next dev -H 127.0.0.1` (attache loopback). En production, l'émission est refusée (§9) — le risque résiduel est limité à une machine de dev mal configurée.
- **Pas d'exactly-once** ni de reprise transactionnelle : seul le comportement honnête (CAS anti-double-transition + relecture) est garanti.
- **Magasin indisponible en prod** : **CONTRACT-PROVEN** (fail-closed en unit), non testé en interrompant le Neon réel.
- **Avertissement `api/dwwm`** au build : **préexistant**, hors périmètre 4F.

---

## 14. Matrice des capacités

| Capacité | Statut | Preuve |
|---|---|---|
| Session démo émise par le navigateur (nominal) | **PROVEN** | Campagne A 11/11 |
| Cookie HttpOnly illisible en JS | **PROVEN** | Campagne A + C |
| Création gouvernée → `queued` → exécution réelle → `completed` | **PROVEN** | B cockpit 39/39, P3 23/23 |
| Résultat RÉEL persisté (Neon) + `audit.real` | **PROVEN** | B cockpit, relecture distincte |
| Relecture serveur au rafraîchissement (vs cache) | **PROVEN** (après correctif A1) | Campagne A reload |
| Idempotence de création | **PROVEN** | Résilience B3 |
| Absence de double transition (exécution concurrente, CAS) | **PROVEN** | Résilience B4 |
| Comportement honnête après perte de réponse | **PROVEN** | Résilience B5 |
| Révocation ciblée par session (multi-onglets) | **PROVEN** | Résilience B6 |
| Échec honnête (erreur réseau / démo désactivée / outil) | **PROVEN** | A net-error 5/5, A demo-disabled 4/4, P3 |
| Frontière réseau loopback-only (refus LAN) | **PROVEN** (après correctif A2) | C live 18/18, curl 403 |
| Refus inter-tenant · BFF ignore bearer étranger | **PROVEN** | C live, cockpit |
| Absence de fuite secret/stack/SQL (réponses + bundles) | **PROVEN** | C live, scan bundles |
| Refus de la démo en PRODUCTION | **PROVEN** (était CONTRACT-PROVEN) | §6.4 démarrage réel 403 |
| `Secure` conditionné au transport (HTTPS) | **CONTRACT-PROVEN** | unit + logique ; non testé derrière TLS réel |
| Refus si magasin indisponible (persistance) | **CONTRACT-PROVEN** | session.test (fail-closed) |
| Authentification utilisateur réelle | **BLOCKED** | hors périmètre |
| Exactly-once / reprise transactionnelle | **NOT_PROVEN** (non garanti, non affirmé) | — |
| Frontière réseau absolue côté dev (non usurpable) | **PARTIAL** | deterrent `host` ; dureté = attache loopback |

---

## 15. Prochaine étape recommandée

1. **Durable** : attacher le serveur de dev à la boucle locale (`next dev -H 127.0.0.1`) pour rendre la frontière réseau non usurpable, ou supprimer la voie démo dès que l'authentification réelle existe.
2. **Auth réelle (débloquer BLOCKED)** : concevoir l'authentification utilisateur réelle (identité + portées **côté serveur**) comme une phase distincte — la session démo et ses gardes (`Origin`/`Sec-Fetch`/`Host`) ne sont **pas** une authentification.
3. **TLS** : prouver le cookie `Secure` derrière un vrai HTTPS (mettre `CONTRACT-PROVEN` → `PROVEN`).
4. **Ops** : décider si un reverse proxy est prévu pour la démo ; dans ce cas, définir explicitement la **frontière de confiance** et la configuration d'en-têtes, sans jamais croire un en-tête client transmis librement.

---

**Aucun commit, aucun push, aucun déploiement. HEAD `main@c200b43` inchangé. `.env.local` fail-closed.**
