# 027 · P062 — CRM et ERP conformes à la réforme e-facture, et réellement européens

**Unité** : P062 (suite de G8/P059, après P061) · **Nature** : feature-sdd
**Chantier** : **C-106** (`specs/CHANTIERS.md`) — 23 étapes, 21 tests unitaires, 3 E2E
**Précision du 30/10/2026** (elle change deux décisions) : « kelyos pourrait être dans un pays
hors de France et avoir des clients hors de France » → le **modèle** doit être européen, pas
français traduit ; et « pour les PDF, tu dois télécharger une dépendance » → D13 change de
nature : la dépendance est **installée et vérifiée**, le PDF n'est plus une limite mais une étape.
**Seconde précision du 30/10/2026** : KelyOS n'étant **pas encore immatriculé**, il faut un
**vendeur de test** portant les mentions obligatoires, une **configuration d'entreprise dans les
Réglages**, et un **pré-remplissage par annuaire officiel**. Constat mesuré qui l'accompagne :
`/api/settings` n'est **pas gouverné** et la table `settings` est **globale sans tenant** —
l'identité de l'entreprise n'y entrera donc **jamais** (FR-023, D19).
**Entrée** : mandat du propriétaire (30/10/2026) — « le CRM doit être un vrai CRM avec toutes
les informations obligatoires pour les particuliers et les professionnels ; l'ERP reprend le
relais avec taxes, TVA et obligations légales ; les deux doivent être 100 % adaptables à
l'Europe et à l'Union européenne » ; fait mesuré D-FK-03 : aucune facture émise n'est
opposable.
**Règle de lecture** : ce document ne cite que des faits **mesurés le 30/10/2026** sur ce
dépôt, ou des textes **sourcés** (identifiés comme tels). Tout ce qui n'a pas été exécuté est
écrit `NON EXÉCUTÉ`.

## 1. Terrain mesuré avant écriture

| mesure | valeur observée |
|---|---|
| `kernel_tenants` | `id`, `slug`, `name`, `is_demo`, `created_at` — **aucune identité légale** : ni SIREN, ni adresse, ni TVA, ni forme juridique. Le **vendeur** n'existe nulle part en base |
| `crm_contacts` | `id`, `tenant_id`, `kernel_project_id`, `name`, `company`, `email`, `phone`, `status`, `notes`, `created_by`, `created_at`, `updated_at` — **aucune** adresse, **aucun** SIREN/TVA, **aucune** distinction particulier / professionnel |
| Recherche `siret\|siren\|vat_\|tva\|address\|postal\|country\|legal` sur **toutes** les migrations | **1** occurrence — un commentaire sur les taux autorisés (`0018_erp_governed.sql` L136) |
| `erp_documents` | `kind` (`quote`/`invoice`), `number`, `status`, `currency`, `issued_on`, `due_on`, `payment_term_days`, 3 totaux recalculés, `notes`, `contact_id` NOT NULL, `kernel_project_id` — **rien** sur la nature d'opération, l'option TVA sur les débits, l'adresse de livraison, le type de document (380/381) ni les moyens de paiement |
| `erp_document_lines.tax_bps` | `CHECK ("tax_bps" IN (0, 550, 1000, 2000))` — **contrainte française** dans un schéma qu'on veut européen |
| `src/lib/erp/tax.ts` | liste **fermée** `TAX_RATES_BPS = [0, 550, 1000, 2000]`, libellés **français** en dur, `DEFAULT_TAX_BPS = 2000`. Le commentaire assume : « liste AUTORISÉE, pas saisie libre » |
| `src/lib/erp/numbering.ts` | préfixes `DE`/`FA`, motif `^(DE\|FA)-\d{4}-\d{4,6}$`, séquence par **tenant / type / année** |
| `src/lib/erp/transitions.ts` | `canTransition()` renvoie `{ ok: true }` ou `{ ok: false; reason: string }` — **point d'accroche naturel** de la garde d'émission ; `isDocumentEditable(status)` existe déjà |
| Routes CRM | `contacts` (GET/POST), `deals`, `pipeline` — **aucune** route `[id]` |
| Routes ERP | `documents` (GET/POST), `convert`, `finance`, `payments` — **aucune** route d'émission explicite (l'émission passe par le `status`) |
| Portées existantes | `crm:read`, `crm:write`, `erp:read`, `erp:write` **existent** → l'unité s'y greffe. **Aucune** en revanche ne couvre l'identité du vendeur → deux portées nouvelles, **déclarées** en FR-025 |
| Dépendances (avant) | `pdf*` : **0** · `xml*` : **0** · seuls `drizzle-orm` et `zod` côté données/validation |
| Dépendances (30/10) | **installées** : `@pdfme/pdf-lib@6.2.8` (publiée le **21/10/2026**) et `@pdf-lib/fontkit@1.1.1` ; `attach()` et `embedFont()` **exécutés** en test de fumée. La `pdf-lib` d'origine est figée depuis le **6/11/2021** (1.17.1) — écartée |
| Police | **aucune** police dans le dépôt ; `Geist-Regular.ttf` (OFL 1.1) livrée dans `node_modules/next/dist/compiled/@vercel/og/` ; `€` (U+20AC, 7,27 pt à 10 pt), `é à ç` **mesurés présents** par `widthOfTextAtSize` |
| Moteur monétaire | `src/lib/erp/money.ts` : **règle écrite** — « toute monnaie est un **entier de centimes** ». Unité mineure **2 en dur**, aucune notion de devise |
| `/api/settings` | **aucune garde** : ni `runGuarded`, ni session, ni portée (`grep` sur les **60** routes : **10** sans garde, dont celle-ci). `GET` renvoie l'inventaire (clés, chiffré ?, date) **sans valeur** ; `POST` accepte `{ key, value }` de **n'importe qui** |
| Table `settings` | `key` PK, `value`, `is_encrypted`, `updated_at` — **globale, sans `tenant_id`** : tout tenant partagerait la même ligne |
| CRM (surface réelle) | `src/components/apps/Crm.tsx` (**35,9 Ko**), **2** onglets (`contacts`, `pipeline`) ; champs de contact : nom, `company` (**chaîne de caractères**), e-mail, téléphone, statut |
| Clés d'annuaire (`.env.local`) | **34** clés au total ; **2** concernent l'annuaire : `FRANCETRAVAIL_CLIENT_ID` (75 car.) et `FRANCETRAVAIL_API_KEY` (64 car.). **Aucune** clé INSEE (`SIRENE_*`/`INSEE_*`) |
| Référentiel testé | `recherche-entreprises.api.gouv.fr` **sans clé** : HTTP **200**, renvoie `siren`, `nom_complet`, `nature_juridique` (ex. `5710`), `etat_administratif` (`A`), `activite_principale` (`30.30Z`), `siege.code_postal`/`libelle_commune`, `tranche_effectif_salarie` |
| Migrations | dernière = **`0021_mail_outbox.sql`** ; `drizzle/meta/_journal.json` s'arrête à `0004` → application par `scripts/apply-00NN.mjs` |
| `src/lib/db/schema.ts` | **67 442** octets, toutes les tables dans un seul fichier ; `erpDocuments` y déclare ses colonnes mais **pas** sa FK composite auto-référente (TS7022, commenté) |
| Textes | Réforme FR : réception obligatoire depuis le **1/9/2026** (toutes entreprises), émission GE/ETI **1/9/2026**, PME/micro **1/9/2027**, PDP obligatoire, mentions nouvelles (SIREN client, adresse de livraison, nature des opérations, option TVA sur les débits), conservation **6 ans**. Europe : **ViDA** (dir. 2025/516, en vigueur 14/4/2025), DRR transfrontalière **1/7/2030**, alignement **1/1/2035** ; **Belgique** Peppol depuis le **1/1/2026** ; norme sémantique **EN 16931**, sérialisations **CII** (Factur-X) et **UBL** (Peppol) |

