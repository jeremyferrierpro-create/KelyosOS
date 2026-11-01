# KELYOS — PHASE 4 · ÉTAPE B — Décision identité / session (finalisée — arrêt obligatoire)

**Prérequis :** `KELYOS_PHASE_4_AUDIT.md` · **Aucun code fonctionnel ni frontend modifié.**
Ce document finalise l'analyse exigée par le prompt Phase 4B–E §4.2/§4.4 et soumet une
décision à **approbation explicite** avant toute implémentation (Étape C).

**Réconciliation de cette étape :** dépôt re-vérifié (`main` @ `c200b43`) ; les 8 routes
gouvernées `/api/runtime/*` sont présentes (dont `demo`, `identity`, `missions`, `[id]`,
`[id]/start`, `[id]/cancel`, `[id]/execute`). `KELYOS_PHASE_4_AUDIT.md` et une première
version de ce document existaient ; ils sont complétés ici pour couvrir **l'établissement de
l'identité initiale**, la **configuration des cookies dev vs production**, l'**isolation démo/
réel**, et le **blocage d'authentification** requis par §4.2.

---

## 1. Constat structurant (déterminant pour toute la décision)

Le dépôt ne fournit **aucun moyen d'établir une identité initiale** :
- pas de login, pas d'inscription, pas d'OIDC/OAuth, pas de mot de passe, pas de cookie,
  pas de `middleware.ts` ;
- les seules sessions (`kernel_sessions`) sont **mints par le script serveur** et leurs
  jetons **affichés une seule fois** — destinés à la démo/aux tests, **pas** à une
  authentification navigateur permanente ;
- **même `/api/runtime/demo` exige un bearer** avec scope `demo:tenant:read` : il n'existe
  **aucune** voie anonyme.

**Conséquence imposée par §4.2 :** *« Un cookie `HttpOnly` ne constitue pas à lui seul une
authentification. Si aucun mécanisme fiable ne permet d'établir l'identité initiale, signale
ce blocage au lieu d'inventer un login. »* → **Nous signalons le blocage.** Toute option
« utilisateur réel » dépend d'une **source d'identité initiale qui n'existe pas** et qui,
si elle exige un service externe, réclame une **autorisation explicite** (règles §3.11/§3.12).

## 2. Options comparées

### Option A — Mode de démonstration local contrôlé (mise en œuvre possible dès maintenant)

Une session de démonstration **minimale et bornée**, transportée par cookie applicatif
(§Option C ci-dessous comme mécanique), mais **sans prétention d'authentification réelle**.

| Critère | Décision |
|---|---|
| **Autorisation d'accès** | Aucun visiteur ne reçoit de privilège **automatiquement** : la session de démo n'est émise que sur une route d'émission explicite, limitée à un **principal de démo dédié** (distinct du `demo-operator` partagé), dans un **tenant de démo isolé** (`isDemo=true`). |
| **Identité initiale** | Elle **n'est pas** établie par preuve de qui on est, mais par **choix explicite du mode démo** dans un environnement **local/fiable**. C'est un **contexte de démonstration**, jamais une identité. |
| **Portée (least privilege)** | Scopes limités aux opérations du parcours prouvé : `mission:read`, `mission:write`, `tool:execute`. **Aucun** scope d'administration ; **aucun** accès inter-tenant ; outils **lecture seule** uniquement. |
| **Révocabilité / TTL** | `expiresAt` court (ex. 30 min) + révocation (`revokedAt`, logout). Le seed et cette session restent **révocables**. |
| **Anti-production** | La route d'émission refuse si `NODE_ENV=production` ou si un indicateur `KELYOS_DEMO_ENABLED` n'est pas explicitement à `1`. **Ne peut pas** servir d'authentification en production. |
| **Isolation démo / réel** | Tenant de démo dédié + étiquetage explicite ; les missions de démo sont identifiables (`isDemo` tenant + résultat audité `real`). |
| **Menaces résiduelles** | Un visiteur anonyme du serveur local obtient les privilèges **démo bornés** : acceptable **uniquement** car périmètre = outils lecture seule + tenant isolé + TTL court + aucune donnée réelle. Documenté, non masqué. |
| **Verdict** | **Recommandée comme premier pas** : elle prouve le branchement cockpit → kernel → outil réel → persistance **sans inventer d'identité réelle** et **sans autorisation externe**. |

