# Audit profond Kelyos — rapport point par point (10/11/2026, 10:26–10:30)

**Demande** : cinq plaintes précises — Settings en rouge, modèles Ollama « impossibles à installer »,
voix qui ouvre des fenêtres au lieu d'être omniprésente (+ NeuTTS ajouté dans `docs/neutts/`),
applications non interconnectées (CRM → ERP), et le parcours Jarvis « micro → questions → actions →
demande d'approbation ». **Chaque point est mesuré dans le réel** : navigateur connecté cette fois
(session **« Jérémy · réel »** active), `ollama list` exécuté comme demandé, code lu, sidecar sondé.
Complète `docs/AUDIT-ETAT-DES-LIEUX-2026-11-10.md` (première passe, sans session).

**Aucune écriture** : ni base, ni disque, ni commit. Les correctifs qui écrivent sont **proposés,
pas exécutés** (§ 7).

---

## 1. « Impossible d'installer les vrais modèles Ollama que j'ai » → FAUX au sens strict, mais il y a une vraie confusion d'écran

**`ollama list` (exécuté, `log/v13-audit-ollama-list.log`)** : Ollama tourne et **4 modèles sont
installés** :

| Modèle | Taille | Installé |
|---|---|---|
| `gemma4:e2b` | 4,6 GB | il y a 2 heures |
| `qwen3:4b` | 2,5 GB | il y a 2 heures |
| `qwen2.5-coder:3b` | 1,9 GB | il y a 2 heures |
| `qwen3:1.7b` | 1,4 GB | il y a 5 semaines |

**Kelyos les voit** : dans Settings → Général → VOICE, les trois sélecteurs « Conversation / Tools &
plans / Code » listent **exactement ces 4 modèles** (observé dans le navigateur). La détection
`/api/tags` fonctionne. La voix conversationnelle (`/api/voice/ask`) est câblée sur Ollama
(`createOllamaProvider`, `src/app/api/voice/ask/route.ts:9`).

**La confusion mesurée** : le sélecteur **« Brain »** (Simulated / Local / API key) est une AUTRE
chose. « Local » y signifie **WebLLM dans le navigateur** (Llama 3.2 1B, Qwen 0.5B/1.5B à
télécharger) — pas Ollama. C'est ce « Download » qui échoue sur ce poste (WebGPU `f16` refusé, aveu
du 10/11). Donc :
- vos modèles Ollama **sont installés et détectés** ;
- mais le **cerveau des agents** (Brain) est actuellement **« Simulated · Active »** et **n'offre pas
  Ollama comme choix** — Ollama ne sert qu'à la conversation voix. C'est l'écart réel : il manque un
  mode « Brain = Ollama » qui branche vos modèles sur les agents.

## 2. « Settings renvoie beaucoup de blocages en rouge » → ce sont des REFUS de portées, pas des pannes

Observé dans le navigateur, connecté en « Jérémy · réel » :
- onglet Général, cerveau Local : **« Le serveur a refusé — Permission requise : `settings:read` »**
  avec la commande de correction affichée ;
- onglet Connecteurs : **« Droit insuffisant — Ce compte ne porte pas la portée `connector:read` »**.

La sonde des comptes (`log/v12-audit-operator-list.log`) confirme : le compte Jérémy porte
company/crm/erp/identity/mail/mission/notification/production/project/runtime/tool:execute, mais
**PAS `settings:read`, `settings:write`, `connector:read`**. Chaque écran qui lit ces données affiche
donc un refus rouge. **C'est la gouvernance qui fait son travail** — mais le compte principal n'a
jamais reçu ces portées. Correctif : une seule commande (§ 7.1), qui **écrit en base** : je ne
l'exécute pas sans votre accord explicite.

## 3. Voix : fenêtre vs omniprésence, et NeuTTS

