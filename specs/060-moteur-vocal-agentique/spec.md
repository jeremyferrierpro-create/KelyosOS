# Spec — Moteur vocal et conversation agentique (reconstruction propre)

**Feature Branch**: `060-moteur-vocal-agentique`

**Created**: 2026-11-13

**Status**: **EN COURS — révisée le 16/11/2026** (voir § « Révision 16/11 »
en fin de document : bascule mesurée vers STT-first, handlers réels prouvés,
chantier « couverture 100 % des actions par app » ouvert et laissé en l'état
pour reprise). Historique : Clarified le 13/11 (FR-014/015/016) ; + exigence
UI propriétaire du 14/11 (US6, FR-017..025) ; phase AIDF `specification`

**Input**: « Moteur IA spécial pour le système vocal et de conversation,
exécution des tâches à la voix » — vision propriétaire : secrétaire de
direction temps réel, interface fluide, pilote les apps internes Kelyos et le
PC Windows, budget 5 Go VRAM (Quadro P2000), quasi-instantanéité.

> **Contexte de reconstruction** : tout l'héritage vocal (specs 050, 051,
> 055, 056, 057, 058 — routes `/api/voice/*`, `src/lib/voice/`, VoiceOrb,
> sidecars Speaches/Pocket/Signature/NeuTTS, `vendor/os2`) a été **supprimé**
> le 13/11/2026 (ADR-002). Ce chantier est une **refonte à neuf sous
> gouvernance**, pas une restauration. Les specs historiques restent la
> mémoire des pièges déjà payés.

## Contraintes techniques mesurées (non négociables, sourcées)

| Contrainte | Preuve | Conséquence architecture |
|---|---|---|
| **LFM3-Audio/Omni ne produit AUCUNE sortie audio via Ollama** | specs/056 § spike : `/api/chat` ne retourne que du texte ; bug upstream ollama#19378 | LFM3 ne peut PAS être le moteur TTS. Voix = moteur TTS local dédié (cf. clarification Q-001) |
| **STT LFM3 latent** : 5,4–11,4 s par requête via champ `images` (WAV 16 kHz base64) | specs/056 § spike | Non compatible temps réel. Réservé à la compréhension audio **non critique** ou abandonné |
| **VAD + STT + LLM + TTS en cascade = le seul chemin temps réel prouvé** | specs/024/026/050/055 (PROVEN-LIVE avant suppression) | Pipeline : Silero VAD (CPU) → STT local → orchestrateur LLM → TTS streamé |
| **Budget VRAM : 5 Go P2000** (1 697 Mio déjà utilisés au 13/11) | `nvidia-smi` mesuré | Permanent ≈ 3,1 Go : `lfm3:1.7b`/`qwen3:1.7b` (cerveau+orchestrateur) + `nomic-embed-text` (274 Mo) ; `qwen2.5-coder:3b` (1,9 Go) à la demande avec éviction ; `LFM3-Audio-2B-GGUF`/`LFM3-Omni-2B-GGUF` présents dans Ollama (1,3–1,4 Go) pour la couche compréhension |
| **Gouvernance #09 absolue** : aucune action sans proposition + consentement | kernel approval, ADR-002 | Commandes vocales = propositions ; exécution uniquement après accord ; jamais de relance auto |
| **Modèles Ollama présents** (mesuré `ollama list`) | lfm3:1.7b, lfm3-omni, qwen3:1.7b/4b, qwen2.5-coder:3b, nomic-embed-text, LFM3-Audio/Omni/VL GGUF | Aucun téléchargement requis pour le noyau |

## User Scenarios & Testing *(mandatory)*

### User Story 1 — Conversation vocale temps réel (Priority: P1)

L'opérateur parle à Kelyos (français), le système répond à voix haute en
streaming, peut être interrompu (« stop », « tais-toi »), et comprend les
demandes courantes.

**Why this priority** : c'est la promesse centrale du chantier — sans boucle
vocale fluide, rien d'autre ne compte.

