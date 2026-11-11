# Audit complet — état réel du dépôt Kelyos, 08/11/2026

**Nature** : audit de lecture + rejeu des portes, **sans aucune modification du code produit**.
**Règle tenue** : chaque chiffre ci-dessous a été **mesuré pendant l'audit**, pas recopié d'un log
antérieur. Ce qui n'a pas été rejoué est écrit « non rejoué », jamais « vert ».

---

## 1. Où le travail s'est arrêté — en une phrase

Le dépôt est **à la fin de la phase P1 de `specs/032` (atelier maquettage, C-111 / P074)** :
`spec.md` **et** `plan.md` **et** `tasks.md` sont écrits et datés du **08/11/2026**,
**aucune ligne de code de `specs/032` n'existe** (`src/lib/maquette*`, `AppId` `maquettes`,
`/api/atelier/maquette*` : **absents**), et **27 des 30 tâches** sont ouvertes.

Chronologie mesurée des dernières heures (mtime des fichiers, pas des déclarations) :

| heure | fichier | ce qui s'est passé |
|---|---|---|
| 18:00 | `log/v10-probe-maquettage4.log` | sonde de faisabilité de `032`, 4ᵉ course, lecture seule |
| 18:11–18:14 | `log/v10-mesures-tailwind.log`, `log/v11-spec032-relecture{,2,3}.log` | 8 mesures nommées + relecture de la spec par script (**64 OK / 0 rouge**) |
| 18:13 | `specs/032-atelier-maquettage/spec.md` | **291 lignes, 44 545 octets** — 21 FR, 10 décisions, 10 écarts, 11 SC |
| 18:17–18:36 | `log/v11-totaux-*.log`, `log/v11-sonde-totaux-classement*.log`, `log/v11-registre-tables*.log` | admission de P074 dans les deux registres, totaux recalculés, forme des tables auditée |
| 18:32–18:36 | `specs/CHANTIERS.md`, `specs/REGISTRE.md` | **admission écrite** : C-111 « ADMIS · SPÉCIFIÉ », P074 section complète |
| **18:43** | `specs/032-atelier-maquettage/plan.md` | **plan écrit** (22 780 octets) |
| **18:45** | `specs/032-atelier-maquettage/tasks.md` | **tâches écrites** (11 293 octets) — **3 cochées / 27 ouvertes** |

Autrement dit : la dernière action du dépôt est **`/speckit.tasks` sur `specs/032`**. La prochaine
est **`/speckit.implement`** — et le premier lot à écrire est le **moteur pur** (modèle de blocs,
natures fermées, bibliothèque par référence, validation, trois largeurs), parce que c'est lui qui
rend tous les refus testables sans navigateur (`spec.md` § 9).

---

## 2. Portes rejouées pendant cet audit

| porte | commande | résultat mesuré | verdict |
|---|---|---|---|
| G1 `tsc` | `node node_modules/typescript/bin/tsc --noEmit` | **0 ligne**, `TSC_EXIT=0` | **VERT** |
| G2 `eslint` | `npx eslint src` | **0 erreur / 48 warnings** (48 = le compte de clôture de `030`) | **VERT** |
| G3 socle unitaire | `npx vitest run` | **263 fichiers passed / 4 skipped · 3396 passed / 22 skipped / 0 failed**, 50,07 s | **VERT — identique au chiffre de clôture de `030`** |
| G6 audit catalogue | `npx tsx scripts/audit-catalogue-evidence.ts` | **31** moteurs / **226** preuves / **212** chemins exacts · `total : 0` violation | **VERT** |
| G8 build | `npx next build` | `BUILD_EXIT=0`, `✓ Compiled successfully in 44s`, **78** routes `/api` | **VERT** (log : `log/audit-build-2026-11-08.log`) |
| G7 Playwright | `npm run e2e` | **non rejoué** par cet audit (nécessite serveur + Neon réels) | non mesuré ici |

