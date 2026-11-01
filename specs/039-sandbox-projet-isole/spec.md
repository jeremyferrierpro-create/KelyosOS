# 039 · P063 — Sandbox par projet : un octet écrit va dans le projet, jamais dans Kelyos

**Unité** : P063 · **Nature** : feature-sdd
**Chantier** : **C-118** (`specs/CHANTIERS.md`) — 10 étapes, **15** tests unitaires (écrits et verts), **1 E2E** (panneau **additif** dans *Espaces*, aucune `AppId` nouvelle)
**Décision** : **D1** du propriétaire (31/10/2026) — « Sandbox par projet, sans exception. **Bloquant** »
**Défaut d'origine** : **D-FK-06** (`specs/REGISTRE.md`, § Défauts mesurés)
**Entrée** : réponse du propriétaire du 31/10/2026 aux décisions D1–D12 ; condition posée par
l'audit AIDF : on n'ouvre pas un atelier de code avant d'avoir fermé la porte.
**Règle de lecture** : ce document ne cite que des faits **mesurés le 31/10/2026** sur ce dépôt.
Tout ce qui n'a pas été exécuté est écrit `NON EXÉCUTÉ`.

## 1. Terrain mesuré avant écriture

| mesure | valeur observée |
|---|---|
| `process.cwd()` dans `src/lib/kernel/*.ts` | **57** occurrences — **2** en production : `orchestrated-store.ts` L586 et L684, tous deux `root: process.cwd()`. **55** dans des fichiers de test |
| `kernel_projects` (migration `0015`) | `id, tenant_id, slug, name, description, status, created_by, created_at, updated_at` — **aucune** colonne de racine, aucun chemin |
| `file.write` (`tools-dev.ts`) | `root = path.resolve(ctx.root)` puis `resolveWithinRoot(root, subpath)` : refuse un chemin absolu et `..` ; refuse un chemin relatif commençant par `node_modules` ou `.git` ; `createOnly` en conflit ; 500 000 octets max ; risque `high` ; `mission:write` |
| `code.execute` | bac `vm` sans `fs`, sans réseau, sans `process` ; 100 → 30 000 ms (défaut 5 000) |
| `test.run` | 5 000 → 120 000 ms (défaut 60 000) ; `summarizeVitestRun` n'annonce `ok` que si le code de sortie est 0 **et** le compte lu **et** zéro échec **et** aucune ligne `FAIL` |
| Preuve P055 (`verify-devtools-live.ts`) | **13 OK / 0 KO** : **0** octet écrit avant décision, **exactement 1** après approbation, **0** après refus, résidu compté. Ces chiffres sont **vrais** — dans la racine du **serveur** ; la cible n'est pas nommée |
| Approbation P043/P055 | `argsHash` = SHA-256 des arguments ; pour `file.write` l'argument haché est `subpath`, **pas** la racine qui le résout |
| Racine effective aujourd'hui | le répertoire de démarrage du serveur Kelyos. `resolveWithinRoot` protège **le dépôt** contre `..` ; il ne protège pas **le projet** contre le reste du dépôt |
| Portées existantes | `tool:execute`, `mission:write`, `mission:read` (`SCOPE` : **20** entrées) ; `project:read`/`project:write` pour l'espace de projet (P049) |
| Écran concerné | **Espaces** (un panneau additif : état de la racine + provisionnement). **Aucune** `AppId` nouvelle — le patron est celui de `ProductionSection` (feature 019) et de `MemoryPanel` : la capacité s'accroche **dans** un espace existant |

### 1.1 Ce que la mesure impose

1. **La garde actuelle est réelle mais mal orientée.** `resolveWithinRoot` est correct : elle
   refuse l'absolu et la remontée. Elle répond à « ne sors pas ». Elle ne répond pas à « entre
   au bon endroit ». Sa racine est le processus, donc **le dépôt du produit**.
2. **L'approbation ne protège pas la cible.** L'humain approuve `subpath: "package.json"`. Il ne
   voit pas — et le noyau ne prouve pas — **quel** `package.json`. Un hash d'arguments juste,
   sur une racine fausse, reste une écriture fausse.
3. **`kernel_projects` n'a pas de racine :** le sujet « espace de travail » existe (P049, P050),
   la **géographie** n'existe nulle part. Ce n'est donc pas une correction d'un champ : c'est un
   champ à créer, avec sa règle de confinement.
4. **55 appels de test passent `root: process.cwd()`.** Si la racine devient obligatoire, ces
   appels deviennent une erreur de type, pas une commodité. C'est un coût **mesuré**, il est dans
   le budget de l'unité.
5. **Rien ne s'isole en exécution.** Si une écriture est confinée mais qu'un `test.run` peut
   lancer un script arbitraire dans ce dossier, le confinement de chemin reste utile — il cesse
   d'être une frontière de sécurité. Cette limite s'écrit, elle ne se maquille pas.

## 2. Décisions de l'unité

