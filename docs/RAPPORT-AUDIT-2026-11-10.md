# Rapport — audit profond Kelyos (état des lieux réel)

Date : 10/11/2026. Méthode : code lu, portes rejouées, navigateur observé quand pertinent. Aucune écriture hors docs.

## 1. Verdict

**Kelyos n'est pas « rien de fonctionnel ». Il est « presque tout prouvé en socle, presque rien utilisable en vécu ».**

- Socle : 27 moteurs `PROVEN/PROVEN-LIVE`, 4 `IMPLEMENTED` (`mail-integrations`, `api-integration-gateway`, `services-pricing`, `pipeline-suivi-echeances`), TypeScript 0 erreur, ~3 828 tests verts, 89 routes API, 16 apps au dock.
- Vécu : session requise partout (sans connexion = 401 partout = écrans vides), compte principal sans `settings:*` ni `connector:read` (Settings rouge), cerveau agents sans Ollama (Brain Local = WebLLM navigateur, pas vos modèles), voix = grammaire fermée + orbe à la demande (pas d'omniprésence, pas de dialogue Q/R qui agit), NeuTTS cloné mais non installé/lancé, chaîne client→facture→livraison non fermée (`dev-delivery` 4 items manquants).

Vos 5 plaintes sont toutes fondées au sens vécu, même quand le code est sain. Détail ci-dessous.

## 2. Paramétrage rouge → refus de portées, pas pannes

- Settings exige `settings:read`/`settings:write`, Connecteurs exige `connector:read`. Votre compte ne les porte pas → refus rouges légitimes (gouvernance qui marche), mais compte jamais complété.
- Correctif : `operator-account.ts --grant settings:read,settings:write,connector:read` (écrit en base — accord requis, non exécuté ici).

## 3. Modèles Ollama « impossibles à installer » → confusion Brain vs Voix

- `ollama list` : 4 modèles présents (gemma4:e2b 4,6 Go, qwen3:4b 2,5 Go, qwen2.5-coder:3b 1,9 Go, qwen3:1.7b 1,4 Go). Détectés, listés dans Settings → Voix (Conversation/Tools/Code), câblés sur `/api/voice/ask`.
- Mais le **cerveau des agents** (Brain : Simulated/Local/API key) : « Local » = WebLLM navigateur (Llama/Qwen à télécharger, WebGPU `f16` refusé ici → échec). **Il n'existe aucun mode « Brain = Ollama »**. Vos modèles servent la voix, pas les agents. C'est l'écart réel.

## 4. Voix : pas omniprésente, pas conversationnelle qui agit

- Réel : orbe docké/overlay à la demande, grammaire fermée 9 intentions (`mission.create, app.open, mail.read/reply/triage/agenda, mission.execute refusé, help, unknown`), exécution refusée par conception, Q/R Ollama sans outils ni envoi, TTS navigateur (robotique) tant que le sidecar est éteint.
- `openApp` encore appelé 4× dans l'orbe, `setOpen(false)` 5× : la voix déplace encore des fenêtres.
- NeuTTS : `docs/neutts/` = clone source, sidecar `scripts/kelyos-tts-sidecar.py` prêt (port 8765), client `tts-local.ts` avec repli assumé. Non installé (`ModuleNotFoundError`), non lancé (connexion refusée). Voix humaine = 1 install + 1 lancement.

## 5. Interconnexion : câblée en base, vide en données, non fermée en chaîne

- CRM↔ERP : `innerJoin crmContacts`, `contactId` partagé, bouton « Ouvrir la facturation pour X », normaliseurs partagés. **Ça existe.**
- Mais : 0 affaire, 0 mission, 0 artefact → rien à faire circuler. Et `dev-delivery` (brief→CDC→maquette→devis→facture→livraison) a 4 items manquants ; hub Production 042 = lecture agrégée, pas parcours de bout en bout.

## 6. Parcours Jarvis : le pont n'existe pas

- Micro → grammaire fermée (pas de compréhension libre). Questions → absentes (Q/R répond, ne collecte pas). Actions → missions gouvernées + approbation #09 par pas (existent, mais non reliées à la voix). Demande avant action → existe côté missions, pas côté voix.
- Manquant : routeur LLM→outils fermés + boucle de questions + déclenchement d'approbation depuis la voix. Les deux moitiés existent, le pont est à écrire (spec à ouvrir).

## 7. Correctifs proposés (non exécutés, accord requis)

1. Portées du compte (base) : grant `settings:read,settings:write,connector:read`.
2. Brain Ollama : spec « cerveau des agents sur Ollama » (vos 4 modèles déjà là).
3. Voix NeuTTS : `pip install neutts` + lancer sidecar (acte local, pas de base).
4. Voix omniprésente : spec orbe ambiant + routeur intentions + boucle questions + approbation.
5. Chaîne 042 : finir hub + données réelles dans le pipeline.
6. Hygiène : 3 gardes rouges (étendre additivement), registres en retard (12 apps écrites / 16 réelles, 78 voies / 87), 793 fichiers non commités.

## Preuves

- `docs/AUDIT-ETAT-DES-LIEUX-2026-11-10.md` (163 lignes), `docs/AUDIT-PROFOND-POINT-PAR-POINT-2026-11-10.md` (154 lignes), logs `v12/v13`, captures CRM/Settings.
- Portes : tsc 0, 138–154 tests ciblés verts selon périmètre.
