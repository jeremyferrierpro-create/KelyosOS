# Specification Quality Checklist: 047 · D-FK-01 — trois FK `ON DELETE SET NULL` composites cassent une suppression promise

**Purpose**: Valider la complétude et la qualité de la spec **avant** `/speckit.plan`
**Created**: 2026-11-02
**Feature**: [spec.md](../spec.md)

## Content Quality

- [x] Pas de détail d'implétement déguisé en exigence — les noms de contraintes, les lignes de
      migration (`0019` L84–85, `0018` L83–84, `0025` L393–394) et le mécanisme `23502` sont les
      **preuves mesurées** de la sonde lecture seule `scripts/probe-fk-setnull.mjs` ; le choix du
      numéro de migration, des fichiers de test et de l'ordre `DROP`/`ADD` reste une décision de
      `/speckit.plan`.
- [x] Centré sur la valeur pour l'opérateur : US‑0 supprimer un artefact, US‑1 supprimer un devis,
      US‑2 l'isolation tenant survit à la nullification, US‑3 la preuve est **rejouable**, US‑4 le
      fossé ne se rouvre pas.
- [x] Écrit pour un lecteur non technique : chaque exigence est un **observable** (« la suppression
      réussit », « la ligne fille existe encore », « son `tenant_id` est identique »).
- [x] Sections obligatoires complétées : état des lieux mesuré, promesses contredites, User
      Stories, Scope, Effet sur l'interface (invariant 11), FR‑001…FR‑014, SC‑001…SC‑005,
      Décisions D‑1…D‑7, Done When, Environnement de preuve.

## Requirement Completeness

- [x] **Aucun** marqueur `[NEEDS CLARIFICATION]` (compté par `grep -c` sur le fichier : **0**).
      Les points qui en auraient demandé un sont **tranchés avec recommandation** :
      **D‑1** forme qualifiée et non `RESTRICT`/`CASCADE` (précédent **prouvé** `0020`/`0021`),
      **D‑3** tenant éphémère plutôt qu'une suppression dans l'atelier de démo,
      **D‑6** garde **double** (test sur fichiers **et** sonde live),
      **D‑4** les FK mono-colonnes ne sont **pas** touchées — la sonde le démontre, elle ne le
      décrète pas.
- [x] Chaque exigence est **vérifiable** par une commande ou une relecture en base : FR‑005 impose
      `pg_get_constraintdef`, pas `grep` sur un `.sql` ; FR‑013 impose commande + code de sortie.
- [x] Périmètre **borné par mesure** : **3** contraintes en défaut sur **21** lues `SET NULL`/
      `SET DEFAULT`, sur **93** FK relues — et **1** contrainte (`erp_document_attachments_artifact_fk`)
      que le registre ne connaissait **pas** (`D-FK-01` en nommait deux, la relecture intégrale en
      trouve trois).
- [x] Limites **assumées et écrites** : aucune colonne, aucune donnée, aucun écran (motivé,
      invariant 11) ; les **18** FK correctes ne sont vérifiées que **structurellement** ;
      la radiation de `D-FK-01` **ne prétend pas** le comportemental ailleurs.

## Security & Governance

- [x] **Aucune valeur d'environnement** lue ni affichée (FR‑012) — la sonde n'imprime que la
      **longueur** de `DATABASE_URL` (151), comme le veut § 1.5 du guide des preuves.
- [x] La correction **ne touche à aucune garde** existante pour se rendre verte (FR‑014, principe
      déjà encodé à `046`/FR‑018).
- [x] Migration **additive de contrainte** : aucune colonne ajoutée/retirée, aucune ligne réécrite
      (principe VI — additif) ; `erp_documents` conserve son gel à l'émission (invariant 6) ;
      l'isolation tenant reste la première clause de toute lecture (invariant 5) — c'est même
      l'objet de FR‑004.
- [x] **Aucun commit, aucun push** sans demande explicite (principe VII).

## Ready for Planning

- [x] Spec complète, mesurée, sans marqueur ouvert → `/speckit.plan` peut être lancé **après**
      inscription au REGISTRE (**P071**, règle d'admission FR‑004).