### 1.1 Ce que la mesure impose

1. **Le vendeur n'existe pas.** Aucune facture ne peut être opposable : il manque l'émetteur
   avant même l'acheteur. C'est le premier objet à créer, pas le dernier.
2. **Un `CHECK` français n'est pas une règle européenne.** `0/550/1000/2000` est une vérité
   hexagonale. Tant qu'elle est en base **et** en code, l'Europe est impossible : un taux belge
   sera refusé par la base avant d'être refusé par la raison.
3. **Le PDF est désormais une étape, plus une frontière.** Dépendance installée et exercée
   (D13). Reste la partie difficile : le PDF/A-3 exige des **polices embarquées** — la police
   existe, sa licence OFL doit être recopiée avec elle — et sa **conformité** ne peut pas être
   certifiée sans validateur (veraPDF absent). On produira une structure PDF/A-3 **vérifiée
   champ par champ**, et on n'écrira jamais « conforme PDF/A-3 » sans validateur.
4. **Écrire européen, ce n'est pas traduire le français.** Le pays du **vendeur** doit
   sélectionner le régime (D15), et la catégorie de TVA doit être **calculée** sur le couple
   (pays vendeur, pays client, statut TVA du client) — pas recopiée d'un taux (D16). Un
   `CHECK` figé sur quatre taux interdit la Belgique avant la Belgique.
5. **La garde a déjà sa place.** `canTransition` renvoie un refus motivé : la garde d'émission
   s'y greffe sans route nouvelle, donc sans nouvelle surface d'attaque.
6. **Le reçu n'est pas l'émis.** Le `CHECK` de statut est fermé (`draft/sent/accepted/refused/
   cancelled`). Un document **reçu** n'entre pas dans ce cycle : il lui faut sa propre table,
   plutôt qu'un statut tordu.
7. **Pas d'élargissement pour se faciliter la vie.** `crm:*` et `erp:*` existent déjà, l'unité
   s'y greffe sans redemander de droit. Les SEULES portées nouvelles sont `company:read` et
   `company:write` (FR-025) : une identité légale n'appartient à aucun de ces domaines, et lui
   prêter la portée ERP aurait été un élargissement déguisé, pas déclaré.
8. **La devise n'est pas neutre.** Les sept monnaies non-euro de l'UE (BGN, CZK, DKK, HUF, PLN,
   RON, SEK) ont **toutes** une unité mineure de 2 : le moteur actuel les sert correctement. Le
   yen (0) et le dinar koweïtien (3) ne sont pas servis — et seront **refusés nommément** plutôt
   qu'arrondis au centime près.

## 2. Récits d'utilisation

### US1 — L'opérateur décrit une entreprise cliente, pas un carnet d'adresses (P1)

En tant qu'opérateur, je saisis un client **professionnel** (raison sociale, forme juridique,
SIREN, TVA intracom) **ou** un client **particulier** (civilité, nom, prénom), chacun avec son
adresse de facturation et, si elle diffère, son adresse de livraison. Un client belge n'a pas de
SIREN : le formulaire ne me le demande pas et ne m'invente pas de champ.

### US2 — L'émission refuse au lieu de produire un document faux (P1)

