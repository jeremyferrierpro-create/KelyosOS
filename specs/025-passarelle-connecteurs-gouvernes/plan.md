# 025 · Plan d'implémentation — passerelle de connecteurs gouvernée

**Entrée** : `spec.md` (US1–US6, FR‑001..FR‑020, D1–D10, A1–A5) · `contracts/connector-gateway.md`
**Rappel** : aucun commit, aucun push. Aucune migration. Aucun `AppId`. Une seule rupture assumée
(D4 : `/api/chat` refuse la clé du navigateur et exige une session) — **ratifiée par le propriétaire
le 29/10/2026**.

## 0. Contraintes lues dans le code avant d'écrire

| contrainte réelle | conséquence sur le plan |
|---|---|
| `runGuarded` / `authenticatedContext` (`src/lib/kernel/http.ts`) est l'enveloppe de **toutes** les routes gouvernées | le connecteur passe **dedans**, il ne réinvente ni 401 ni 403 |
| `SCOPE` = 18 constantes (`src/lib/kernel/types.ts`) | ajout d'**une** constante `connector:read` |
| `DEFAULT_REAL_USER_SCOPES` = 4 portées (`src/lib/kernel/identities.ts`) | la nouvelle portée **n'y entre pas** : elle s'accorde explicitement (A3) |
| `kernel_principals.scopes` porte les portées en base | **aucune migration** : une portée est une donnée de principal |
| `settings` est **globale** (`key` PK, `is_encrypted`, pas de tenant) | la clé serveur ne peut pas fonder une isolation tenant ; elle est **du service**, et seule une session y donne accès |
| `src/lib/crypto/secrets.ts` (`decryptSecret`, `apiKeySettingKey`) existe | le connecteur `llm.openai`/`llm.anthropic` réutilise ce chemin, sans le dupliquer |
| `AbortSignal.timeout` : **0** usage exécutable | le délai est introduit **une seule fois**, dans la passerelle |
| `fetch(` : 105 occurrences, aucun point de passage | la passerelle devient le point de passage des sorties **JSON** de connecteur |

## 1. Couches

```
client (Réglages → section Connecteurs)
   │  GET  /api/connectors            liste déclarée + état (configuré / bloqué + clé manquante)
   │  POST /api/connectors            { id, op, params } → ConnectorResult
   ▼
src/app/api/connectors/route.ts      runGuarded + SCOPE.connectorRead (sauf `kind: "product"`)
   ▼
src/lib/connectors/service.ts        ← politique : déclaration, credentials, refus, assainissement
   ├── declarations.ts   (PUR)        table FERMÉE : id, op(s), hôte, méthode, chemin, clé, délais, bornes
   ├── credentials.ts    (serveur)    env → valeur | { missing }, settings chiffré pour openai/anthropic
   ├── sanitize.ts       (PUR)        caviardage de la clé et des en-têtes, troncature bornée
   └── gateway.ts        (I/O)        UN SEUL fetch sortant, délai réel, taille bornée, erreurs typées
   ▼
src/lib/connectorClient.ts   (PUR, navigateur)  parse fail-fermé de la liste et du résultat
src/components/apps/ConnectorsSection.tsx       vue additive, aucun secret, aucun appel au montage
```

## 2. Fichiers

