# Feature 030 — Atelier : diagrammes rendus localement et schémas MCD/MLD → SQL (C-109 / P073)

**Admission** : 04/11/2026 (`specs/REGISTRE.md` § P073, `specs/CHANTIERS.md` C-109). **Ouverture de
l'unité** : même jour, **première de la Vague 3** dans l'ordre prescrit par
`docs/CHAINE-PRODUCTION-CLIENT.md` § 7 (`039 → 043 → 044 → **030** → 032 → 042`) — diagrammes et schémas
viennent **avant** le hub `specs/042` parce qu'ils **alimentent le chiffrage** (`#29`) : le segment 3 «
Modélisation » de `docs/CHAINE-PRODUCTION-CLIENT.md` § 1 est la ligne **ABSENT** que cette unité remplit.
**Terrain mesuré** : `log/v8-probe-atelier.mjs` → `log/v8-probe-atelier.log` (« SONDE OK — **0** écart(s) de
faisabilité » ; lecture **seule** stricte, aucun `INSERT`/`UPDATE`/`DELETE`/DDL émis, aucune valeur
d'environnement rendue — uniquement des **longueurs** et des compteurs), complété le 04/11 par des comptages
dans le dépôt (`grep`, `ls`, `find`, `node -e` sur `package.json`). Chaque chiffre cité est **rejouable** par
la même commande.

---

## 1. Problème, en mesures

| # | Ce que demande le produit | Ce que la mesure rend | Verdict |
|---|---|---|---|
| 1 | § 8.1 : « Rendre un diagramme depuis une source texte — moteur **Mermaid** local (**pas de service externe**) » | `package.json` : **30** dépendances ; le balayage `mermaid\|svg\|png\|dagre\|graphlib\|dompurify` sur `dependencies` + `devDependencies` rend **AUCUNE**. Dans `src/`, « mermaid » tient dans **2** fichiers, tous deux du **catalogue** (`src/lib/catalogue/engines.ts` = `skillRefs` de `#25`, `src/lib/catalogue/skills.ts` = la fiche du skill) : **0** ligne de rendu | **Rendre = écrire le moteur.** Rien à appeler, rien d'installé, et la demande du produit interdit justement l'alternative externe : un service qui rend le diagramme ferait **sortir le modèle du client** hors du dépôt |
| 2 | § 8.1 + § 8.2 : deux applications d'atelier (diagrammes, schémas) | « diagram » dans `src/` : **1** fichier (`catalogue/skills.ts`). **0** composant, **0** store, **0** route : `find src/app/api -name route.ts` = **77** voies, aucune `/api/atelier*`, `/api/diagram*`, `/api/schema*`. `AppId` = **11** valeurs (`src/lib/apps.ts:3-14`) — aucune `atelier`, `diagrammes` ni `schema` | **L'écran n'existe pas** : surface (fenêtre + dock + voix), voies et stores sont à créer. Aucun test ne gèle la **liste** des applications (`APPS.length` n'est asserté nulle part ; les deux `toHaveLength(11)` gelés concernent `src/lib/connectors/`) — donc ajouter une application **n'ouvre pas** une garde, mais touche `src/lib/apps.ts`, le dock et la fenêtre |
| 3 | § 8.1 : « Persister un diagramme — source texte + version, rattaché au projet » et « insertion comme artefact (`#25`) » | `artifacts` **PRÉSENTE**, **14** colonnes (`id`, `project_id`, `mission_id`, `title`, `type`, `file_path`, `content NOT NULL`, `version`, `checksum`, `metadata jsonb`, `created_at`, `updated_at`, `tenant_id`, `kernel_project_id`), **14** contraintes relues en base : **aucun `CHECK` portant sur `type`** (la seule contrainte qui nomme `type` est `artifacts_type_not_null`). **3** lignes en base, **1** seule valeur distincte (`doc`). La borne est **dans le code** : `ArtifactSaveSchema.type` = enum de **6** valeurs (`spec`, `code`, `design`, `test`, `doc`, `dwwm_deliverable`), sans `diagram` | **Bonne nouvelle gouvernance, mesurée :** cette unité **n'exige aucun acte du propriétaire** sur la base. Ouvrir l'enum est une écriture **additive en code** ; la base, elle, ne refuse aucun nom. Écart avec `043`/`044` : là il avait fallu DROP + ADD une `CHECK` de `crm_deals.stage` (acte **D-1**, accord daté). Ici, rien de tel — et c'est écrit **avant** de le promettre, pas découvert en cours de route |
| 4 | § 8.1 : « ERD depuis `information_schema` » | Matière en base : **45** tables · **522** colonnes · **93** FK · **118** colonnes de FK (probe § 5). Le **patron de lecture existe et est prouvé** : `src/app/api/runtime/diagnostic/route.ts:98` fait `SELECT table_name FROM information_schema.tables WHERE table_schema = 'public'`, avec `withTimeout(…, 8000)` ; son commentaire date la pratique (« liste **RECALÉE** sur la base réelle », feature 014) | **Aucune écriture** n'est nécessaire pour générer un ERD : la donnée est déjà là, et le dépôt sait déjà la lire en lecture seule. Le reverse (colonnes + FK + types) est à écrire **sur le même patron**, pas en improvisant un client |
| 5 | § 8.1 : « C4 depuis l'inventaire des routes » | **77** voies API inventoriées par la probe (§ 7) — et `find src/app/api -name route.ts` rend **77** aussi. Les deux comptages **coïncident** | Le C4 est une **projection** de l'inventaire, pas une troisième source de vérité. Le dénominateur est déclaré **ici**, dans le spec, avant l'écriture : **77**, et non un nombre arrondi après coup |
| 6 | § 8.2 : « MCD **et** MLD — deux vues du même modèle, **jamais deux sources** » | **Une seule** source du modèle existe : `src/lib/db/schema.ts` (drizzle) + **29** fichiers `drizzle/*.sql` | L'atelier **ne peut pas** devenir une deuxième source du schéma réel. Deux usages **distincts et nommés** : (a) le **modèle du client** (entités d'un projet, sans rapport avec le schéma de Kelyos) → l'atelier en est **l'auteur** ; (b) la base **de Kelyos** → l'atelier n'en est que **lecteur** (reverse). Les confondre produirait un éditeur qui croit modifier la base |
| 7 | § 8.2 : « Générer le DDL SQL + le schéma Drizzle — génération + **diff relu** avant écriture » | Toute écriture DDL dans la base Neon de l'atelier exige la **confirmation explicite datée du propriétaire** (règle jouée le 04/11 pour `0031`/`0032`, avec ses deux `log/v8-apply-*.log` et leur 2ᵉ course `SKIP`). La voie d'écriture de fichiers existe et est **gouvernée** : `file.write`, palier haut, approbation par pas (feature 045, `scripts/verify-approval-live.ts`) | **Cette unité produit du texte et un diff, elle n'exécute rien.** Le `diff` est **relu par un humain** ; l'exécution et l'écriture dans `drizzle/` relèvent d'un **autre** mandat (et d'un acte daté). Un moteur qui appliquerait sa propre génération serait la route hors gouvernance que `C-102` vient de radiater |
| 8 | § 8.2 : « Drizzle existe, **18 fichiers** de migration » | Mesuré le 04/11/2026 : **29** fichiers `drizzle/*.sql` | **Phrase fausse, corrigée en place et non effacée** (invariant 14) dans `docs/PRODUIT-APPS-ET-FONCTIONS.md` § 8.2, avec son motif et sa date. Le dénominateur d'aujourd'hui (**29**) entre dans cette spec ; le laisser à 18 ferait planifier une génération contre un inventaire rêvé |
| 9 | § 8.1 : « bibliothèque de gabarits FR + **validation de syntaxe avec erreur utile** » | Les six natures demandées : « classes UML, séquence, cas d'usage, flux, C4, ERD ». Sur le langage Mermaid, **cinq** ont une syntaxe (`classDiagram`, `sequenceDiagram`, `flowchart`/`graph`, `erDiagram`, et C4 par `C4Context`/`flowchart`-based) ; « **cas d'usage** » n'a **aucune** syntaxe Mermaid native | **Écart dit avant l'écriture, pas après** (§ 6 et décision **D-1**) : soit on **déclare** le cas d'usage hors périmètre, soit on écrit un **second** moteur de mise en page (ellipses + associations) qui n'est plus Mermaid. Le produit tranche ; l'agent ne décrète pas un deuxième moteur en silence |
| 10 | Le LLM n'est pas le moteur | `docs/CHAINE-PRODUCTION-CLIENT.md` § 5 : le modèle « propose une structure de diagramme (le **texte** Mermaid), **que l'atelier rend et valide** », et « ne produit **aucun** » montant | **La validation déterministe et locale est le garde-fou du hub** `specs/042` : si le rendu est fait par le modèle, plus rien ne dit si le texte est correct. Le moteur est donc **local, sans appel réseau**, et son verdict est **rejouable en test** |
| 11 | § 8.1 : « Exporter — SVG **+ PNG** » | Dépendances de rendu graphique présentes dans le dépôt : **`@playwright/test`, `puppeteer-core`** (probe § 8) — donc **navigateur**, pas de rasteriseur pur JS installé | **PNG sans dépendance nouvelle** : le SVG est produit par notre moteur, le PNG est **rastériqué côté client** par l'API Canvas (`Image` → `canvas.drawImage` → `toBlob`) dans le navigateur qui affiche déjà l'atelier. Zéro service externe, zéro dépendance ajoutée, et le chemin est **prouvé en E2E** puisque Playwright est le navigateur |
| 12 | Le catalogue doit-il recevoir un moteur « atelier » ? | Le catalogue rend **31** moteurs, `legacyNumber` de **1** à **30** plus `integrity-engine` (`null`) ; **aucun** id ne porte `diagram`, `atelier`, `schema` ni `maquette`. Le registre des moteurs (`docs/PLAN-ET-REGISTRE-MOTEURS-KELYOS.md`) n'en nomme pas non plus | **Cette unité livre une APPLICATION (§ 8 du doc produit), pas un moteur `#31` inventé.** L'entrée à réviser — par la mesure, après preuve — est `#25 artifact-document` (`PROVEN` / **`PROVEN-LIVE`**, `skillRefs` portant **déjà** `mermaid-expert`) dont la persistance est le chemin de sortie des diagrammes |
| 13 | La ligne de chaîne qui nomme l'atelier | `docs/CHAINE-PRODUCTION-CLIENT.md:189` : « propose une structure de diagramme (le **texte** Mermaid), que l'atelier **`#30`** rend et valide » | **Fausse référence, corrigée en place** (invariant 14) : le moteur `#30` est `pipeline-suivi-echeances` (`src/lib/catalogue/engines.ts`), et l'atelier diagrammes **n'a pas de numéro de moteur**. La phrase désignait l'**unité** `specs/030`. Laisser `#30` aurait envoyé la prochaine unité chercher un moteur de rendu dans une entrée de pipeline |
| 14 | Peut-on déjà parler de cette application ? | La grammaire vocale **dérive** de la liste des applications : `src/lib/voice/commands.ts:275` construit le libellé `Ouvrir ${APP_MAP[appId].name}` à partir de `APPS` ; les `VOICE_COMMAND_KINDS` sont gelées par **nature de geste**, pas par application | Ouvrir `diagrammes` dans `apps.ts` la rend **automatiquement dictable** — mesuré, pas espéré. La **preuve** de ce fait est un test de l'unité (§ 8, `SC-007`), pas une promesse |

## 2. Ce que cette unité interdit qu'on se raconte

- **Rendu local ne veut pas dire « Mermaid complet ».** Mermaid est un langage de plusieurs centaines de
  lignes de grammaire avec des moteurs de mise en page (dagre-elk). Cette unité livre un **sous-ensemble
  borné et nommé**, et **refuse** tout ce qui est hors du sous-ensemble **en nommant la ligne et le mot**.
  Une fausse réussite silencieuse (rendre un rectangle vide là où la syntaxe n'est pas comprise) est
  exactement le défaut que le dépôt appelle « un écrit qui ment le lendemain ».
- **Un diagramme n'est pas une vérité de base.** Le rendu est une **vue** d'un texte ; l'ERD généré depuis
  `information_schema` est une **photographie datée** de la base, horodatée dans l'artefact, jamais un état
  à maintenir.
- **Le diff n'est pas une application.** Générer du DDL est une fonction ; l'exécuter est un **acte** du
  propriétaire. Rien ici n'appelle `neon()` en écriture.
- **Le PNG n'est pas une capture d'écran.** C'est le même SVG rastérisé ; si les deux ne se correspondent
  pas, le rendu a un défaut, et le test le dit.
- **Aucun modèle externe, aucun fournisseur nommé par l'agent.** La chaîne de production parle d'un LLM
  (`#19`) qui **propose** ; l'atelier, lui, **ne fait aucun appel réseau** (FR-013, prouvé par le même genre
  de garde `absence-io-*.test.ts` que `specs/044`).
- **Pas de label de clôture volé** (invariant 15) : « l'écran existe et rend » ne devient « LIVRÉ-PROUVÉ »
  que si la preuve live et les huit portes sont vertes, et la **recette humaine** des écrans reste, comme
  pour `043`/`044`, une limite **nommée** tant qu'un œil n'a pas vu.

## 3. Parcours visés

| # | Parcours | Ce qui se passe | Preuve |
|---|---|---|---|
| P1 | Écrire et rendre | L'utilisateur ouvre l'application **Diagrammes** (dock + clavier + voix), choisit une nature parmi les **cinq** tenues, saisit (ou laisse saisir par le hub) un texte, l'atelier **valide** puis **rend** en SVG dans la fenêtre | test de rendu (chaîne de caractères SVG exacte sur des cas d'école) + E2E |
| P2 | Erreur utile | Le texte est faux : le rendu **ne part pas** en rectangle vide ; l'atelier nomme **ligne**, **colonne**, **mot attendu**, et le diff de l'erreur est **sttable** en test | tests de refus, un par famille de faute |
| P3 | Persister et rejouer | « Enregistrer » écrit un **artefact** `type: "diagram"` par la voie existante `/api/artifacts` (`mission:write`, tenant-first), avec sa **version** ; le recharger depuis un autre tenant est **refusé nommément** | tests de store + route + preuve live en base |
| P4 | Générer depuis la base (reverse) | « ERD de la base » : lecture **seule** d'`information_schema`, rendu d'un `erDiagram` borné, horodaté ; aucune écriture | preuve live + test que la voie ne **sait pas** écrire |
| P5 | Modèle du client → MCD/MLD | L'utilisateur pose **entités + attributs + cardinalités** ; l'atelier rend **deux vues** du **même** modèle, refuse une cardinalité incohérente **avec motif**, et produit le **texte** DDL + Drizzle en **diff** | tests du modèle pur + E2E |
| P6 | Exporter | Téléchargement **SVG** et **PNG** du même rendu | E2E (les deux octets-sortie comparés par dimensions) |