**Ce qui existe (mesuré dans le code et à l'écran)** :
- `src/components/os/VoiceOrb.tsx` (683 lignes) : orbe **docked ou overlay** (réglage dans Settings),
  push-to-talk avec raccourci clavier. Ce n'est pas une « fenêtre d'application », mais ce n'est
  **pas omniprésent** pour autant : pas d'écoute ambiante, pas de présence continue au-dessus des
  apps — l'orbe s'ouvre à la demande (« Ouvrir le mode voix »).
- **Grammaire FERMÉE** (`src/lib/voice/commands.ts`) : ouvrir une app, lire/répondre/trier du mail,
  gérer l'agenda, créer une mission (« crée une mission pour… »), aide. **« Crée un client pour le
  projet X » n'a AUCUNE intention** → refus « Commande non comprise ». L'exécution directe est
  **refusée par conception** (« Exécution refusée », `commands.ts:279-287`) : la voix ne fait que créer des
  missions gouvernées ou ouvrir des apps.
- `/api/voice/ask` : questions/réponses via Ollama, **« aucun outil, aucun envoi »** — il ne crée
  rien, ne demande rien, ne chaîne rien.

**NeuTTS (votre ajout `docs/neutts/`)** : c'est un **clone du dépôt source** (README, CMakeLists,
neutts/, tests/), pas une installation. L'intégration Kelyos existe déjà et est prête :
- `scripts/kelyos-tts-sidecar.py` : sidecar HTTP port **8765**, modèle `neuphonic/neutts-nano-french`,
  voix clonées nommées (ex. `neutts-nano-fr:clone-juliette`) ;
- `src/lib/voice/tts-local.ts` : parle au sidecar (`KELYOS_TTS_URL`, bouclage uniquement), **repli
  navigateur assumé** si le sidecar est absent.

**État mesuré à 10:27** : `http://127.0.0.1:8765/health` → **connexion refusée** ; `python -c "import
neutts"` → **ModuleNotFoundError**. Le sidecar n'est pas lancé et le paquet n'est pas installé.
C'est pour cela que la voix parle avec la synthèse robotique du navigateur. Correctif : installer +
lancer (§ 7.3).

## 4. « Rien n'est interconnecté, le CRM doit nourrir l'ERP » → l'interconnexion CRM↔ERP EXISTE, mesurée

- **Dans le navigateur, connecté** : le CRM affiche **1 contact réel** (« Jérémy FERRIER », Client,
  0 affaire) et un bouton **« Ouvrir la facturation pour Jérémy FERRIER »** qui navigue vers l'ERP
  avec le contact ciblé (`Erp.tsx:47-51` : une cible contact ouvre le module Facturation).
  Capture : `log/v13-audit-crm-connecte.png`.
- **Dans le code** : `src/lib/erp/repository.ts` fait des **`innerJoin` sur `crmContacts`** (lignes
  226, 253), les documents ERP portent un `contactId` vers le CRM, et l'ERP réutilise les normaliseurs
  et devises du CRM (`erp-input.ts:26-27`). La base est partagée par tenant : **un client créé au CRM
  est facturable à l'ERP**, c'est câblé.

**Ce qui manque vraiment** (et qui produit le sentiment « rien n'est connecté ») :
- le **pipeline CRM est vide** (0 affaire), 0 mission, 0 artefact dans votre tenant : les apps sont
  connectées mais **il n'y a presque pas de données à faire circuler** ;
- la **chaîne complète** brief → CDC → maquette → devis → facture → livraison (écart catalogue
  `dev-delivery`, 4 items `missing`) n'est pas fermée : le hub Production (16ᵉ app, « lecture agrégée
  deal ») agrège, mais le parcours de bout en bout reste à livrer (`specs/042`) ;
- les autres apps (Notes, Agenda, Mail, Diagrammes, Maquettes) partagent la persistance
  (`artifacts`) mais **pas de flux automatique entre elles** — c'est un chantier, pas un bug.

## 5. Le parcours Jarvis « micro → questions → actions → approbation » → N'EXISTE PAS tel quel

Ce que vous décrivez est la cible ; voici l'écart mesuré, brique par brique :

