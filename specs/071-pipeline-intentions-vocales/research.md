# Research — spec 071 Pipeline d'intentions vocales

Toutes les décisions ci-dessous sont **tranchées par mesure du code
existant** (audit 20/11 + relecture 29/11) — aucun NEEDS CLARIFICATION
ne reste ouvert.

## R-1 — Où vit la couche d'intention ?

**Décision** : module **pur côté client** `src/lib/voice/intent-router.ts`,
appelé dans `VoicePanel` après transcription STT et **avant** tout appel
LLM (converse ou realtime).

**Rationale** : FR-006 exige < 1,5 s perçus sur intention locale ; un
classifieur local déterministe coûte < 50 ms et zéro réseau. La
transcription n'existe que côté client (le WAV part à
`/api/voice/transcribe` puis le texte revient) — router côté serveur
ajouterait un aller-retour et dupliquerait la logique de session.

**Alternatives rejetées** :
- *Route API `/api/voice/intent`* : +1 saut réseau par tour, état de
  session à dupliquer — rejeté pour la latence.
- *Classifieur ML local (petit modèle)* : aucun modèle de
  classification FR embarqué mesuré ; non prouvé → v1 règles
  déterministes uniquement, classifieur plus tard **conditionné à un
  benchmark** (cohérent PLAN-AGI-METIER spec 075).

## R-2 — Forme de la classification

**Décision** : scoring déterministe à lexique borné. Chaque intention a
un ensemble de motifs (exact, préfixe, regex bornée) ; le score = somme
des poids des motifs matchés. Confiance = fonction monotone du score
(reportée 0..1). **Règle fail-safe** : score sous seuil →
`conversation` ; aucune intention `action-*` n'est jamais émise sans
score ≥ seuil action (plus élevé que le seuil conversation).

**Intentions v1 (liste fermée)** :
`control.stop` · `control.barge-in` (parole utilisateur = arrêt, géré
par VAD en amont) · `action.app` · `action.system` · `meta.briefing` ·
`meta.debriefing` · `meta.memory` (rappel/oubli) · `create.content` ·
`question.knowledge` · `conversation`.

**Rationale** : la spec exige « bornée et auditable » ; les règles
sont inspectables, testables par fixtures, et chaque décision porte
(intent, confiance, motifs matchés) journalisable dans `turn-audit`
(`intent` ≤ 80 car., `decision` ≤ 24 car. — champs existants).

## R-3 — Routage par intention

| Intention | Route v1 | Moteur |
|---|---|---|
| `control.stop` | local immédiat | `stopSpeech()` — aucune I/O |
| `action.app` | catalogue existant | `catalog-voice`/`toolcall-bridge` → #09 |
| `action.system` | catalogue existant | `os-policy`/`os-launcher` → #09 |
| `meta.briefing` / `meta.debriefing` | intents briefing spec 070 | routes `/api/voice/briefings/*` |
| `meta.memory` | intents mémoire 068 | `/api/voice/memory*` |
| `create.content` | brain avec prompt de formulation | `/api/brain/ollama` (rôle dédié) |
| `question.knowledge` | `web_search` catalogue puis réponse | #09 + brain |
| `conversation` | behave actuel | `/api/brain/ollama` converse |

**Rationale** : FR-002 « chaque intention admise aiguille vers le
moteur spécialisé **existant** » — aucun nouveau moteur n'est créé ;
le routeur ne fait que choisir la voie déjà gouvernée. `create.content`
réutilise le brain avec un prompt « rédiger pour l'oral/écrit » —
génération image/vidéo reste hors périmètre (spec § Hors périmètre).

## R-4 — Fluidité de la parole (FR-004)

**Constat mesuré** : deux voies de sortie coexistent —
(a) WebSocket realtime (`response.cancel` existe côté bridge),
(b) `speakLocal` : file locale de synthèses `/api/voice/speak` →
éléments audio. La voie (b) n'a **pas** d'arrêt fiable aujourd'hui.

