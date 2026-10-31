# Plan d'implémentation : 024 · P059 · G8 — la voix dit la vérité et pilote ARIA

**Branche** : aucune (dépôt local, pas de branche créée par Spec Kit) · **Date** : 2026-10-29 · **Spec** : `specs/024-voix-verite-pilotage/spec.md`

**Entrée** : spécification 024 (22 FR, 8 SC, D1–D10), registre `specs/REGISTRE.md` (P059 admise),
audit `docs/kelyos-transformation/AUDIT-SYSTEME-VOCAL.md` (jalons 024-A et 024-B).

## Résumé

Faire de la voix une **commande** au lieu d'un canal de chat : une grammaire française **fermée et pure**
transforme une phrase en intention (`mission.create`, `app.open`, `help`, refus explicites), une action de
store **mince** réemploie les contrats gouvernés **existants** (`POST`/`GET /api/cockpit/missions`,
`mission:write`/`mission:read`, idempotence serveur), et l'orbe devient **honnête** : français, erreurs
visibles et distinctes, troncature annoncée, voix non française déclarée, simulation étiquetée, aucune
conservation audio.

Aucune migration, aucune table, aucun groupe de route, aucune portée, aucune `AppId`, aucun statut de
moteur relevé. L'écoute continue / barge-in / local reste **024-C** (G9).

## Contexte technique

- **Langage** : TypeScript strict, React 19 / Next 16 (App Router), Zustand 5.
- **Dépendances** : aucune ajoutée — la voix reste la **Web Speech API** du navigateur.
- **Stockage** : PostgreSQL existant ; coller `kernel_missions` / `kernel_mission_events` via les routes
  existantes. **Aucune migration.**
- **Tests** : Vitest (interpréteur pur, enveloppe vocale avec faux `window`, action de store avec client
  mocké), Playwright (orbe réelle avec faux `SpeechRecognition` injecté), script `verify-voice-live.ts`
  (handlers de route importés + Neon réel + cookies réels).
- **Contraintes** : additif ; tenant issu de la session serveur ; refus serveur verbatim ; français à
  l'écran et dans les commentaires ; `npm`/`npx` indisponibles → `node node_modules/...` ; aucun commit/push.

## Contrôle de constitution

| Exigence | Application |
|---|---|
| VII — preuve avant affirmation | chaque affirmation de la spec porte une mesure (fichier:ligne) ; §8 de la spec liste les preuves exigées, toutes exécutées ou déclarées non exécutées |
| Isolation tenant par construction | la voix ne transporte aucun tenant ; `POST`/`GET` bornent depuis le cookie de session ; mission d'autrui = `introuvable` |
| Additif | un interpréteur neuf, une action de store, des libellés et zones dans l'orbe existante |
| Pas de relance / pas d'exécution implicite | `mission.execute` est **refusé** ; aucune approbation demandée ; aucune mission ne passe `running` |
| Catalogue non maquillé | D9 : `#10` reste `IMPLEMENTED`/`NOT_PROVEN` ; seules les preuves devenues **fausses** sont corrigées |
| Pas de commit/push sans demande | respecté |

**Verdict** : aucune violation à justifier.

## Structure (fichiers touchés)

```text
src/lib/voice/
├── commands.ts               # PUR : normalisation, grammaire fermée, alias d'applications,
│                             #       clé d'idempotence, libellés d'état, aide
└── commands.test.ts          # corpus français, refus, déterminisme, clé stable
src/lib/voice.ts              # enveloppe navigateur : fr-FR, voix FR prioritaire, troncature annoncée,
                              #   issues distinctes (start/end/error), motifs d'erreur traduits
src/lib/voice.speech.test.ts  # faux window : langue, priorité, troncature, error ≠ end, 5 motifs
src/lib/types.ts              # ChatMessage += engine? (étiquette de simulation, additive)
src/store/useKelyos.ts        # sendChat marque `engine: "sim"` ; runVoiceCommand (create → read)
src/store/useKelyos.voice.test.ts  # ordre create→read, UUID, refus verbatim, app.open sans cible
src/components/os/VoiceOrb.tsx     # orbe française : erreurs role=alert, état role=status, commande écrite,
                                   #   mention de confidentialité, résultat (id + état), simulation étiquetée
src/components/os/MenuBar.tsx      # repère stable data-testid="voice-mode-button" (aucun libellé dépendant)
src/lib/catalogue/engines.ts       # preuves citées de #10 corrigées (statut INCHANGÉ)
scripts/verify-voice-live.ts       # preuve live : create → read, rejeu idempotent, isolation, résidu 0
e2e/voice-pilotage.spec.ts         # parcours navigateur (opérateur réel, reconnaissance injectée)
```

## Décisions d'implémentation (D1–D10, rendues exécutables)