### Option B — Authentification utilisateur réelle — **BLOCKED**

| Critère | Décision |
|---|---|
| **Prérequis manquant** | Une source d'identité initiale (mots de passe + hachage, ou fournisseur OIDC/OAuth, ou magic links). **Elle n'existe pas** dans le dépôt. |
| **Dépendance externe** | Un fournisseur externe (auth service, SMTP, OIDC) = **service potentiellement payant / inscription / dépense** → **autorisation explicite requise** (§3.11/§3.12). |
| **Interdiction** | Ne **pas** prétendre qu'un login existe ; ne **pas** brancher `demo-operator` comme identité universelle (§3.5). |
| **Verdict** | **BLOCKED** — décision produit + autorisation nécessaires. Non implémentée, non simulée. |

### Option C — Session applicative serveur / BFF (**mécanique de transport**, pas une identité)

C'est la **technique** par laquelle A (et plus tard B) circulent. Elle **ne constitue pas**
une authentification en soi (§1) ; elle **transporte** une identité **déjà établie** par A
(mode démo) ou B (compte réel).

| Critère | Décision |
|---|---|
| **Création de session** | Route serveur `POST /api/session` → crée une `kernel_session` via le **même** chemin que le seed (`HMAC-SHA256(secret, token)`, serveur only) → pose le cookie. **Réutilise `kernel_sessions` ; aucune nouvelle table.** |
| **Vérification identité initiale** | Déléguée au **mode choisi** : A = émission explicite bornée au principal de démo ; B = vérification de compte (**absente** → BLOCKED). Le BFF **n'invente pas** l'identité. |
| **Principal / tenant** | Résolus **côté serveur** depuis la session (`resolveAuth`) ; **jamais** depuis une donnée du navigateur (§3.6). |
| **Contrôle scopes** | `requireScope` à **chaque** opération, sur les scopes **stockés serveur** du principal. |
| **Expiration / révocation** | `expiresAt` + `revokedAt` (schéma existant) ; `resolveAuth` refuse expiré/révoqué → 401. Logout = révocation serveur + purge cookie. |
| **Protection intersites (CSRF)** | Cookie `SameSite=Lax` + **vérification d'origine** sur les mutations (`POST`) ; refus si `Origin` absente/inconnue. |
| **Sessions invalides** | Absente / invalide / expirée → **401** via l'enveloppe corrélée existante (déjà prouvé). |
| **Cookie — développement local** | `HttpOnly`, `SameSite=Lax`, **sans** `Secure` (HTTP localhost), `Path=/`, `Max-Age` court. |
| **Cookie — production** | `HttpOnly`, `SameSite=Lax` (ou `Strict` si le parcours le permet), **`Secure` obligatoire** (HTTPS), `Path=/`, `Max-Age` court ; `__Host-` prefix recommandé. |
| **Transport du jeton** | Le bearer **ne sort jamais** dans un corps lisible par le JS ; il vit **uniquement** dans le cookie `HttpOnly`, lu côté serveur. |
| **Verdict** | **Adoptée comme mécanique**, au service d'A maintenant (et de B plus tard si approuvé). |

## 3. Recommandation

> **Adopter l'Option C (cookie applicatif `HttpOnly` sur `kernel_sessions`, sans nouvelle
> table) comme *mécanique*, mise au service de l'Option A (démo isolée, *least privilege*,
> TTL court, révocable, désactivée en production) comme *source d'identité initiale*, avec
> l'Option 2 (BFF mince réutilisant `runGuarded`/`resolveAuth`/`requireScope`/CAS) comme
> *adaptateur*. L'Option B (authentification réelle) est déclarée `BLOCKED` et sera une
> décision + autorisation distinctes.**

