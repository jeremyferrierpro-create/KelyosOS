# GIT-BOOTSTRAP-02 — Sécurisation `.gitignore` & préparation du premier commit contrôlé

> Phase autorisée : **sécurisation minimale du `.gitignore` racine** + préparation (liste blanche,
> vérifications). **Aucun staging (`git add`), aucun commit, aucun fichier supprimé/déplacé, aucun
> code applicatif modifié, aucun `OS2/` touché, aucun secret lu/exposé/révoqué.**
> Seules mutations de cette phase : 1 édition de `.gitignore` (append-only) + ce rapport.

---

## 1. STATUS / VERDICT

- **STATUS** : `COMPLETE` (sécurisation `.gitignore` appliquée et vérifiée) — **avec un point `BLOCKED`**
  réservé à la phase de commit (confirmation humaine de la rotation de la credential Neon et approbation
  de la liste blanche).
- **VERDICT** : Le `.gitignore` racine protège désormais les secrets et exclut les artefacts ; le dépôt
  ne présente plus que **15 entrées addables**, sans `OS2/`, sans `dist/`, `.env.example` préservé.
  Un premier commit sûr est **prêt à être validé** — mais **non créé**.

---

## 2. GIT_STATE_BEFORE (PHASE A — recontrôle, faits vérifiés)

| Élément | Constat avant |
|---|---|
| Racine (`--show-toplevel`) | `C:/Users/jerem/Desktop/OS2` |
| Branche | `master` |
| Commits | **0** (HEAD non né — `rev-parse --verify HEAD` échoue) |
| Fichiers suivis | **0** |
| Entrées non suivies | **49** |
| Fichiers suivis modifiés | **aucun** |
| Dépôt imbriqué | `OS2/thinking-orbs` (17 commits) |
| `.gitignore` imbriqué | `OS2/.gitignore` |

État conforme à `GIT-BOOTSTRAP-01-AUDIT.md`. **Aucune dérive inattendue** → passage en mutation autorisé
pour les seules opérations décrites. `git init` **non lancé** (déjà initialisé).

---

## 3. GITIGNORE_CHANGES (PHASE B — appliquée)

Modification **append-only**, minimale (+27 lignes). Règles existantes (`.env`, `.env.*`,
`!.env.example`, `*.pem`, `*.key`, `secrets.json`, `credentials.json`, `node_modules/`,
`*.tsbuildinfo`, `.DS_Store`, `Thumbs.db`) **conservées**.

### 3.1 Diff exact appliqué

```gitignore
# ============================================================================
# GIT-BOOTSTRAP-01/02 — root-repo hardening (verified against the real tree).
# Each rule is justified in docs/architecture/GIT-BOOTSTRAP-02-REPORT.md.
# ============================================================================

# --- Legacy OS2: a SEPARATE git repo (embedded repo + its own .env / token).
#     Operating contract rule §1: two trees, never confuse them. Root-anchored
#     (/OS2/) so it cannot mask docs/ references or any vNext source.
/OS2/

# --- Build artifacts: reproducible via `tsc -b` (packages/*/dist, services/api/dist).
#     tests import ../dist/ so a post-clone build is required; dist is NOT a source.
dist/

# --- Local Python virtual environments (voice/STT tooling; defensive).
.venv/
.venv-voice/

# --- Pure runtime logs (reproducible noise). Curated evidence lives in docs/architecture/.
logs/*.log
logs/*.jsonl

# --- Throwaway agent probes & transient batch captures (canonical logic is in tests/).
_scratch_*
_f*_batch.txt
f29_baseline.txt
```

### 3.2 Justification par règle (contre la structure réelle vérifiée)

| Règle | Justification | Faux positifs évalués |
|---|---|---|
| `/OS2/` | Legacy = dépôt séparé, lecture seule (règle §1) ; contient `OS2/.env`, `OS2/mcp_token.txt`, repo imbriqué `thinking-orbs` | Ancré racine → n'atteint **ni** `docs/architecture` (références textuelles) **ni** source vNext. Vérifié : `OS2/*` ignored. |
| `dist/` | 428 artefacts build reproductibles (`packages/*/dist` 224, `services/api/dist` 204) | Aucun dossier **source** légitime nommé `dist/`. Les `tests/*.mjs` importent `../dist/` → build requis après clone (standard). Vérifié : `**/dist/` addable = 0. |
| `.venv/`, `.venv-voice/` | envs Python voix/STT (présents surtout sous OS2/, exclus de fait ; défensif à la racine) | Sans effet adverse à la racine (aucun `.venv` source). |
| `logs/*.log`, `logs/*.jsonl` | bruit d'exécution pur, reproductible | **Volontairement non** appliqué aux preuves `.json`/`.txt` de `logs/` → elles restent candidate-contrôle (cf. §5, Lot 4). |
| `_scratch_*` | sondes agent jetables ; logique canonique dans `tests/` | Aucun fichier de production ne commence par `_scratch_`. |
| `_f*_batch.txt` | captures batch transitoires racine (`_f89_db_batch.txt`, `_f89_int_batch.txt`) | Motif **étroit** : n'attrape **pas** `docs/_f46_*.txt` (evidence) → préservés. |
| `f29_baseline.txt` | artefact baseline 281 Ko, reproductible | Nom exact, ciblé. |