**Décision** : un unique `stopSpeech()` dans VoicePanel qui (1) envoie
`response.cancel` si la session realtime est ouverte, (2) interrompt le
`fetch`/`ReadableStream` TTS en cours, (3) `pause()`+`currentTime=0` sur
l'élément audio actif, (4) vide la file d'attente. Déclencheurs :
VAD `speech-start` (barge-in naturel) **et** intention
`control.stop` (« stop », « tais-toi », « silence » — liste fermée).
Cible < 300 ms : tout est local, aucune attente réseau.

**Affichage du tour** : `turnReply` reçoit un timestamp de fin =
fin audio estimée + 3 000 ms de lecture ; le composant ne purge qu'après
ce délai (remplace l'effacement actuel). Question visible pendant
l'écoute = état existant `listening`, confirmé conservé.

## R-5 — Proactivité gouvernée (FR-007)

**Décision** : module pur `proactivity.ts` — évaluateur qui reçoit un
instantané de faits (approbations #09 en attente > seuil, routines en
échec, agenda < 30 min) et rend `null | { event, severity }` selon une
**liste d'événements déclarée** et un **budget N=3/h** glissant.
Le client interroge les routes gouvernées existantes (déjà chargées
pour d'autres besoins) à cadence bornée (≥ 5 min) ; jamais de nouvelle
route, jamais de push.

**Journal** : un événement proactif prononcé est un tour vocal —
kind `utterance` existant avec `intent="proactive.<event>"` suffit en
v1. **Alternative évaluée** : ajouter kind `proactive` à
`VOICE_TURN_KINDS` + migration CHECK — plus propre sémantiquement mais
coûte une migration pour un besoin déjà couvert ; **retenir
`utterance`+intent préfixé en v1**, migration seulement si le besoin
de requêtage l'exige (décision réversible, documentée).

## R-6 — STT auto-start (FR-005, amendement VoiceStudio)

**Décision** : **déjà couvert** par `scripts/launch.ts` — VoiceStudio
`:3900` est health-checké et relancé de façon bornée au lancement, et
`/api/voice/status` sonde `/health`. Le travail restant est une
**vérification** : s'assurer que l'échec STT côté VoicePanel produit
l'état `unavailable` nommé (message + action corrective) au lieu du
repli audio silencieux — le repli realtime reste déclaré mais **annoncé**
(« reconnaissance indisponible, mode dégradé ») pour honorer FR-009.

## R-7 — Formulation orale (FR-008)

**Décision** : deux niveaux. (1) Déterministe : `speech-budget.ts`
borne déjà l'enfilage TTS ; on ajoute un **compactage de phrases**
(suppression markdown/listes à la lecture à voix haute — transform
pure). (2) Si la réponse dépasse le budget après compactage : un
passage brain « oralise » la version parlée (court prompt, sortie
≤ 4 phrases) — le texte complet reste affiché. Pas de double appel
LLM pour les réponses déjà courtes.

## R-8 — Honnêteté d'état (FR-009)

**Décision** : `/api/voice/status` payload enrichi :
`{ stt: {state,url}, intent: {state:"ready",version}, tts: {state,voices},
router: {state:"ready",intents:n} }`. Le routeur et le TTS sont des
modules purs → leur état est `ready` par construction ; STT/TTS/llama
restent des sondes réelles. Aucun état `ready` n'est affiché sans
preuve — convention existante de la route conservée.

## Risques résiduels

- **R-lexique** : un lexique trop large classerait « raconte-moi une
  blague » en `create.content` — mitigé par seuils et fixtures de
  non-régression (ambigu → conversation).
- **R-proactivité** : sources calmes = silence ; le budget 3/h + liste
  déclarée empêchent le bavardage (FR-007).
- **R-barge-in realtime** : `response.cancel` dépend du modèle amont —
  la voie `speakLocal` est la nominale ; le cancel realtime est best-
  effort, mesuré et rapporté honnêtement dans la sonde.
