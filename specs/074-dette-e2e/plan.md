# Plan — specs/074-dette-e2e

## Contexte mesuré

La suite Playwright complète rapportait ~16–43 échecs. L'inventaire les a classés
en quatre familles : specs périmées (sélecteurs/apps retirés), bugs réels révélés,
environnement/fixtures, et sondes manuelles non-gates. Ce plan borne la remédiation.

## Décisions

| # | Décision | Mesure |
|---|----------|--------|
| D1 | Le calque E2E `dock-e2e-apps` est un **portail React sur `<body>`** | Ses ancêtres portent un `transform` (framer-motion + `-translate-y-1/2`) : `position:fixed` y était relatif au dock, pas au viewport — `right:8` retombait à gauche. Boutons réduits à 28 px pour tenir dans 720 px de haut. |
| D2 | Le calque invisible vit à `right:8; top:40`, hors dock et hors portal dev Next (bas-gauche) | `elementFromPoint` vérifié par sonde : les 15 `data-dock-item` reçivent leurs clics. |
| D3 | `assistant`/`agents` retirés (commit 0dfcdb1, feature 069) → specs mises à jour sur la surface réelle des 15 apps | `ecran-*-surface.test.ts` est la garde canonique. |
| D4 | `lot18-operator-core` **skippé honnêtement** (`describe.skip` + raison) : la fenêtre cockpit « Give the team a mission » n'existe plus ; le kernel reste prouvé par `cockpit-orchestrated.spec.ts` (API) | Pas de réécriture sur une surface amoindrie. |
| D5 | Specs `audit-*`/`voice-debug` = sondes manuelles → `testIgnore` dans `playwright.config.ts`, exécutables explicitement | Ce ne sont pas des portes. |
| D6 | `atelier-schema` : le catalogue (74 tables) dépasse `MAX_TABLES`=60 → la voie refuse la relecture non filtrée **par nom** ; le test assert ce refus puis rejoue sur des sous-ensembles mesurés (`crm_*` → `FK_TARGET_NOT_IDENTITY`, `artifacts+kernel_*+projects+missions` → DDL) | Garde produit, pas un bug. |
| D7 | `planner-ollama` PL3 : `KNOWN_REGISTRY` figé à 10 outils → dérivé de `buildAdmissibleTools()` (la même vérité que la route) | `mail.*`/`crm.*` sont entrés dans le registre depuis la rédaction. |
| D8 | `VoicePanel` : `/api/voice/status` (poll 5 s) et le greeting ne sont appelés que si `voice:read`/`voice:write` sont dans les scopes — fini les 403 en boucle sur sessions sans portée voix | Cause des erreurs console de `workspace-root`. |
| D9 | Timeouts dédiés là où la mesure l'exige (budget 30 s global trop juste) : settings-pricing 90 s, lot23-C1 120 s/attentes 60 s | Mesuré : pricing ~23 s à froid ; catalogue runtime >20 s sous 4 workers. |

## Classification finale des échecs

| Spec | Cause racine | Verdict |
|------|--------------|---------|
| `dockcheck` | calque E2E transformé/non portal | bug d'infra de test → corrigé (D1/D2) |
| `mail-navigation` (3) | idem + compteurs onglets 6→9, groupes 4→6 | spec périmée + infra → corrigé |
| `lot23` C1/C2 | `assistant`/`agents` retirés ; catalogue froid | spec périmée + timeout → corrigé |
| `production-hub` voix | `voice-trigger`/`voice-orb`/`voice-outcome` inexistants | spec périmée → réécrit sur saisie écrite + `data-win-app` |
| `settings-pricing` P1 | budget 30 s sous parallélisme | timeout → corrigé (D9) |
| `ux-startup-boot` | textes « Integrity Engine »/« for Spotlight » disparus | spec périmée → corrigé |
| `atelier-schema` | catalogue > MAX_TABLES → refus nommé | garde produit → test migré (D6) |
| `workspace-root` | 403 `/api/voice/status` en boucle | bug réel (bruit console) → corrigé (D8) |
| `briefing` | avantAll 30 s + overlay après composition dégradée sous charge | timeout/setup → corrigé en 070 ; échec parallèle = mode dégradé honnête |
| `lot18-operator-core` | surface cockpit supprimée | obsolète → skip documenté (D4) |
| `planner-ollama` PL3 | registre outillage enrichi | spec périmée → corrigé (D7) |
| `audit-*`, `voice-debug` | sondes manuelles | non-gates → exclus (D5) |

## Portes

- `tsc --noEmit` sur les fichiers touchés (`Dock.tsx`, `VoicePanel.tsx`).
- `vitest run src/components/os` (DockSpaces) + tests briefing.
- Playwright : rejeu du sous-ensemble corrigé ; suite complète en suivi.
- `next build` non requis (pas de changement de route/API) — à jouer si VoicePanel/Dock impactent le build client (ils sont dans le bundle : build de contrôle recommandé).
