# Audit AIDF v0.1.0 — rapport de preuve

Date/heure : 2026-10-31 14:48:13 +01:00
Racine du dépôt auditée : C:/Users/jerem/Desktop/vibecoding
Dépôt réel observé : C:/Users/jerem/Desktop/vibecoding/aidf
Version déclarée : 0.1.0
Version identifiée dans le code : 0.1.0 (package.json, CLI help, manifest)
Commit de référence : non disponible (pas de dépôt Git actif dans le workspace)
Environnement : Windows 10.0.26200, Node.js v24.21.0, npm 11.19.0
Gestionnaire de paquets : npm (via npm.cmd)
Périmètre accessible : répertoire local du projet AIDF et ses fichiers managés, sans accès réseau ni secrets
Limites initiales : pas de dépôt Git, pas de branche, pas de commit; aucune installation extérieure ni modification du code source; les vérifications runtime Qoder sont volontairement non prouvées sans intervention humaine dans l’IDE

## 1) Fiche d’identité

- Projet principal : [aidf/package.json](../../aidf/package.json)
- Entrée CLI : [aidf/bin/aidf.mjs](../../aidf/bin/aidf.mjs)
- Commandes enregistrées : [aidf/src/cli.mjs](../../aidf/src/cli.mjs)
- Rapports d’état : [aidf/README.md](../../aidf/README.md)
- Workflows : [aidf/assets/workflows/phases.yaml](../../aidf/assets/workflows/phases.yaml) et [aidf/assets/workflows/gates.yaml](../../aidf/assets/workflows/gates.yaml)

## 2) Vérification des promesses haut niveau

| Promesse | Preuve | Résultat | Statut |
|---|---|---|---|
| Version 0.1.0 | [aidf/package.json](../../aidf/package.json), [aidf/src/cli.mjs](../../aidf/src/cli.mjs) | `AIDF 0.1.0` affiché par le CLI | PROVEN |
| 16 commandes CLI | [aidf/src/cli.mjs](../../aidf/src/cli.mjs) | registre `COMMANDS` expose 16 commandes métier + `version`/`help` | PROVEN |
| 8 phases | [aidf/assets/workflows/phases.yaml](../../aidf/assets/workflows/phases.yaml) | 8 blocs `id:` au niveau racine | PROVEN |
| 16 gates | [aidf/assets/workflows/gates.yaml](../../aidf/assets/workflows/gates.yaml) | 16 gates de phase (`^  - id:`) | PROVEN |
| zéro dépendance runtime | [aidf/package.json](../../aidf/package.json) | `dependencies` absent, `type: module`, runtime uniquement Node | PROVEN |
| Node.js ≥ 20.11 | [aidf/package.json](../../aidf/package.json) | `engines.node = >=20.11.0` | PROVEN |
| Tests exécutés | [aidf/tests](../../aidf/tests) | `node --test "tests/*.test.mjs"` passe à 44/44 | PROVEN |
| Activation Qoder runtime | [aidf/QODER.md](../../aidf/QODER.md) | nécessite une action humaine dans l’IDE ; `doctor` garde un statut `NOT_PROVEN` sans preuve | PROVEN |
| 131–135 fichiers installés | [aidf/README.md](../../aidf/README.md) | le README documente une plage, mais les tests n’assertent qu’un minimum >100 et la valeur exacte dépend du projet cible/hook | PARTIALLY_PROVEN |

## 3) Évaluation documentaire / code

### 3.1 Coherence sur les éléments majoritaires

- La documentation et le code sont cohérents sur la présence de 8 phases et de 16 gates. Les fichiers [aidf/assets/workflows/phases.yaml](../../aidf/assets/workflows/phases.yaml) et [aidf/assets/workflows/gates.yaml](../../aidf/assets/workflows/gates.yaml) définissent bien cette structure et le runtime l’exploite via [aidf/src/core/workflow.mjs](../../aidf/src/core/workflow.mjs).
- La commande `aidf help` correspond réellement à la liste promue par le README et au registre des commandes dans [aidf/src/cli.mjs](../../aidf/src/cli.mjs). Validation: commande exécutée avec succès.
- Les tests présents dans [aidf/tests](../../aidf/tests) sont réels, non seulement déclaratifs. Ils couvrent l’installation, la restauration, l’intégrité du manifest, les checks de workflow et la sécurité de chemin.
- La frontière entre “contrat filesystem” et “activation IDE” est explicitement documentée dans [aidf/QODER.md](../../aidf/QODER.md): l’outil peut installer la configuration, mais la preuve d’activation Qoder dépend d’un réglage UI humain. C’est une limite honnête, pas un faux succès.

### 3.2 Écarts notables

