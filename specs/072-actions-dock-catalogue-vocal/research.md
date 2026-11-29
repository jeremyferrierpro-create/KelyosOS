# Research — 072 Catalogue d'actions & couverture dock

Décisions tranchées par lecture du code (29/11/2026). Aucune NEEDS CLARIFICATION.

## R-1 — Source unique : extension de `VoiceAppAction`, pas de double registre

`APP_ACTIONS` (`src/lib/apps/actions.ts`) reste LA source. Pour absorber
`atelier.*`, on ajoute **deux champs optionnels** à `VoiceAppAction` :

```ts
/** Route d'exécution : 'api' (défaut, method+path) ou 'atelier-voice'
 *  (méta-route intent+params, lecture POST /api/atelier/voice,
 *   écriture POST /api/atelier/voice/apply après #09). */
channel?: "api" | "atelier-voice";
/** Filtres fixes injectés en query (ex. kind=note sur /api/artifacts). */
query?: Record<string, string>;
```

`catalog-voice.ts` dérive alors **tout** depuis `APP_ACTIONS` —
`ATELIER_VOICE_TOOLS` disparaît. Le statut se déduit : `access:"read"` →
`local`, `write` → `governed` (inchangé). Le test de garde existant
catalogue↔registre est étendu : **zéro intent en dur** dans catalog-voice.

## R-2 — Exécuteur client : un seul chemin, discriminé par `channel`

VoicePanel route aujourd'hui les actions via un exécuteur ad hoc. On
centralise : `executeAppAction(action, params)` →
- `channel:"api"` : `fetch(method, path + query + params)` — inchangé ;
- `channel:"atelier-voice"` : POST `/api/atelier/voice` (read) ou proposition
  #09 → `/api/atelier/voice/apply` (write) — le chemin #09 existant
  (`applyAtelierVoiceProposal`, argsHash intent+params) est réutilisé tel quel.

Aucune route API nouvelle pour atelier — les méta-routes existent.

## R-3 — Couverture par app : matrice mesurée

| App (id) | Backend réel | Action(s) ajoutée(s) | Statut |
|---|---|---|---|
| dashboard | `/api/notifications` | `notif.list` (existe) | ✅ couvert |
| workspaces | `/api/projects` GET/POST | `workspace.list` read, `project.create` write | ✅ |
| crm | `/api/crm/*` | 3 existantes | ✅ |
| erp | `/api/erp/*` | 2 existantes | ✅ |
| code | **aucun** (runner client pur, `Code.tsx` zéro fetch) | — | `NOT_APPLICABLE` : pas de backend persisté ; seule `app.open` s'applique |
| terminal | **aucun** (`Terminal.tsx` zéro fetch ; exec passerait par `/api/os/execute` = write os) | — | `NOT_APPLICABLE` read ; write os déjà couvert par `os.*` |
| files | store `files` sync `/api/artifacts` | `files.list` read (`query:{kind:"file"}`), `file.write` write | ✅ |
| notes | store `files` kind=note → `/api/artifacts` | `note.list` read, `note.create` write | ✅ |
| calendar | `/api/calendar` | 2 existantes | ✅ |
| settings | `/api/voice/status` | `system.status` (existe) | ✅ |
| diagrammes | `/api/artifacts` (kind=diagramme) + `/api/atelier/reverse-schema` | `diagram.list` read | ✅ |
| maquettes | `/api/artifacts` (kind=maquette) | `mockup.list` read | ✅ |
| mail | `/api/mail/*` | 3 existantes | ✅ |
| production (Atelier) | `/api/atelier/*` | 6 `atelier.*` migrés (R-1) + 8 `dev.*` existants | ✅ |
| dev | `/api/dev/*` | couverts sous app `production` (constat : `dev.*` déclarés `app:"production"` — l'app Dev dock est un alias UI ; documenté dans l'audit, pas de migration d'app dans cette spec) | ✅ |

**Constat important** : `notes/files` persistent via `/api/artifacts`
(`persistenceClient.ts` → POST/GET/DELETE `/api/artifacts`, kinds
`note|file|diagramme|maquette`). `query` (R-1) exprime le filtre `kind`
sans nouvelle route — la route artifacts applique déjà session+scopes.

## R-4 — Ambiguïté conversationnelle (FR-005)

Deux sources d'ambiguïté :
1. **Paramètre `project`** (atelier.* + dev.*) : le serveur répond
   « plusieurs projets » — aujourd'hui échec sec + approbations
   déconnectées (bug constaté spec).
2. Match client-side possible via `GET /api/atelier/projects`.

Design : `src/lib/voice/ambiguity.ts` (pur) —
`resolveAmbiguity(candidates, utterance)` → `{kind:"resolved",value}` |
`{kind:"clarify",prompt,candidates}` | `{kind:"none"}`. Règles :
- « le premier »/« la première »/« premier » → index 0 ;
- match exact insensible casse/diacritiques → résolu ;
- sinon → clarification listant les **noms réels** (jamais d'ids).

VoicePanel : `pendingClarification {intentId, params, candidates, expiresAt}`
— le prochain transcript est routé vers `resolveAmbiguity` **avant** le
pipeline (timeout 60 s → expiration honnête « je laisse tomber »).

## R-5 — Feedback honnête (FR-006)

`executeAppAction` retourne `{ok, summary} | {ok:false, reason}` avec
raisons nommées : `route-down`, `scope-manquant`, `param-invalide`,
`#09-denied`, `ambiguïté` (→ clarification). VoicePanel oralise la raison
via `oralizeForSpeech` (071). Le 400 apply devient : « l'action X a été
refusée : <raison serveur bornée à 120 car.> ».

## R-6 — Catalogue consultable (FR-007)

Nouvel intent **local** `catalog.describe` (family `systeme`) :
param `app` optionnel (max 64). VoicePanel répond **depuis
`VOICE_CATALOGUE`/`APP_ACTIONS`/`APPS` réels** — jamais de texte inventé :
« Sur le CRM je peux : lister les contacts, créer un contact (avec
ton accord), résumer le pipeline. » `catalog-audit.ts` fournit
`describeAppActions(appId)` + `catalogSummary()` purs et testés.

## R-7 — Audit canonique (FR-001, SC-001/006)

`scripts/audit-voice-catalog.ts` : importe `APPS`, `APP_ACTIONS`,
`VOICE_CATALOGUE` (ts via tsx comme les autres sondes) → émet
`docs/catalogue-actions-vocal.md` (tables app→actions→route→accès→statut)
+ section écarts `NOT_APPLICABLE` motivés. Le test de garde vérifie :
1. toute action a une route existante (sonde `fs.existsSync` sur
   `src/app/api/**/route.ts`) ;
2. toute app a ≥1 action ou un NOT_APPLICABLE déclaré dans
   `catalog-audit.ts` (`APP_NOT_APPLICABLE: Record<AppId,string>`) ;
3. le doc généré est à jour (hash ou regen en CI locale).

## R-8 — Pas de migration de données, pas de nouvelle table

`pendingClarification` est volatile (session vocal). L'audit est un doc
généré, pas une table. `query` est un champ déclaratif — zéro schéma.
