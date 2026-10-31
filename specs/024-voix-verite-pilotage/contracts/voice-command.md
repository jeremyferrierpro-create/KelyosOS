# Contrat — commande vocale → intention → mission gouvernée

**Feature** : 024 (P059) · **Version** : 1.0.0 · **Statut** : à implémenter (T001–T0xx)
**Portée** : la seule surface nouvelle est **l'interpréteur**. Tout ce qui écrit est **existant**.

## 1. Entrée

`parseVoiceCommand(text: string)` — texte brut issu de la reconnaissance ou du champ écrit.

Normalisation **avant** toute règle (`normalizeVoiceText`) :

| Opération | Exemple |
|---|---|
| minuscules | `Crée` → `crée` |
| accents retirés (NFD) | `crée`, `démarre` → `cree`, `demarre` |
| apostrophes typographiques unifiées | `l’assistant` → `l'assistant` |
| ponctuation finale retirée | `Ouvre le CRM !` → `ouvre le crm` |
| espaces compactés, trim | `ouvre   la   facturation` → `ouvre la facturation` |

## 2. Sortie — `VoiceCommand`

```ts
interface VoiceCommand {
  kind: "mission.create" | "app.open" | "mission.execute" | "help" | "unknown";
  text: string;        // texte normalisé (traçabilité, jamais prononcé)
  request?: string;    // mission.create : demande bornée à 4000 caractères
  appId?: AppId;       // app.open : identifiant d'application EXISTANT
  label: string;       // libellé français de l'intention
  matched?: string;    // fragment qui a déclenché la règle
  reason?: string;     // motif du refus (mission.execute / unknown)
}
```

**Invariants**

1. `kind` est une liste **fermée** : aucune autre valeur ne peut être produite.
2. `appId` appartient à `APPS` (`src/lib/apps.ts`) : **aucune** `AppId` nouvelle.
3. `request` est **trimé**, **non vide**, **≤ 4000** caractères : au-delà, la troncature n'a pas lieu — la
   commande est **refusée** (`unknown`, motif « demande trop longue »).
4. Deux appels sur la même entrée rendent des objets **égaux** (aucune horloge, aucun aléa).

## 3. Règles ordonnées

