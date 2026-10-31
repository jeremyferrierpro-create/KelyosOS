# Registre des chantiers — KelyOS

<!-- Source de vérité de la CONSTRUCTION.
     Trois registres, trois rôles, aucun doublon :
       · specs/CHANTIERS.md  → où en est chaque chantier (étapes, phases, tests)  ← CE FICHIER
       · specs/REGISTRE.md   → index des unités (P001…), statut par unité, défauts mesurés
       · docs/PRODUIT-APPS-ET-FONCTIONS.md → ce que le produit doit être (carte produit)
     Ce registre est lu en ENTIER au début et à la fin de chaque chantier (§1.1). -->

## 1. Protocole

### 1.1 Deux analyses obligatoires

| Moment | Ce qui est fait | Preuve laissée |
|---|---|---|
| **Ouverture** | Relire ce registre **en entier** — pas seulement le chantier visé : un chantier voisin peut dépendre de lui ou l'invalider. Vérifier les dépendances, ouvrir les étapes, écrire **les tests attendus avant le code**, passer le statut à `EN COURS`. | Une ligne au **journal §5** + les étapes inscrites en §3/§4 |
| **Clôture** | Cocher les phases, écrire les **chiffres réels** (tests exécutés, OK/KO), nommer chaque preuve, reporter **tout reste** dans un chantier nouveau. | Une ligne au **journal §5** + statut `LIVRÉ-PROUVÉ` / `LIVRÉ-CONTRAT` |

**Aucune clôture n'est prononcée sans :** `tsc` EXIT 0 · suite unitaire verte sans
régression · E2E si l'écran change · une preuve live **nommée** (script + résultat) ·
`specs/REGISTRE.md` mis à jour. Un reste non écrit est un reste oublié : il **doit** devenir
un chantier.

### 1.2 Les huit phases — identiques pour tous les chantiers

| Phase | Nom | Contenu | Sortie exigée |
|---|---|---|---|
| **P0** | Admission | Inscription ici **et** dans `specs/REGISTRE.md` avant tout plan (règle FR-004) | deux lignes de registre |
| **P1** | Spécification | `spec.md`, décisions, critères d'acceptation, 0 `NEEDS CLARIFICATION` | `spec.md` |
| **P2** | Plan + contrat | `plan.md`, `contracts/`, alternatives rejetées | `plan.md` |
| **P3** | Modèle | migration **additive**, contraintes `CHECK`/FK composites, portées serveur | `.sql` + portées |
| **P4** | Serveur | dépôt tenant-first, routes **gouvernées**, client **pur** fail-fermé | routes + client |
| **P5** | Écran | vue **additive**, états vide / erreur / `blocked` **dits** | capture ou preuve navigateur |
| **P6** | Tests unitaires | modules purs + contrats de route + **un test de refus par garde** | fichier de test |
| **P7** | E2E / preuve live | navigateur réel ou base réelle, **résidu 0** | script + sortie |
| **P8** | Clôture | registres, catalogue moteurs, ADR, `converge` | ligne de journal |

### 1.3 Règles des tests

1. **Une étape de code = au moins un test unitaire.** Une étape sans test n'est pas une étape.
2. **Un écran touché = un E2E.** Pas de « je l'ai vu à l'écran » : le script le voit.
3. **Une garde sans test de refus n'existe pas.** Refuser est un comportement : il se prouve
   (mention manquante → refus nommé ; portée absente → 403 ; connecteur absent → `blocked`).
4. **Les chiffres sont cités, jamais arrondis vers le haut.** « 2094 verts » se vérifie ;
   « ça passe » ne se vérifie pas.
5. **Un test qui échoue ne s'assouplit pas.** Il se corrige, ou l'assertion est expliquée.

### 1.4 Statuts

`À OUVRIR` · `EN COURS` · `BLOQUÉ` (dépendance externe nommée) · `LIVRÉ-PROUVÉ` ·
`LIVRÉ-CONTRAT` (artefact présent, exécution non revécue) · `DETTE-TRAÇABILITÉ` (livré avant
ce registre, phases et tests non reportés).

---

## 2. Tableau maître