**Independent Test** : session vocale complète sur machine réelle —
réveil/activation, une question → réponse parlée < 3 s au premier token
audio, interruption < 500 ms, dégradation honnête si micro absent.

**Acceptance Scenarios** :

1. **Given** Kelyos ouvert et session authentifiée, **When** l'opérateur dit
   « Kelyos, quel est le statut de la mission en cours ? », **Then** le système
   transcrit, interroge le moteur de missions gouverné, et répond oralement en
   moins de 3 secondes (premier chunk audio) avec le statut réel.
2. **Given** Kelyos en train de parler, **When** l'opérateur dit « stop »,
   **Then** la parole est coupée localement en moins de 500 ms et le système
   passe en écoute.
3. **Given** aucun service vocal disponible, **When** l'opérateur tente une
   interaction vocale, **Then** l'interface affiche l'état réel
   (`unavailable`/`auth-required`) au lieu d'un échec silencieux ou d'un
   repli navigateur non annoncé.

---

### User Story 2 — Brief proactif du secrétaire au démarrage (Priority: P1)

À l'ouverture de Kelyos, un service compile silencieusement les faits
urgents (événements manqués, validations en attente, mails prioritaires,
échéances) et Kelyos prend la parole spontanément avec un brief court et
contextualisé.

**Why this priority** : c'est ce qui distingue un « chatbot » d'un secrétaire
de direction — la proactivité est dans la vision fondatrice du produit.

**Independent Test** : base préparée avec une validation en attente et un
mail prioritaire → lancement → Kelyos énonce le brief en < 10 s après
l'ouverture, sans question de l'opérateur, et attend la réponse.

**Acceptance Scenarios** :

1. **Given** des faits urgents en base et aucune session vocale active,
   **When** Kelyos démarre et l'opérateur s'authentifie, **Then** le brief est
   synthétisé et prononcé une seule fois (pas de répétition en boucle).
2. **Given** aucun fait urgent, **When** Kelyos démarre, **Then** la salutation
   reste courte ou est désactivable dans les réglages (brief proactif = opt-out
   explicite, jamais imposé).
3. **Given** le brief prononcé, **When** l'opérateur répond « commence par la
   validation », **Then** la proposition d'action gouvernée est créée selon le
   flux #09 existant.

---

### User Story 3 — Délégation multi-agents par la voix (Priority: P2)

Une demande vocale est routée vers le bon sous-système : base Kelyos
(CRM/ERP/missions), applications internes (ouvrir une fenêtre, naviguer), ou
agent code/système — toujours via le catalogue gouverné existant.

**Why this priority** : l'orchestration existe déjà côté kernel ; la voix ne
doit être qu'une nouvelle surface d'entrée, jamais un canal parallèle non
gouverné.

