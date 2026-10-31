# Spec — Parcours unique entre applications : un seul chemin relie CRM, facturation, espaces et production, sous une seule session

**Feature** : 023 · registre **P058** · chaîne **G7** · moteur : **assemblage** (aucun moteur nouveau)
**Statut** : spécifié · **Admission** : `specs/REGISTRE.md` (inscrite **avant** tout plan — FR-004)
**Cycle** : `/speckit.specify` → `/speckit.plan` → `tasks.md` → `implement` → `converge`

---

## 1. Terrain mesuré avant écriture (2026-10-29)

| Mesure | Résultat | Commande / source |
|---|---|---|
| Applications montées | **11** `case` : `assistant`, `agents`, `dashboard`, `workspaces`, `crm`, `erp` (vue « Facturation »), `code`, `terminal`, `files`, `notes`, `settings` | `src/components/apps/registry.tsx` |
| Pages de l'application | **2** dossiers de route : `about`, `api`. **Aucune** route par application → le cockpit est **une seule page**, donc **aucune URL** ne désigne un écran | `Get-ChildItem src/app` |
| Contrat de navigation | `openApp(appId)` ne prend **aucune cible** ; `Win` ne porte **ni entité ni référence** ; `focusWin` ne transporte rien | `src/store/useOS.ts:8-20,64,127-154` |
| Liens inter-applications | **3** appels `openApp(` dans `src/components/apps/*.tsx`, **tous** dans `Terminal.tsx` ; **0** dans CRM, Facturation, Espaces, Dashboard, Notes | `Select-String` |
| CRM → Facturation | **un seul sens**, et c'est une **lecture** : `Facturation.tsx` lit les contacts CRM (`listCrmContacts`) ; le CRM n'offre **aucune** action vers un document | `Facturation.tsx:23,138` ; `Crm.tsx` (0 occurrence) |
| Devis ↔ espace | `erp_documents.kernel_project_id` **existe**, le contrat d'entrée accepte `projectId`, mais l'écran **ne l'envoie jamais** | `schema.ts:718` ; `erp-input.ts:73,126,148` ; `Facturation.tsx` (0 `projectId`) |
| Documents d'un espace | filtres serveur : `kind`, `status`, `contactId` **seulement** — **aucun** filtre `projectId` | `src/app/api/erp/documents/route.ts:65-77` |
| Production | `prd_deliverables` / `prd_time_entries` sont rattachés au **projet** ; panneau **additif** dans `Workspaces.tsx` ; **aucun** lien document ↔ livrable | `schema.ts:912+` ; `ProductionSection.tsx` |
| Lignée devis → facture | `source_quote_id` + index unique **partiel** (conversion une fois) ; la conversion est **déjà** à l'écran ; `sourceQuoteId` est dans le modèle client mais **n'est jamais rendu** | `schema.ts:740,758` ; `erpClient.ts:47` ; `Facturation.tsx` (0 occurrence) |
| Session | `useSession` porte un signal d'invalidation (`epoch`) ; **2** consommateurs (`Dashboard`, `SessionMenu`) ; **9** composants consomment un client gouverné **sans** y souscrire | `src/lib/session/useSession.ts:94,110` |
| Portées | `SCOPE` = **18** | `src/lib/kernel/types.ts` |
| Moteurs | **29** au catalogue ; **23** `PROVEN-LIVE` ; **6** non : `#10` `NOT_PROVEN`, `#11` `UNIT-PASSED`, `#12` `UNIT-PASSED`, `#18` `CONTRACT-PROVEN`, `#20` `SCAFFOLDED`/`NOT_PROVEN`, `#28` `CONTRACT-PROVEN` ; **0** `PLANNED`, **0** `MISSING` | `engines.ts` ; `scripts/audit-catalogue-evidence.ts` (0 violation) |
| Applications de développement web | **0** : aucune `AppId` de ce genre dans `apps.ts`. ADR-0003 range les capacités « frontend / backend / base de données » en `CAPACITÉ #17` + `Terminal`/`Code`, **pas** en application | `src/lib/apps.ts` ; `docs/adr/0003` |
| Contrat d'environnement | `.env.example` documente **8** clés ; `.env.local` en porte **29** distinctes, dont **25** absentes du modèle ; **12** ne sont lues par **aucune** ligne de `src/` (`GOOGLE_*`, `FIGMA_TOKEN`, `SERPAPI_API_KEY`, `XAI_*`, `GROQ_*`, `GEMINI_*`, `OPENROUTER_*`, `SPOTIFY_*`, `YOUTUBE_*`) | comparaison `.env.example` ↔ `.env.local` ; `Select-String` sur `src/` |

