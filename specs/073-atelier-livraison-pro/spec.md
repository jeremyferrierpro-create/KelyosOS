# 073 — Atelier : livraison professionnelle complète

**Statut** : ADMISE le 20/11/2026 — **DÉCOMPOSÉE le 29/11/2026** en 5
sous-chantiers admis séparément (décision propriétaire) :
**079** moteur doc (FR-001/002/003/011), **080** design system
(FR-005/009), **081** code multi-étapes (FR-004), **082** preview +
livraison (FR-006/007), **083** devis→ERP (FR-008). Cette spec reste
le document de référence des exigences globales ; les FR/SC sont
répartis dans les sous-specs.
l'atelier (specs/069) : « le projet livré n'était pas complet —
quelques fichiers de code, le design oublié ; avant le ZIP il faut
pouvoir tester le projet dans un navigateur embarqué ; le CDC doit
faire 50-100 pages A4 et regrouper les 11 documents obligatoires ;
la partie financière doit être reprise dans l'ERP ; installer et
adapter ui-ux-pro-max-skill ; ajouter des moteurs spécialisés par
étape du pipeline ».

## Contexte mesuré (audit du 20/11)

- Pipeline `specify → plan → tasks → generate → verify → deliver`
  (`pipeline-steps.ts`) — machine à états PROVEN, transitions
  atomiques, reprise humaine.
- `docs.ts` produit **11 documents** : cdc, spec, planning,
  architecture, devis, tasks, mcd-mld, schema-sql, mentions-legales,
  README, verification — chacun par **un seul appel LLM**
  (`callConverse`, `numPredict: 4096`, `MAX_DOC_CHARS` borné). Le CDC
  est donc un document court — **pas** 50-100 pages.
- `generate.ts` + `scaffold.ts` émettent scaffold Next.js+Tailwind
  + fichiers — mais le **design est quasi absent** : `brief.style`
  et `brief.colors` (2 chaînes) alimentent `globals.css` ; aucun
  système de design, aucune maquette exploitée, aucun asset.
- `deliver.ts`/`zip.ts` = packaging ZIP ; `pdf.ts` = gabarit PDF
  A4 existant (réutilisable) ; **aucune preview navigateur** du
  projet généré avant livraison.
- `maquettes/` (specs/032) sait générer du TSX + jetons Tailwind
  depuis les variables `globals.css` — capacité existante non
  exploitée par le pipeline `generate`.
- `diagrams/` sait parser/rendre Mermaid — non exploité non plus.
- ERP (`src/lib/erp`, `/api/erp/*`) : documents, finance,
  installments, payments — **aucun lien** entre le devis CDC et
  une écriture ERP aujourd'hui.
- `ui-ux-pro-max-skill` (ressource externe, Python + CSV BM25 :
  styles, palettes, typo, UX, icons, stacks, GSAP) — non installée.
- Chaque document est généré **isolément** : aucun découpage en
  sous-prompts, aucun moteur métier spécialisé, aucun catalogue
  de skills exploité.

## Exigences

### A — Moteurs spécialisés par étape