## 4. Exigences fonctionnelles

**Rendu (le moteur local)**

- **FR-001** — Un analyseur **déterministe** (aucun appel réseau, aucun `eval`) lit le texte Mermaid et rend
  un objet de modèle (nœuds, arêtes, acteurs, fragments). Le module est **pur** : mêmes entrées → mêmes
  sorties, et c'est ce qui rend FR-002 testable sans navigateur.
- **FR-002** — Un rendu **SVG** à partir de l'objet de modèle, avec une **mise en page maison bornée** par
  nature (flux : rangs ; classes : grille ; ER : entités colonnes ; séquence : acteurs en tête + messages
  datés ; C4 : conteneur/Composant en niveaux). La géométrie est **calculée** (largeurs dérivées du texte),
  jamais stockée en dur par diagramme.
- **FR-003** — **Sous-ensemble nommé** : les cinq natures tenues sont déclarées dans une constante du dépôt
  (aucune liste vivante dans un composant), et **toute** syntaxe hors liste produit un refus **au lieu** d'un
  rendu partiel.
- **FR-004** — **Validation avant rendu** : une source invalide ne produit **aucun** SVG ; l'erreur porte
  `ligne`, `colonne`, `mot attendu`, et le texte fautif reste visible tel quel dans l'éditeur (pas de
  correction silencieuse).