### 1.1 Ce que la mesure impose

1. **Les applications sont des tiroirs juxtaposés.** Onze écrans coexistent, mais rien ne relie un
   contact à son devis, un devis à son espace, un espace à ses factures. L'opérateur recopie des
   identifiants à la main — exactement ce qu'un cockpit est censé supprimer.
2. **La session n'est pas partagée.** `Dashboard` seul écoute `epoch` ; les neuf autres consommateurs
   de données d'un tenant continuent d'afficher les lignes de l'identité précédente après une
   connexion ou une déconnexion. Ce n'est pas un défaut d'affichage, c'est **une fuite de visibilité**.
3. **Le lien le plus utile n'est pas représentable à l'écran, mais il l'est en base.** Un document
   porte déjà `kernel_project_id` ; un devis porte déjà `source_quote_id`. Aucune migration n'est
   nécessaire pour le parcours demandé — seulement un chemin pour **saisir** et **suivre** ces liens.
4. **Deux demandes du mandat ne sont pas des défauts, ce sont des décisions non prises** :
   les applications de développement web n'existent pas **par choix** (ADR-0003), et douze clés
   d'environnement n'ont **aucun consommateur** — une clé n'est pas une fonctionnalité. G7 ne les
   créera pas ; il ne doit pas non plus les annoncer (§ 9).

---

## 2. Récits d'utilisation

### US1 — Du contact à son devis, sans recopier d'identifiant (priorité P1)

En tant qu'opérateur, je suis dans le **CRM** sur un contact (ou une affaire). Un lien m'ouvre
**Facturation** déjà cadrée sur ce contact ; la création d'un devis reprend ce contact sans que je le
choisisse une seconde fois. Depuis un devis, un lien me ramène au **contact CRM** qui le porte.

**Critères** : le contact affiché dans Facturation est **le même** que celui du CRM (même identifiant,
même nom) ; aucun identifiant n'est saisi, collé ni deviné ; une affaire ouvre le contact qu'elle porte
— elle n'invente pas un contact.

### US2 — Du devis à l'espace et à la production (P1)

En tant qu'opérateur, j'attache un devis à l'un de **mes espaces** ; la production (livrables, temps)
vit sur cet espace. Depuis le devis je rejoins l'espace, et depuis l'espace je vois **exactement** les
documents commerciaux qui lui sont attachés, avec leur état **dérivé** (émis, encaissé, en retard).

**Critères** : un devis attaché à l'espace A n'apparaît **jamais** sous l'espace B ; l'écran de
l'espace et l'écran de facturation annoncent **le même nombre** de documents (pas un filtrat sur la
première page) ; une liste tronquée le **dit**.

### US3 — De la production à la facture, et retour (P1)

En tant qu'opérateur, une fois le travail livré, je convertis le devis accepté en facture ; la facture
**nomme son devis d'origine** et le devis **nomme sa facture**. Le retour entre les deux est un lien,
pas une recherche dans une liste.

**Critères** : la lignée affichée vient de `sourceQuoteId` **lu**, pas d'une déduction par numéro ou
par montant ; un devis déjà converti le dit et ne propose pas une seconde conversion (règle de base
existante) ; aucun montant n'est recalculé par le lien.

### US4 — Une seule session pour tous les écrans (P1)

En tant qu'opérateur, je me connecte ou je me déconnecte **une fois** ; les onze applications
s'alignent. Aucun écran ne continue d'afficher les lignes de l'identité précédente, et aucun ne
prétend « déconnecté » quand la session est seulement **illisible**.

**Critères** : après déconnexion, **zéro** ligne d'un tenant reste visible dans les applications qui
en affichaient ; après connexion, chaque écran relit ce qu'il a le droit de lire ; un état de session
inconnu est **dit** inconnu, jamais transformé en « non connecté ».