**Dénominateurs confirmés par lecture directe** : **78** `route.ts` sous `src/app/api`,
**29** fichiers `drizzle/*.sql` (jusqu'à `0032_pipeline_followups_schedules.sql`), **25** specs
Playwright, **29** scripts `scripts/verify-*-live.ts`, **12** applications (`APPS` dans
`src/lib/apps.ts`, les 5 `WALLPAPERS` comptés à part).

**Conclusion des portes** : le socle est **sain**. Rien n'est cassé, rien n'est en rouge. Le dépôt
n'est pas « en travaux » au sens dégradé — il est **au repos entre deux phases**.

---

## 3. Inventaire des unités — ce qui est livré, ce qui est ouvert

Source : `specs/REGISTRE.md` (P001→P074) et `specs/CHANTIERS.md` (C-100→C-125), recoupés avec le
système de fichiers. Totaux recalculés par la sonde du dépôt : **26** lignes de chantier,
**275 étapes · 507 tests unitaires · 34 E2E** engagés.

### Livré et prouvé (10 lignes)

| chantier | unité | ce que c'est |
|---|---|---|
| C-101 | `specs/047` | FK composites `ON DELETE SET NULL` (D-FK-01, radié) — migration `0030` appliquée |
| C-102 | `specs/046` | 6 routes hors gouvernance d'accès refermées (D-FK-02, radié) |
| C-104 | `specs/025` | passerelle de connecteurs gouvernés, 11 clés orphelines |
| C-118 | `specs/039` | sandbox par projet, « sans exception » (D-FK-06, D-FK-12) |
| C-120 | `specs/041` | audit du catalogue des moteurs (D-FK-07, radié) |
| C-122 | `specs/043` | moteur `#29` services / coûts / tarification — `0031` appliqué |
| C-123 | `specs/044` | moteur `#30` pipeline / relances / échéancier — `0032` appliqué |
| C-124 | — | D-FK-11 radié |
| C-125 | `specs/048` | reconstruction de la base + porte de déploiement (D-7 tranché, `deploy-pages.yml` retiré) |
| C-109 | `specs/030` | **atelier diagrammes et schémas** — 12ᵉ application `Diagrammes`, 237 tests, 6 parcours E2E, 21 assertions live |

### En cours (2 lignes)

- **C-106** (`specs/027`) — CRM/ERP conformes Europe : P0–P2 faits, P3 partiel, P9 EN 16931 livré,
  P10 écrans livrés, réception entrante prouvée le 01/11. **43 cases cochées / 5 ouvertes**.
- **C-100** — ce registre lui-même (documentaire, assumé).

### Admis, écrit, non joué (1 ligne)

- **C-111** (`specs/032`) — atelier maquettage. `spec.md` + `plan.md` + `tasks.md` écrits le 08/11,
  **3 cases cochées / 27 ouvertes**, **0** ligne de code produit. **C'est ici que le travail s'arrête.**

### Bloqué (1 ligne)

- **C-105** (`specs/026`) — voix locale continue / barge-in : **bloquée par mesure**, aucun moteur
  STT/TTS local dans l'environnement (`whisper`, `faster-whisper`, `kokoro`, `piper`, `ffmpeg`
  absents du PATH ; aucune des voies `:8000`, `:8880`, `:5000` ne répond). La spec n'est
  délibérément **pas** écrite : une preuve centrale hors d'usage n'est pas une preuve.

### Fusionné (1 ligne)

- **C-103** — facturation non conforme, absorbée par C-106.

### À ouvrir (11 lignes)

| chantier | unité | contenu | dépendance |
|---|---|---|---|
| C-107 | `specs/028` | coquille conversationnelle (E-1 → E-6) | — |
| C-108 | `specs/029` | messagerie Gmail de bout en bout | `025` |
| C-110 | `specs/031` | atelier planification (Gantt/Kanban) | — |
| C-112 | `specs/033` | atelier codage multi-fichiers | — |
| C-113 | `specs/034` | registre d'actions + voix 100 % + paliers | `028`, `029` |
| C-114 | `specs/035` | atelier déploiement | `025`, `034` |
| C-115 | `specs/036` | cerveau local dans l'Assistant | — |
| C-116 | `specs/037` | ingestion de fichiers → RAG | — |
| C-117 | `specs/038` | CRM complet (sociétés, activités, doublons, consentement, import/export) | `027` |
| C-119 | `specs/040` | référentiel de gouvernance vérifiable (AIDF → Kelyos) | — |
| C-121 | `specs/042` | **Production web = le hub** de la chaîne client | `029`, `030`, `032`, `043`, `044` |

---

## 4. Ce qui bloque quoi — la carte des dépendances réelles

```
039 (sandbox)   LIVRÉ ─┐
043 (#29 argent) LIVRÉ ─┼─→ 042 (hub Production web) ─→ segment 12 « facturer après service rendu »
044 (#30 pipeline)LIVRÉ ┘        ↑
030 (diagrammes) LIVRÉ ──────────┤
032 (maquettage) ADMIS, 0 code ──┘   ← le maillon manquant du hub
```

- **`specs/042` (C-121) ne peut pas démarrer honnêtement** : il doit **consommer** `#29`, `#30`,
  l'atelier `030` et l'atelier `032`. Il a un dossier **vide** (`specs/042-production-web/` — 0
  fichier) et des compteurs **`n/c`** au tableau maître : son découpage est volontairement laissé à
  son ouverture, un chiffre posé avant l'analyse serait une estimation déguisée en engagement.