- **FR-005** — **Sécurité de sortie** : tout texte de nœud est **échappé** pour l'attribut et le contenu SVG ;
  aucun `foreignObject`, aucun `xlink:href` externe, aucun schéma d'URL autre que `https:`/`http:`/`#`
  n'est accepté (refusé sinon). Le rendu ne reçoit **jamais** le texte par `dangerouslySetInnerHTML` :
  l'arbre est construit par `createElement` ou inséré comme **SVG inline échappé**.
- **FR-006** — **Accessibilité RGAA** : le SVG porte `role="img"` + `<title>` + `<desc>` issus du nom et de la
  nature du diagramme ; une alternative textuelle (liste des nœuds et arêtes) est rendue pour les
  technologies d'assistance ; les couleurs de remplissage respectent le **contraste** déjà défini par les
  jetons du dépôt.

**Persistance (réemploi, pas voie nouvelle)**

- **FR-007** — Le contrat d'artefact est **ouvert** à `diagram` (et `schema_model` pour FR-011) dans
  `ArtifactSaveSchema.type`, **additivement** : les six valeurs existantes gardent leur sens, et **aucune**
  migration de base n'est écrite (mesure : pas de `CHECK` sur `artifacts.type`).
- **FR-008** — Sauvegarde, relecture et versionnement passent **uniquement** par `/api/artifacts`
  existante (scopes `mission:read` / `mission:write`, tenant-first, `content` non vide, `checksum`
  SHA-256, `version`) — aucune route `atelier/*` pour la persistance.