Quand j'émets une facture dont il manque le SIREN du client (professionnel), l'adresse du
vendeur ou la nature des opérations, le système **refuse** et me **nomme chaque champ
manquant**. Il n'écrit rien, ne numérote rien, ne consomme pas de séquence.

### US3 — La facture émise ne bouge plus (P1)

Après émission, si je corrige l'adresse du client dans le CRM, **la facture déjà émise reste
identique**. Une facture est une pièce datée, pas une vue sur le CRM.

### US4 — Le même document part en France et en Belgique (P2)

Une facture émise produit **un** modèle canonique et **deux** sérialisations : **CII/XII**
(Factur-X) et **UBL** (Peppol). Les deux sont relues par un parseur indépendant et redonnent les
mêmes montants, taux et identités.

### US5 — Une facture reçue se range sans contaminer mon cycle commercial (P2)

J'importe un fichier Factur-X reçu : il devient une **pièce reçue** consultable (émetteur,
montants, date), distincte de mes devis et factures émis.

### US6 — Un vendeur belge et un client allemand passent par le même moteur (P1)

Si KelyOS est établi en **Belgique** et facture un **assujetti allemand**, le système applique
le pack **BE** (taux belges, numérotation belge, Peppol), calcule la catégorie **`K`**
(livraison intracommunautaire, autoliquidation) et refuse si le pack est absent. Aucune ligne
de code ne doit contenir « FR » ni « 20 % » pour que ce cas fonctionne.

## 3. Exigences fonctionnelles

- **FR-001** — L'émission d'un document exige l'identité légale **du vendeur** : dénomination,
  forme juridique, adresse complète, code pays, identifiant fiscal (ou motif d'exonération
  explicite). Absente → refus nommé.
- **FR-002** — Une partie (`crm_contacts`) porte un `party_type` : `individual` ou `company`.
  Les champs obligatoires diffèrent : `individual` exige nom + prénom ; `company` exige
  dénomination et forme juridique.
- **FR-003** — Les identifiants fiscaux sont des **lignes** (`crm_party_tax_ids`) : `scheme`
  (`FR_SIREN`, `FR_SIRET`, `EU_VAT`, `OTHER`) + `value`. Unicité `(tenant, contact, scheme)`.
  La forme est validée par schéma dans un module pur ; la base ne valide que la non-vacuité.
- **FR-004** — Les adresses sont des **lignes** (`crm_party_addresses`) : `role`
  (`billing` | `delivery` | `other`), voie, complément, code postal, ville, `country_code`.
  **Une seule** adresse `billing` par partie (index partiel unique).
- **FR-005** — Un pays sans **pack** (`ref_country_packs`) produit un **refus nommé** —
  `country_pack_missing:<CC>`. Aucun repli vers la règle française, jamais.
- **FR-006** — Les taux et catégories viennent des **données** (`ref_tax_rates`), pas du code. La
  catégorie EN 16931 (`S`, `Z`, `E`, `AE`, `K`, `G`, `O`, `L`, `M`) est obligatoire sur chaque
  ligne. Un taux absent du pack du pays → refus, aucun taux par défaut.
- **FR-007** — Les mentions obligatoires françaises sont **gardées** : SIREN du client (si
  `company`), adresse de livraison si différente de la facturation, nature des opérations
  (`goods` | `services` | `mixed`), option **TVA sur les débits** du vendeur, et pour un devis
  les mentions de retard (délai, pénalités, indemnité forfaitaire de 40 €, escompte).
- **FR-008** — La garde s'exécute dans `canTransition` (`draft → sent`) et renvoie
  `{ ok: false, reason, missing: string[] }`. **Aucune écriture** (ni numéro, ni ligne, ni
  séquence) n'a lieu sur un refus.
- **FR-009** — **Gel d'identité** : à l'émission, les identités et adresses du vendeur et de
  l'acheteur sont copiées dans `erp_document_parties` (`role` = `seller` | `buyer`). Toute
  modification ultérieure de la partie **ne change pas** le document.
- **FR-010** — Sérialisation **CII** et **UBL** depuis un modèle canonique **unique**
  (`src/lib/en16931/`). Aller-retour prouvé par parseur indépendant.
- **FR-011** — Réception : un fichier CII/Factur-X importé crée une ligne dans
  `erp_inbound_documents` (jamais un `status` détourné). Champs extraits **tels quels** ;
  fichier illisible ou non conforme → refus motivé, **zéro** écriture.
- **FR-012** — Transport PDP derrière un contrat isolé (`PdpTransport`) : sans compte,
  `blocked` + `pdp_not_configured`, la plateforme manquante étant **nommée**.