| # | Décision | Raison |
|---|---|---|
| **D1** | La racine d'écriture est une **donnée** portée par le projet, jamais une propriété du processus | une donnée se vérifie, un `process.cwd()` se suppose |
| **D2** | Toute racine vit **sous une racine d'atelier unique**, par défaut **hors du dépôt** | un atelier dans le dépôt rejoue le défaut par un autre chemin |
| **D3** | Résolution **fail-closed** : projet sans racine, racine hors atelier, projet d'un autre tenant → **refus nommé**, jamais de repli sur le répertoire courant | un repli silencieux est exactement le défaut d'aujourd'hui |
| **D4** | Un projet **sans** racine ne s'écrit pas : il se **provisionne** par une action explicite, tracée, et une seule fois | distinguer « pas encore d'atelier » de « atelier introuvable » |
| **D5** | La **sandbox est un confinement de chemin**, pas un isolement d'exécution — et c'est écrit dans le catalogue | promettre un conteneur qu'on ne livre pas serait une sur-annonce |
| **D6** | Les **55** appels de test passent une racine **temporaire explicite** ; aucun test ne conserve `process.cwd()` | un test qui garde le défaut finira par le réintroduire |
| **D7** | L'écran **lit** l'état de la racine, il ne le déduit pas ; et le provisionnement se fait **depuis l'écran**, pas seulement par script | une capacité atteignable seulement depuis un script est une capacité absente (leçon P056 : `read`/`dismiss` n'étaient joignables que par script) |

## 3. Exigences fonctionnelles

**FR-001** — `kernel_projects` porte une **racine d'atelier** (`workspace_root`), nullable à la
création, immuable une fois fixée sauf action explicite de provisionnement.

**FR-002** — Une **racine d'atelier mère** unique existe en configuration serveur. Toute racine de
projet doit être **contenue** dans cette racine mère, comparée après résolution réelle du chemin
(symlinks et casse compris).

**FR-003** — La résolution d'une racine de projet est une **fonction pure** : elle prend
(tenant, projet, racine mère, racine déclarée) et rend soit une racine absolue, soit un **refus
nommé**. Elle ne lit ni `process.cwd()`, ni l'environnement.

**FR-004** — Le contexte d'exécution des outils reçoit la racine **résolue**. Un contexte sans
racine explicite est un **refus de programmation** (`root_missing`), pas un défaut silencieux.

**FR-005** — Les refus sont **nommés et distincts** : `project_not_found` · `project_root_missing`
· `root_outside_workshop` · `root_not_a_directory` · `absolute_path_refused` · `traversal_refused`
· `reserved_path_refused` (`node_modules`, `.git`). Chaque refus est testé **un par un**.

**FR-006** — Un projet du tenant **B** n'est jamais résolu depuis le tenant **A**, même quand
l'appelant connaît son identifiant. Le refus est le même que « inexistant » : aucune fuite
d'existence entre locataires.

**FR-007** — `file.write`, `code.execute` et `test.run` exécutent avec le **répertoire courant du
projet** comme `cwd`, et **aucun** d'eux ne peut recevoir un chemin qui sort de la racine résolue.

**FR-008** — Le provisionnement d'une racine est une **action gouvernée** : portée dédiée,
écriture unique, trace d'audit, refus si la racine existe déjà avec un contenu non vide.

**FR-009** — L'**approbation** d'une écriture à risque porte désormais le **projet** en plus de
l'argument : l'humain approuve `(projet, chemin relatif)`, pas un chemin nu. Une approbation
obtenue sans projet identifiable est **invalide** pour `file.write`.

**FR-010** — Aucune écriture ne peut viser le **dépôt Kelyos** : la racine mère par défaut est
hors du dépôt, et un test vérifie qu'une racine pointant **dans** le dépôt est refusée.

**FR-011** — Le comportement actuel de `resolveWithinRoot` (absolu, `..`, `node_modules`, `.git`)
est **conservé à l'identique** : cette unité ajoute une racine, elle ne retire aucune interdiction.

**FR-012** — Les **55** sites de test passent une racine temporaire explicite, créée et supprimée
par le test. Aucune régression silencieuse : le compilateur doit **refuser** un contexte sans
racine (erreur de type), pas le tolérer avec une valeur par défaut.

**FR-013** — Un **refus** ne crée **aucun** répertoire : ni racine mère, ni dossier de projet, ni
fichier. Le compteur d'octets écrits reste à 0 et se vérifie.

**FR-014** — Quand la racine mère est absente ou illisible, le système **dit** `workshop_root_missing`
et n'écrit rien. Il ne crée pas l'arborescence « pour faire marcher ».

**FR-015** — L'écran **Espaces** expose, **par projet**, l'état de la racine d'atelier en quatre
états honnêtes : `provisionnée` (chemin affiché), `absente` (aucune racine), `refusée` (déclarée
mais hors atelier), `illisible` (racine mère absente). Aucun état n'est déduit côté client :
l'écran **lit** l'état du serveur.

**FR-016** — Le **provisionnement** est déclenchable **depuis l'écran**, par un opérateur portant
la portée dédiée. L'écran montre le chemin résolu **avant** écriture, exige une confirmation
explicite, et rend le **refus nommé** tel quel (jamais un message générique, jamais un succès
supposé).