| id | Chantier | Unité | Statut | Étapes | Phases OK | Tests unit | E2E |
|---|---|---|---|---|---|---|---|
| C-100 | Ce registre (initialisation) | ce fichier | **EN COURS** | 6 | P0–P2 | 0 (documentaire, déclaré) | — |
| C-101 | Défaut mesuré D-FK-01 | voir `REGISTRE.md` | À OUVRIR | à écrire à l'ouverture | — | à écrire | à écrire |
| C-102 | Défaut D-FK-02 — **quatre** routes sensibles hors gouvernance (dont `/api/settings`) | — | À OUVRIR | 5 | — | 4 refus (401/403/suppression/settings) | 1 (Réglages) |
| C-103 | Défaut D-FK-03 — facturation non conforme | → **absorbé par C-106** | FUSIONNÉ | — | — | — | — |
| C-104 | Passerelle de connecteurs gouvernés | `specs/025` | **EN COURS** (spécifié, planifié) | 8 | P0–P2 | 5 | 1 |
| C-105 | Voix locale continue / barge-in | `specs/026` | **BLOQUÉ** (aucun moteur local) | — | P0 | — | — |
| C-106 | **CRM/ERP conformes Europe** (e-facture, taxes, mentions) | `specs/027` | **EN COURS** (P0-P2 faits · **P3 modèle et P4 entreprise livrés** · **P9 socle sémantique EN 16931 complet CODÉ + gates verts + preuves LIVE rejoues le 31/10** · **P10 UI CRM/ERP + PDP préparée le 31/10 (T043–T047)** · **recette humaine du 31/10 (T048) : 14/14 étapes, 0 erreur console**) | 23 | P0–P2 · P3 partiel (`0022`+`0023` appliqués) · P9 livré en code (`0025` déclarée + Phase 1, tables additives **exercées en live**) | 21 attendus · **2 exécutés** (20, 21) + le 19 **partiel** + 7 cas `form-reload` hors plan · lot P9 : **+6 unitaires** additifs (`party-input`, `pdf-invoice`) — suite **2431 passed** (mocks) · P10 **+7** `pdp` → **2438 passed** · recette **+6** `party` → **2444 passed** + **`verify-einvoicing-live.ts` étendu 12 étapes vertes, résidu 0, `REAL_EXIT=0`** | **3 E2E exécutées en live le 31/10** (E2E‑1 I1/I2/I3, E2E‑2 V1/V2/V3, E2E‑3 S1..S6 = **12 jambes vertes, `PW_EXIT=0`**) + **démonstration navigateur humaine** (`test@kelyos.io`, captures `p1-*.png`…`p5-*.png`) · P10 : dock « ERP », CRM « Nouveau client » checklist verte, ERP Facturation+PDP, captures `.verify-00…08-*.png` · **recette humaine 14/14** (CRUD complet, identité **relue** depuis le serveur après création, modification, suppression), captures `.acc-00…13-*.png`, **0** erreur console, **0** HTTP ≥ 400 |
| C-107 | Coquille conversationnelle (E-1 → E-6) | `specs/028` | À OUVRIR | 7 | — | 5 | 2 |
| C-108 | Messagerie Gmail de bout en bout | `specs/029` | À OUVRIR | 8 | — | 5 | 1 |
| C-109 | Atelier — diagrammes + schémas | `specs/030` | À OUVRIR | 7 | — | 4 | 1 |
| C-110 | Atelier — planification (Gantt/Kanban) | `specs/031` | À OUVRIR | 7 | — | 4 | 1 |
| C-111 | Atelier — maquettage | `specs/032` | À OUVRIR | 8 | — | 4 | 1 |
| C-112 | Atelier — codage multi-fichiers | `specs/033` | À OUVRIR | 7 | — | 4 | 1 |
| C-113 | Registre d'actions + voix 100 % + paliers | `specs/034` | À OUVRIR | 7 | — | 6 | 2 |
| C-114 | Atelier — déploiement | `specs/035` | À OUVRIR | 7 | — | 5 | 1 |
| C-115 | Cerveau local dans l'Assistant | `specs/036` | À OUVRIR | 6 | — | 3 | 1 |
| C-116 | Ingestion de fichiers (Files → RAG) | `specs/037` | À OUVRIR | 6 | — | 3 | 1 |
| C-117 | **CRM complet** (sociétés, activités, tâches, doublons, consentement, import/export) | `specs/038` | À OUVRIR | 12 | — | 8 | 2 |

**Total ouvert : 17 chantiers** (2 en cours, 1 à cadrer, 1 bloqué, 13 à ouvrir) **· 124 étapes ·
80 tests unitaires attendus · 18 E2E attendus.**

Ces nombres sont des **engagements**, pas des estimations : ils se mettent à jour à chaque
ouverture, jamais à la baisse sans justification écrite. La somme est vérifiable **ligne à
ligne** contre le tableau ci-dessus — c'est le seul intérêt d'un total.

---

## 3. Détail des chantiers proches

Seuls les chantiers à moins de deux ouvertures sont détaillés. Les autres sont ouverts **par
écriture de leurs étapes** (§1.1), pas par improvisation.

