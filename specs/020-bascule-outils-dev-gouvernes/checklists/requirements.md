# Specification Quality Checklist: Bascule D5 — outils de développement réellement pilotés

**Purpose**: valider la complétude et la qualité de la spec **avant** `/speckit.plan`
**Created**: 2026-10-29
**Feature**: [spec.md](../spec.md)

## Content Quality

- [x] Pas de HOW imposé dans les FR — les exigences sont des garanties **observables** (toute commande résolue sur un outil enregistré, succès affirmé seulement sur `ok:true` relu, journal lu depuis la route, zéro octet avant décision humaine, contrat client jamais plus étroit que le serveur). Le découpage en modules/fichiers est renvoyé au § Architecture.
- [x] Centrée sur la valeur — un opérateur **pilote** réellement le noyau depuis le shell : exécution serveur vraie, trace persistée, et arbitrage humain sur l'écriture à risque. Ce n'est pas un ravalement d'écran : quatre des cinq outils de `#17` étaient hors de portée de l'interface (mesuré).
- [x] Lisible par un non-technicien — les histoires sont des parcours (« je tape une commande, le serveur l'exécute pour de vrai », « on me demande avant d'écrire », « le shell ne me raconte plus sept agents en ligne »).
- [x] Sections obligatoires présentes (Contexte mesuré, User Scenarios, Edge Cases, Requirements, Entités, Architecture, Success Criteria, Out of Scope, Assumptions).
- [x] Terrain **mesuré avant écriture** : registre réel (10 outils), sites d'appel effectifs (2), routes d'approbation existantes **sans client**, deux divergences de contrat client ↔ serveur localisées fichier + ligne.

## Requirement Completeness

- [x] Aucun marqueur `[NEEDS CLARIFICATION]` — les choix structurants sont **tranchés par mesure et par le mandat** : (a) pas de route nouvelle, la voie `missions → execute → read` + approbations existe et est `PROVEN-LIVE` ; (b) pas de migration, les trois tables vivent déjà ; (c) le repli navigateur est **conservé** et rendu opt-in (§2.1 du mandat : préserver l'existant, ne pas arracher) ; (d) Python gouverné reste `BLOCKED` faute d'outil serveur, jamais simulé.
- [x] FR testables — FR-001..FR-017 ont chacun une acceptance observable : invariant commande ↔ `buildDefaultRegistry()`, test de contrat de vocabulaire client/serveur, verdicts purs sur résultat persisté, assertions live « 0 octet écrit / exactement 1 / 0 après refus », `whoami` branché sur `GET /api/session`.
- [x] SC mesurables — 0 commande vers un outil absent, 0 écriture avant décision, exactement 1 après approbation, 0 après refus, 0 divergence de vocabulaire, 0 succès sans `ok:true`, 0 valeur codée en dur dans `whoami`/`neofetch`, résidu zéro.
- [x] SC agnostiques technologiquement — aucune table ni framework nommés dans les critères de succès.
- [x] Scénarios d'acceptation définis — US1 (3), US2 (3), US3 (4), US4 (3), US5 (3), US6 (3).
- [x] Cas limites identifiés — commande inconnue/vide, dépassement de borne de code, chemin hors périmètre, mission `awaiting_approval` relue, décision sur demande déjà prise/expirée/d'autrui, relance après refus, session expirée en cours de route, erreur technique d'outil.
- [x] Périmètre borné — **exclus** : multi-ligne au shell, Python gouverné, endpoint d'inventaire du registre, `git` (aucun outil `git.*`), orchestration multi-étapes, preuve navigateur capturée.
- [x] Dépendances et hypothèses identifiées — `buildDefaultRegistry()`, `executeMission` + garde #09, `getMissionHistory`, `DEMO_SCOPES`, routes `cockpit/missions/[id]{,/execute,/audit}` et `missions/[id]/approvals{,/decision}`, `sessionClient.readSessionState`, `runJs`/`runPython` (repli), `useKelyos` (garde anti-double-soumission).

## Feature Readiness

- [x] Chaque FR a un critère d'acceptation identifiable, câblable dans `tasks.md`.
- [x] Les parcours principaux sont couverts — taper une commande → exécution serveur → relire → voir le journal → approuver ou refuser une écriture → relancer.
- [x] Les résultats mesurables sont définis (Success Criteria).
- [x] Aucun détail d'implémentation ne fuit dans les FR.
- [x] **Honnêteté de statut** : la preuve navigateur est déclarée hors périmètre (`NON_PROVEN`) ; `#17` ne sera relevé dans le catalogue que sur les preuves **réellement** produites ; la limitation « outils navigateur non gouvernés » ne sera retirée que si le chemin gouverné est prouvé en vif.

## Notes

- Spec **prête pour `/speckit.plan`**. Les valeurs **mesurées** d'exécution seront consignées à la clôture (comme en 016/018/019), après preuve live et porte suite.
- Règle d'admission FR-004 : la feature est inscrite dans `specs/REGISTRE.md` (index **P055**) **avant** `/speckit.plan`.