- **FR-009** — Un diagramme est **rattaché au projet d'atelier** quand le projet existe : la colonne
  `project_id` (FK `ON DELETE CASCADE`, relue en base) est posée ; sans projet, l'artefact est sauvé **sans**
  rattachement Inventaire, et l'écran le dit. Le dépôt de Kelyos lui-même **n'est jamais** écrit par
  l'atelier (frontière fixée par `specs/039`).
- **FR-010** — Isolation : un tenant ne **voit pas**, ne **charge pas** et ne **modifie pas** le diagramme
  d'un autre tenant ; la voie de relecture refuse **par construction** l'identifiant d'un artefact
  hors-tenant (`not_found` nommé, pas `forbidden` interprétable comme une existence).

**Schémas (MCD/MLD → SQL)**

- **FR-011** — Un **modèle d'entités** (entités, attributs, types, cardinalités) éditable, persisté comme
  artefact `type: "schema_model"`, **source unique** dont le MCD et le MLD sont **deux projections** — pas
  deux documents que l'on peut désynchroniser.
- **FR-012** — **Validation bloquante** du modèle : cardinalité impossible, attribut sans type, entité
  sans identifiant, nom réservé SQL, clé étrangère vers une entité inexistante → refus **motivé**, aucune
  génération.
- **FR-013** — Génération de **texte** : DDL PostgreSQL (`CREATE TABLE`, contraintes, index) **et**
  `drizzle-core` (`pgTable`), plus **diff** lisible contre le fichier existant si l'utilisateur nomme une
  cible. Le module est **pur** (chaîne en, chaîne out) et **ne déclenche aucun appel réseau** — testé comme
  tel.