### US5 — Un lien ne fait jamais une écriture (P2)

En tant qu'exploitant, je vérifie qu'un lien **navigue** et n'exécute rien : ni création, ni
conversion, ni envoi, ni approbation. Les écritures restent des gestes explicites.

**Critères** : le nombre d'écritures en base est **identique** avant et après un parcours complet de
liens ; une cible invalide ou inconnue est **refusée** avant tout appel réseau.

### US6 — Un lien dit où il mène, et ne ment pas sur ce qu'il ouvre (P2)

En tant qu'opérateur, un lien porte un libellé qui décrit sa destination (« Ouvrir le contact dans
CRM »), il est atteignable au clavier, et lorsque la cible est inaccessible (droits, suppression,
autre tenant) l'écran l'annonce **sans** laisser deviner son existence.

**Critères** : libellé explicite et focusable ; après ouverture, le focus entre dans la fenêtre cible ;
une cible d'un autre tenant rend « introuvable », mot pour mot comme une cible absente.

---

## 3. Exigences fonctionnelles

- **FR-001** Un **seul** contrat de navigation : toute application peut demander « ouvrir
  l'application *A* sur l'entité *E* », où *A* appartient à la liste **fermée** des onze `AppId` et *E*
  à une liste **fermée** de natures (`contact`, `deal`, `project`, `document`, `deliverable`) portant
  un identifiant. Une nature ou une application inconnue est **refusée** : aucune navigation, aucun
  appel réseau.
- **FR-002** La demande de navigation est **éphémère** : en mémoire seulement, jamais persistée
  (`localStorage` exclu), consommée **une fois** par l'application cible, et effacée à tout changement
  d'identité (voir FR-011).
- **FR-003** Ouvrir une application **déjà ouverte** la ramène au premier plan et lui délivre la
  cible. **Aucune** seconde fenêtre n'est créée — la règle actuelle de `openApp` est conservée.
- **FR-004** Depuis le **CRM**, un contact et une affaire exposent un lien vers **Facturation** cadrée
  sur ce contact. Une affaire transmet **le contact qu'elle porte** ; elle ne fabrique aucune donnée
  commerciale.
- **FR-005** Depuis **Facturation**, chaque document expose un lien vers le **contact CRM** qu'il
  porte (`contactId` lu, jamais un nom saisi) et, s'il y en a un, vers son **espace**.
- **FR-006** Le formulaire de document permet d'**attacher** le document à l'un de ses espaces. Un
  document attaché à un espace qui n'est pas du tenant est **refusé** par le serveur (règle de clé
  composite existante), et l'écran rend le refus tel quel.
- **FR-007** Depuis **Espaces**, un projet expose la liste **exacte** de ses documents commerciaux
  (devis et factures), filtrable par nature, avec l'état **dérivé** de chacun (émis, encaissé, en
  retard) et un retour vers le document. Cette liste est **portée par le serveur** : elle ne peut pas
  être obtenue en filtrant côté écran la première page d'une liste globale.
- **FR-008** Depuis **Facturation**, une facture expose le lien vers son **devis d'origine** ; un devis
  expose le lien vers la facture qui en est issue, ou dit qu'il n'a pas été converti. La lignée vient
  de `sourceQuoteId` **lu**.
- **FR-009** La **conversion** devis → facture reste un geste explicite, accessible depuis le devis
  (elle l'est déjà) ; elle est **conservée** à l'identique et n'est pas déclenchée par un lien.
- **FR-010** Depuis **Espaces**, le panneau de production d'un projet expose un lien vers les
  documents commerciaux de ce même projet. Aucun montant, aucun avancement, aucune durée n'est
  recalculé par la navigation : chaque écran continue de calculer avec **son** module, et l'écran qui
  affiche une valeur la **tient de sa propre source**.
- **FR-011** **Session unique** : toute application qui affiche des données d'un tenant souscrit au
  **même** magasin de session. À un changement d'identité (connexion, déconnexion, révocation, lecture
  devenue impossible), elle **vide** ou **relit** son contenu ; elle ne conserve **jamais** les lignes
  de l'identité précédente.
