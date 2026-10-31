# Specification Quality Checklist : invariant de vérité des preuves du catalogue

**Purpose**: valider la complétude et la qualité de la spec avant de la considérer close
**Created**: 2026-10-29
**Feature**: [spec.md](../spec.md)

## Content Quality

- [x] Pas de HOW imposé dans les FR — les exigences énoncent des garanties **observables** (une preuve
  se résout, un outil promis existe là où il est promis, un statut ne sur-anonce pas). Le choix du
  module pur + index injecté est renvoyé à la contrainte d'architecture déjà documentée (ADR-0001,
  « module PUR → couche fidèle → route gouvernée ») et non inventé ici.
- [x] Centrée sur la valeur — l'utilisateur de cette feature est **celui qui lit le dashboard** : il
  doit pouvoir croire ce que l'inventaire affirme, ou savoir précisément que ce n'est pas prouvé.
- [x] Lisible par un non-technicien — US1/US2/US3 sont écrits en situations (« une preuve qui ne se
  trouve pas sur disque n'est pas une preuve », « un outil que le serveur ne sait pas exécuter ne peut
  pas être promis par un moteur serveur »).
- [x] Sections obligatoires présentes (Contexte mesuré, User Scenarios, Requirements, Critical Items,
  Out of Scope, Assumptions).
- [x] Le **défaut réel** découvert par le garde est documenté avec sa cause (registre amputé par
  `require()` dans un `try/catch` muet) — consigné dans `tasks.md` Phase D et `specs/REGISTRE.md`
  § P052, pas dilué dans une note.

## Requirement Completeness

- [x] Aucun marqueur `[NEEDS CLARIFICATION]` — les deux ambiguïtés réelles ont été **tranchées** :
  (a) le legacy ARIA n'est pas dans cet espace de travail, donc ses artefacts sont marqués
  `hors dépôt` au lieu d'être supprimés ; (b) un nom de fichier seul ne peut **pas** compter comme
  preuve, même si le fichier existe ailleurs — décision explicite dans `resolveToken`.
- [x] FR testables — FR-002..FR-006 ⇒ `src/lib/catalogue/evidence-index.test.ts` (25 tests sur index
  synthétique) et `src/lib/catalogue/evidence.test.ts` (9 tests sur le dépôt réel) ; FR-001 ⇒ le module
  ne compile avec aucun import `node:fs`/`process` ; FR-007 ⇒ le garde tourne dans la suite Vitest
  existante, sans réseau ni base ; FR-008 ⇒ voir Notes.
- [x] SC mesurables — violations d'invariant **0** sur 29 moteurs ; dénominateurs reproductibles par
  `node node_modules/tsx/dist/cli.mjs scripts/audit-catalogue-evidence.ts`.
- [x] Scénarios d'acceptation définis — US1 (6), US2 (3), US3 (2).
- [x] Cas limites identifiés — prose annotée d'un taux (« 181 tests »), compteurs d'aspect « 4/4 »,
  paires « GET/POST », segments d'un caractère, chemins App Router `/api/x`, globs non soldés,
  accolades `{a,b}`, table déclarée dans un `.sql` sans fichier homonyme, artefact d'un autre dépôt.
- [x] Périmètre borné — **exclu** : construire les moteurs `PLANNED`/`MISSING`, la chaîne vocale,
  l'arbitrage D7, le branchement SMTP, toute migration de base.
- [x] Dépendances et hypothèses identifiées — `ENGINES`, `buildDefaultRegistry()`, `TOOLS` client,
  arborescence réelle du dépôt, absence du dépôt legacy et de la référence OS2.

## Feature Readiness

- [x] Chaque FR a un critère d'acceptation observable (test unitaire pur, garde sur le dépôt réel, ou
  sortie de la commande d'audit).
- [x] Les parcours principaux sont couverts — l'invariant **rougit** si on réintroduit une `evidence:`
  fantôme ou un `toolRefs` hors registre (deux cas de régression écrits comme tests, donc la
  propriété est démontrée active et non dormante).
