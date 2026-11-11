# Feature Specification: Voix omniprésente + parcours Jarvis gouverné (051)

**Feature Branch**: aucune création de branche autorisée
**Created**: 2026-11-10
**Status**: Admise (P077 · C-126) — à planifier
**Input**: Demande explicite du propriétaire (10/11/2026, audit profond) : « si je clique
sur le micro, je demande à kelyos de créer un client pour un projet x, kelyos me pose des
questions pour avoir suffisamment d'informations s'il en a besoin. Il exécute les actions
et si il détecte qu'une action a exécuter il demande. » + « La voix ouvre des fenêtres alors
qu'elle doit être omniprésente. » + « Toutes les applications doivent être connectées entre
elles. » Accord explicite du 10/11 : « Ouvrir la spec Jarvis, Activer NeuTTS, Accorder les
portées » — les trois actions, l'admission étant la première.

## 0. Terrain mesuré AVANT d'écrire (lecture seule)

Sonde `log/v13-probe-jarvis.mjs` → **`log/v13-probe-jarvis-2.log`**, `PROBE_EXIT=0`,
**16 mesures** (la première course, `log/v13-probe-jarvis.log`, est conservée : deux de ses
mesures étaient fausses — chemin de l'orbe et « client » pris pour un intent — corrigées
dans la sonde, pas effacées du premier log).

| # | Fait mesuré | Source | Conséquence pour l'unité |
|---|---|---|---|
| 1 | Grammaire vocale **fermée**, 8 kinds : `app.open`, `help`, `mail.agenda`, `mail.read`, `mail.reply`, `mission.create`, `mission.execute`, `unknown` | `src/lib/voice/commands.ts` | La grammaire reste prioritaire ; le parcours Jarvis est **additif** derrière elle |
| 2 | `mission.execute` = **refus explicite** (verbe en tête + « mission ») | `commands.ts:279-287` | Le refus n'est pas levé : Jarvis **propose**, il n'exécute pas sur ordre verbal direct |
| 3 | « clients » n'est qu'un **alias `app.open`** vers le CRM — aucun intent de création | `commands.ts:117` | « crée un client » tombe aujourd'hui dans `unknown` : c'est le trou mesuré |
| 4 | `/api/voice/ask` : portée `mission:read`, **Q/R seule, aucun outil** | `src/app/api/voice/ask/route.ts:50` | La conversabilité existe (050) ; le pont vers l'action n'existe pas |
| 5 | Registre gouverné : **14 outils**, **aucun `crm.*`** | `src/lib/kernel/tools.ts` + `tools-dev/-specialized/-mail.ts` | L'unité ajoute le(s) premier(s) outil(s) CRM au registre, pas une seconde voie d'écriture |
| 6 | `POST /api/crm/contacts` existe, gouverné `SCOPE.crmWrite` | `src/app/api/crm/contacts/route.ts:62-67` | La création governée existe déjà côté route : l'outil l'**enveloppe**, ne la double pas |
| 7 | Approbation par pas **#09** livrée (P069/C-124, `approval.ts`, décision liée au principal) | `src/lib/kernel/approval.ts` | Chaque écriture du parcours Jarvis passe par #09 — réutilisé, pas réinventé |
| 8 | Orbe **non bloquant** docké/overlay (050 implémenté) | `src/components/os/VoiceOrb.tsx` | 051 n'est pas « un orbe » de plus : il ajoute la couche **omniprésence** par-dessus |
| 9 | Ollama local : **4 modèles** installés, routage par rôle en place (050 : `converse=qwen3:1.7b`, `tools=qwen3:4b`, `code=qwen2.5-coder:3b`) | `log/v13-audit-ollama-list.log`, `specs/050` | Le routeur d'intentions utilise le rôle `tools` existant — liste fermée, aucun nom libre |
| 10 | CRM↔ERP **déjà connectés** en lecture (jointures `crm_contacts`, navTarget Facturation) | `src/lib/erp/repository.ts:226,253`, audit § 4 | Créer un client via la voix le rend immédiatement visible côté ERP : pas de « connecteur » à inventer |
| 11 | Sidecar TTS + `tts-local.ts` présents ; modèle HF **gated** (401 sans jeton) | `log/v13-tts-sidecar.log` | L'accès au modèle est un **acte du propriétaire** (compte HF), hors périmètre de code ; le repli navigateur reste déclaré |
| 12 | Sélecteur Brain : « Local » = **WebLLM navigateur**, pas Ollama | audit § 1, `log/v12-audit-navigateur-diagrammes.png` | Confusion mesurée : l'unité nomme Ollama comme choix distinct dans le sélecteur |