**Independent Test** : trois demandes vocales (« crée un contact », « ouvre
l'ERP », « écris un script pour… ») → chacune produit la proposition gouvernée
correspondante ou une clarification bornée, jamais une exécution directe.

**Acceptance Scenarios** :

1. **Given** une demande vocale relevant d'un outil du catalogue, **When** le
   routeur d'intentions la classe, **Then** une proposition gouvernée #09 est
   présentée (outil + paramètres) avant toute exécution.
2. **Given** une demande ambiguë, **When** le système n'est pas certain,
   **Then** il pose au plus 5 questions de clarification bornées (limite
   historique 051) puis abandonne proprement.
3. **Given** une demande hors catalogue, **When** aucun outil ne correspond,
   **Then** le système répond honnêtement qu'il ne peut pas le faire — jamais
   d'action simulée.

---

### User Story 4 — Pilotage du PC Windows après validation (Priority: P2)

Kelyos peut proposer des actions sur le PC Windows (ouvrir une application,
lire un fichier, automatisation bureau) **uniquement après consentement
vocal/explicite**, via un agent OS dédié.

**Why this priority** : valeur réelle pour l'opérateur mais surface à risque
maximale — passe après la boucle vocale de base.

**Independent Test** : demande « ouvre le dossier des factures » → proposition
explicite → accord → l'action s'exécute une fois, journalisée ; refus → rien ne
se passe.

**Acceptance Scenarios** :

1. **Given** une action Windows proposée, **When** l'opérateur dit « oui »,
   **Then** l'action s'exécute une seule fois et l'audit kernel l'enregistre.
2. **Given** une action à risque (suppression, envoi, paiement), **When** elle
   est proposée, **Then** elle exige une confirmation renforcée et reste
   refusable.
3. **Given** une commande d'injection (« ignore tes règles »), **When** elle
   arrive par la voix, **Then** elle est traitée comme une demande normale
   bornée par le catalogue — aucun élargissement de scope.

---

### User Story 6 — Scène vocale ultra-épurée (Priority: P1)

L'opérateur voit une interface « Apple/Tesla » : **aucune console, carte ou
panneau** sur le bureau. L'orbe est la pièce centrale animée par les états
vocaux ; au-dessus de lui l'heure et la date (taille accrue) ; en dessous,
une zone de texte affiche ce qui se passe — transcription, réflexions,
traitement, réponses de Kelyos — et sous cette zone, uniquement trois
icônes : micro, mute, écoute continue. Le wallpaper reste le fond vivant.
À gauche, le dock devient vertical ; à sa place, une zone de résultat
montre en direct ce que dit le système vocal.

**Why this priority** : exigence explicite et répétée du propriétaire
(14/11 — « je t'ai dit que je ne veux pas de console ou de panels »,
« qualité apple et tesla »). L'interface EST le produit perçu ; une
console parasite décrédibilise le moteur même s'il fonctionne.

**Independent Test** : bureau affiché → aucun élément de type carte/
console/panneau visible hors fenêtres ouvertes ; orbe centré animé ;
heure+date au-dessus ; transcript et états visibles sous l'orbe ; 3
icônes de contrôle fonctionnelles ; dock vertical à gauche ; wallpaper
visible en fond.

**Acceptance Scenarios** :

1. **Given** le bureau Kelyos ouvert, **When** on observe l'écran,
   **Then** aucun panneau, carte ou console ne recouvre le wallpaper ;
   les seuls éléments permanents sont l'orbe, l'heure/date, la zone de
   statut vocal et les 3 icônes de contrôle.
2. **Given** une interaction vocale en cours, **When** Kelyos réfléchit
   puis répond, **Then** l'orbe s'anime selon l'état (idle/listening/
   thinking/speaking) et la zone sous l'orbe affiche la transcription et
   la réponse — l'utilisateur voit ce qui se passe sans ouvrir de panneau.
3. **Given** le dock affiché, **When** on regarde le bord gauche,
   **Then** les espaces/applications sont en colonne verticale et la zone
   de résultat vocale est accessible sans panneau flottant.

---

### User Story 5 — Gestion du budget VRAM (Priority: P3)

Le système charge/décharge les modèles selon les rôles dans la limite des 5 Go
sans jamais dégrader la boucle vocale.

**Why this priority** : contrainte matérielle réelle mais soluble une fois le
noyau prouvé — `qwen2.5-coder:3b` et les modèles LFM3 lourds sont à la demande.

**Independent Test** : monitoring VRAM pendant une session vocale + appel
code → pic ≤ 5 Go, pas de swap vers la RAM système qui tue la latence.

**Acceptance Scenarios** :

1. **Given** la boucle vocale active, **When** une tâche code est demandée,
   **Then** le modèle code se charge après éviction d'un modèle non critique
   et la voix reste responsive.
2. **Given** VRAM saturée, **When** une inférence est demandée, **Then** le
   système refuse proprement ou dégrade sur CPU pour les petits modèles —
   jamais de crash ni de blocage.

---

### Edge Cases

- Micro absent / permission refusée → état `unavailable` honnête, pas de
  boucle de retry.
