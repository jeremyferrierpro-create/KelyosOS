# Implementation Plan — Feature 013 (P048) : Déverrouillage P0 — session opérateur visible et missions réellement visibles

**Branch** : `speckit/013-session-cockpit-deverrouillage` · **Spec** : [spec.md](./spec.md) · **Data model** : [data-model.md](./data-model.md)
**Principe directeur** : construire la **surface manquante** (lecture d'état + entrée/sortie + rendu + provisionnement) **au-dessus** des primitives existantes, **sans réimplémenter aucune règle d'authentification**, **sans migration**, **sans assouplir une garde**.

## Summary

Le blocage P0 est mesuré et non ambigu (28/10/2026, `127.0.0.1:3100`) : `POST /api/session` → **403**, `GET /api/session` → **405**, `POST /api/auth/login` → **401** « Identifiants invalides. » (**le chemin réel existe et répond**), `GET /api/cockpit/missions/orchestrated` → **401**, `kernel_credentials` = **0**, missions orchestrées = **155**. Aucune de ces causes n'est un défaut du noyau : toutes sont des **défauts de surface**.

Ce plan ajoute **cinq briques additives** :

1. **`GET /api/session`** (ajout au fichier existant `src/app/api/session/route.ts`, **POST/DELETE intacts**) : lecture d'état **toujours `200`**, projection **assainie**, **capacités** (connexion réelle / démonstration) avec **motif exact**. Une session absente, expirée, révoquée ou irrésolvable **dégrade en anonyme** avec un motif typé — **jamais** un `401`/`405`, **jamais** un acteur fabriqué. La route **n'émet, ne rafraîchit et ne révoque rien**.
2. **`src/lib/session/session-state.ts`** (module **pur**) : types `SessionMode`/`SessionState`/`SessionCapabilities`, `projectSessionState(...)`, `anonymousSession(...)`, `capabilitiesFor(...)`, `assertSanitized(...)` — aucune I/O, aucun accès config (la config est injectée en argument), donc testable sans Neon ni env.
3. **`src/lib/session/useSession.ts` + `sessionClient.ts`** : client same-origin (cookie, **aucun header `Authorization`**, **aucun stockage de matière secrète**) + magasin partagé (zustand, **non persisté**) exposant `status` (`idle|loading|ready|error|unknown`), `state`, `refresh`, `login`, `logout`, `activateDemo`, `subscribeInvalidation`.
4. **`src/components/os/SessionMenu.tsx`** monté dans la barre de menus : indicateur permanent + panneau (formulaire réel, déconnexion, démonstration **expliquée**). Accessible (labels, `aria-live`, `Escape`, focus).
5. **Visibilité des missions** : `OrchestratedSection` **réécrite sur les quatre états** (aucune capacité retirée : journal LOT 16 conservé) + nouveau `GovernedMissionsSection` consommant `GET /api/cockpit/missions` (BFF cookie existant). Les deux panneaux se **réinitialisent** sur changement de session (FR-020).

Et **une brique d'exploitation** :

6. **`scripts/provision-operator.ts`** : outil de provisionnement **réutilisant** `provisionRealUser` / `findLoginRecord` / `upgradeCredentialParams`, entrée par variables d'environnement (pas d'argument en ligne de commande, donc **hors historique**), refus en production, refus `< 12` caractères, **aucune matière secrète en sortie**, doublon **refusé** par défaut, rotation **explicite**, moindre privilège par défaut avec **avertissement** en cas d'élargissement.

**Aucune migration** (tables existantes), **aucune dépendance npm nouvelle**, **aucun LLM** (ADR-0001), **aucune modification** de `runGovernedOrchestrated`, `state-machine.ts`, `orchestrated-store.ts`, du journal LOT 16, de `login.ts`, `credentials.ts`, `identities.ts`, `session.ts`, `auth.ts`, `cookies.ts`, ni des routes `auth/*` (lecture/consommation seulement).

## Technical Context

