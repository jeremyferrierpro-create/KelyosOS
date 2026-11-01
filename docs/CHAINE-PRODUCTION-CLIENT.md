# Chaîne de production d'un client — de la demande à la livraison

**Nature** : document de cadrage. Il ne spécifie pas une unité, il **ordonne** les unités.
**Entrée** : correction du propriétaire du 31/10/2026 — « je pense que tu es parti dans le mauvais
sens ». Kelyos **est** l'agence ; les applications du dock sont des **maillons** qui s'envoient des
données, et la chaîne complète (brief → devis → acompte → livraison → relances) doit pouvoir tourner
sans que l'humain touche au code.
**Règle de lecture** : chaque affirmation de la colonne « état mesuré » a été vérifiée dans le dépôt
le 31/10/2026. Ce qui n'a pas été vérifié est écrit **[à vérifier]**, jamais affirmé.

---

## 0. Ce que la correction change, nommément

Mon cadrage précédent réduisait **Production web** à un problème d'emplacement d'écran (« promouvoir
la section `ProductionSection` en application »). C'était faux par en dessous : la section existante
ne porte que **livrables + temps relevé**. La chaîne que vous décrivez traverse **cinq** domaines et
l'ERP n'a **pas le modèle de l'argent** — ni prestations, ni taux, ni coûts, ni échéances. Un hub
branché sur un ERP sans services aurait été une coquille vide. La correction est donc : **d'abord
l'argent, ensuite le hub.**

---

## 1. Les douze segments de la chaîne