- Le README affirme des “43/43 tests” et “E2E en situation réelle” ; la vérification locale exécute 44 tests Node et les passe tous. Le chiffre 43/43 est donc documenté comme un ancien compte, noté comme historique. Ce n’est pas l’état actuel de la source vérifiée.
- La plage “131–135 fichiers installés” n’est pas prouvée comme un nombre fixe dans le code actuel. Les tests vérifient uniquement un seuil >100, et le manifest de l’environnement de démonstration est plus grand, ce qui suggère une valeur dépendante du contexte d’installation. Statut: PARTIALLY_PROVEN.
- Le support “Spec Kit” et les hooks Qoder sont installés et testés au niveau filesystem, mais leur activation effective dans l’IDE n’est pas prouvée sans action humaine. La documentation le dit explicitement; c’est une volonté de rigueur.

## 4) Audit architectural

### 4.1 Structure et responsabilités

Le design est lisible et séparé :

- CLI et dispatcher : [aidf/src/cli.mjs](../../aidf/src/cli.mjs)
- Core workflow et checks : [aidf/src/core/workflow.mjs](../../aidf/src/core/workflow.mjs)
- Configuration : [aidf/src/core/config.mjs](../../aidf/src/core/config.mjs)
- Installation / manifest / safety : [aidf/src/core/installer.mjs](../../aidf/src/core/installer.mjs), [aidf/src/core/manifest.mjs](../../aidf/src/core/manifest.mjs), [aidf/src/util/fsx.mjs](../../aidf/src/util/fsx.mjs)
- Adaptateurs : [aidf/src/core/adapters](../../aidf/src/core/adapters)
- Régistry skills : [aidf/src/core/skills.mjs](../../aidf/src/core/skills.mjs)

La séparation est globalement saine. La présence d’une base de “framework” autocontenu, d’une installation dans le projet cible, d’un manifest de fichiers et d’un state/workflow est cohérente avec l’objectif de gouvernance.

### 4.2 Résolution du projet cible

L’architecture est conçue pour fonctionner dans un projet cible distinct du framework source. Cette séparation est explicitement mentionnée dans le README et confirmée dans les tests. La logique de détection de projet, de résolution de manifest et de confinement aux chemins autorisés est testée, notamment par les assertions sur les chemins absolus, les traversées et les fichiers réservés dans [aidf/tests/paths.test.mjs](../../aidf/tests/paths.test.mjs). Cela est PROVEN.

### 4.3 État et cohérence

Le framework fait preuve d’idempotence et de sécurité de réécriture :

- test “creates a file, records its hash, and is idempotent”
- test “never overwrites an unmanaged file”
- test “detects local edits to managed files and preserves them”
- test “malformed managed block is refused”

Cette discipline est cohérente avec l’objectif de “ne pas écraser” et avec le statut de preuve exigé.

## 5) Audit sécurité approfondi

### 5.1 Sécrets et périmètre

Le principe de sécurité est inscrit dans le code et confirmé par les tests :

- [aidf/QODER.md](../../aidf/QODER.md) interdit le contenu, l’analyse et l’affichage des secrets ; uniquement les chemins/nom de fichiers sont exposés.
- [aidf/tests/cli.test.mjs](../../aidf/tests/cli.test.mjs) vérifie qu’un `.env` est détecté comme fichier secret, tandis que son contenu est jamais imprimé dans la sortie.
- Les commandes de sécurité/exécution sont nécessairement opt-in via `--allow-exec` ou la configuration du projet. Le runtime refuse explicitement les opérateurs shell dans [aidf/src/core/workflow.mjs](../../aidf/src/core/workflow.mjs).

### 5.2 Risque réel

Le niveau de sécurité perçu est bon pour un cadre de gouvernance local. Les risques majeurs ne sont pas des vulnérabilités de code de production, mais des limites de confiance et de preuve :

- tout le bénéfice dépend de l’usage correct de l’IDE (Qoder) et des étapes humaines de validation ;
- le système ne prétend pas faire ce qu’il ne peut pas vérifier ;
- le manifest et le filesystem protègent contre les écrasements, mais ne remplacent pas un contrôle de qualité par un humain.

## 6) Verdict global

Statut général : PROVEN pour les mécanismes de gouvernance, des tests effectifs, de la sécurité de base et de la séparations architecture / workflow.

Points forts :
- vive rigueur de preuve ;
- tests réels et exécutés ;
- refus explicite des chemins dangereux et des secrets ;
- séparation claire entre fichiers gérés et fichiers propriétaires ;
- workflow par gates avec états explicites.

Points de vigilance :
- nombre exact de fichiers installés non fixé ni logiquement “fixe” selon contexte ;
- activation Qoder runtime non automatisable, preuve humaine obligatoire ;
- dépendance du succès au respect des étapes humaines et au fait que l’IDE charge bien les règles/skills.

Conclusion : le projet AIDF v0.1.0 a une base technique cohérente, bien testée et honnête sur ses limites. Il ne prétend pas remplacer l’IDE ni garantir un comportement non vérifié; il se présente comme un framework de gouvernance et de preuve, ce qui est cohérent avec le code exécuté et les tests passés.