1. **D1 — grammaire déterministe.** `parseVoiceCommand(text)` : normalise (minuscules, accents retirés,
   ponctuation finale, espaces compactés), applique des règles **ordonnées** (aide → refus d'exécution →
   création → ouverture → inconnu). Aucune heuristique probabiliste, aucun réseau.
2. **D2 — réemploi strict.** La création passe par `createGovernedMission(request, key)` puis
   `readGovernedMission(id)`. Aucun `fetch` direct dans l'orbe, aucune route nouvelle.
3. **D3 — créer ≠ exécuter.** L'intention `mission.execute` (verbes *lance / exécute / démarre / relance /
   approuve / valide*) rend un **refus** : aucune mission, aucun outil, aucune approbation.
4. **D4 — idempotence par contenu.** `voiceIdempotencyKey(command)` = FNV-1a 64 bits sur
   `kind|normalize(request)` → `voix-<hex16>`. Le serveur arbitre (`findByIdempotencyKey`) : rejeu ⇒ même
   mission. Limite écrite : reformuler pour créer une seconde mission identique.
5. **D5 — `fr-FR` et franchise.** `VOICE_LANGUAGE = "fr-FR"` exporté ; `chooseVoice` privilégie une liste
   française puis `lang` commençant par `fr` ; `describeSpeechVoice()` rend `{name, lang, french}` et
   l'orbe **affiche** `french: false` au lieu de le taire.
6. **D6 — rien n'est conservé.** Aucun `localStorage`, aucune base, aucun journal de transcription ; la
   fermeture arrête `listen` et `stopSpeaking` (déjà en place, conservé et vérifié).
7. **D7 — erreurs = faits.** `speak` distingue `onStart` / `onEnd` / `onError` / `onTruncate` ;
   `stopSpeaking()` marque l'énoncé annulé pour ne pas le faire passer pour terminé. `recognitionFailure()`
   traduit 8 codes (`unsupported`, `not-allowed`, `no-speech`, `audio-capture`, `network`, `aborted`,
   `language-not-supported`, `start-failed`) avec `fatal` explicite.
8. **D8 — simulation étiquetée.** `sendChat` marque la réponse `engine: "sim"` **à la source** (`llm === null`)
   ; l'orbe préfixe l'oral et affiche un badge. Aucune heuristique d'écran.
9. **D9 — catalogue honnête.** `#10` : `implementationStatus`/`validationStatus` **inchangés** ; les trois
   preuves citées sont réécrites pour rester vraies (langue FR, pilotage mesuré, tests existants).
10. **D10 — aucune surface nouvelle.** Pas d'`AppId`, pas de fenêtre, pas de thème, pas de table, pas de
    portée, pas de groupe de route.

## Ordre d'exécution

1. Interpréteur pur + tests (aucune I/O) → fondation vérifiable seule.
2. Enveloppe `voice.ts` + tests `window` → langue, troncature, erreurs.
3. Action de store `runVoiceCommand` + tests (client mocké, ordre des appels, refus).
4. Orbe française (UI, alertes, commande écrite, résultat) + repère de test dans la barre de menus.
5. Preuve live `verify-voice-live.ts` → correction de tout écart réel.
6. Preuve navigateur `e2e/voice-pilotage.spec.ts` (opérateur réel + reconnaissance injectée).
7. Portes : `tsc`, vitest ciblé puis complet, eslint, `audit-catalogue-evidence`, `evidence.test.ts`.
8. Registre : § P059 (statut, preuves mesurées, limites, défauts trouvés), tâches cochées.

## Preuves attendues (détail en spec § 8)

| Porte | Commande | Critère |
|---|---|---|
| Types | `node node_modules/typescript/bin/tsc --noEmit -p tsconfig.json` | EXIT 0 |
| Unitaires ciblés | `node node_modules/vitest/vitest.mjs run src/lib/voice src/store/useKelyos.voice.test.ts` | verts |
| Suite complète | `node node_modules/vitest/vitest.mjs run` | socle **2001** non régressé |
| Lint | `node node_modules/eslint/bin/eslint.js <fichiers livrés>` | 0 erreur |
| Invariant catalogue | `node node_modules/vitest/vitest.mjs run src/lib/catalogue` + `node node_modules/tsx/dist/cli.mjs scripts/audit-catalogue-evidence.ts` | 0 violation |
| Live | `node node_modules/tsx/dist/cli.mjs scripts/verify-voice-live.ts` | 100 % OK, résidu 0 |
| Navigateur | `node node_modules/@playwright/test/cli.js test e2e/voice-pilotage.spec.ts` | V1–V4 verts |

**NON EXÉCUTÉ, et déclaré comme tel** : capture micro réelle, service de reconnaissance du navigateur,
acoustique, marche sur un appareil mobile. Aucune de ces preuves n'est revendiquée.