| fichier | état | rôle |
|---|---|---|
| `src/lib/connectors/declarations.ts` | **créé** | `ConnectorId`, `CONNECTORS` (table fermée), `connectorById`, `describeConnector` |
| `src/lib/connectors/credentials.ts` | **créé** | `readCredential(keyName)` → `{ value }` \| `{ missing }` ; `resolveServerApiKey` **déplacé ici** depuis `/api/chat` |
| `src/lib/connectors/sanitize.ts` | **créé** | `redactSecrets`, `boundBody`, `sanitizeUpstreamError` |
| `src/lib/connectors/gateway.ts` | **créé** | `callUpstream(decl, op, params, { fetchImpl, now })` — **seul** `fetch` sortant de connecteur |
| `src/lib/connectors/service.ts` | **créé** | `listConnectors()`, `runConnector(id, op, params)` → `ConnectorResult` |
| `src/app/api/connectors/route.ts` | **créé** | `GET` (liste) / `POST` (exécution), `runGuarded`, `SCOPE.connectorRead` |
| `src/lib/connectorClient.ts` | **créé** | parseurs purs : `parseConnectorList`, `parseConnectorResult` |
| `src/components/apps/ConnectorsSection.tsx` | **créé** | section additive (3 états honnêtes, test d'un connecteur) |
| `src/components/apps/Settings.tsx` | modifié | monte la section, rien d'autre |
| `src/lib/kernel/types.ts` | modifié | `SCOPE.connectorRead = "connector:read"` (18 → 19) |
| `src/app/api/chat/route.ts` | **réécrit mince** | session obligatoire, clé navigateur **refusée**, appel via la passerelle (`kind: "product"`), `ratelimit` conservé |
| `src/app/api/search/route.ts` | modifié | session obligatoire + débit borné ; appel via la passerelle (`search.tavily` si clé, sinon `search.duckduckgo` déclaré) ; `fetch` directs supprimés |
| `src/app/api/image/route.ts` | modifié | session obligatoire ; **hôte constant** `image.pollinations.ai` déclaré ; seule sortie **binaire** tolérée hors passerelle JSON |
| `src/lib/runtime/realEngine.ts` | modifié | n'envoie plus de `apiKey` (D4) ; l'échec 401 est dit à l'écran |
| `src/lib/runtime/tools.ts` | modifié | inchangé fonctionnellement (mêmes URL), mais les messages d'erreur disent le refus |
| `src/lib/catalogue/engines.ts` | modifié | `#20`/`#28` : preuves exactes et limitations corrigées, **statut selon mesure** (D9) |

## 3. Table fermée des connecteurs (v1)

Chaque entrée déclare **tout** ce qu'un appel peut atteindre. Aucun champ d'URL, d'hôte, de méthode
ou d'en-tête ne vient du client (`FR-002`, `FR-009`, D2).

| `id` | `kind` | op(s) | hôte (constante) | clé | délai | borne |
|---|---|---|---|---|---|---|
| `search.serpapi` | operator | `search` | `serpapi.com` | `SERPAPI_API_KEY` | 8 000 ms | 256 Ko |
| `llm.gemini` | operator | `models`, `complete` | `generativelanguage.googleapis.com` | `GEMINI_API_KEY` | 20 000 ms | 512 Ko |
| `llm.groq` | operator | `models`, `complete` | `api.groq.com` | `GROQ_API_KEY` | 20 000 ms | 512 Ko |
| `llm.openrouter` | operator | `models` | `openrouter.ai` | `OPENROUTER_API_KEY` | 12 000 ms | 512 Ko |
| `llm.xai` | operator | `models` | `api.x.ai` | `XAI_API_KEY` | 12 000 ms | 512 Ko |
| `design.figma` | operator | `me` | `api.figma.com` | `FIGMA_TOKEN` | 10 000 ms | 256 Ko |
| `llm.openai` | product | `complete` | `api.openai.com` | `OPENAI_API_KEY` (env **ou** `settings` chiffré) | 30 000 ms | 512 Ko |
| `llm.anthropic` | product | `complete` | `api.anthropic.com` | `ANTHROPIC_API_KEY` (env **ou** `settings` chiffré) | 30 000 ms | 512 Ko |
| `search.duckduckgo` | product | `search` | `api.duckduckgo.com` | — (sans clé) | 8 000 ms | 256 Ko |
| `search.wikipedia` | product | `search` | `fr.wikipedia.org` | — (sans clé) | 8 000 ms | 256 Ko |
| `image.pollinations` | product | `generate` | `image.pollinations.ai` | — (sans clé) | 30 000 ms | **binaire**, 8 Mo |

- `kind: "operator"` ⇒ session **et** `SCOPE.connectorRead`.
- `kind: "product"` ⇒ session **suffit** (capacité du produit, pas outil d'opérateur) ; c'est **écrit
  dans la table**, donc visible et testable — ce n'est pas une exception cachée.
- `mode: "read"` partout : aucune opération mutante (D7).

## 4. Contrat HTTP

Voir `contracts/connector-gateway.md` (source unique). Résumé : `GET /api/connectors` → liste + état ;
`POST /api/connectors` → `{ id, op, params }` → `200 { status: "ok", data, trace }` ;
`503 { status: "blocked", missing: [KEY], retryable: false }` ; `504 upstream_timeout` ;
`413 upstream_too_large` ; `403 refused` (hôte/mode/id inconnu) ; `401` verbatim du noyau.

## 5. Credentials et `blocked`

1. `readCredential(keyName)`: `process.env[keyName]` **sur le serveur uniquement**. Pour
   `llm.openai`/`llm.anthropic`, si l'environnement est vide, `settings.apiKeySettingKey(provider)` +
   `decryptSecret` (chemin **existant**, déplacé, pas réécrit).
2. Clé absente ⇒ `blocked` + `missing: [name]` + `retryable: false`, **avant** tout `fetch`
   (mouchard : 0 sortie).
3. Aucune valeur de clé ne sort : ni dans `data`, ni `trace`, ni un message, ni un journal (FR‑004).

## 6. Fermeture des voies ouvertes (mesure § 1 du spec)

| route | avant | après |
|---|---|---|
| `/api/chat` | `guard=0` ; clé navigateur **ou** clé serveur ; anonyme accepté | `runGuarded` (session) ; **clé navigateur refusée** (D4) ; clé serveur via `llm.openai`/`llm.anthropic` ; `ratelimit` par principal ; mapper d'erreur unique |
| `/api/search` | `guard=0`, 3 `fetch` directs | session + `ratelimit` ; `search.tavily` (si `TAVILY_API_KEY`, **absente** aujourd'hui) sinon `search.duckduckgo` + `search.wikipedia` **déclarés** |
| `/api/image` | `guard=0`, URL construite sur paramètres client | session ; hôte **constant déclaré** ; mêmes paramètres bornés ; `fetch` unique conservé (binaire) |

## 7. Section « Connecteurs » (additive, dans Réglages)

- `GET /api/connectors` au montage **si et seulement si** l'écran est ouvert (aucun appel en arrière-plan).
- Trois états rendus par le serveur : *configuré*, *bloqué — clé `X` manquante*, *réservé au produit*.
- Un bouton « éprouver » par connecteur d'opérateur : appelle `models`/`me` (le moins intrusif) et
  affiche durée, taille, statut — **aucun** secret.
- Aucun état calculé dans le navigateur (FR‑016) ; refus serveur rendu **verbatim** (FR‑018).

## 8. Portée `connector:read`

- `SCOPE.connectorRead` ajoutée (18 → **19**).
- **Pas** dans `DEFAULT_REAL_USER_SCOPES` : un opérateur la reçoit explicitement.
- `scripts/provision-operator.ts` : l'option `--scopes` existante permet de la donner ; le script de
  preuve live provisionne **avec** elle.

## 9. Catalogue après l'unité (D9)

- `#28 api-integration-gateway` : la limitation « passerelle d'INTÉGRATION externe non implémentée »
  est **corrigée** si la passerelle est livrée ; `CONTRACT-PROVEN` ne devient `PROVEN-LIVE` que si la
  preuve live passe.
- `#20 cloud-llm-gateway` : `SCAFFOLDED`/`NOT_PROVEN` **ne bouge pas** d'un cran par complaisance — un
  point de passage + deux fournisseurs ne sont pas « routing, réservation, budget, fallback ». Sa
  limitation est **réécrite** pour dire ce qui existe désormais.
- Les **11** clés orphelines : `SERPAPI_API_KEY`, `GEMINI_API_KEY`, `GROQ_API_KEY`,
  `OPENROUTER_API_KEY`, `XAI_API_KEY`, `FIGMA_TOKEN` → **consommées** ; `SPOTIFY_MUSIQUE_URI`,
  `YOUTUBE_MUSIQUE_URL` → **URI, pas des secrets** (écrit) ; `GOOGLE_CLIENT_ID`/`PROJECT_ID`/
  `CLIENT_SECRET` → **OAuth, unité distincte** (écrit). Compte : 6 + 2 + 3 = **11**.

## 10. Plan de test

| niveau | fichier | ce qui est prouvé |
|---|---|---|
| pur | `declarations.test.ts` | id inconnu refusé, aucune déclaration mutante, hôtes en **liste fermée**, 11 clés soldées |
| pur | `sanitize.test.ts` | la clé ne survit à aucun chemin ; en-tête jamais rendu ; troncature = erreur, pas silence |
| pur | `gateway.test.ts` (fetch injecté) | délai réel, taille bornée, erreur typée, **aucun** `fetch` si `blocked` |
| service | `service.test.ts` | `kind` → portée ; `blocked` nomme la clé ; refus d'un id forgé |
| route | `src/app/api/connectors/route.test.ts` | 401 sans session, 403 sans `connector:read`, 200 avec, `blocked` avec corps exact |
| route | `src/app/api/chat/route.test.ts` | 401 anonyme **sans** `fetch` sortant ; clé navigateur refusée ; clé serveur utilisée |
| client pur | `connectorClient.test.ts` | fail-fermé : `ok`/`blocked`/`refused`/`upstream_error`, jamais un succès deviné |
| contrat statique | `src/lib/connectors/egress.test.ts` | aucun `fetch(` vers un hôte tiers hors passerelle dans `src/app/api` (liste d'exceptions **écrite**) |
| live | `scripts/verify-connectors-live.ts` | opérateur réel **avec** `connector:read` ; 401 anonyme + mouchard 0 ; `blocked` sans clé + mouchard 0 ; 1 appel **réel** le moins intrusif par fournisseur configuré ; isolation 2 tenants ; **résidu 0** ; sortie **sans** clé |
| navigateur | `e2e/connectors-settings.spec.ts` | section visible, trois états, aucun secret dans DOM/`localStorage`, anonyme refusé |

## 11. Portes

`tsc --noEmit` EXIT 0 · vitest ciblé vert · suite complète ≥ **2094** (socle P059) ·
`eslint` 0 erreur sur les fichiers touchés · `audit-catalogue-evidence.ts` 0 violation ·
`src/lib/catalogue` vert après l'édition · script live **EXIT 0 / résidu 0** · e2e vert.

## 12. Risques et parades

| risque | parade |
|---|---|
| Un fournisseur change de chemin ou de quota pendant la preuve | l'appel de preuve est **le moins intrusif** (`models`/`me`) ; un quota épuisé est écrit `BLOCKED` avec son statut, jamais masqué |
| La clé fuite dans un message d'erreur upstream | `sanitizeUpstreamError` **et** test par motif ; l'URL sortante n'est jamais rendue |
| Le refus d'une clé navigateur casse l'écran Assistant | `realEngine.ts` n'envoie plus de clé ; 401 dit à l'écran ; test de route dédié |
| `/api/search` sous session casse un usage hors cockpit | l'usage mesuré est **dans** le cockpit (`tools.ts`) ; le cas hors session est refusé **et dit** |
| Le test de contrat sur `fetch(` est trop large | liste d'exceptions **écrite** (binaire `image.pollinations`) et testée |
| La portée ajoutée élargit silencieusement les droits | **hors** des portées par défaut (A3) + test sur `DEFAULT_REAL_USER_SCOPES` |

## 13. Ce que cette unité ne fait pas

Pas d'atelier web (D1), pas de connecteur mutant (D7), pas d'OAuth (unité distincte), pas de
persistance des appels (D6), pas de budget/coût par tenant, pas de relève de `#20` par complaisance
(D9). Ces cinq points sont **hors périmètre**, pas « à suivre dans cette unité ».
