# 024 — La voix dit la vérité et pilote ARIA

**Feature** : 024 · registre **P059** · chaîne **G8** · moteur **#10 voice-engine** (statut **inchangé** : `IMPLEMENTED` / `NOT_PROVEN`)
**Statut** : spécifié · **Admission** : `specs/REGISTRE.md` (inscrite **avant** tout plan — FR-004)
**Cycle** : `/speckit.specify` → `/speckit.plan` → `tasks.md` → `implement` → `converge`

---

## 1. Terrain mesuré avant écriture (2026-10-29)

| Mesure | Résultat | Commande / source |
|---|---|---|
| Chaîne vocale | **2** fichiers, **377** lignes cumulées : `voice.ts` **118**, `VoiceOrb.tsx` **259** | `src/lib/voice.ts`, `src/components/os/VoiceOrb.tsx` |
| Tests vocaux | **0** fichier `*.test.ts(x)` ne cite `lib/voice` ni `VoiceOrb` | `Select-String` sur `src/**/*.test.*` |
| Langue de reconnaissance | `rec.lang = "en-US"` **codé en dur** — une phrase française est transcrite en anglais ou déformée | `voice.ts:87` |
| Voix de synthèse | **5** noms **anglophones** en dur (`Samantha`, `Google UK English Female`, `Microsoft Kelyos Online`, `Karen`, `Google US English`) puis repli `v.lang.startsWith("en")` | `voice.ts:31-43` |
| Troncature de synthèse | `.slice(0, 600)` : au-delà, la voix **s'arrête sans le dire** | `voice.ts:55` |
| Échec de synthèse | `u.onend` **et** `u.onerror` appellent le **même** `opts.onEnd` : un échec de lecture est indistinguable d'une lecture réussie | `voice.ts:61-62` |
| Échec de reconnaissance | `onError → setMode("idle")` **sans aucun message** ; `rec.start()` enveloppé d'un `catch {}` **vide** | `VoiceOrb.tsx:52-54`, `voice.ts:106-110` |
| Interface | **6** chaînes anglaises : « Tap the orb to talk », « Listening… », « Thinking… », « Speaking… », « Close · Esc », « Say “research the best laptops”… » | `VoiceOrb.tsx:120-124,144,248` |
| Pilotage | l'orbe n'appelle que `sendChat(text, false)` — **0** `openApp`, **0** création de mission, **0** lecture d'état | `VoiceOrb.tsx:68` |
| Contrats **déjà** gouvernés | `POST /api/cockpit/missions` (`mission:write`) · `GET` (`mission:read`) · `createGovernedMission` / `readGovernedMission` / `listGovernedMissions` | `src/app/api/cockpit/missions/route.ts:37-51` ; `cockpitClient.ts:113-169` |
| Idempotence serveur | `createMission` relit `findByIdempotencyKey(tenant, key)` → **même** enregistrement, **aucun** second événement | `src/lib/kernel/operator.ts:24-49` |
| Entrée réelle | sur le serveur de développement courant, `POST /api/session` → **403** « Mode démonstration désactivé (KELYOS_DEMO_ENABLED requis, hors production). » ; la connexion réelle **répond** | mesure du 29/10 (`demo.available=false`) |
| Applications / routes / portées | **11** `AppId` · **22** groupes de routes · **18** portées `SCOPE` | `src/lib/apps.ts` ; `src/app/api` ; `src/lib/kernel/types.ts:56-101` |
| Catalogue | **29** moteurs ; `#10` `IMPLEMENTED` / `NOT_PROVEN` ; preuves citées : « langue codée en-US », « ne pilote QUE sendChat », « aucun test » | `src/lib/catalogue/engines.ts:587-613` |
| Audit source | `docs/kelyos-transformation/AUDIT-SYSTEME-VOCAL.md` : **0 / 14** étapes `PROVEN` ; jalons **024-A** (honnêteté + langue) et **024-B** (la voix pilote) exécutables **dès maintenant** |

### 1.1 Ce que la mesure impose

1. **La voix est muette sur ses propres échecs.** Un micro refusé, un silence, une synthèse qui
   échoue : l'écran revient à l'état neutre et l'opérateur n'a **aucun** moyen de savoir ce qui
   s'est passé. Ce n'est pas un défaut cosmétique : c'est une panne présentée comme une attente.
2. **Elle parle anglais dans un produit francophone.** La langue de reconnaissance est une
   constante anglaise, les voix préférées sont anglophones, et six libellés d'écran sont anglais.
   Un opérateur français dicte en français dans un moteur qui écoute en anglais.
