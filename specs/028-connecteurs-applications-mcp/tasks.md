# Tasks — 059
- [x] T001 spec.md + registre
- [x] T002 catalogue fermé `src/lib/appconnectors/catalogue.ts`
- [x] T003 `GET /api/appconnectors` gouvernée (session + appconnector:read)
- [x] T004 `AppConnectorsSection` dans Réglages → Connecteurs
- [x] T005 tests catalogue (3 verts) + route gouvernée + UI (route live à vérifier post-lancement)
- [ ] T006 transport MCP (phase 2)


## Phase 2 — transport MCP + sonde réelle (fait, 2026-11-13)

- `src/lib/appconnectors/mcp-probe.ts` : sonde JSON-RPC `initialize` —
  HTTP (POST, Bearer optionnel, parsing JSON/SSE, timeout 5 s) et stdio
  (spawn déclaré serveur, handshake ligne, kill systématique).
- `catalogue.ts` : champs `probeUrl` + `credentialKey` ; sondes déclarées
  pour todoist, notion, github (GITHUB_TOKEN), context7 (CONTEXT7_API_KEY).
- `GET /api/appconnectors` : sondes parallèles bornées ; états honnêtes
  `integrated | connected | auth-required | unavailable | declared`.
- Preuves : 4 tests stdio réels (spawn node, timeout, spawn_failed).

## Phase 3 — configuration tenant + custom sécurisé (fait, 2026-11-13)

- `custom.ts` : validation stricte (https partout, http loopback seul, pas
  d'identifiants embarqués, jeton sans espace) ; chiffrement `encryptSecret` ;
  namespacing `appconnector.custom.<tenantId>.<id>` ; jeton jamais renvoyé.
- `POST /api/appconnectors/custom` : session + `settings:write`, zod borné.
- GET fusionne les connecteurs custom du tenant + sonde réelle.
- Reste honnête : pas de formulaire UI d'ajout, pas de suppression custom,
  stdio non sondé (commandes externes lourdes → `declared`).


## Compléments post-phase 3 (2026-11-13)

- Sondes stdio RÉELLES : `probeCommand`/`probeArgs` déclarés serveur pour
  playwright, brave (BRAVE_API_KEY injecté dans l'env enfant), filesystem
  (`{home}` → homedir, sonde initialize seule). `npx --no-install` : jamais
  de téléchargement pendant une sonde — absent = `unavailable` honnête.
  `npx`→`npx.cmd` sous Windows.
- UI : formulaire « + Ajouter un connecteur MCP personnalisé » dans
  Réglages → Connecteurs (nom/url/jeton → POST /api/appconnectors/custom,
  erreurs nommées, refresh de la liste).
- Ménage useOS : champs voice* morts supprimés (voiceEnabled, voiceMode,
  voiceDocked, voiceLayout + setters + persist) ; `voiceModels` renommé
  `brainModels` et **branché fonctionnellement** : `think()` passe
  `explicitModel` → routeBrain → /api/brain/ollama (liste fermée validée
  serveur). Settings : sélecteurs des 3 rôles (conversation/outils/code)
  dans le panneau Brain Ollama — le paramétrage modèles est désormais réel.
