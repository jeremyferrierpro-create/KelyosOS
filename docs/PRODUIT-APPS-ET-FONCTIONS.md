# KelyOS — Carte produit : applications, fonctions, voix

**Date :** 29 octobre 2026 · **Statut :** proposition à corriger par le propriétaire.

**Règle de ce document.** Il devient la **source unique** du produit. Une unité Spec Kit
(`specs/027+`) ne peut pas inventer une action qui n'est pas écrite ici. Chaque ligne porte
l'état **mesuré** du jour (lecture du code et preuves existantes) face à l'état **visé**.

**Ce qui est mesuré, et comment.** 11 applications montées (11 `case` dans
`src/components/apps/registry.tsx`, 11 `AppId` dans `src/lib/apps.ts`), 60 routes API dont
**50 gouvernées**, 29 moteurs dont **23 `PROVEN-LIVE`**, 13 clients purs
(`src/lib/*Client.ts`). Les actions listées ci-dessous viennent des fonctions exportées par
ces clients et des gestionnaires réels des composants — pas d'une intention.

---

## 1. Décisions du propriétaire (ratifiées le 29/10/2026)

| # | Décision | Conséquence |
|---|---|---|
| **D-P1** | La carte produit est écrite **avant** toute nouvelle implémentation | `specs/027+` naissent de ce document |
| **D-P2** | **La voix peut muter l'état**, avec confirmation vocale pour les écritures sensibles | Lect. débat et brouillons librement ; envoi/facture/suppression = **proposition** confirmée à la voix |
| **D-P3** | L'écoute permanente se fait par **mot-clé de réveil** | Dépendance technique tranchée par D-P4 |
| **D-P4** | La détection du mot-clé est **locale** (voie B) — le son ne sort **pas** avant le mot-clé | une dépendance à installer + une preuve d'absence de trafic avant réveil (§3.4) |
| **D-P5** | **Gmail branche la boîte d'envoi existante** : composition et traçabilité dans `kernel_mail_outbox`, Gmail comme **transport réel** | un seul chemin, un seul journal, l'approbation humaine conservée (§6) |
| **D-P6** | La facturation doit être **conforme à la législation française** et au format **e-facture** — « c'est obligatoire » | la conformité passe **avant** l'esthétique : `specs/027` (§5) |
| **D-P7** | **Tous les outils de développement web** doivent exister de bout en bout : maquettage, planification, diagrammes, schémas, codage, déploiement | **six applications à créer** (§8), sans exception assumée |
| **D-P8** | L'ERP et le CRM actuels **ne respectent pas la législation française** (constat du propriétaire) | confirmé par mesure : **0** SIREN, **0** adresse, **0** n° de TVA dans **toutes** les migrations (§5.2) |
| **D-P9** | Le CRM et l'ERP doivent être **100 % adaptables à l'Europe et à l'Union européenne** | on modélise en **EN 16931** (norme sémantique UE) et on **sérialise** en Factur-X, UBL/Peppol ; règles par pays **en données sourcées** (§5.6) ; le **pays du vendeur** choisit le régime, aucun défaut « FR » |
| **D-P10** | Il faut un **registre des chantiers** : `1 chantier = x étapes = x phases = tests unitaires + tests E2E`, analysé à chaque **début** et **fin** de chantier | `specs/CHANTIERS.md` — créé, **16** chantiers ouverts, **108** étapes, **69** tests unitaires, **15** E2E, protocole en 8 phases |

---

## 2. Défauts constatés à l'écran (à corriger en premier)

Mesurés le 29/10/2026 sur l'instance `127.0.0.1:3000` par pilotage navigateur réel.

| # | Défaut | Preuve |
|---|---|---|
| E-1 | **Le dock ne nomme aucune application** : 11 icônes + Spotlight, **aucun libellé** (les seuls textes sont des infobulles à `opacity: 0`), **0 icône** sur le fond d'écran | 12 boutons comptés, `aria-label` corrects, aucun texte visible |
| E-2 | **La voix est en haut à droite** de la barre de menus (`aria-label="Ouvrir le mode voix"`, x≈805/1172) et dans une fenêtre | l'utilisateur doit « cliquer en haut de l'écran » |
| E-3 | **Aucun accès conversationnel depuis le dock** : le « big boss » n'existe qu'en fenêtre | dock = 11 apps + Spotlight, rien d'autre |
| E-4 | **Réglages : pas d'écoute continue** — seulement un interrupteur `voiceEnabled` (`Settings.tsx` L256-258) | lecture du composant |
| E-5 | **Session « État inconnu »** et données vides (`0 mission`, `0 artefact`) : `/api/session`, `/api/missions`, `/api/artifacts`, `/api/runtime/health` en `ERR_CONNECTION_REFUSED` par rafales alors que `/` répond 200 | console navigateur, 19 erreurs, WebSocket HMR en échec permanent |
| E-6 | **Messages d'interface en anglais** dans un produit francophone : « Press ⌘K for Spotlight », « Talk to Kelyos », « online · On-device » | captures du 29/10 |

---

## 3. La coquille (transverse, avant les applications)

### 3.1 Dock lisible et lanceur

| Action | État mesuré | État visé |
|---|---|---|
| Identifier une application | 11 icônes, **0 libellé** | **nom sous l'icône** ou lanceur en grille (nom + description d'une ligne) |
| Trouver une application non épinglée | inexistant (toutes épinglées) | lanceur complet, recherche par nom |
| Voir ce qui tourne | point d'état à `opacity: 0` | point d'état **visible** + fenêtre active surlignée |
| Repère sur le bureau | **0 icône** | icônes de bureau **ou** abandon assumé du concept (à trancher) |

### 3.2 Le « big boss » dans le dock