### 3.3 Décision `qoder-plugins/` et `.qoder/` (non ignorés — rôle établi)

- `.qoder/rules/kelyos-vnext-operating-rules.md` = **contrat d'exploitation** (équivalent durable
  `AGENTS.md`). Sûr, **aucun secret**. → **non ignoré** ; candidat `TRACK` (Lot 3).
- `qoder-plugins/kelyos-vnext-engineering/**` (skills `accessibility`, `security-owasp`,
  `hexagonal-architecture`, … ; `assets`, `scripts`, `.qoder-plugin`) = **actifs d'environnement agent**
  (règle §8 : les skills appartiennent à l'environnement Qoder, jamais au runtime KelyOS). Scan secret :
  **aucun**. → **non ignoré** ; **REVIEW_REQUIRED** pour le commit (Lot 4, optionnel).

---

## 4. GIT_STATE_AFTER

| Élément | Constat après |
|---|---|
| Commits | **0** (inchangé) |
| Fichiers suivis | **0** (inchangé) |
| Fichiers suivis modifiés | aucun |
| Entrées non suivies (`git status --porcelain`) | **15** (↓ de 49) |
| Addables `OS2/**` | **0** |
| Addables `**/dist/**` | **0** |
| `.env.example` addable | **oui** (présent dans `git ls-files --others --exclude-standard`) |
| `.env` addable | **non** (ignoré) |
| **Git writes / staging** | **0 / aucun** |

Les 15 entrées addables restantes :
`.env.example · .gitignore · .qoder/ · database/ · docs/ · logs/ · package-lock.json · package.json ·
packages/ · qoder-plugins/ · scripts/ · services/ · tests/ · tsconfig.base.json · tsconfig.json`

---

## 5. SECRET_REVIEW & NEON_CREDENTIAL_STATUS (PHASE C — expurgé, aucune valeur)

### 5.1 Secrets dans les fichiers candidats (addables)

- Scan des chemins candidats (`packages`, `services`, `database`, `scripts`, `docs`, `tests`, `config`)
  pour des formes Neon réelles (`neon.tech`, `ep-<hex>`, `aws.neon`, `.storage.`, `sslmode=require`) :
  **0 correspondance**.
- `package.json`, `tsconfig*.json` : **aucune** URL portant un credential.
- Références type-credential persistantes : uniquement dans `tests/` (**fixtures synthétiques** :
  `SYNTHETIC_SENTINEL_SECRET`, `synthetic.invalid`, `sk-abc`, `alice:s3cr3t@db.internal`) et `docs/`
  (**placeholder littéral** `postgresql://USER:PASSWORD@HOST/DATABASE`) → non sensibles.
- `logs/` : **aucun** credential détecté.
- Le `.env` racine (secret réel probable) est **ignoré** et **n'a pas été lu**.

### 5.2 Credential Neon « historiquement exposée » — statut

- Les rapports FOUNDATION-68/69 mentionnent une credential Neon **historiquement exposée**.
- **Dans le dépôt vNext** : 0 commit → rien dans l'historique ; **et** aucun fichier candidat n'en porte
  la valeur (§5.1). Le premier commit proposé **ne la contamine donc pas**.
- **Indéterminé depuis le workspace** : l'état de **rotation/révocation** de cette credential (toujours
  valide ou non) ne peut être établi ici. Par prudence (§6 du prompt) : **absence de risque non conclue
  pour le seul fait d'un historique vide**.

**NEON_CREDENTIAL_STATUS = `BLOCKED` pour la phase de commit** (non bloquant pour la sécurisation
`.gitignore`, déjà réalisée sans toucher au secret). Vérifications humaines requises avant commit :
1. Confirmer côté Neon que la credential historiquement exposée a été **révoquée/pivotée**.
2. Confirmer qu'**aucun** des fichiers de la liste blanche (§6) ne porte la valeur réelle (re-vérifier
   le diff de staging avant `git commit`).
3. Traiter `OS2/.env` et `OS2/mcp_token.txt` dans le **chantier legacy distinct** (hors vNext).

**Limites de la détection** : balayage par motifs (regex), **non exhaustif** ; ne garantit pas l'absence
absolue de secrets (encodages inhabituels, secrets enfouis/minifiés, valeurs hors motifs testés). À
compléter par une revue humaine du contenu des fichiers Lot 1/Lot 3.