3. **Elle ne pilote rien** alors que le contrat gouverné existe déjà et est prouvé en vif
   (`missions → execute → read`). La voix s'arrête au chat : elle ne peut ni ouvrir une
   application, ni enregistrer une mission.
4. **La capacité est annoncée sans preuve, et le restera.** `#10` reste `NOT_PROVEN` : aucun
   service STT/TTS local, aucun matériel micro dans la chaîne de preuve. Cette unité **ne relève
   pas** ce statut ; elle corrige les **preuves citées** qui deviendraient fausses, et rien d'autre.
5. **Le chemin réellement disponible n'est pas la démo.** Sur ce serveur, la démo est **refusée**
   par le produit (`403`), mais la connexion réelle fonctionne. Toute preuve qui suppose la démo
   est donc une preuve d'un chemin que l'opérateur n'a pas.

---

## 2. Récits d'utilisation

### US1 — Une commande vocale crée une mission réellement persistée (priorité P1)

En tant qu'opérateur, je prononce « **crée une mission pour vérifier les relances de factures** ».
ARIA m'annonce le **numéro de la mission créée** et son **état relu du serveur**. Si je rouvre le
tableau de bord, la mission **est là** — elle vient de la base, pas d'un état local.

**Critères** : l'identifiant annoncé est un **UUID** rendu par le serveur ; l'état annoncé est
**relu** après création (`queued`) ; aucune mission locale n'est fabriquée par l'orbe ; la même
phrase prononcée deux fois ne crée **pas** deux missions (idempotence) et le dit.

### US2 — La voix ouvre l'application demandée (P1)

En tant qu'opérateur, je dis « **ouvre la facturation** » ou « **ouvre le CRM** ». L'application
s'ouvre au premier plan, avec le mécanisme de navigation **existant** (une seule fenêtre par
application, jamais de doublon).

**Critères** : l'alias est résolu par une liste **fermée** ; une application non reconnue est
**refusée** en nommant ce qui est disponible, sans ouvrir quoi que ce soit.

### US3 — La voix dit la vérité quand elle ne peut pas (P1)

En tant qu'opérateur, si le micro est refusé, si personne ne parle, ou si le navigateur ne sait
pas écouter, l'écran l'**écrit en français** et, quand c'est pertinent, propose de **taper la
commande à la place**. Aucune erreur n'est avalée ; aucune attente n'est simulée.

**Critères** : un refus de micro rend un message **distinct** d'un silence ; une synthèse qui
échoue n'est **jamais** rendue comme une lecture terminée ; le message d'erreur est dans une zone
`role="alert"` atteignable par un lecteur d'écran.

### US4 — La voix ne prononce pas une fabrication comme une vérité (P2)

En tant qu'exploitant, une réponse du cerveau **simulée** (aucune clé, aucun modèle local) est
**étiquetée** à l'écran et annoncée à l'oral comme simulée. Une réponse tronquée pour la synthèse
le **dit** : la partie non lue reste à l'écran.

**Critères** : l'étiquette de simulation est visible **avant** la lecture ; une troncature porte
les deux nombres (caractères lus / caractères totaux) ; le texte complet reste consultable.

### US5 — Rien n'est écouté ni conservé sans le dire (P2)

En tant qu'utilisateur, je vois, **avant** la première écoute, que la reconnaissance utilise le
service du navigateur (souvent en ligne) et qu'ARIA **n'enregistre rien** : ni audio, ni
transcription, ni historique vocal. Fermer l'orbe ferme le micro.

**Critères** : la mention est affichée dans l'état initial ; aucune transcription n'est écrite dans
`localStorage`, en base ou dans un journal ; à la fermeture, écoute et synthèse sont **arrêtées**.

### US6 — Une demande d'exécution n'est pas exécutée (P2)

En tant qu'exploitant, si je dis « **lance la mission** » ou « **exécute** … », la voix **crée**
au plus une mission et **n'exécute rien** : l'exécution reste un geste explicite de l'écran des
missions, avec ses gardes. Le refus est dit, pas contourné.

**Critères** : le nombre d'outils exécutés après une commande d'exécution est **identique** avant
et après ; aucune approbation n'est demandée, aucune mission n'entre en `running`.

---

## 3. Exigences fonctionnelles

- **FR-001** Un **seul** interpréteur de commande vocale, **pur et déterministe** : texte → intention,
  sans réseau, sans LLM, sans horloge. Deux exécutions sur la même phrase rendent la **même**
  intention (vérifiable sans navigateur).