- Next.js 16 App Router (un `route.ts` par dossier), React 19, TypeScript strict, Zustand, Vitest 4, Zod 4, Drizzle + Neon.
- Gouvernance réutilisée **sans modification** : `baseContext`/`runGuarded` (`http.ts`), `resolveAuth`/`requireScope` (`auth.ts`), `defaultStore` (`store.ts`), `sessionBearer` (`cookies.ts`), `SCOPE.{missionRead,identityRead}` (`types.ts`), `PaginationSchema` (`contracts.ts`, `limit ∈ [1,100]`, défaut 50).
- Primitives d'authentification réutilisées **sans modification** : `POST /api/auth/login` (cookie `HttpOnly`, `{authenticated, expiresAt}`, message générique, 429/503), `POST /api/auth/logout` (révocation serveur), `POST|DELETE /api/session` (démo, inchangé), `login()`/`isLoginable` (`login.ts`), `provisionRealUser`/`findLoginRecord`/`upgradeCredentialParams` (`identities.ts`), `MIN_PASSWORD_LENGTH = 12` (`credentials.ts`).
- Configuration serveur lue **en lecture seule** pour les capacités : `demoEnabled()` + `assertDemoReachable` (converti en motif via `try/catch`, jamais levé), `isAuthConfigured()`/`runtimeSecret()`, `isDatabaseConfigured()`.
- Isolation tenant **déléguée** : `GET /api/cockpit/missions` et `GET /api/cockpit/missions/orchestrated` filtrent déjà par `auth.tenant.id` (prouvé LOT 7–20) — la feature **ne réimplémente aucun filtre**.
- Windows/PowerShell : `;` comme séparateur, `node node_modules/...` pour exécuter (`npm` bloqué par la stratégie d'exécution).

## Components

### 1. Module pur — `src/lib/session/session-state.ts`

Sans I/O, sans import `@/lib/db`, sans import `@/lib/kernel/auth` (les types d'entrée sont **structurels**).

```ts
export const SESSION_MODES = ["real", "demo", "none"] as const;
export type SessionMode = (typeof SESSION_MODES)[number];

/** Motifs typés d'anonymat — jamais un texte libre côté client. */
export const ANONYMOUS_REASONS = [
  "no_cookie", "expired", "revoked", "invalid", "unresolvable", "unavailable", "not_authenticated",
] as const;

export interface SessionCapability { available: boolean; reason: string | null }
export interface SessionCapabilities {
  login: SessionCapability;   // connexion réelle (secret + base)
  demo: SessionCapability;    // démonstration (drapeau + réseau)
}

export interface SessionState {
  authenticated: boolean;
  mode: SessionMode;
  principal: { label: string; kind: string } | null;
  tenant: { slug: string; isDemo: boolean } | null;
  scopes: string[];
  expiresAt: string | null;
  reason: string | null;      // renseigné seulement si !authenticated
  capabilities: SessionCapabilities;
  observedAt: string;         // horodatage serveur de la lecture
}

/** Projection d'un acteur RÉSOLU (issu de resolveAuth) — assainie. */
export function projectSessionState(actor: ActorLike, caps: SessionCapabilities, nowIso: string): SessionState;
/** Projection d'une lecture SANS acteur valide. */
export function anonymousSession(caps: SessionCapabilities, reason: string, nowIso: string): SessionState;
/** Capacités dérivées de faits injectés (aucun accès env ici). */
export function capabilitiesFor(input: {
  authConfigured: boolean; dbConfigured: boolean;
  demoFlag: boolean; demoReachable: boolean; demoUnreachableReason?: string | null;
}): SessionCapabilities;
/** Garde anti-fuite : liste des clés interdites présentes (vide = assaini). */
export const FORBIDDEN_KEYS: readonly string[];
export function findForbiddenKeys(value: unknown): string[];
```

**Règle d'assainissement (FR-004)** : `FORBIDDEN_KEYS = ["token","tokenHash","password","passwordHash","secret","authorization","cookie","sessionId","principalId","tenantId"]`. `findForbiddenKeys` parcourt récursivement l'objet sérialisé. La route l'applique en test et **jamais** un champ interdit n'est construit.

### 2. Route — `GET /api/session` (ajout dans `src/app/api/session/route.ts`)

```
baseContext → runGuarded:
  caps ← capabilitiesFor({
    authConfigured: isAuthConfigured(),
    dbConfigured:   isDatabaseConfigured(),
    demoFlag:       demoEnabled(),
    demoReachable:  try { assertDemoReachable(req); true } catch (e) { false, motif: e.message },
  })
  bearer ← sessionBearer(req)
  si !bearer  → anonymousSession(caps, "no_cookie", nowIso)
  sinon:
    try   → auth ← resolveAuth(bearer, defaultStore())
            c.auth = auth                      // acteur résolu (corrélation)
            projectSessionState(auth, caps, nowIso)
    catch → anonymousSession(caps, reasonOf(err), nowIso)   // expired|revoked|invalid|unresolvable|unavailable
```

- `reasonOf(err)` est une fonction **pure** mappant le message typé du noyau (`Session expirée.`/`Session révoquée.`/`Session invalide.`/`Identité irrésolue.`/`Authentification du runtime non configurée.`/`Persistance du runtime indisponible.`) vers `ANONYMOUS_REASONS`. Aucun message brut renvoyé.
- **Aucune écriture** : ni `ensureDemoIdentity`, ni `issueDemoSession`, ni `revokeSession`, ni `renewSession`. `POST`/`DELETE` **inchangés, non touchés**.
- Revalidation : `export const dynamic = "force-dynamic"` (déjà présent).

### 3. Client — `src/lib/session/sessionClient.ts` + `src/lib/session/useSession.ts`

`sessionClient.ts` (browser, same-origin, `credentials: "same-origin"`, **aucun header `Authorization`**) :

```ts
readSessionState(): Promise<SessionState>          // GET /api/session
loginReal(email, password): Promise<{expiresAt}>   // POST /api/auth/login
logoutReal(): Promise<void>                        // POST /api/auth/logout
activateDemo(): Promise<{expiresAt}>               // POST /api/session (inchangé)
parseSessionState(json: unknown): SessionState     // PUR, fail-closed
```

`parseSessionState` est **pur et fail-closed** : forme inconnue, `mode` hors énumération, ou `capabilities` manquantes ⇒ `SessionState` **inconnu** (`status: "unknown"` côté magasin), **jamais** un faux « non connecté ».

`useSession.ts` — magasin **non persisté** :

```ts
interface SessionStore {
  status: "idle" | "loading" | "ready" | "error" | "unknown";
  state: SessionState | null;
  error: { code: string; message: string } | null;
  epoch: number;                       // incrémenté à chaque changement d'identité
  refresh(): Promise<void>;
  login(email: string, password: string): Promise<{ ok: boolean; message?: string }>;
  logout(): Promise<{ ok: boolean; message?: string }>;
  activateDemo(): Promise<{ ok: boolean; message?: string }>;
  reset(): void;
}
```

- `epoch` sert de **clé d'invalidation** pour les panneaux de missions (FR-012/FR-020) : chaque `ready` avec une identité différente, chaque `logout`, chaque erreur d'autorisation l'incrémente.
- `refresh()` est appelé par `Desktop` au démarrage (après `booted`), puis **sondé** toutes les 60 s **uniquement** quand une session est `real` ou `demo` (détection de révocation multi-onglets, Edge case) — jamais de boucle quand `none`.
- `login()` : désactive la double soumission (garde `loading`), vide le champ côté composant, **ne conserve rien**.

### 4. Composant — `src/components/os/SessionMenu.tsx` (+ montage dans `MenuBar.tsx`)

- **Indicateur** (droite de la barre) : pastille + libellé court — `Non connecté` / `<label>` + `· réel` / `cockpit-demo · démo` / `État inconnu`. Couleur distincte par mode, `title` explicite.
- **Panneau** (dropdown ancré, `AnimatePresence` comme le menu Kelyos) :
  - si `mode === "none"` : formulaire e-mail + mot de passe (labels **visibles**, `type="password"`, `autoComplete` correct, `minLength=12`, bouton désactivé si `login.available === false` **avec le motif affiché**) ;
  - si `mode !== "none"` : identité, tenant, scopes (lecture), expiration, bouton **Se déconnecter** ;
  - toujours : ligne **Démonstration** — bouton `Activer` **ou** état **indisponible + motif** (`demo.reason`), jamais un bouton qui échouera.
- **Erreurs** : zone `role="status" aria-live="polite"` rendant **le message du serveur tel quel** (FR-011), plus le code machine en petit.
- **Accessibilité** : `aria-expanded`, `aria-haspopup="dialog"`, focus au premier champ à l'ouverture, `Escape` ferme (via `onKeyDown` local, sans toucher au gestionnaire global de `Desktop`), clic extérieur ferme.
- **Aucune matière secrète** dans le DOM persistant : l'état local du composant est vidé au démontage et après chaque soumission.

### 5. Dashboard — états de missions

**`OrchestratedSection`** (réécriture du seul rendu, `getMissionStepJournal` conservé tel quel) et **`GovernedMissionsSection`** (nouveau) partagent un état de chargement commun :

```ts
type PanelState =
  | { kind: "loading" }
  | { kind: "unauthorized" }
  | { kind: "unavailable"; code: string; message: string }
  | { kind: "empty" }
  | { kind: "data"; items: T[]; truncated: boolean };
```

- **`unauthorized`** : `state.authenticated === false` **ou** `GovernedError.status === 401/403`. Rendu : « Connexion requise » + bouton **Se connecter** (ouvre le `SessionMenu` via `useSession`/événement).
- **`unavailable`** : `503`/`network`/code `unavailable` → « Runtime indisponible » + code machine. **Jamais** converti en `empty` (FR-017).
- **`empty`** : réponse serveur **réussie** avec `count === 0` → « Aucune mission ».
- **`data`** : liste réelle + `truncated` si `count === limit` (FR-019).
- **Invalidation** : `useEffect` dépendant de `useSession(s => s.epoch)` → refus de charger si non authentifié, rechargement si l'epoch change.
- **Nettoyage** (FR-020) : au passage à `unauthorized`, les `items` sont **remis à `[]`** — aucune ligne du tenant précédent ne subsiste.
- **Sondage** : conservé **uniquement** quand l'état est `data` avec une mission non terminale (comportement LOT 12 actuel), et **suspendu** hors session.

Ajouts à `cockpitClient.ts` (**additif, aucune fonction existante modifiée**) :
`listGovernedMissions(limit)` → `GET /api/cockpit/missions?limit=…` (`{count, missions}`).

### 6. Outil d'exploitation — `scripts/provision-operator.ts`

Entrée **exclusivement** par environnement (aucun mot de passe en argument) :

| variable | requis | rôle |
|----------|--------|------|
| `KELYOS_PROVISION_EMAIL` | oui | adresse de connexion (normalisée) |
| `KELYOS_PROVISION_PASSWORD` | oui | mot de passe (≥ 12) — **jamais affiché** |
| `KELYOS_PROVISION_TENANT` | oui | slug du tenant non-démo |
| `KELYOS_PROVISION_LABEL` | oui | libellé du principal humain |
| `KELYOS_PROVISION_SCOPES` | non | liste séparée par virgules ; absent ⇒ `DEFAULT_REAL_USER_SCOPES` |
| `KELYOS_PROVISION_ROTATE` | non | `1` ⇒ rotation explicite du mot de passe (compte existant) |

Comportement :
1. refuse si `NODE_ENV === "production"` ;
2. refuse si une variable requise manque ou si `password.length < MIN_PASSWORD_LENGTH` ;
3. `findLoginRecord(email)` : **absent** ⇒ `provisionRealUser({email,password,tenantSlug,label,scopes})` ; **présent** sans `ROTATE` ⇒ **échec explicite** (« compte existant ») sans écriture ; **présent** avec `ROTATE` ⇒ `upgradeCredentialParams(principalId, password)` ;
4. si `KELYOS_PROVISION_SCOPES` est fourni, **avertissement** explicite (le défaut est le moindre privilège) ;
5. sortie : e-mail normalisé, slug tenant, libellé, scopes **effectifs**, action (`created` | `rotated`), IDs non sensibles **omis** par défaut. **Jamais** de mot de passe, jeton ou hachage ;
6. code de sortie `0` (succès) / `1` (refus) / `2` (erreur d'exécution).

## Testing strategy

| suite | objet | assertions clés |
|-------|-------|-----------------|
| `session-state.test.ts` (**pur**) | module de projection | `projectSessionState` rend `mode` correct (démo vs réel) ; `anonymousSession` porte le motif ; `capabilitiesFor` dérive les 4 combinaisons (login indispo si secret ou base manquants ; démo indispo si drapeau faux **ou** réseau non autorisé, motif distinct) ; `findForbiddenKeys` détecte **chaque** clé interdite et renvoie `[]` sur une projection réelle |
| `session/route.test.ts` (**handler**) | `GET /api/session` | réponse **200** dans les 4 situations (aucun cookie / valide / expiré / révoqué) ; **jamais** `401`/`405` ; corps **sans** clé interdite ; `resolveAuth` **mocké** pour expirer/révoquer ; **`issueDemoSession`/`revokeSession` non appelés** (lecture seule) ; `POST`/`DELETE` **non régressés** (tests existants conservés verts) |
| `sessionClient.test.ts` (**pur**) | `parseSessionState` | forme valide → état typé ; `mode` inconnu / `capabilities` absentes / `null` → état **inconnu** (jamais faux « non connecté ») ; aucune clé interdite acceptée |
| `SessionMenu.test.tsx` | composant | indicateur par mode ; formulaire désactivé + motif quand `login.available === false` ; démo désactivée + motif ; message d'erreur rendu **verbatim** ; champ mot de passe vidé ; aucune valeur secrète en `localStorage` |
| `Dashboard.missions.test.tsx` | panneaux | les **quatre états** rendus distinctement ; `503` **n'est pas** rendu comme `empty` ; `401` **n'est pas** rendu comme `empty` ; `count === 0` → `empty` ; passage `authenticated → false` **vide** la liste ; rechargement sur changement d'`epoch` |
| `provision-operator.test.ts` | outil | refus production ; refus `< 12` ; création appelée avec les scopes par défaut ; doublon **refusé** sans écriture ; rotation appelle `upgradeCredentialParams` ; **la sortie ne contient jamais** le mot de passe |

## Gates (échelle VII)

1. `node node_modules/typescript/bin/tsc --noEmit` → **EXIT 0**.
2. `node node_modules/vitest/vitest.mjs run` → suite **complète** verte, incluant **non-régression** : `useKelyos.orchestrated.test.ts` (le mock `ensureDemoSession` reste appelé par les voies gouvernées), `useKelyos.code.test.ts`, `useKelyos.continuation.test.ts`, `catalogue.test.ts`, LOT 17, orchestrated, approval 008, audit 009, decision 010, memory 011, context 012.
3. **Aucune migration** appliquée ; `drizzle/meta/_journal.json` **inchangé**.
4. **Preuve live** `scripts/verify-session-live.ts` contre **Neon réel** — journalisée, et **exécutée avec un tenant éphémère nettoyé** :
   - T-A : `GET /api/session` sans cookie → `200`, `authenticated:false`, `mode:"none"`, `capabilities.demo.available === false` **avec motif**, `capabilities.login.available === true` ;
   - T-B : provisionnement réel puis `POST /api/auth/login` → **200** + cookie ; `GET /api/session` → `200`, `mode:"real"`, `principal.label`/`tenant.slug` attendus, `expiresAt` futur, **corps sans clé interdite** ;
   - T-C : `GET /api/cockpit/missions?limit=5` **avec** ce cookie → missions du tenant éphémère uniquement (**0** mission d'un autre tenant) ; `GET /api/cockpit/missions/orchestrated?limit=5` → même isolation ;
   - T-D : deux tenants A/B provisionnés, A ne voit jamais B (assertion d'isolation croisée) ;
   - T-E : `POST /api/auth/logout` → `GET /api/session` → `200`, `authenticated:false`, `reason:"revoked"` (ou motif équivalent) ; **rejeu** de la même requête cookie → `401` côté route métier (session **réellement** inutilisable) ;
   - T-F : `GET /api/session` avec un jeton forgé → `200`, `authenticated:false`, `reason:"invalid"` ;
   - T-G : `kernel_credentials` avant/après : **+1** par compte provisionné, **0** doublon (deuxième exécution refusée) ;
   - T-H : **nettoyage** (tenant, principal, identité, justificatif, sessions) → résidu **0**.

**Statut visé** : P048 **PROVEN-LIVE** — déverrouillage **réellement exercé** sur Neon réel, avec les limitations **consignées** : la démonstration reste **désactivée par configuration** (`KELYOS_DEMO_ENABLED` absent) et n'est donc prouvée qu'en **capacité lue** ; le provisionnement reste un **outil d'exploitation**, pas une auto-inscription ; la visibilité des missions est **lecture seule** (aucune création ajoutée).

## Boundaries & non-regression

- **Intacts** : `runGovernedOrchestrated`, `state-machine.ts`, `orchestrated-store.ts`, journal LOT 16 (`[id]/steps`), `login.ts`, `credentials.ts`, `identities.ts`, `session.ts`, `auth.ts`, `cookies.ts`, `http.ts`, routes `auth/login`, `auth/logout`, `runtime/missions/**`, `cockpit/missions/orchestrated/**`.
- **Modifiés de façon additive** : `src/app/api/session/route.ts` (`+ GET`), `src/lib/cockpitClient.ts` (`+ listGovernedMissions`), `src/components/os/MenuBar.tsx` (`+ <SessionMenu/>`), `src/components/apps/Dashboard.tsx` (rendu des panneaux), `src/components/os/Desktop.tsx` (`+ refresh()` au démarrage).
- **Créés** : `src/lib/session/{session-state,sessionClient,useSession}.ts`, `src/components/os/SessionMenu.tsx`, `src/components/apps/GovernedMissionsSection.tsx`, `scripts/provision-operator.ts`, `scripts/verify-session-live.ts`, suites de tests listées.
- **Aucune** nouvelle table, **aucune** colonne, **aucune** dépendance npm, **aucun** appel LLM.
