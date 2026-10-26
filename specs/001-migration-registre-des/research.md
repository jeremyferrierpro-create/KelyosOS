# Phase 0 Research — Registre de phases SDD

**Feature**: 001-migration-registre-des | **Date**: 2026-10-26
Aucun NEEDS CLARIFICATION n'a survécu à la spec ; ce document consolide les
décisions D1–D6 requises par le plan.

## D1 — Emplacement canonique du registre

- **Decision**: `specs/REGISTRE.md` (fichier unique à la racine de `specs/`).
- **Rationale**: le registre indexe les features `specs/NNN-*` et reste dans
  l'espace Spec Kit (FR-007) ; un seul fichier = SC-001 « trouver l'état du
  projet dans plus d'un fichier » ; versionné avec le dépôt.
- **Alternatives considerées**: `.specify/memory/registre.md` (rejouté : la
  mémoire Spec Kit est réservée aux principes/amendements de constitution) ;
  racine `REGISTRE.md` (rejouté : viole FR-007 « jamais à la racine hors
  système ») ; table Neon (rejouté : migration DB pour de la documentation =
  complexité non justifiée, principe VI « plus simple d'abord »).

## D2 — Identifiants stables et numbering

- **Decision**: identifiant d'entrée = `P<nnn>-<slug>` séquentiel **propre au
  registre** (P001…), indépendant des noms historiques ; jamais de
  renumérotation (FR-009). Les alias historiques (PHASE_4F, LOT 13,
  track-id Conductor) sont des champs d'alias, pas des identifiants.
- **Rationale**: trois systèmes de nommage coexistent ; l'unicité du registre
  exige une clé neutre et stable.
- **Alternatives**: utiliser « LOT 16 » comme clé (rejouté : le futur ne sera
  plus en LOT) ; timestamp (rejouté : illisible pour un index humain).

## D3 — Format d'entrée

- **Decision**: une section Markdown par entrée (H3 = `P0nn — Titre`) +
  table d'attributs (alias, type, statut, sources, portes, feature Spec Kit
  liée). Pas de YAML libre : les 6 commandes de vérification du contrat
  (contracts/registre-format.md) sont des `Select-String`/`git ls-files`.
- **Rationale**: lisible sans outil, diff-friendly, vérifiable par grep —
  aucune dépendance nouvelle (principe VI).
- **Alternatives**: YAML front-matter + validateur npm (rejeté : dépendance
  non démontrée) ; JSON (rejeté : invitable à la lecture humaine demandée).

## D4 — Politique d'import des statuts (échelle VII uniquement)

- **Decision**:
  - LOT 7→16 : **PROVEN** — preuves exécutables nommées : 355 tests vitest
    (22 fichiers dont `step-journal-lot16.test.ts`, `reliability.test.ts`),
    20 E2E Playwright, `race-atomicity.mjs` 7/7, `journal-crash-recovery.mjs`
    10/10, `next build` EXIT 0 ; commits `ba77600`/`675d1c8` comme artefacts
    de livraison.
  - Phases documentées 0→4M avec document de phase présent : **CONTRACT-PROVEN**
    (le document atteste le contrat de livraison, pas une exécution revécue ici).
  - Track Conductor `rag-dwwm-pgvector` : case non cochée dans la track
    archivée, MAIS code et commit `c5aef28 feat(dwwm)` + scanner présents →
    **CONTRACT-PROVEN** avec note de divergence (la track dit « ouvert », le
    dépôt dit « livré ») ; pas de PROVEN tant que la divergence n'est pas
    relue.
  - Toute unité sans artefact trouvables : **NOT_PROVEN** — jamais inventée.
- **Rationale**: FR-003 impose l'échelle VII ; le conservatisme protège la
  crédibilité du registre.
- **Alternatives**: tout marquer PROVEN par confiance de session (rejeté :
  viol VII) ; tout marquer NOT_PROVEN sauf tests du HEAD (rejeté : efface des
  preuves nominatives disponibles).

## D5 — Table d'équivalence PHASE ↔ LOT ↔ Track

- **Decision**: le registre porte une table de mapping explicite (FR-008)
  reposant sur les alias documentés : les 16 docs `KELYOS_PHASE_*` (0, 1, 2,
  3, 4, 4F–4M + audits/décisions) couvrent l'ère « phases » ; les LOT 7–16
  (sessions, specs collées) couvrent l'ère « lots » ; les 3 tracks Conductor
  (2026-10-23) couvrent la charnière. Le recouvrement exact phase↔LOT est
  établi entrée par entrée au backfill ; un alias partagé (ex. persistance
  Neon) les relie sans fusionner les lignes.
- **Rationale**: l'histoire n'a pas été écrite sous un seul régime ; une
  fusion destructive violerait FR-003 (perte de source).
- **Alternatives**: renumérotation unique 0→17 rétroactive (rejeté : invente
  une histoire ; FR-008 demande une equivalence, pas une uniformisation).

## D6 — Outillage de validation

- **Decision**: validation = commandes du contrat (quickstart) : intégrité
  des liens (`git ls-files` sur chaque source citée), unicité des identifiants
  (tri/dup grep), statut dans l'échelle VII, présence d'≥1 source par entrée,
  pointeurs AGENTS.md, case « 0 invitation à spécifier ailleurs ». Automatisation
  future éventuelle en `scripts/check-registre.mjs` = tâche optionnelle des
  tasks, pas du plan.
- **Rationale**: le contrat doit être vérifiable sans nouvelle dépendance ;
  un script optionnel viendra seulement si le grep manuel échoue à l'usage.
- **Alternatives**: validateur immédiat en Node (rejeté pour le périmètre MVP :
  YAGNI, principe VI Simplicité).

**Sortie Phase 0** : toutes les inconnues du Technical Context sont résolues ;
aucun marqueur NEEDS CLARIFICATION résiduel.
