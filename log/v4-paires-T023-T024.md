@@REPLACE
@FROM
- [ ] **T023** Retirer
@TO
- [x] **T023** Retirer
@@END

@@ROWS_BEFORE
@FROM
- [ ] **T024** `.github/workflows/ci.yml` : job `reconstruct` avec service `pgvector/pgvector:pg18`,
@ROWS
      **Retiré et consigné (03/11 — motif LU avant l'écriture, pas déduit)** : la porte était jouée
      par `git rm --quiet .github/workflows/deploy-pages.yml`, et `git status --porcelain -- .github/`
      rend `D  .github/workflows/deploy-pages.yml` — **stagé seulement, rien n'est poussé** (principe VII).
      Le motif mesuré est dans l'outil que la porte appelait : `scripts/build-static.sh` fait
      `mv "$API_DIR" "$STASH"` avec `trap restore EXIT`, donc l'artefact publié est **construit sans
      `src/app/api`** — sans aucune des routes que `specs/046` viennent de remettre sous gouvernance.
      Une porte qui publie un produit amputé de ses propres routes gouvernées est plus dangereux que
      pas de porte : elle annonce « déployé » ce qui est mort au premier appel. `build-static.sh` et le
      mode `STATIC_EXPORT` **restent** en place (ils rendent une démo statique assumée) ; ce qui
      disparaît est la prétention. Contre-preuve attendue et jouée en T025 : une voie d'API gouvernée
      doit rendre son code **réel** sur l'artefact servi, ce qu'aucun export statique ne peut rendre.
@@END

@@REPLACE
@FROM
- [ ] **T024**
@TO
- [x] **T024**
@@END

@@ROWS_BEFORE
@FROM
- [ ] **T025** `e2e/prod-serve-smoke.spec.ts` : l'artefact **de production** servi, pas le serveur de
@ROWS
      **Job écrit, puis réellement joué en local (03/11)** — `log/v4-ci-job.log`, **`V4_CI_LOCAL_EXIT=0`**.
      Le job `reconstruct` de `.github/workflows/ci.yml` (9 étapes, service `pgvector/pgvector:pg18`)
      appelle **les mêmes commandes que l'atelier** : `build-journal --check --offline` → `apply-all --psql`
      → second `apply-all --psql` → `schema-fingerprint --psql` → refus d'une cible non locale. Pour que
      « le même script » soit vrai et pas une formule, il a fallu **ajouter un transport** : `psql` est
      absent de l'hôte (mesuré : « command not found ») et le transport existant — session Neon par
      WebSocket — suppose une clé que la CI publique n'a pas et ne doit pas avoir (FR-014). Le drapeau
      `--psql [binaire]` des deux scripts construit donc la ligne `psql -h -p -U -d -v ON_ERROR_STOP=1 -tA`
      et passe le mot de passe **par l'environnement du fils**, jamais par la ligne de commande.
      **Ce que le job dit de lui-même, écrit dans le job** : il ne compare **rien** à la base Neon
      (aucune donnée de locataire dans une CI publique — la parité avec la live est T019, jouée en local),
      il ne déplore **rien**, il ne valide **aucun** `drizzle-kit generate` (4 snapshots pour 27 fichiers,
      D-2). Un vert ici ne veut donc pas dire que `generate` est en état de marche — il ne l'est pas.
      **Mesures du run local** (topologie miroir de la CI : service conteneur + runner `node:24` + client
      `psql` 15.19, réseau Docker privé, mot de passe généré) : premier passage **`APPLY 27 · SKIP 0 ·
      ÉCHEC 0`**, second passage **`APPLY 0 · SKIP 27 · ÉCHEC 0`** — la ligne est **cherchée** dans la
      sortie (`grep -q` sur le compte recalculé depuis le journal), pas seulement regardée. Empreinte du
      service : **1281 objets**, sha256 `c89fcf3a1612c807…`, **identique** à l'empreinte de la
      reconstruction par conteneur de T017 (`--diff` : **0** objet absent de B, **0** absent de A, **0**
      différent). Garde-fou : cible non locale → **code observé 3** et refus nommé, **aucune connexion
      tentée**. Résidu : **0** conteneur, **0** réseau.
      **Deux défauts trouvés par le run et corrigés dans le code, pas dans le log** : (1) le bookkeeping
      du transport `psql` affirmait « tableau créé (base vierge) » alors que le `IF NOT EXISTS` avait
      sauté — la question de l'existence est désormais posée **avant** le DDL ; (2) hors dépôt git, la
      sonde de date `git log` barbotait **27** lignes `fatal:` dans la preuve — sa stderr est ignorée et
      la règle 3 de D-3 (`when: 0` écrit) reste la réponse. Le bilan du run confronte chaque code
      **observé** au code **attendu** (le 5 est attendu à 3) : une attente n'est pas un succès.
@@END
