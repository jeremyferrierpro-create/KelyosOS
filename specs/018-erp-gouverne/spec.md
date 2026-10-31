# Feature Specification : ERP gouverné — devis, factures, encaissements + mini-application Facturation

**Feature Branch**: `018-erp-gouverne`
**Created**: 2026-10-29
**Status**: spécifiée — voir `specs/REGISTRE.md` § P053
**Déclencheur**: chaîne de dépendances G2 (`docs/kelyos-transformation/PLAN-IMPLEMENTATION-GLOBAL.md` §4).
Le moteur `#15 erp-engine` est déclaré `PLANNED` / `NOT_PROVEN` avec `evidence: []` depuis la
récitation de G1 : ses preuves d'inventaire du 28/10 étaient des fantômes mesurés. Cette unité le
**construit**, elle ne le rebranche pas.

## Contexte et terrain mesuré (2026-10-29)

| Mesure | Valeur constatée |
|--------|------------------|
| Routes `/api/erp/*` | **aucune** (19 groupes de routes dans `src/app/api`, aucun `erp`, `invoices`, `quotes`, `orders`, `finance`) |
| Tables de commerce | **aucune** : `pgTable(` dans `src/lib/db/schema.ts` = 21 tables, zéro domaine ERP |
| Preuves catalogue du moteur `#15` | `evidence: []` — `commercial-vertical.ts` et `/api/{invoices,quotes,orders,finance,erp}` n'existent pas |
| Dépendances annoncées | `crm-engine` (livré, P051 : `crm_contacts`, `crm_deals`), `identity-permissions` (livré, P005/P046) |
| Application ARIA cible | **aucune** : 10 applications montées dans `registry.tsx`, pas de « Facturation » |
| Portées existantes | `SCOPE.crmRead`/`crmWrite` (feature 016) ; rien d'ERP |
| Argent dans le dépôt | déjà traité en **entiers de centimes** (`crm_deals.amount_cents`) — la même discipline s'applique |

**Défaut réel mesuré avant d'écrire, et qui touche l'unité livrée d'hier** : les routes CRM
lisent leur pagination avec `PaginationSchema` (`limit` borné **1..100**), alors que
`src/lib/crmClient.ts` demande `listCrmDeals(200)` par défaut et appelle
`/api/crm/pipeline?limit=200`, et que `Crm.tsx` passe `200` aux deux listes. Un `limit=200`
est refusé `400 invalid_response` par la route : **l'écran CRM ne peut pas charger** (il
affiche la chaîne d'erreur). Ni les tests de route (qui testent `limit=999` → 400) ni la preuve
live (qui appelait les handlers avec les bornes respectées) ne pouvaient le voir ; seule la
preuve **navigateur**, déclarée `NON_PROVEN` en P051, l'aurait montré. Cette unité corrige le
défaut **et** pose une garde pour que les deux bornes ne puissent plus diverger.

## User Scenarios

### US1 — Un devis numéroté, daté, chiffré, qui appartient à mon espace (P1)

1. **Given** un contact de mon tenant, **When** je crée un devis avec deux lignes
   (quantité, prix unitaire, taux de TVA), **Then** le document est enregistré avec un numéro
   **séquentiel par tenant et par année** (`DE-2026-0001`), son total HT, sa TVA et son total TTC
   **calculés côté serveur**, et son état `brouillon`.
2. **Given** deux créations simultanées dans le même tenant, **When** elles prennent un numéro,
   **Then** les deux aboutissent avec des numéros **distincts** — la séquence est allouée par une
   seule instruction atomique, et `UNIQUE (tenant_id, number)` est le filet.
3. **Given** un tenant voisin qui crée son premier devis la même année, **When** il lit son
   numéro, **Then** il est `DE-2026-0001` **aussi** : la numérotation est légale par tenant, pas
   globale.
4. **Given** une ligne dont la quantité est `1,5` et le prix unitaire `1 200` centimes,
   **When** le total de ligne est calculé, **Then** il vaut exactement `1800` centimes —
   **aucun** flottant binaire n'intervient (la quantité est un entier de centièmes).