| Action | État mesuré | État visé |
|---|---|---|
| Parler à Kelyos | bouton en **haut à droite**, ou fenêtre `assistant` | **bouton central du dock** : un clic ouvre l'écoute, sans fenêtre |
| Voir l'état de l'agent | « online · ready » contredit par `/api/runtime/health` (E-5) | état **lu**, jamais décoratif : `prêt` / `hors ligne` / `écoute` |
| Enchaîner une demande | fenêtre chat obligatoire | dock → parole → action, avec retour **dans le dock** |

### 3.3 Voix omniprésente

| Action | État mesuré | État visé |
|---|---|---|
| Invoquer la voix depuis n'importe quel écran | barre de menus uniquement | **raccourci global** (ex. `Ctrl+Espace` ou double `Ctrl`) + bouton de dock |
| Parler sans masquer l'écran | orbe **plein écran** `z-[170]` | panneau **non bloquant** : l'écran reste utilisable, la transcription s'affiche en surimpression discrète |
| Connaître l'état d'écoute | orbe modal | indicateur **permanent** (veille / écoute / réflexion / parle) |
| Comprendre un refus | refus local `verbatim` (acquis P059) | conservé, et **lu à voix haute** |

### 3.4 Écoute continue par mot-clé — détection locale, dépendance assumée

`D-P3` demande un mot-clé de réveil et **D-P4 tranche : voie B, détection locale.**
**Aucun moteur local n'existe** aujourd'hui sur la machine (mesuré : `whisper`,
`faster-whisper`, `kokoro`, `piper`, `ffmpeg` absents du PATH ; aucune des voies `:8000`,
`:8880`, `:5000` ne répond). D-P4 crée donc une **dépendance à installer**, et la règle qui
l'accompagne :