- **Le segment 3 « Modélisation »** de `docs/CHAINE-PRODUCTION-CLIENT.md` reste **PARTIEL / OUVERT** :
  `030` a livré le rendu, `032` doit livrer la maquette, et **le hub seul fermera la ligne**.
- **`specs/005` (authentification réelle, C-040)** est `CONTRACT-PROVEN` : **55** tâches dont
  **37 ouvertes**, `/speckit.implement` **non lancé**, B5 `NOT_PROVEN`. Ce n'est pas une dette
  cachée : c'est écrit, et c'est **la plus grosse unité non démarrée** du dépôt (elle bloque en
  pratique tout ce qui suppose une session réelle en production).

---

## 5. Dettes nommées, par gravité mesurée

### 5.1 Dette de gouvernance Git — la plus lourde (mesurée : 646 entrées `git status`)

- **dernier commit : `2476471`, 02/11/2026 16:28** — soit **six jours** de travail non commité.
- **67 fichiers modifiés** (`M`) et **~580 fichiers non suivis** (`??`), dont :
  **8 features Spec Kit entières** (`030`, `032`, `041`, `043`, `044`, `046`, `047`, `048`),
  **3 migrations** (`0030`, `0031`, `0032`), **13 scripts** `apply-*`/`verify-*`, **~40 modules
  et tests** de `src/`, **25 specs E2E** dont 8 nouvelles, **~500 fichiers de `log/`**.
- Le `HEAD` est donc **antérieur à quatre à huit unités livrées** : c'est exactement la limite de
  méthode que `C-123` a **écrite** (« un `git diff` ne peut pas isoler ce qui revient à `044` »).
  La conséquence n'est pas cosmétique : **aucune attribution automatique de tests par `git` n'est
  possible**, et une machine perdue emporte 6 jours de preuves.

### 5.2 Dette de reproductibilité de la base

- `drizzle-kit generate` **hors service** : **4 snapshots** pour **29** fichiers de migration. D-2
  refuse d'en fabriquer. Le job CI `reconstruct` (ajouté mais **non poussé**) rejoue
  `scripts/apply-all.mjs` sur une base **vierge** — il ne compare **rien** à Neon (FR-014).
- L'orphelin `drizzle.__drizzle_migrations id=15` reste **non résolu** (dit, non effacé).
- `0005`–`0008` sont des **trous dits** au journal.

### 5.3 Dette d'instrumentation (trois fois mordue, trois fois consignée)

Les sondes du dépôt ont rendu **« 0 écart » avec des mesures fausses** : `P072` (une Regex avale
les commentaires SQL → 47 tables au lieu de 45), `P074` course 1 (`PROBE_EXIT=0` avec trois mesures
fausses), `v11-sonde-totaux-classement.log` (0 écart rendu à tort). La règle est désormais écrite
et tenue : **une sonde ne se juge pas sur son code de sortie**, elle se relit contre le fichier
qu'elle prétend mesurer. Reste que **les logs de mesure font 15,1 Mo / 633 fichiers** : ils sont la
preuve, mais ils sont aussi **non indexés et non suivis par git**.

### 5.4 Dettes de documentation (écrites, non réécrites — invariant 14)

- **16 défauts de table préexistants** nommés par `log/v11-registre-tables3.log` : 10 lignes du
  journal § 5 de `CHANTIERS.md` (`:972-978`, `:983`, `:985`, `:989` — 7 rendent des cellules vides,
  3 tronquent) et 6 lignes du REGISTRE (`:133`, `:147`, `:645`, `:812`, `:1691`, `:1695`).
- `docs/CHAINE-PRODUCTION-CLIENT.md` porte encore, aux segments 5, 8 et 10, l'état **ABSENT**
  alors que `043`, `044` et l'échéancier sont **livrés** — la correction est consignée au REGISTRE
  mais pas dans la table du document.
