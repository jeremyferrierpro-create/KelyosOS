# Contrat de routes gouvernées — 046 (D-FK-02)

**Date**: 2026-11-02 · Forme d'enveloppe unique du noyau (`src/lib/kernel/envelope.ts` L17–31) :

```jsonc
// succès
{ "ok": true,  "data": { … }, "correlationId": "…" }
// refus  — code machine + message ≤ 300 car., jamais un message technique brut (principe IV)
{ "ok": false, "error": { "code": "forbidden", "message": "Permission requise : settings:write." },
  "correlationId": "…" }
```

En-tête de corrélation rendu sur **toutes** les réponses (`CORRELATION_HEADER`, `http.ts` L53–55).
Le `correlationId` de la réponse **égale** celui de la ligne `[governance]` journalisée (R5, D-6).

---

## 1. `/api/settings`

| Méthode | Portée | Écriture | Origine |
|---|---|---|---|
| `GET` | `settings:read` | non | — |
| `POST` | `settings:write` | **oui** | `assertTrustedOrigin` obligatoire |
| `DELETE` | `settings:write` | **oui** | `assertTrustedOrigin` obligatoire |

| Cas | Statut | `error.code` | `data` / détails autorisés |
|---|---|---|---|
| aucune session / session invalide | **401** | `unauthorized` | aucun inventaire, aucun décompte |
| session sans la portée | **403** | `forbidden` | message **nommant la portée** (`requireScope`, `auth.ts` L61–67) |
| `Origin`/`sec-fetch-site` non fiable | **403** | `forbidden` | « Origine de requête non autorisée. » |
| `key` hors fenêtre | **422** | `unprocessable` | `{ key: "<clé demandée>" }` — la clé vient de l'appelant, la renommer n'est pas une fuite |
| `isEncrypted: false` sur une clé `secret.*` | **422** | `unprocessable` | `{ code: "secret_must_be_encrypted" }` |
| corps invalide (`SettingUpdateSchema`, `validators/index.ts` L64) | **400** | `invalid_input` | champs fautifs **nommés**, **pas** `parsed.error.format()` brut (mesuré aujourd'hui L47) |
| succès `GET` | 200 | — | `[{ key, encrypted, updatedAt }]` — **jamais** `value`, jamais un empreinte |
| succès `POST` | 200 | — | `{ ok: true, key, encrypted }` — **jamais** la valeur |
| succès `DELETE` | 200 | — | `{ ok: true, deleted: key }` |
| base non configurée | **503 seulement si la garde est passée** | `unavailable` | le 401/403 est **antérieur** (un dégradé n'ouvre pas la porte) |

**Inchangé de valeur** : chiffrement AES‑256‑GCM (`encryptSecret`, L60), PK `key`, table globale
(§2 de `data-model.md`).

## 2. `/api/storage`

| Méthode | Portée | Écriture | Origine |
|---|---|---|---|
| `GET` | `storage:read` | non | — |
| `POST` | `storage:write` | **oui** | `assertTrustedOrigin` obligatoire |
| `DELETE` | `storage:write` | **oui** | `assertTrustedOrigin` obligatoire |

| Cas | Statut | `error.code` | Note |
|---|---|---|---|
| aucune session | **401** | `unauthorized` | **aucun** lien présigné produit |
| sans la portée | **403** | `forbidden` | une mutation refusée = **0 objet** écrit/compté |
| `key` absente | **400** | `invalid_input` | « Paramètre `key` requis. » |
| `category` hors des 6 (`CategoryEnum` L19) | **400** | `invalid_input` | liste fermée **nommée** |
| `bucket` fourni par la query | **400** | `invalid_input` | refusé **comme paramètre non pris en charge** — le bucket est dérivé côté serveur (`resolveBucket`, `s3.ts` L56–61 : `NEON_S3_BUCKET_<CATÉGORIE>` puis `NEON_S3_BUCKET`) |
| échec S3 interne | **503** | `unavailable` | message **assaini** ; `error.message` brut (mesuré L45, L82) **disparaît**. **Écart corrigé à la livraison** : le contrat écrivait `502`, mais le noyau ne définit **aucun** code 502 (`src/lib/kernel/errors.ts`, mesuré) et `statusOf` n'en produit pas ; rendre `unavailable`/503 est la seule forme gouvernée existante. Un 502 exigerait d'abord une décision de noyau, pas un patch de route. |
| S3 non configuré | **503** | `unavailable` | noms de variables d'environnement **seulement**, jamais leurs valeurs |
| succès `GET` | 200 | — | `{ key, bucket, url, expiresInSeconds: 900 }` — durée **inchangée** |
| succès `POST` | **201** | — | `{ key, bucket, … }` |
| succès `DELETE` | 200 | — | `{ deleted: true, key, bucket }` |

## 3. Catalogue runtime (`/api/runtime/catalogue`, `/…/skills`, `/api/runtime/engines`)

| Cas | Statut | `error.code` |
|---|---|---|
| aucune session | **401** | `unauthorized` |
| session sans `runtime:read` | **403** | `forbidden` |
| session + portée | 200 | payload **identique à aujourd'hui** (non-régression de la vue Catalogue), `engines` **sans** `principal`/`tenant` superflus |

**Le fail-open de `engines` n'existe plus** : la branche qui répondait 200 +
`authenticated: false` (L16–23) est supprimée ; un appelant non authentifié obtient 401. Le
commentaire L5 (« requires a valid session cookie ») devient vrai.

## 4. `/api/dwwm` — retirée du contrat

Le fichier `src/app/api/dwwm/route.ts` (34 l.) n'existe plus → **404** sur `GET` et `POST`.
`scanDwwmDirectory`/`syncDwwmToDatabase` ne restent atteignables que **hors HTTP**
(`scripts/launch.ts` L31/L414, chemin venu de `DWWM_FORMATION_PATH` L411).

## 5. Publiées, avec épreuve (pas de garde, pas de silence)

| Route | Statut | Ce que la preuve vérifie |
|---|---|---|
| `/api/runtime/health` | 200 public | enveloppe gouvernée, booléens de configuration uniquement |
| `/api/runtime/diagnostic` | 200 public, NDJSON | **aucune** trame ne contient une valeur d'environnement, une chaîne de connexion, un nom d'hôte ou un chemin interne — épreuve **lue sur la sortie réelle**, pas sur le commentaire L12–13 |

## 6. Ce contrat interdit

- de rendre un `error.message` technique brut, un stack, un chemin absolu (principe IV) ;
- d'exposer une valeur de `settings`, une empreinte d'arguments, un `executorId`, un secret ;
- d'offrir un 200 « dégradé » à la place d'un refus (le fail-open de `engines` est l'exemple
  mesuré de ce qui doit mourir) ;
- de faire dépendre le bucket, la clé écrite ou la portée d'un champ fourni par le client.