- **FR-013** — Le serveur lit l'acheteur et le vendeur **en base**. Les identités ne sont
  **jamais** lues depuis le corps de la requête (une identité fournie par le client n'est pas
  opposable et serait une injection d'identité).
- **FR-014** — Le XML émis est conservé comme artefact (`kernel_artifacts`, moteur #25) avec son
  empreinte, pour la conservation — **sans** nouvelle table de stockage.
- **FR-015** — Un document émis reste **immuable** : `isDocumentEditable` continue de
  l'interdire, et les colonnes de mentions ne sont modifiables qu'en `draft`.
- **FR-016** — Aucun `DEFAULT` fiscale : ni `2000` bp, ni « 20 % », ni « FR » par défaut sur un
  document dont le pays n'est pas celui du pack.
- **FR-017** — Le **pays du vendeur** (`kernel_tenants.country_code`) sélectionne le pack. Il
  est **absent** des lignes existantes : l'émission refuse alors `seller_country_missing`
  (aucun repli sur `FR`, même si le tenant est français de fait).
- **FR-018** — Un taux n'est pas un nombre libre : `ref_tax_rates.kind`
  (`standard` \| `reduced_1` \| `reduced_2` \| `super_reduced` \| `zero` \| `parking`) porte des
  **bornes légales** en base, issues de la directive 2006/112/CE (art. 97 et 98) : standard
  ≥ 1500 bp, super-réduit < 500 bp, `zero` = 0, `parking` ≥ 1200 bp et < standard.
- **FR-019** — La **catégorie EN 16931** est **calculée** par une fonction pure à quatre
  entrées (pays vendeur, pays client, statut TVA du client, nature de l'opération) : jamais
  déduite d'un taux. C'est ce qui rend un vendeur belge et un client allemand représentables.
- **FR-020** — Devise : `ref_currencies` porte l'**unité mineure**. Le moteur étant écrit en
  centimes, une devise d'unité mineure ≠ 2 est **refusée** (`currency_minor_unit_unsupported`)
  plutôt que multipliée par 100 sans le dire.
- **FR-021** — `ref_country_packs.status` ∈ `complete` \| `partial` \| `absent` documente l'état du
  pack ; un document ne peut être émis que si le pack du pays vendeur est `complete`.
- **FR-022** — **Vendeur de test** : tant que KelyOS n'est pas immatriculé, une identité de test
  est semée (dans la migration, pas dans un script oublié) avec des valeurs **impossibles à
  confondre avec une entreprise réelle** : `legal_name` « KELYOS (vendeur de test) », code
  postal `00000` (hors plage réelle `01000`-`95999`), ville « VILLE DE TEST », SIREN
  `000000000` (valide au contrôle de Luhn, non attribué), TVA `FR12000000000` **calculée par la
  règle française** (clé `(12 + 3 × 0) mod 97 = 12`), RCS « RCS 00000
  TEST », **aucun IBAN ni BIC** (une valeur bancaire invérifiable en base n'a rien à y faire, et
  un IBAN mal formé ferait refuser l'enregistrement du profil par la garde d'entrée). Tout
  document issu de ce vendeur porte le drapeau `is_test_data = true` et une
  mention **« DOCUMENT DE TEST — NE PAS TRANSMETTRE »** en tête et dans le XML.
- **FR-023** — La **configuration de l'entreprise** (identité légale, coordonnées, banque,
  option TVA) vit sur **`kernel_tenants`**, exposée par une route **gouvernée** dédiée. Elle
  n'entre **jamais** dans `settings` : cette table est **globale (sans `tenant_id`)** et sa route
  n'est **pas gouvernée** — y écrire l'identité du vendeur la partagerait entre tous les tenants
  et l'ouvrirait en écriture à un anonyme.
- **FR-024** — **Pré-remplissage par annuaire** : un contrat isolé `CompanyLookup` (une seule
  sortie réseau) alimente le formulaire depuis `recherche-entreprises.api.gouv.fr`, source
  **officielle, sans clé**, **mesurée le 30/10/2026**. Les clés `FRANCETRAVAIL_*` présentes ne
  sont **pas** utilisées : France Travail n'est pas une source d'identité légale d'entreprise —
  s'en servir produirait une identité fausse. INSEE Sirene serait la source de référence, mais
  **aucune clé INSEE n'est présente** : elle est déclarée `blocked` nommément.
- **FR-025** — Deux portées sont **ajoutées et justifiées** : `company:read` et `company:write`.
  `SCOPE` passe donc de **18 à 20** — c'est le seul élargissement de cette unité, et il est
  explicite plutôt que maquillé par la réutilisation d'une portée ERP sans rapport.
- **FR-026** — Le pré-remplissage est **une proposition, jamais une écriture** : les valeurs
  renvoyées par l'annuaire sont affichées comme telles et ne deviennent des données du tenant
  qu'après validation humaine. Un document émis utilise l'identité **du tenant en base**, jamais
  la réponse d'un annuaire.

### 3.bis Exigences ajoutées — socle sémantique EN 16931 complet (additif du 31/10/2026)

Constat mesuré : la garde d'aujourd'hui (`model.ts` `assertMentions`) ne vérifie qu'un noyau
étroit (présence vendeur/acheteur, SIREN FR, nature, devise, dates, ≥ 1 ligne). Or la norme
EN 16931 porte des termes d'affaires (BG/BT) qui n'existent **ni en base, ni dans le canonique,
ni dans les sérialiseurs, ni dans les écrans**. Ce chantier est une **extension additive** de la
présente unité (P062 / C-106), pas une feature neuve. Les exigences suivantes l'élargissent.

- **FR-027** — Les **références documentaires** (commande initiale BT-17, commande du client
  BT-24, contrat-cadre BT-1/BT-21, dossier/ projet BT-11/BT-12, appel d'offres BT-23) sont des
  **lignes typées** (`erp_document_references` : `kind` + `value` + `uri?`), pas des colonnes
  forfaitaires. Une facture peut référencer plusieurs documents.
- **FR-028** — Les **remises et surtaxes** existent à deux niveaux : document (BG-20 allowances /
  BG-21 charges) et ligne (BG-27). Chacune porte `kind` (`allowance`|`charge`), `reason_code?`,
  `reason_text?`, un montant **ou** un pourcentage (bps), et sa propre catégorie/taux de TVA. Elles
  entrent dans le calcul des totaux **serveur** (jamais déclarées par le client).
- **FR-029** — Le **découpage TVA par (catégorie, taux)** (BT-110..BT-115) est **persisté**
  (`erp_document_tax_breakdown` : base HT + montant TVA par groupe) et **recalculé serveur** depuis
  les lignes et les remises, dans la MÊME instruction que l'émission. Il n'est jamais déclaré par
  le client. La somme des groupes égale exactement la TVA du document (`CHECK`).
- **FR-030** — Les **unités de mesure** (BT-130 code, BT-131 quantité de base) viennent d'un
  **référentiel** `ref_unit_codes` (UN/ECE Rec 20 : `H87` article, `C62` unité, `KGM`, `MTR`,
  `LTR`, `DAY`, `MON`, `ANN`, `STK`…). Le code est **explicite ou à défaut documenté** ; il n'est
  **jamais deviné** silencieusement.
- **FR-031** — L'**article** de ligne porte les attributs normés : désignation (BT-153), description
  (BT-154), identifiant vendeur (BT-185), identifiant client (BT-186), GTIN (BT-156), pays d'origine
  (BT-171), poids brut/net — colonnes sur `erp_document_lines` + table `erp_line_attributes`
  (BT-159..163) pour les caractéristiques additionnelles.
- **FR-032** — La **livraison** est représentée : rôle **gelé** `ship_to` (distinct du `buyer`),
  date de livraison (BT-72) et période de livraison (BT-73/BT-74). L'adresse de livraison, si
  différente, est une adresse `role='delivery'` du contact, propagée au gel.
- **FR-033** — Le **paiement** porte les conditions et mentions : conditions de paiement (BT-20),
  escompte pour paiement anticipé (BT-21/BT-22), intérêts de retard (BT-93), pénalités/indemnité
  forfaitaire (BT-95/BT-96), référence de paiement (BT-83). Le **compte du payeur/payee**
  (IBAN/BIC/nom, BT-81..BT-85) est **lu depuis le profil entreprise** du vendeur (`kernel_tenants`,
  FR-023) et **gelé** en rôle `payee` ; le **représentant fiscal** en rôle `tax_representative`.
- **FR-034** — Une **partie** porte une **adresse électronique** structurée (`scheme` + `value`,
  BT-34/BT-49..) et un **contact** (nom BT-41, téléphone BT-42, courriel BT-43) : colonnes sur
  `crm_contacts`, **propagées au gel** des parties.
- **FR-035** — Les **pièces jointes** (BG-24, BT-158..BT-169) sont des lignes
  (`erp_document_attachments` : `kind`, `filename`, `artifact_ref`, `sha256`). Le binaire vit dans
  `kernel_artifacts` (#25) — **aucune** nouvelle table de stockage (conforme FR-014).
- **FR-036** — La **garde** (`assertMentions`) est **élargie** au cœur EN 16931 **et** aux mentions
  françaises : elle juge la complétude **à l'émission** (saisie partielle tolérée en `draft`, comme
  aujourd'hui) et renvoie le **premier manque nommé**. Elle cohère remises/taux (un taux et une
  catégorie doivent appartenir au pack du vendeur) et ne devine **aucune** valeur.
- **FR-037** — Les sérialiseurs **CII** et **UBL** **émettent** les nouveaux BG/BT, et le `taxBreakdown`
  persisté sert de **source** aux blocs `ApplicableTradeTax` d'en-tête. L'aller-retour (émission puis
  relecture par un parseur **indépendant**) reste prouvé **sans perte** (prolonge SC-001).
- **FR-038** — L'**ERP est une application distincte et VISIBLE** (libellé « ERP », icône
  `Building2`) qui **contient** la Facturation comme **module** ; la Facturation n'est plus un
  libellé d'application. L'`AppId` `erp` reste **inchangé** (stabilité des cibles de navigation et
  des sélecteurs `data-dock-item='erp'`). En mode `embedded`, la Facturation **ne réaffiche pas**
  son grand titre de page.
- **FR-039** — La **création d'un client** expose les champs obligatoires de l'e-facture
  (EN 16931) **directement dans la feuille « Nouveau client »** — type de partie, adresse de
  facturation, identifiants fiscaux (TVA/SIREN), adresse de livraison, adresse électronique,
  contact — et **ne les relègue pas** derrière une bascule sur une ligne déjà créée. Une création
  **partielle** reste permise (l'émission demeure le juge), mais l'écran affiche une **checklist
  LIVE** calculée par `partyCompleteness` (le **même** regard que le serveur) qui nomme ce qui manque.
- **FR-040** — La création **chaîne** `createCrmContact` puis `updatePartyIdentity` dans **une**
  action guidée : un refus d'identité laisse le contact **créé** et le refus arrive **tel quel**,
  jamais un faux « tout va bien ».
- **FR-041** — La **PDP est PRÉPARÉE, pas activée** : `pdp/readiness.ts` (pur) juge les
  préconditions (émission conforme, immatriculation **réelle** hors `isTestData`, IBAN de forme
  valide, PDP choisie) ; `pdp/transport.ts` expose un `PdpTransport` **inerte** qui refuse au motif
  nommé `pdp_not_configured`. L'écran PDP relit le verdict **serveur**
  (`/api/company/pdp/readiness`, portée `company:read`) et n'affiche **aucune** action d'envoi tant
  que `ready` est faux.
- **FR-042** — La **checklist de complétude et l'émission jugent la MÊME adresse** : une adresse de
  facturation n'est complète que si sa **ligne 1**, son **code postal** et sa **ville** sont
  renseignés (BT-35 / BT-37 / BT-38) ; une adresse de livraison **déclarée** (ligne 1 présente) l'est
  à l'identique, puisqu'elle est **gelée en `ship_to`** au dépôt. Une adresse de livraison **vide**
  n'exige rien (elle n'est jamais gelée). Aucun écran ne peut donc afficher « acheteur complet »
  pour une fiche que l'émission refuserait.

**Additif, fail-closed, tenant-first** : aucune table supprimée/renommée ; les FK composites
`(tenant_id, …)` et `erp_documents.contact_id` sont **conservées** ; toute colonne nouvelle est
**nullable** (aucune ligne existante invalidée). **Aucune** portée nouvelle (`crm:*`/`erp:*`/`company:*`
préexistants) ; **aucune** route non gouvernée ; identités **toujours** lues en base (FR-013/D11).

## 4. Décisions structurantes

| id | Décision | Raison | Alternative rejetée |
|---|---|---|---|
| **D1** | **Étendre `crm_contacts`** plutôt que créer `crm_parties` | `erp_documents.contact_id` la référence par FK composite : la table **est** la partie. Un renommage forcerait une réécriture de FK, donc une migration non additive | `crm_parties` + double écriture : deux sources pour un même client |
| **D2** | Identifiants fiscaux **en lignes** (`scheme`, `value`) | un client peut en porter plusieurs ; un client belge n'a pas de SIREN | colonnes `siren`, `siret`, `vat_number` : françaises, donc fausses ailleurs |
| **D3** | Adresses **en lignes** avec `role` | facturation et livraison diffèrent ; un client en a plusieurs | un champ `address` unique : ne sait pas dire *laquelle* |
| **D4** | Complétude **par type de partie**, dans un module pur | un particulier sans SIREN est **complet**, un professionnel sans SIREN ne l'est pas | une seule liste de champs obligatoires : juste pour personne |
| **D5** | Identité du vendeur sur **`kernel_tenants`** | le vendeur est un fait d'espace, pas de client | une table `company_settings` : un doublon de plus |
| **D6** | Taux et catégories **en données** (`ref_tax_rates`), `CHECK` `0/550/1000/2000` **retiré** | la contrainte est **fausse** hors France : la garder rend l'Europe impossible | garder le `CHECK` et « voir plus tard » : le refus arriverait en base, sans message |
| **D7** | Packs pays **référence globale**, écrits par migration, lus par les tenants | 27 régimes ne s'inventent pas ; ils se **sourcent** | `if (country === 'FR')` dans le code |
| **D8** | Modèle canonique **EN 16931** + deux sérialiseurs | une seule vérité, deux formats ; ViDA converge vers cette norme | un générateur Factur-X seul : à refaire pour Peppol |
| **D9** | **Gel d'identité** dans `erp_document_parties` | une facture est une pièce datée | lire l'identité du CRM à l'affichage : la facture changerait toute seule |
| **D10** | Garde dans **`canTransition`** | le refus motivé y existe déjà ; aucune route nouvelle, aucune surface nouvelle | une route `/issue` dédiée : une porte de plus à border |
| **D11** | Identités **lues en base**, jamais dans la requête | une identité fournie par le client n'est pas opposable | accepter `buyer: {...}` dans le corps |
| **D12** | Numérotation : le **motif est une colonne du pack** ; `DE`/`FA` devient le motif **du pack FR**, pas du code | garder `DE`/`FA` en dur ferait numéroter belge une facture belge | changer la numérotation française : casser l'existant sans preuve |
| **D13** | **PDF en deux étapes** avec `@pdfme/pdf-lib@6.2.8` : (a) PDF **lisible**, (b) PDF/A-3 **structurel** (XMP `pdfaid:part=3/b`, `/AF`, XML embarqué, police embarquée) | dépendance **installée et exercée** ; `pdf-lib` d'origine est figée depuis 2021 | rester sans PDF : une facture que Gmail ne peut pas joindre |
| **D14** | Réception dans **`erp_inbound_documents`** | le cycle commercial fermé ne contient pas « reçu » | ajouter un `status` `received` à une facture **émise** : deux notions dans une colonne |
| **D15** | Un taux porte un **`kind` légal** avec **bornes en base** (art. 97/98) | la loi européenne contraint la *forme* des taux, pas les *nombres* : on contraint ce qui est contraignable | une liste de taux par pays sans type : rien ne distingue un taux réduit d'une erreur |
| **D16** | Catégorie de TVA = **fonction pure** de (vendeur, client, statut, nature) | c'est la règle qui décide `S`/`K`/`G`/`O`/`AE`, et elle se teste sans base | lire la catégorie sur la ligne saisie : deux vérités contradictoires |
| **D17** | **Unité mineure en données** (`ref_currencies`) | `money.ts` travaille en centimes : l'unité mineure doit être dite, pas supposée | `× 100` universel : faux dès qu'une devise n'a pas 2 décimales |
| **D18** | Vendeur de test semé en migration, avec `is_test_data` et une **mention de test** sur le document | on ne peut pas facturer sans vendeur ; on ne peut pas non plus faire passer un test pour une vraie facture | un vendeur fictif non marqué : risque qu'une facture de test parte chez une plateforme agréée |
| **D19** | Identité d'entreprise sur **`kernel_tenants`**, **pas** dans `settings` | `settings` est globale et non gouvernée : y mettre l'identité du vendeur la partage entre tenants et l'ouvre en écriture | réutiliser `settings` « parce que l'écran existe » : une fuite multi-tenant |
| **D20** | Annuaire derrière un **contrat** `CompanyLookup` (une seule sortie réseau), **sans** les clés France Travail | une clé présente n'est pas une source ; l'API data.gouv est mesurée, officielle et sans clé | brancher France Travail faute de mieux : une identité fausse sur une facture |
| **D21** | L'**ERP est un conteneur** (onglets Facturation + PDP) plutôt qu'un simple renommage d'écran | « Facturation » est une **fonction** de l'ERP (retour client) ; garder l'`AppId` `erp` préserve cibles et sélecteurs | renommer l'écran sans conteneur : la Facturation resterait l'application apparente |
| **D22** | Champs d'identité **mutualisés** (`renderIdentityFields`) entre création et édition ; checklist via **`partyCompleteness`** | une seule vérité de complétude (celle de l'émission) partagée client/serveur ; pas de seconde validation qui divergerait | dupliquer le markup et la règle d'écran : deux jugements contradictoires |
| **D23** | **PDP = couture typée inerte** + `readiness` honnête ; aucun transport réel | brancher une PDP sans immatriculation ni compte bancaire produirait un faux « transmis » | simuler un envoi : le pire mensonge, une facture réputée déposée qui ne l'est pas |

## 5. Modèle de données cible (migration `0022`, additive)

| objet | contenu | garanties |
|---|---|---|
| `kernel_tenants` (+cols) | `legal_name`, `legal_form`, `address_line1`, `address_line2`, `postal_code`, `city`, `country_code`, `siren`, `vat_number`, `rcs`, `capital_cents`, `iban`, `vat_on_debits` | toutes nullables → aucune ligne existante invalidée ; `country_code` `char(2)` |
| `crm_contacts` (+cols) | `party_type` (`individual`/`company`), `first_name`, `last_name`, `civility`, `legal_form` | `CHECK` de cohérence : `individual` ⇒ `last_name` non nul ; `company` ⇒ `legal_form` non nul (colonnes déjà remplies ailleurs : garde en **module**, `CHECK` seulement sur `party_type`) |
| `crm_party_tax_ids` | `(tenant_id, contact_id, scheme, value)` | `UNIQUE (tenant_id, contact_id, scheme)`, FK composite vers `crm_contacts` |
| `crm_party_addresses` | `(id, tenant_id, contact_id, role, line1, line2, postal_code, city, country_code)` | index **partiel** unique : une seule `billing` par contact |
| `ref_country_packs` | `country_code` PK, `currency`, `locale`, `e_invoicing_regime`, `formats text[]`, `numbering_pattern`, `default_document_type_code`, `status`, `source_url`, `verified_on` | **référence**, lecture seule côté tenant ; `status` `complete` \| `partial` \| `absent` |
| `ref_tax_rates` | `(id, country_code, kind, label, rate_bps, effective_from, effective_to, source_url, verified_on)` | `kind` à six valeurs + **bornes légales** en `CHECK` (standard ≥ 1500, super_réduit < 500, zero = 0, parking ≥ 1200) ; `effective_to` permet une réforme de taux sans réécrire l'historique |
| `ref_currencies` | `code` PK, `numeric_code`, `minor_unit`, `symbol` | `CHECK (minor_unit BETWEEN 0 AND 3)` ; sert FR-020 et vérifie le `currency` déjà présent sur `erp_documents`/`crm_deals` |
| `erp_documents` (+cols) | `operation_nature`, `document_type_code` (défaut `380`), `payment_means_code`, `buyer_reference`, `seller_country_code`, `language` | gestes sur `draft` seulement |
| `erp_document_lines` (+col) | `tax_rate_id` → `ref_tax_rates` | `tax_bps` **conservé** (historique) ; backfill FR (0/550/1000/2000) ; `CHECK` de liste **retiré** |
| `erp_document_parties` | `(tenant_id, document_id, role, name, legal_form, tax_scheme, tax_value, line1, line2, postal_code, city, country_code)` | `UNIQUE (tenant_id, document_id, role)` ; écrit **une seule fois**, à l'émission |
| `erp_inbound_documents` | émetteur, numéro, date, devise, totaux, empreinte du fichier, `status` de lecture | séparée du cycle émis |

**Aucune** table existante n'est supprimée ni renommée. **Une** contrainte est retirée
(`erp_document_lines_tax_chk`) : c'est une **correction**, pas une régression — elle interdisait
des taux légaux hors de France. Le contrôle qui la remplace est plus strict : le taux doit
exister dans `ref_tax_rates` **pour le pays du vendeur**.

## 6. Contrats touchés

| route | changement |
|---|---|
| `GET/POST /api/crm/contacts` | accepte `partyType`, identités, `taxIds[]`, `addresses[]` (écriture **atomique**, une transaction) |
| `GET/PATCH /api/crm/contacts/[id]` | **nouvelle** route gouvernée : lecture détaillée, écriture en `PATCH` |
| `POST /api/erp/documents` | accepte `operationNature`, `paymentMeansCode`, `buyerReference`, `language` |
| `PATCH /api/erp/documents/[id]` | transition `draft → sent` : **garde** puis **gel** (`erp_document_parties`) puis sérialisation |
| `POST /api/erp/documents/[id]/serialize` | **nouvelle** : renvoie CII et/ou UBL, **plus** le PDF lisible et le PDF/A-3 structurel (XML embarqué et son empreinte) |
| `POST /api/erp/inbound` | **nouvelle** : import d'un fichier reçu |
| `POST /api/erp/documents/[id]/transmit` | **nouvelle** : `PdpTransport` ; sans compte → `blocked` nommé |

Toutes les routes passent par `runGuarded` et les portées **existantes** `crm:*` / `erp:*`.
**Aucune** portée nouvelle.

## 7. Critères de succès

- **SC-001** — Une facture française complète produit un CII **relu** par un parseur
  indépendant : même vendeur, même acheteur, mêmes lignes, mêmes totaux, zéro champ perdu.
- **SC-002** — **Cinq refus distincts** prouvés, un par mention manquante (vendeur, SIREN client
  professionnel, adresse de livraison discordante, nature d'opération, taux hors pack).
- **SC-003** — **Gel** : après émission, `PATCH` sur la partie ne modifie **aucune** colonne du
  document (assertion sur les valeurs, pas sur l'affichage).
- **SC-004** — Pays sans pack : **0** écriture, refus `country_pack_missing:XX`.
- **SC-005** — Un taux absent de `ref_tax_rates` est refusé **avant** la base.
- **SC-006** — `tsc` EXIT 0, suite unitaire verte **sans régression** (socle 2094 mesuré au
  dernier cycle).
- **SC-007** — E2E : créer un professionnel incomplet → émission refusée **avec la liste des
  manques** ; compléter → émission acceptée ; la facture affiche ses mentions.
- **SC-008** — Aucune route non gouvernée ajoutée ; `SCOPE` inchangé (**18**).
- **SC-009** — Un **vendeur belge** avec un client allemand assujetti produit un document dont
  la catégorie est `K` et le taux celui du pack **BE** — prouvé sans qu'aucune ligne de code ne
  contienne `FR` ni `2000`.
- **SC-010** — PDF : le fichier produit contient `/Metadata` (XMP `pdfaid:part=3`), l'entrée
  `/AF` et le flux `factur-x.xml`, et sa police est **embarquée** (`FontFile2`). Le script de
  vérification le prouve octet par octet ; il **n'affirme pas** la conformité PDF/A-3 (veraPDF
  absent) et le dit dans sa sortie.

## 8. Preuves attendues

| type | attendu |
|---|---|
| unitaires | **21** — partie, identifiants, adresses, pack FR, pack BE, bornes légales des taux, catégorie TVA, devise, numérotation par pack, modèle, gel, garde, CII, UBL, PDF lisible, PDF/A-3 structurel, réception, transport, **vendeur de test**, **configuration entreprise**, **annuaire** |
| E2E | **3** — parcours CRM (client pro complet/incomplet), parcours ERP (émission refusée puis acceptée), **Réglages** (saisir l'entreprise, pré-remplir par annuaire, voir la mention de test) |
| preuve live | script `verify-einvoicing-live.ts` sur Neon réel : création partie + émission + sérialisation + relecture + résidu **0** |

## 9. Limites écrites d'avance (`NON EXÉCUTÉ`)

- **Conformité PDF/A-3** : la **structure** est produite et vérifiée (XMP, `/AF`, police
  embarquée, XML attaché), mais **aucun** validateur PDF/A n'existe sur cette machine. Je ne
  revendiquerai donc jamais « PDF/A-3 conforme » — seulement « structure PDF/A-3 vérifiée ».
  Un Factur-X **validé** reste `NON EXÉCUTÉ`.
- **Validation par une PDP réelle** : impossible sans compte. Le contrat existe, l'envoi est
  `blocked`.
- **Packs pays** : **FR** et **BE** livrés avec sources (BE : Peppol B2B obligatoire depuis le
  1/1/2026). Les 25 autres **refusent** explicitement (`country_pack_missing:XX`). Le
  mécanisme est européen ; la couverture ne l'est pas encore, et je ne remplis pas un pack
  sans source vérifiée.
- **Validation externe du PDF/A-3** (veraPDF) : non installée, donc non exécutée.
- **Devises à unité mineure ≠ 2** (JPY, KWD…) : refusées nommément (FR-020), non servies.
- **Annuaire INSEE Sirene** : **aucune** clé INSEE dans `.env.local` → `blocked`
  (`insee_key_missing`). Le repli **data.gouv** est celui qui est mesuré et utilisé.
- **France Travail** : les deux clés existent (`FRANCETRAVAIL_CLIENT_ID`, `FRANCETRAVAIL_API_KEY`)
  mais **aucun appel n'est fait** : ce n'est pas une source d'identité légale, et je ne
  consomme pas une clé pour produire une information fausse. Leurs **scopes** n'ont pas été
  vérifiés non plus — je ne le prétends pas.
- **`/api/settings`** : route non gouvernée et table globale. Elle n'est **pas** corrigée ici :
  c'est le défaut **D-FK-04**, rattaché à **C-102**. Cette unité se contente de **ne pas** y
  écrire d'identité.
- **CRM complet** : la partie commerciale (sociétés, activités, tâches, doublons, consentement,
  import/export) **n'est pas** traitée ici — défaut **D-FK-05**, chantier **C-117**. Prétendre
  qu'une migration de conformité fait un CRM serait le genre de raccourci que ce dépôt évite.
- **Un vendeur hors UE** (TVA, export) : le pack BE/FR ne suffit pas ; un pack hors-UE est
  `absent` et l'émission refuse. Aucune prétention mondiale.

## 10. Hors périmètre

- Aucune déclaration de TVA (CA3/CA12) : ce n'est pas une facture.
- Aucune immatriculation PDP : nous branchons, nous ne certifions pas.
- Aucune refonte de l'écran CRM/ERP au-delà des champs nécessaires : l'esthétique vient en C-107.
- Aucun `commit` ni `push` sans demande explicite.
