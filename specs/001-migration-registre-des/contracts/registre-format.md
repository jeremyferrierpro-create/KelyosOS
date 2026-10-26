# Contract: format du fichier `specs/REGISTRE.md`

**Feature**: 001-migration-registre-des | **Version du contrat**: 1.0.0
Ce contrat définit l'interface publique du registre (écrite par les agents/
opérateurs, lue par tous). Toute divergence est une violation de FR-001→009.

## Structure du fichier

```markdown
# Registre des phases — Kelyos
<!-- source de vérité : specs/REGISTRE.md ; gouvernance : .specify/memory/constitution.md v1.0.0 -->

## Index
| id | alias principaux | type | statut | feature |
|----|------------------|------|--------|---------|
| P001-… | PHASE_0_AUDIT | phase-doc | CONTRACT-PROVEN | — |
…

## Équivalences (FR-008)
| alias | → id registre | note |

## Entrées
### P0nn — Titre
| champ | valeur |
|-------|--------|
| Alias | … |
| Type | phase-doc / track / lot / feature-sdd |
| Statut | PROVEN / CONTRACT-PROVEN / BLOCKED / NOT_PROVEN |
| Sources | `chemin/ou/commit` (≥ 1) |
| Portes | tsc:… vitest:… playwright:… atomicité:… build:… |
| Feature | `specs/NNN-…` ou — |
| Notes | … |
```

## Règles normatives

1. **R1 (FR-001/009)** : chaque entrée = un H3 `### P<nnn> — <Titre>` ; `nnn`
   unique, croissant, jamais réutilisé ; l'index table est trié par id.
2. **R2 (FR-003)** : le champ `Statut` contient EXACTEMENT l'un des 4 statuts
   VII ; tout autre mot est rejeté (les nuances vont en `Notes`).
3. **R3 (FR-002)** : le champ `Sources` contient ≥ 1 jeton entre backticks
   résolvable par `git ls-files --error-unmatch <chemin>` (ou `git cat-file -e
   <commit>` pour un SHA).
4. **R4 (FR-005)** : `Statut: PROVEN` ⇒ ligne `Portes` avec au moins une case
   `oui` + preuve nommable (test, script, commit).
5. **R5 (FR-004)** : `Type: feature-sdd` ⇒ champ `Feature` pointant un dossier
   `specs/\d{3}-…` existant.
6. **R6 (FR-007)** : le fichier vit exclusivement à `specs/REGISTRE.md` ;
  aucun autre fichier ne fait autorité pour l'état d'avancement.
7. **R7 (FR-006)** : aucune ligne du registre ne dirige une ÉCRITURE vers
   `archive/conductor/` (citation en source = permis).
8. **R8** : aucun contenu interdit par le principe IV (secrets, données de
   session, chemins absolus machine).

## Vérification

Les 6 commandes du quickstart (§Vérification) implémentent R1–R8 ; elles
DOIVENT passer avant qu'un commit de registre soit qualifié de livré.
