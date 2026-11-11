# Phase 0 — Research : mesures du terrain et décisions (046)

**Date**: 2026-11-02. Chaque mesure est **rejouée dans le dépôt le jour du plan** (sonde
`log/v1-probe-routes.mjs`, sortie intégrale `log/v1-probe-routes.log`), pas recopiée des
summaries ni des lignes du 29/10. **Aucune valeur de `.env.local` n'a été lue ni affichée** —
les seules choses relevées sont des chemins de fichier, des méthodes HTTP, des compteurs de
lignes et des numéros de ligne.

## R1 — Le compte à deux niveaux : 12 sans garde, dont 10 sans garde **d'accès**

La question posée par D-FK-02 (« ces routes répondent-elles sans session ? ») n'a pas la même
réponse que la question « sont-elles enveloppées ? ». La sonde distingue donc :

| Critère | Définition mesurée | Résultat |
|---|---|---|
| Total | fichiers `route.ts` sous `src/app/api` | **72** |
| Gardés | `runGuarded(` **ou** (`requireScope(` **et** `resolveAuth(`) | **60** |
| Sans garde reconnue | ni l'un ni l'autre | **12** |
| **Fossé d'accès** | aucune garde **et** pas de refus `401` à portée de `resolveAuth` | **10** |
| Session déjà exigée | `resolveAuth` + `401` présents, enveloppe non gouvernée | **2** (`/api/search` L36–38, `/api/image` L26–28) |

Sur les **10**, **3** sont les portes d'entrée de la session (`auth/login`, `auth/logout`,
`auth/register` : les gating fermerait l'application) et **1** doit rester publique sous
contrainte d'acquis (R2). **Il reste 6 routes à border — c'est le périmètre exact de l'unité.**

