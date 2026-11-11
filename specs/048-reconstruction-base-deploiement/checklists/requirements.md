# Specification Quality Checklist: 048 · P072 — reconstruction de la base et porte de déploiement

**Purpose**: Valider la complétude et la qualité de la spec **avant** `/speckit.plan`
**Created**: 2026-11-03
**Feature**: [spec.md](../spec.md)

## Content Quality

- [x] Pas de détail d'implémentation déguisé en exigence : les chiffres du tableau d'état des lieux
      (journal **5**, fichiers **27**, hors journal **22**, enregistrements live **24**, orphelin **1**,
      non enregistrés **4**, tables en écart **0** dans les deux sens, **174** index, **614**
      contraintes, serveur **18.6**) sont les **preuves mesurées** de la sonde lecture seule
      `log/v4-probe-journal.mjs` (`PROBE_EXIT=0`). Le choix des noms de fichiers, de l'ordre des tâches
      et de la forme exacte de l'empreinte relève de `/speckit.plan`.
- [x] Centré sur la valeur pour l'opérateur : **US-0** reconstruire depuis rien, **US-1** savoir ce que
      la base contient par dérivation, **US-2** dire ce que l'artefact déployé contient, **US-3**
      rejouer sans casse, **US-4** ne plus pouvoir oublier le journal.
- [x] Écrit pour un lecteur non technique : chaque exigence est un **observable** (« la liste des
      fichiers appliqués est complète », « le deuxième passage ne fait qu'afficher des `SKIP` »,
      « l'écart d'empreinte est zéro ou nommé objet par objet »).
- [x] Sections obligatoires complétées : état des lieux mesuré, ce que l'unité interdit qu'on se
      raconte, User Stories, Scope, Effet sur l'interface (invariant 11), FR-001…FR-018,
      SC-001…SC-006, Décisions D-1…D-8, Done When, Hors périmètre.

## Requirement Completeness

- [x] **Aucun** marqueur `[NEEDS CLARIFICATION]` (compté : **0**). Les points qui en auraient demandé
      un sont **tranchés avec recommandation et motif mesuré** : **D-2** ne pas fabriquer de snapshots
      (il n'en existe que 4, `0004` lui-même est nu) ; **D-5** base vierge locale Docker car `psql`
      absent, aucune clé d'API Neon dans `.env.local` (noms vus : `NEON_S3_*`) ; **D-7** trancher
      `deploy-pages.yml` parce que `build-static.sh` **retire `src/app/api`** du build ; **D-8** ne pas
      réinventer le contenu de `0005`–`0008`, qui n'ont laissé **aucun** objet orphelin mesurable.
- [x] Chaque exigence est **vérifiable** par une commande, un log nommé ou une relecture en base :
      FR-006 impose une **empreinte calculée des deux côtés**, FR-013 impose commande + code de sortie,
      FR-011 impose une **égalité d'ensemble dans les deux sens** avec liste gelée.
- [x] Périmètre **borné par mesure** : 27 fichiers, 24 enregistrements, 1 orphelin, 4 non enregistrés,
      **0** table en écart — et la frontière de ce que la mesure ne dit **pas** (colonnes, contraintes,
      index) est écrite comme l'objet réel de l'épreuve, pas comme une réserve.
- [x] Limites **assumées et écrites** : aucune nouvelle migration, aucun DDL retouché, aucune donnée
      de locataire, aucun écran (motivé, invariant 11) ; la CI **ne remplace pas** le run local ;
      `P029` peut rester `BLOCKED` **avec** motif mesuré si le déploiement cible reste à trancher.

## Security & Governance

- [x] **Aucune valeur d'environnement** lue ni affichée (FR-014) — la sonde n'imprime que la
      **longueur** de `DATABASE_URL` (151), comme l'exige § 1.5 du guide des preuves ; la base de test
      est un conteneur local sans secret partagé.
- [x] Aucune garde existante affaiblie pour rendre une porte verte (FR-013, principe déjà encodé à
      `046`/FR-018 et `047`).
- [x] La base **live** n'est pas mutée sans **acte engagé** confirmé (FR-015) : la réconciliation des
      4 enregistrements manquants et de l'orphelin est annoncée, datée, et d'abord jouée sur la base
      vierge.
- [x] Le retrait de `deploy-pages.yml` est un acte sur un artefact **partagé** (CI) : il est écrit dans
      la spec **avant** d'être fait, avec son motif mesuré (FR-009), et reste réversible tant que rien
      n'est poussé.
- [x] **Aucun commit, aucun push** sans demande explicite (principe VII / arbitrage G12).

## Ready for Planning

- [x] Spec complète, mesurée, sans marqueur ouvert → `/speckit.plan` peut être lancé **après**
      inscription au REGISTRE (**P072**) et au CHANTIERS (**C-125**), règle d'admission FR-004.