**Portes du jour** (audit, `log/v12-audit-g1-tsc.log`, `log/v12-audit-g3-vitest.log`) :
`tsc` EXIT 0 ; vitest **3695 passed / 22 skipped / 3 failed** — les trois rouges sont des
gardes qui mordent des ajouts hors processus (16ᵉ application, migration `0034`) ; elles
ne sont **pas affaiblies** par cette unité. **793 fichiers non commités** : aucun commit/push
sans demande explicite (principe VII / G12).

## 1. User Scenarios & Testing

### User Story 1 — « Crée un client pour le projet X » aboutit, gouverné (P1)

L'utilisateur clique sur le micro (disponible sur **tout** écran, sans ouvrir de fenêtre)
et dit « crée un client pour le projet X ». La grammaire fermée ne reconnaît pas la phrase ;
au lieu du refus sec, le routeur local (rôle `tools`) produit une **proposition**
`crm.contact.create`. Les champs obligatoires manquent (nom, email…) : Kelyos **pose les
questions** une par une, à l'écran et à la voix. Quand la proposition est complète, il
**demande l'accord** (« je crée le client Machin pour le projet X — d'accord ? »). Sur accord,
l'écriture passe par le registre gouverné + approbation **#09** ; le client apparaît au CRM
et est immédiatement lisible par l'ERP (jointure existante). Chaque étape est journalisée.

**Why this priority**: c'est la demande littérale du propriétaire et la preuve que « toutes
les applications sont connectées » n'est pas une promesse de plus.

**Independent Test**: parcours complet en navigateur avec session réelle et portées
`crm:write` + `tool:execute` + `mission:write` ; un client est créé **après** approbation
visible, relu au CRM et à l'ERP ; parcours refusé = **0** écriture.

**Acceptance Scenarios**:
1. **Given** session ouverte, micro cliqué, **When** « crée un client pour le projet X »,
   **Then** une proposition `crm.contact.create` est affichée avec les champs manquants
   nommés — aucune écriture, aucune mission créée.
2. **Given** proposition incomplète, **When** l'utilisateur répond aux questions,
   **Then** la proposition se complète et l'écran montre l'état « en attente d'accord ».
3. **Given** accord explicite, **When** l'outil s'exécute, **Then** le contact existe en
   base (isolation tenant vérifiée), l'événement est journalisé, l'ERP le lit.
4. **Given** refus ou silence, **When** rien n'est approuvé, **Then** **0** écriture,
   la proposition expire, l'écran le dit.

### User Story 2 — La voix est omniprésente, pas une fenêtre (P1)

Le micro est atteignable depuis **n'importe quel écran** du bureau sans ouvrir
d'application ni de fenêtre : l'orbe 050 (docké/overlay) devient une couche permanente —
état d'écoute visible, push-to-talk par défaut, la session vocale survit à la navigation
entre applications. Une commande `app.open` ouvre bien l'app demandée (effet nommé), mais
**la voix elle-même n'ouvre plus de fenêtre** pour exister.

**Why this priority**: deuxième grief littéral (« elle doit être omniprésente ») ; sans lui,
le parcours Jarvis reste caché derrière une fenêtre.

**Independent Test**: depuis CRM puis ERP puis Maquettes, le micro répond sans qu'aucune
fenêtre du gestionnaire ne soit créée pour la voix ; l'état d'écoute est visible partout.

**Acceptance Scenarios**:
1. **Given** n'importe quelle app ouverte, **When** clic micro, **Then** écoute active,
   **0** fenêtre créée (compteur du gestionnaire de fenêtres inchangé).
2. **Given** session vocale en cours, **When** navigation vers une autre app,
   **Then** la session survit, l'historique borné est conservé.
3. **Given** mode docké, **When** « ouvre le CRM », **Then** le CRM s'ouvre (effet nommé de
   `app.open`) mais l'orbe reste la couche vocale — pas de « fenêtre voix ».