| Ordre | Intention | Déclencheur | Résultat |
|---:|---|---|---|
| 1 | `help` | `aide`, `que peux-tu faire`, `que sais-tu faire`, `commandes`, `que puis-je dire` | `VOICE_HELP` (liste fermée des formes) |
| 2 | `mission.execute` | un verbe d'exécution (`lance`, `lancez`, `execute`, `executez`, `demarre`, `demarrez`, `relance`, `relancez`, `approuve`, `approuvez`, `valide`, `validez`) **et** le mot `mission` | **refus** : « La voix n'exécute rien. Elle peut créer une mission ; l'exécution reste un geste explicite. » |
| 3 | `mission.create` | `cree(s|z)?`, `prepare(s|z)?`, `enregistre(s|z)?`, `fais/faire` + `une mission` + reste non vide | `request` = le reste, `matched` = le verbe |
| 3 bis | `mission.create` | `mission …` en tête, reste non vide | `request` = le reste |
| 4 | `app.open` | `ouvre(s|z)?`, `affiche(s|z)?`, `montre(s|z)?`, `va(s)? sur` + cible résolue | `appId` résolu |
| 4 bis | `unknown` | `app.open` dont la cible n'est **aucun** alias connu | **refus** nommant la cible et les formes valables |
| 5 | `unknown` | tout le reste | **refus** + `VOICE_HELP` (le dialogue n'est **pas** déclenché automatiquement) |

## 4. Alias d'applications (liste fermée)

La cible est comparée **exactement** après retrait des articles (`le`, `la`, `les`, `l'`, `un`, `une`,
`des`, `de`) et des mots `application`, `app`, `fenetre`.

| `AppId` | Alias |
|---|---|
| `assistant` | `assistant`, `kelyos`, `chat` |
| `agents` | `agents`, `equipe`, `equipe d'agents` |
| `dashboard` | `tableau de bord`, `dashboard`, `accueil` |
| `workspaces` | `espaces`, `espace`, `espaces de travail`, `projets`, `workspace`, `workspaces` |
| `crm` | `crm`, `contacts`, `clients` |
| `erp` | `facturation`, `devis`, `factures`, `commercial`, `erp` |
| `code` | `code`, `code runner`, `editeur de code` |
| `terminal` | `terminal`, `console`, `shell` |
| `files` | `fichiers`, `files` |
| `notes` | `notes`, `note` |
| `settings` | `reglages`, `parametres`, `settings`, `preferences` |

Un alias ambigu n'est **pas** ajouté : mieux vaut refuser que deviner.

## 5. Clé d'idempotence

```
key = "voix-" + fnv1a64("mission.create|" + normalize(request)).toString(16).padStart(16, "0")
```

- **Déterministe** : le même contenu rend la même clé ; deux contenus différents rendent deux clés
  (collision 64 bits, non protégée — assumée, documentée).
- **Arbitrage serveur** : `createMission` relit `findByIdempotencyKey(tenant, key)` et rend l'enregistrement
  existant, **sans** second événement `created`.
- **Limite dite** : une demande identique rejouée ne crée pas une seconde mission ; reformuler est
  nécessaire pour créer un doublon fonctionnel.

## 6. Transport (existant, non modifié)

| Étape | Contrat | Portée |
|---|---|---|
| 1 | `createGovernedMission(request, key)` → `POST /api/cockpit/missions` | `mission:write` |
| 2 | `readGovernedMission(id)` → `GET /api/cockpit/missions/:id` | `mission:read` |
| 3 | `openApp(appId)` (P058) — état en mémoire, aucune écriture | — |

**Aucune** route ajoutée. **Aucune** portée ajoutée. **Aucun** champ ajouté à `MissionCreateSchema`.

## 7. Issues (`VoiceOutcome`)

| `status` | Quand | Contenu |
|---|---|---|
| `created` | création + relecture réussies | `missionId` (UUID), `missionState` **relu** |
| `opened` | `app.open` résolu | `message` nommant l'application |
| `help` | `help` | `message` = `VOICE_HELP` |
| `refused` | `mission.execute`, `unknown`, cible inconnue | `message` = motif, `code` |
| `error` | refus serveur, relecture impossible | `message` **verbatim** du serveur, `code` |

Règles d'honnêteté :

1. Une création **sans** relecture réussie ne rend **jamais** `created` : elle rend `error` en nommant
   l'identifiant déjà créé et le motif de la relecture.
2. Un refus serveur (401, 403 démo, 403 portée) est rendu **mot pour mot**, avec son code.
3. Aucun `message` ne contient de donnée d'un autre tenant, ni de jeton, ni de trace technique non traduite.

## 8. Erreurs de reconnaissance (`RecognitionFailure`)

| Code navigateur | `code` | `fatal` | Message français |
|---|---|:--:|---|
| `not-allowed`, `service-not-allowed` | `not-allowed` | oui | « Le navigateur a refusé le micro. Autorisez-le dans les réglages du site, ou tapez la commande. » |
| `audio-capture` | `audio-capture` | oui | « Aucun microphone disponible. Branchez-en un, ou tapez la commande. » |
| `no-speech` | `no-speech` | non | « Rien n'a été entendu. Parlez après le signal, ou tapez la commande. » |
| `network` | `network` | oui | « La reconnaissance du navigateur n'a pas joint son service. La commande écrite reste disponible. » |
| `language-not-supported` | `language-not-supported` | oui | « Ce navigateur ne reconnaît pas le français (fr-FR). Tapez la commande. » |
| `aborted` | `aborted` | non | (silencieux — arrêt demandé par l'utilisateur) |
| absent / inconnu | `unknown` | non | « La reconnaissance s'est arrêtée sans raison connue. » |
| constructeur absent | `unsupported` | oui | « La reconnaissance vocale n'est pas disponible dans ce navigateur. Tapez la commande. » |
| `rec.start()` a levé | `start-failed` | oui | « Le microphone n'a pas pu démarrer : {motif du navigateur}. » |

## 9. Synthèse (`SpeechReport`)

- `onStart` : synthèse **démarrée**.
- `onEnd` : synthèse **terminée** — **jamais** appelé après une annulation ni après une erreur.
- `onError({code,message})` : `unsupported` ou `synthesis` (motif du navigateur) — chemin **distinct**.
- `onTruncate({spoken,total})` : appelé **avant** la fin quand `total > 600`, avec les deux nombres.
- `describeSpeechVoice()` : `{name, lang, french}` ; `french === false` est **affiché** par l'orbe.