- **FR-014** — **Reverse** en lecture seule : `information_schema` du tenant → modèle → `erDiagram`,
  horodaté. Le code de cette fonction **ne contient aucun** `INSERT`/`UPDATE`/`DELETE`/DDL, et une garde le
  vérifie par lecture du module (patron `absence-io-*.test.ts`), pas par une promesse dans un commentaire.

**Surface**

- **FR-015** — Une application **`diagrammes`** dans `src/lib/apps.ts` (nom FR, icône, tailles, `dock: true`),
  sa fenêtre, et son ouverture **par la voix** via le mécanisme dérivé mesuré (§ 1 ligne 14).
- **FR-016** — Deux surfaces de saisie dans la fenêtre : **source texte** (avec la liste d'erreurs) et
  **rendu** ; plus les actions « enregistrer », « recharger la dernière version », « ERD depuis la base »,
  « exporter SVG », « exporter PNG ». Aucun bouton ne **laisse entendre** une écriture en base que la voie
  ne fait pas (pas de « Appliquer le DDL »).

## 5. Décisions

| id | Question | Choix retenu (et pourquoi) | Ce que ça écarte |
|---|---|---|---|
| **D-1** | « cas d'usage » (pas de syntaxe Mermaid native) | **Hors périmètre, dit** — la nature est listée comme `NON TENU` dans la constante de natures et l'écran l'affiche **grisé avec le motif** | Écrire un second moteur de mise en page (ellipses/associations) **sans** le demander : ce serait un nouveau dénominateur, pas une fonction livrée |
| **D-2** | Mermaid complet ou sous-ensemble ? | **Sous-ensemble borné et nommé**, refus utile au-delà | Un parser « approximatif » qui rend quelque chose : la fausse réussite |
| **D-3** | Où vivent les diagrammes ? | **`artifacts`** (voie `#25`, `PROVEN-LIVE`), enum ouvert en code | Une table `atelier_diagrams` : doublon de `content`/`version`/`checksum`, et une écriture en base sans besoin mesuré |
| **D-4** | Écrit-on une migration pour le type ? | **Non**, mesuré : aucun `CHECK` sur `artifacts.type` en base | Un acte du propriétaire inutile — et l'illusion que la base valide ce que seul le code valide |
| **D-5** | PNG | Rasterisation **navigateur** (Canvas), même source SVG | Ajouter une dépendance de raster (non présente dans les **30** mesures) ou un service externe |
| **D-6** | Le DDL généré est-il appliqué ? | **Jamais** par cette unité ; texte + diff, décision humaine, acte daté si écriture | Le route qui écrit dans la base sans gouvernance (`C-102`/`C-125` ont radié ce genre de défaut) |
| **D-7** | MCD **et** MLD = deux sources ? | **Un** modèle, **deux** projections, testées comme telles | Deux artefacts que rien n'empêche de diverger (le § 8.2 l'interdit textuellement) |
| **D-8** | Nouveau moteur catalogue ? | **Non** ; application, et `#25` révisé par la mesure si ses limitations bougent | Inventer un `#31` et un dénominateur qui n'existe pas dans le registre des moteurs |
| **D-9** | Le hub `specs/042` appelle-t-il l'atelier ? | **Oui, en aval** : c'est lui qui dictera les textes ; ici les voies/rendus sont prêts et **prouvés sans lui** | Le hub branché sur une interface vide (`docs/CHAINE-PRODUCTION-CLIENT.md` § 7, ligne 6) |