| # | segment | entrée | sortie | garde humaine | appi / moteur | état mesuré | unité |
|---|---|---|---|---|---|---|---|
| 1 | **Brief client** | demande + infos client | fiche client enrichie | relecture | CRM (`crm_contacts`, identité légale 0022) | **EXISTE** (SIREN, adresses, TVA en lignes) | `specs/038` (CRM complet) |
| 2 | **Détermination des besoins** | brief | cahier des charges (document) | **validation du CDC** | LLM #19 + artefacts #25 | **PARTIEL** : #19 `CONTRACT-PROVEN`, aucun CDC typé | `specs/036` (cerveau local) |
| 3 | **Modélisation** | CDC validé | MCD/MLD, diagrammes UML (cas d'utilisation, séquence, activité, classes) | validation | atelier diagrammes | **ABSENT** : `specs/030` est un **emplacement réservé**, aucun fichier | `specs/030` (C-109) |
| 4 | **Maquettage** | CDC + diagrammes | zoning, wireframes, mockups | validation | atelier maquettage | **ABSENT** : `specs/032` réservé, aucun fichier | `specs/032` (C-111) |
| 5 | **Chiffrage** | maquette + plan de charge | coût interne, marge, **prix par version** | **validation du prix** | **moteur #29 nouveau** | **ABSENT** : aucune table de service, de taux, de coût | `specs/043` |
| 6 | **Devis** | chiffrage validé | `erp_documents` `kind='quote'` + PDF/EN 16931 | envoi | ERP (#23, 0022→0025) | **EXISTE** : quote `draft/sent/accepted/refused/cancelled` | `specs/027` |
| 7 | **Dossier + mail client** | devis + CDC + maquettes | corps de mail préparé | **validation d'envoi** | `kernel_mail_outbox` (`state='approval_required'`) | **EXISTE** (file gouvernée, empreinte de déduplication) | `specs/022` |
| 8 | **Veille & relances** | devis envoyé, sans réponse | relances à cadence, pipeline à jour | cadence **pré-approuvée** | CRM + outbox + `kernel_notifications` | **ABSENT** : `crm_deals.stage` est un `varchar(30)` **sans borne**, aucune table de relance | `specs/044` |
| 9 | **Issue client** | acceptation ou refus | devis `accepted`/`refused`, deal gagné/perdu | — | ERP + CRM | **EXISTE** (les deux états existent déjà) | `specs/027` |
| 10 | **Échéancier** | devis accepté | acompte + soldes datés, déclenchés par un fait | **encaissement d'acompte vérifié par l'humain** | **nouveau** | **ABSENT** : `erp_documents` n'a qu'**une** `due_on` + `payment_term_days` ; `erp_payments` est un règlement isolé, sans ligne d'échéance | `specs/044` |
| 11 | **Production** | échéancier + atelier ouvert | site livré, testé, sécurisé | validation de recette | atelier codage + moteur #17 + sandbox | **EN COURS** : #17 `PROVEN-LIVE` **mais écrit dans le dépôt Kelyos** (`root: process.cwd()`) | `specs/039` → `specs/033`, `specs/035` |
| 12 | **Suites** | livrables | factures d'acompte/solde, maintenance annuelle, docs | validation | ERP + moteur #29 | **PARTIEL** : facturation unitaire existe, pas de récurrence | `specs/043`, `specs/044` |

**Ce que la table dit d'utile** : neuf segments sur douze **s'appuient sur du déjà livré**. Trois sont
absents et ce sont exactement les trois qui portent l'argent et le temps (3/4/5 → modélisation et
chiffrage, 8 → relances, 10 → échéancier). Et le segment 11 est **bloqué par un défaut**, pas par un
manque de fonctionnalité.

---

## 2. État mesuré du dépôt (31/10/2026)

| fait | mesure |
|---|---|
| Catalogue des moteurs | **29** entrées (`id: "` × 29), numéros historiques **1 → 28**, `legacyNumber: null` × 2 (`integrity-engine`). Le prochain moteur est donc l'**entrée 30**, numéro **#29** — pas #31 (voir §4) |
| Applications du dock | **11** `AppId` (assistant, agents, dashboard, workspaces, crm, erp, code, terminal, files, notes, settings) |
| Tables de **service / prestation** | **aucune** (45 tables inventoriées, `ref_*` = `country_packs`, `currencies`, `tax_rates`, `unit_codes` uniquement) |
| Tables de **taux horaires / TJM** | **aucune**. `payment_term_days` et `discount_terms_bps` existent, aucun taux de main-d'œuvre |
| Tables d'**échéancier** | **aucune**. `erp_documents.due_on` (une date) ; `erp_payments` = un règlement (`amount_cents > 0`, `paid_on`, méthode parmi 5), sans rattachement à une ligne d'échéance |
| Tables de **relance / activité** | **aucune**. `crm_deals` porte `stage varchar(30)` DEFAULT `'new'` **sans `CHECK`**, `expected_close_date`, et un lien `kernel_project_id` **déjà prévu** |
| Coût de production | `prd_time_entries` = `minutes_int` (entier, borné à une journée) + `logged_on`. **La matière du coût existe ; le taux qui la convertit en argent n'existe pas** |
| Chaîne de mails | `kernel_mail_outbox` : `state` DEFAULT `'approval_required'`, `dedupe_key`, `expires_at`, `attempts` → une relance **ne peut pas** partir sans une décision d'approbation, telle quelle |
| Rails déjà prouvés | missions orchestrées (`kernel_orchestrated_missions` + journal d'étapes), approbations `argsHash`/TTL (#9), notifications (0020), artifacts (#25), RAG `rag_chunks vector(768)` |

---

## 3. Le modèle de données qui manque (et ses gardes)

Tout ce qui suit est **additif**. Aucune colonne existante n'est retirée, aucune valeur n'est
inventée : chaque garde ci-dessous **refuse en nommant**. Les montants sont des **entiers de
centimes** (déjà la loi du dépôt : `amount_cents`, `minutes_int`), les taux en **bps** (déjà la loi :
`discount_terms_bps`, `tax_bps`). **Les deux tables de saisie (`ref_services`, `ref_rate_cards`) ont
un écran, nommé au §9** — personne n'attend que je recopie un tarif dans une semence.

| table | rôle | gardes principales |
|---|---|---|
| `ref_service_families` | familles : `creation`, `refonte`, `modernisation`, `maintenance`, `formation`, `exploitation`, `conseil` | liste **fermée** par `CHECK` ; une famille inconnue est refusée |
| `ref_services` | catalogue de prestations : code, libellé, famille, **mode** (`forfait` \| `regie` \| `recurring`), unité (`jour` \| `heure` \| `lot` \| `an`), durée typique | `UNIQUE (tenant_id, code)` ; `mode` borné ; durée typique > 0 ; `recurring` ⇒ unité `an` ou `mois` |
| `ref_rate_cards` | **TJM et taux horaires**, par rôle/niveau, **versionnés dans le temps** | `valid_from`/`valid_to` sans chevauchement par (rôle, tenant) ; taux en bps entier > 0 ; un chiffrage **fige** le `rate_card_id` utilisé |
| `estimates` | chiffrage d'une opportunité : deal, client, statut (`draft`/`priced`/`validated`/`superseded`) |FK tenant-composite ; un `validated` est **figé** (gel à l'émission, règle §6.6 de `CHANTIERS.md`) |
| `estimate_lines` | ligne = service × quantité × taux → coût interne **et** prix client | `service_id` + `rate_card_id` obligatoires : **aucune ligne sans taux nommé** ; `cost_cents` et `price_cents` séparés, tous deux > 0 sauf remise justifiée |
| `estimate_options` | **les versions du prix** (ex. Essentiel / Confort / Clé en main) | au moins 2 options, exactement une `is_default` ; chaque option porte sa propre somme |
| `erp_payment_schedules` | échéancier rattaché à un devis/facture : déclencheur (`on_acceptance`, `on_delivery`, `date`), base de calcul | FK vers `erp_documents` **tenant-composite** ; un seul échéancier `active` par document |
| `erp_payment_schedule_lines` | une échéance : libellé, **pourcentage OU montant** (exclusifs), date, rang, rattaché à un `erp_payments` encaissé | somme des pourcentages = **exactement 10 000 bps** ; `percent` et `amount_cents` non tous deux nuls ; rang unique ; une échéance payée ne se réécrit pas |
| `crm_pipeline_stages` | **le pipeline borné** : `new`, `qualified`, `quoted`, `relance_1..3`, `won`, `lost`, `dead` | `CHECK` sur la liste ; une transition **hors liste** est refusée ; `lost`/`won` terminaux |
| `crm_followups` | une relance : canal (`mail`/`tel`), échéance, modèle, résultat | FK vers le deal ; un `mail` **passe par l'outbox** (jamais de `fetch` direct) ; une relance à date future n'est pas exécutable |

**Le point qui rend la chaîne fiable** : `estimate_lines` porte à la fois `cost_cents` (ce que ça coûte
à Kelyos : temps relevé × taux du rôle) et `price_cents` (ce qui est vendu). Sans cette séparation,
impossible de répondre à la question qu'une agence pose en permanence : **« est-ce que ce projet est
rentable ? »** — et sans `rate_card_id` figé à la validation, le calcul ne serait plus reproductible
le jour où le TJM change.

---

## 4. Le moteur de services et tarification — `specs/043`

**Numérotation, mesurée** : le catalogue porte **29** entrées et le plus haut numéro historique est
**28**. Le moteur demandé est donc l'**entrée 30, numéro `#29`**, `legacyNumber: 29`. Votre « 31ᵉ »
correspond à l'intuition (il manque un moteur) mais pas à l'inventaire ; l'écart est consigné plutôt
que corrigé en silence.

**Nom** : `pricing-engine` — *moteur de services, de coûts et de tarification*.

**Ce qu'il est** : un moteur **déterministe de calcul**, piloté par les **données** du §3. Il ne parle
pas à l'extérieur, ne touche pas le disque, et **n'appelle jamais un LLM**. Le même dossier d'entrée
rend le même résultat, à la milliseconde près, et produit une **trace de calcul** rejouable.

Les cas de calcul, nommés (chacun = au moins un test) :

| famille | cas |
|---|---|
| Forfait | prix par prestation × quantité ; remise contractuelle en bps ; plancher de vente |
| Régie | jours/hommes × TJM **par rôle** ; majoration d'urgence (bps) ; seuil de reconduction |
| Coût interne | `minutes_int` relevées × taux de coût du rôle → coût réalisé ; écart estimé/réel |
| Marge | cible → prix (`prix = coût / (1 − marge)`), et l'inverse (prix → marge réelle) ; **jamais** de division par zéro : marge = 10 000 bps ⇒ refus nommé |
| Versions | options multiples sur un même chiffrage, totaux indépendants, une seule par défaut |
| Reprise / refonte | % de l'existant repris, inventaire de pages/composants comme quantité |
| Maintenance | annuelle récurrente, indexation, fenêtre d'engagement, date d'échéance suivante |
| Formation | par stagiaire, par jour, par session ; lieu (sur site = jours de déplacement) |
| TVA | pack pays (`ref_country_packs`), taux depuis `ref_tax_rates` (**pas** la liste française fermée) |
| Multi-devises | `ref_currencies`, taux de change **apporté en entrée** (le moteur ne l'invente pas) |
| Échéancier | répartition en pourcentages (acompte X %, solde à la livraison, reliquat à J+30) avec **somme = 10 000 bps** |
| Retards | intérêts (`late_payment_interest_bps`) et pénalité forfaitaire (`late_penalty_*`), déjà en base |
| Arrondis | entier de centimes, règle d'arrondi **unique** et écrite ; jamais de flottant |

**Traçabilité** : chaque prix produit porte `(estimate_id, empreinte des entrées, identifiants des
cartes de taux, version du moteur)`. Une facture de 2027 doit pouvoir être **re-calculée** avec les
taux de 2026 — c'est la définition d'un calcul auditable, et c'est ce qui rend le #29 gouverné plutôt
qu'utile.

**Ce qu'il refuse** : un service sans famille, une ligne sans carte de taux, une échéance dont la
somme des pourcentages est ≠ 10 000 bps, une marge cible de 100 %, une durée nulle, un taux de change
absent, une prestation d'un autre tenant. Chaque refus est **nommé**, aucun n'est un `500`.

---

## 5. Où le LLM passe — et où il ne passe pas

| le LLM (#19 + C-115 + artefacts #25) | le moteur #29 |
|---|---|
| rédige le cahier des charges, les Spécifications Techniques, les docs d'exploitation, le corps du mail client, la notice de recette | calcule coûts, prix, versions, TVA, échéances |
| propose une structure de diagramme (le **texte** Mermaid), que l'atelier #30 rend et valide | ne produit **aucun** texte |
| peut suggérer un plan de charge (**en jours**, comme hypothèse à valider) | ne devine jamais une durée : une durée non saisie est un refus |

La frontière est une règle, pas une préférence : **un nombre qui sort d'un LLM n'est pas une preuve**.
Le dossier de validation humaine doit pouvoir dire « ce prix vient de ces lignes, ces taux, ces
quantités » — donc tout ce qui est argent vient du #29, et le LLM **ne fait que raconter** le résultat.

---

## 6. Les gardes humaines de la chaîne

Vous en nommez quatre, et le dépôt sait déjà les tenir :

1. **CDC validé** → artefact #25 en statut `validated`, horodaté, auteur = principal authentifié.
2. **Maquettes et diagrammes validés** → idem, par artefact.
3. **Prix validé** → `estimates.status = validated` + **gel** des lignes et des cartes de taux.
4. **Acompte encaissé** → **un humain saisit le fait** (`erp_payments`) ; aucune banque, aucun
   auto-débit dans la V1. La production démarre quand la **ligne d'échéance** de l'acompte est
   marquée payée, pas quand le devis est accepté.

Et une cinquième que vous n'avez pas nommée mais que la chaîne impose : **la relance part-elle sans
humain ?** `kernel_mail_outbox` est `approval_required` par conception (feature 022). Deux options, à
trancher au P1 de `specs/044` : (a) la relance garde l'approbation unitaire — lent, mais conforme à ce
qui est prouvé ; (b) une **cadence pré-approuvée** (politique signée : modèle + intervalle + nombre
maximal) qui laisse partir un mail **sans** approbation unitaire, avec trace. Je recommande **(b)**
parce que « gère les relances automatiquement » est dans votre mandat, et parce qu'une politique
signée une fois reste plus gouvernée qu'une file d'attentes que personne ne regarde.

---

## 7. Ordre d'exécution, et pourquoi

| ordre | unité | pourquoi cette place |
|---|---|---|
| 1 | **`specs/039`** (C-118, sandbox) | **Bloquant, et vous l'avez tranché D1.** Livrer le site d'un client aujourd'hui signifierait écrire les fichiers du client **dans le dépôt de Kelyos** (`root: process.cwd()`). Toute la chaîne produit des fichiers : on ferme la porte avant d'ouvrir l'atelier |
| 2 | **`specs/043`** (C-122, moteur #29 + modèle d'argent) | Sans services, taux, coûts et échéances, le hub n'a rien à calculer ni à envoyer. **C'est le maillon le plus demandé et le plus absent** |
| 3 | **`specs/044`** (C-123, pipeline, relances, échéancier) | Le segment 8/10/12 : la vente continue sans l'humain. Dépend de 043 (les montants) et de l'outbox (existante) |
| 4 | **`specs/030`** puis **`specs/032`** (diagrammes, maquettes) | Segments 3 et 4. Slots réservés **vides** : ni spec ni code. Ils alimentent le chiffrage (nombre de maquettes, pages, composants) donc ils viennent **avant** le hub, pas après |
| 5 | **`specs/042`** (C-121, Production web = **hub**) | Le hub **orchestre** des capacités qui doivent exister. Construit en premier, il serait une interface sur du vide |
| 6 | `specs/033`, `specs/035` (codage, déploiement) | Segments 11 et livraison réelle, dans l'atelier fermé par 039 |

**Ce que l'ordre ne promet pas** : une date. Six unités, dont quatre sans spécification écrite. Le
premier livrable visible de la chaîne complète sera « un devis chiffré et validé pour un client du
CRM », pas « un site livré » — et c'est délibéré : le devis est le nœud où tout le monde se rencontre
(client, prix, TVA, échéances, mail).

---

## 8. Ce que ce document refuse d'écrire

- **Pas de Figma.** Vous citez Figma comme outil ; le dépôt n'a **aucun** connecteur sortant gouverné
  (feature `specs/025` = passerelle à liste fermée, admise, **non implémentée**). Les maquettes
  livrables seront donc **produites par Kelyos** (Mermaid + artefacts + HTML) ; un connecteur Figma
  sera une **unité distincte**, nommée le jour où elle s'ouvre, pas une promesse glissée ici.
- **Pas d'encaissement automatique** : pas de PSP, pas de prélèvement, pas de virement initié.
  L'humain constate, la base enregistre.
- **Pas de prix sortis d'un LLM** (§5).
- **Pas de prospection sans sol** : une relance est une `crm_followups` **et** un mail dans l'outbox,
  jamais un `fetch` improvisé dans un écran.
- **Pas de conformité monétaire** : le moteur calcule, il ne certifie ni la TVA ni les mentions
  légales d'un devis (déjà la limite écrite de `specs/027`).
- **Pas de chiffres d'étapes pour 042/043/044** avant leur P1. J'ai admis 042 sans chiffrage en
  expliquant pourquoi ; la règle tient pour les deux nouveaux.

---

## 9. Le paramétrage passe par l'interface, pas par la conversation

**Réponse du propriétaire, 31/10/2026** — à ma demande de chiffres (§10 de la carte produit) :
« dans les paramétrages de l'entreprise, tu crées une section me permettant de paramétrer tout ça.
Du coup au moindre changement, à la moindre évolution de l'activité, je peux intervenir sur les
tarifs. Pour les prestations, tu dois créer dans l'ERP une section de gestion des services pour que
je puisse créer des services au cas par cas. Lorsque l'ERP fera un devis, ces services pourront être
récupérés et utilisés pour créer une prestation de base. »

**J'approuve, et ce n'est pas un confort : c'est un gain de gouvernance.** Des tarifs reçus en
conversation deviennent des valeurs que je recopie dans du code ou une semence — donc figées, donc
fausses dès la première évolution de votre activité. Des tarifs saisis dans l'application sont des
**données du tenant**, horodatées, relues, et modifiables sans ouvrir un fichier. Cela rend aussi la
capacité **atteignable** : un modèle de l'argent sans écran de saisie serait une capacité absente
(invariant 11 de `specs/CHANTIERS.md`).

### 9.1 Les deux écrans, et la frontière entre eux

| écran | où | ce qu'il règle | portée |
|---|---|---|---|
| **Paramétrage tarifaire** | **Réglages**, nouvelle section à côté de « Entreprise » (patron déjà livré : la section `T033` écrit l'identité légale sur `kernel_tenants`, **jamais** sur `settings`) | les **cartes de taux** (rôle/niveau → taux de coût et TJM, **avec date de départ**), la **marge cible** par famille, les **modalités par défaut** (acompte en %, solde à la livraison, reliquat J+30), la devise | `erp:write` — **aucune portée nouvelle** (même motif de rejet que `workspace:write` en `specs/039`) |
| **Services** | **ERP**, troisième onglet du conteneur (mesuré : `Erp.tsx` est un conteneur à `MODULES` avec `role="tablist"` et `data-testid="erp-module-…"` — Facturation et PDP y sont déjà) | la **prestation au cas par cas** : code, libellé, famille bornée, mode (forfait / régie / récurrent), unité, durée typique, **prix de vente**, service actif/inactif | `erp:read` / `erp:write` |

La frontière est nette pour ne pas dupliquer l'argent : **Réglages = ce que ça coûte et ce qu'on
vise** (taux interne, marge, modalités) ; **ERP Services = ce qui est vendu** (le catalogue, son
prix client, son unité). Un service ne connaît pas le TJM d'un développeur, il connaît son prix.
Le moteur `#29` est le seul endroit qui rapproche les deux.

### 9.2 La règle qui rend « intervenir à tout moment » sans danger

Modifier un tarif ne doit **jamais** réécrire le passé. Décision écrite ici, et elle conditionne
l'interface :

- une carte de taux n'est **pas modifiée**, elle est **remplacée à compter d'une date** :
  `valid_from` / `valid_to` sans chevauchement par (tenant, rôle). L'écran affiche donc
  « **à partir du …** », pas « valeur en cours » ;
- un chiffrage **fige** l'identifiant de la carte utilisée ; un document émis (devis, facture) porte
  sa **propre copie** (libellé, unité, quantité, prix, TVA) — le lien vers le service reste pour la
  **trace**, pas pour le calcul ;
- conséquence mesurée : `erp_document_lines` n'a **aucun** lien vers une prestation (colonnes
  relevées le 31/10 : `description`, `quantity_hundredths`, `unit_price_cents`, `tax_bps`,
  `unit_code`, `item_*`, `tax_rate_id` — **ni `service_id`, ni `cost_cents`**). La liaison sera
  **additive** (deux colonnes nullables), et `cost_cents` restera **du côté de l'estimate**, pas du
  document commercial : un client ne voit pas votre coût interne.

### 9.3 Ce que la base autorise réellement (mesuré en live le 31/10/2026)

| fait | mesure | conséquence |
|---|---|---|
| Un `EXCLUDE USING gist` sur une période **fonctionne sur ce serveur** | bloc `DO $$` joué sur Neon : second insert à date chevauchante **refusé** par la base (`exclusion_violation`), table `TEMP` nettoyée dans le même bloc, résidu 0 | le non-chevauchement des cartes de taux peut être **tenu par PostgreSQL**, pas par une promesse |
| `btree_gist` est **proposé** (`1.8`) mais **installé : non** (`pg_extension` = `plpgsql`, `vector`) ; rôle connecté `neondb_owner`, **non superuser** | `[à vérifier]` au P2 de `specs/043` : scoper l'exclusion **par rôle et par tenant** demande `btree_gist` | si `CREATE EXTENSION` échoue, parade écrite d'avance : `UNIQUE (tenant_id, rôle, valid_from)` + contrôle de chevauchement dans un **module pur** + insertion sérialisée. Un `CHECK` ne voit pas les autres lignes — précédent mesuré : `isLegalRate()` en feature 027 |
| `settings` est une table **globale sans `tenant_id`** et `/api/settings` **sans garde** (D-FK-04, D-FK-02) | déjà consigné | le paramétrage tarifaire n'y touchera **pas** : il écrit des tables gouvernées du tenant, derrière `runGuarded` |

### 9.4 Ce que ça change au programme

- le périmètre de **`specs/043` (C-122) s'élargit de deux écrans** — il porte désormais : modèle de
  l'argent, moteur `#29`, **Services (ERP)** et **Paramétrage tarifaire (Réglages)** ;
- **l'ordre ne change pas** : `039` (sandbox, D1 bloquant) reste premier. Ces écrans ne sont pas
  un chemin de traverse : ils seront livrés par l'unité qui possède leurs tables, pas avant ;
- la règle « pas de chiffres d'étapes avant le P1 » tient ; si la mesure au P2 montre que les deux
  écrans dépassent ce qu'une unité peut prouver proprement, **je propose un découpage** (une unité
  par écran) au lieu de laisser grossir `specs/043` en silence.