### C-106 — CRM/ERP conformes Europe (`specs/027`)

**Mandat :** « le CRM doit être un vrai CRM avec toutes les informations obligatoires pour les
particuliers **et** les professionnels ; l'ERP reprend le relais avec taxes, TVA, obligations
légales ; les deux doivent être **100 % adaptables à l'Europe** ».

| # | Étape | Phase | Tests attendus |
|---|---|---|---|
| 1 | **Identité du vendeur** sur `kernel_tenants` (20 colonnes, pays, SIREN, TVA, RCS, capital, IBAN, TVA sur les débits, langue) | P3 | unité : émission sans pays → `seller_country_missing`, **aucun** repli sur `FR` |
| 2 | **Partie** (`crm_contacts` étendue) : `party_type`, nom, prénom, civilité, forme juridique | P3 | unité : `individual` sans nom refusé ; `company` sans forme refusée ; particulier sans SIREN **complet** |
| 3 | **Identifiants fiscaux en lignes** (`crm_party_tax_ids`) | P3 | unité : unicité (partie, schéma) ; un client belge n'a pas de SIREN et n'en réclame pas |
| 4 | **Adresses en lignes** (`crm_party_addresses`, rôles) | P3 | unité : une seule `billing` ; `delivery` ≠ `billing` accepté |
| 5 | **Devises** (`ref_currencies`) : code, unité mineure, symbole | P3 | unité : EUR/BGN/HUF (unité 2) acceptés ; JPY refusé nommément |
| 6 | **Packs pays** (`ref_country_packs`) : devise, langue, régime, formats, **motif de numérotation**, statut, **source obligatoire** | P3 | unité : pack sans source impossible ; pays sans pack → refus nommé |
| 7 | **Taux en données** (`ref_tax_rates`) : `kind` légal (`standard`…`parking`) + **bornes de la directive** art. 97/98 | P3 | unité : `standard 100` refusé ; `parking ≥ standard` refusé ; `zero 0` accepté |
| 8 | **Semences sourcées** `FR` (20/10/5,5/2,1/0) et `BE` (21/12/6/0, codes R03 à R00) | P3 | base : les bornes de l'étape 7 **valident** les 9 lignes, sinon la migration échoue |
| 9 | **Mentions** `erp_documents` + `tax_rate_id` + backfill FR + **retrait** du `CHECK` français | P3 | base : résidu de backfill = **0** ; la FK remplace la liste fermée |
| 10 | **Catégorie EN 16931** = fonction pure de (pays vendeur, pays client, statut TVA, nature) | P4 | unité : BE→DE assujetti = `K` ; FR→CH = `G` ; exonéré = `E` |
| 11 | **Numérotation par motif de pack** (`DE`/`FA` = motif du pack FR, pas du code) | P4 | unité : un pack non-FR impose son motif |
| 12 | **Complétude de partie** par type **et** par pays | P4 | unité : liste des manques nommée, jamais un booléen |
| 13 | **Garde d'émission** dans `canTransition` : `{ ok, reason, missing }` | P4 | unité : **5** refus distincts, **0** numéro consommé |
| 14 | **Gel d'identité** (`erp_document_parties`) écrit **une fois**, à l'émission | P4 | unité : modifier la partie après émission ne change **aucune** valeur du document |
| 15 | **Modèle canonique EN 16931** (`src/lib/en16931/`) | P4 | unité : aucun champ du document perdu au mapping |
| 16 | **Sérialisation CII** (Factur-X) | P4 | unité : relu par parseur indépendant, vendeur/acheteur/lignes/totaux identiques |
| 17 | **Sérialisation UBL** (Peppol) | P4 | unité : mêmes montants, catégorie `K` conservée |
| 18 | **PDF lisible** (`@pdfme/pdf-lib` 6.2.8, police embarquée avec sa licence OFL) | P4 | unité : texte extractible, `€` présent |
| 19 | **PDF/A-3 structurel** (XMP `pdfaid:part=3`, `/AF`, XML embarqué) + inspecteur | P4 | unité : `inspectPdf` prouve les 4 marques ; **ne prétend pas** la conformité (veraPDF absent) |
| 20 | **Réception** (`erp_inbound_documents`) + **transport PDP** + **écrans** + E2E + preuve live | P4/P5/P7 | unité : fichier illisible → 0 écriture ; sans compte → `blocked` |

**Hors de ce chantier, dit d'avance :** le compte **PDP** (impossible à créer par nous), la
**validation Google** (dossier), et les **calendriers nationaux** des 27 États — stockés comme
**données sourcées** par pays, jamais devinés.

#### Précision du 30/10/2026 (soir) — vendeur de test, Réglages, annuaire