## 6. Écarts dits (avant l'écriture, pas après)

| # | Écart | Comment il se manifeste | Conduite |
|---|---|---|---|
| E1 | Le produit demande « cas d'usage » | Aucune syntaxe Mermaid native | **D-1** : hors périmètre **affiché**, pas supprimé de la liste produit |
| E2 | Le produit dit « moteur Mermaid local » | **Aucune** dépendance mermaid dans les 30 | Sous-ensemble **FR-003**, refus utile **FR-004** ; la limite est écrite **à côté** du label, pas effacée |
| E3 | Le doc produit date les migrations à **18** | Mesuré **29** | Corrigé en place avec sa date (invariant 14) |
| E4 | La chaîne cite l'atelier comme moteur **`#30`** | `#30` = `pipeline-suivi-echeances` | Corrigé en place : l'atelier est une **unité/application**, pas un moteur |
| E5 | Le SVG vient d'un texte saisi | Vecteur XSS classique | **FR-005** + test de rejet (`script`, `foreignObject`, `javascript:`) |
| E6 | `specs/039` a ouvert « l'atelier » comme **espace confiné** | Deux sens du mot « atelier » (lieu d'exécution / applications d'atelier) | Noms distincts à l'écran : l'espace reste **Espaces**, l'application est **Diagrammes** ; le rattachement passe par `project_id`, mesuré en base |
| E7 | Aucune `CHECK` sur `artifacts.type` | Un nom de type inattendu peut entrer **par une autre voie** que le zod (écriture directe, futur code) | La borne est **déclarée** comme étant dans le code (§ 1 ligne 3) ; la décision d'en poser une en base est **au propriétaire**, pas à l'agent (elle serait non additive) |
| E8 | Le socle est à **3146** tests et la porte 7 à **90** | Cette unité ajoute des tests **et** des E2E | Les bornes **montent** : la verte d'aujourd'hui est recalculée, pas recopiée ; toute dérive du **dénominateur** est dite (comme le +210 attribué de `C-123`) |

