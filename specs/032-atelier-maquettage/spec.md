# Feature 032 — Atelier : maquettage, jetons lus à la source et export TSX/Tailwind gouverné (C-111 / P074)

**Admission** : 08/11/2026 (`specs/REGISTRE.md` § P074, `specs/CHANTIERS.md` C-111). **Cinquième position**
de l'ordre ratifié (`docs/CHAINE-PRODUCTION-CLIENT.md` § 7 : `039 → 043 → 044 → 030 → **032** → 042`),
immédiatement après `specs/030` (**LIVRÉ‑PROUVÉ le 08/11/2026**) et **avant** le hub `specs/042` (C-121,
Production web) qui doit consommer `#29`, `#30` et l'atelier. Le segment 3 « Modélisation » de la chaîne
client reste **PARTIEL / OUVERT** : `030` y a livré le rendu, `032` y ajoute la maquette, et le hub seul
fermera la ligne.

**Terrain mesuré AVANT l'écriture** (FR-004 / invariant 1) : `log/v10-probe-maquettage.mjs` →
**`log/v10-probe-maquettage4.log`** (« SONDE OK — **0** écart(s) de faisabilité », `PROBE_EXIT=0`), lecture
**seule** stricte : aucun `INSERT`/`UPDATE`/`DELETE`/DDL, aucune valeur d'environnement rendue — la
**longueur** de `DATABASE_URL` (151), des noms, des comptes. Complété par six commandes nommées dans
**`log/v10-mesures-tailwind.log`** (version de Tailwind, échelle par défaut, faux amis, migrations, arbre).
Chaque chiffre cité est **rejouable** par la commande écrite en face.

**Quatre courses de la sonde, et pourquoi la dernière seule est citée** — les trois précédentes sont
**conservées** (`…maquettage.log`, `…2.log`, `…3.log`) avec leurs mesures fausses, pas effacées :