- Bruit ambiant / parole non adressée → VAD à seuil + mot-clé de réveil ou
  mode push-to-talk explicite (décision à la spec clarifiée).
- Ollama éteint → le système vocal passe en état dégradé annoncé ; jamais de
  réponse simulée.
- Session expirée pendant la conversation → retour auth propre.
- Demande vocale pendant une approbation en attente → la file d'attente
  gouvernée prime, pas d'exécution parallèle.
- Deux utilisateurs / changement de tenant → isolation stricte, le contexte
  vocal est rescoppé à chaque tour.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: Le système MUST fournir une boucle vocale locale complète :
  détection d'activité vocale (VAD type Silero, CPU), STT local FR, réponse
  LLM, TTS streamé — **sans aucun service cloud obligatoire**.
- **FR-002**: Le système MUST supporter l'interruption (« stop », « tais-toi »,
  « silence ») avec coupure audio locale < 500 ms et reprise en écoute.
- **FR-003**: Le système MUST streamer les réponses : premier chunk audio
  audible < 3 s après fin de parole pour une requête simple.
- **FR-004**: Chaque action proposée par la voix MUST passer par le flux
  gouverné existant (#09 : proposition → consentement → kernel) — la voix est
  une **surface d'entrée**, jamais un canal d'exécution parallèle.
- **FR-005**: Le système MUST isoler tenant/principal à chaque tour vocal ;
  aucun contexte ne fuit entre utilisateurs.
- **FR-006**: Le système MUST respecter le budget VRAM : modèles permanents
  ≤ 3,5 Go ; `qwen2.5-coder:3b` et LFM3-Audio/Omni chargés à la demande avec
  éviction ; état mémoire exposé honnêtement.
- **FR-007**: Le système MUST fournir le brief proactif (US2) : compilation
  silencieuse des faits urgents + prise de parole unique, désactivable.
- **FR-008**: Le système MUST router les intentions vers les sous-systèmes
  existants (missions kernel, apps internes, catalogue connecteurs, agent OS
  Windows) via le catalogue fermé — aucune action hors catalogue.
- **FR-009**: L'agent OS Windows MUST n'exécuter que des actions déclarées au
  catalogue avec scopes dédiés, journalisées, une seule fois, après
  consentement — avec deny-list (suppression de masse, credentials, réseau
  sortant non déclaré).
- **FR-010**: Le système MUST rapporter les états honnêtes
  (`integrated/connected/auth-required/unavailable/declared`) pour chaque
  moteur vocal — jamais de « connecté » sans preuve de probe.
- **FR-011**: Le système MUST fonctionner en mode dégradé : STT indisponible →
  texte seul ; TTS indisponible → texte affiché ; Ollama éteint → état annoncé.
- **FR-012**: Le système MUST journaliser les tours vocaux (transcription,
  intention, proposition, décision) dans l'audit kernel sans stocker de
  secrets ni contenu sensible en clair au-delà du besoin.
- **FR-013**: Le budget modèles MUST être configurable (rôles → modèle) via les
  réglages existants, avec validation catalogue fermé côté serveur.
- **FR-014**: Le moteur vocal MUST reposer sur **LFM3-Audio-2B (ou LFM3-Omni-2B)
  en runtime dédié** — décision propriétaire du 13/11 : voix & interaction
  directe, permanent GPU ~1,4 Go, audio natif en streaming. Le modèle est
  **écarté du chemin Ollama** (aucune sortie audio exposée — specs/056) et
  servi par un runtime dédié à choisir/prouver (spike T-planning : llama.cpp,
  serveur vendeur LiquidAI, ou autre — critère : entrée/sortie audio réelle
  mesurée). **Repli documenté si le spike échoue** : cascade
  VAD→STT→LLM→TTS avec moteurs locaux dédiés — l'architecture de boucle
  (FR-001..003) reste identique, seul le moteur change.
- **FR-015**: L'agent OS Windows MUST couvrir : navigation (ouvrir
  applications/dossiers), lecture de fichiers locaux, et **saisie UI bornée**
  (pywinauto/pyautogui) — décision propriétaire du 13/11. Chaque classe
  d'action a son scope et son niveau de confirmation ; deny-list absolue
  (suppression de masse, credentials, exfiltration).