## 7. Effet sur l'écran (invariant 11)

**Ce qui apparaît** : une onzième→**douzième** application dans le dock, **Diagrammes**, avec (a) un volet
**source** éditable, (b) un volet **rendu** SVG, (c) la **liste d'erreurs** ligne/colonne/mot attendu, (d) les
actions *enregistrer / recharger / ERD depuis la base / exporter SVG / exporter PNG*, (e) pour la partie
schéma, un **canevas d'entités** avec ses deux vues **MCD** et **MLD** et son **diff** de DDL en texte.
**Ce qui change ailleurs** : la voix accepte « **Ouvrir Diagrammes** » sans grammaire nouvelle (mécanisme
dérivé de `APPS`, § 1 ligne 14) ; les **réglages** et l'**Inventaire** voient apparaître les artefacts de
types `diagram` / `schema_model` — trois lignes `doc` en base aujourd'hui, aucune régression de lecture
attendue, et c'est un point de preuve, pas une hypothèse.
**Ce qui n'apparaît PAS** : aucun bouton « appliquer », aucune écriture dans `drizzle/`, aucun panneau
laissant croire que le DDL est joué, aucun service externe dans le réseau de la page.

## 8. Critères de succès

| id | Critère | Comment il est **joué** |
|---|---|---|
| **SC-001** | Le rendu est **déterministe** : le même texte produit **le même** SVG | tests purs, comparaison de chaînes sur les cinq natures (aucune dépendance à l'horloge ni au hasard dans le module) |
| **SC-002** | Toute syntaxe hors sous-ensemble est **refusée en nommant** ligne, colonne, mot attendu | ≥ **12** cas de refus, un par famille (nature fermée, arête sans cible, acteur sans message, type inconnu, entité sans identifiant, cardinalité impossible…) |
| **SC-003** | Le rendu d'un texte **hostile** ne produit aucun exécutable : `script`, `foreignObject`, `javascript:`, `on*` sont **absents** du SVG et **dits** dans l'erreur | garde de sécurité + test de la chaîne de rendu |
| **SC-004** | Un diagramme sauvé **se relit**, avec sa **version** et son `checksum`, dans son tenant ; **un autre tenant ne le voit pas** | tests de store + de route + **preuve live** en base (`scripts/verify-atelier-live.ts`), résidu compté à **0** |
| **SC-005** | MCD et MLD sont **deux projections d'un seul modèle** : modifier le modèle change les deux vues, et **aucun** état propre à une vue n'existe | test croisé (même modèle → deux rendus) + absence de champ de mise en page dans le modèle |
| **SC-006** | La génération **n'écrit rien** : aucun `INSERT`/`UPDATE`/`DELETE`/DDL dans les modules de génération ni dans la voie de reverse | garde par lecture des modules + `grep` du journal de preuve live |
| **SC-007** | « Ouvrir Diagrammes » est **dictable** et **accessible au clavier** | test de grammaire vocale dérivée + E2E clavier (focus, `aria-label`, pas de piège) |
| **SC-008** | Huit portes vertes dans l'ordre : `tsc` à froid **0**, `eslint` **0 erreur / 48 warnings** (borne), socle ≥ **3146** avec écart **attribué**, intégrations + `race-atomicity` + **audit catalogue `total : 0`**, Playwright entière **0 failed**, puis `next build` **`BUILD_EXIT=0`** avec le **dénominateur de routes recalculé** | logs `log/v9-gate-*` ; le nombre de voies API attendues est **écrit avant** le jeu (FR-016 en ajoute au moins **une** pour le reverse : **77 → 78**, et l'écart est nommé s'il diffère) |
| **SC-009** | L'unité est **consignée** : `C-109` à son état réel (jamais au-delà), `P073` au REGISTRE avec ses limitations nommées, une ligne de journal § 5, et les **totaux recalculés par la sonde** (`log/v0-totaux.mjs`), pas recopiés | relecture des deux registres + sortie de la sonde dans le log |

## 9. Done When

1. `/speckit.plan` puis `/speckit.tasks` joués **après** l'admission (FR-004 : l'inscription au REGISTRE est
   **antérieure** au plan — c'est fait le 04/11/2026).
2. Le moteur pur (analyseur + modèle + SVG) écrit, avec ses refus nommés et ses cas d'école vertes.
3. `diagram` / `schema_model` ouverts dans le contrat d'artefact, **sans** migration (et c'est vérifié en
   base, pas supposé).