Justifications :
1. **Ne viole aucune règle absolue** : ni secret ni bearer privilégié au navigateur ; aucune
   confiance aux données client ; pas d'OS2 ; pas de redesign ; pas de fausse authenticité ;
   pas de dépense/externe non autorisé ; pas de migration destructive ; pas d'infra de
   queue/worker (§3.13).
2. **S'appuie sur un chemin déjà PROVEN** (moteur de Phase 3, Campagne B 23/23).
3. **Honnête sur la limite** : l'identité réelle reste `BLOCKED` et explicitement non fabriquée.
4. **Réversible et testable**, avec un raccord clair vers B quand le produit décidera.

## 4. Flux cible (navigateur → session → adaptateur → kernel → outil → persistance)

```
[ Cockpit — composants INCHANGÉS ]
     | action utilisateur autorisé (mode démo)
     v
[ POST /api/session (émission démo bornée) ]  -> kernel_session (HMAC serveur)
     | Set-Cookie: kelyos_session=<bearer>; HttpOnly; SameSite=Lax; (Secure@prod); Max-Age
     v
[ useKelyos.runGovernedMission() ]  fetch same-origin, AUCUN bearer en JS
     v
[ BFF mince /api/cockpit/missions* ]  lit le cookie -> bearer SERVEUR
     | resolveAuth -> principal/tenant (source serveur)   | requireScope par opération
     | même enveloppe corrélée, mêmes erreurs non sensibles
     v
[ Operator Core + moteur Phase 3 ]  createMission -> executeMission -> outil RÉEL
     |                             (system.info / project.analyze — readOnly, réel)
     v
[ kernel_missions.result + kernel_mission_events ] (Neon DEV, source de vérité gouvernée)
     v
[ GET relecture (requête distincte) ] -> BFF -> cockpit : ÉTAT et RÉSULTAT RÉELS
```

## 5. Modèle d'identité et de tenant (retenu)

- **Autorité :** `kernel_tenants → kernel_principals → kernel_sessions` (existant).
- **Mode démo :** tenant `isDemo=true` dédié + principal de démo **dédié** (≠ identité
  universelle) + scopes minimales. Étiqueté partout.
- **Mode réel :** non activé (`BLOCKED`, Option B) ; aucun visiteur anonyme privilégié.
- **Le client ne déclare jamais** tenant/principal/scopes.

## 6. Relation `missions` ↔ `kernel_missions` (décision §4.3)

- `kernel_missions` = **source de vérité** des missions gouvernées ; `kernel_mission_events` =
  journal gouverné append-only.
- `missions` (legacy) **reste en place** pour ses consommateurs historiques ; **aucune**
  synchronisation bidirectionnelle implicite.
- **Aucune projection/migration** tant que le besoin cockpit n'est pas démontré. Si une
  projection de **lecture** est nécessaire pour alimenter un composant, elle est **en lecture
  seule**, avec **une seule autorité** (`kernel_missions`) et mapping d'ID documenté.

## 7. Fichiers qui SERAIENT modifiés/créés (C — après approbation)