---

## 6. FOUNDATION_113_EVIDENCE_POLICY (PHASE D)

| Fichier | Utilité / traçabilité | Sensibilité | Reproductible ? | Traitement |
|---|---|---|---|---|
| `docs/architecture/FOUNDATION-113-REPORT.md` | rapport canonique F113, traçabilité élevée | aucune (scan négatif) | non (document unique) | **TRACK** (Lot 3) |
| `docs/architecture/kelyos_vnext_foundation_113.json` | manifeste cohérent (validé), traçabilité élevée | aucune (JSON validé, motifs secrets négatifs) | non (manifeste unique) | **TRACK** (Lot 3) |
| `docs/_f113_real.txt` | preuve brute du run **À FROID** (33 476 ms, `/api/ps` vide, FULL REAL LOOP) — **unique** trace du froid (le JSON a été écrasé par le rerun chaud) | aucune | non (sortie d'exécution irréproductible à froid sur demande) | **TRACK** (Lot 3) — à préserver absolument |
| `logs/p113_live_proof.json` | détail du run **à chaud** (14 044 ms, FULL REAL LOOP) | aucune | **oui** (régénérable via `_scratch_f113_probe.mjs`) | **REVIEW_REQUIRED** (Lot 4) |

**Aucun fichier supprimé/déplacé.**

**Copie contrôlée proposée (NON créée — soumise à autorisation)** : pour une conservation durable de la
preuve à chaud hors de `logs/`, proposition de la figer sous
`docs/architecture/evidence/p113_live_proof.warm.json` **après** validation explicite. Contenu vérifié
comme non sensible ; création volontairement **différée** (la phase ne doit écrire que `.gitignore` +
ce rapport). Le `docs/_f113_real.txt` (froid) reste la preuve froide de référence.

---

## 7. FIRST_COMMIT_ALLOWLIST (PHASE E — chemins explicites ; AUCUN staging)

**Interdits ici** : `git add .`, `git add -A`, `git add -u`, toute commande globale, tout staging.
Le staging futur ciblera **uniquement** les chemins approuvés ci-dessous.

### Lot 1 — état de référence reproductible (buildable)
```
.gitignore
.env.example
package.json
package-lock.json
tsconfig.json
tsconfig.base.json
packages/          # src + manifests + tsconfig (dist ignoré)
services/          # src + config + public (dist ignoré)
database/          # migrations 0001..0009
scripts/           # db-migrate, probe-postgres, cockpit, state capture
```

### Lot 2 — validation
```
tests/             # unit, integration, e2e, database, helpers, fixtures
```

### Lot 3 — documentation architecturale & preuves sélectionnées
```
docs/architecture/**            # rapports + manifests des foundations (F111, F112, F113, GIT-BOOTSTRAP-01/02)
docs/_f113_real.txt             # preuve froide (préserver)
.qoder/rules/                   # contrat d'exploitation (optionnel mais sûr)
```

### Lot 4 — différé / décision humaine
```
logs/                           # preuves .json + runtime ; politique à trancher (extraire vs ignorer)
docs/_f*.txt                    # captures transient hors architecture (hors F113 froid)
qoder-plugins/                  # actifs agent (optionnel)
_scratch_* / f29_baseline.txt   # déjà ignorés ; non commit
```

**Vérifications de sûreté de la liste** (faites) :
- aucun `.env` réel inclus (§4 : `.env` ignoré) ;
- aucun jeton/mot de passe dans les chemins addables (§5.1) ;
- `OS2/` absent (addable = 0) ;
- `dist/` exclu (addable = 0) ;
- requis pour reconstruire/tester conservés (src, migrations, tests, manifests, tsconfig) ;
- documents architecturaux utiles non oubliés (docs/architecture + preuve froide).

---

## 8. TESTS_AND_VERIFICATIONS (PHASE F)

Moyen : `git check-ignore -v` + `git ls-files --others --exclude-standard` (lecture seule).

| # | Contrôle | Résultat |
|---|---|---|
| 1 | Diff `.gitignore` relu | +27 lignes, append-only, règles existantes intactes |
| 2 | `OS2/.env`, `OS2/mcp_token.txt`, `OS2/*` | **IGNORED** (`/OS2/`) |
| 3 | `services/api/dist/*`, `packages/contracts/dist/*` | **IGNORED** (`dist/`) |
| 4 | `.env` | **IGNORED** |
| 5 | `_scratch_f113_probe.mjs`, `_f89_db_batch.txt`, `f29_baseline.txt` | **IGNORED** |
| 6 | `.env.example` | **TRACKABLE** (présent dans ls-files --others ; `!.env.example` gagne) |
| 7 | `packages/contracts/src/index.ts`, `services/api/src/cognitive-planner.ts`, `tests/integration/foundation-113-planner-timeout.test.mjs`, `database/migrations/0001_foundation.sql`, `scripts/db-migrate.mjs` | **TRACKABLE** (non masqués) |
| 8 | `docs/architecture/FOUNDATION-113-REPORT.md`, `kelyos_vnext_foundation_113.json`, `docs/_f113_real.txt`, `.qoder/rules/…` | **TRACKABLE** |
| 9 | Addables `OS2/` = 0 ; addables `**/dist/` = 0 | **confirmé** |
| 10 | Tracked = 0 ; commits = 0 ; fichiers suivis modifiés = aucun | **confirmé** |

**Aucun scan ne garantit l'absence absolue de secrets** (cf. §5.2 limites).

---

## 9. BLOCKERS

1. **Rotation de la credential Neon historiquement exposée** — confirmation humaine (ops Neon)
   requise **avant commit** (statut workspace : indéterminé).
2. **Approbation humaine de la liste blanche** (Lots 1–3) et de la politique `logs/`/`docs/_f*.txt`
   (Lot 4).
3. Décision de **création** de la copie de preuve chaude (`docs/architecture/evidence/…`) — non faite ici.
4. Décision d'inclure ou non `qoder-plugins/` (Lot 4).

---

## 10. NEXT_ACTION

Soumettre ce rapport à **validation humaine explicite**. Si approuvé, une **phase distincte autorisée**
fera, dans l'ordre et **sans commande globale** : (a) re-confirmer la rotation Neon ; (b) `git add` des
**chemins Lot 1** uniquement ; (c) revue du staging (`git status`, diff) ; (d) commit unique de
référence ; (e) ré-audit ; puis Lots 2–3 en commits séparés. Lot 4 traité après décisions.

---

## 11. BLOC FINAL

```
STATUS                    = COMPLETE (sécurisation .gitignore) — commit en BLOCKED (validation humaine)
VERDICT                   = .gitignore sécurisé et vérifié ; 15 entrées addables, OS2/ et dist/ exclus,
                            .env.example préservé ; premier commit préparé mais NON créé
GIT_STATE_BEFORE          = 0 commit / 0 suivi / 49 non suivis / OS2 imbriqué (17 commits) — inchangé vs audit
GIT_STATE_AFTER           = 0 commit / 0 suivi / 15 non suivis / OS2 addable=0 / dist addable=0 (Git writes=0)
GITIGNORE_CHANGES         = +27 lignes append-only : /OS2/, dist/, .venv/, .venv-voice/, logs/*.log,
                            logs/*.jsonl, _scratch_*, _f*_batch.txt, f29_baseline.txt (règles .env préservées)
SECRET_REVIEW             = candidats addables propres ; tests=fixtures synthétiques ; docs=placeholders ;
                            logs=aucun ; .env ignoré et non lu
NEON_CREDENTIAL_STATUS    = BLOCKED (commit) — aucune valeur dans les candidats, mais rotation/révocation
                            historique non vérifiable depuis le workspace ; confirmation humaine requise
FOUNDATION_113_EVIDENCE_POLICY = REPORT.md=TRACK · 113.json=TRACK · _f113_real.txt=TRACK (preuve froide,
                            préserver) · logs/p113_live_proof.json=REVIEW (régénérable ; copie chaude PROPOSÉE,
                            non créée)
FIRST_COMMIT_ALLOWLIST    = Lot1 (racine+packages+services+database+scripts, hors dist) ; Lot2 tests ;
                            Lot3 docs/architecture + _f113_real.txt + .qoder/rules ; Lot4 différé (logs, captures, qoder-plugins)
EXCLUDED_FILES            = OS2/** · .env · **/dist/ · *.tsbuildinfo · node_modules/** · _scratch_* ·
                            _f*_batch.txt · f29_baseline.txt · logs/*.log · logs/*.jsonl
TESTS_AND_VERIFICATIONS   = 10 contrôles git check-ignore/ls-files passés (§8) ; détection non exhaustive
BLOCKERS                  = rotation Neon · approbation liste blanche · politique logs/docs captures ·
                            copie preuve chaude · inclusion qoder-plugins
NEXT_ACTION               = validation humaine, puis phase distincte de staging Lot 1 (chemins explicites) + commit unique
COMMIT_CREATED            = NO
STOP                      = YES
```

---

## 12. ARRÊT

**Aucun `git add`, aucun `git commit`, aucun staging.** Le `.gitignore` est sécurisé et vérifié ; la
liste blanche est prête. Cette phase s'arrête ici et requiert une **validation humaine explicite** avant
d'engager la phase séparée de staging et de premier commit. Aucune foundation fonctionnelle n'est
démarrée.

**STOP = YES**
