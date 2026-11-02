# Tasks — Feature 013 (P048) : Déverrouillage P0 — session opérateur visible et missions réellement visibles

**Spec** : [spec.md](./spec.md) · **Plan** : [plan.md](./plan.md) · **Data model** : [data-model.md](./data-model.md)
**Ordre d'exécution** : strictement T001 → T061. Chaque tâche est **atomique** et **vérifiable**. Aucune tâche ne commite.
**État d'exécution (2026-10-28)** : **T001–T061 exécutées**. Portes : `tsc --noEmit` EXIT 0 · `vitest run` **984 passed / 22 skipped / 0 failed** · `scripts/verify-session-live.ts` **37/37 OK** sur Neon réel · `drizzle/meta/_journal.json` inchangé. **Compte opérateur provisionné** (`kernel_credentials` = 1, identité `jeremy.ferrierpro@gmail.com`, tenant réel, portées `identity:read` + `mission:read` + `mission:write` + `tool:execute` + `runtime:read`). **Défaut réel corrigé après la livraison** : `assertTrustedOrigin` refusait en `403` toute requête adressée en `127.0.0.1` (voir `specs/REGISTRE.md`, P048 Notes) — 5 tests de régression ajoutés.
**Rappels de gouvernance** : aucune migration · `runGovernedOrchestrated`/`state-machine.ts`/LOT 16 intacts · `login.ts`/`credentials.ts`/`identities.ts`/`session.ts`/`auth.ts` **non modifiés** (`cookies.ts` n'a été touché qu'**après** la livraison, pour corriger la garde d'origine — aucun assouplissement : la règle devient plus exacte, pas plus permissive) · chaînes d'interface en **français** · commentaires de code en **français** · `npm` indisponible (utiliser `node node_modules/...`) · PowerShell (`;`, jamais `&&`).

## Phase 1 — Fondation pure (aucune I/O)

- [x] **T001** Créer `src/lib/session/session-state.ts` : constantes `SESSION_MODES`, `ANONYMOUS_REASONS` (fermé), `FORBIDDEN_KEYS` ; types `SessionMode`, `SessionCapability`, `SessionCapabilities`, `ActorLike` (structurel : `{principal:{label,kind,scopes}, tenant:{slug,isDemo}, session:{expiresAt}}`), `SessionState`. Aucun import de `@/lib/db`, `@/lib/kernel/*`, ni `node:*`.
      → **02/11/2026, vérifié** : session-state.ts:21 SESSION_MODES, :29 ANONYMOUS_REASONS, :44 FORBIDDEN_KEYS, types :22/:57/:63/:71, ActorLike :93 ; fichier sans aucun import
- [x] **T002** Implémenter `capabilitiesFor({authConfigured, dbConfigured, demoFlag, demoReachable, demoUnreachableReason?})` : `login.reason` non nul si `!authConfigured || !dbConfigured` (motif du premier manque, prévisible) ; `demo.reason` non nul si `!demoFlag` (motif « KELYOS_DEMO_ENABLED requis, hors production ») ou `!demoReachable` (motif réseau transmis). Invariant **I-3**.
      → **02/11/2026, vérifié** : session-state.ts:118-131 (priorite motif secret > base > drapeau > reseau, I-3) + session-state.test.ts:32-111 ; 19/19 rejoue 2 nov
- [x] **T003** Implémenter `projectSessionState(actor, caps, nowIso)` : `authenticated: true`, `mode = actor.tenant.isDemo ? "demo" : "real"`, `principal {label, kind}`, `tenant {slug, isDemo}`, `scopes` (copie triée, dédoublonnée), `expiresAt`, `reason: null`, `observedAt`. **Ne recopier aucun identifiant interne.**
      → **02/11/2026, vérifié** : session-state.ts:188-204 (mode, scopes tries/dedup :177, aucun ID interne) + test :114-147
- [x] **T004** Implémenter `anonymousSession(caps, reason, nowIso)` : `authenticated:false`, `mode:"none"`, `principal/tenant: null`, `scopes: []`, `expiresAt: null`, `reason` **validé** contre `ANONYMOUS_REASONS` (motif inconnu → `"not_authenticated"`).
      → **02/11/2026, vérifié** : session-state.ts:158-174 + normalizeAnonymousReason :134 (motif inconnu -> not_authenticated) + test :150-175
- [x] **T005** Implémenter `reasonOfAuthenticationFailure(message: string): (typeof ANONYMOUS_REASONS)[number]` : mappage **fermé** des six messages du noyau ; défaut `"not_authenticated"`. Aucun message brut retourné.
      → **02/11/2026, vérifié** : session-state.ts:144-155 mappage ferme 7 messages + defaut + test :178-194
- [x] **T006** Implémenter `findForbiddenKeys(value: unknown): string[]` : parcours récursif (objets, tableaux, profondeur bornée 12), comparaison **insensible à la casse** avec `FORBIDDEN_KEYS`, dédoublonnage, ordre stable.
      → **02/11/2026, vérifié** : session-state.ts:213-229 (recursion, borne 12 :206, toLowerCase :222, dedup+tri :228) + test :197-219
- [x] **T007** Écrire `src/lib/session/session-state.test.ts` : `projectSessionState` (réel vs démo) ; `anonymousSession` (motif inconnu normalisé) ; `capabilitiesFor` (4 combinaisons + priorité des motifs) ; `reasonOfAuthenticationFailure` (6 messages + défaut) ; `findForbiddenKeys` (`[]` sur une projection réelle, détection de **chaque** clé interdite, insensibilité à la casse). **Gate : suite verte.**
      → **02/11/2026, vérifié** : vitest run src/lib/session/session-state.test.ts -> 19 passed / 0 failed

## Phase 2 — Route de lecture d'état

- [x] **T008** Ajouter `GET` dans `src/app/api/session/route.ts` **sans toucher** `POST`/`DELETE` (diff limité à un nouvel export + ses imports). Structure : `baseContext` → `runGuarded` → capacités → `sessionBearer` → projection ou anonymisation.
      → **02/11/2026, vérifié** : api/session/route.ts:53-93 nouvel export GET ; POST :109 et DELETE :143 inchanges
- [x] **T009** Calculer les capacités **sans jamais lever** : `demoReachable` obtenu par `try { assertDemoReachable(req); true } catch (e) { motif = message }` ; `isAuthConfigured()` ; `isDatabaseConfigured()`.
      → **02/11/2026, vérifié** : route.ts:58-73 try assertDemoReachable -> motif ; isAuthConfigured/isDatabaseConfigured/demoEnabled lus sans lever
- [x] **T010** Brancher la résolution : `sessionBearer(req)` absent → `anonymousSession(caps, "no_cookie", now)`. Présent → `try { auth = await resolveAuth(bearer, defaultStore()); c.auth = auth; return projectSessionState(...) } catch (err) { return anonymousSession(caps, reasonOfAuthenticationFailure(msg), now) }`. **Aucun `throw`** ne doit sortir de ce bloc pour un échec d'authentification (FR-001).
      → **02/11/2026, vérifié** : route.ts:78-91 no_cookie puis resolveAuth en try/catch -> anonyme motive, c.auth pose, aucun throw sortant
- [x] **T011** Garde anti-régression explicite dans le code : commentaire de bloc en français rappelant que ce handler **n'émet, ne rafraîchit et ne révoque** rien (FR-004) et qu'il ne doit **jamais** appeler `ensureDemoIdentity`/`issueDemoSession`/`revokeSession`/`renewSession`.
      → **02/11/2026, vérifié** : route.ts:48-52 commentaire FR-004 nommant ensureDemoIdentity/issueDemoSession/revokeSession/renewSession comme interdits
- [x] **T012** Écrire `src/app/api/session/get.route.test.ts` (handler direct, `vi.mock` de `@/lib/kernel/auth` et `@/lib/db`) : aucun cookie → `200` `no_cookie` ; cookie valide → `200` `mode` attendu + `principal.label` + `expiresAt` ; cookie expiré → `200` `expired` ; cookie révoqué → `200` `revoked` ; jeton forgé → `200` `invalid` ; store indisponible → `200` `unavailable` + `capabilities.login.available === false`. **Assertion centrale : aucun statut `401`/`405`/`403`.**
      → **02/11/2026, vérifié** : get.route.test.ts:99,140,161,171,178,185 (+ capacites login :122/:132) -> 16 passed / 0 failed
- [ ] **T013** Ajouter au même fichier : assertions d'**assainissement** (`findForbiddenKeys(body) === []` sur les 5 réponses) et d'**absence d'effet** (`issueDemoSession`, `revokeSession`, `renewSession` **jamais** appelés).
- [x] **T014** Vérifier la **non-régression** des tests existants de `POST`/`DELETE /api/session` (les conserver verts sans les modifier). **Gate : suite verte.**
      → **02/11/2026, vérifié** : get.route.test.ts:218-244 POST reste 403 fail-closed, DELETE idempotent + cookie efface, GET/POST/DELETE co-exposes

## Phase 3 — Client et magasin de session

- [x] **T015** Créer `src/lib/session/sessionClient.ts` : `readSessionState()`, `loginReal(email, password)`, `logoutReal()`, `activateDemo()` — `fetch` **same-origin** avec `credentials: "same-origin"`, **aucun** header `Authorization`, **aucun** stockage. Erreurs normalisées en `{code, message, status}` (jamais de `throw` nu).
      → **02/11/2026, vérifié** : sessionClient.ts:45-77 credentials same-origin, 0 header Authorization, 0 stockage, erreurs {code,message,status}
- [x] **T016** Implémenter `parseSessionState(value: unknown): { ok: true; state } | { ok: false }` (**pur, fail-closed**) : valide `authenticated`, `mode ∈ SESSION_MODES`, `capabilities.{login,demo}.available` booléens, cohérence **I-1/I-2** ; toute anomalie ⇒ `{ok:false}` (le magasin passera `status:"unknown"`, **jamais** « non connecté »).
      → **02/11/2026, vérifié** : sessionClient.ts:100-135 fail-closed pur, I-1/I-2/I-3 + findForbiddenKeys :114
- [x] **T017** Écrire `src/lib/session/sessionClient.test.ts` : `parseSessionState` accepte une projection valide (réelle + démo + anonyme) ; refuse `null`, `{}`, `mode` hors énumération, `capabilities` manquantes, `authenticated:true` avec `mode:"none"`, `authenticated:false` sans `reason`.
      → **02/11/2026, vérifié** : sessionClient.test.ts:47-156 -> 21 passed / 0 failed
- [ ] **T018** Créer `src/lib/session/useSession.ts` (zustand `create`, **sans** `persist`) : état `{status, state, error, epoch}` + actions `refresh`, `login`, `logout`, `activateDemo`, `reset`. `refresh()` : `idle → loading → ready|unknown|error`. `epoch` incrémenté quand le couple `(authenticated, principal.label, tenant.slug, reason)` **change**, à chaque `logout`, et à chaque erreur `401/403`.
- [x] **T019** Implémenter `login()` : garde anti-double-soumission (`status === "loading"` ⇒ retour immédiat), appel `loginReal`, succès ⇒ `refresh()` puis `{ok:true}`, échec ⇒ `error` posé et **message serveur inchangé** rendu à l'appelant. **Aucun mot de passe conservé** au-delà de l'appel.
      → **02/11/2026, vérifié** : useSession.ts:121-136 (garde loading :122, refresh apres succes :132, message serveur inchange, mdp non conserve) + useSession.test.ts:127-160
- [x] **T020** Implémenter `logout()` : si `mode === "demo"` ⇒ `DELETE /api/session`, sinon `POST /api/auth/logout` ; puis **toujours** `refresh()` (le serveur est la vérité, pas le client) et `epoch+1`.
      → **02/11/2026, vérifié** : useSession.ts:161-172 (mode demo -> DELETE /api/session, sinon POST /api/auth/logout ; refresh + epoch+1) + test :164-193
- [x] **T021** Implémenter `activateDemo()` : si `capabilities.demo.available === false` ⇒ retour immédiat `{ok:false, message: reason}` **sans requête** (FR-009) ; sinon `POST /api/session` puis `refresh()`.
      → **02/11/2026, vérifié** : useSession.ts:175-187 retour {ok:false,message:reason} sans requete si demo.available===false + test :197-228
- [x] **T022** Écrire `src/lib/session/useSession.test.ts` : `refresh` sur `parse` invalide ⇒ `status:"unknown"` ; `login` en `loading` n'appelle pas le client ; `logout` choisit la bonne route selon `mode` ; `activateDemo` **n'appelle pas** le réseau si indisponible ; `epoch` change exactement sur changement d'identité. **Gate : suite verte.**
      → **02/11/2026, vérifié** : useSession.test.ts -> 15 passed / 0 failed

## Phase 4 — Contrôle de session dans la barre de menus

- [x] **T023** Créer `src/components/os/SessionMenu.tsx` (`"use client"`) : bouton indicateur (`aria-haspopup="dialog"`, `aria-expanded`) + panneau `AnimatePresence`. Libellés français : `Non connecté`, `· réel`, `· démo`, `État inconnu`.
      → **02/11/2026, vérifié** : SessionMenu.tsx:1 'use client', :198-199 aria-haspopup/aria-expanded, :208 AnimatePresence ; libelles session-view.ts:80/:91/:101/:99
- [ ] **T024** Implémenter le formulaire de connexion : `<label>` **visibles** (`htmlFor`), `type="email"` + `autoComplete="username"`, `type="password"` + `autoComplete="current-password"` + `minLength={12}`, bouton `Se connecter` désactivé si `status === "loading"` **ou** `capabilities.login.available === false`. Si indisponible : motif affiché **sous** le bouton (texte serveur). État local du formulaire vidé après chaque soumission.
- [x] **T025** Implémenter la vue authentifiée : `principal.label` + `kind`, `tenant.slug` (+ badge `démo` si `isDemo`), `scopes` en lecture, `expiresAt` formaté localement, bouton `Se déconnecter`.
      → **02/11/2026, vérifié** : SessionMenu.tsx:229-247 + session-view.ts:151-165 (principal+kind, tenant+· démo, scopes, expiresAt) formatage local :39-44/:235
- [x] **T026** Implémenter la ligne **Démonstration** : si `available` ⇒ bouton `Activer la démonstration` ; sinon texte `Indisponible — <motif>` + `aria-disabled` (jamais un bouton actif). Le motif est **verbatim** du serveur.
      → **02/11/2026, vérifié** : SessionMenu.tsx:387-402 bouton 'Activer la démonstration' si available, sinon 'Indisponible — <motif>' + aria-disabled, motif verbatim (session-view.ts:136-138)
- [x] **T027** Implémenter le retour d'erreur : `<div role="status" aria-live="polite">` contenant le **message serveur tel quel** + le `code` en `text-[10px] text-text3`. Aucune reformulation.
      → **02/11/2026, vérifié** : SessionMenu.tsx:405-409 role=status aria-live=polite + message serveur tel quel + code :10px
- [x] **T028** Fermeture : clic extérieur (`pointerdown` sur `document`), `Escape` (`onKeyDown` local, **sans** modifier le gestionnaire global de `Desktop`), focus au premier champ à l'ouverture, restitution du focus au bouton à la fermeture.
      → **02/11/2026, vérifié** : SessionMenu.tsx:119-128 pointerdown document, :107-116 Escape (ecart de HOW consigne :103-106), focus :99, restitution :87-90
- [x] **T029** Monter `<SessionMenu />` dans `src/components/os/MenuBar.tsx`, **à droite**, avant l'horloge ; ne toucher à aucun autre élément.
      → **02/11/2026, vérifié** : MenuBar.tsx:188 <SessionMenu /> monte a droite avant l'horloge (:189-198)
- [x] **T030** Extraire le **modèle de vue pur** dans `src/lib/session/session-view.ts` (aucun import React, aucun `.tsx`) : `sessionIndicator(state)` → `{label, tone, modeLabel, hint}` ; `loginFormView(state, status)` → `{canSubmit, disabledReason, passwordHelp}` ; `demoRowView(state)` → `{available, label, reason}` ; `identityRows(state)` → paires `{key, label, value}[]`. Le composant `SessionMenu.tsx` (T023–T028) devient un **rendu mince** de ce modèle : toute décision d'affichage reste testable en `node`.
      → **02/11/2026, vérifié** : session-view.ts sans aucun import React (sessionIndicator :77, loginFormView :105, demoRowView :127, identityRows :146) ; SessionMenu.tsx:73-84 rend ce modele
- [x] **T030b** Écrire `src/lib/session/session-view.test.ts` : indicateur distinct par `mode` (`none`, `real`, `demo`) et pour l'état **inconnu** (jamais présenté comme « non connecté ») ; formulaire non soumissible + motif quand `login.available === false` ; démo indisponible ⇒ `available:false` + motif **verbatim** du serveur ; `identityRows` sans aucun identifiant interne ; `hint` de troncature d'identité. **Gate : suite verte.**
      → **02/11/2026, vérifié** : session-view.test.ts -> 22 passed (inconnu != 'non connecté' :79, formulaire ferme + motif :115, demo :144, aucune valeur interne :174, troncature :99)
  *Justification (honnêteté de la preuve)* : `vitest.config.ts` ne collecte que `src/**/*.test.ts` et `scripts/**/*.test.ts` avec `environment: "node"`, et le dépôt ne contient **ni jsdom ni @testing-library**. Un `SessionMenu.test.tsx` ne serait donc **jamais exécuté** : il donnerait une fausse preuve. La preuve visuelle du composant est portée par le navigateur (T055) et par ce modèle pur.

## Phase 5 — Démarrage et invalidation

- [x] **T031** Dans `src/components/os/Desktop.tsx`, ajouter après le `useEffect` d'hydratation : `useEffect(() => { if (booted) void useSession.getState().refresh(); }, [booted])`. Aucune autre modification.
      → **02/11/2026, vérifié** : Desktop.tsx:47-50 useEffect(() => { if (booted) void useSession.getState().refresh(); }, [booted]) ; seul ajout, apres hydratation :37-44
- [ ] **T032** Ajouter le **sondage de cohérence** dans `useSession` (pas dans `Desktop`) : intervalle **60 s** actif **uniquement** si `mode ∈ {real, demo}` ; arrêt immédiat quand `mode === "none"` ; nettoyage à la destruction. Sert l'Edge Case « deux onglets » et la détection d'expiration.

## Phase 6 — Visibilité des missions (quatre états)

- [x] **T033** Ajouter `listGovernedMissions(limit)` à `src/lib/cockpitClient.ts` (additif, aucune fonction existante modifiée) → `GET /api/cockpit/missions?limit=…` typé `{count, missions}` avec `GovernedMission` réutilisé.
      → **02/11/2026, vérifié** : cockpitClient.ts:220-226 listGovernedMissions(limit) -> GET /api/cockpit/missions?limit=, {count,missions}, GovernedMission :43
- [x] **T034** Créer `src/lib/session/mission-panel.ts` (**hors `src/components`**, pur, aucun import React) : type `PanelState<T>` + `panelStateFromError(err)` : `status 401|403` ⇒ `unauthorized` ; `status 503`|`code==="unavailable"`|`code==="network"` ⇒ `unavailable` ; autre ⇒ `unavailable` (jamais `empty`) ; plus `panelCopy(state)` (libellés français des quatre états) et `truncationLabel(count, limit)`. Aucun composant ne décide d'un état : il **rend** `PanelState`.
      → **02/11/2026, vérifié** : session/mission-panel.ts:17-84 (PanelState, panelStateFromError 401/403 -> unauthorized :48, jamais empty :46-51, panelCopy :65, truncationLabel :81) ; 0 import React
- [ ] **T035** Réécrire le **rendu** de `OrchestratedSection` (`src/components/apps/Dashboard.tsx`) sur `PanelState` : `loading` (squelette), `unauthorized` (bouton `Se connecter` ouvrant le panneau de session), `unavailable` (« Runtime indisponible » + code), `empty` (« Aucune mission orchestrée »), `data` (liste actuelle, **journal LOT 16 conservé tel quel**). Ne pas modifier `StepJournalPanel` ni `getMissionStepJournal`.
- [x] **T036** Ajouter `truncated` : si `count === limit`, afficher `— affichage limité à N` (FR-019). Limite du panneau : **10** (valeur actuelle conservée).
      → **02/11/2026, vérifié** : Dashboard.tsx:30 limite 10 + rendu truncationLabel :286/:416 + mission-panel.ts:81-84 ; mission-panel.test.ts:127-134 verts
- [x] **T037** Créer `src/components/apps/GovernedMissionsSection.tsx` : même `PanelState`, source `listGovernedMissions(10)`, colonnes/goal + état + horodatage (`createdAt`), aucune action mutante (lecture seule).
      → **02/11/2026, vérifié** : artefact reel = Dashboard.tsx:257-324 (fonction interne GovernedMissionsSection ; le fichier planifie n'existe pas) : PanelState :258, listGovernedMissions(10) :263, libelle+etat+createdAt :305-316, 0 action mutante
- [x] **T038** Brancher l'**invalidation** : chaque panneau lit `const epoch = useSession((s) => s.epoch)` et `const authed = useSession((s) => s.state?.authenticated ?? false)` ; `useEffect(..., [epoch])` ; si `!authed` ⇒ `setState({kind:"unauthorized"})` **et** `items` remis à `[]` (FR-020). Le sondage LOT 12 (3 s) reste **conditionné** à `data` + mission non terminale + `authed`.
      → **02/11/2026, vérifié** : Dashboard.tsx:259-284 et :337-364 (epoch+authed lus au store, effet [epoch,authed,load], !authed => items vides, setExpanded(null) :359) ; sondage LOT 12 conditionne :371-379
- [x] **T039** Monter `<GovernedMissionsSection />` dans `Dashboard`, juste avant `OrchestratedSection`, section « Missions gouvernées ».
      → **02/11/2026, vérifié** : Dashboard.tsx:209 <GovernedMissionsSection /> juste avant :212 <OrchestratedSection />, titre 'Missions gouvernées' :291
- [x] **T040** Écrire `src/lib/session/mission-panel.test.ts` : les **quatre états** sont distincts ; `503` **n'est pas** `empty` ; `401` **n'est pas** `empty` ; `403` ⇒ `unauthorized` ; `code:"network"` ⇒ `unavailable` ; erreur inconnue ⇒ `unavailable` (jamais `empty`) ; `panelCopy` fournit un libellé français non vide pour chaque état ; `truncationLabel(count, limit)` ne mentionne la troncature que si `count >= limit`. **Gate : suite verte.** Le rendu React (listes réellement vidées au changement d'`epoch`) est prouvé en navigateur (T055), pas par un `.tsx` non collecté.
      → **02/11/2026, vérifié** : mission-panel.test.ts -> 16 passed (503 != empty :29, 401 :19, 403 :25, reseau :38/:49, inconnue :43, 4 titres distincts :107, troncature :127)

## Phase 7 — Provisionnement opérateur

- [x] **T041** Créer `scripts/provision-operator.ts` : lecture **exclusive** par `process.env` (`KELYOS_PROVISION_EMAIL`, `_PASSWORD`, `_TENANT`, `_LABEL`, `_SCOPES?`, `_ROTATE?`), chargement de `.env.local` via `dotenv` (comme `scripts/launch.ts`), **aucun** argv pour un secret.
      → **02/11/2026, vérifié** : scripts/provision-operator.ts:20-28 dotenv comme launch.ts, :62-111 lecture exclusive de process.env, :180 invocation directe
- [x] **T042** Gardes d'entrée : refus si `NODE_ENV === "production"` (exit 1, message explicite) ; refus si une variable requise manque (exit 1, **nom des variables** listés) ; refus si `password.length < MIN_PASSWORD_LENGTH` (exit 1, minimum affiché, **mot de passe jamais affiché**).
      → **02/11/2026, vérifié** : provision-operator.ts:65-67 production refusee, :69-75 variables citees par nom, :78-81 MIN_PASSWORD_LENGTH sans jamais citer le mot de passe ; exit 1 :170-172
- [x] **T043** Logique : `findLoginRecord(email)` → `null` ⇒ `provisionRealUser({email, password, tenantSlug, label, scopes ?? DEFAULT_REAL_USER_SCOPES, status:"active", verified:true})`, action `created` ; **existant** et `ROTATE !== "1"` ⇒ message « compte existant — aucune écriture » et exit **1** ; **existant** et `ROTATE === "1"` ⇒ `upgradeCredentialParams(principalId, password)`, action `rotated`.
      → **02/11/2026, vérifié** : provision-operator.ts:123-147 findLoginRecord null -> provisionRealUser(active/verified) ; existant sans ROTATE -> exit 1 sans ecriture ; ROTATE=1 -> upgradeCredentialParams :133
- [x] **T044** Sortie : e-mail normalisé, slug tenant, libellé, scopes **effectifs**, action, et — si `KELYOS_PROVISION_SCOPES` fourni — **avertissement** explicite « le défaut est le moindre privilège ». **Aucun** mot de passe, jeton ou hachage, **aucun** identifiant interne.
      → **02/11/2026, vérifié** : provision-operator.ts:149-155 e-mail normalise, slug, libelle, portees effectives, action, avertissement _SCOPES ; aucun secret ni ID interne
- [x] **T045** Écrire `scripts/provision-operator.test.ts` (`vi.mock` de `@/lib/kernel/identities`) : refus production ; refus `< 12` ; création avec `DEFAULT_REAL_USER_SCOPES` quand `_SCOPES` absent ; doublon **refusé sans écriture** ; rotation ⇒ `upgradeCredentialParams` appelé ; **assertion de sortie** : le mot de passe n'apparaît dans **aucune** ligne de sortie. **Gate : suite verte.**
      → **02/11/2026, vérifié** : provision-operator.test.ts -> 12 passed (production :82, <12 sans citation :89, noms de variables :99, defauts :127, doublon sans ecriture :138, rotation :147, absence de mdp :155)

## Phase 8 — Preuve live contre Neon réel

- [x] **T046** Créer `scripts/verify-session-live.ts` : charge `.env.local`, refuse si `DATABASE_URL` absent (exit 2), journalise chaque assertion `[T-XX] … OK/KO`.
      → **02/11/2026, vérifié** : verify-session-live.ts:83-88 dotenv puis exit 2 si DATABASE_URL absent ; journal [T-xx] OK/KO :45-52
- [x] **T047** Case **T-A** : `GET /api/session` (handler **importé directement**, pas de serveur HTTP) sans cookie → `200`, `authenticated:false`, `mode:"none"`, `reason:"no_cookie"`, `capabilities.demo.available === false` **avec motif**, `capabilities.login.available === true` ; `findForbiddenKeys === []`.
      → **02/11/2026, vérifié** : verify-session-live.ts:100-116 7 assertions T-A (200, authenticated:false, mode none, no_cookie, login.available, demo.available avec motif, findForbiddenKeys vide)
- [ ] **T048** Case **T-B** : provisionner un tenant **éphémère** A (slug `p048-verify-a-<ts>`) via `provisionRealUser` ; `POST /api/auth/login` (handler) avec les identifiants → `200` + `Set-Cookie` ; construire la requête suivante avec ce cookie → `GET /api/session` → `200`, `mode:"real"`, `principal.label`/`tenant.slug` attendus, `expiresAt` dans le futur, `findForbiddenKeys === []`.
- [ ] **T049** Case **T-C** : avec le cookie A, `GET /api/cockpit/missions?limit=5` → **200**, `count` = nombre réel de missions de A (`0` attendu sur un tenant neuf) ; `GET /api/cockpit/missions/orchestrated?limit=5` → **200**, `0` mission.
- [ ] **T050** Case **T-D** : provisionner B ; avec le cookie **A**, aucune mission de B ; avec le cookie **B**, aucune mission de A — assertion croisée explicite sur les `id` (FR-020).
- [x] **T051** Case **T-E** : `POST /api/auth/logout` avec le cookie A → `200` ; `GET /api/session` avec le **même** cookie → `200`, `authenticated:false`, `reason` ∈ {`revoked`, `invalid`} ; requête métier avec ce cookie → **401** (session **réellement** inutilisable).
      → **02/11/2026, vérifié** : verify-session-live.ts:168-180 logout 200, relecture avec le meme cookie 200/authenticated:false/reason in {revoked,invalid}, requete metier 401
- [x] **T052** Case **T-F** : `GET /api/session` avec un jeton forgé (`Bearer deadbeef…`) → `200`, `authenticated:false`, `reason:"invalid"`.
      → **02/11/2026, vérifié** : verify-session-live.ts:183-187 jeton forgé -> 200, non authentifie, reason invalid
- [ ] **T053** Case **T-G** : compte de `kernel_credentials` avant/après : `+2` (A et B), **0** doublon après une seconde tentative de provisionnement sur le même e-mail (exécution refusée) ; vérifier par requête directe Drizzle.
- [ ] **T054** Case **T-H** : nettoyage complet (sessions A/B, justificatifs, identités, principals, tenants éphémères, missions éventuelles) ; recompter → **résidu 0**. Journaliser le décompte final.
- [x] **T055** Exécuter `node node_modules/tsx/dist/cli.mjs scripts/verify-session-live.ts` et journaliser la sortie **intégrale** dans le rapport de convergence. **Joué le 02/11/2026 avec la sortie intégrale archivée** : `node --env-file=.env.local node_modules/tsx/dist/cli.mjs scripts/verify-session-live.ts` → **`RÉSULTAT : 100 % OK`**, `SESSION_EXIT=0`, **37** assertions `[T-*] OK` (`log/v0-t048-session-live.log`, `[T-A]` à `[T-H]`). Note de forme, **mesurée** : ce script **s'auto-charge** (`verify-session-live.ts:83` =
`dotenv.config({ path: __dirname/../.env.local })`, appelé **dans `main()`** avant la garde
`isDatabaseConfigured()` de `:85-88`) — il aurait donc rendu la même sortie **sans** `--env-file`.
La fausse conclusion du 02/11 au matin ne vient **pas** de ce script : elle vient de
`verify-audit-live.ts`, qui ne charge **aucun** fichier d'environnement et se refuse donc lui-même
sous `npx tsx`. Les deux formes sont consignées dans `docs/GUIDE-PREUVES-KELYOS.md` § 1.2
(familles « auto-charge » / « `--env-file` obligatoire »).

## Phase 9 — Portes et convergence

- [x] **T056** Exécuter les **portes V** dans l'ordre et consigner les résultats exacts : (1) `node node_modules/typescript/bin/tsc --noEmit` → EXIT 0 ; (2) `node node_modules/vitest/vitest.mjs run` → **suite complète**, `0 failed`, avec mention explicite des suites de non-régression vertes (`useKelyos.orchestrated`, `useKelyos.code`, `useKelyos.continuation`, `catalogue`, LOT 17, orchestrated, approval 008, audit 009, decision 010, memory 011, context 012) ; (3) vérifier `drizzle/meta/_journal.json` **inchangé** (`git diff --stat` sur `drizzle/` = vide).
      → **02/11/2026, rejouées** : (1) **EXIT 0** (`log/v0-gate-tsc.log`, 0 octet de sortie) ; (2) **2739 passed / 22 skipped / 0 échec**, `VITEST_EXIT=0`, 197 fichiers (`log/v0-vitest-full-2nov.log`) — les suites nommées sont **toutes** dans ce journal (27 lignes de test citant orchestrated/code/continuation/catalogue/LOT 17/approval/audit/decision/memory/context) ; (3) `git diff --stat -- drizzle/meta/_journal.json drizzle/0012* drizzle/0013* drizzle/0014*` → **vide** (le journal et les migrations propres à cette unité sont inchangés ; les `0026`→`0029` relèvent des unités postérieures et sont hors du contrôle demandé). Les **22 skipped** sont les **4** fichiers d'intégration : re-lancés à part avec le bon chargement d'environnement, ils rendent **22 passed / 0 failed** (`log/v0-integration-2nov.log`).
- [x] **T057** Mesure **fonctionnelle** de bout en bout (SC-005) : rechercher dans `src/components/**` toute occurrence de « Jeton d'accès requis. » rendue comme état d'écran → **0** attendue (le message ne doit subsister que dans `src/lib/kernel/auth.ts` comme message d'API).
      → **02/11/2026, vérifié** : grep -rn 'Jeton d'accès requis' src/components/ -> 0 ; ne subsiste dans kernel/auth.ts:38 et auth-display.ts:28
- [x] **T058** Mettre à jour `specs/REGISTRE.md` : passer **P048** à `PROVEN-LIVE` (ou statut honnête réellement atteint) avec la ligne d'index enrichie et la section détaillée (Statut/Sources/Terrain réel/Décisions/Architecture/Notes) — **sans** promotion au-delà de ce qui est prouvé.
      → **02/11/2026, vérifié** : REGISTRE.md:120 ligne d'index enrichie + :691-702 section P048 PROVEN-LIVE
- [x] **T059** Mettre à jour `spec.md` (Statut) et `checklists/requirements.md` (Notes) pour refléter l'état réel de livraison ; **aucune** affirmation non vérifiée.
      → **02/11/2026, vérifié** : spec.md:7-9 statut + reserve honnete ; checklists/requirements.md:37-44 (livraison, portes chiffrees, limites levees, ecart de plan T030/T040)
- [ ] **T060** Contrôle final de non-régression par diff : confirmer qu'**aucun** des fichiers suivants n'a été modifié — `src/lib/kernel/{login,credentials,identities,session,auth,cookies,http}.ts`, `src/lib/kernel/{state-machine,orchestrated-store,execution,approval}.ts`, `src/app/api/auth/**`, `src/app/api/cockpit/missions/orchestrated/**`, `src/app/api/runtime/missions/**`, `drizzle/**`.
- [x] **T061** Rédiger le **rapport de point** demandé par l'utilisateur (« nous referons un point à la fin de cette étape ») : ce qui est déverrouillé, ce qui reste, et la suite (moteurs à construire/partiels → mini-applications métiers → branchement de l'écosystème dans l'interface). **AUCUN commit, AUCUN push.**
      → **02/11/2026, vérifié** : REGISTRE.md:702 Notes = ce qui est deverrouille, limites levees, suite ; 'aucun commit/push' verifie (git log --grep=P048 vide)

## Extension 013bis — amorçage du premier compte dans l'interface (livrée 2026-10-28)

Origine : retour utilisateur (« J'ai eu des erreurs qui disaient que je n'étais pas reconnu. Il faudrait peut-être créer un système register avec le système de connexion ? ») et arbitrage rendu en deux temps (« Les deux, en deux temps ») : amorçage du **premier** compte maintenant, comptes d'équipe gérés par le propriétaire plus tard.

- [x] **T062** Module PUR `src/lib/session/bootstrap.ts` : `bootstrapAvailability` (persistance → revendication → réseau, du plus définitif au plus contingent), `deriveTenantSlug` (slug assaini, jamais celui de la démo), `deriveLabel`. Un décompte incohérent (`!== 0`, incl. NaN) **ferme** la porte. 15 tests.
- [x] **T063** Route `src/app/api/auth/register/route.ts` : `GET` (sonde, **toujours 200**, motif exploitable) + `POST` (création one-shot). Gardes dans l'ordre : origine → persistance → revendication → réseau → corps. Jeton dans le cookie **HttpOnly** seulement, jamais dans le JSON. Re-vérification du décompte juste avant l'écriture + verrou single-flight. 13 tests de contrat.
- [x] **T064** Vue pure `registerFormView` (`src/lib/session/session-view.ts`) + 10 tests : visibilité **strictement** pilotée par la sonde serveur (`null`/`false` ⇒ masqué), règles locales jamais plus permissives (adresse, 12 caractères, confirmation, double soumission).
- [x] **T065** Client (`readRegistration`, `registerFirstOperator`), magasin (`useSession.register` — ne pré-juge pas, relaie le refus serveur, relit l'état après succès), UI (`SessionMenu.tsx` : bloc « Première installation », trois champs, focus rendu au champ e-mail après refus).
- [x] **T066** Portes : `tsc --noEmit` **EXIT 0** ; suite complète **1022 passés / 22 ignorés / 0 échec** (88 fichiers : 84 passés, 4 ignorés) ; **aucune migration**, `drizzle/meta/_journal.json` inchangé.
- [x] **T067** Preuve en vif (`127.0.0.1:3000`, instance réelle, compte déjà provisionné) : `GET /api/auth/register` → **200** `{"available":false,"reason":"Un compte existe déjà : l'inscription initiale est close définitivement."}` ; `POST` même origine, corps valide → **403** `forbidden` avec le même motif, **avant** toute écriture. La porte est donc **close** là où elle doit l'être.
- [x] **T068** Écart assumé et journalisé vis-à-vis de T060 : `src/lib/kernel/identities.ts` reçoit `countCredentials()` (**addition pure**, aucune fonction existante touchée) ; `src/lib/kernel/config.ts` reçoit `bootstrapEnabled()` (drapeau distinct de la démo, non refusé en production) ; `src/app/api/auth/**` reçoit une **nouvelle** route (`register`), aucune route existante modifiée.
- [ ] **T069** **Non prouvé en vif** : le chemin **OUVERT** du `POST` (instance neuve) n'a pas été exécuté sur Neon, car l'instance réelle est déjà revendiquée. Preuve actuelle : 13 tests de contrat avec persistance simulée (`countCredentials`/`provisionRealUser`/`mintSession` mockés). Une preuve live exigerait une base vierge — décision d'exploitation, pas de code.
- [ ] **T070** Reste de la portée choisie : **comptes d'équipe gérés par le propriétaire** (invitation, rôles, portées), à porter par une feature dédiée après les mini-applications métiers.

---

## Régularisation du 02/11/2026 — les **13** cases qui restent ouvertes, dites nommément

Ce qui est réellement livré (et qui rendait ces cases fausses en bloc) : le module pur
`src/lib/session/session-state.ts`, le client `sessionClient.ts`, le store `useSession.ts`, le menu
`src/components/os/SessionMenu.tsx` monté dans `MenuBar.tsx:188`, le modèle `session-view.ts`,
la section gouvernée dans `Dashboard.tsx:257-324`, `scripts/provision-operator.ts` et
`scripts/verify-session-live.ts`. **Mesure du jour** : `vitest run` des 10 fichiers de la feature →
**191 passed / 0 failed**, `tsc --noEmit` **EXIT 0**, `git diff --stat -- drizzle/` **vide**.

Trois familles d'écarts, chacune avec sa mesure :

1. **Écran non conforme à la FR (2 cases).**
   - **T035** : `Dashboard.tsx:233-235` rend l'état `unauthorized` sous forme de **consigne textuelle**
     (« Connexion : barre de menus, en haut à droite. ») alors que la FR demande un **bouton**
     `Se connecter` qui ouvre le panneau de session. Mesure : `grep -rn "Se connecter" src/components`
     → **1** seul résultat, `SessionMenu.tsx:291` — le bouton n'existe pas dans le panneau.
   - **T024** : `SessionMenu.tsx:130-143` ne vide que `setPassword("")` (`:136`) ; le champ `email`
     (contrôlé `:264`) n'est **jamais** réinitialisé → « état local du formulaire vidé après chaque
     soumission » non atteint.
2. **Store : des états déclarés, jamais produits (3 cases).**
   - **T018** : `useSession.ts:20` déclare le statut `"error"`, **jamais posé** (affectations réelles
     `:80/:90/:96/:107/:126/:148/:163/:192`) ; `epoch` n'est pas incrémenté sur 401/403 (`:128-131`).
   - **T032** : `reset()` (`:190-193`, arrêt du sondage à la destruction) n'a **aucun appelant** de
     production — seul `useSession.test.ts:70` l'appelle.
   - **T013** : `get.route.test.ts` n'assainit que **2** réponses sur 6 (`:151`, `:191`) et
     `renewSession` n'est **jamais** asserté (0 occurrence dans le fichier).
3. **La preuve live `verify-session-live.ts` est la moins rigoureuse des phases (7 cases).**
   Assertions manquantes, relevées ligne à ligne : **T048** `principal.label` jamais asserté et
   `expiresAt` vérifié comme simple chaîne (`:134`) et non « dans le futur » ; **T049** le « 0 mission
   **orchestrée** » n'est pas asserté (`:142-145` teste `typeof count === "number"` + `Array.isArray`) ;
   **T050** aucune assertion croisée sur les `id` entre tenants A et B (`:156-160`) ;
   **T053** pas de décompte `kernel_credentials` avant/après ni de seconde tentative sur le même
   e-mail (`:189-200`) ; **T054** recompte de résidu limité à tenants+principaux (`:214-218`),
   sessions/justificatifs/identités non re-comptés ; **T055** **aucune sortie intégrale archivée** —
   `grep "RÉSULTAT : 100 % OK"` ne touche que les scripts et les registres, rien dans `log/` ;
   **T056** les portes de la livraison n'ont **aucun artefact** daté de 013 (aucune sortie de suite
   complète au moment de la livraison, aucune non-régression nommée par suite).
   **Correction de ce que j'avais écrit le 02/11 au matin** : « le rejeu est impossible,
   `.env.local` ne porte aucune clé `DATABASE_URL` (compté à tort **84 clés** ; relevé exact :
   **84 lignes**, dont **35 lignes de clé**, **33 distinctes**) ». **Faux**, sur deux points mesurés
   depuis : (1) la clé **est** dans `.env.local` — ligne **8**, mais préfixée d'**une espace**
   (` DATABASE_URL=`), donc mon `grep "^DATABASE_URL="` ne la voyait pas ; mesure sans affichage de
   la valeur : **PRESENT, longueur 151** ; (2) les specs Playwright tournent : la suite complète
   rend **81 passed / 0 failed**, `PW_EXIT=0` aujourd'hui (`log/v0-pw-full-2nov-replay.log`, serveur
   démarré avec `KELYOS_DEMO_ENABLED=1` au process, fichier `.env.local` **jamais** modifié). Le
   premier run du jour, **41 failed / 23 passed / 17 non joués** (`log/v0-pw-full-2nov.log`), n'était
   pas un défaut du dépôt : `reuseExistingServer: true` a **réutilisé un serveur laissé sans le
   flag**, et `/api/session` répondait `forbidden` « Mode démonstration désactivé ». C'est la leçon
   écrite dans `docs/GUIDE-PREUVES-KELYOS.md`. **Reste acquis** : T055 et T056 sont payées (rejouées
   et archivées) ; les **cinq** cases T048/T049/T050/T053/T054 portent toujours des **assertions
   manquantes dans le script**, et le rejeu du jour ne les invente pas.
4. **Deux dettes ouvertes par conception (2 cases) + 1 diff non reproductible.**
   **T069** : le chemin **OUVERT** de `POST /api/auth/register` n'a jamais été exécuté contre une base
   (preuve actuelle = 13 tests de contrat à persistance simulée, rejoués **13 passed**) — case ouverte
   par son propre énoncé, décision d'exploitation.
   **T070** : **0** artefact pour les comptes d'équipe (`src/app/api/auth` = `login|logout|register` ;
   `grep invitation src/app/api src/components` → **0**) → feature à admettre, pas à simuler.
   **T060** : la mesure « aucun fichier hors périmètre » n'est **pas reproductible** — l'unité n'a jamais
   été committée seule, ses fichiers n'apparaissent qu'au commit de consolidation `35635f6` qui contient
   aussi `cookies.ts`, `identities.ts`, `session.ts` et une route `auth/` nouvelle ; `git log --grep=P048`
   → **0**. Le diff de référence n'existe pas ; à re-établir au prochain commit de clôture.
