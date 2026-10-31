# Feature Specification : invariant de vérité des preuves du catalogue (récitation + garde automatique)

**Feature Branch**: `017-preuves-catalogue-invariant`
**Created**: 2026-10-29
**Status**: spécifiée, implémentée, gardée par test — voir `specs/REGISTRE.md` § P052
**Déclencheur**: le mandat de transformation (§10, §11.4) exige de « repérer les moteurs fantômes »
et d'interdire tout pourcentage subjectif. La mesure a été faite (outil
`scripts/audit-catalogue-evidence.ts`, chiffres dans `docs/kelyos-transformation/REGISTRE-MOTEURS-MESURE.md`).
Ce qui manquait, c'est la **garantie que ces chiffres ne se redégradent pas** : un inventaire vrai
un jour n'est pas un inventaire vrai pour toujours.

## Contexte et terrain mesuré (2026-10-29)

| Mesure | Valeur constatée |
|--------|------------------|
| Moteurs au catalogue | **29** (le « 28 » historique omet `integrity-engine`, seul moteur sans `legacyNumber`) |
| Entrées `evidence:` déclarées | **111** |
| …résolues par un **chemin exact** présent dans le dépôt | **63** |
| …citées par **nom seul** trouvé ailleurs (citation imprécise, ne prouve rien) | **15** |
| …**introuvables** (jetons de chemin sans contrepartie) | **23** |
| …**prose** non vérifiable par le système de fichiers | **10** |
| Moteurs `PROVEN-LIVE` | **16**, tous avec ≥1 preuve exacte |
| Moteur `PROVEN` (maturité) sans preuve exacte | **1** : `#28 api-integration-gateway` |
| `toolRefs` désignant un outil **inexistant du registre serveur** | **2** : `web_search`, `image_gen` (cités par `#4` et `#21`, alors qu'ils ne vivent que côté client dans `src/lib/runtime/tools.ts`) |
| Outils réellement servis par `buildDefaultRegistry()` | **10** (`project.analyze`, `system.info`, `test.sleep`, `code.execute`, `test.run`, `file.write`, `skill.load`, `doc.query`, `image.analyze`, `code.analyze`) |

**Constat** : il n'existait **aucun test** qui empêche une entrée `evidence:` de désigner un fichier
absent, ni un `toolRefs` de nommer un outil que le serveur ne sait pas exécuter. L'audit était donc
un instantané, pas une propriété du système.

## User Scenarios

### US1 — La preuve d'inventaire est vérifiable en permanence (P1)

1. **Given** une entrée `evidence:` qui cite un chemin du dépôt, **When** le garde d'invariant tourne,
   **Then** le chemin doit résoudre **exactement** (fichier, répertoire, glob soldé, route App Router,
   ou table présente dans un `.sql` committé).
2. **Given** une entrée qui ne cite qu'un **nom de fichier** (« `route.test.ts` »), **When** le garde tourne,
   **Then** elle est **rejetée** : une preuve doit être localisable, pas seulement reconnaissable.
3. **Given** une entrée qui désigne un artefact d'**un autre dépôt** (legacy ARIA, référence OS2),
   **When** le garde tourne, **Then** elle n'est admise **que** si elle porte le marqueur explicite
   `hors dépôt` et dit où elle se trouve.
4. **Given** une entrée qui n'est que de la **prose** (« `Phase 3 PROVEN` »), **When** le garde tourne,
   **Then** elle n'est pas une violation mais elle **ne compte pas** comme preuve.
5. **Given** un moteur déclaré `PROVEN`/`INTEGRATED`/`TESTED`, **When** le garde tourne,
   **Then** il doit avoir **au moins une** preuve exacte du dépôt.
6. **Given** un moteur déclaré `PROVEN-LIVE`, **When** le garde tourne, **Then** il doit citer
   **exactement** un artefact de preuve exécutable : `scripts/verify-*`, `e2e/*.spec.ts` ou
   `*.integration.test.ts`. Une preuve « live » non retrouvée dans le dépôt est une affirmation.

### US2 — Les outils promis existent là où ils sont promis (P1)

1. **Given** un moteur `executionMode: "server"`, **When** le garde tourne, **Then** chacun de ses
   `toolRefs` est une clé du **registre serveur** `buildDefaultRegistry()`.
2. **Given** un moteur `executionMode: "hybrid"` ou `"client"`, **When** le garde tourne, **Then**
   chacun de ses `toolRefs` existe soit dans le registre serveur, soit dans `TOOLS` du runtime client.
3. **Given** un `toolRefs` inventé (`web_search` sur un moteur serveur), **When** le garde tourne,
   **Then** l'invariant **échoue** et nomme le moteur, le référentiel attendu, l'outil fautif.

### US3 — Le chiffre du mandat s'obtient par une seule source de vérité (P2)

1. **Given** l'outil d'audit du catalogue, **When** il rend ses compteurs, **Then** il a utilisé le
   **même** résolveur que le test d'invariant (aucune logique de résolution dupliquée).
2. **Given** un contributeur qui modifie une preuve, **When** il lance `npm test`, **Then** il sait en
   **2 secondes** si l'inventaire reste vrai, sans relancer un audit manuel.

## Requirements

### Fonctionnelles

- **FR-001** — Le résolveur de preuves est un module **PUR** : ni `node:fs`, ni `process`, ni réseau.
  Il reçoit un index injecté (`{ files, dirs, sql }`). Contraignable par ADR-0001 et par la règle
  d'architecture « module PUR → couche fidèle → route gouvernée ».
- **FR-002** — Chaque entrée `evidence:` est classée en exactement un état : `exact`, `table`,
  `external`, `prose`, `imprecise`, `absent`. Les seuils de rejet sont explicites dans le code.
- **FR-003** — Invariant **I1** : nulle entrée ne peut être `imprecise` ni `absent` sans marqueur
  `hors dépôt`.
- **FR-004** — Invariant **I2** : `toolRefs` ⊆ registre serveur si `executionMode === "server"` ;
  ⊆ (serveur ∪ client) sinon.
- **FR-005** — Invariant **I3a** : `implementationStatus ∈ {TESTED, INTEGRATED, PROVEN}` ⇒ ≥ 1 entrée
  `exact` ou `table`.
- **FR-006** — Invariant **I3b** : `validationStatus ∈ {PROVEN-LIVE, E2E-PASSED}` ⇒ ≥ 1 entrée `exact`
  dont le chemin résolu est un artefact de preuve exécutable.
- **FR-007** — Le garde tourne dans la suite Vitest existante (aucune nouvelle intégration continue,
  aucun réseau, aucune base).
- **FR-008** — L'audit `scripts/audit-catalogue-evidence.ts` consomme le module partagé : **une seule**
  logique de résolution dans le dépôt, et les dénominateurs qu'il rend sont exactement ceux que le
  garde calcule.
  _Correction datée du 29/10, après mesure_ : la formulation initiale (« rend les mêmes dénominateurs
  qu'avant la refactorisation, 111 / 63 / 15 / 23 / 10 ») était **inatteignable par construction** —
  la méthode à six buckets classe `table` et `hors dépôt` là où l'outil à quatre buckets mettait
  `exact` et `introuvable`. L'exigence réelle, mesurée et tenue, est l'**unicité de la source** ; la
  comparaison avant/après se fait donc sous la méthode nouvelle (voir `checklists/requirements.md`
  § Notes : `HEAD` = 86/25/11/38/12, 55 violations → courant = 122/108+2/0/0/7/5, 0 violations).

### Non fonctionnelles

- **FR-009** — Aucune migration de base, aucun changement de comportement d'exécution : cette feature
  ne touche que le **discours d'inventaire** et son garde.
- **FR-010** — La récitation est **conservatrice** : une preuve est corrigée vers le fichier réel,
  jamais vers un statut gonflé. Un statut ne peut être **relevé** que s'il existait déjà la preuve
  exacte sous la main (et le dit).

## Critical Items / critères de succès

- `tsc --noEmit` ⇒ 0 erreur ; suite Vitest ⇒ 0 échec.
- Les invariants I1/I2/I3a/I3b sont **démontrés actifs** : le test échoue si l'on réintroduit
  volontairement une `evidence:` inexistant (cas de régression couvert par test).
- Dénominateurs de l'§11.4 reproductibles par une seule commande.
- Le compteur de moteurs « fantômes » devient une propriété testée, plus une opinion d'audit.

## Out of Scope

- Implémentation des moteurs `PLANNED`/`MISSING` (`#8`, `#15`, `#16`, `#18`, `#25`, `#27`) : ils
  restent déclarés tels quels. La récitation **abaisse** les sur-annonces, **n'invente** rien.
- Le système vocal (feature 024), l'ERP (feature 018), la Production (feature 019).
- `permissions: ["*"]` de `#12` et le nettoyage de l'ancien système : hors périmètre, noté dans
  `docs/kelyos-transformation/RISQUES-ET-BLOCAGES.md`.

## Assumptions

- Le dépôt legacy ARIA (port `:4101`, `/api/stt`, `/api/vision/*`, `server.ts`) **n'est pas** présent
  dans cet espace de travail : vérifié par recherche (`server.ts` : 0 occurrence). Ses artefacts
  sont donc marqués `hors dépôt`, non supprimés — l'information reste utile au lecteur du catalogue.
- La référence OS2 annoncée par le mandat (`C:\Users\Utilisateur\Downloads\OS2`) est absente :
  colonne « référence OS2 » = `NON_VÉRIFIABLE` (voir R-02).