### US2 — Le total n'est jamais ce que le client a déclaré (P1)

1. **Given** une création qui porterait `totalCents` dans le corps, **When** la route la traite,
   **Then** cette clé est **supprimée** par `mustParse` et le total est recalculé depuis les lignes.
2. **Given** une modification des lignes d'un document, **When** elle est acceptée, **Then** les
   trois totaux stockés sont **restitués recalculés**, jamais incrémentés.
3. **Given** un document `envoyé` puis dont les lignes changent, **When** la transition est
   interdite, **Then** la route répond `409` avec le motif — un document signé ne se réécrit pas en douce.

### US3 — Devis accepté, facture émise, sans ressaisie (P1)

1. **Given** un devis `accepted`, **When** je le convertis en facture, **Then** une facture
   `draft` est créée avec les **mêmes lignes**, sa **propre** numérotation, sa date d'émission,
   son échéance calculée sur le délai de paiement, et la trace du devis d'origine.
2. **Given** un devis `draft`, `sent`, `refused` ou `cancelled`, **When** je tente la conversion,
   **Then** `409` — on ne facture pas un devis non accepté.
3. **Given** une facture convertie, **When** je la lis, **Then** son devis d'origine est
   accessible, et la suppression du devis d'origine n'efface **pas** la facture (l'intégrité
   comptable survit au nettoyage commercial).

### US4 — Encaissement : le payé se **calcule**, il ne s'affirme pas (P1)

1. **Given** une facture de 1 200 000 centimes, **When** j'enregistre un règlement de 500 000,
   **Then** l'encours lu est 700 000 et l'état de règlement est `partiellement payée` — **calculés
   depuis les lignes de paiement**, aucun champ « payé » n'est stocké ni cru sur parole.
2. **Given** des règlements dont la somme dépasse le total, **When** j'enregistre le dernier,
   **Then** `409` avec le montant réellement autorisé.
3. **Given** une facture payée en intégralité, **When** je la relis, **Then** elle est `payée` ;
   supprimer un règlement **refait** passer l'état à l'encours réel.
4. **Given** une facture dont l'échéance est passée et l'encours positif, **When** je liste,
   **Then** elle est marquée `en retard` — **déduit de la date du jour**, jamais stocké : un état
   figé en base mentirait le lendemain.

### US5 — Rien de ce qui est commercial ne fuit hors de son tenant (P1)

1. **Given** deux tenants avec des documents, **When** chacun liste, **Then** nul ne voit le
   numéro, le contact ou le montant de l'autre, et l'export JSON ne porte **ni** `tenantId`
   **ni** `createdBy`.
2. **Given** un document d'un autre tenant, **When** je le cible par son identifiant en
   `PATCH`/`DELETE`, **Then** `404` — indistinguable d'un document inexistant.
3. **Given** une facture dont le contact est celui d'un autre tenant, **When** je tente de
   l'écrire, **Then** c'est **inreprésentable en base** (clé étrangère composite
   `(tenant_id, contact_id)`) et refusé `404` avant.
4. **Given** une ligne rattachée au document d'un autre tenant, **When** le dépôt insère,
   **Then** la même discipline composite refuse (`23503` remonté en `404`, pas en `500`).

### US6 — Facturation utilisable à l'écran, dans ARIA (P1)

1. **Given** une session ouverte, **When** j'ouvre « Facturation », **Then** je vois mes devis et
   factures, leurs totaux, mes encours et mes retards — lus par les routes gouvernées.
2. **Given** un refus serveur (numéro pris, transition interdite, règlement trop élevé),
   **When** il arrive, **Then** l'écran affiche le **message du serveur tel quel**, et non un
   succès silencieux.
3. **Given** l'écran, **When** il calcule un total affiché, **Then** il utilise la **même fonction
   pure** que le serveur — aucune arithmétique monétaire n'est réécrite côté navigateur.