### User Story 3 — Kelyos demande avant d'agir, toujours (P1)

Toute action détectée par le routeur est **soumise** : l'écran montre l'action exacte
(outil, paramètres, risque) et attend une décision. Le « oui » vocal est une décision
**liée au principal** (mêmes garanties que #09/specs/045), jamais un contournement. Une
action sans approbation n'est jamais exécutée ; le refus `mission.execute` de la grammaire
fermée est conservé tel quel.

**Why this priority**: « si il détecte qu'une action à exécuter il demande » — la gouvernance
est la condition du parcours, pas une option.

**Independent Test**: routeur forcé à proposer un outil interdit → refus nommé ; proposition
 valide → aucune exécution avant décision ; décision « non » → 0 écriture.

**Acceptance Scenarios**:
1. **Given** proposition d'écriture, **When** aucun accord, **Then** l'outil ne s'exécute
   pas (preuve par compteur d'exécutions).
2. **Given** accord vocal, **When** la décision est enregistrée, **Then** elle est liée au
   principal + projet comme #09, et rejouée hors liaison elle est refusée.
3. **Given** « exécute la mission », **When** la grammaire ferme répond, **Then** refus
   explicite conservé — le parcours Jarvis ne le contourne pas.

### User Story 4 — Brain : Ollama nommé, plus de confusion « Local » (P2)

Le sélecteur Brain (Simulated / Local / API) offre **Ollama (serveur local)** comme choix
distinct, avec la liste fermée des modèles installés ; « Local (navigateur) » est renommé
pour ne plus être confondu avec WebLLM. Les agents utilisent le modèle choisi ; un modèle
absent d'Ollama est un refus nommé, pas un repli silencieux.

**Why this priority**: l'audit a mesuré la confusion (« Local » = WebLLM, qui échoue sur
cette machine) ; sans ce choix, le « vrai modèle local » n'est pas atteignable par les agents.

**Independent Test**: sélecteur → Ollama → `qwen3:4b` ; un agent produit une réponse venue
d'Ollama (modèle nommé dans la trace) ; modèle inexistant → refus nommé.

**Acceptance Scenarios**:
1. **Given** Ollama vivant, **When** choix « Ollama » + modèle, **Then** la réponse de
   l'agent porte le nom du modèle et vient du serveur local.
2. **Given** Ollama éteint, **When** un agent l'invoque, **Then** refus nommé à l'écran,
   aucun repli silencieux vers la simulation.

### User Story 5 — Clarification bornée et utile (P2)

Les questions de clarification sont **bornées** (≤ 5 par intention), posées une par une,
avec le champ attendu nommé à l'écran. Au-delà, la proposition est refusée avec motif
(« il me manque encore… »), jamais tronquée en silence. L'utilisateur peut épeler une
valeur ; la voix ne devine pas un email ou un nom.

**Independent Test**: intention à 6 champs manquants → 5 questions puis refus nommé ;
valeur dictée avec bruit → question de confirmation, pas d'écriture devinée.

### Edge Cases

- Phrase hors grammaire **et** hors catalogue d'outils → réponse conversationnelle 050
  (Q/R), aucune proposition ; l'écran dit « aucune action connue ».
- Ollama éteint pendant le routage → refus nommé + repli Q/R impossible : l'écran dit
  « routeur local injoignable », aucune action inventée.
- Accord vocal ambigu (« euh… oui peut-être ») → traité comme **non** ; seule une décision
  explicite compte.
- Champ dicté invalide (email mal formé) → la validation zod du noyau refuse, la question
  est reposée ; la borne de 5 questions s'applique.
- Deuxième clic micro pendant une proposition en attente → la proposition courante est
  montrée, pas écrasée en silence.
- Tenant : la proposition et l'écriture portent le tenant de la session ; une réponse du
  modèle qui nomme un autre tenant est refusée (isolation, pas de foi dans le texte).

## 2. Requirements

### Functional Requirements

- **FR-001**: Le micro est atteignable depuis tout écran du bureau sans création de fenêtre
  (compteur du gestionnaire de fenêtres inchangé par l'acte d'écoute) ; push-to-talk par
  défaut ; la session vocale survit à la navigation entre apps.
- **FR-002**: La grammaire fermée reste **prioritaire** : une commande reconnue ne passe
  jamais par le routeur LLM ; le refus `mission.execute` est conservé à l'identique.
- **FR-003**: Hors grammaire, le routeur d'intentions interroge Ollama via le rôle `tools`
  existant (liste fermée de modèles, surcharges `OLLAMA_MODEL_*` validées — patron 050) ;
  la sortie est une **proposition structurée** (outil + paramètres), jamais un acte.
- **FR-004**: Toute proposition est validée par zod contre le **catalogue fermé** des
  outils gouvernés ; un outil inconnu ou des paramètres invalides = refus nommé, jamais
  d'exécution « au cas où ».
- **FR-005**: Le registre gouverné gagne `crm.contact.create` (enveloppe de la logique
  gouvernée existante de `POST /api/crm/contacts`, portée `crm:write`, risque déclaré,
  approbation #09) — **aucune seconde voie d'écriture** ; la lecture ERP du contact créé
  est immédiate (jointures existantes, rien à ajouter).
- **FR-006**: Les champs manquants d'une proposition déclenchent des questions de
  clarification **bornées ≤ 5**, une par une, champ nommé à l'écran ; au-delà, refus avec
  motif ; aucune valeur devinée (email, nom : confirmation ou question).
- **FR-007**: Toute écriture du parcours passe par l'approbation **#09** existante :
  décision liée au principal (+ projet quand il existe), écran montrant outil/paramètres/
  risque ; le « oui » vocal est une décision explicite soumise aux mêmes gardes ; ambigu
  = non.
- **FR-008**: Sans approbation, **0** exécution ; la proposition expire (durée bornée,
  déclarée à l'écran) ; chaque étape (proposition, question, décision, exécution, refus)
  est journalisée dans le fil gouverné existant.
- **FR-009**: Le sélecteur Brain offre « Ollama (serveur local) » distinct de « Local
  (navigateur) » (WebLLM renommé) ; modèles en liste fermée issue des modèles installés ;
  Ollama injoignable = refus nommé, **aucun repli silencieux**.
- **FR-010**: Isolation tenant de bout en bout : proposition, questions, décision et
  écriture portent le tenant de la session ; le texte du modèle n'est jamais une preuve
  d'identité.
- **FR-011**: Idempotence : la même demande complète rend la même clé (patron
  `voiceIdempotencyKey` existant) ; un double accord ne crée pas deux clients.
- **FR-012**: L'état de clarification est **éphémère** (mémoire de session bornée) ; aucune
  table nouvelle sans nécessité démontrée au plan ; l'audio n'est pas persisté.
- **FR-013**: Le sidecar TTS et le repli navigateur 050 sont conservés tels quels ; l'accès
  au modèle HF gated est un acte du propriétaire, pas du code (l'écran nomme le refus 401).
- **FR-014**: Les trois gardes vitest rouges de l'audit (16ᵉ app, migration 0034) ne sont
  **pas affaiblies** ; si l'unité touche leurs dénominateurs, la correction est additive et
  prouvée, jamais un contournement.
- **FR-015**: Aucun commit, push, migration ni écriture en base sans demande explicite ;
  aucune valeur de `.env.local` lue ni affichée ; aucun fournisseur/modèle nommé par
  l'agent au-delà de la liste fermée déjà installée par le propriétaire.

### Key Entities

- **Proposition d'action**: outil du catalogue fermé + paramètres zod + état (`incomplète`,
  `en attente d'accord`, `approuvée`, `refusée`, `expirée`) + tenant + principal ; éphémère.
- **Tour de clarification**: champ attendu, question posée, réponse dictée, validation ;
  borné ≤ 5 par proposition.
- **Décision**: réutilise l'entité approbation #09 (liée principal/projet), canal vocal
  comme simple mode de saisie.

## 3. Success Criteria

### Measurable Outcomes

- **SC-001**: « crée un client pour le projet X » → questions → accord → client créé et
  relu au CRM **et** à l'ERP, parcours complet prouvé en navigateur (session réelle),
  avec log nommé ; parcours refus = 0 écriture comptée.
- **SC-002**: Clic micro depuis 3 apps différentes : 0 fenêtre créée pour la voix
  (compteur mesuré), état d'écoute visible sur les 3 écrans.
- **SC-003**: 0 exécution sans décision #09 (compteur d'exécutions avant/après accord) ;
  décision rejetée hors liaison principal ; « exécute la mission » toujours refusé.
- **SC-004**: Proposition à 6 champs manquants → 5 questions puis refus nommé ; aucun
  email deviné (cas de test dictée bruitée).
- **SC-005**: Brain → Ollama : réponse d'agent portant le nom du modèle, venue du serveur
  local ; Ollama éteint → refus nommé, 0 repli simulation.
- **SC-006**: Portes vertes sur le périmètre touché : `tsc` EXIT 0, vitest ciblé + socle
  sans nouvelle rouge, E2E voix 050 conservés (4/4) + 1 parcours Jarvis sans acte,
  catalogue `total : 0`.
- **SC-007**: Totaux du registre recalculés par sonde avant/après consigne ; l'admission
  change l'état, pas la promesse (second niveau d'engagement écrit au `plan.md` avant jeu).

## 4. Décisions (à l'admission)

- **D-1**: Le LLM **propose**, le noyau **décide** — sortie structurée validée contre le
  catalogue fermé ; le modèle n'a aucun accès direct à une route ou à la base.
- **D-2**: #09 réutilisé, pas réinventé ; le vocal est un canal de décision, pas une
  exception de gouvernance.
- **D-3**: Clarification ≤ 5 questions, éphémère ; au-delà = refus nommé (pas de boucle
  infinie, pas de troncature silencieuse).
- **D-4**: Omniprésence = couche orbe permanente sans fenêtre ; push-to-talk par défaut ;
  l'écoute « mains libres » continue n'est pas promise par cette unité.
- **D-5**: `crm.contact.create` enveloppe la logique gouvernée existante (une seule
  validation, celle du noyau) ; pas de duplication de la route.
- **D-6**: Brain Ollama = option distincte, liste fermée des 4 modèles installés par le
  propriétaire ; « Local » navigateur renommé, pas supprimé.
- **D-7**: Grammaire fermée prioritaire, refus `mission.execute` conservé — le parcours
  Jarvis est additif derrière elle, jamais un cheval de Troie.
- **D-8**: Zéro nouvelle table par défaut ; l'état de clarification est éphémère ; toute
  persistance nouvelle devra être justifiée au plan.

## 5. Hors périmètre (dit, pas oublié)

- Connexion **toutes apps ↔ toutes apps** au-delà du premier geste CRM→ERP : c'est le hub
  `specs/042` (C-121/P066), unité suivante de l'ordre ratifié ; 051 livre le premier geste
  gouverné de bout en bout, pas la toile complète.
- Accès au modèle NeuTTS gated (compte HF + jeton) : acte du propriétaire ; le code nomme
  le refus, le repli navigateur 050 reste actif.
- Envoi SMTP réel de mail, fournisseurs cloud : non touchés.
- Régularisation des 793 fichiers non commités et des registres en retard (12 apps écrites
  vs 16 réelles) : hygiène nommée dans l'audit, hors de cette unité.
- Écoute mains libres continue, réveil par mot-clé : non promis (D-4).

## 6. Assumptions

- Ollama vit sur `127.0.0.1:11434` avec les 4 modèles mesurés (`log/v13-audit-ollama-list.log`).
- La session réelle « Jérémy · réel » porte désormais `settings:read/write`,
  `connector:read` (grant additif approuvé le 10/11, `log/v13-grant-settings-connector.log`) ;
  le parcours Jarvis exigera en plus `crm:write`, `tool:execute`, `mission:write` —
  l'élargissement éventuel sera **demandé**, jamais pris.
- L'orbe 050 (docked/overlay) et `/api/voice/ask` sont le socle ; 051 ne les réécrit pas.
- Dev server du propriétaire : `localhost:3777` (PID 11272) — non touché.

## 7. Gouvernance tenue à l'admission

Aucun commit/push (principe VII / G12) · aucune valeur de `.env.local` lue ni affichée ·
aucune écriture en base (le grant du 10/11 est l'acte approuvé, antérieur et séparé) ·
aucune garde affaiblie · aucun label de clôture volé (invariant 15) · admission inscrite
au REGISTRE (P077) et à CHANTIERS (C-126) **avant** tout `/speckit.plan` (FR-004) ·
totaux par sonde : `log/v13-totaux-avant-051.log` ↔ `log/v13-totaux-apres-051.log`.