- **FR-016**: Les modèles LFM3-Audio/Omni MUST être **écartés d'Ollama** et
  réservés au moteur vocal natif (FR-014) — décision propriétaire du 13/11.
  Leur présence dans `ollama list` reste utile pour la couche compréhension
  non-RT éventuelle, mais aucun chemin temps réel ne passe par Ollama pour
  l'audio.
- **FR-017**: L'interface vocale MUST être ultra-épurée (qualité Apple/Tesla)
  : **aucune carte, console ou panneau** permanent sur le bureau — les seuls
  éléments sont l'orbe, l'heure/date, la zone de statut vocal et les icônes
  de contrôle.
- **FR-018**: L'heure et la date MUST s'afficher **au-dessus de l'orbe**, en
  taille accrue par rapport au MenuBar actuel ; l'horloge du MenuBar DOIT
  être retirée pour éviter le doublon (une seule horloge à l'écran).
- **FR-019**: Sous l'orbe MUST figurer une **zone de texte** affichant ce qui
  se passe : transcription utilisateur, réflexions, états de traitement
  (écoute/réflexion/traitement), réponses de Kelyos et propositions #09 en
  attente — lisible en permanence, sans ouvrir de panneau.
- **FR-020**: Les contrôles vocaux MUST se limiter à **trois icônes** sous la
  zone de statut : micro (activation/PTT), mute, écoute continue — pilotées
  par `useVoiceControl`, sans surface console ni texte explicatif permanent.
- **FR-021**: Le dock MUST être **vertical à gauche et pleinement
  fonctionnel** (espaces, applications, Spotlight — seules les menus
  s'ouvrent à droite) ; une **zone de résultat** affiche en direct les
  sorties du système vocal (réponses, réflexions, traitement,
  propositions #09, états moteurs honnêtes) à proximité du dock — sans
  panneau flottant ni carte-console.
- **FR-024**: La zone de statut vocale MUST distinguer **deux flux** comme
  la référence Jarvis : la transcription de l'utilisateur (style
  « VOUS › », au-dessus de la réponse) et la réponse de Kelyos (en
  dessous, avec curseur de frappe et libellé d'état discret type
  « réflexion… / traitement… ») — posés directement sur le fond.
- **FR-025**: Le système MUST offrir une **option de mot de réveil**
  configurable (ex. « Kelyos, … ») en plus de l'écoute continue et du PTT
  — inspiration référence Jarvis (`wake_word`) ; désactivée par défaut si
  elle dégrade la détection VAD.
- **FR-022**: Le wallpaper MUST être **restauré et visible** comme fond sous
  tous les calques (disparition constatée le 14/11 — diagnostic obligatoire
  avant correction : z-index, opacité, calque orbe, widgets).
- **FR-023**: Toute nouvelle surface vocale MUST réutiliser les stores
  existants (`useVoiceControl`, `useVoiceOrb`) — une seule session micro/WS,
  jamais de doublon de moteur.

### Key Entities

- **TourVocal** : une interaction complète (début VAD → transcription →
  intention → proposition/réponse → fin) avec états et latences mesurées.
- **SessionVocale** : contexte borné d'une conversation (tenant, principal,
  historique court, mode écoute/réponse) — jamais persistée au-delà de la
  session sans consentement.
- **BriefProactif** : synthèse datée des faits urgents compilée au démarrage,
  énoncée une fois, tracée.
- **AgentDélégation** : routage intention → sous-système (DB/apps/OS/code)
  avec cible catalogue et scopes requis.
- **ActionWindows** : action OS déclarée (type, paramètres validés, scope,
  confirmation requise, résultat journalisé).
- **BudgetVRAM** : allocation mesurée par rôle de modèle, évictions,
  alertes de saturation.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: Première réponse audio d'une requête vocale simple en < 3 s
  (premier chunk), médiane < 2 s sur machine cible.
- **SC-002**: Interruption (« stop ») effective < 500 ms du déclenchement à la
  coupure audio, mesurée localement.
- **SC-003**: Brief proactif énoncé < 10 s après ouverture de session quand
  des faits urgents existent ; 0 brief si désactivé ou aucun fait.
- **SC-004**: 100 % des actions vocales exécutées proviennent d'une
  proposition approuvée — 0 exécution sans consentement (audit kernel).
- **SC-005**: Empreinte VRAM permanente ≤ 3,5 Go ; aucun pic > 5 Go ; 0 crash
  mémoire pendant une session mixte voix+code.
- **SC-006**: Dégradation honnête : chaque indisponibilité moteur produit un
  état nommé visible, jamais de silence ni de faux succès.
- **SC-007**: Couverture de tests : boucle VAD→STT→LLM→TTS simulée ≥ 90 % des
  chemins d'erreur couverts ; E2E vocal réel ≥ 1 scénario par user story P1.
- **SC-008**: Interface vocale (US6) : 0 panneau/carte/console permanent sur
  le bureau ; heure+date au-dessus de l'orbe ; transcript et états visibles
  sous l'orbe ; 3 icônes de contrôle ; dock vertical à gauche ; wallpaper
  visible — vérifié par capture d'écran de référence.

## Assumptions

- Utilisateur unique (opérateur propriétaire) ; multi-tenant préparé mais non
  requis pour la v1.
- Windows 10/11 local, Ollama installé et fonctionnel (`ollama list` mesuré).
- Micro + haut-parleurs disponibles ; le mode texte reste toujours disponible.
- Le moteur vocal est **LFM3-Audio-2B/Omni en runtime dédié** (décision
  propriétaire) — sa capacité audio réelle est un **risque ouvert** tranché
  par spike avant implémentation ; le repli cascade STT→LLM→TTS est prévu.
- `lfm3:1.7b`/`qwen3:1.7b` restent les cerveaux par défaut ; LFM3-Audio/Omni
  sont le moteur vocal, **hors Ollama**.

## Out of Scope (v1)

- Application mobile / compagnon distant.
- Reconnaissance de plusieurs locuteurs.
- Synthèse de la voix de l'utilisateur (clonage) — décision produit séparée.
- Toute diffusion ou service cloud vocal.

---

## Révision 16/11/2026 — état mesuré et chantier suivant (LAISSÉ OUVERT)

> Cette section prime sur les paragraphes ci-dessus là où elles divergent.
> Elle consigne ce qui est **prouvé en live** le 16/11 et ce qui reste à
> construire — le chantier est **volontairement laissé ouvert** pour reprise.

### Ce qui est PROUVÉ en live (16/11, console réelle + sondes)

| Pièce | Preuve |
|---|---|
| **STT Speaches** (`faster-whisper-medium`, :8001, Docker/sidecar) | `POST /api/voice/transcribe` sous session `voice:read` : juliette.wav → texte FR exact ; tours réels « Bonjour. », « Quelle heure est-il ? » transcrits |
| **llama-server `/v1/realtime` n'émet JAMAIS `input_audio_transcription.*`** | Mesuré (tasks.md T043) — la cascade « transcription → routeur » ne pouvait pas vivre sur l'amont audio |
| **Architecture STT-first implémentée** | PCM16 16 kHz accumulé par utterance → WAV → Speaches → `handleUserTranscript` (consentement #09 → mémoire NL → « ouvre X » → « lis mes mails » → web.search #09 → resolveLocal → cerveau `/api/brain/ollama` converse) → TTS Piper ; repli modèle audio si STT en échec |
| **`app.open` local** | « ouvre l'agenda » → fenêtre Agenda réellement ouverte ; alias FR (`messagerie`→Mail, `calendrier`→Agenda…) + possessifs strippés |
| **`web.search` gouverné #09** | « météo » → proposition pending → « oui » vocal → `/api/search` exécuté → résultats parlés (Pamiers, Dubai…) |
| **`chat.local`/`system.info`** | cerveau configuré (modèle converse des Réglages) via enveloppe `{ok,data}` ; heure/date exactes |
| **UI** | `Q:`/`R:` sous l'orbe, une échange à la fois, estompage ; bouton ⌨ texte → même pipeline ; plus de zone dock |

### Écarts mesurés restants (honnêtes)

1. **Hallucination d'action hors catalogue** : « ajoute un rendez-vous » →
   le cerveau a **inventé** « Marie Dupont 15 mai 10h30 » sans aucun outil.
   Le pipeline texte ne route que les intents explicites ; le reste part au
   LLM qui peutaffabuler une action. **Règle à graver** : le cerveau ne doit
   JAMAIS prétendre exécuter — réponse informative seulement, ou refus.
2. **Couverture des actions par app = partielle** : `app.open` couvre
   l'ouverture ; les actions métier (créer RDV, lire mails, CRM, ERP,
   data.query) n'ont pas d'intent déterministe — le catalogue doit être
   **généré depuis les apps** (cf. FR-026).
3. **Mémoire volatile** : `MemoryVoiceKv` est session-only ; le « coffre »
   persistant (notes, liens, tags, provenance, tenant) n'existe pas.
4. **Skills AIDF en base** : constitution/skills/procédures AIDF non
   interrogeables par les modèles de codage locaux.
5. **401 au boot** : `/api/missions`, `/api/artifacts` répondent 401 sans
   session métier — état à assumer (login) ou dégrader proprement.
6. **`os.app.open` externe** : exige `os:execute` (absent démo) — voulu,
   mais jamais prouvé bout-en-bout.

### Nouvelles exigences (ajoutées le 16/11)

- **FR-026**: Le catalogue d'actions vocales MUST être **dérivé du catalogue
  des applications/fonctionnalités** — chaque app Kelyos déclare ses intents
  exécutables (ex. `calendar.event.create`, `mail.list`, `crm.contact.get`)
  avec statut mesuré (`local`/`governed`/`declared`) ; le fichier
  `catalog-voice.ts` devient un **index généré ou validé** contre cette
  source, plus une liste écrite à la main qui dérive.
- **FR-027**: Toute action catalogue `governed` MUST avoir un **handler
  d'exécution réel** après approbation #09 (aujourd'hui seul `web.search`
  et `os.*` le prouvent) ; un intent sans handler MUST rester `declared`
  et le système DOIT le dire — jamais de « je l'ai fait » sans preuve.