4. Les deux voies gouvernées (persistance par réemploi, reverse en lecture seule) écrites avec scopes,
   tenant-first, enveloppement des erreurs.
5. L'écran monté : dock, fenêtre, deux volets, erreurs, actions, MCD/MLD + diff.
6. La preuve live jouée (`scripts/verify-atelier-live.ts`) avec résidu **0**, et les deux specs E2E (P1/P5)
   vertes en navigateur réel.
7. Les huit portes vertes dans l'ordre, l'audit catalogue à `total : 0`, et le statut du catalogue (`#25`)
   révisé **par la mesure** s'il le doit — sinon **laissé tel quel** et le motif écrit.
8. Consigne : `C-109`, `P073`, journal § 5, totaux par la sonde, effets d'écran datés.

## 10. Hors périmètre (dit, pas tu)

- **`specs/032`** (maquettage : canevas, jetons, bibliothèque, export TSX/Tailwind) et **`specs/031`**
  (Gantt/Kanban) — le § 9 du doc produit les place **après** cette vague ; `032` dépend de `030` pour les
  jeux de composants, pas l'inverse.
- **L'application du DDL** à une base, l'écriture dans `drizzle/`, tout acte d'exécution : acte du
  propriétaire, daté, hors de cette unité (**D-6**).
- **Cas d'usage** (**D-1**) et **Mermaid complet** (**D-2**).
- **Un fournisseur, un modèle, un service de rendu externe** : nommés par le propriétaire, jamais par
  l'agent — et non requis ici.
- **La recette humaine** des nouveaux écrans : comme pour `043`/`044`, Playwright prouve le parcours, pas
  l'œil.
- **Le hub** `specs/042` : il **consomme** cette unité (et `#29`/`#30`), il n'est pas écrit ici.
- **Un moteur catalogue `#31`** : **D-8** — pas d'invention de dénominateur.