- **FR-001 — Moteur de documentation** : les documents ne sont plus
  un appel unique. Un moteur dédié par famille documentaire :
  - **CDC** : génération **multi-sections** — le document est
    construit en 50-100 pages A4 portrait équivalent (~40 000-80 000
    car. par section agrégée) en **plusieurs passes** : squelette
    → sections détaillées → cohérence croisée → relecture ;
  - **11 documents obligatoires** : le lot livré DOIT contenir les
    11 documents canoniques (CDC, spec projet, planning,
    architecture, devis, tâches, MCD/MLD, schéma SQL, mentions
    légales, README, vérification) — la liste est déclarée en un
    seul endroit et le `verify` contrôle la présence réelle de
    chacun ;
  - **analyse métier** : chaque document produit est relu par des
    moteurs spécialisés (cohérence CDC↔architecture, exhaustivité
    des critères d'acceptation, conformité devis↔CDC) — les écarts
    sont rapportés dans `verification.md`, jamais corrigés en
    silence.
- **FR-002 — Découpage en prompts** : un document trop long pour
  un seul appel est **découpé** : plan de sections → chaque section
  générée séparément (prompt système propre, contexte borné) →
  assemblage → relecture de cohérence. Le découpage est journalisé
  (sections, tailles, modèles utilisés).
- **FR-003 — Catalogue de skills exploité** : les prompts de
  génération piochent dans un **catalogue de skills** déclaratif
  (règles rédactionnelles, gabarits de section, contraintes
  métier) — y compris les données ui-ux-pro-max adaptées (FR-008).
  Un skill est une donnée déclarée, pas du code caché.
- **FR-004 — Moteur de code multi-étapes** : `generate` n'est plus
  une seule passe. Le code est produit par **étapes ordonnées** :
  squelette → couche données (schéma SQL + migrations) → couche
  métier → interface (composants + pages) → design system →
  tests → README d'installation. Chaque sous-étape a son prompt
  et son artefact ; le tout doit être **cohérent** (imports
  réels, routes valides, pas de fichier orphelin).
- **FR-005 — Design complet dans le livrable** : le projet livré
  contient un **design system réel** : variables CSS/thème,
  composants stylés (pas des classes Tailwind vides), responsive,
  états (hover/loaded/error), au moins une page par écran prévu
  au CDC. Le style/couleurs du brief sont **traduites en tokens
  concrets** — pas citées en prose.
- **FR-006 — Preview navigateur embarquée** : après `generate`
  (et ré-ouvrable après `deliver`), l'utilisateur peut **lancer le
  projet généré dans un navigateur embarqué** dans l'environnement
  correct (stack du projet, dépendances installées, port dédié)
  pour tester comme le client — avec arrêt propre du serveur de
  preview. La preview est un état de l'étape, pas une image
  statique.
- **FR-007 — Livraison = projet complet** : le ZIP contient docs
  (11) + PDFs + code **avec design** + assets + README — le tout
  installable (`npm install && npm run dev` doit fonctionner sur
  une machine propre, mesuré).

### B — Finance → ERP

- **FR-008 — Devis → écriture ERP** : la partie financière du CDC
  (devis : prestations, budget, acompte, conditions) est reprise
  et **enregistrée dans l'ERP** comme document/devis sous tenant
  du projet — via les routes `/api/erp/*` gouvernées, jamais en
  écriture directe. Le lien projet↔document ERP est conservé
  (provenance). Une écriture sensible reste #09 si la route
  l'exige.
- **FR-009 — ui-ux-pro-max intégré** : la ressource
  `ui-ux-pro-max-skill` est **adaptée et installée** dans Kelyos
  comme catalogue de données interrogeable (styles, palettes,
  typo, UX, icons, stacks) — consommée par les prompts de design
  et d'interface de l'atelier (et disponible aux autres moteurs
  UI). Installation = copie/versionnée dans le dépôt avec
  provenance/licence enregistrée (Article IX) ; le script Python
  n'est jamais exécuté automatiquement — les données CSV sont la
  source, l'API de recherche est ré-implémentée en TS ou
  encapsulée derrière un appel borné.
- **FR-010 — Choix du modèle par étape** : chaque moteur
  spécialisé peut désigner **le modèle IA le plus adapté** pour sa
  tâche (code, doc, design, analyse) — le choix est déclaré dans
  la config des moteurs et journalisé ; un modèle indisponible
  fait échouer l'étape nommément, jamais de repli silencieux sur
  un modèle non prévu.

### C — Garde-fous

- **FR-011 — Budget et bornes** : chaque étape document/code a un
  budget de génération (taille, nombre d'appels, timeout) — une
  génération qui déborde est `blocked` avec raison, jamais un
  document tronqué.
- **FR-012 — Honnêteté** : chaque artefact porte sa provenance
  (moteur, modèle, étape, date) ; la preview affiche l'état réel
  du serveur (démarré/arrêté/erreur) ; le rapport `verify` liste
  les checks RÉELS exécutés.
- **FR-013 — Isolation** : les documents, codes et données
  financières d'un projet client restent dans son tenant —
  l'écriture ERP porte le tenant du projet, jamais un autre.

## Critères d'acceptation (SC)

- **SC-001** : un projet complet → CDC ≥ 50 pages A4 équivalent
  (mesuré en pagination PDF) + les 11 documents présents et
  non vides (mesuré par `verify`).
- **SC-002** : le design livré contient tokens + composants
  stylés + page responsive — mesuré sur les fichiers du ZIP
  (pas de `globals.css` quasi vide).
- **SC-003** : preview navigateur : `npm install && npm run dev`
  démarre, la page d'accueil s'affiche dans l'iframe/navigateur
  embarqué, arrêt propre — mesuré live sur un projet jetable.
- **SC-004** : le devis du CDC apparaît comme document dans l'ERP
  du tenant (mesuré en base + UI ERP).
- **SC-005** : ui-ux-pro-max consultable depuis un prompt de
  design (« palette SaaS sobre » → recommandation réelle du
  catalogue) — mesuré.
- **SC-006** : une section de CDC générée séparément puis
  assemblée → cohérence vérifiée par le moteur de relecture
  (écarts listés dans verification.md).
- **SC-007** : le ZIP extrait sur une machine propre →
  `npm install && npm run dev` fonctionne (mesuré).

## Hors périmètre (reporté)

- Déploiement automatique de l'app générée chez un hébergeur.
- Génération d'images/illustrations dans le design (v1 = CSS/SVG
  + placeholders honnêtes).
- Multi-stack au-delà de Next.js+Tailwind (la justification
  d'alternative reste dans `plan`).
- Collaboration multi-utilisateurs sur un projet.
- Boucle de feedback client sur la preview (annotations) —
  v1 = preview lecture seule.