**Pourquoi le 29/10 comptait 60 fichiers et 10 sans garde** : le compte du 29/10 testait la
présence de `runGuarded`/`authenticatedContext`/`baseContext` (le **câblage d'enveloppe**) sur un
dépôt plus petit. La croissance est mesurée par `git ls-tree` : **32** `route.ts` au 28/10
(`b82f31a`), **65** au 31/10 (`35635f6`), **69** au 01/11 (`6442cf0`), **72** aujourd'hui. Et
`/api/chat` **sort** de la liste du coup : il appelle `runGuarded` mais **aucun** `requireScope`
— il rejoint la liste séparée des **6** « gardées sans portée » (`chat`,
`cockpit/missions/[id]/execute`, `connectors`, `runtime/health`,
`runtime/missions/[id]/execute`, `session`), qui **n'est pas** le périmètre de cette unité
(FR-016) mais est consignée au REGISTRE pour ne pas disparaître.

## R2 — Une route que je voulais borderer est consommée sans session par un acquis vert

`e2e/ux-startup-boot.spec.ts` **L21** :
`const res = await request.get("/api/runtime/diagnostic")` puis **L23–24** attend `200` et
`application/x-ndjson`, **L38** au moins **8** trames `check`, **L39–40** les ids `runtime` **et**
`database`, **L44–45** `runtime.status === "ok"` et `blocking === true`.

Donc exiger une session sur `/api/runtime/diagnostic` (ou sur `/api/runtime/health`) ferait
**régresser une preuve déjà jouée** — ce que le principe VI interdit. Lecture complémentaire : la
route **ne laisse fuiter aucune valeur** — son propre texte (L12–13) l'interdit et le code le tient
(`auth` = booléen L70–72, `database` = un temps en ms L86–88, `schema` = un ratio L95–105,
`migrations` = un comptage L114–118, `version` = lu dans `package.json` L191). Ce qui reste vrai
d'un anonyme qui la appelle : il déclenche **trois requêtes SQL** et une lecture d'`agent`
fichier à chaque GET. Décision **D-8** : **publique, avec épreuve anti-fuite mesurée**
(ni valeur d'environnement, ni chaîne de connexion, ni nom d'hôte, ni chemin interne dans les
trames) — pas un gating, pas un silence.

## R3 — Le patron gouverné à réutiliser, mesuré tel quel

`src/app/api/projects/route.ts` L38–70 :

```ts
const ctx = baseContext(req);
return runGuarded(ctx, async (c) => {
  const auth = await resolveAuth(sessionBearer(req), defaultStore());
  requireScope(auth.principal, SCOPE.projectRead);
  assertTrustedOrigin(req);        // écritures seulement
  …
});
```

- `sessionBearer` (`cookies.ts` L18–21) construit `Bearer <cookie>` : **le navigateur n'a rien à
  changer**, `fetch` same-origin envoie le cookie. C'est ce qui rend la reprise du client
  **possible sans refonte d'authentification**.
- `requireScope` (`auth.ts` L61–67) lève `KernelError.forbidden("Permission requise : <portée>.")`
  → **403 dont le message nomme la portée manquante** : le refus est enseignable à l'écran, ce qui
  est précisément ce que FR-014 va exploiter.
- `resolveAuth` fail-closed → `KernelError.unauthorized` → **401**.
- `assertTrustedOrigin` (`cookies.ts` L137–150) refuse `sec-fetch-site: cross-site` et un `Origin`
  hors liste acceptée.

Aucune factorisation nouvelle : les 6 routes **adoptent ce bloc**, comme les 60 autres.

## R4 — Les quatre portées se délivrent sans SQL et sans liste à maintenir

- `SCOPE` (`types.ts` L56–115) compte **21** entrées à ce jour ; `runtime:read` y figure **déjà**
  (L57) → G6 est tenu : **aucune** portée jumelle.
- `GRANTABLE_SCOPES = Object.values(SCOPE)` (`src/lib/session/operator-account.ts` **L42**) :
  toute clé ajoutée à `SCOPE` devient **automatiquement** accordable par l'outil opérateur.
  Aucun second endroit à éditer → pas de risque de « portée déclarée mais pas délivrable ».
- `DEFAULT_REAL_USER_SCOPES` (`identities.ts` **L126**) =
  `["identity:read", "mission:read", "notification:read", "mail:read"]` → **4 entrées, inchangées**
  (règle **A3**). Une portée `settings:write` ou `storage:write` ne se **reçoit** pas en
  s'inscrivant : elle s'**accorde** (`scripts/operator-account.ts --email … --grant settings:write`,
  `grantScopes` de ce script L114, union **additive** `mergeScopes` (`src/lib/session/operator-account.ts` L75) — une grant ne **retire** jamais rien).
- Conséquence budgétaire : **aucune migration** (celle de D-FK-02 est tenue), les portées vivent
  dans `kernel_principals.scopes` déjà existant.

## R5 — Où poser la trace des refus : dans `runGuarded`, pas dans six routes

FR-011 exige une trace par tentative refusée. Deux formes se présentaient :

| Forme | Coût | Retenu |
|---|---|---|
| (a) un appel de log dans chacune des 6 routes | 6 points d'écriture, 6 occasions d'oublier un futur `requireScope` | ✗ |
| (b) `RuntimeContext` porte `route` (déjà calculable dans `baseContext(req)` via `req.nextUrl.pathname`) et `runGuarded` journalise `[governance]` pour toute erreur **401/403** | +1 champ de contexte, +1 branche dans le `catch` existant (`http.ts` L67–75 journalise **déjà** les erreurs inattendues avec le `correlationId`) | ✓ |

(b) est retenu : la garde est **au point de passage**, couvre les 6 routes de l'unité **et** les
60 déjà gouvernées, et ne change **ni** l'enveloppe **ni** les statuts. Ce que la ligne contient :
route, code machine, `correlationId`. Ce qu'elle ne contient **jamais** : corps de requête,
valeur de secret, identité d'utilisateur masquable. Le D-FK-02 « une entrée par tentative refusée »
est ainsi satisfait **en trace** ; l'**historique interrogeable** (une table) reste hors budget et
hors périmètre, ce que la spec dit en Limite n° 2 au lieu de le suggérer.

## R6 — La fenêtre de clés `settings` n'est pas une invention : elle a un appelant

`SettingUpdateSchema` (`src/lib/validators/index.ts` **L64**) valide `{key, value, isEncrypted}`
et ne borne **pas** la clé. La famille **réellement appelée** est mesurée : `Settings.tsx`
**L728** passe `apiKeySettingKey(s.apiProvider)` et `apiKeySettingKey` (`src/lib/api.ts` **L59**) =
`secret.apikey.${"openai" | "anthropic"}`. `deleteSecret` (L73) est défini et compté **0 appelant**
dans les composants. Côté serveur, `resolveServerApiKey` (`credentials.ts` L48–58) relit ces deux
mêmes clés et `/api/chat` les consomme.

Donc : autoriser la famille `secret.apikey.*` (ouverte sur les deux providers connus) et refuser
**en nommant la clé** tout le reste (D-2). Sans borne, `settings:write` reste un droit d'écrire
n'importe quelle clé d'une table **globale** — le défaut changerait de propriétaire sans se
fermer. Le module est **pur** (`src/lib/settings/write-keys.ts`) : la décision est testable sans
base ni serveur, et refusée **avant** tout chiffrement.

## R7 — `storage` : le serveur sait déjà résoudre un bucket ; le client ne doit plus l'imposer

- La route accepte aujourd'hui `bucket` de la **query** (L58 en GET, L73 en DELETE) et de la
  catégorie pour le POST (L26, L40).
- `resolveBucket(category)` **existe** (`src/lib/storage/s3.ts`, importé L3) et le POST s'en sert
  déjà quand la catégorie est fournie.
- `/api/artifacts` — voie **gouvernée** — écrit et supprime sur le même S3 avec
  `putObject`/`deleteObject` (L130, L171) **sans jamais accepter** un bucket du client : elle stocke
  `storageBucket` en base et le relit.
- Les six catégories sont **déjà** fermées par `CategoryEnum` (L19).

Décision D-3 : un module pur `src/lib/storage/target.ts` (`{key, category} → {bucket}` dérivé,
et refus si `bucket` est fourni — nommément, pas silencieusement), le `900 s` de `presignedGetUrl`
(L61) reste la valeur contractuelle, et `error.message` (L45, L82) est remplacé par un code machine
+ message ≤ 300 car. (principe IV).

## R8 — Le client transforme un verrouillage vrai en écran vide : mesuré, donc dans le périmètre

`src/lib/api.ts` L24–56 : `getJSON`/`postJSON`/`delJSON` font `if (!res.ok) return null`, et
`Settings.tsx` L712 (`if (alive && list)` — un `null` laisse `serverHas` faux, affiché comme «
aucune clé stockée ») et L728 (`if (res?.ok)` — un `null` affiche L741–742 « Renseigne
DATABASE_URL + ENCRYPTION_KEY »). Après la vague, ces deux lignes rendraient **un défaut de
session ou de portée** sous les habits d'un **problème d'environnement** : pire qu'avant, parce
que fausse. La reprise est donc **dans cette unité** (FR-014, D-9) : les aides deviennent
conscientes de l'enveloppe `{ok, data, error, correlationId}` (`envelope.ts` L17–31) et l'écran
rend le **code** et le **message** nommant la portée, plus la commande `operator-account --grant`.

## Ce qui n'est PAS décidé ici (et où c'est écrit)

`chat`/`search`/`image` (contrat écrit par `specs/025`/P061, FR-016) · le statut de `health` et
`diagnostic` (publics, D-8) · le cloisonnement tenant de `settings` (demande une colonne : hors
budget, Limite n° 1 de la spec) · la révocation d'un lien présigné déjà délivré (900 s, Limite
n° 4) · la suppression de `/api/storage` (reportée au propriétaire, D-3).
