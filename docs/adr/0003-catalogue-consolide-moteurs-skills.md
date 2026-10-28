# ADR 0003 — Catalogue consolidé : 28 moteurs historiques, candidats 29–60, skills gouvernés

**Status:** Accepted (27/10/2026 — mission de consolidation du catalogue, LOT 21)

## Contexte

La trajectoire KelyOS doit intégrer des spécialisations métier (« moteurs » 29–60 :
requirements, design, dev, QA, SEO, etc.), des skills présents dans `.qoder/`/`.agent/`,
et rendre les capacités réellement utilisables depuis le cockpit. L'audit préalable
(`docs/PLAN-ET-REGISTRE-MOTEURS-KELYOS.md` §2/§5) établit que le catalogue runtime
(`src/lib/catalogue/engines.ts`) contient exactement les 28 moteurs historiques
(`legacyNumber` 1–28) et que `src/lib/catalogue/skills.ts` inventarie exactement les
37 skills présents sur disque (vérifié : `.qoder/skills` ≡ `.agent/skills`, mêmes
37 répertoires ; `scripts/verify-skill-inventory.mjs`).

Risque : créer 32 « moteurs » fictifs `PLANNED` dans le runtime, entretenir deux
catalogues contradictoires, et déclarer opérationnelles des capacités jamais utilisées
depuis l'UI.

## Décisions

### D-CAT-1 — Le catalogue runtime reste strictement les 28 moteurs historiques

Aucune ligne 29–60 n'est ajoutée à `engines.ts` : le type `EngineEntry` décrit des
moteurs **implémentables et testables** (contrats E/S, `toolRefs`, dépendances,
statuts de preuve) ; y inscrire des candidats non spécifiés serait documenter une
aspiration comme si c'était un contrat. La matrice de non-duplication des 32
candidats vit dans `docs/PLAN-ET-REGISTRE-MOTEURS-KELYOS.md` §6 avec pour chacun un
seul statut : **CAPACITÉ** d'un moteur existant, **SKILL**, **SERVICE PARTAGÉ**,
**FONCTION FRONTEND** (flux appelant plusieurs moteurs), ou **MOTEUR AUTONOME CANDIDAT**
(bloqué par une décision non tranchée D6/D7 ou une dépendance externe).
Aucun candidat retenu comme moteur autonome à ce jour ; le seul candidat
raisonnablement autonome (**55 Skill Management Engine**) est en réalité une
**compilation de services existants** du catalogue (`SKILLS`, `validateSkillLoad`,
`/api/runtime/catalogue/skills`) amputée de la journalisation d'utilisation — il sera
traité comme capacité de #12/#24, pas comme moteur.

### D-CAT-2 — Les skills sont des ressources de développement non fiables, jamais des modules d'exécution

Vérifié dans le dépôt : un skill = dossier + `SKILL.md` (markdown + frontmatter),
éventuellement `scripts/` que l'inventaire **s'interdit d'exécuter**
(`skills.ts` ligne 8, `verify-skill-inventory.mjs`). Le modèle gouverné existant est
conservé et borne les 9 étapes demandées :

1. découverte → `scripts/verify-skill-inventory.mjs` (disque = catalogue, échec sinon) ;
2. structure/métadonnées → `SkillEntry.integrity` (`VALID` exige `SKILL.md` lisible) ;
3. résolution moteur↔skill → `crossref.ts` (`skillsForEngine`, symétrie entretenue) ;
4. chargement contrôlé → `execution.ts::validateSkillLoad` (existence + intégrité +
   relation catalogue, **moindre privilège** : non référencé = refus) ;
5–6. prérequis/permissions/gouvernance → le **skill ne donne aucun droit** : toute
   action passe par `catalogue-bridge::validateToolExecution` puis le kernel
   (auth/tenant/scope/SocGuard) ;
7. journalisation d'utilisation → **NON IMPLÉMENTÉE** (aucun journal `skill_used` ;
   le mécanisme visé est le journal d'étapes du kernel, #24) — déclarée `NOT_PROVEN`,
   à livrer dans une phase ultérieure ;