KelyOS n'étant **pas immatriculé**, l'unité ne peut pas attendre une identité réelle : elle sème un
**vendeur de test** (`is_test_data`, postal `00000`, SIREN `000000000`, mention « DOCUMENT DE TEST
— NE PAS TRANSMETTRE »), ajoute la **configuration de l'entreprise dans les Réglages** et un
**pré-remplissage par annuaire**. Mesures du jour : `/api/settings` **sans garde** (10 routes sans
garde sur 60) et table `settings` **globale sans tenant** → l'identité n'y entre pas (D19) ;
`recherche-entreprises.api.gouv.fr` répond **HTTP 200 sans clé** (SIREN, forme juridique, état,
NAF, siège) ; les clés `FRANCETRAVAIL_*` existent mais **ne sont pas une source d'identité
légale** → non utilisées, scopes non vérifiés. Étapes **20 → 23**, tests **18 → 21**, E2E **2 → 3**,
portées **18 → 20** (`company:read`, `company:write`).

#### État de livraison mesuré — 30/10/2026 (soir)

Ce qui est **exécuté**, chiffres à l'appui : étapes **1 à 8** du tableau ci-dessus (migration
`0022_party_and_seller.sql` + `0023_seller_test_identity_correction.sql`, **appliquées sur Neon**,
journal `DRIZZLE_MIGRATIONS: 17`) ; identité du **vendeur** en base et **saisissable** dans Réglages
(T033) ; **annuaire** derrière `CompanyLookup` (T032) ; **vendeur de test** semé et corrigé (T030,
clause documentaire non exécutée). Preuves : `apply-0022.mjs` EXIT 0 (`VÉRIFICATION : 100 % OK`,
`21/21 colonnes`, `41 devises`, `9 taux`, `6 refus` nommés en base, résidu `0`), `apply-0023.mjs`
EXIT 0 (10/10), **122** tests unitaires du domaine entreprise sur 8 fichiers, **E2E-3 `6 passed`**,
`tsc` EXIT 0, `eslint` EXIT 0, suite complète **2216 passed / 22 skipped** (150 fichiers).

Ce qui **n'existe pas** : `src/lib/fiscal/{pack,tax,category,currency,numbering}.ts`,
`src/lib/crm/party.ts`, `src/lib/en16931/`, `src/lib/pdf/`, `assets/fonts/`, la migration `0024`,
les routes CRM `[id]` et ERP `serialize`/`inbound`/`transmit`, E2E-1/E2E-2,
`verify-einvoicing-live.ts`. Les étapes **9 à 20** sont donc **non entamées**, et D-FK-03 (facture
conforme) reste **ouvert** : rien ne s'émet encore.

**Défauts trouvés pendant la preuve** (pas après coup) : (1) l'identité de test semée par `0022` se
retrouvait **refusée par sa propre garde d'entrée** (clé de TVA fausse, IBAN de 27 caractères) —
corrigée par `0023`, IBAN/BIC remis à NULL ; (2) sous StrictMode, le **second** `GET /api/company`
au montage **écrasait la saisie en cours** de l'opérateur — mesuré par sonde, réparé par un module
pur `form-reload.ts` et verrouillé par deux assertions dans E2E-3 S2 ; (3) `apply-0022.mjs`
avait gardé l'attente d'avant-`0023` et **s'est écrasé** sur `null.length` au lieu de rester
silencieusement vert — une épreuve périmée n'est pas une épreuve, elle est remise sur la règle en
vigueur.

### C-117 — CRM complet (`specs/038`, à ouvrir)

**Pourquoi ce chantier existe.** Le propriétaire a écrit : « la partie CRM est plus complexe que tu
ne le crois ». Mesure du 30/10/2026 : `Crm.tsx` (**35,9 Ko**) n'a que **2** onglets (`contacts`,
`pipeline`), et la société d'un contact est une **chaîne de caractères** (`crm_contacts.company`) —
un client pro avec trois interlocuteurs est donc **trois sociétés distinctes**, sans adresse ni
SIREN partagés. Ce n'est pas une migration de conformité qui corrige ça.

**Périmètre mesuré à cadrer (12 étapes, 8 tests, 2 E2E) :** sociétés comme entité de plein droit
(et contacts rattachés) ; **activités** (appel, e-mail, rendez-vous, note) avec échéances ;
**tâches et rappels** assignés ; **propriétaire de la fiche** et visibilité par rôle ;
**détection de doublons** (e-mail, téléphone, SIREN) ; **consentement RGPD**, finalité et durée de
conservation ; **import/export CSV** ; **recherche et segments** ; rattachement devis/factures
(existant côté `erp_documents.contact_id`, à exposer).