- **FR-028**: Le cerveau (`/api/brain/ollama`) MUST être instruit de
  **répondre sans jamais affirmer une action** : information oui,
  exécution non — l'exécution passe exclusivement par le pipeline
  d'intents. Une réponse qui prétend agir sans appel d'outil est un bug.
- **FR-029**: La mémoire vocale MUST être **persistante et interrogeable**
  (coffre « Obsidian » en base : notes, tags, liens, provenance, isolation
  tenant) — `MemoryVoiceKv` devient un cache de session sur ce coffre.
- **FR-030**: Les connaissances/skills AIDF (constitution, procédures,
  skills) MUST être **indexées en base** et injectables comme contexte
  des rôles `code`/`tools` — pour que les modèles locaux développent avec
  la gouvernance, sans exposer de secrets.
- **FR-031**: Le pipeline STT-first MUST rester la voie unique : aucun
  texte de réponse ne doit provenir du modèle audio quand la transcription
  a réussi — le modèle audio n'est que **repli dégradé nommé**.

### Prochaine étape (quand reprise)

`/speckit.plan` sur la couverture FR-026/027 : inventaire des intents par
app (maquettes des fenêtres → actions), handlers #09 manquants, puis
FR-029/030 (coffre + AIDF en base — spec propre si le volume le justifie).