| Point | Règle posée |
|---|---|
| Avant le mot-clé | **Zéro octet audio sortant.** Aucune requête réseau n'est émise tant que le mot-clé n'est pas reconnu ; la preuve devra le montrer (mouchard réseau pendant 60 s d'écoute) |
| Moteur | Choix tranché en `specs/027` entre Vosk en WASM (Apache-2.0) et openWakeWord en ONNX via `onnxruntime-web` ; critères : hors ligne, modèle ≤ ~10 Mo, CPU mesuré, licence compatible |
| Après le mot-clé | La **phrase** reste transcrite par le navigateur — donc **en ligne** — tant qu'aucun STT local n'existe (G9 / `specs/026`). Ce n'est pas masqué : l'orbe l'affiche |
| Moteur indisponible | Repli **push-to-talk**, avec un message qui dit que le mot-clé n'est pas disponible. **Jamais** de bascule silencieuse vers la reconnaissance continue du navigateur |
| Consentement | Activation explicite dans Réglages + voyant **permanent** ; désactivation en un geste, jeton d'annulation (acquis P059) |

### 3.5 Confirmation vocale des écritures sensibles (D-P2)

Trois paliers, alignés sur le moteur `#09` (`gateForTool` / `riskRequiresApproval`),
jamais réimplémentés :

| Palier | Exemples | Comportement vocal |
|---|---|---|
| **0 — lecture** | « combien de missions ? », « lis le dernier mail » | s'exécute, réponse lue |
| **1 — brouillon** | « prépare un devis à Marie », « rédige un mail » | crée un **brouillon**, rien n'est émis |
| **2 — écriture sensible** | « envoie », « supprime », « émets la facture » | **proposition** : Kelyos énonce l'acte et son objet, puis attend « je confirme » |

Un refus, un silence ou une phrase différente **n'exécute pas** et laisse l'état intact.

---

## 4. Carte par application

Légende de l'état mesuré : **P** = prouvé en vif · **U** = prouvé par tests unitaires ·
**C** = contrat seul · **A** = absent.

### 4.1 `assistant` — Kelyos (le big boss)

| Action | Mesuré | Visé | Phrase vocale |
|---|---|---|---|
| Répondre à une question | P (cloud) / simulation étiquetée | réponse **locale d'abord** (Ollama `qwen3:1.7b`), cloud en repli déclaré | « Kelyos, qu'est-ce qui bloque aujourd'hui ? » |
| Recevoir une mission dictée | P (P059 : création gouvernée) | idem + exécution **confirmée** (D-P2) | « crée une mission pour relancer les factures » |
| Connaître le contexte | A (voix n'injecte pas #06) | mémoire + RAG injectés, **cités** | « rappelle-moi ce qu'on a décidé sur le client X » |
| Changer de mode | fenêtre seulement | dock → parole directe | — |

### 4.2 `agents` — missions orchestrées

| Action | Mesuré | Visé | Phrase vocale |
|---|---|---|---|
| Lancer une mission | P, mais **plan déterministe** (`system.info` ×2) | plan **issu du cerveau local** (`/api/planner/mission`) | « lance la mission de relance » |
| Suivre l'exécution | P (journal d'étapes, polling borné) | idem | « où en est la mission ? » |
| Annuler | P | idem | « annule la mission » |
| Proposer/accepter une continuation | P | idem | « accepte la suite proposée » |

### 4.3 `dashboard` — tableau de bord

| Action | Mesuré | Visé | Phrase vocale |
|---|---|---|---|
| Lister les missions | P (2 historiques) | + filtres par état/projet | « montre les missions en échec » |
| Voir les compteurs | P (catalogue, balayage) | + **chiffres réels** une fois la session lue (E-5) | « combien de missions ce mois ? » |
| Ouvrir une preuve | P (audit) | idem | « montre l'audit de la mission X » |

### 4.4 `workspaces` — Espaces + Production

| Action | Mesuré | Visé | Phrase vocale |
|---|---|---|---|
| Créer/modifier/supprimer un projet | P (`projectsClient` complet) | idem | « crée l'espace client Dupont » |
| Livrables | P (`productionClient` : CRUD) | idem | « ajoute un livrable maquette » |
| Temps passé | P (minutes entières) | idem | « j'ai passé 45 minutes sur la maquette » |
| Avancement | P (dérivé, jamais stocké) | idem | « où en est l'espace Dupont ? » |
| Gantt / Kanban | **A** (donnée existe, vue non écrite) | **à livrer** — D-P7 : vraie application de planification (§8.3) | « où en est le planning ? » |

### 4.5 `crm`

| Action | Mesuré | Visé | Phrase vocale |
|---|---|---|---|
| Contacts | P (CRUD) | + lien messagerie (Gmail) | « ajoute Marie Dupont, marie@exemple.fr » |
| Affaires (deals) | P (CRUD) | + historique d'activité | « crée une affaire à 12 000 € pour Dupont » |
| Pipeline | P (lecture) | idem | « montre le pipeline » |

### 4.6 `erp` — Facturation

| Action | Mesuré | Visé | Phrase vocale |
|---|---|---|---|
| Devis / factures | P (CRUD, numérotation) | + **conformité e-facture 2026** + **PDF/A-3 Factur-X** (§5) | « fais un devis pour Dupont » |
| Devis → facture | P (CTE atomique) | idem | « transforme le devis en facture » |
| Encaissements | P (ajout/suppression) | idem | « enregistre un paiement de 3 000 € » |
| Envoyer par mail | **C** (boîte d'envoi `blocked`, aucun transport) | **envoi réel via Gmail** | « envoie la facture à Marie » |
| **Catalogue des services** (prestations) | **A** — mesuré le 31/10/2026 : **45** tables, **aucune** table de prestation, aucun écran | **onglet « Services » dans le conteneur ERP** (`MODULES` de `Erp.tsx`, patron existant de PDP/Facturation) : création au cas par cas, famille bornée, mode forfait/régie/récurrent, unité, durée typique, prix de vente | « ajoute la prestation maintenance annuelle » |
| Service → ligne de devis | **A** : `erp_document_lines` n'a **aucun** lien vers une prestation (colonnes mesurées : `description`, `quantity_hundredths`, `unit_price_cents`, `tax_bps`, `unit_code`, `item_*`, `tax_rate_id` — **ni `service_id`, ni `cost_cents`**) | le service **remplit** la ligne (libellé, unité, TVA, prix) puis la ligne devient **copie gelée** ; lien additif `service_id` conservé pour la **trace**, pas pour le calcul | « reprends la prestation Dupont dans le devis » |

### 4.7 `mail` — **nouvelle application** (Messagerie Gmail)

Lire, composer, envoyer, chercher, répondre et joindre une facture — **par la voix**, sur
Gmail comme transport réel. Détail complet : **§6**.

### 4.8 `code`

| Action | Mesuré | Visé | Phrase vocale |
|---|---|---|---|
| Exécuter du code | P (mission gouvernée) | idem | « exécute ce script » |
| Python | **A, assumé** (`BLOCKED` à l'écran, jamais simulé) | inchangé, ou outil serveur réel | — |
| Audit / explication d'une décision | P (`MissionAudit`, `DecisionExplainer`) | idem | « pourquoi cette mission a été refusée ? » |

### 4.9 `terminal`

| Action | Mesuré | Visé | Phrase vocale |
|---|---|---|---|
| 6 commandes gouvernées (`inspect`, `js`, `test`, `scan`, `analyze`, `write`) | P | idem | « lance les tests » |
| `whoami` / `neofetch` | P (faits **lus**) | idem | « qui suis-je ? » |
| Approuver / refuser | P (`approve`, `deny`) | aussi **à la voix** (D-P2) | « j'approuve » |

### 4.10 `files`

| Action | Mesuré | Visé | Phrase vocale |
|---|---|---|---|
| Lister / prévisualiser / retirer | P (store local) | + artefacts gouvernés du tenant | « montre les fichiers du projet Dupont » |
| **Ingérer un fichier** | **A** (`/api/rag/documents` existe, **aucun écran ne l'appelle**) | ingestion → RAG, indexée au tenant | « ingère ce document » |

### 4.11 `notes`

| Action | Mesuré | Visé | Phrase vocale |
|---|---|---|---|
| Notes | P local (non persistées) | **persistées** au tenant | « prends une note : rappeler Marie lundi » |
| Rappel mémoire (#05) | P (`MemoryPanel`, recall) | + « mémorise ceci » (écriture) | « mémorise que Dupont préfère le mail » |

### 4.12 `settings`

| Action | Mesuré | Visé | Phrase vocale |
|---|---|---|---|
| Apparence, wallpaper, accent | P | idem | « passe en sombre » |
| Clés d'API chiffrées | P **mais route non gouvernée** (D-FK-02) | session + portée obligatoires | — |
| Voix (interrupteur) | P | + **langue**, + **écoute continue / mot-clé** (D-P3), + seuil | « active l'écoute continue » |
| État des connecteurs | **A** | liste des clés présentes/manquantes, sans valeur | « quels connecteurs sont prêts ? » |
| **Paramétrage tarifaire de l'entreprise** | **A** — aucun TJM, aucune carte de taux nulle part (mesuré 31/10/2026) | **nouvelle section dans Réglages**, à côté de « Entreprise » (patron `T033`) : cartes de taux **versionnées dans le temps** (`valid_from`/`valid_to`), marges cibles, modalités de paiement par défaut (acompte %, solde, J+30), devise. Écriture sur les **tables gouvernées du tenant**, **jamais** dans `settings` (table globale sans `tenant_id`, D-FK-04) | « passe le TJM développeur à 550 € à partir de janvier » |

---

## 5. Conformité de la facturation française — « e-facture 2026 »

### 5.1 Ce que la loi exige (vérifié le 29/10/2026)

| Échéance | Obligation |
|---|---|
| **1er septembre 2026 — déjà en vigueur** | **Réception** de factures électroniques obligatoire pour **toutes** les entreprises assujetties à la TVA établies en France |
| 1er septembre 2026 | **Émission** obligatoire — **grandes entreprises et ETI** |
| 1er septembre 2027 | **Émission** obligatoire — **PME et micro-entreprises** |
| Depuis le 1er septembre 2026 | Transmission par une **plateforme agréée par l'État** (PDP) immatriculée ; annuaire opérationnel ; l'entreprise doit désigner sa plateforme |
| Formats admis | **Factur-X** (PDF/A-3 + XML), **UBL**, **CII** — Factur-X est le format recommandé pour les TPE/PME |
| Mentions nouvelles | **SIREN du client** · adresse de livraison si différente de la facturation · **nature des opérations** (biens / services / mixte) · **option TVA sur les débits** |
| Conservation | **6 ans**, sous forme électronique, à compter de l'établissement |
| Hors champ B2B France | **e-reporting** : transmission des données de transaction à l'administration |
| **Europe — ViDA** | Directive (UE) **2025/516**, en vigueur le **14 avril 2025** : les États membres peuvent imposer la facture électronique **sans dérogation**. **DRR** transfrontalière au **1er juillet 2030** ; alignement des systèmes nationaux au **1er janvier 2035** |
| **Europe — norme** | **EN 16931** est la norme sémantique du continent ; **Factur-X** (CII) et **Peppol/UBL** en sont deux **sérialisations**. On modélise **une fois**, on sérialise ensuite |
| **Europe — voisins** | **Belgique : 1ᵉʳ janvier 2026**, B2B obligatoire via **Peppol** ; l'Italie (SdI) et l'Allemagne (réception puis émission par paliers) sont déjà en vigueur ou en montée |

Sources : `entreprendre.service-public.gouv.fr` (A15683, mis à jour le 27/02/2026) ; guide
de démarrage DGFiP ; textes cités par la page : ordonnance 2021-1190, décret 2022-1299, loi
2023-1322 art. 91. Cadre européen : `taxation-customs.ec.europa.eu` (ViDA, directive
2025/516, règlements 2025/517 et 2025/518) ; `efacture.belgium.be` (Peppol, 01/01/2026).

**Conséquence immédiate :** la **réception** est déjà une obligation, pas une échéance à
venir. Et l'**émission** l'est depuis le 1er septembre 2026 pour une GE/ETI, au 1er septembre
2027 pour une PME. KelyOS ne fait **ni l'une ni l'autre** aujourd'hui.

### 5.2 Ce que le schéma contient réellement (mesuré)

Recherche des motifs `siret|siren|vat_|tva|address|postal|country|legal` sur **toutes** les
migrations de `drizzle/` : **1 seule occurrence** — un commentaire sur les taux de TVA
autorisés. Il n'existe donc **aucune** identité légale en base.

| Table | Ce qu'elle porte | Ce qui manque pour être conforme |
|---|---|---|
| `erp_documents` | numéro `DE\|FA-AAAA-NNNN`, type, statut, devise, émission, échéance, délai, trois totaux recalculés, notes, contact, projet | **SIREN du client**, adresse de livraison, **nature des opérations**, option TVA sur les débits, **identité de l'émetteur**, forme Factur-X |
| `erp_document_lines` | description, quantité, prix unitaire, taux (0 / 5,5 / 10 / 20), total de ligne | unité de mesure, remise, référence produit |
| `crm_contacts` | nom, société, email, téléphone, statut, notes | **aucune adresse**, **aucun SIREN/SIRET**, **aucun n° de TVA intracommunautaire** |
| identité de l'émetteur | **rien** | dénomination, forme juridique, siège, SIREN, RCS, n° TVA, capital, IBAN |
| mentions de devis | **rien** | délai de paiement, **pénalités de retard**, **indemnité forfaitaire de 40 €**, conditions d'escompte |

**Verdict, sans détour : aucune facture produite aujourd'hui par KelyOS n'est opposable.**
Ce n'est pas un problème d'export PDF : il manque **l'identité des parties** et les **mentions**.
Le constat D-P8 du propriétaire est donc exact, et plus large qu'annoncé.

### 5.3 Ce que KelyOS peut faire, et ce qu'il ne peut pas

| Possible | Impossible |
|---|---|
| Générer un **Factur-X** (PDF/A-3 + XML CII) et le faire **relire par un parseur indépendant** | **Être une PDP** : une plateforme doit être **immatriculée par la DGFiP**. Un logiciel ne se déclare pas conforme |
| **Importer** un Factur-X reçu et en extraire les champs sans les deviner | Répondre à l'**annuaire** à la place d'une PDP |
| Produire les **données d'e-reporting** à partir des documents réels | Certifier la conformité à la place d'un organisme |
| Se brancher à une PDP par API, via un contrat `PdpTransport` isolé | **Envoyer sans compte PDP** : l'envoi se persiste `blocked` + `pdp_not_configured`, la plateforme manquante étant **nommée** |

Le compte PDP est donc une **dépendance externe** — exactement le motif déjà appliqué à
`MailTransport` (mail) : la partie indépendante est livrée, le connecteur absent est **dit**,
jamais simulé.

### 5.4 Livraison — `specs/027` (chantier **C-106**)

Le détail étape par étape et les tests attendus vivent dans `specs/CHANTIERS.md` §3. Résumé :

1. Migration additive **`0022`** : parties (physiques **et** morales), identifiants fiscaux,
adresses, packs pays, taux en données, mentions de document, **gel d'identité à l'émission**.
2. Module **pur** `en16931/` : document → modèle canonique → **CII** (Factur-X) **et** **UBL**
(Peppol). Une seule source, deux sérialisations.
3. **Garde des mentions** : refuse en **nommant** le champ manquant. Aucune valeur inventée.
4. Rendu **PDF/A-3** avec XML embarqué, généré **localement**.
5. **Réception** : import d'un Factur-X entrant → document lu, champs extraits tels quels.
6. `PdpTransport` (contrat isolé) : sans compte, `blocked` + `pdp_not_configured`.
7. Preuves : fichier généré **relu par un parseur indépendant**, **5 refus distincts** (un par
mention), **gel d'identité** prouvé, import réel.
8. Limites écrites d'avance : la validation par une PDP réelle est **NON EXÉCUTÉE** sans compte ;
le PDF/A-3 doit être validé par un outil dédié (veraPDF) — sinon c'est dit.

### 5.5 Le CRM devient un vrai CRM (particuliers **et** professionnels)

Le CRM actuel (`name, company, email, phone, status, notes`) ne connaît **ni** la distinction
personne physique / personne morale, **ni** l'adresse, **ni** l'identifiant fiscal. Il est donc
incapable de produire un devis opposable **et** incapable de servir un client européen.

| Ce qui est nécessaire | Pourquoi | Forme retenue |
|---|---|---|
| Type de partie : **particulier** ou **professionnel** | un particulier n'a ni SIREN ni forme juridique ; un professionnel en a besoin | colonne `party_type` + champs exigés **différents** selon le type |
| Identité complète | civilité, nom, prénom (particulier) · raison sociale, forme juridique, capital (professionnel) | colonnes dédiées, gardes de complétude par type |
| **Identifiants fiscaux en lignes** | un client peut porter un SIREN **et** un n° de TVA intracom ; un client belge n'a **pas** de SIREN | table `crm_party_tax_ids (scheme, value)` — le schéma est une **donnée**, pas une colonne |
| **Adresses en lignes** | facturation et livraison peuvent différer ; un client en a plusieurs | table `crm_party_addresses` avec `role` et `country_code` |
| Complétude opposable | un devis ne s'émet pas à moitié | un taux de complétude **calculé**, et une **garde** à l'émission |

### 5.6 Décisions de modèle pour être réellement européen (D-P9)

Ces neuf décisions sont ce qui distingue « adaptable à l'Europe » d'un slogan :

| Décision | Ce qu'elle évite | Ce qu'elle coûte |
|---|---|---|
| **Modèle canonique EN 16931** (BT/BG), sérialisation en CII **et** UBL | deux modèles divergents, et une facture française impossible à envoyer en Belgique | un mapping explicite, testé par aller-retour |
| **Identifiants fiscaux en lignes** (`scheme` + `value`) | 27 colonnes par pays, ou un `siren` qui n'a aucun sens hors France | une jointure de plus |
| **Taux et catégories de TVA en données** (versionnés, sourcés) | le `CHECK` actuel `tax_bps IN (0,550,1000,2000)` — une contrainte **française** qui **casse** l'Europe | une table + une date d'effet par taux |
| **Packs pays** (devise, langue, régime, formats admis, mentions, source) | du code conditionnel `if (country === 'FR')` partout | des données à remplir et à **sourcer** pays par pays |
| **Pays sans pack → refus nommé** | un repli silencieux vers la règle française, qui produit une facture **fausse** dans un pays voisin | l'acceptation d'un refus explicite |
| **Gel d'identité à l'émission** (`erp_document_parties`) | qu'une correction d'adresse ultérieure **réécrive** une facture déjà émise | une copie figée par document |
| **Taux typés et bornés** (`kind` : standard, réduit 1/2, super-réduit, zéro, parking ; bornes de la directive 2006/112/CE art. 97/98 en base) | qu'une saisie à 3 % passe pour un taux « standard », ou qu'un taux belge soit refusé par une contrainte française | une contrainte par type de taux |
| **Catégorie de TVA calculée** sur (pays vendeur, pays client, statut TVA du client, nature) — jamais déduite d'un taux | qu'un vendeur belge facturant un assujetti allemand produise un « 20 % » au lieu d'une autoliquidation (`K`) | une fonction pure à tester, sans base |
| **Unité mineure en données** (`ref_currencies`) | de multiplier par 100 une devise qui n'a pas 2 décimales ; les 7 monnaies non-euro de l'UE sont servies, les autres sont **refusées nommément** | une table de devises |

**Ce qui est explicitement hors de portée :** connaître les 27 régimes fiscaux nationaux. KelyOS
ne les invente pas — il stocke un **pack par pays**, **versionné** et **sourcé**, et **refuse**
là où le pack manque. C'est la seule position défendable.

**Ce que le 30/10/2026 a ajouté, sur ta demande :** la dépendance d'écriture PDF est **installée**
(`@pdfme/pdf-lib` **6.2.8**, publiée le 21/10/2026, plus `@pdf-lib/fontkit`), avec une police
libre (OFL) dont le `€` et les accents sont **vérifiés**. Une facture produit donc désormais un
**PDF lisible** et un **PDF/A-3 de structure vérifiée** (XMP, `/AF`, XML embarqué), le XML
restant la pièce qui part chez la plateforme agréée. Une seule réserve, écrite : la
**conformité** PDF/A-3 n'est certifiée par aucun validateur sur cette machine — annoncer
« conforme » sans l'avoir prouvé serait exactement le genre de mensonge que ce dépôt corrige.

---

## 6. `mail` — Messagerie Gmail (nouvelle application, de bout en bout)

**Ce qui existe aujourd'hui :** une boîte d'envoi **gouvernée** (`kernel_mail_outbox`, migration
`0021`, `mailClient` pur, 3 routes, `verify-mail-live.ts` 33/33) **sans aucun transport** :
l'expédition écrit `blocked` + `smtp_not_configured`. C'est honnête, ce n'est pas un mail.

**Ce qui existe côté identifiants :** `GOOGLE_CLIENT_ID` (72 car.), `GOOGLE_CLIENT_SECRET`
(35 car.), `GOOGLE_PROJECT_ID` — **présents et non vides** dans `.env.local`, et lus par
**0 ligne** de `src/`. Il manque : activer l'**API Gmail** dans le projet Google et déclarer
l'URI de redirection.

| Fonction | État | Visé | Phrase vocale | Palier |
|---|---|---|---|---|
| Lister la boîte de réception | A | liste, recherche, dossiers | « montre mes mails non lus » | 0 |
| Lire un fil | A | fil complet, pièces jointes | « lis le mail de Marie » | 0 |
| Rédiger | A | éditeur + brouillon Gmail | « écris à Marie que le devis est prêt » | 1 |
| Envoyer | A | envoi réel (API Gmail) | « envoie-le » | **2** |
| Répondre / transférer | A | depuis un fil | « réponds que c'est validé » | 1 puis 2 |
| Pièces jointes | A | lire, joindre (devis/facture de `erp`) | « joins la facture 2026-014 » | 1 |
| Rangement | A | libellés, archivage, corbeille | « archive ce fil » | 2 |
| Rattachement métier | A | un fil ↔ un contact CRM / un devis | « rattache ce mail à Dupont » | 1 |
| Envoi gouverné existant | P | **conservé** : c'est lui qui compose, trace et attend la décision humaine ; Gmail devient son **transport** (D-P5) | — | — |

**Trois contraintes à écrire avant de coder, pas après :**

1. **Portées** : `gmail.readonly`, `gmail.compose`, `gmail.send`, `gmail.modify` (archivage).
   `gmail.send` exige une **vérification Google** hors mode test ; en mode test, seuls les
   comptes déclarés comme utilisateurs de test peuvent autoriser l'application.
2. **Jetons OAuth** : la table `settings` est **globale** (clé primaire `key`, aucune colonne
   tenant). Un jeton de messagerie personnel **ne peut pas** y vivre → **migration
   nécessaire** : `kernel_google_accounts` (tenant, compte, jetons chiffrés, scopes, expiration,
   révocation). C'est la **première migration depuis `0021`**.
3. **Un seul chemin de sortie** : l'envoi doit passer par la passerelle de connecteurs
   (`specs/025`), jamais par un `fetch` direct dans la route — sinon on recrée le défaut que
   P061 corrige.

**D-P5, conséquence de forme :** `MailTransport` (contrat isolé de `specs/022`) **reste debout**
et gagne une implémentation `GmailTransport`. La règle « aucun fournisseur ⇒ l'envoi se
persiste `blocked` avec la clé manquante » ne change pas : elle s'appliquera à un compte
Google non autorisé, non à un serveur SMTP absent. Le journal (`kernel_mail_outbox`), la
décision humaine unique et la déduplication restent **intacts** — c'est ce qui permet à
Gmail d'arriver sans reconstruire ce qui est prouvé.

---

## 7. La règle des « 100 % à la voix » et comment elle devient vérifiable

Promettre 100 % sans mécanisme est un slogan. La règle proposée est **une propriété testée** :

1. Un **registre d'actions** unique, `src/lib/actions/registry.ts`, déclare **chaque action
   produit** : `actionId`, `appId`, libellé FR, palier de risque (0/1/2), portée serveur
   exigée, **phrases vocales** reconnues, forme de la confirmation.
2. Le **registre est la seule source** : le dock, les menus, la grammaire vocale et les
   tests lisent le même tableau.
3. Un test `voice-coverage.test.ts` **échoue** si :
   - une action du registre n'a **aucune** phrase vocale ;
   - une action atteignable à l'écran **n'est pas** dans le registre ;
   - une phrase vocale désigne une action **inexistante**.
4. Un second test vérifie les **paliers** : aucune action de palier 2 ne peut s'exécuter sans
   confirmation (assertion sur l'API, pas sur l'écran).

Dénominateur initial, à figer par mesure : **11 applications**, **13 clients**, **60 routes**,
et le nombre d'actions déclarées au registre. Le pourcentage s'affiche **toujours** avec son
numérateur et son dénominateur du même jour.

---

## 8. L'atelier web — six applications à créer (D-P7)

**Ce qui existe aujourd'hui :** un exécuteur de code (`code`), un terminal gouverné
(`terminal`, 6 commandes + 10 outils au registre) et la donnée de projet (`kernel_projects`,
livrables, temps). **Rien d'autre.** Aucun éditeur de maquette, aucun diagramme, aucun schéma,
aucun Gantt/Kanban, aucun déploiement. Le dénominateur est donc **6 applications à créer**.

### 8.1 `diagrammes` (UML, séquence, flux, C4, ERD)

| Fonction | État mesuré | À livrer |
|---|---|---|
| Rendre un diagramme depuis une source texte | **A** | moteur **Mermaid** local (pas de service externe) |
| Types : classes UML, séquence, cas d'usage, flux, C4, ERD | **A** | bibliothèque de gabarits FR + validation de syntaxe avec erreur utile |
| Persister un diagramme | **A** | source texte + version, rattaché au projet |
| Exporter | **A** | SVG + PNG ; insertion comme artefact (#25) |
| Diagramme généré depuis le schéma ou le code | **A** | ERD depuis `information_schema`, C4 depuis l'inventaire des routes |

### 8.2 `schema` (MCD / MLD → SQL)

| Fonction | État mesuré | À livrer |
|---|---|---|
| Éditer des entités et attributs | **A** | canevas d'entités, types, cardinalités |
| Générer le MCD et le MLD | **A** | deux vues du même modèle, jamais deux sources |
| Générer le DDL SQL + le schéma Drizzle | **A** (Drizzle existe, **29** fichiers de migration — mesuré le 04/11/2026 par `ls drizzle/*.sql \| wc -l` ; **la ligne en écrivait 18 : corrigée en place, pas effacée**, invariant 14) | génération + **diff** relu avant écriture |
| Relire une base existante (reverse) | **A** | lecture `information_schema` du tenant |
| Refuser un modèle incohérent | **A** | validation bloquante avec motif (pas de correction silencieuse) |

### 8.3 `planification` (Gantt, Kanban, backlog)

| Fonction | État mesuré | À livrer |
|---|---|---|
| Colonnes Kanban, WIP, glisser-déposer | **A** | table `plan_*`, positions bornées |
| Tâches, dépendances, jalons | **A** | graphe de dépendances **sans cycle** (validation) |
| Gantt calculé | **A** | dates **dérivées** des dépendances et durées, jamais stockées en double |
| Backlog et estimations | **A** | points ou heures, un seul barème par projet |
| Lien avec livrables et temps passés | P (données `prd_*`) | lecture partagée, **aucune duplication** de la donnée existante |

### 8.4 `atelier` (maquettage / wireframes)

| Fonction | État mesuré | À livrer |
|---|---|---|
| Canevas de blocs à la souris | **A** | blocs de mise en page, contraintes, ordre |
| Points de rupture (mobile, tablette, desktop) | **A** | trois largeurs, un seul contenu |
| Jetons de design (couleurs, typo, espacements) | **A** | source unique exportée vers le code |
| Bibliothèque de composants | **A** | éléments réutilisables, pas de copier-coller |
| Export vers du code | **A** | TSX + classes Tailwind, écrit par l'outil `file.write` **gouverné** |

### 8.5 `code` (codage assisté)

| Fonction | État mesuré | À livrer |
|---|---|---|
| Éditeur mono-fichier | P | arborescence de projet, ouverture multi-fichiers |
| Exécution gouvernée | P (`code.execute`, 10 outils) | inchangé, c'est le socle prouvé |
| Tests et analyse | P (`test.run`, `code.analyze`) | eslint/tsc affichés avec **0 erreur** comme critère |
| Python | **A, assumé** (`BLOCKED` à l'écran) | soit un outil serveur réel, soit le refus maintenu — jamais un faux succès |
| Écriture de fichiers | P (`file.write` + approbation #09) | multiple, avec diff relu avant approbation |

### 8.6 `deploiement`

| Fonction | État mesuré | À livrer |
|---|---|---|
| Dépôt Git (lecture, branches, commits) | **A** | OAuth GitHub **par tenant**, jetons chiffrés |
| Environnements (aperçu, production) | **A** | états lus, jamais supposés |
| Déclencher un déploiement | **A** | **palier 2** : proposition + confirmation humaine obligatoire |
| Journal et retour arrière | **A** | sortie réelle, rollback explicite, échec nommé |
| Secrets du projet déployé | **A** | jamais affichés, jamais journalisés |

### 8.7 Socle commun — une seule table de jetons, pas quatre

Gmail, PDP, GitHub et Vercel ont besoin de la **même chose** : un jeton OAuth **par tenant**,
chiffré, révocable, avec ses portées et son expiration. Il faut donc **une** table
`kernel_integration_accounts` (provider, tenant, compte, jetons chiffrés, scopes, expiration,
révocation) — utilisée par `specs/029` (Gmail), `specs/027` (PDP) et `specs/035`
(déploiement). La table `settings`, **globale et sans tenant**, ne peut pas porter ces jetons
(cf. D-FK-02 au registre).

**Effort, dit franchement :** six applications = six unités complètes (migration, routes
gouvernées, client pur, vue, preuve live). C'est du même volume que G1→G8 réunies. Ce n'est
pas une réserve : c'est le dénominateur.

---

## 9. Programme d'implémentation proposé

| Vague | Unité | Contenu | Dépendance |
|---|---|---|---|
| 0 — socle | `specs/025` | Passerelle de connecteurs (**déjà planifiée**) : sortie unique, clés serveur, `blocked` nommé + table `kernel_integration_accounts` | — |
| 1 — **conformité** | `specs/027` · **C-106** | **CRM/ERP conformes Europe** : parties particuliers/professionnels, identifiants fiscaux en lignes, adresses, packs pays, taux en données, modèle **EN 16931** → Factur-X + UBL, réception, `PdpTransport` (§5) | `025` pour la PDP |
| 2 — coquille | `specs/028` | Dock nommé + lanceur, big boss dans le dock, voix partout, réglages voix et **mot-clé local** (E-1 → E-6) | aucune migration |
| 3 — messagerie | `specs/029` | **Gmail** de bout en bout sur `kernel_mail_outbox` | `025` |
| 4 — atelier, vues | `specs/030` | **Diagrammes** (UML, séquence, C4, ERD) + **schémas** (MCD/MLD → SQL/Drizzle) | — |
| 5 — atelier, planning | `specs/031` | **Gantt, Kanban, backlog** — une seule source de tâches, dates dérivées | — |
| 6 — atelier, maquette | `specs/032` | Canevas, jetons, bibliothèque, export TSX/Tailwind par `file.write` gouverné | `030` (jeux de composants) |
| 7 — atelier, code | `specs/033` | Éditeur multi-fichiers, tests, lint, diff avant approbation | — |
| 8 — voix 100 % | `specs/034` | **Registre d'actions** + couverture vocale **vérifiée par test** + paliers de confirmation | `028`, `029` |
| 9 — atelier, déploiement | `specs/035` | GitHub + hébergeur, environnements, **palier 2**, rollback | `025`, `034` |
| 10 — cerveau | `specs/036` | Cerveau local dans l'Assistant et dans le dock (Ollama + contexte, cloud en repli) | — |
| 11 — ingestion | `specs/037` | Files → RAG (les fichiers déposés deviennent du contexte) | — |
| — | `specs/026` | Voix locale continue / barge-in : **bloquée** tant qu'aucun moteur local n'existe | service local |

**Pourquoi la conformité passe devant la coquille** (je change l'ordre que j'avais annoncé) :
la **réception** e-facture est obligatoire **depuis le 1er septembre 2026**, et l'**émission**
l'est au 1er septembre 2027 pour une PME. Un dock illisible coûte de l'agrément ; une facture
non conforme coûte une **opposabilité**. Le risque légal n'attend pas.

**Pourquoi Gmail après la coquille :** ajouter une application à un dock que personne ne peut
lire n'ajoute aucune valeur.

**Pourquoi l'atelier dans cet ordre :** diagrammes et schémas ne dépendent de rien et se
prouvent vite ; la planification réutilise la donnée de projet ; le maquettage et le codage
partagent l'écriture de fichiers ; le déploiement dépend de tout le reste et d'un compte
externe.

---

## 10. Ce que je dois recevoir de toi (bloquant, dans cet ordre)

1. **Correction de cette carte** : applications manquantes, fonctions à ajouter ou à retirer,
   formulations vocales que tu utiliserais réellement. C'est le point le plus utile.
2. **Identité légale de l'entreprise** — bloque `specs/027` : dénomination, forme juridique,
   siège (voie, CP, ville), **SIREN**, n° de **TVA intracommunautaire**, RCS, capital, IBAN,
   et deux réponses : as-tu opté pour la **TVA sur les débits** ? Es-tu **GE/ETI** (émission
   obligatoire depuis le 1er septembre 2026) ou **PME/micro** (1er septembre 2027) ?
3. **Plateforme agréée (PDP)** : laquelle, ou « plus tard ». Je ne peux pas en créer une —
   seulement brancher son API. Sans choix, l'envoi sera `blocked` + `pdp_not_configured`.
4. **Gmail** : **fait** — le propriétaire a paramétré la console le 29/10/2026, adresse de test
   `jeremy.ferrierpro@gmail.com`. Le chemin exact est conservé en §10.1 pour mémoire. La preuve
   n'est pas la déclaration : c'est le **consentement réel** exécuté en C-108.
5. **Maquettage** : l'export doit-il produire **TSX + Tailwind** (mon choix par défaut) ou du
   HTML/CSS pur ? Dis-le, sinon je tranche en `specs/032`.

Le **moteur de mot-clé** ne bloque rien : je le tranche en `specs/028` par la mesure.

> **Réponse du 31/10/2026 sur le point « chiffres de tarification »** (chaîne client,
> `docs/CHAINE-PRODUCTION-CLIENT.md`) : je demandais de **recevoir** le TJM, les prestations, les
> marges et les modalités. Le propriétaire a répondu **autrement, et c'est mieux** : il veut une
> **section de paramétrage dans Réglages** pour intervenir lui-même « au moindre changement, à la
> moindre évolution de l'activité », et une **section de gestion des services dans l'ERP** pour créer
> des prestations au cas par cas, récupérables dans le devis. Conséquence de registre : ces deux
> écrans appartiennent au périmètre de `specs/043` (C-122) — un modèle de l'argent sans écran de
> saisie serait une capacité absente (Invariant 11 de `specs/CHANTIERS.md`). Les chiffres **ne me
> sont donc plus fournis en conversation** : ils sont saisis dans l'application, et mes tests
> n'utilisent que des cartes de taux explicitement marquées « jeu de test », jamais vos chiffres.
> Voir §9 du document de chaîne pour le contrat des deux écrans.

### 10.1 API Gmail — chemin conservé pour mémoire (déclaré **fait** le 29/10/2026)

Vérifié dans tes fichiers avant l'activation : le **client OAuth existait déjà** — identifiant en
`.apps.googleusercontent.com`, secret de forme moderne `GOCSPX-…`. Les cinq gestes,
pour mémoire et pour un futur second environnement :

1. Va sur <https://console.cloud.google.com> et connecte-toi avec le compte Google propriétaire
   du projet.
2. Dans le sélecteur de projet, colle la valeur de `GOOGLE_PROJECT_ID` de ton `.env.local`
   (11 caractères : ce n'est **pas** un nombre, c'est bien l'identifiant du projet).
3. <https://console.cloud.google.com/apis/library/gmail.googleapis.com> → **Activer**.
4. <https://console.cloud.google.com/apis/credentials/consent> → type **Externe**, ajoute les
   portées `gmail.readonly`, `gmail.compose`, `gmail.send`, `gmail.modify`, laisse le statut
   **En test**, et ajoute **ton adresse** dans « Utilisateurs test ».
5. <https://console.cloud.google.com/apis/credentials> → ouvre le client OAuth existant →
   « **URI de redirection autorisés** » → ajoute
   `http://127.0.0.1:3777/api/auth/google/callback` → **Enregistrer**.

**Ce qu'il faut savoir avant de le faire :** en statut « En test », Google fait **expirer le
jeton de rafraîchissement au bout de 7 jours** — il faudra donc te reconnecter chaque semaine.
Pour un usage durable il faut passer la **validation Google** (portées sensibles/restreintes),
qui est un dossier, pas un réglage. Je livrerai l'écran de reconnexion explicite dans les deux cas.

---

## 11. Hors périmètre, dit explicitement

- Aucune reconstruction de la coquille : ARIA reste l'OS, KelyOS s'y raccorde.
- Aucune application « vision » : `#11` et les routes `/api/vision/*` sont déclarés hors dépôt ;
  je ne les revendique pas. Le **maquettage**, lui, n'est plus hors périmètre (D-P7) : c'est
  `specs/032`.
- **Aucune certification PDP** : nous branchons une plateforme agréée, nous n'en sommes pas une.
  Prétendre le contraire serait un faux succès — la même règle que pour `MailTransport`.
- Aucun envoi de mail **simulé** : sans OAuth valide, l'écran dit `blocked` et nomme ce qui
  manque — il n'envoie pas un faux succès.
- Aucun `commit` et aucun `push` sans demande explicite (les 243 entrées non committées de
  la chaîne P041→P061 restent en l'état).