**Créés :** `src/app/api/session/route.ts` ; `src/lib/kernel/session.ts` (helper cookie
serveur-only + émission/révocation via `kernel_sessions`) ; `src/app/api/cockpit/missions/route.ts`
+ `[id]/…` (BFF mince, délègue au kernel) ; `src/lib/cockpitClient.ts` (fetch same-origin,
sans en-tête d'autorisation).
**Modifiés (minimal, rendu préservé) :** `src/store/useKelyos.ts` (ajout `runGovernedMission()`
**parallèle** à la simulation conservée) ; **uniquement si nécessaire** `Agents.tsx` /
`AgentGraph.tsx` / `Dashboard.tsx` pour afficher l'état persistant réel — **aucune** refonte.

## 8. Migrations éventuelles

**Aucune** pour le premier pas (lecture seule réelle). Le cycle de session réutilise
`kernel_sessions`. Une migration **additive** ne serait envisagée que si un besoin d'écriture
croisée cockpit↔kernel est démontré ; à justifier + tester, dans le périmètre approuvé.

## 9. Tests d'acceptation (critères §8 du prompt)

- **A (fonctionnel) :** cockpit déclenche une mission gouvernée ; outil réel appelé ; état
  final = résultat réel ; affichage non simulé ; échec = échec ; doubles soumissions → pas de
  double exécution ; états chargement/erreur réseau clairs.
- **B (intégration/persistance) :** session résolue serveur ; routes parlent au kernel ; moteur
  existant utilisé ; persistance **Neon dev réelle** (non mock) ; relecture par requête
  distincte ; **rafraîchissement** ne restaure pas un faux état local ; seeds/migrations
  cohérents ; **non-régression P1–P3** (re-jeu `campagne-b*.mjs`).
- **C (sécurité/adversarial) :** 401 session absente/invalide/expirée ; usurpation d'identité
  refusée ; **tenant arbitraire du client ignoré** ; 403 scope manquant ; 404 inter-tenant ;
  400 payload/outil invalides **avant** exécution ; outil inconnu/non autorisé refusé ; mission
  déjà démarrée/terminale → 409 (CAS) ; timeout/erreur d'outil → échec (pas de succès simulé) ;
  magasin indisponible → 503 ; **CSRF** bloqué (origine invalide) ; **aucun** secret runtime /
  stack dans bundles, réponses, URL, logs ; **pas** de confusion démo/utilisateur réel.

## 10. Risques & limitations (documentés, non masqués)

- L'Option A **n'est pas** une authentification : elle bornée à la démo, désactivée en
  production, et **ne doit pas** être présentée comme un accès utilisateur réel.
- Le premier parcours est **synchrone borné** (timeout) ; l'exécution longue distribuée reste
  hors périmètre (pas de queue/worker anticipés).
- Les composants cockpit restent **inchangés visuellement** ; tout ajout d'affichage réel est
  fonctionnel et **distingue** synthétique (démo/legacy) vs réel (audit `real`).
- Identité réelle multi-utilisateurs = **BLOCKED** (Option B) : décision + autorisation
  externes requises avant toute mise en œuvre.

## 11. Décision précise soumise à approbation

Merci d'approuver (ou d'amender) ces points **avant** que j'implémente l'Étape C :

1. **Mécanique :** cookie applicatif `HttpOnly` + `SameSite=Lax` (`Secure` en prod), adossé à
   `kernel_sessions` (**pas de nouvelle table**), bearer jamais exposé au JS.
2. **Identité initiale = Option A (démo isolée)** : principal de démo **dédié**, tenant
   `isDemo` isolé, scopes **minimales** (`mission:read|write`, `tool:execute`), TTL court,
   révocable, **désactivé en production** et par défaut (nécessite `KELYOS_DEMO_ENABLED=1`).
3. **Adaptateur = BFF mince** déléguant aux routes gouvernées existantes (pas de duplication
   de `runGuarded`/`resolveAuth`/CAS).
4. **Parcours initial = lecture seule réelle d'abord** (`system.info`/`project.analyze`) :
   créer → exécuter → relire l'état/résultat persistés ; **interface préservée** ; simulation
   **conservée** et distinguée.
5. **Missions :** `kernel_missions` = autorité ; `missions` legacy inchangée ; **aucune**
   synchronisation silencieuse ; projection en lecture seule uniquement si besoin démontré.
6. **Migrations :** aucune pour ce premier pas.
7. **Option B (auth réelle) : déclarée `BLOCKED`** — non implémentée ; toute dépendance
   externe (OIDC/SMTP/service) fera l'objet d'une **autorisation explicite préalable**.

