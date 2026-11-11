# Phase 1 — Data Model : portées et données touchées (046)

**Date**: 2026-11-02 · **Aucune migration.** Ce fichier existe pour que le mot « modèle » ne soit
pas un blanc-seing : D-FK-02 fixe « aucune migration », et cette unité s'y tient au mot
(FR-017, vérifié par `git diff --stat -- drizzle/` attendu **vide**). Le modèle qui change ici est
le **modèle des droits**, qui vit dans du code et une colonne existante.

## 1. Portées (le seul « modèle » que cette unité ajoute)

| Portée | Chaîne | Ajoutée par | Droite | Ne donne PAS |
|---|---|---|---|---|
| `SCOPE.settingsRead` | `settings:read` | 046 | `GET /api/settings` → inventaire (`key`, `encrypted`, `updatedAt`) | aucune valeur, aucun début de valeur, aucun décompte implicite pour un non-porteur |
| `SCOPE.settingsWrite` | `settings:write` | 046 | `POST`/`DELETE` sur la **fenêtre** `secret.apikey.openai\|anthropic` | l'écriture d'une autre clé (refus nommé, R6), la lecture pour autant (`settings:write` **n'inclut pas** `settings:read`) |
| `SCOPE.storageRead` | `storage:read` | 046 | `GET /api/storage` → lien présigné **900 s** | le choix du bucket (server-side, D-3), `POST`/`DELETE` |
| `SCOPE.storageWrite` | `storage:write` | 046 | `POST` (dépôt) et `DELETE` (retrait) d'un objet | la présignature lecture seule |
| `SCOPE.runtimeRead` | `runtime:read` | **déjà déclarée** (`types.ts` L57) | les trois voies de catalogue (R1, G6) | toute exécution, tout domaine métier |

**Compte** : `SCOPE` passe de **21** (mesuré, L56–115) à **25** entrées.
**Règle A3** : `DEFAULT_REAL_USER_SCOPES` (`identities.ts` L126) reste **strictement** à
`["identity:read", "mission:read", "notification:read", "mail:read"]` — verrouillé par un test de
l'unité (une portée sensible qui « tomberait » dans le défaut rouvrirait D-FK-02 par une autre
porte).
**Délivrance** : `GRANTABLE_SCOPES = Object.values(SCOPE)` (`src/lib/session/operator-account.ts`
L42) → les nouvelles clés sont accordables **sans toucher un second liste**, par
`node --env-file=.env.local node_modules/tsx/dist/cli.mjs scripts/operator-account.ts --email <adresse> --grant settings:read,settings:write`
(`grantScopes` L114 ; `mergeScopes` L75 ne retire jamais rien).
**Effet écran** : un compte existant qui appelait Réglages **sans** ces portées verra un **refus
nommé** — c'est le comportement voulu, rendu visible par FR-014, pas une régression à maquiller.

## 2. Données lues ou écrites par les routes borderées (inchangées de structure)

### `settings` (schema.ts L165–173)

| Colonne | Type | Contrainte | Ce que cette unité change |
|---|---|---|---|
| `key` | `varchar(100)` | **PK** | + fenêtre applicative (`secret.apikey.openai\|anthropic`) contrôlée **avant** chiffrement |
| `value` | `text` | NOT NULL | inchangé (AES‑256‑GCM par `encryptSecret`, L60) |
| `is_encrypted` | `boolean` | NOT NULL default false | pour la fenêtre `secret.*`, `isEncrypted: false` est **refusé** (le client ne choisit pas de stocker en clair) |
| `updated_at` | `timestamptz` | default now | inchangé |

**Aucune colonne `tenant_id`** — c'est le **fait** qui borne l'unité : la garde protège **qui**
peut écrire, pas **pour qui**. Limite écrite n° 1 de la spec ; le cloisonnement demande une
colonne et donc une migration, hors budget.

### Stockage objet S3 (`src/lib/storage/s3.ts`, pas une table)

| Notion | Source aujourd'hui | Source après l'unité |
|---|---|---|
| `key` | fournie par le client (`min(1).max(512)` au POST, query en GET/DELETE) | fournie par le client **inchangée** — cette unité ne borne **pas** les préfixes de clé (aucune règle de nommage n'existe mesurée : 0 appelant, donc aucune convention à reprendre) ; elle borne **la session, la portée et le bucket** |
| `bucket` | **query du client** (L58, L73) **ou** `resolveBucket(category)` (`s3.ts` L56) | **uniquement** `resolveBucket(category)` — le paramètre `bucket` disparaît du contrat (SC-004) |
| `category` | `CategoryEnum` fermé à **6** valeurs (L19) | inchangé, seul chemin vers le bucket |
| durée du lien présigné | `900` s (L61) | inchangé — contractuel, non allongé |

## 3. Ce qui n'existe pas et n'est pas créé : le journal des refus

`kernel_mission_events` (L412) et `agent_logs` (L148–162) sont **toutes deux** rattachées à une
mission : aucune ne peut accueillir une tentative HTTP sans porter une FK vers un objet inexistant.
Créer une table eût été une **migration**, donc hors du budget annoncé. Forme retenue (R5, D-6) :

```
[governance] refus route=/api/settings code=forbidden correlationId=<id>
```

une ligne par tentative refusée, écrite par `runGuarded` (`http.ts` L67–75, là où les échecs
**inévitables** sont déjà journalisés), contenant **uniquement** route, code machine,
`correlationId`. Ni corps, ni valeur, ni identité masquable. L'enveloppe rendue porte le même
`correlationId` (`envelope.ts` L17–31) : la trace et la réponse se recoupent, ce qui est
l'usage réel d'un journal de refus.

## 4. Entité nouvelle en code pur (pas en base)

**`WriteKeyWindow`** (`src/lib/settings/write-keys.ts`) — décision pure
`(key, isEncrypted) → { ok: true } | { ok: false, code: "setting_key_not_allowed" | "secret_must_be_encrypted", key }`.
Testable sans serveur, refusée **avant** tout appel à `encryptSecret` et avant toute écriture SQL.

**`StorageTarget`** (`src/lib/storage/target.ts`) — décision pure
`({key, category?}) → { ok: true, key, bucket } | { ok: false, code, detail }`. Le module **ne
reçoit pas** de `bucket` : la **route** refuse le paramètre s'il est présent (400 nommant
`bucket`, contrat §2), puis appelle la résolution serveur (`resolveBucket`, `s3.ts` L56–61).
Un refus nommé plutôt qu'une ignore silencieuse laisse à l'appelant la vérité sur la cible.