- **FR-002** L'ensemble des intentions est **fermé** : `mission.create`, `app.open`, `help`,
  `mission.execute` (refus), `unknown` (refus). Aucune autre intention ne peut être produite.
- **FR-003** Les applications adressables sont une liste **fermée** d'alias français → `AppId`
  existants (`crm`, `erp`, `workspaces`, `dashboard`, `assistant`, `agents`, `code`, `terminal`,
  `files`, `notes`, `settings`). Une application inconnue est **refusée avant tout appel**.
- **FR-004** `mission.create` porte une **demande** non vide, bornée (4 000 caractères, contrat
  serveur existant), et une **clé d'idempotence dérivée de la demande normalisée**. La même demande
  rend la **même** clé ; une demande différente rend une clé différente.
- **FR-005** La création passe **exclusivement** par `POST /api/cockpit/missions` avec la portée
  **existante** `mission:write`. **Aucune** route, **aucune** portée, **aucun** schéma nouveau.
- **FR-006** L'état annoncé après création est **relu** du serveur (`GET /api/cockpit/missions?…`
  ou `GET …/:id`, portée `mission:read`), jamais déduit de la réponse de création seule.
- **FR-007** L'orbe n'affiche **aucune** aspiration à l'exécution : après création, il propose
  d'ouvrir le **tableau de bord** (où les missions gouvernées sont déjà listées) et ne fabrique
  **jamais** une entrée locale dans une autre application.
- **FR-008** `app.open` appelle `useOS.openApp(appId)` **sans cible** : une seule fenêtre par
  application (règle P058 conservée), aucun doublon, aucun thème, aucune `AppId` nouvelle.
- **FR-009** `mission.execute` est **refusé** : message explicite « la voix n'exécute pas », aucune
  mission créée par cette intention, aucun outil appelé.
- **FR-010** `unknown` est **refusé** en nommant les formes comprises ; aucune supposition, aucune
  correction silencieuse.
- **FR-011** La reconnaissance s'exécute en **`fr-FR`**. La langue est une **constante exportée**,
  pas une chaîne semée dans le fichier.
- **FR-012** La synthèse **privilégie une voix française** ; à défaut, elle **dit** qu'elle utilise
  une voix non française (nom et langue rendus). Elle ne présente jamais une voix `en-*` comme du
  français.
- **FR-013** La synthèse **annonce** sa troncature : au-delà de la borne, elle notifie les deux
  nombres (lus / total) et le texte complet **reste à l'écran**.
- **FR-014** Les issues de synthèse sont **distinctes** : démarrée, terminée, **échouée**. Un échec
  ne peut pas emprunter le chemin du succès.
- **FR-015** Les erreurs de reconnaissance sont **traduites en français, distinguées et rendues** :
  `not-allowed` (micro refusé), `no-speech` (rien entendu), `audio-capture` (aucun micro),
  `network` (service injoignable), `unavailable` (navigateur sans reconnaissance). Chaque motif a
  son **code** propre, exposé pour le test.
- **FR-016** Une reconnaissance **indisponible** n'est pas une erreur fatale : l'état initial le
  dit, et une **commande écrite** reste possible.
- **FR-017** Un mode **commande écrite** traverse **exactement** le même interpréteur et la même
  voie gouvernée que la voix : ce n'est pas un second chemin, c'est la même fonction sans micro.
- **FR-018** **Aucune persistance vocale** : ni audio, ni transcription, ni journal dans
  `localStorage`, en base ou dans un fichier. La fermeture de l'orbe arrête écoute et synthèse.