| course | ce qu'elle rendait de FAUX | correction | log |
|---|---|---|---|
| 1 | `AppId` = **17** (elle comptait les 5 fonds d'écran) · enum artefact = **0** valeur (la borne Regex s'arrêtait au premier `)`, celui de `.uuid()`) · « jeton » = **52** fichiers présentés comme des jetons de design (ce sont des jetons **OAuth**) · bibliothèque de composants = « **à relire** » (ce n'est pas une mesure) | A2 lit l'**union** `export type AppId` ; A5 délimite le bloc par son `\n});` et ne lit que la ligne `type:` ; A3 sépare **quatre** familles ; A6 compte `.tsx`, exports PascalCase et primitifs | `…maquettage.log` — **`PROBE_EXIT=0` avec trois mesures fausses** : un code de sortie vert ne dit pas qu'une sonde est honnête |
| 2 | `APPS` = **17** (le compte des fiches lisait tout le fichier, `WALLPAPERS` compris) → **1 écart** rendu ; A6 rendait **12** « composants » qui étaient des constantes `DIAGRAM_KINDS`, `PNG_…` ; `held: false` compté **2** fois (la 2ᵉ est un **commentaire** d'en-tête) | A2 ne compte que **dans** le tableau `APPS` et nomme `WALLPAPERS` à part ; A6 exige une minuscule après la majuscule ; `held:` n'est compté que sur une **ligne de propriété** | `…2.log` — `PROBE_EXIT=1` |
| 3 | « valeurs de `:root` **SANS alias** : **6** » mélangeait deux cas distincts (4 valeurs non exposées, 2 **noms redéclarés** avec une autre valeur) | A4 rend les deux comptes séparément et affiche les deux valeurs en regard | `…3.log` — `PROBE_EXIT=0`, libellé imprécis |
| 4 | — | — | **`…4.log`** — la mesure citée par cette spec |

**Accident de méthode consigné** : la course 1 a rendu « **0 écart de faisabilité** » en portant trois
mesures fausses. C'est la famille de défaut que `P072` a déjà mordue (une expression régulière qui avale les
commentaires SQL et rend **47** tables au lieu de **45**). La règle retenue ici : **une sonde ne se juge pas
sur son code de sortie**, elle se religne contre le fichier qu'elle prétend mesurer — `src/lib/apps.ts` et
`src/lib/validators/index.ts:41-65` ont été **lus** avant de corriger, pas devinés.

---

## 1. Problème, en mesures

| # | Ce que demande le produit | Ce que la mesure rend | Verdict |
|---|---|---|---|
| 1 | § 8.4 : « **Canevas de blocs à la souris** — blocs de mise en page, contraintes, ordre » | `package.json` = **30** dépendances ; balayage `dnd\|drag\|drop\|resiz\|movable\|interact` → **AUCUNE** (sonde A1). Balayage `figma\|sketch\|penpot\|storyblok` → **AUCUNE** : aucun connecteur de dessin à importer | **Le canevas s'écrit à la main**, comme le moteur de rendu de `030` : événements pointeur, pas de bibliothèque. Et il est **borné** (D-5) : flux + ordre + colonnes, **pas** de positionnement libre absolu — une maquette en positions absolues ne s'exporte pas en classes Tailwind propres, ce serait un autre outil |
| 2 | § 8.4 : « **Points de rupture** (mobile, tablette, desktop) — trois largeurs, **un seul contenu** » | « breakpoint » dans `src/` : **3** fichiers, **tous trois** des tests de migration — `journal.test.ts:38,83,88` (`breakpoints: boolean` du journal Drizzle), `fk-set-null.test.ts:61,67` et `apply-all-plan.test.ts:91` (`--> statement-breakpoint`). **Faux amis** : ce ne sont pas des points de rupture d'écran (`log/v10-mesures-tailwind.log`, commande 3). Aucun `--breakpoint-*` n'est déclaré dans `src/app/globals.css` (sonde A4) | **0 point de rupture d'écran dans le dépôt.** L'échelle vient donc du **framework** : `node_modules/tailwindcss/theme.css:327-331` déclare `sm 40rem · md 48rem · lg 64rem · xl 80rem · 2xl 96rem`, Tailwind **4.3.0** installé. Les trois largeurs de l'aperçu sont **alignées sur cette échelle** (D-6) pour que le préfixe émis (`md:`, `lg:`) signifie exactement ce que l'aperçu montre — inventer un barème produirait un export qui ment |
| 3 | § 8.4 : « **Jetons de design** (couleurs, typo, espacements) — **source unique** exportée vers le code » | La source **existe déjà** : `src/app/globals.css`, **340** lignes, **36** variables déclarées = **20** valeurs dans `:root` (lignes 4‑31) + **16** alias dans `@theme inline` (lignes 33‑50). Les mots « design tokens » n'y apparaissent que dans le **commentaire** de la ligne 3. **4** valeurs de `:root` ne sont exposées à **aucun** alias Tailwind (`--line-strong`, `--accent-soft`, `--radius`, `--shadow-win`) et **2** noms y sont **redéclarés avec une autre valeur** (`--font-sans`, `--font-mono` : la pile de secours `system-ui, sans-serif` / `ui-monospace, monospace` est **perdue** dans l'utilitaire). Espacements : `--spacing: 0.25rem` à `theme.css:325`, source **du framework**, pas du dépôt | **L'atelier est un LECTEUR de cette source, jamais une seconde table** (D-4). Trois conséquences qui se disent à l'écran plutôt qu'en silence : les 4 valeurs non exposées ne sont pas utilisables comme classe Tailwind ; les 2 polices n'ont pas la même valeur selon qu'on lit `:root` ou l'utilitaire ; les espacements viennent de l'échelle par défaut (multiples de `0.25rem`) et **ne sont pas** un jeu de jetons du dépôt |
| 4 | § 8.4 : « **Bibliothèque de composants** — éléments réutilisables, **pas de copier-coller** » · § 9 : dépendance annoncée « `030` (**jeux de composants**) » | `src/lib/atelier` = **21** fichiers, **12** modules + **9** tests, **0** `.tsx`, **0** export en casse PascalCase, **0** primitif `Button/Card/Input/Modal`, **aucun JSX** (sonde A6). Ce sont `diagrams/{kinds,layout,model,parse,png,render,svg,templates}` et `schema/{generate,model,reverse,views}` : **6** natures de diagrammes (**5** tenues, `usecase` non tenue) et **5** gabarits. `src/components/ui` = **5** fichiers (`AgentAvatar`, `AsyncImage`, `Charts`, `Icon`, `Markdown`) — aucun primitif de mise en page ; `src/components/design`, `src/lib/design`, `src/lib/design-tokens` sont **ABSENTS** | **La dépendance annoncée n'est PAS satisfaite.** `030` a livré des natures de diagrammes, pas des composants d'écran. Écart dit avant l'écriture (E1, D-3) : `032` écrit sa **propre** bibliothèque bornée de blocs, comme **modèle** — « réutilisable, pas de copier-coller » veut dire qu'un bloc posé deux fois **référence une définition**, et qu'éditer la définition change les deux instances. C'est mesurable en pur ; ce n'est pas une promesse de bibliothèque React |
| 5 | § 8.4 : « **Export vers du code** — TSX + classes Tailwind, écrit par l'outil `file.write` **gouverné** » · § 10.5 : « l'export doit-il produire TSX + Tailwind (mon choix par défaut) ou du HTML/CSS pur ? Dis-le, sinon je tranche en `specs/032` » | L'outil existe et est **borné** : `src/lib/kernel/tools-dev.ts:318-388` — `subpath` ≤ **200**, `content` ≤ **500 000**, `createOnly`, risque **high**, permission `mission:write`, `resolveWithinRoot` (refuse chemin absolu et traversal), refuse `node_modules/` et `.git/`, rend `bytesWritten`/`created`/`overwritten` **mesurés avant l'écriture**. Le chemin depuis un écran existe : `useKelyos.runGovernedTool` (`src/store/useKelyos.ts:1299`) → `resolveDemoAtelierProjectId()` pour les outils de capacité projet → mission gouvernée → approbation **#09** (`src/lib/kernel/execution.ts:141` : un outil high-risk ne peut être dispatché sans décision). Le Terminal l'emprunte déjà (`src/components/apps/Terminal.tsx:123-131`, commande `write`, `src/lib/devtools/commands.ts:108-118,414-424`) | **D-1 tranche : TSX + Tailwind**, pas d'option HTML/CSS (le § 10.5 délègue expressément). **Aucune voie nouvelle** : l'export réutilise `runGovernedTool`, donc **78 → 78** routes. Les bornes de l'outil sont des **refus nommés avant dispatch**, pas un échec serveur découvert après coup (FR-014) |
| 6 | § 8.4 : persister une maquette « rattachée au projet » | `artifacts` : **14** colonnes, `project_id` **présent**, **14** contraintes dont **aucun `CHECK` portant sur `type`**, colonne `character varying(50)` `NOT NULL`, **1** valeur distincte en base (`doc:3`). La borne est **dans le code** : `ArtifactSaveSchema.type` = **8** valeurs (`src/lib/validators/index.ts:49`), dont **`design` existe déjà**. En aval, `design` est aiguillé deux fois : `src/app/api/artifacts/route.ts:42` → bucket **`documents`**, `src/lib/persistenceClient.ts:274` → kind client **`note`** (`FileDoc["kind"]` = `md\|code\|data\|note\|image`, `src/lib/types.ts:111`) | **D-2 : ajouter `maquette` (9ᵉ valeur), ne pas réutiliser `design`.** Réutiliser `design` ferait d'une maquette une **note** dans l'Inventaire — un modèle JSON structuré n'est pas une note. L'élargissement est **additif en code**, sans migration ni acte de base (0 `CHECK` **re-mesuré** par cette sonde, pas recopié de `030`). `maquette` est aiguillé explicitement : `documents` + `data` |
| 7 | Le contrat d'artefact est-il **gardé** contre un élargissement silencieux ? | `src/lib/validators/index.test.ts:58-63` : le test « l'enum porte exactement huit valeurs » construit `valeurs` **localement** (`[...SIX_ANCIENNES, "diagram", "schema_model"]`) et asserte `valeurs.length === 8` (ligne **60**). Il ne lit **jamais** l'enum du schéma | **Garde autoréférentielle** : ajouter une 9ᵉ valeur la laisse **VERTE** alors qu'elle cesse de couvrir le réel. C'est exactement « un écrit qui ment le lendemain ». FR-021 la **renforce** (dérivation depuis le schéma réel), rougeur **jouée** avant — renforcer n'est pas affaiblir |
| 8 | § 8.4 : une application de maquettage dans le dock | Union `export type AppId` = **12** · tableau `APPS` = **12** · les deux listes **égales** · `WALLPAPERS` = **5** ids **distincts** (`aurora, sunset, ocean, nebula, mint`) qui ne sont **pas** des applications · `src/components/apps/*.tsx` = **29** fichiers · aucune application `maquette`/`wireframe`/`zoning` (sonde A2). **La surface est GELÉE** par `src/components/apps/ecran-diagrammes-surface.test.ts` : `:79` `expect(APPS).toHaveLength(12)`, `:76-78` le seul id neuf doit être `["diagrammes"]`, `:105` exactement **12** `case "` dans `registry.tsx`, `:110-119` les **4** surfaces du shell (`Dock`, `Spotlight`, `Window`, `MenuBar`) dérivent de `APPS` et ne doivent contenir **aucune** occurrence de `"diagrammes"` | **Ajouter la 13ᵉ met TROIS assertions en rouge**, et c'est voulu : la garde de `030` a fait son travail. Elle est **étendue additivement** (FR-020) — les **11** lignes gelées restent **octet pour octet**, la 12ᵉ entre à son tour dans la table gelée, le compte passe à **13**, et la même preuve de dérivation est exigée pour `"maquettes"`. **Phrase devenue fausse, dite et non réécrite** : `specs/030-atelier-diagrammes/spec.md:21` écrivait « aucun test ne gèle la liste des applications (`APPS.length` n'est asserté nulle part) » — c'était **vrai à l'admission du 04/11** ; T020 a depuis écrit la garde qui la gèle. L'unité `030` étant close, sa spec n'est pas réécrite en silence : le fait est nommé ici (E6) |
| 9 | Peut-on **dicter** l'ouverture de la maquette ? | `VOICE_APP_ALIASES` est un `Record<AppId, readonly string[]>` (`src/lib/voice/commands.ts:108-124`) : un `AppId` de plus rend `tsc` **rouge** jusqu'à l'entrée d'alias. `voice/commands.test.ts:179` (« toutes les applications du registre sont adressables ») rougit **de lui-même**, `:263` exige la couverture **exacte** dans les deux sens, et le libellé entendu est **dérivé** (`voice/commands.ts:279` : `Ouvrir ${APP_MAP[appId].name}`). **Collision mesurée** : `diagrammes` possède **déjà** l'alias `"atelier"` (`voice/commands.ts:123`) et `voice/commands.test.ts:246` asserte « affiche l'atelier » → `diagrammes` ; l'index est une `Map` remplie dans l'ordre de `APPS` (`voice/commands.ts:181-191`), donc un alias revendiqué deux fois est **volé** au dernier inscrit | **D-9 : l'application s'appelle `Maquettes`, id `maquettes`, et ne revendique PAS `"atelier`.** La revendiquer casserait la garde de `030` — et c'est une bonne chose qu'elle existe. Aucun alias nouveau n'est inventé hors liste fermée ; le refus continue de **nommer le catalogue** (`voiceAppCatalogue()` dérivé de `APPS`) |
| 10 | Le dénominateur de voies et de tables | **78** voies API sur disque (sonde A8), voies atelier/artefacts = `artifacts`, `atelier/reverse-schema`, `cockpit/demo-atelier` ; **aucune** voie `maquette`/`mockup`/`wireframe`. Base : **57** tables publiques, **0** homonyme `maquette\|mockup\|wireframe\|zoning\|design\|token\|jeton\|component\|composant\|breakpoint\|layout` ; **3** tables de production (`prd_deliverables` **11** colonnes, `prd_deliverable_events` **6**, `prd_time_entries` **10**) ; `kernel_projects` = **11** avec `workspace_root` **présente** ; **29** fichiers `drizzle/*.sql` | **Engagements écrits AVANT le jeu** : routes **78 → 78** (aucune voie nouvelle : persistance par `/api/artifacts`, export par `runGovernedTool`), tables **57 → 57** (aucune table : la maquette vit dans `artifacts`), migrations **29 → 29**, applications **12 → 13**, enum artefact **8 → 9**. Tout écart est **nommé**, pas absorbé |
| 11 | Le catalogue doit-il recevoir une brique « maquette » ? | `src/lib/catalogue/gaps.ts:37-56` : l'écart **`dev-delivery`** nomme la chaîne « brief → CDC → **maquette** → prix → devis → acompte → livraison », `trackedBy: ["specs/042 (C-121)", "specs/043 (C-122)"]`, et **4** items `missing` (aucun `src/lib/delivery/`, aucune `/api/delivery`, aucune table de chaîne, aucun écran parcourant la chaîne). `src/lib/catalogue/skills.ts:337-344` : skill `ui-ux-designer` (catégorie DESIGN, `engineRefs: ["vision-engine"]`). Le mot « maquette » tient dans **9** fichiers de `src/` (sonde A3) — **tous** de la prose, du catalogue ou des tests de production : **0** module d'implémentation | **D-8 : cette unité livre une APPLICATION, pas un moteur `#32` inventé, et ne ferme PAS `dev-delivery`.** Elle n'ajoute même pas `specs/032` à `trackedBy` : elle ne reprend **aucun** des 4 items `missing` (pas de `src/lib/delivery/`, pas de `/api/delivery`). La maquette est une **brique** de la chaîne ; c'est le hub `042` qui la parcourra. Les 9 fichiers qui disent « maquette » sont nommés pour que la prochaine unité n'aille pas y chercher un module |
| 12 | L'export gouverné peut-il être **prouvé** sans acte du propriétaire ? | Le patron existe et il est **vert** : `src/lib/kernel/test-root.ts` (feature 039 T006, défaut **D-FK-06** — « les tests passaient `root: process.cwd()`, donc une écriture pouvait atteindre le dépôt Kelyos lui-même ») offre `makeTempRoot()` / `removeTempRoot()` ; `src/lib/workspace/service.test.ts:14,26-42,55` **simule** `getDb`/`isDatabaseConfigured` et touche un `mkdtemp` **RÉEL** (`realpathSync`), nettoyé en `afterEach`. `resolveRootForMission` est cité dans **12** fichiers, `file.write` dans **44** (sonde A7) | **Deux niveaux, séparés avant l'écriture (D-7)** : (a) la preuve **sans acte** — générateur pur + contrat de l'outil + confinement sur racine **jetable**, base simulée, résidu **0** ; (b) la preuve **live** — artefact `maquette` en base, mission + approbation, octets dans l'atelier démo : elle **écrit** dans la base Neon et sur le disque réel, donc elle exige la **confirmation explicite datée du propriétaire** (invariant 15). L'acte du **04/11** couvrait les preuves de `specs/030` ; il ne couvre **pas** celles-ci |
| 13 | La chaîne client attend quoi de cette unité ? | `docs/CHAINE-PRODUCTION-CLIENT.md` § 1, segment 3 « Modélisation » : **PARTIEL — `specs/030` LIVRÉ‑PROUVÉ le 08/11/2026, mais le segment reste OUVERT**, avec cinq manques nommés dont (b) « CDC validé non consommé — le hub `specs/042` dictera » et (e) « aucune recette humaine ». § 7 ligne 4 : `030` livré, **`032` encore vide** | `032` remplit le manque « maquette » du segment 3 **sans le fermer** : le hub n'est pas écrit ici, le CDC validé n'est pas consommé ici, et la recette humaine reste une limite **nommée**. Aucun label de clôture volé (invariant 15) |