8. retour de résultat → hors périmètre du loader (le loader **ne charge pas le
   contenu**, c'est le rôle du caller agent) ;
9. skills absents/incompatibles/invalides → erreurs explicites de `validateSkillLoad`.

Adaptateur nécessaire pour l'exécution à la demande d'un skill par un moteur : le
chargeur runtime (étape 7 + injection du `SKILL.md` comme contexte, jamais comme
droits) reste à spécifier — **aucune conversion ni exposition automatique** de
`.qoder/` au runtime n'est faite.

### D-CAT-3 — Critères d'intégration frontend (10 points) appliqués comme contrat d'audit

La checklist des 10 critères (entrée utilisateur → API contractée → autorité
gouvernée → identité/tenant/scope → états → erreurs/annulation/incertitude →
résultats réels → persistance → tests proportionnés → pas de données sensibles) est
encodée dans `docs/PLAN-ET-REGISTRE-MOTEURS-KELYOS.md` §7 et **évaluée sur les
capacités réellement branchées** (voie orchestrée `Agents.tsx`/`Dashboard.tsx` :
conforme, preuves e2e LOT 19/20). Enseignement vérifié : `/api/runtime/engines` et
`/api/runtime/catalogue` (skills) sont **sans consommateur UI** — les capacités
catalogue/inventaire ne sont donc pas « intégrées » au sens frontend, statuts
`CONTRACT-PROVEN` côté API, `MISSING` côté parcours utilisateur.

### D-CAT-4 — Phasage : une phase = un moteur historique ; pas de phases 29–60

La nomenclature `PHASE MOTEUR NN` (NN = `legacyNumber` 1–28) est conservée (§5).
Les capacités spécialisées ne créent **pas** de phase propre : elles deviennent du
travail **dans** la phase du moteur hôte (ex. « génération de spec » dans 03/25,
« gate écriture » dans 09). Les phases 29–60 ne seront ouvertes comme features Spec
Kit que si un candidat devient moteur autonome sur décision documentée du décideur.

## Conséquences

- Un seul catalogue, sans doublon : `engines.ts` (runtime) + matrice documentaire (§6).
- Les statuts de preuve restent honnêtes : la présence d'un fichier, le vert d'un
  test unitaire et l'intégration utilisable demeurent trois affirmations distinctes.
- Coûts connus : la journalisation skills (étape 7) et les vues cockpit du catalogue
  restent dues ; elles sont consignées comme travaux explicites (phases 24 puis
  12/21), pas comme des lacunes silencieuses.
- Réversibilité : si le décideur tranche D6/D7 et exige un moteur 29–60 autonome,
  l'ajout d'une entrée `EngineEntry` avec `legacyNumber: null` est le chemin prévu
  (le type le permet déjà) — sans renumérotation des 28.

## Addendum — 27/10/2026 : exercice de la clause de réversibilité (moteur d'intégrité)

**Status:** Accepted (amende D-CAT-1 sans la contredire)

Le décideur a demandé que le **KelyOS Integrity Engine** (moteur de vérification
réelle du runtime, écran de démarrage + dashboard) apparaisse « avec les autres
moteurs du catalogue ». Conformément à la clause de réversibilité ci-dessus, une
entrée `EngineEntry` a été ajoutée : `id: "integrity-engine"`, `legacyNumber: null`,
`implementationStatus: PROVEN`, `validationStatus: PROVEN-LIVE` (prouvé par
`e2e/ux-startup-boot.spec.ts` sur serveur réel et tests purs `src/lib/boot/*`).

Ce que cela **ne change pas** (esprit de D-CAT-1 préservé) :

- Les 28 moteurs historiques gardent leurs identifiants et `legacyNumber` 1–28,
  **sans renumérotation** ; le nombre d'entrées `legacyNumber` non-null reste 28.
- **Aucun candidat 29–60 fantasmé** n'est inscrit : l'unique ajout est un moteur
  réellement implémenté et prouvé en direct, ce que la clause autorise explicitement.
- Les tests gouvernés passent de « strictement 28 » à « 28 historiques + 1 moteur
  d'intégrité prouvé = 29 », et vérifient que la seule entrée `legacyNumber:null`
  est bien `integrity-engine` (pas une porte ouverte aux candidats non spécifiés).