- **FR-019** La **mention de confidentialité** (« service du navigateur, souvent en ligne ; ARIA
  n'enregistre rien ») est visible dans l'état initial, avant la première écoute.
- **FR-020** Une réponse du cerveau **simulée** est **étiquetée** dans la réponse vocale (à l'écran
  et dans le texte prononcé), en réutilisant le fait déjà exposé par le store (`engine: "sim"`), sans
  nouvelle heuristique.
- **FR-021** **Aucune régression de sécurité** : les refus du serveur (403 démo désactivée, 401
  session requise, 403 portée manquante) sont rendus **verbatim** avec leur code ; l'orbe ne tente
  jamais d'élargir une session ni de fabriquer une identité.
- **FR-022** Le **catalogue** ne voit **aucun** statut relevé : `#10` reste `IMPLEMENTED` /
  `NOT_PROVEN` ; seules ses **preuves citées** sont corrigées là où la mesure les contredit
  (langue, pilotage, absence de test).

---

## 4. Exigences non fonctionnelles

- **NFR-001** L'interpréteur est un module **pur** : aucun import React, aucun store, aucun DOM,
  aucun `fetch`, aucun `node:crypto`. Testable en Node seul.
- **NFR-002** Aucune dépendance nouvelle (`package.json` inchangé) : la voix reste la **Web Speech
  API** du navigateur.
- **NFR-003** Accessibilité : la zone d'erreur est `role="alert"`, la zone d'état est `role="status"`,
  les deux sont atteignables au clavier, `Esc` ferme l'orbe et rend le focus.
- **NFR-004** Textes d'interface, commentaires et messages d'erreur **en français** ; les
  identifiants techniques (`AppId`, portées, codes d'erreur) restent inchangés.
- **NFR-005** Le comportement vocal ne dépend **pas** du réseau pour décider d'une intention : le
  réseau n'intervient qu'au moment de l'appel gouverné, avec ses refus rendus tels quels.
- **NFR-006** Aucune écriture implicite : `app.open`, `help`, `unknown` et `mission.execute` ne
  produisent **aucun** appel d'écriture.

---

## 5. Contrats et entités

**Aucune table, aucune migration, aucune colonne.** Les entités ci-dessous sont des **types** en
mémoire, pas des enregistrements.

| Entité | Champs | Cycle de vie |
|---|---|---|
| `VoiceCommand` | `kind` ∈ {`mission.create`, `app.open`, `help`, `mission.execute`, `unknown`} · `request?` · `appId?` · `label` · `evidence` (fragment reconnu) | Construite à la volée, jamais stockée |
| `VoiceOutcome` | `status` ∈ {`created`, `opened`, `help`, `refused`, `error`} · `message` (français, prêt à prononcer) · `missionId?` · `missionState?` · `code?` | Rendu à l'orbe, jamais persisté |
| `SpeechReport` | `started` · `ended` · `failed` · `truncated` {`spoken`,`total`} · `voice` {`name`,`lang`,`french`} | Par énoncé, jamais persisté |

Contrats **réutilisés sans modification** : `MissionCreateSchema` (`request`, `idempotencyKey`),
`GovernedMission` (`id`, `state`, `createdAt`…), `SCOPE.missionWrite` / `SCOPE.missionRead`.

---

## 6. Décisions verrouillées (écrites avant plan)

- **D1 — Grammaire déterministe, pas de LLM.** Une commande qui pilote doit être **prévisible** :
  un modèle peut inventer une intention, une grammaire fermée ne le peut pas. Le LLM reste au
  **dialogue**, derrière la même orbe, après échec d'interprétation (`unknown` n'appelle *pas* le
  LLM pour deviner).
- **D2 — Réutiliser les contrats, n'en créer aucun.** `POST`/`GET /api/cockpit/missions` et les
  portées `mission:write` / `mission:read` existent et sont prouvés (P050/P055). La voix **est un
  client** de ce contrat, pas une seconde voie.
- **D3 — Créer n'est pas exécuter.** La voix enregistre une mission `queued`. Exécuter, approuver,
  envoyer, convertir : jamais par la voix dans cette unité.
- **D4 — Idempotence dérivée du contenu.** La clé est l'empreinte de la demande normalisée : une
  transmission rejouée ne crée pas de doublon. **Conséquence dite** : reformuler est nécessaire
  pour créer deux missions à la demande identique.
- **D5 — `fr-FR` par défaut, et la vérité sur la voix.** Une voix non française est utilisable mais
  **annoncée** comme telle.
- **D6 — Aucune conservation vocale.** Pas d'audio, pas de transcription, pas d'historique : la
  vie privée est un état de l'interface, pas une case cochée ailleurs.
- **D7 — Les erreurs sont des faits.** `onend` ≠ `onerror`, `no-speech` ≠ `not-allowed` ; chaque
  motif porte son code et son message.
- **D8 — La simulation se dit.** Une réponse `sim` reste utilisable pour la voix, mais elle est
  **étiquetée** : on ne lit pas une fabrication d'une voix neutre qui la ferait passer pour un fait.
- **D9 — Le catalogue ne s'embellit pas.** `#10` reste `NOT_PROVEN` (ni service local, ni micro
  dans la chaîne de preuve) ; les preuves citées qui deviendraient **fausses** sont corrigées.
- **D10 — Aucune `AppId`, aucune fenêtre, aucun thème, aucune migration, aucune portée.
  La seule surface nouvelle est **dans** l'orbe existante.

---

## 7. Critères de succès