- [x] Les résultats mesurables sont atteints (voir Notes).
- [x] Aucun détail d'implémentation ne fuit dans les FR qui contraindrait un futur refactorage.
- [x] L'**honnêteté de statut** est respectée dans les deux sens : des sur-annonces ont été **abaissées**
  (`#28`, `#20`, `#15`, `#16`, `#12`) et des sous-annonces **relevées** uniquement là où la preuve
  exacte préexistait (`#13`, `#25`) — FR-010 appliqué, pas décoratif.

## Notes (exécution mesurée, 2026-10-29)

- **Avant** (instantané de référence, spec § Contexte) : 29 moteurs, **111** preuves → 63 exactes,
  15 imprécises, 23 introuvables, 10 prose.
- **FR-008 vérifiée par mesure, pas par déclaration** : le catalogue **tel que commité** (`HEAD`,
  antérieur à la fois à la récitation et aux corrections de preuves des features 013..016), résolu
  par le **même** module que le garde, rend **86** preuves déclarées → **25** exactes, **11**
  imprécises, **38** introuvables, **12** prose, **0** marqueur externe ; **4** moteurs COMPLETE,
  **8** PARTIELLE, **17** sans preuve exacte ; **55** violations d'invariant. Le catalogue courant
  rend, sous cette unique méthode : **0** violation. L'avant/après est donc **comparable** (une seule
  méthode de résolution), et la sonde qui produisait l'ancien chiffre de **111** preuves n'est plus
  la référence. Journal de mesure conservé : `test-results/g1-head-vs-current.txt`.
- **Instantané d'origine (livrable C, outil pré-récitation à quatre buckets)** : **111** preuves →
  63 exactes, 15 imprécises, 23 introuvables, 10 prose. Ces chiffres ne sont **pas** additionnables
  avec les précédents : la méthode à six buckets déplace `table` et `hors dépôt` hors des deux
  buckets d'origine, et le fichier mesuré avait entre-temps reçu les preuves réelles de 014..016.
- **Après récitation** : **122** preuves déclarées → **108** exactes + **2** tables de schéma,
  **0** imprécise, **0** introuvable, **7** prose, **5** marquées `hors dépôt` ; **25** moteurs
  COMPLETE, **0** PARTIELLE, **4** sans preuve exacte (`#8`, `#15`, `#16`, `#18`), tous `PLANNED` —
  donc **aucune** affirmation de maturité sans preuve. Violations d'invariant : **0** (45 au premier
  passage, utilisées comme liste de travail).
- **Types** : `tsc --noEmit` ⇒ **EXIT 0**. **Tests** : suite Vitest **1243 passés / 22 ignorés /
  0 échec** sur **103 fichiers** (socle 1209 / 101 fichiers, +34 tests, +2 fichiers, 0 régression).
- **Défaut réel consigné** : `buildDefaultRegistry()` ne livrait que **3 outils sur 10** sous ESM ;
  corrigé par imports statiques et **démontré** par l'invariant I2 (qui avait nommément fait rougir
  `#11 vision-engine → image.analyze absent`).
- **Sonde de cohérence non résolue, assumée** : `#20 cloud-llm-gateway` est `SCAFFOLDED` alors qu'une
  preuve exacte existe (`src/app/api/chat/route.ts`). Ce n'est pas une sur-annonce : la preuve est
  citée précisément comme « seul conducteur cloud réellement présent », et `SCAFFOLDED` dit l'absence
  de passerelle unifiée (routing multi-fournisseurs, réservation, budget, fallback = 0 occurrence).
  Laisser le statut **sous**-annoncé avec sa raison écrite vaut mieux que le gonfler pour satisfaire
  une sonde.
- **Aucune migration, aucun changement de comportement d'exécution, aucune relaxation de sécurité.**
- **Reste NON_PROVEN** : rien dans cette feature — elle ne promet pas de capacité produit, elle rend
  vérifiable ce qui était déjà promis. **AUCUN commit/push.**