- **FR-012** **État honnête** : session absente → « session requise » avec le motif **rendu par le
  serveur** ; session illisible → « session inconnue » ; portée manquante → « non autorisé ». Ces
  trois états sont **distincts** et jamais confondus avec « aucun résultat ».
- **FR-013** **Aucune exécution implicite** : la navigation n'écrit rien. Elle ne crée, ne convertit,
  n'envoie, n'approuve et ne supprime rien. Les écritures restent des soumissions explicites avec
  leurs portées dédiées.
- **FR-014** **Aucune portée nouvelle ni élargie** : chaque lecture garde sa portée de domaine
  (`crm:read`, `erp:read`, `production:read`, `project:read`). Naviguer ne donne **aucun** droit
  supplémentaire ; l'écran cible applique **ses** règles, côté serveur.
- **FR-015** **Bornes** : toute liste reste bornée (100 par défaut) et annonce `truncated`. Une
  lecture « documents d'un espace » est **ciblée par le serveur** et son décompte est exact même si la
  page rendue est tronquée.
- **FR-016** **Cibles opaques** : un identifiant de cible qui n'est pas un UUID est refusé **avant**
  tout appel réseau ; un identifiant appartenant à un autre tenant rend « introuvable », sans révéler
  son existence ni son propriétaire.
- **FR-017** **Additif seulement** : aucune nouvelle `AppId`, aucune fenêtre nouvelle, aucun thème,
  aucune table, aucun groupe de route. Au plus **un** filtre additif de lecture sur une route
  existante (documents par espace) et des champs **additifs** dans les clients existants.
- **FR-018** **Libellés fidèles** : un lien qui navigue est libellé par sa destination. Aucun bouton
  de navigation ne porte un verbe d'action (`Créer`, `Convertir`, `Envoyer`) qui laisserait croire à
  une écriture.
- **FR-019** **Accessibilité** : chaque lien est un contrôle focusable avec un intitulé explicite ;
  après ouverture, le focus entre dans la fenêtre cible (le titre de l'écran est la première cible) ;
  aucun piège au clavier ; contrastes et attributs ARIA existants conservés.
- **FR-020** **Cohérence des chiffres** : l'écran d'un espace et l'écran de facturation affichent les
  **mêmes** documents et les **mêmes** états dérivés ; toute divergence mesurée est **montrée**, pas
  masquée.

---

## 4. Exigences non fonctionnelles

- **NFR-001 (pureté)** : la résolution d'une cible (validation de la nature, de l'identifiant,
  dérivation des liens affichables) vit dans un module **pur**, sans I/O, sans horloge, sans base.
  Les liens sont une **fonction de l'état déjà lu**.
- **NFR-002 (sécurité)** : aucune donnée personnelle dans l'état de navigation (ni nom, ni e-mail) —
  uniquement une nature et un identifiant ; aucune cible persistée ; l'état est effacé au changement
  d'identité ; aucune valeur secrète n'est rendue.
- **NFR-003 (non-régression)** : le parcours gouverné des missions (`missions → execute → read`),
  la garde d'approbation `#09`, le journal LOT 16 et les quatre onglets de `Facturation` restent
  **intacts**.
- **NFR-004 (porte)** : `tsc --noEmit` EXIT 0, suite complète verte, `eslint --max-warnings=0` sur les
  fichiers livrés.

---

## 5. Entités et liens (aucune table nouvelle)

Le parcours demandé est **déjà représentable** dans les 30 tables existantes :

| Lien | Support existant | Sens |
|---|---|---|
| Contact → documents | `crm_contacts.id` = `erp_documents.contact_id` (FK composite, `RESTRICT`) | lecture filtrée déjà servie (`?contactId=`) |
| Affaire → espace | `crm_deals.kernel_project_id` | affaire dans un espace |
| Document → espace | `erp_documents.kernel_project_id` (nullable) | **jamais saisi par l'écran** aujourd'hui |
| Devis → facture | `erp_documents.source_quote_id` + index unique partiel | conversion une fois |
| Espace → livrables/temps | `prd_deliverables.kernel_project_id`, `prd_time_entries` | production par projet |
| Contact + document → tenant | clés composites `(tenant_id, …)` | un lien inter-tenant est **inreprésentable** |