- **SC-001** Une commande vocale (ou écrite) de création produit **une** mission **relue** du
  serveur, avec un UUID et l'état `queued`.
- **SC-002** La même commande rejouée ne crée **pas** de seconde mission : le compte est inchangé.
- **SC-003** Une autre identité (autre tenant) ne peut **pas** lire la mission créée : `not_found`.
- **SC-004** Une demande d'exécution ne provoque **aucune** exécution : compte d'outils exécutés
  identique avant/après.
- **SC-005** Une commande d'ouverture d'application connue ouvre **une** fenêtre ; une application
  inconnue n'ouvre **rien** et le dit.
- **SC-006** Un refus de micro, un silence et une synthèse échouée rendent **trois** états
  distincts, lisibles en français, sans état d'attente trompeur.
- **SC-007** Zéro persistance vocale : après un parcours complet, `localStorage` et la base ne
  contiennent **aucune** trace de la phrase prononcée.
- **SC-008** Aucune régression : suites existantes, catalogue et preuves d'invariants inchangés.

---

## 8. Preuves attendues (aucune n'est facultative)

| Preuve | Nature | Ce qu'elle doit montrer |
|---|---|---|
| Corpus d'interprétation | **unitaire**, Node seul | ≥ 30 phrases françaises : formes reconnues, accents/ponctuation/casse, alias fermés, refus explicites, **déterminisme** (même phrase ⇒ même intention et même clé) |
| Enveloppe vocale | **unitaire**, faux `window` | `fr-FR` transmis, priorité française, troncature **annoncée**, `onerror` **jamais** confondu avec `onend`, 5 motifs d'erreur traduits |
| Action de store | **unitaire**, client mocké | ordre `create → read`, UUID rendu, refus verbatim, `app.open` sans cible, `mission.execute` sans appel |
| Preuve live | **script** contre Neon réel | opérateur réel, mission créée par la **même** clé que l'interpréteur, relecture `queued`, rejeu ⇒ même identifiant, isolation inter-tenant, **résidu 0** |
| Preuve navigateur | **Playwright** contre le serveur réel | orbe en **français**, commande → mission **persistée** recoupée par appel API indépendant, application ouverte, erreur vocale **visible**, commande écrite fonctionnelle |

**Honnêteté de la preuve navigateur** : aucune suite ne peut fournir un **micro**. Le parcours
reconnaissance est donc exercé avec un **faux `SpeechRecognition` injecté au démarrage de la page**
(`addInitScript`), qui restitue une phrase finale. Le code applicatif n'est pas modifié par cette
injection ; ce qui reste **NON EXÉCUTÉ** est explicite : capture micro réelle, service de
reconnaissance du navigateur, acoustique. Ce sera écrit dans le registre, pas masqué.

---

## 9. Limites et hors-périmètre

- **Aucune écoute continue**, aucun VAD, aucun barge-in, aucune reprise après silence : c'est le
  jalon **024-C** (chaîne G9), bloqué par la disponibilité d'un service local (§6.6 du mandat).
- **Aucun STT/TTS local** : la voix reste celle du navigateur, donc dépendante de lui. `#10` reste
  `NOT_PROVEN`.
- **Aucune exécution, approbation, conversion ni envoi** par la voix (D3).
- **Aucune lecture d'état de mission par la voix** : elle exigerait de choisir *quelle* mission ;
  cette unité ne devine pas. Le tableau de bord la montre.
- **Aucun historique vocal**, aucun réglage de voix persistant : ce serait une conservation (D6).
- **Pas de lien profond par URL** (P058 D1) : `app.open` est une intention en mémoire.
- **Aucune nouvelle application, aucune fenêtre, aucun thème, aucun moteur relevé** (D9/D10).
- **La démo n'est pas prouvée** : le serveur de référence la refuse (`403`) ; la preuve se fait sur
  un **opérateur réel**, comme en P058.

---

## 10. Hypothèses et dépendances

1. **Web Speech API** disponible dans le navigateur de l'opérateur (Chromium) — sinon l'orbe le
   **dit** et propose la commande écrite (FR-016).
2. **Contrat de mission PROUVÉ** : `POST /api/cockpit/missions` + relecture (P050/P055). Aucun
   changement n'y est apporté.
3. **Navigation P058 livrée** : `openApp(appId)` sans cible, une seule fenêtre par application.
4. **Session** : un opérateur réel connecté, ou la démo si le serveur l'autorise ; dans les deux cas
   l'identité et le tenant viennent du **serveur**, jamais du client.
5. **Aucun commit, aucun push** : livraison dans l'arbre de travail.