- `specs/030-atelier-diagrammes/spec.md:21` contient une phrase **devenue fausse** (« aucun test ne
  gèle la liste des applications ») — dite en P074/E6, non réécrite (l'unité est close).

### 5.5 Hygiène du dépôt (mesurée)

- `docs/` pèse **68,7 Go** pour **22 833 fichiers**, dont **47 308 fichiers / 35 Go** dans
  `docs/vibecoding/` (494 fichiers seulement sont suivis par git) et **44 448 fichiers / 35 Go**
  dans `docs/MODULES/` (ignoré par `.gitignore:69`). Ce sont des corpus, pas du code — mais ils
  rendent toute commande récursive (`du`, `grep -r`, indexation IDE) **inutilisable** : `du -sh` a
  expiré à 120 s pendant cet audit.
- Fichiers d'audit **committés** à la racine et jamais nettoyés : `audit-gates.log` (UTF-16),
  `audit-git.txt` (UTF-16), `cj.txt` (**fichier de cookies `curl` avec un `kelyos_session` réel** —
  jeton de session **committé**).
- Répertoires vides non ignorés : `forged-both-contradictory`, `forged-forwarded-rfc7239`,
  `forged-x-forwarded-proto-https`, `plain-http-no-header` (résidus d'un test de *forwarded headers*).

---

## 6. Points sains, vérifiés et non supposés

1. **Aucun secret dans l'arbre suivi** : `.env.local` est ignoré, `.env.example` ne porte que des
   noms ; le seul secret réel trouvé est le cookie de `cj.txt` (§ 5.5).
2. **Le catalogue des moteurs est cohérent** : **31** moteurs, **226** preuves, **212** chemins
   exacts, **0** violation d'invariant, **0** annonce `PROVEN`/`PROVEN-LIVE` sans preuve exacte.
   Une seule incohérence **déjà connue** : `#20 cloud-llm-gateway` déclaré `SCAFFOLDED` alors
   qu'une preuve existe (décision D9 assumée : pas de relèvement par complaisance).
3. **La discipline de preuve est réelle** : 29 scripts `verify-*-live.ts`, chacun contre Neon réel,
   avec résidu 0 compté ; les rouges sont **conservées** à côté de leurs vertes (leçon des deux
   rouges écrasées de `030`, désormais règle de log écrite dans `tasks.md`).
4. **La gouvernance tient** : aucun commit ni push n'a été fait par les agents (principe VII / G12),
   aucune valeur de `.env.local` lue ni affichée (noms, compteurs, longueurs seulement).
5. **La CI a été renforcée** : job `reconstruct` (pgvector + base vierge + journal offline), et le
   job menteur `deploy-pages.yml` a été **retiré** (P072 / D-7).

---

## 7. Le prochain geste, dans l'ordre

1. **Reprendre `specs/032` par `/speckit.implement`**, dans l'ordre du `plan.md` § 3 :
   moteur **pur** (modèle, natures fermées, bibliothèque par référence, validation, trois largeurs)
   → lecteur de **jetons** sans valeur codée en dur → **générateur TSX + Tailwind** → contrat
   d'artefact (**8 → 9** valeurs, `maquette`) + deux aiguillages + garde **renforcée** → **écran**
   (13ᵉ application `Maquettes`) + garde de surface **étendue additivement** → preuve **sans acte**
   sur racine jetable → **huit portes, G7 avant G8**.
   **T030 (preuve live + E2E persistant) reste ouverte** jusqu'à un **acte daté du propriétaire** :
   l'acte du 04/11 couvrait `030`, **pas** `032`.
2. **Puis `specs/042` (C-121, le hub)** — il consommera `#29`, `#30`, `030` et `032`. Il a
   aujourd'hui **0 fichier** et des compteurs `n/c`.
3. **En parallèle, la dette Git** : committer par unité (`030`, `041`, `043`, `044`, `046`, `047`,
   `048`, `032`-en-cours) — le principe VII interdit à l'agent de le faire **sans demande
   explicite** ; c'est donc un **geste du propriétaire**, et c'est le seul point de l'audit qui
   relève d'une décision, pas d'un travail.
4. **Hygiène, à faible coût** : retirer `cj.txt` de l'arbre suivi, sortir `audit-*.log`/`audit-*.txt`
   de la racine, ignorer `forged-*`/`plain-http-no-header`, et **déplacer** les deux corpus de
   `docs/` (68 Go) hors du répertoire de travail pour rendre les outils récursifs utilisables.

---

## 8. Ce que cet audit ne prétend pas

1. **La porte G7 (Playwright) n'a pas été rejouée** : elle exige un serveur + Neon réels. Le
   dernier chiffre **mesuré** reste **96 passed / 4 skipped / 0 failed** (`log/v9-gate-g7-workers1.log`,
   clôture de `030`) ; il n'est **pas** reconduit par cet audit.
2. **Aucune preuve live n'a été rejouée** : les 29 scripts `verify-*-live.ts` n'ont pas été exécutés.
   Leur statut est celui que les registres déclarent, **pas** une re-mesure du 08/11.
3. **Aucune base de données n'a été lue** : les compteurs d'inventaire (missions, documents,
   contacts, tables) sont ceux du REGISTRE, datés du 30/10/2026 ou du 04/11, pas d'aujourd'hui.
4. **Le contenu de `docs/vibecoding/` et `docs/MODULES/` n'a pas été audité** (68 Go de corpus).
5. **Rien n'a été corrigé, committé ni poussé** : cet audit est **en lecture seule** côté produit ;
   le seul fichier écrit est ce rapport.