**Conséquence** : G7 n'ajoute **aucune** colonne et **aucune** table. Le seul manque est un
**chemin d'écran** (saisir `projectId`, lire par projet) et un **état de navigation**.

---

## 6. Décisions verrouillées (écrites avant tout plan)

- **D1 — Un contrat de navigation en mémoire, pas un routeur.** Le cockpit est une page unique
  (mesuré : 2 dossiers de route, `about` et `api`). Introduire des URL par application serait une
  refonte de coquille interdite par le plan global (« aucune nouvelle coquille, aucun nouveau
  routeur »). Le chemin unique est donc un **état éphémère** consommé par les applications.
- **D2 — Le contact est la clé de liaison, l'affaire ne l'est pas.** `erp_documents` ne porte aucune
  référence à `crm_deals`. Attribuer un devis à une affaire exigerait une colonne nouvelle, donc une
  migration décidée pour elle-même. G7 **ne le fait pas** : l'affaire ouvre le contact qu'elle porte,
  et le lien vers les documents est **celui du contact**. Limite dite, non simulée.
- **D3 — Le périmètre « documents d'un espace » est calculé par le serveur.** Filtrer côté écran la
  première page d'une liste globale produirait un décompte qui **ment** dès que le tenant dépasse 100
  documents. Le seul ajout serveur autorisé par G7 est un **filtre de lecture additif** sur la route
  existante ; aucun second chemin d'écriture n'est créé.
- **D4 — `epoch` est le seul signal d'invalidation.** Chaque application souscrit au magasin unique
  `useSession` ; aucune copie locale d'identité n'est introduite (pas de `persist`, pas de dérivation
  depuis un cookie).
- **D5 — Naviguer ne modifie rien.** Un lien ne peut pas écrire : c'est la règle héritée du LOT 17
  (« aucune relance automatique »), appliquée à l'interface.
- **D6 — Aucune application nouvelle.** Le parcours s'obtient par des liens **dedans** les écrans
  existants. Créer un atelier de développement web est une **unité distincte** (§ 9), pas une
  extension de G7.
- **D7 — Les moteurs non prouvés ne deviennent pas prouvés par un lien.** G7 ne relève aucun statut
  du catalogue. Un lien vers un écran partiel ne transforme pas `#10`/`#20` en capacités opérationnelles.
- **D8 — Un refus est rendu tel quel.** Les messages du serveur (portée, introuvable, conflit) ne sont
  pas reformulés par la couche de navigation.

---

## 7. Critères de succès

- **SC-001** Le parcours **contact → devis → facture → production** est réalisable **sans recopier un
  seul identifiant** : chaque saut est un lien visible, mesuré par un test de bout en bout.
- **SC-002** Après connexion ou déconnexion, **zéro** ligne de l'identité précédente reste affichée
  dans les écrans qui en montraient : **CRM**, **Facturation**, **Espaces** (panneau Production),
  **Notes** (panneau Mémoire), **Code** (audit et explicabilité) — les cinq écrans porteurs de lignes
  de tenant, comptés un par un.
- **SC-003** Un parcours complet de liens produit **zéro écriture** en base (comptage avant/après sur
  les tables concernées).
- **SC-004** Pour un espace donné, le nombre de documents vus depuis **Espaces** est **égal** au nombre
  vu depuis **Facturation** filtré sur le même espace, et **égal** au nombre en base — résidu zéro
  après nettoyage.
- **SC-005** **100 %** des listes tronquées l'annoncent (aucune liste silencieusement partielle).
- **SC-006** Invariants de coquille : `AppId` = **11**, groupes de route = **22**, `pgTable(` = **30**,
  `SCOPE` = **18** — inchangés.