## 2. Ce que cette unité interdit qu'on se raconte

- **« Maquette » ne veut pas dire « rendu HTML fidèle au pixel ».** L'aperçu est une **projection** du
  modèle dans la fenêtre de Kelyos ; l'export est du **texte**. Aucune parité de pixels n'est promise entre
  les deux, et aucun service de rendu externe n'est appelé (0 dépendance de ce type, mesuré).
- **Les jetons ne sont pas recopiés.** La source unique est `src/app/globals.css` ; l'atelier la **lit**.
  Une valeur modifiée dans l'atelier est une **proposition** exportée comme code, et la divergence avec la
  source du dépôt est **affichée** — pas fondue dans un « thème » qui laisserait croire que le dépôt a changé.
  **Cette unité n'écrit jamais `globals.css`.**
- **« Bibliothèque » ne veut pas dire « bibliothèque React ».** C'est un jeu de **définitions** référencées
  par des instances : poser deux fois le même bloc ne duplique pas sa définition, et l'éditer change les deux
  instances. Si un test ne peut pas montrer ça, la fonction n'est pas livrée.
- **L'export n'écrit rien avant la décision humaine.** `createOnly` par défaut (le Terminal le fait déjà :
  `devtools/commands.ts:421`), approbation #09, et un écran qui **montre le code et le diff avant** de demander la
  décision. Un bouton « Exporter » qui écrirait sans approbation serait la route hors gouvernance que
  `C-102` / `C-125` ont radiée.