**Ce que ce chantier ne réutilise pas :** `settings` (globale, non gouvernée) ; la chaîne
`company` (elle devra être **migrée** vers une FK, avec reprise des données).


### C-107 — Coquille conversationnelle (`specs/028`)

| # | Étape | Phase | Tests attendus |
|---|---|---|---|
| 1 | Dock **nommé** (libellé visible sous chaque icône) | P5 | E2E : 12 boutons, 12 libellés lisibles |
| 2 | « Big boss » dans le dock (bulle d'agent, pas seulement en haut à droite) | P5 | E2E : ouvrir l'agent depuis le dock |
| 3 | Voix **omniprésente** : orbe non bloquante, raccourci, aucune perte de focus | P5 | E2E : parler depuis 3 applications différentes |
| 4 | Réglages voix : langue, écoute continue, mot-clé, voyant permanent | P5 | E2E : activer/désactiver, voyant suit l'état |
| 5 | Mot-clé **local** (voie B) : zéro octet avant réveil | P4/P7 | preuve : mouchard réseau 60 s = 0 requête audio |
| 6 | Repli **push-to-talk** si moteur absent, message explicite | P4 | unité : moteur absent → repli dit ; **jamais** de bascule silencieuse |
| 7 | Corriger E-5 (`ERR_CONNECTION_REFUSED` intermittents) sur le port **3777** du lanceur | P7 | preuve : 10 rechargements, 0 refus |

### C-102 — Trois routes hors gouvernance (D-FK-02)

| # | Étape | Phase | Tests attendus |
|---|---|---|---|
| 1 | `/api/settings` : session obligatoire + portée + lecture seule des valeurs (jamais le secret) | P4 | 401 sans session, 403 sans portée |
| 2 | `/api/storage` : session + portée, liens signés bornés | P4 | 401 / 403 |
| 3 | `/api/dwwm` : `body.path` **supprimé** (0 appelant mesuré) ou réservé à un opérateur | P4 | refus d'un chemin arbitraire |
| 4 | Journal d'audit sur les trois | P4 | une entrée par tentative refusée |

---

## 4. Historique — chantiers clos

Reportés ici pour que rien ne disparaisse. La colonne « tests » n'est renseignée **que**
lorsqu'un chiffre a été réellement écrit dans `specs/REGISTRE.md` ; sinon `non reporté` — jamais
une estimation.

| id | Bloc | Unités | Statut d'index | Tests (source) |
|---|---|---|---|---|
| C-001 | Socle d'origine | P001 → P032 | 20 `CONTRACT-PROVEN` · 8 `NOT_PROVEN` · 3 `PROVEN` · 1 `BLOCKED` (P029) | **non reporté** → dette de traçabilité |
| C-002 | Chaînes G1 → G8, première moitié | P033 → P052 | voir `REGISTRE.md` (P040 et suivants **non relus** dans cette passe) | partiel — à reporter |
| C-003 | CRM gouverné | P053 | `PROVEN-LIVE` | 1385 verts (suite au moment de la clôture) |
| C-004 | Production gouvernée | P054 | `PROVEN-LIVE` | 158 tests production · preuve live 13 OK |
| C-005 | Outils dev gouvernés | P055 | `PROVEN-LIVE` | 1669 verts · preuve live 13 OK |
| C-006 | Réveil proactif / notifications | P056 | `PROVEN-LIVE` | 1853 verts · preuve live 14 OK |
| C-007 | Mail gouverné | P057 | `CONTRACT-PROVEN` (envoi `BLOCKED` assumé) | 1974 verts · preuve live 33/33 |
| C-008 | Parcours unique applications | P058 | `PROVEN-LIVE` | 2001 verts · preuve live 28/28 · E2E 4/4 |
| C-009 | Voix — vérité et pilotage | P059 | `PROVEN-LIVE` | 2094 verts · preuve live 25 OK · E2E 4/4 |

**Dette de traçabilité déclarée :** C-001 et C-002 ont livré du code sans inscrire leurs
étapes, phases et tests dans ce registre. Elle ne se « solde » pas par un chiffre inventé ;
elle se solde en relisant les `specs/` d'origine (étapes) quand un chantier voisin les touche.

---

## 5. Journal des analyses

| Date | Chantier | Analyse | Constat | Décision |
|---|---|---|---|---|
| 29/10/2026 | C-100 | **ouverture** | Les travaux existants (P001→P059) ne sont suivis **que** par statut, sans étapes, phases ni tests. Trois défauts mesurés (D-FK-01/02/03) ne sont rattachés à aucun chantier. Quatorze chantiers futurs connus. | Créer ce registre · fusionner D-FK-03 dans C-106 · détailler les 4 chantiers proches |
| 29/10/2026 | C-106 | **cadrage** | L'obligation e-facture est **française** dans sa forme et **européenne** dans sa trajectoire (ViDA). Un modèle à colonnes françaises serait à refaire. | Modéliser en **EN 16931**, sérialiser en Factur-X **et** UBL ; identifiants et adresses **en lignes** ; taux **en données** ; packs pays **sourcés** |
| 30/10/2026 | C-106 | **ouverture** | Mesures : `kernel_tenants` sans identité (le **vendeur** n'existe pas) ; `crm_contacts` sans adresse/SIREN/TVA ; **0** bibliothèque PDF ou XML ; `CHECK tax_bps IN (0,550,1000,2000)` + `TAX_RATES_BPS` fermé ; `canTransition` offre déjà un refus motivé ; portées `crm:*`/`erp:*` existantes. | Spec écrite (FR-001..FR-016, SC-001..SC-008, **D1..D14**) + `checklists/requirements.md` ; étape **14** ajoutée pour le PDF/A-3 (peut finir `blocked`) ; plan **non** ouvert |
| 30/10/2026 | C-106 · C-102 · C-117 | **vendeur de test + Réglages + annuaire** | `.env.local` : 34 clés, dont `FRANCETRAVAIL_CLIENT_ID`/`FRANCETRAVAIL_API_KEY`, **aucune** clé INSEE. `/api/settings` : **aucune garde** (10 routes sans garde sur **60**) et table `settings` **globale sans `tenant_id`**. `recherche-entreprises.api.gouv.fr` : **HTTP 200 sans clé**, renvoie SIREN, `nature_juridique`, `etat_administratif`, NAF, siège. CRM : `Crm.tsx` 35,9 Ko, **2** onglets, société = **chaîne**. | Vendeur de **test** semé (`is_test_data`) ; configuration entreprise sur `kernel_tenants` (**jamais** `settings`) ; annuaire derrière `CompanyLookup` (data.gouv ; France Travail **non appelé**) ; **D-FK-04** → C-102 (4ᵉ route) et **D-FK-05** → nouveau chantier **C-117** (specs/038) |
| 30/10/2026 | C-106 | **planification** — **deux décisions renversées** | (1) « tu dois télécharger une dépendance PDF » : `npm.ps1` est **bloqué** par la politique PowerShell, mais `npm.cmd` fonctionne → `@pdfme/pdf-lib@6.2.8` (publiée le **21/10/2026**) + `@pdf-lib/fontkit@1.1.1` **installées et exercées** (`attach`, `embedFont`, `€` mesuré) ; la `pdf-lib` d'origine est figée depuis le **6/11/2021**. (2) « kelyos pourrait être hors de France » : la page de la Commission ne donne pas les taux mais le **cadre** (art. 97/98 : standard ≥ 15 %, super-réduit < 5 %, parking ≥ 12 %) → des **bornes légales en base**, et les taux belges **sourcés** (SPF Finances : 21/12/6/0, codes R03 à R00). | D13 réécrite (PDF livrable), D12 réécrite (motif de numérotation **du pack**), **D14 à D17** ajoutées (réception, `kind` borné, catégorie calculée, unité mineure) ; FR-017..FR-021 ; `plan.md` + `tasks.md` (29 tâches, 2 migrations) ; chantier porté à **20 étapes / 18 tests** |
| 30/10/2026 | C-106 | **livraison partielle** — modèle + identité d'entreprise | `0022` et `0023` appliquées sur Neon (journal **17**) ; `apply-0022.mjs` EXIT 0 avec les refus **observés en base** (`23514` bornes de taux, `23505` doublon `billing` et doublon de schéma, `23503` cross-tenant) ; vendeur de test `TVA FR12000000000 · IBAN aucun · TVA sur débits=false`. Écran Réglages livré : **E2E-3 6 jambes vertes**, 122 tests entreprise, suite complète **2216 passed / 22 skipped**. Trois défauts trouvés **par les preuves** : identité de test refusée par sa propre garde d'entrée, re-remplissage destructif du formulaire sous StrictMode, épreuve `apply-0022` périmée qui s'écrase au lieu de mentir. | `tasks.md` cochée au réel (T001–T008, T010, T031, T032, T033 ; T030 partiel) ; **numérotation décalée** : la migration documentaire devient `0024` ; **20** codes de refus dans `refusal.ts` (essai `tsc` exécuté à l'appui, TS2345 cité) ; **T034 ouverte** — la distinction GE/ETI vs PME/micro du mandat n'a **aucune FR**, `/speckit.clarify` avant de coder ; D-FK-03 **reste ouvert** : rien ne s'émet encore |
| 31/10/2026 | C-106 | **socle sémantique EN 16931 complet — additif (P9, T035–T042)** | Extension **additive** (`0025`, résidu 0) : `erp_document_references`, `erp_document_allowances`, `erp_line_allowances`, `erp_document_tax_breakdown`, `erp_line_attributes`, `erp_document_attachments`, `ref_unit_codes` (semée) + colonnes (livraison/paiement/conditions/pénalités, UOM/article/origine/poids, électronique+contact, rôles gelés `ship_to`/`payee`/`tax_representative`). Modèle canonique élargi ; `assertMentions` **cœur EN 16931 + mentions FR**, premier manque nommé, jugé **à l'émission** ; CII+UBL émettent les nouveaux BG/BT ; gel `draft → sent` élargi **en une seule instruction** ; TVA **fail-closed au dépôt** (`erp-input` borne 0..10000, la route juge l'appartenance au pack `ref_tax_rates`) ; écrans (Crm identité, Facturation éditeur + refus de garde affiché **tel quel**, Settings IBAN→`payee`) ; PDF Factur-X rend les nouvelles mentions lisibles. | **Gates rendus** (code + tests unitaires mocks) : `tsc` **0** · `eslint` **0** · `vitest` **2431 passed / 0 failed / 22 skipped** (mocks ; +6 unitaires additifs). Transmission PDP/e-reporting **hors périmètre** (décision utilisateur). `tasks.md` T035–T042 cochées au réel, preuve en face. D-FK-03 : l'émission Factur‑X complète le socle **côté code**. **→ preuves live rejouées le 31/10 (voir ligne suivante)** |
| 31/10/2026 | C-106 | **PREUVES LIVE REJOUES** (P9 — décision « sans live » levée par le demandeur) | `verify-einvoicing-live.ts` **étendu** exécuté sur Neon réel → **12 étapes vertes, `REAL_EXIT=0`, résidu 0** : multi-taux 20 %+5,5 % + remise documentaire + livraison + référence commande + IBAN/BIC par la **vraie** route `/api/company` → gel → CII relu par parseur indépendant → hybride PDF → défaut Factur‑X → refus 422 sans acheteur → cleanup. Écart étape 6d (**test**, pas produit) : base imposable **nette** (`erp_document_tax_breakdown`, BT‑112) vs sous‑total **brut** (`erp_documents.subtotal_cents`, BT‑106) réconciliées exactement par la remise documentaire ; invariant brut→net encodé dans la preuve. E2E‑1/E2E‑2/E2E‑3 → **12 passed, `PW_EXIT=0`** (SC‑007 refusée→acceptée, taux hors pack `860` refusé **AU DÉPÔT**, isolation tenant, garde de portée) ; écart I3 (**test**, pas produit) corrigé : contact semé dans le tenant **du lecteur**. **Démo navigateur humaine** sur `test@kelyos.io` : login Argon2id, Réglages›Entreprise (verdict « Identité complète », annuaire non destructif), CRM›identité acheteuse, Facturation›`FA‑2026‑0001` multi‑taux (HT 133,00 / TVA 21,82 / TTC 154,82) → « Envoyé » → Factur‑X téléchargé ; captures `p1-*.png`…`p5-*.png` vérifiées. | **Preuves live = jouées** ; `tasks.md` T024 cochée, en‑têtes E2E et P9 → « EXÉCUTÉ EN LIVE » ; `REGISTRE.md` P062 à jour. Limites assumées : éditeur Facturation **n'expose pas** la remise documentaire (API/modèle seulement) ; compte de test sans `project:read` → « aucun espace rattachable » (attendu). Aucun commit/push (gouvernance) |
| 31/10/2026 | C-106 | **UI CRM/ERP + préparation PDP (additif, T043–T047)** | Retour humain corrigé : (1) la création d'un client du CRM **expose** désormais les champs obligatoires e-facture (type de partie, adresse de facturation, TVA/SIREN, livraison, électronique, contact) via une feuille « Nouveau client » + checklist **LIVE** `partyCompleteness` (même regard serveur) + création **chaînée** `createCrmContact`→`updatePartyIdentity` ; (2) l'**ERP** est une application **conteneur visible** (libellé « ERP », icône Building2, `AppId` inchangé), la **Facturation** devient un module `embedded` ; (3) **PDP PRÉPARÉE, non activée** : `pdp/readiness.ts` (pur), `pdp/transport.ts` (`PdpTransport` **inerte** → `pdp_not_configured`), route `/api/company/pdp/readiness`, panneau `Pdp.tsx` sans action d'envoi tant que non `ready`. | Gates : `tsc` **0** · `eslint` **0** · `vitest` **2438 passed / 0 failed / 22 skipped** (+7 `pdp` : readiness 5, transport 2 ; voice recalé ERP) · `evidence` **0 violation** ; **démo navigateur humaine** (`test@kelyos.io`) : dock « ERP », CRM « Nouveau client » → checklist verte `crm-efacture-ok` → « Client … créé. Identité acheteuse enregistrée. », ERP Facturation+PDP, PDP « en préparation » (Transmission non activée) ; captures `.verify-00…08-*.png`. `spec.md` FR-038..FR-041 + D21..D23 ; `tasks.md` P10 T043–T047 cochées ; `REGISTRE.md` P062 à jour. Aucun commit/push |
| 31/10/2026 | C-106 | **RECETTE HUMAINE FINALE (additif, T048)** | Rejeu complet en navigateur, **comme un humain**, sur `test@kelyos.io` : **14/14 étapes vertes** — dock « ERP » (plus de « Facturation ») ; CRM « Nouveau client » exposant type de partie, adresse de facturation, TVA/SIREN, livraison, électronique, contact + checklist LIVE ; création → identité **relue** depuis le serveur ; **modification** puis **suppression** avec confirmation ; ERP titre « ERP » + onglets Facturation/PDP ; PDP 4 cases, **aucune** action d'envoi — **0 erreur console**, **0** requête HTTP ≥ 400. Deux défauts trouvés **par ce test** et corrigés : (1) `Pdp.tsx` rendait « émettrele », « préparecette », « configuredplutôt » (espaces perdus après `<strong>`/`<code>`) → `{" "}` explicites ; (2) la checklist acceptait une adresse réduite à sa **ligne 1** alors que `assertMentions` exige ligne 1 **+ code postal + ville** (idem pour une livraison gelée en `ship_to`) → `partyCompleteness` **alignée**, 5 libellés FR, **6** tests. Écart d'environnement, **pas** de produit : l'opérateur de test ne portait pas `project:read` (bandeau « Espaces illisibles » dans l'ERP) → portée accordée **par l'outil du dépôt** (`operator-account.ts --grant`, additif, EXIT 0), le bandeau a disparu. | Gates : `tsc` **0** · `eslint` **0** · `vitest` **2444 passed / 0 failed / 22 skipped** · recette **14/14**, **0** erreur console · `spec.md` **FR-042** ; `tasks.md` **T048** ; captures `.acc-00…13-*.png`. Aucun commit/push |