| Brique du parcours Jarvis | État réel |
|---|---|
| Micro → compréhension libre (« crée un client pour le projet X ») | **Absent** : grammaire fermée, cette phrase est refusée. Seul « crée une mission pour… » passe |
| Kelyos pose des questions pour compléter | **Absent** : aucune boucle de clarification vocale. `/api/voice/ask` répond mais ne collecte rien |
| Exécution des actions (créer le client, etc.) | **Partiel** : la voix crée une **mission gouvernée** ; le noyau sait exécuter des outils avec approbation **#09 par pas** (`specs/045` livré), mais aucune intention vocale ne cible « créer un client CRM » |
| Demande avant action sensible | **Existant** : approbation orchestrée par pas, risque high = décision humaine, verdict relu du persisté — mais déclenché par missions, pas par la voix conversationnelle |
| Voix omniprésente, naturelle | **Absent** : orbe à la demande, push-to-talk ; TTS navigateur robotique tant que le sidecar NeuTTS n'est pas lancé (§ 3) |

**Le chaînon manquant central** : un routeur d'intentions **ouvert mais gouverné** — le LLM local
(Ollama, vos modèles) comprend la demande libre, la traduit en **outils fermés du noyau** (crm.create,
erp.quote…), pose les questions manquantes, et chaque écriture passe la porte d'approbation existante.
Les deux moitiés existent (Ollama d'un côté, noyau gouverné de l'autre) ; **le pont n'est pas écrit**.
C'est une unité à part entière (spec à ouvrir), pas un réglage.

## 6. État général rappelé (première passe + aujourd'hui)

- Connecté cette fois : la session réelle fonctionne, le CRM lit la base — **le mur de session de la
  première passe est levé** quand on se connecte.
- TypeScript 0 erreur ; vitest **3 695 passed / 3 failed** (les 3 rouges = gardes non étendues après
  l'ajout de Production/0034, pas des fonctions cassées) ; **793 fichiers non commités**.
- Les registres sont en retard sur le réel (16 apps, 87 voies API, unités 049/050/042 jouées hors
  ordre canonique) — à reconsolider.

## 7. Correctifs proposés (RIEN n'est exécuté sans votre accord)

1. **Portées du compte Jérémy** (écrit en base — accord explicite requis) :
   `node node_modules/tsx/dist/cli.mjs scripts/operator-account.ts --email jeremy.ferrierpro@gmail.com --grant settings:read,settings:write,connector:read`
   → fait disparaître les blocages rouges de Settings. Additif, ne retire rien.
2. **Brain Ollama** : ouvrir une unité « cerveau des agents sur Ollama » (le mode Local actuel =
   WebLLM, pas vos modèles). Décision produit + spec ; vos 4 modèles sont déjà là.
3. **Voix naturelle NeuTTS** (acte local, pas de base) : installer le paquet (`pip install neutts`
   ou depuis votre clone `docs/neutts/`), puis lancer `python scripts/kelyos-tts-sidecar.py` —
   `tts-local.ts` bascule automatiquement du navigateur au sidecar. Je peux le faire sur votre feu vert.
4. **Parcours Jarvis** : ouvrir une spec « voix omniprésente + intentions gouvernées » — orbe
   ambiant, routeur LLM→outils fermés, boucle de questions, approbation par pas. C'est le plus gros
   morceau ; l'approbation et le noyau existent déjà, le pont est à écrire.
5. **Interconnexion de bout en bout** : finir `specs/042` (hub Production) pour fermer la chaîne
   client→devis→facture→livraison ; mettre des données réelles dans le pipeline pour voir circuler
   ce qui est déjà câblé.
6. **Hygiène** : réparer les 3 gardes rouges additivement, puis commiter par lots (sur demande).

## 8. Preuves nommées

`log/v13-audit-ollama-list.log` (ollama list + sidecar refusé + neutts absent) ·
`log/v13-audit-crm-connecte.png` (CRM connecté, contact réel, bouton facturation) ·
`log/v12-audit-operator-list.log` (portées du compte) · `log/v12-audit-g3-vitest.log` ·
snapshots navigateur Settings (Général/Local, Connecteurs) et CRM du 10/11 à 10:26–10:27 ·
code lu : `voice/commands.ts`, `voice/tts-local.ts`, `os/VoiceOrb.tsx`, `erp/repository.ts`,
`api/voice/ask/route.ts`, `scripts/kelyos-tts-sidecar.py`, `session/operator-account.ts`.