- **Aucune table, aucune voie, aucun moteur inventés.** 57 → 57, 78 → 78, pas de `#32`. L'écart
  `dev-delivery` reste ouvert et ses 4 `missing` restent vrais.
- **Aucun fournisseur, aucun modèle, aucun connecteur de dessin nommés par l'agent.** Figma/Penpot :
  **0** dépendance mesurée, donc **aucun** import depuis un outil externe n'est promis.
- **Pas de label de clôture volé** (invariant 15) : si l'acte daté manque, l'état s'écrit
  « **IMPLÉMENTÉ · preuve LIVE SUSPENDUE à l'acte** » avec son compteur, ni « LIVRÉ‑PROUVÉ » ni « BLOQUÉ ».

## 3. Parcours visés

| # | Parcours | Ce qui se passe | Preuve |
|---|---|---|---|
| **P1** | Ouvrir et poser | L'opérateur ouvre **Maquettes** (dock, clavier, voix, Spotlight, `open maquettes` au Terminal — tous **dérivés** de `APPS`), choisit un gabarit FR, pose des blocs, les **réordonne à la souris** et **au clavier** | tests du modèle pur (ordre, contraintes) + E2E navigateur (pointeur **et** clavier) |
| **P2** | Trois largeurs, un contenu | L'aperçu bascule **mobile / tablette / desktop** ; une surcharge de disposition ne change **que** sa largeur ; modifier le contenu de base change **les trois** | test croisé (un modèle → trois projections, aucune copie d'arbre) + E2E |
| **P3** | Jetons lus à la source | Le panneau de jetons affiche les valeurs **lues du dépôt**, nomme les **4** non exposées et les **2** polices redéclarées ; une proposition de valeur est marquée **divergente** | test du lecteur + garde que les 4/2 sont **dits** + E2E (vraies variables CSS du document) |
| **P4** | Bibliothèque sans copier-coller | Une définition est créée, posée **deux fois**, éditée : les **deux** instances changent ; supprimer la définition **refuse** en nommant les instances qui la référencent | tests de référence et de refus |
| **P5** | Persister et rejouer | « Enregistrer » écrit un artefact **`type: "maquette"`** par `/api/artifacts` (`mission:write`, tenant-first, `content` non vide, `checksum`, `version`) ; « Recharger » le relit octet pour octet ; un **autre tenant** ne le voit pas (`not_found`, pas `forbidden`) | tests de contrat + route + **preuve live** sous acte daté, résidu **0** |
| **P6** | Exporter vers le code | « Exporter TSX » montre le **code généré** et son **diff**, propose un **téléchargement** (n'écrit rien), puis l'**écriture gouvernée** : bornes vérifiées avant dispatch, `file.write` `createOnly`, approbation **#09**, verdict **relu du persisté** ; aucun octet avant la décision | tests du générateur pur + garde de bornes + preuve sur **racine jetable** (sans acte) + E2E de la **porte d'approbation** |

## 4. Exigences fonctionnelles

**Modèle, blocs et bibliothèque (le moteur pur)**

- **FR-001** — Un modèle **pur et déterministe** (mêmes entrées → mêmes sorties, aucune horloge, aucun
  hasard, aucun appel réseau, aucun `eval`) : projet de maquette → blocs ordonnés → définitions →
  surcharges par largeur. C'est ce qui rend FR-013 testable sans navigateur.
- **FR-002** — **Liste fermée de natures de bloc**, déclarée dans une **constante du dépôt** (aucune liste
  vivante dans un composant), avec pour chacune son libellé FR, ce qu'elle couvre et ce qu'elle **ne couvre
  pas**. Toute nature hors liste produit un **refus**, jamais un bloc vide rendu « pour faire joli ».
- **FR-003** — **Validation avant rendu** : nature inconnue, ordre dupliqué ou troué, surcharge visant une
  largeur inconnue, instance référençant une définition absente, texte de bloc vide → refus **motivé** avec
  **l'identifiant de l'objet fautif** et le **mot attendu** ; le modèle fautif reste visible, aucune
  correction silencieuse.
- **FR-004** — **Un seul contenu, trois largeurs** : les surcharges ne portent que des **écarts**
  (disposition, colonnes, visibilité), jamais une copie de l'arbre. Aucun champ de mise en page propre à une
  vue n'existe dans le modèle — un test croisé le vérifie (patron `030` FR-011 / SC-005).
- **FR-005** — **Bibliothèque par référence** : une définition porte un id ; une instance ne stocke que cet
  id et ses écarts. Éditer la définition change **toutes** ses instances ; supprimer une définition
  référencée **refuse** en nommant les instances ; une instance orpheline est **impossible** à construire.

**Canevas et aperçu**

- **FR-006** — **Réordonnancement à la souris** (événements pointeur, aucune bibliothèque — mesuré A1)
  **et au clavier** (monter / descendre, focus visible, `aria-label` par bloc, annonce live du nouvel ordre).
  Le placement est un **flux ordonné** avec colonnes par largeur, **pas** des coordonnées absolues (D-5).
- **FR-007** — **Trois largeurs fermées**, alignées sur l'échelle **mesurée** du framework (D-6) :
  mobile **390** (sous `sm`), tablette **768** (`md` = 48rem), desktop **1024** (`lg` = 64rem). La
  correspondance largeur → préfixe émis est une **constante testée**, pas une coïncidence.
- **FR-008** — L'aperçu est une **projection** : il porte `role` et alternative textuelle, ses couleurs
  viennent des jetons **lus** (FR-009), et il n'injecte **jamais** de texte saisi par
  `dangerouslySetInnerHTML`.

**Jetons de design (lecture de la source unique)**

- **FR-009** — Les jetons sont **lus à la source du dépôt** (`:root` de `src/app/globals.css`, via les
  variables CSS du document à l'exécution). **Aucune** table parallèle, **aucune** recopie de valeurs dans
  un module TypeScript, **aucune** écriture dans `globals.css`. Une garde vérifie par lecture des modules
  qu'aucune valeur de jeton n'y est codée en dur (patron `absence-io-*.test.ts` de `030`/`044`).
- **FR-010** — Les **limites mesurées sont dites à l'écran** : les **4** valeurs sans exposition Tailwind
  (`--line-strong`, `--accent-soft`, `--radius`, `--shadow-win`) ne sont pas proposées comme classe
  utilitaire ; les **2** noms redéclarés (`--font-sans`, `--font-mono`) affichent **les deux valeurs en
  regard**. Un panneau qui laisserait croire que « tous les jetons sont exportables » serait faux.
- **FR-011** — Une **proposition** de valeur (couleur, typo, espacement) est stockée dans la maquette,
  **marquée divergente** de la source tant qu'elle n'y est pas, et exportée comme **bloc explicite** dans
  le code produit. La divergence est **nommée**, jamais fondue.
- **FR-012** — Les **espacements** viennent de l'échelle du framework (`--spacing: 0.25rem`, mesuré) :
  l'atelier n'invente pas de barème, il émet des multiples de cette échelle (`p-4`, `gap-6`) pour que
  l'aperçu et l'export signifient la même chose. C'est **dit** dans le panneau, pas sous-entendu.

**Export vers le code (gouverné)**

- **FR-013** — Générateur **pur** modèle → **TSX + classes Tailwind** (D-1), déterministe et **diffable**.
  Tout texte saisi (libellé de bloc, contenu) est **échappé** pour JSX : `<`, `>`, `{`, `}`, `"` et
  backslash ne peuvent pas fermer une expression ni injecter du code. Un texte hostile est **refusé ou
  échappé**, jamais rendu exécutable — et le test le montre sur la **chaîne produite**.
- **FR-014** — Les **bornes de l'outil sont vérifiées avant dispatch** : `subpath` ≤ **200**, `content`
  ≤ **500 000** (`tools-dev.ts:321-323`, `devtools/limits.ts:37-41`). Hors borne → refus **nommé à l'écran**
  avec la mesure, **aucun** appel. Le code généré n'importe **aucun** module interne de Kelyos
  (`@/components/ui` n'a pas de primitif de mise en page, mesuré A4) : il est autonome.
- **FR-015** — L'écriture passe **uniquement** par `runGovernedTool` → `file.write`, risque **high**,
  `createOnly` **par défaut**, approbation **#09**, confinement `resolveRootForMission` /
  `resolveWithinRoot`. **Aucun octet avant la décision humaine** ; après décision, le runtime ne reprend
  **jamais** seul (relance humaine, patron `Terminal.tsx:75`). Le verdict affiché est **relu du persisté**.
- **FR-016** — L'écran montre **le code et le diff avant** de demander la décision, et offre un
  **téléchargement** qui n'écrit rien sur le disque de l'atelier. Aucun bouton ne laisse entendre une
  écriture que la voie ne fait pas (pas de « Appliquer au dépôt », pas de « Mettre à jour globals.css »).

**Persistance (réemploi, pas voie nouvelle)**

- **FR-017** — `ArtifactSaveSchema.type` passe de **8** à **9** valeurs, **additivement** : `maquette`.
  Les huit existantes gardent leur sens, `design` **n'est pas détourné** (il signifie `note` en aval,
  mesuré), et **aucune** migration n'est écrite — 0 `CHECK` sur `artifacts.type` **re-mesuré en base** par
  cette sonde (A/B2), pas recopié de `030`. Les deux aiguillages sont ouverts explicitement :
  `categoryForType` → **`documents`**, `kindFromType` → **`data`**.
- **FR-018** — Sauvegarde, relecture et versionnement passent **uniquement** par `/api/artifacts`
  (`mission:read` / `mission:write`, tenant-first, `content` non vide, `checksum` SHA-256, `version`).
  Isolation : un autre tenant ne voit pas, ne charge pas, ne modifie pas — refus **`not_found`**, pas
  `forbidden` interprétable comme une existence. Rattachement `project_id` quand le projet existe ; sans
  projet, l'écran **le dit**.

**Surface et gardes**

- **FR-019** — Une application **`maquettes`** dans `src/lib/apps.ts` (nom FR **Maquettes**, icône
  **réellement connue de lucide**, tailles cohérentes `minW ≤ w`, `minH ≤ h`, `dock: true`), sa fiche dans
  `src/components/apps/`, **une** case dans `registry.tsx`. Les **4** surfaces du shell et la navigation
  **dérivent** : elles ne doivent contenir **aucune** occurrence de `"maquettes"`. Ouverture **dictable**
  sans grammaire nouvelle, alias **sans** `"atelier"` (D-9).
- **FR-020** — La garde de surface de `030` est **étendue additivement**, sa **rougeur jouée avant** :
  les **11** lignes gelées restent identiques, `diagrammes` entre dans la table gelée, `APPS.length`
  passe à **13**, le seul id neuf devient `["maquettes"]`, le compte de `case "` passe à **13**, et la
  preuve de dérivation du shell est exigée pour `"maquettes"` comme elle l'est pour `"diagrammes"`.
  **Aucune garde affaiblie** pour obtenir un compte.
- **FR-021** — La garde **autoréférentielle** du contrat d'artefact (`validators/index.test.ts:58-63`) est
  **renforcée** : le compte et la liste sont **dérivés du schéma réel**, plus l'égalité d'ensemble dans les
  deux sens avec la liste attendue. Rougeur **jouée** avant le renforcement. **Accesseur mesuré, pas
  supposé** : `type` porte un `.default("doc")`, donc `ArtifactSaveSchema.shape.type` est un **`ZodDefault`**
  (zod **4.6.7**) et `.options` y rend **`undefined`** — la liste s'obtient par
  **`ArtifactSaveSchema.shape.type.unwrap().options`** (`log/v10-mesures-tailwind.log`, commande 7). La
  première rédaction de cette FR proposait `.shape.type.options` : elle aurait produit une garde qui
  **compare `undefined`** et ne mordrait jamais. Corrigé avant le plan, mesure en face.

## 5. Décisions

| id | Question | Choix retenu (et pourquoi) | Ce que ça écarte |
|---|---|---|---|
| **D-1** | TSX + Tailwind ou HTML/CSS pur ? (§ 10.5 délègue à `032`) | **TSX + classes Tailwind**, générateur pur, code **autonome** (aucun import interne de Kelyos) | L'option HTML/CSS : le dépôt est en Next.js + Tailwind **4.3.0** mesuré, un export HTML serait une seconde chaîne à maintenir |
| **D-2** | Réutiliser `design` (déjà dans l'enum) ou ajouter `maquette` ? | **Ajouter `maquette`** (9ᵉ), aiguillée `documents` + `data` | Détourner `design` : il rend `note` côté client (`persistenceClient.ts:274`) — une maquette structurée n'est pas une note. Additif en code, **0 migration** (0 `CHECK` mesuré) |
| **D-3** | La dépendance « `030` jeux de composants » ? | **Non satisfaite, mesurée** (0 `.tsx`, 0 primitif). `032` écrit sa bibliothèque de **blocs-modèles** bornée | Prétendre consommer une bibliothèque qui n'existe pas ; ou importer `@/components/ui` (5 fichiers, aucun primitif de mise en page) dans du code client |
| **D-4** | Où vivent les jetons de la maquette ? | **Lecture** de `src/app/globals.css` (`:root`, 20 valeurs) ; les propositions vivent dans la maquette et sont exportées comme code, divergence **affichée** | Une table/constante parallèle (seconde source) ; ou écrire `globals.css` (changerait **tous** les écrans — acte hors périmètre) |
| **D-5** | Positionnement libre ou flux ordonné ? | **Flux + ordre + colonnes par largeur**, réordonnancement pointeur **et** clavier | Les coordonnées absolues : non exportables en Tailwind propre, et ce serait un outil de dessin, pas un maquettage de mise en page |
| **D-6** | Quelles trois largeurs ? | **390 / 768 / 1024**, alignées sur `sm 40rem · md 48rem · lg 64rem` **mesurés** dans `theme.css:327-329` | Un barème inventé : l'aperçu montrerait une largeur et l'export émettrait un préfixe qui ne s'y déclenche pas |
| **D-7** | L'export écrit-il réellement, et sous quel mandat ? | **Oui, gouverné** (`file.write`, `createOnly`, #09). Preuve **sans acte** sur racine **jetable** (`makeTempRoot`, base simulée) ; preuve **live** (base + atelier démo) sous **acte daté du propriétaire** | Écrire dans l'atelier réel sans mandat ; ou ne jamais prouver l'écriture et laisser la fonction « annoncée » |
| **D-8** | Nouvelle voie, nouvelle table, nouveau moteur ? | **Non** : routes **78 → 78**, tables **57 → 57**, migrations **29 → 29**, pas de `#32`. `dev-delivery` **non fermé**, `specs/032` **non ajouté** à `trackedBy` (aucun des 4 `missing` repris) | Une table `maquettes` (doublon de `content`/`version`/`checksum`) ; une route d'export alors que `runGovernedTool` existe ; un dénominateur de moteur inventé |
| **D-9** | Nom et alias de l'application ? | **Maquettes** / id `maquettes` ; alias `maquette`, `maquettes`, `maquettage`, `wireframes` — **pas** `"atelier"` | Voler l'alias `"atelier"` à `diagrammes` (garde `voice/commands.test.ts:246` mesurée) ; nommer l'application « Atelier » alors que `030` E6 a déjà tranché que l'espace confiné reste **Espaces** |
| **D-10** | Le hub `042` dicte-t-il les maquettes ici ? | **Non, en aval** : les voies, le modèle et l'export sont **prouvés sans lui** ; c'est lui qui consommera le CDC validé | Brancher le hub sur une interface vide, ou consommer ici un CDC que `042` seul dictera (segment 3, manque (b)) |

## 6. Écarts dits (avant l'écriture, pas après)

| # | Écart | Comment il se manifeste | Conduite |
|---|---|---|---|
| **E1** | Le programme annonce la dépendance « `030` (jeux de composants) » | `src/lib/atelier` : **0** `.tsx`, **0** export PascalCase, **0** primitif, **aucun JSX** | **D-3** : bibliothèque de blocs-modèles écrite ici ; l'écart est **nommé** au registre, pas tu |
| **E2** | « Jetons … **espacements** » | Aucun jeton d'espacement dans le dépôt ; `--spacing: 0.25rem` vient du **framework** | **FR-012** : l'échelle du framework est utilisée et **dite** ; aucun barème inventé |
| **E3** | « Source unique exportée vers le code » | **4** valeurs sans exposition Tailwind, **2** noms redéclarés avec une autre valeur (pile de secours perdue) | **FR-010** : les deux comptes sont affichés avec les valeurs en regard ; l'export ne promet pas ces 4 comme classes |
| **E4** | La garde du contrat d'artefact est autoréférentielle | Elle asserte une liste **construite dans le test**, pas l'enum du schéma | **FR-021** : renforcée par dérivation du réel, rougeur jouée. Renforcer ≠ affaiblir |
| **E5** | La surface est gelée à **12** | `toHaveLength(12)`, id neuf `["diagrammes"]`, **12** `case "` | **FR-020** : extension **additive**, les 11 gelées intactes, rougeur jouée avant |
| **E6** | `specs/030-atelier-diagrammes/spec.md:21` dit qu'aucun test ne gèle la liste | Vrai le 04/11 à l'admission ; T020 a depuis écrit la garde | **Nommé ici avec sa date**, la spec close n'est **pas** réécrite en silence (invariant 14) |
| **E7** | La preuve live écrit en base **et** sur le disque de l'atelier | Artefact `maquette`, mission, approbation, octets réels | **Acte daté du propriétaire** exigé (D-7). L'acte du 04/11 couvrait `030`, pas cette unité. Sans acte : état « **IMPLÉMENTÉ · preuve LIVE SUSPENDUE** » avec compteur (invariant 15), ni clôture volée ni blocage menteur |
| **E8** | Les dénominateurs montent | Socle à **3396 passed / 22 skipped / 0 failed** (263 fichiers) à la clôture de `030` ; G2 à **48** warnings ; G7 à **96 passed / 4 skipped** ; routes **78** | Les comptes sont **recalculés**, l'écart **attribué** test par test (patron `030` : lot propre + additifs, `it.each` compté par **cas**). L'engagement du tableau maître (**8 · 4 · 1**) n'est **pas réécrit** ; le second niveau d'engagement est écrit au plan et l'écart rendu à la clôture |
| **E9** | Le mot « maquette » est déjà dans **9** fichiers de `src/` | Catalogue (`gaps.ts`, `skills.ts`), compétences DWWM, `simEngine.ts`, tests de production | **0 implémentation** : tous de la prose ou des tests. Nommé pour que la prochaine unité n'y cherche pas un module |
| **E10** | La sonde a rendu « 0 écart » avec trois mesures fausses | Course 1 : `AppId` 17, enum 0, « jeton » 52 | **Quatre courses conservées**, accidents consignés en tête ; la mesure citée est la **4ᵉ**, relue contre les fichiers sources |

## 7. Effet sur l'écran (invariant 11)

**Ce qui apparaît** : une **treizième** application dans le dock, **Maquettes**, avec (a) un **canevas** de
blocs ordonnés (réordonnancement souris **et** clavier), (b) le sélecteur **trois largeurs** et l'aperçu
projeté, (c) un panneau **jetons** qui affiche les valeurs lues du dépôt **et ses limites mesurées** (4 non
exposées, 2 polices en regard), (d) un panneau **bibliothèque** (définitions + instances référencées),
(e) un panneau **export** : code TSX généré, **diff**, téléchargement, puis écriture gouvernée avec la
**demande d'approbation** et le verdict relu. L'**Inventaire** voit apparaître les artefacts `maquette`
(kind client `data`) ; la **voix** accepte « Ouvrir Maquettes » sans grammaire nouvelle ; Spotlight, le
Terminal (`open maquettes`) et la navigation en bénéficient **par dérivation**, sans une ligne écrite dans
le shell.

**Ce qui change ailleurs** : `src/lib/apps.ts` (union + fiche), `src/components/apps/registry.tsx` (import +
**une** case), `src/lib/voice/commands.ts` (**une** entrée d'alias), `src/lib/validators/index.ts` (**une**
valeur) et les **deux** aiguillages en aval, les **deux** gardes renforcées/étendues. Les **11** applications
existantes restent **octet pour octet** à leur surface gelée.

**Ce qui n'apparaît PAS** : aucun bouton « Appliquer au dépôt » ni « Mettre à jour `globals.css` », aucun
import Figma/Penpot, aucun positionnement libre en coordonnées absolues, aucun service externe dans le
réseau de la page, aucun panneau laissant croire que les 4 jetons non exposés sont exportables en classes,
aucune écriture avant la décision humaine.

## 8. Critères de succès

| id | Critère | Comment il est **joué** |
|---|---|---|
| **SC-001** | Le modèle et le générateur sont **déterministes** : même maquette → même TSX, au caractère près | tests purs de comparaison de chaînes, aucune horloge ni hasard dans les modules (garde par lecture) |
| **SC-002** | Toute entrée hors liste fermée est **refusée en nommant** l'objet et le mot attendu | ≥ **12** cas de refus, un par famille (nature de bloc, ordre, largeur, référence, texte vide, borne de `subpath`, borne de `content`, texte hostile…) |
| **SC-003** | Un texte **hostile** ne produit aucun code exécutable : `<`, `>`, `{`, `}`, `"` sont échappés ou refusés dans la chaîne TSX | garde de sécurité sur la **chaîne produite** + cas `</div><script>` et `${…}` |
| **SC-004** | **Un seul contenu, trois largeurs** : modifier la base change les trois projections ; une surcharge ne change que la sienne ; aucun arbre dupliqué dans le modèle | test croisé + absence de champ de mise en page par vue |
| **SC-005** | La bibliothèque est **par référence** : éditer une définition change ses **N** instances ; supprimer une définition référencée refuse en les nommant | tests de propagation et de refus, N ≥ 2 |
| **SC-006** | Les jetons sont **lus à la source**, aucune valeur codée en dur, et les **4 + 2** limites sont **dites** | garde par lecture des modules (aucune constante de couleur) + E2E qui compare le panneau aux **vraies** variables CSS du document |
| **SC-007** | Une maquette sauvée **se relit** avec `version` et `checksum` dans son tenant ; **un autre tenant ne la voit pas** ; résidu **0** | tests de contrat + route + **preuve live sous acte daté** (`scripts/verify-maquette-live.ts`), compteur d'assertions et résidu nommés |
| **SC-008** | L'export **n'écrit aucun octet avant la décision** : `createOnly`, approbation #09, confinement, verdict relu du persisté | preuve sur **racine jetable** (`makeTempRoot`, base simulée, `removeTempRoot`, résidu **0**) + E2E de la porte d'approbation |
| **SC-009** | « Ouvrir Maquettes » est **dictable**, ouvrable au **clavier**, et `"atelier"` reste à `diagrammes` | test de grammaire dérivée + couverture exacte des alias + garde de non-collision + E2E clavier/focus |
| **SC-010** | Huit portes vertes **dans l'ordre** (G7 **avant** G8) : `tsc` à froid **0**, `eslint` **0 erreur / 48 warnings** (borne), socle recalculé avec écart **attribué**, intégrations nommées, `race-atomicity`, `audit-catalogue-evidence` **`total : 0`**, Playwright entière **0 failed**, puis `next build` **`BUILD_EXIT=0`** | logs `log/v11-gate-*` ; dénominateurs écrits **avant** : routes **78 → 78**, tables **57 → 57**, applications **12 → 13**, enum **8 → 9**, migrations **29 → 29** |
| **SC-011** | L'unité est **consignée** : C-111 à son état réel (jamais au-delà), P074 au REGISTRE avec ses limitations, une ligne de journal § 5, **totaux recalculés par la sonde** (`node log/v0-totaux.mjs`), et le segment 3 de la chaîne **toujours ouvert** tant que le hub n'a pas consommé | relecture des deux registres + sortie de la sonde dans le log + `docs/CHAINE-PRODUCTION-CLIENT.md` relu |

## 9. Done When

1. `/speckit.plan` puis `/speckit.tasks` joués **après** l'admission (FR-004 : l'inscription au REGISTRE et
   aux CHANTIERS est **antérieure** au plan — faite le 08/11/2026).
2. Le moteur pur écrit (modèle, natures fermées, bibliothèque par référence, validation, trois largeurs),
   avec ses refus nommés et ses cas d'école vertes.
3. Le lecteur de jetons écrit, **sans** valeur codée en dur, et ses **4 + 2** limites affichées.
4. Le générateur **TSX + Tailwind** écrit, échappement prouvé, bornes de l'outil vérifiées avant dispatch.
5. `maquette` ouvert dans le contrat (**9** valeurs), les deux aiguillages ouverts, la garde autoréférentielle
   **renforcée** — et 0 `CHECK` **re-vérifié en base**, pas supposé.
6. L'écran monté : dock, fenêtre, canevas, trois largeurs, jetons, bibliothèque, export + diff + approbation ;
   la garde de surface **étendue additivement** avec sa rougeur jouée.
7. La preuve **sans acte** jouée (racine jetable, résidu **0**) ; la preuve **live** et l'E2E qui persiste
   jouées **sous acte daté du propriétaire** — sinon l'état est nommément suspendu (invariant 15, E7).
8. Les huit portes vertes dans l'ordre, l'audit catalogue à `total : 0`, et le catalogue **laissé tel quel**
   avec le motif écrit (D-8 : ni moteur inventé, ni `dev-delivery` fermé).
9. Consigne : C-111, P074, journal § 5, totaux par la sonde, effet d'écran daté, segment 3 **toujours ouvert**.

## 10. Hors périmètre (dit, pas tu)

- **Le hub `specs/042`** (C-121 / P066, Production web) : il **consomme** cette unité, `#29` et `#30` ; il
  n'est pas écrit ici, et le CDC validé n'est pas consommé ici (**D-10**).
- **`specs/031`** (Gantt/Kanban), **`specs/033`** (éditeur de code), **`specs/035`** (déploiement) — autres
  vagues du § 9 produit.
- **Écrire `src/app/globals.css`**, ou tout jeton du dépôt : l'atelier **lit**, il ne modifie pas la source
  (**D-4**). Changer cette source toucherait tous les écrans : acte distinct, hors unité.
- **Positionnement libre absolu**, calques, vecteurs, dessin à main levée (**D-5**) ; **import Figma /
  Penpot / Sketch** (0 dépendance mesurée, aucun connecteur nommé par le propriétaire).
- **Parité de pixels** entre l'aperçu et le code exporté ; **recette humaine** des écrans (Playwright prouve
  le parcours, pas l'œil — limite nommée comme pour `030`/`043`/`044`).
- **Une table `maquettes`, une voie `/api/maquette`, un moteur catalogue `#32`** (**D-8**) ; la fermeture de
  l'écart `dev-delivery` et l'ajout de `specs/032` à son `trackedBy`.
- **Tout acte d'écriture en base ou sur le disque réel de l'atelier** sans confirmation **datée** du
  propriétaire (**D-7**, E7) ; **aucun commit, aucun push** (principe VII / G12) ; **aucune valeur de
  `.env.local`** lue ou affichée ; **aucun fournisseur ni modèle** nommé par l'agent.