**Conséquences si approuvé :** création de ~4 fichiers serveur + 1 action store ; **zéro**
changement visuel ; campagnes A/B/C obligatoires avant toute déclaration `VALIDÉE`.
**Conséquences si refus/amendement :** on reste sur le parcours Phase 3 prouvé ; l'identité
réelle devient une demande produit à chiffrer séparément.

## 12. Révalidation Phase 4C–E — conditions opérationnelles (rejouées sur le dépôt réel)

Réponses aux questions d'implémentation (§4 du prompt 4C–E), vérifiées en **lisant le code
actuel** (`main` @ `c200b43`, 100 modifs non commitées préservées) :

| Question | Réponse | Statut |
|---|---|---|
| `resolveAuth` accepte-t-il une session transportée par cookie ? | Oui : `resolveAuth(authorization, store)` prend la **valeur texte** de l'en-tête (`Bearer <token>`) et ne dépend d'aucun transport. Un BFF **serveur** reconstruit `Bearer ${cookie}` depuis le cookie `HttpOnly` et le passe tel quel. Expired/revoked → 401, inconnu → 401, secret/store absent → 503. **Aucun second système d'identité.** | **PROVEN** |
| Bearer validé serveur sans être exposé au client ? | Le jeton brut est écrit **uniquement** dans `Set-Cookie` (`HttpOnly`), jamais dans un corps JSON ; validation par `hashToken` + `findSessionByTokenHash` côté serveur. | **PROVEN** (schéma/`token.ts` existants) |
| Création / expiration / révocation d'une session démo ? | `generateToken()` + `hashToken()` **existent** ; l'insertion dans `kernel_sessions` (modèle du seed : `insert(...).values({principalId,tenantId,tokenHash,expiresAt})`) et la révocation (`update ... set revokedAt`) sont faisables **sur la table existante**. **MAIS** `KernelStore` est un port **en lecture seule** (aucune méthode create/revoke). → Il faudra un **adaptateur d'écriture étroit** (`sessionStore.issue/revoke`) réutilisant `kernel_sessions`. **Pas de nouvelle table.** | **PARTIAL** (write adapter à ajouter) |
| Protection de l'émission contre demandes non autorisées ? | Préconditions à créer : helper serveur `demoEnabled()` (défaut **off**, exige `KELYOS_DEMO_ENABLED=1`), refus si `NODE_ENV=production`, **vérification d'origine** sur le `POST` d'émission, principal/tenant/scopes **fixes côté serveur** (le client ne peut **pas** fournir `principalId`/`tenantId`/scopes), TTL court, anti-mintillimité (révoke l'ancienne session du même principal démo avant d'émettre). | **MISSING** (à implémenter en C.1) |
| Serveur limité à la machine locale ? | `scripts/launch.ts` lance `next dev -p PORT` **sans `-H`/hostname** → Next.js bind **loopback uniquement** (`localhost`). La démo n'est donc **pas** exposée au réseau en dev. En prod, un binding réseau dépend du déploiement — **mais le mode démo y est désactivé**. | **PROVEN** (lecture `launch.ts`) |
| Scopes suffisantes pour un parcours borné ? | `SCOPE` disponibles : `mission:read`, `mission:write`, `tool:execute` (± `identity:read` pour afficher l'identité). Le parcours démo = ces scopes uniquement ; **aucun** scope d'admin, **aucun** inter-tenant. | **PROVEN** |
| Tenant/principal démo dédiés sans collision ? | Le schéma `ensureTenant`/`ensurePrincipal` du seed est **idempotent** (`onConflictDoNothing`). Un **principal de démo cockpit dédié** (≠ `demo-operator` partagé) dans le tenant `isDemo` existant (slug unique) peut être créé sans écraser les données. | **FEASIBLE** |
| Afficher les missions gouvernées sans 2ᵉ source de vérité ? | Projection **en lecture seule** depuis `kernel_missions` ; l'ID de la mission gouvernée **devient** l'ID UI ; la simulation legacy reste **distincte** et étiquetée. **Aucune** écriture legacy sur le chemin gouverné. | **CONTRACT-PROVEN** |
| CSRF robuste et testable avec le framework ? | Next.js 16 fournit `cookies()` (server) ; `SameSite=Lax` + **contrôle d'`Origin`/`Sec-Fetch-Site`** sur les `POST` sont implémentables et testables (Campagne C). | **FEASIBLE** |

### 12.1 Conditions de sécurité opérationnelles (préconditions de C)

1. **Fail-closed par défaut** : `demoEnabled()` = false si variable absente/fausse ; émission
   refusée si `NODE_ENV=production` ; refus si config incohérente (secret/store absents).
2. **Autorité serveur uniquement** : principal, tenant, scopes issus du **serveur** ; le
   navigateur ne fournit **aucun** de ces champs (400/403 sinon).
3. **Secret hors navigateur** : `KELYOS_RUNTIME_SECRET` et le bearer ne quittent jamais le
   serveur ; le cookie est le seul artefact côté client, `HttpOnly`.
4. **TTL + révocation** : expiration courte + `revokedAt` au logout ; rejets 401 testés.
5. **CSRF** : `SameSite=Lax` + contrôle d'origine sur mutations (émission et exécution).
6. **Least privilege** : outils **lecture seule** uniquement (`system.info`, `project.analyze`) ;
   `root` fourni par le serveur, jamais par l'appelant (déjà imposé en Phase 3).
7. **Isolation démo/réel** : tenant `isDemo=true` + principal dédié + étiquetage ; l'identité
   réelle reste **BLOCKED** et n'est jamais simulée.

### 12.2 Critères d'acceptation (complément Campagne C, §11 du prompt)

- Session absente / invalide / expirée / **révoquée** → 401 (enveloppe corrélée).
- **Mode démo désactivé** → émission refusée ; **émission en production** → refusée.
- Requête d'**origine inconnue** / **CSRF** → refusée.
- Client envoyant `principalId`/`tenantId`/scopes arbitraires → **ignorés** (400/403), jamais
  appliqués ; **accès inter-tenant** → 404.
- **Scope manquant** → 403 ; payload invalide / outil inconnu → 400 **avant** exécution ;
  mission déjà démarrée/terminale → 409 (CAS) ; store indisponible → 503 ; timeout/erreur → échec.
- **Accès direct aux routes** : masquer une action dans l'UI ne vaut pas contrôle ; chaque route
  gouvernée réapplique `requireScope`.
- **Aucune fuite** de bearer/secret/stack dans réponses, bundle frontend, URL, logs.

### 12.3 Liste exacte des fichiers (C — après approbation)

**Créés :** `src/app/api/session/route.ts` (émission/révocation, `demoEnabled`, origine, TTL) ;
`src/lib/kernel/session.ts` (adaptateur d'écriture étroit `issueDemoSession`/`revokeSession`
sur `kernel_sessions`, réutilisant `generateToken`/`hashToken`) ; `src/lib/kernel/cookies.ts`
(lecture `HttpOnly` + fabrication du `Bearer` serveur-only) ; `src/app/api/cockpit/missions/route.ts`
et `src/app/api/cockpit/missions/[id]/route.ts` (+ `/execute`) — BFF mince déléguant à
`resolveAuth`/`requireScope`/operator/`executeMission` ; `src/lib/cockpitClient.ts` (fetch same-origin).
**Modifiés (minimal) :** `src/lib/kernel/config.ts` (+`demoEnabled()`), `scripts/seed-kernel.ts`
(+ principal démo cockpit dédié, idempotent) ; `src/store/useKelyos.ts` (+`runGovernedMission()`
parallèle, **simulation conservée**) ; affichage **uniquement si nécessaire** dans
`src/components/apps/Agents.tsx` / `AgentGraph.tsx` pour relire l'état réel — **sans refonte**.
**Migrations :** aucune (réutilisation `kernel_sessions` + `kernel_missions`).

> **STOP OBLIGATOIRE — aucune modification fonctionnelle, frontend ni migration avant
> l'approbation explicite de cette décision.**