**FR-017** — Le panneau est **additif** : aucune `AppId` nouvelle, aucun onglet retiré, aucune
navigation réécrite. Sans racine provisionnée, l'écran **dit** l'état et n'affiche **aucun**
bouton d'écriture.

## 4. Critères de succès

**SC-001** — Deux tenants, deux projets, deux racines : une écriture approuvée dans le projet A
atterrit **uniquement** dans A, et le compteur d'octets du projet B reste à **0**.

**SC-002** — Le **dépôt Kelyos** reçoit **0 octet** pendant la preuve complète : compteur de
fichiers et d'octets du dépôt comparé **avant** et **après** (hors fichiers de preuve, nommés).

**SC-003** — Sept refus nommés (FR-005) sont obtenus **un par un** par la preuve live, avec le
libellé exact et **zéro** écriture.

**SC-004** — Un projet du tenant B, appelé depuis A, rend `project_not_found` — le **même** refus
qu'un identifiant inventé.

**SC-005** — Une approbation rendue sur `(projet A, chemin)` ne permet **aucune** écriture sur le
projet B ni sur un autre chemin de A : une approbation = une cible.

**SC-006** — `tsc --noEmit` EXIT 0, `eslint` EXIT 0, suite unitaire **≥ 2444 + 15** verts, **0**
échec, et la preuve live rend un code de sortie **0** avec résidu **0**.

**SC-007** — **E2E navigateur** (serveur + base réels) : un projet sans racine affiche « atelier
non provisionné » et **aucun** bouton d'écriture ; le provisionnement par l'écran crée la racine,
l'état passe à `provisionnée` avec le chemin **affiché** ; un second provisionnement est **refusé**
à l'écran avec son motif ; **0** erreur console, **0** requête HTTP ≥ 400 non voulue.

## 5. Cas limites

| cas | comportement exigé |
|---|---|
| Projet créé avant cette unité (3 lignes `kernel_projects` en base) | racine `NULL` → `project_root_missing` ; le provisionnement est un acte explicite, pas une migration qui devine un chemin |
| Racine déclarée en chemin relatif | refus `absolute_path_refused` : une racine relative dépend d'où l'on parle |
| Racine par lien symbolique hors atelier | refus `root_outside_workshop` après résolution réelle, pas avant |
| Racine existante mais fichier (pas dossier) | refus `root_not_a_directory` |
| Conflit `createOnly` sur un fichier déjà là | refus existant conservé, **aucun** octet écrit |
| Deux missions concurrentes dans le même projet | autorisées : la sandbox protège **hors** du projet, pas **dedans**. L'ordre intra-projet est un autre sujet, non traité ici |
| Projet supprimé avec sa racine | la suppression du **projet** n'efface **jamais** les fichiers de l'atelier : le dossier reste, il devient orphelin et il est **nommé** tel qu'il est |
| Deux écrans ouverts sur le même projet | l'état affiché vient du serveur à chaque lecture ; aucun cache optimiste ne « devine » une racine provisionnée |
| Provisionnement refusé à l'écran (dossier existant non vide) | refus **nommé** affiché en clair, aucun `alert` générique, aucune écriture |
| Opérateur sans la portée de provisionnement | l'écran affiche l'état en lecture **et** dit pourquoi le bouton est absent (jamais un bouton qui échoue en 403) |

## 6. Entités

| entité | champs | rôle |
|---|---|---|
| **Racine d'atelier mère** | chemin absolu, source (configuration serveur), état (`présente`/`absente`/`illisible`) | le contenant unique ; jamais déduite |
| **Racine de projet** | `kernel_projects.workspace_root`, projet, tenant, date de provisionnement, auteur | le contenant du projet |
| **Contexte d'exécution** | `root` **résolue**, projet, tenant | ce que reçoivent les outils ; plus de valeur par défaut |
| **Refus** | code nommé, cible tentée, projet, tenant | la preuve qu'on n'a pas écrit |

## 7. Hors périmètre — assumé, écrit d'avance

- **Aucun isolement d'exécution** (conteneur, machine virtuelle, `chroot`, utilisateur système
  distinct) : la sandbox est un **confinement de chemin**. Le jour où l'exécution doit être
  isolée, c'est une unité **distincte** qui porte son propre nom.
- **Aucune gestion de versions** dans l'atelier : ni `git init`, ni commit automatique.
- **Aucun quota** de disque par projet.
- **Aucun nouveau métier** dans l'écran : l'atelier ne montre ni éditeur de code, ni file d'attente ;
  l'écran d'atelier est `specs/033`.
- **Aucune reprise** de l'arborescence des projets existants : ils n'ont pas de racine, ils
  refusent jusqu'au provisionnement.

## 8. Ce qui ne sera pas affirmé à la clôture

- que « les agents ne peuvent rien casser » : ils peuvent casser **leur projet** ;
- que la sandbox « protège le système » : elle délimite un dossier, pas une machine ;
- que le défaut est corrigé **partout** : il est corrigé sur les **2** sites de production
  mesurés. Un troisième site découvert plus tard rouvrirait ce chantier, pas une réserve.