---

## 6. Ce que ce registre interdit d'oublier

Vérifié à **chaque** analyse d'ouverture — dix invariants qui ont déjà mordu une fois.

1. **Admission avant plan** : pas de `specs/NNN` sans ligne ici **et** dans `REGISTRE.md`.
2. **Un seul chemin d'écriture** : toute sortie réseau passe par la passerelle (C-104).
3. **Aucune valeur inventée** : sans donnée, on **refuse en nommant** — jamais un `blocked`
   silencieux, jamais un faux succès.
4. **Aucune simulation d'envoi** : mail, PDP, déploiement — trois `blocked` qui disent quoi.
5. **Isolation tenant** : toute lecture prend le tenant en premier paramètre ; une FK composite
   rend le cross-tenant **irreprésentable**.
6. **Gel à l'émission** : un document émis ne se réécrit pas (facture, mission, approbation).
7. **Un `CHECK` français n'est pas une règle européenne** : les taux, formats et mentions vivent
   en **données** versionnées et sourcées.
8. **Les 243 entrées non committées** ne sont ni poussées ni perdues : elles ne partent qu'à
   demande explicite.
9. **Les 10 routes non gouvernées** sont un chantier (C-102), pas un détail.
10. **Le catalogue des moteurs dit la vérité** : un moteur n'est `PROVEN-LIVE` que s'il a une
    preuve nommée. Le registre ne relève **aucun** statut par complaisance.

---

## 7. Maintenance de ce registre

- **Qui écrit** : l'agent, à l'ouverture et à la clôture de chaque chantier — sans qu'on le lui
  demande.
- **Quand** : avant le premier fichier de code (ouverture) et avant la réponse de clôture.
- **Comment** : une ligne de journal datée, jamais une réécriture silencieuse d'une ligne
  antérieure. Une correction s'ajoute **en dessous**.
- **Conflit** : si ce registre contredit `specs/REGISTRE.md`, c'est `REGISTRE.md` qui fait foi
  sur le **statut** et ce registre sur la **construction**. Le conflit se corrige le jour où il
  est vu, pas « plus tard ».