4. **Given** un CRM déjà livré, **When** je facture un contact, **Then** le contact vient du CRM
   (menu de sélection parmi **mes** contacts), pas d'une ressaisie.

## Edge Cases

- corps non JSON → `400` ; `kind` inconnu → `400` ; date d'émission absente → le serveur la
  prend du jour UTC (jamais laissée vide, une facture sans date n'est pas opposable).
- quantité `0`, négative, ou non entière en centièmes → `400` ; prix unitaire négatif → `400`.
- taux de TVA hors de la liste autorisée (`0`, `5,5`, `10`, `20` %) → `400` : on n'invente pas un
  taux, et une saisie libre de TVA serait un risque fiscal.
- document sans ligne : autorisé à l'état `draft` (création en cours), **refusé au passage en
  `sent`** — on n'envoie pas un devis vide.
- conversion d'un devis déjà converti → `409` avec l'identifiant de la facture existante.
- suppression d'un document porteur de règlements → `409` (pièce comptable) ; sans règlement →
  suppression acceptée, lignes supprimées par cascade.
- `limit`/filtres hors bornes → `400` ; `?id=` non UUID → `400` ; cross-site sur écriture → `403`
  **avant** résolution de session ; sans session → `401`.
- mélange de devises sur un même document → `400` (une devise par document, la TVA n'a pas de
  sens sinon) ; agrégats financiers **groupés par devise**, jamais sommés à travers elles.

## Requirements

### Fonctionnelles

- **FR-001** — Un document commercial (devis ou facture) appartient à exactement un tenant, porte
  un numéro **unique dans son tenant et son année**, une devise, un contact de son tenant, et
  éventuellement un espace de travail gouverné.
- **FR-002** — Les lignes portent une description, une quantité, un prix unitaire et un taux de
  TVA **parmi une liste autorisée** ; le total de ligne est calculé serveur.
- **FR-003** — Toute monnaie est manipulée en **entiers de centimes** ; les quantités en
  **entiers de centièmes**. Aucun flottant n'entre dans un total, et le arrondi se fait à la
  **demi-supériorité** (`half-up`), règle écrite et testée.
- **FR-004** — Les trois totaux stockés (`ht`, `tva`, `ttc`) sont **recalculés à chaque écriture**
  depuis les lignes ; une valeur transmise par le client n'est jamais lue.
- **FR-005** — Cycle de vie commercial (`brouillon` → `envoyé` → `accepté`/`refusé`, `annulé`)
  décidé par une **fonction pure de transition** appliquée à la valeur réellement en base ; un
  document `sent` ne se réécrit plus, `accepted`/`refused` sont terminaux hors conversion.
- **FR-006** — La conversion devis → facture produit une facture **nouvellement numérotée** qui
  trace son devis d'origine, et est refusée si le devis n'est pas `accepted` ou déjà converti.
- **FR-007** — L'état de règlement (`impayé`, `partiellement payé`, `payé`) et le retard
  (`en retard`) sont **dérivés** des règlements et de la date du jour ; aucun de ces deux états
  n'est stocké.
- **FR-008** — Un règlement est positif, daté, rattaché à une facture du tenant, et la somme des
  règlements ne peut dépasser le total de la facture (`409` sinon).
- **FR-009** — Une agrégation financière (encours, retard, encaissé, par devise et par période)
  est lisible, calculée par la **même fonction pure** côté serveur et côté navigateur.
- **FR-010** — Les portées `erp:read`/`erp:write` sont exigées **côté serveur**, distinctes de
  `crm:*` et `project:*`, accordées par la migration uniquement aux principaux portant déjà
  `project:write`.
- **FR-011** — Le tenant est le premier paramètre de chaque fonction du dépôt, et les clés
  étrangères `(tenant_id, …)` composées rendent un rattachement inter-tenant inreprésentable.
- **FR-012** — Lecture d'un document : `404` pour un document absent **comme** pour un document
  d'autrui ; l'enveloppe et la projection ne divulguent aucun identifiant de tenant.
- **FR-013** — La mini-application « Facturation » est **additive** : montée dans l'`AppId` et le
  registre d'ARIA existants, aucune nouvelle coquille, aucun nouveau thème.
- **FR-014** — Une liste tronquée est **dite** : si le nombre de lignes servies atteint la borne
  de pagination, l'écran annonce que les totaux ne couvrent que cette liste.

### Non fonctionnelles

- **FR-015** — La pagination demandée par un client **ne peut pas** dépasser la bornée de la
  route : la borne est exprimée à un seul endroit, et un test **compare** les deux et rougit si
  elles divergent (défaut CRM mesuré en tête de cette spec).
- **FR-016** — La migration est **additive et idempotente**, écrite à la main ; `drizzle/meta/_journal.json`
  n'est pas touché ; aucun objet existant n'est modifié ni supprimé.
- **FR-017** — Aucun LLM dans le domaine (`ADR-0001`) : la numérotation, la TVA, les totaux, les
  échéances et les transitions sont des fonctions pures et déterministes.
- **FR-018** — La preuve live est exécutée contre **Neon réel**, avec tenants éphémères, assertions
  étiquetées, nettoyage et **résidu zéro vérifié**.

## Entités

`erp_documents` (kind `quote|invoice`, number, status, currency, contact, kernel_project,
source_quote, issue/due dates, payment term, totaux) · `erp_document_lines` (position, description,
quantity_hundredths, unit_price_cents, tax_bps, line_total_cents) · `erp_payments` (amount_cents,
method, reference, paid_on) · `erp_number_sequences` (PK `(tenant_id, kind, year)`, next_value).

## Architecture (repliée sur le patron en vigueur)

module **PUR** (`src/lib/erp/{numbering,money,tax,schedule,transitions,finance-view,erp-input}.ts`)
→ dépôt **tenant-first** (`src/lib/erp/repository.ts`) → routes **gouvernées**
(`/api/erp/documents`, `/api/erp/documents/convert`, `/api/erp/payments`, `/api/erp/finance`)
→ **client pur** (`src/lib/erpClient.ts`) → **vue additive** (`src/components/apps/Facturation`
monté dans `registry.tsx`). Le tenant vient de la session ; `mustParse` suprime les clés inconnues.

## Success Criteria

- `tsc --noEmit` ⇒ 0 ; suite Vitest ⇒ 0 échec, aucune régression hors ERP.
- Preuve live `scripts/verify-erp-live.ts` : 100 % d'assertions OK, rejouable, résidu 0.
- 0 document lisible entre tenants ; 0 numéro dupliqué dans un tenant ; 0 total déclaré par le
  client ; 0 état de règlement stocké ; 0 plafond de pagination dépassé par un client.
- Le moteur `#15` du catalogue passe de `PLANNED`/`NOT_PROVEN`/`evidence: []` à un statut
  **mesuré**, avec ses preuves réelles — et l'invariant de G1 doit rester vert.

## Out of Scope

Commandes/achats et suivi de production (`#16`, feature 019) · relances automatiques et
notification d'échéance (`#27`/`#8`, feature 021) · envoi du devis par e-mail (`#18`, feature 022)
· export PDF et signature · TVA multi-taux sur une même ligne · comptabilité d'engagement,
lettrage, journal · import/export CSV · i18n autre que français.

## Assumptions

- Une facture ne porte **qu'une** devise (celle du document), la TVA est portée **par ligne** —
  c'est le modèle réellement utilisable par une agence, et il rend les totaux calculables en
  entiers.
- La séquence de numérotation est **par tenant, par type et par année** ; redémarrer une année
  reprend à 1, ce qui est le comportement attendu en France (`DE-2026-0001`).
- Le retard se juge sur la **date du jour** en UTC à la lecture : aucune planification n'est
  requise, donc rien ne gèle un état qui dépend du calendrier.
- Le client n'a pas de session navigateur fournie : la preuve **écran** reste à faire côté
  utilisateur, et le dit (comme en P051) — la correction du défaut de pagination, elle, est
  prouvée par test.
