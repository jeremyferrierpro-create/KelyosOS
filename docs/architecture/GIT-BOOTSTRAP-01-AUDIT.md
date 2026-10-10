# GIT-BOOTSTRAP-01 — Audit, sécurisation et préparation du premier commit KelyOS vNext

> Phase **AUDIT EN LECTURE SEULE**. Aucune mutation Git ni fichier de projet modifié.
> `MUTATIONS_PERFORMED = 0`. Ce document est le seul artefact produit (emplacement documentaire
> déjà autorisé par le contrat d'exploitation §9 — `docs/architecture/`).

---

## 1. STATUS / VERDICT

- **STATUS** : `COMPLETE` (audit en lecture seule exhaustive de l'état réel du dépôt racine vNext).
- **VERDICT** : Le dépôt racine est initialisé (`git init` déjà fait, 0 commit, HEAD non né).
  Un premier commit sûr est **préparable**, mais **trois décisions humaines sont requises avant
  toute mutation** : (1) exclure formellement l'arborescence legacy imbriquée `OS2/` ; (2) ignorer
  les artefacts de build `dist/` ; (3) trancher la politique `logs/` et `_scratch_*`/captures.
  Aucun commit n'est effectué ici.

---

## 2. GIT_STATE (faits vérifiés, PHASE A)

| Élément | Constat |
|---|---|
| `git --version` | 2.56.0.windows.1 |
| Racine effective (`--show-toplevel`) | `C:/Users/jerem/Desktop/OS2` |
| `.git` à la racine | présent (`C:/Users/jerem/Desktop/OS2/.git`) |
| `--is-inside-work-tree` | `true` |
| Branche courante | `master` |
| Commits (`rev-list --count HEAD`) | **0** — fatal: unknown revision 'HEAD' → HEAD **non né** (repo initialisé, jamais committé) |
| Fichiers suivis (`git ls-files`) | **0** |
| Entrées non suivies (`git status --porcelain`) | **49** (répertoires repliés) |
| Entrées ignorées (`git status --porcelain --ignored`) | **960** (répertoires repliés), dominées par `node_modules/*` et l'arbre legacy `OS2/` |
| Changements locaux préexistants (fichiers suivis modifiés) | aucun (0 fichier suivi) |
| Dépôt imbriqué | **oui** : `OS2/thinking-orbs/.git` (repo séparé, **17 commits**) |
| `.gitignore` imbriqué | **oui** : `OS2/.gitignore` (régit l'arbre legacy) |

**Confirmation importante** : la racine vNext est **le dépôt à préparer**. Le dossier imbriqué
`OS2/` est, selon le contrat d'exploitation §1, le **Legacy OS2 — dépôt git séparé, LECTURE SEULE**.
Il ne doit **pas** être versionné dans le dépôt vNext.

**Périmètre ambigu trait** : la présence du repo imbriqué `OS2/thinking-orbs` signifie que tout
`git add OS2/` créerait un *gitlink* malvenu (embedded repository). C'est documenté et écarté.

---

## 3. ROOT_CONFIRMED

`C:/Users/jerem/Desktop/OS2` = racine vNext **confirmée sans ambiguïté**. L'ambiguïté potentielle
(portée par le nom `OS2/` dupliqué) est **levée** : `OS2/` = legacy séparé, exclu du périmètre.

---

## 4. INVENTAIRE & CLASSIFICATION (PHASE B)

Catégories : `TRACK` · `IGNORE` · `SECRET_RISK` · `REVIEW_REQUIRED` · `UNKNOWN`.

### 4.1 Arborescence source vNext (candidats `TRACK`)

| Chemin | Fichiers (src, hors node_modules/dist) | Catégorie | Justification |
|---|---|---|---|
| `packages/` | 84 src (+ **224 dist**) | `TRACK` (src) / `IGNORE` (dist) | contrats, governor, runtime, security, tools — cœur du monorepo |
| `services/api/` | 59 src (+ **204 dist**) | `TRACK` (src) / `IGNORE` (dist) | serveur `node:http`, frontières F76→F88 |
| `tests/` | 230 | `TRACK` | unit/integration/e2e/database — validation & preuves déterministes |
| `database/` | 9 | `TRACK` | migrations `0001..0009` (socle de durabilité) |
| `scripts/` | 5 | `TRACK` | db-migrate, probe-postgres, cockpit, state capture |
| `docs/` | 426 | `TRACK` (rapports) / `REVIEW` (captures `_f*.txt`) | traçabilité des foundations |
| `qoder-plugins/` | 20 | `REVIEW_REQUIRED` | actifs d'ingénierie agent (hors runtime) — valider avant commit |
| `.qoder/` | 1 (règles) | `REVIEW_REQUIRED` | contrat d'exploitation ; sûr, à décider |

### 4.2 Fichiers racine

| Fichier | Catégorie | Note |
|---|---|---|
| `package.json`, `package-lock.json` | `TRACK` | nécessaires à la reconstruction (Node ≥22, npm workspaces) |
| `tsconfig.json`, `tsconfig.base.json` | `TRACK` | chaîne de build reproductible |
| `.gitignore` | `TRACK` | à compléter (§6) |
| `.env.example` | `TRACK` | **vérifié sûr** : uniquement des placeholders (`postgresql://USER:PASSWORD@HOST/DATABASE`, `<replace-me>`) ; documente `KELYOS_PLANNER_TIMEOUT_MS=120000` |
| `.env` (2,7 Ko) | `SECRET_RISK` | **présent, réel** → **déjà ignoré** par `.gitignore` (`.env`). Valeur **non lue, non exposée** |
| `tsconfig.tsbuildinfo` | `IGNORE` | **déjà ignoré** (`*.tsbuildinfo`) |
| `_scratch_f*_probe.mjs` (34 fichiers, 0,7–28 Ko) | `IGNORE` (recommandé) / `REVIEW` | sondes jetables ; la logique canonique vit dans `tests/`. Ne pas mettre dans le 1ᵉʳ commit |
| `_f89_db_batch.txt`, `_f89_int_batch.txt` (≈14 Ko) | `IGNORE`/`REVIEW` | captures de sortie transitoires |
| `f29_baseline.txt` (**281 Ko**) | `IGNORE` (recommandé) | artefact de baseline volumineux, reproductible |

### 4.3 `logs/` (39 fichiers : 34 `.json`, 4 `.txt`, 1 `.jsonl`)

- **Scan secrets : AUCUN** identifiant/URL de credential détecté (vue REDACTED).
- Contient des **preuves** (`p*_live_proof.json`) et des **journaux d'exécution**.
- `dist_files=0`. Décision politique requise (§6.3).

### 4.4 Arborescence legacy `OS2/` (à EXCLURE intégralement)

- Copie complète du cockpit vanilla JS (serveur, `js/`, `index.html`, `schema*.sql`, `voices/`
  ≈56 000 fichiers, `.venv*`, `whisper.cpp`, etc.).
- Contient `OS2/.env` (**SECRET_RISK**) et `OS2/mcp_token.txt` (**SECRET_RISK**) — actuellement
  protégés **uniquement** par `OS2/.gitignore:5:mcp_token.txt` (fragile : dépendance à l'ignore
  imbriqué, et `OS2/.gitignore` lui-même non suivi).
- Contient le repo imbriqué `OS2/thinking-orbs` (17 commits).
- **Catégorie : `IGNORE` / hors périmètre** — dépôt séparé, lecture seule.

---

## 5. PROTECTION DES SECRETS (PHASE C — résultats expurgés)

Méthode : détection locale (chemins + type de risque uniquement, **aucune valeur affichée**).

| Chemin | Type de risque | Statut | Décision |
|---|---|---|---|
| `.env` (racine) | Chaîne de connexion PostgreSQL réelle probable | **ignoré** (`.gitignore`) | ne jamais add ; ne pas lire |
| `OS2/.env` | Config legacy sensible | dans l'arbre exclu | exclure `/OS2/` |
| `OS2/mcp_token.txt` | Jeton MCP | ignoré via `OS2/.gitignore` (fragile) | **renforcer** par `/OS2/` à la racine |
| `OS2/thinking-orbs/.git` | Repo imbriqué | — | exclure `/OS2/` |
| `tests/**` (15 correspondances) | **FAUX POSITIFS** : fixtures synthétiques (`SYNTHETIC_SENTINEL_SECRET`, `synthetic.invalid`, `sk-abc`, `alice:s3cr3t@db.internal`) utilisés pour prouver le masquage/les garde-fous `*_CREDENTIALS_FORBIDDEN` | sûr | `TRACK` (ce sont des tests légitimes) |
| `docs/**` (4 correspondances) | Littéral placeholder `postgresql://USER:PASSWORD@HOST/DATABASE` + mention « historiquement exposé » (**valeur absente**) | sûr | `TRACK` |
| `packages/`, `services/`, `database/`, `scripts/` | aucun pattern credential/clé privée | sûr | — |
| `logs/**` | aucun pattern credential | sûr | — |

**Point d'attention « historiquement exposé »** : les rapports FOUNDATION-68/69 mentionnent une
credential Neon *historiquement exposée*. Comme le dépôt racine a **0 commit**, **rien n'est dans
l'historique Git vNext** à ce jour. Recommandation : confirmer que cette credential a été **révoquée
/ pivotée** côté Neon **avant** tout futur commit, et vérifier que ni `.env.example` ni `docs/` n'en
contiennent la valeur réelle (vérifié : placeholders uniquement). **Ne pas** tenter de réécrire
l'historique (inexistant).

---

## 6. ANALYSE & PROPOSITION `.gitignore` (PHASE D)

### 6.1 Règles actuelles — couverture réelle

Présentes et correctes : `.env`, `.env.*`, `!.env.example`, `*.pem`, `*.key`, `secrets.json`,
`credentials.json`, `node_modules/`, `*.tsbuildinfo`, `.DS_Store`, `Thumbs.db`.

### 6.2 Lacunes constatées (vérifiées sur la structure réelle)

1. **`/OS2/` non exclu** → le legacy (secrets + repo imbriqué + ≈70 000 fichiers) est un candidat
   `git add` accidentel. **Priorité absolue.**
2. **`dist/` non ignoré** → **428 fichiers** de build (`packages/*/dist` 224, `services/api/dist` 204)
   seraient commités. Reproductibles via `tsc -b`.
3. **`_scratch_*`, captures `_f*_batch.txt`, `f29_baseline.txt`** → non ignorés ; polluent.
4. **`.venv/`, `.venv-voice/`** → non ignorés à la racine (présents surtout sous `OS2/`, mais à
   couvrir défensivement).
5. **`logs/`** → politique à trancher (voir 6.3).

### 6.3 Proposition minimale (justifiée, **non appliquée**)

```gitignore
# --- Legacy OS2 : dépôt git séparé, LECTURE SEULE — ne jamais versionner dans vNext (règle §1)
/OS2/

# --- Artefacts de build reproductibles (tsc -b) ; les tests les reconstruisent, dist n'est pas une source
dist/

# --- Environnements virtuels / artefacts voix
.venv/
.venv-voice/

# --- Journaux d'exécution purs (les preuves curated vivent dans docs/architecture)
logs/*.log
logs/*.jsonl

# --- Sondes et captures transitoires du chantier agent
_scratch_*
_f*_batch.txt
f29_baseline.txt
```

**Garde-fous de la proposition** :
- `/OS2/` est **ancré à la racine** (ne masque aucun `docs/` ni référence textuelle à OS2).
- `dist/` n'est **pas** une source ; les `tests/*.mjs` importent `../dist/` → il faut builder après
  clonage (`npm install` + `tsc -b`), pratique standard. **Risque** : ne pas confondre `dist/` avec
  un dossier source — vérifié, aucun dossier source légitime ne s'appelle `dist/`.
- La distinction `.env` (ignoré) / `.env.example` (versionnable, placeholders) est **préservée**.
- **Ne masque** ni code source, ni tests, ni migrations, ni livrables `docs/architecture`.

### 6.4 Livrables FOUNDATION-113 — évaluation séparée (exigée)

| Livrable | Secret ? | Reproductible ? | Utilité traçabilité | Recommandation |
|---|---|---|---|---|
| `docs/architecture/FOUNDATION-113-REPORT.md` | non | non (rapport unique) | élevée | **TRACK** |
| `docs/architecture/kelyos_vnext_foundation_113.json` | non (validé, cohérent) | non (manifeste unique) | élevée | **TRACK** |
| `docs/_f113_real.txt` (stdout froid, 0,5 Ko) | non | non (preuve d'exécution) | moyenne (preuve brute) | **TRACK** (preuve froide conservée ici) |
| `logs/p113_live_proof.json` (chaud, 1,6 Ko) | non | **oui** (régénérable par la sonde) | moyenne (dupliqué par _warm + stdout) | **REVIEW_REQUIRED** : préfère **ne pas** versionner `logs/` en masse ; si une preuve JSON doit être figée, la **copier sous `docs/architecture/`** (pattern des rapports) plutôt que dépendre de `logs/` |

Un JSON valide **n'est pas** présumé sûr : la validation porte sur contenu (aucun credential — scan
négatif) et reproductibilité (oui, via `_scratch_f113_probe.mjs`).

---

## 7. STRATÉGIE DU PREMIER COMMIT (PHASE E — liste blanche, aucune commande globale)

**Aucun `git add .` / `git add -A`.** Approche par lots, chemins explicites uniquement.

### Lot 1 — Squelette reproductible (état de référence cohérent)
Sous réserve d'application préalable de `/OS2/` et `dist/` au `.gitignore`, candidats :
- `package.json`, `package-lock.json`, `tsconfig.json`, `tsconfig.base.json`, `.gitignore`, `.env.example`
- `packages/` (src + `package.json` + `tsconfig.json` de chaque workspace — **hors `dist/`**)
- `services/api/` (src + config + `public/` — **hors `dist/`**)
- `database/`
- `scripts/`

### Lot 2 — Validation
- `tests/` (unit, integration, e2e, database, helpers, fixtures)

### Lot 3 — Traçabilité documentaire
- `docs/architecture/*.md` et `docs/architecture/*.json` (rapports + manifests des foundations,
  incluant F111, F112, F113 et cet audit)
- politique à décider pour `docs/_f*.txt` (voir Lot 4)

### Lot 4 — Différé / décision humaine (non commit par défaut)
- `logs/` (preuves : soit ignoré, soit extraire les JSON de preuve vers `docs/architecture/`)
- `docs/_f*.txt` captures transitoires
- `_scratch_*`, `f29_baseline.txt`
- `qoder-plugins/`, `.qoder/`

**Vérification de reconstruction** : après clonage, `npm ci` + `tsc -b` + `node --test` doivent
reconstruire sans nécessiter `dist/` ni `logs/` versionnés → confirmé cohérent (dist ignoré,
sources et manifests présents). Les fichiers requis (src, migrations, tests, manifests) **ne sont
exclus par erreur**.

---

## 8. EXCLUDED_FILES (à ne pas versionner — synthèse)

- `OS2/**` — legacy séparé (secret + repo imbriqué + volumétrie) — **exclusion dure**.
- `.env` — secret réel (déjà ignoré).
- `**/dist/` — artefacts de build (428 fichiers).
- `*.tsbuildinfo` — déjà ignoré.
- `node_modules/**` — déjà ignoré.
- Recommandé ignoré : `_scratch_*`, `_f*_batch.txt`, `f29_baseline.txt`, `logs/*.log`, `logs/*.jsonl`.

---

## 9. BLOCKERS (décisions/contrôles requis avant mutation)

1. **Validation humaine** de l'exclusion `/OS2/` (cohérent avec la règle §1, à confirmer).
2. **Validation** de l'ignorance de `dist/` (build requis après clone).
3. **Trancher `logs/`** : ignorer ou extraire les preuves vers `docs/architecture/`.
4. **Confirmer la pivot** de la credential Neon « historiquement exposée » (aucun historique Git ici,
   mais à solder avant d'écrire quoi que ce soit).
5. **Décider** `qoder-plugins/` et `.qoder/` (TRACK différé vs exclusion).
6. **Ne pas** toucher au dépôt `OS2/thinking-orbs` (repo séparé, 17 commits).

---

## 10. LIVRABLE — BLOC FINAL

```
STATUS                 = COMPLETE
VERDICT              = Audit lecture seule exhaustif ; premier commit PRÉPARABLE mais non exécuté ; 3 décisions humaines requises (OS2/, dist/, logs/+scratch) + pivot credential à confirmer
GIT_STATE            = initialisé, 0 commit (HEAD non né), branche master, 0 suivi, 49 non suivis (repliés), 960 ignorés (repliés), 1 repo imbriqué (OS2/thinking-orbs, 17 commits), .gitignore imbriqué présent (OS2/)
ROOT_CONFIRMED       = C:/Users/jerem/Desktop/OS2 (ambiguïté OS2/ levée : legacy séparé, exclu)
TRACKED_COUNT        = 0
UNTRACKED_COUNT      = 49 (entrées porcelain repliées)
IGNORED_COUNT        = 960 (entrées porcelain --ignored repliées ; dominé node_modules + arbre OS2/)
SECRET_RISK          = expurgé : .env (ignoré, non lu), OS2/.env + OS2/mcp_token.txt (dans arbre exclu), tests/=fixtures synthétiques (faux positifs), docs/=placeholders, logs/=aucun. Mention credential Neon « historiquement exposée » (valeur absente ; 0 historique Git)
GITIGNORE_PROPOSAL   = /OS2/ · dist/ · .venv/ · .venv-voice/ · logs/*.log · logs/*.jsonl · _scratch_* · _f*_batch.txt · f29_baseline.txt (tous justifiés ; .env/!.env.example préservés ; ne masque ni src/tests/migrations/docs)
FIRST_COMMIT_ALLOWLIST = Lot1 racine+packages+services+database+scripts (hors dist) ; Lot2 tests ; Lot3 docs/architecture (md+json) ; Lot4 différé
EXCLUDED_FILES       = OS2/** · .env · **/dist/ · *.tsbuildinfo · node_modules/** · (recommandé) scratch+baseline+logs purs
FOUNDATION_113_EVIDENCE = REPORT.md=TRACK ; kelyos...113.json=TRACK ; _f113_real.txt=TRACK (preuve froide) ; p113_live_proof.json=REVIEW (régénérable ; préférer copie sous docs/architecture plutôt que logs/)
BLOCKERS             = validation OS2/, dist/, politique logs/, pivot credential Neon, décision qoder tooling ; ne pas toucher OS2/thinking-orbs
NEXT_ACTION          = soumettre ce rapport à validation humaine explicite ; si approuvé, phase distincte = appliquer .gitignore (1 édition) puis `git add` CHEMINS EXPLICITES du Lot 1, commit unique, ré-audit ; AUCUN git add global
MUTATIONS_PERFORMED  = 0
STOP                 = YES
```

---

## 11. ARRÊT

**Aucune modification. Aucun commit.** La présente phase ne produit que ce rapport d'audit en
lecture seule. Toute mutation (`git init` non requis — déjà initialisé ; `git add` ; `git commit` ;
édition de `.gitignore` ; suppression de scratch) **exige une validation humaine explicite** et sera
engageable dans une **phase distincte autorisée**. FOUNDATION-114 et toute foundation fonctionnelle
ne sont **pas** démarrées.

**STOP = YES**