- **SC-007** Une cible d'un **autre tenant** rend « introuvable » **mot pour mot** comme une cible
  absente (aucune fuite d'existence).
- **SC-008** `tsc --noEmit` EXIT 0, suite complète verte (socle **1974**), `eslint` 0 sur les fichiers
  livrés, `evidence.test.ts` **0 violation**.

---

## 8. Preuves attendues (avant de déclarer la feature livrée)

1. **Unitaires** : résolution de cible (natures/applications fermées, UUID refusé, cible consommée une
   fois), dérivation des liens affichables (contact/espace/devis/facture), effacement à `epoch`.
2. **Contrat de route** : filtre `projectId` additif (accepté, validé, absent = comportement
   inchangé), borne et `truncated` conservés ; non-régression des filtres `kind`/`status`/`contactId`.
3. **Magasin** : `openApp` avec cible ne crée **pas** de seconde fenêtre ; la cible est délivrée puis
   effacée ; un changement de session la supprime.
4. **Bout en bout (Playwright, serveur + Neon réels)** : contact CRM → devis pré-cadré → conversion →
   facture → espace → production, sans saisie d'identifiant ; déconnexion en cours de parcours →
   chaque écran vide ses lignes.
5. **Persistance réelle** : `scripts/verify-navigation-live.ts` — deux tenants, documents rattachés à
   un espace et lus **par espace**, comptage identique aux deux écrans, cible d'un autre tenant
   introuvable, **résidu 0**.
6. **Aucune écriture** provoquée par la navigation : comptage des lignes avant/après le parcours.

---

## 9. Limites et hors-périmètre (mesurés, non revendiqués)

- **Applications de développement web : absentes, et ce n'est pas un oubli de code.** ADR-0003 range
  les capacités « frontend / backend / base de données » en `CAPACITÉ #17` + `Terminal`/`Code` ; le
  dépôt ne compte **aucune** `AppId` de ce genre. Les créer (avec Figma, SerpAPI, Google OAuth,
  fournisseurs LLM…) est une **unité de travail distincte**, qui doit être admise pour elle-même
  (FR-004) : elle engage de nouveaux connecteurs et de nouveaux écrans, donc une autre décision.
- **Douze clés d'environnement sans consommateur** (`GOOGLE_CLIENT_ID/PROJECT_ID/SECRET`,
  `FIGMA_TOKEN`, `SERPAPI_API_KEY`, `XAI_API_KEY`, `GROQ_API_KEY`, `GEMINI_API_KEY`,
  `OPENROUTER_API_KEY`, `SPOTIFY_MUSIQUE_URI`, `YOUTUBE_MUSIQUE_URL` : **0** occurrence dans `src/`).
  Une clé n'implémente rien : chacune exige son connecteur, son contrat et sa preuve. De plus,
  **25** clés présentes dans `.env.local` sont **absentes** de `.env.example` — le contrat
  d'environnement du dépôt est donc incomplet, et sera complété **par l'unité qui consomme** la clé,
  jamais par une liste de noms sans usage.
- **Moteurs non `PROVEN-LIVE`** (inchangés par G7) : `#10` voix (`NOT_PROVEN`, matériel/service
  local), `#11` vision (`UNIT-PASSED`, modèle), `#12` gouvernance (`UNIT-PASSED`), `#18` mail
  (`CONTRACT-PROVEN`, aucun transport), `#20` passerelle cloud (`SCAFFOLDED`, décision D6),
  `#28` passerelle d'intégration (`CONTRACT-PROVEN`, externe au dépôt). Aucun n'est déclaré opérationnel.
- **Pas de lien profond par URL** (pas de routeur — D1), **pas de collaboration multi-utilisateur**,
  **pas de Gantt/Kanban** (toujours `ABSENT`), **pas d'attribution devis ↔ affaire** (D2).
- **Pas de migration, pas de commit, pas de push.**

---

## 10. Hypothèses

- Les écrans CRM, Facturation, Espaces et Production restent **les mêmes** ; seuls des liens, un
  sélecteur d'espace et un état de navigation sont ajoutés.
- Les données de démonstration existent (`KELYOS_DEMO_ENABLED`) pour la preuve navigateur ; la preuve
  live utilise des tenants éphémères, comme les unités 018→022.
- L'opérateur porte les portées de lecture de son métier ; un utilisateur partiel obtient un état
  « non autorisé » explicite, jamais une liste vide trompeuse.
- Le nombre de documents par espace reste sous la borne de 100 dans les scénarios de preuve ; au-delà,
  `truncated` est annoncé **et** le décompte exact reste servi par le filtre ciblé.
