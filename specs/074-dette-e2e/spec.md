# 074 — Dette E2E : specs périmées et échecs classés

**Statut** : ADMISE le 20/11/2026 — après la clôture de specs/070
(T033/T035), la suite `playwright test` complète a révélé ~16 échecs.
Classification mesurée : **dette de specs** (testids/apps/onglets
renommés ou retirés depuis que les specs ont été écrites), **dette
d'environnement** (moteurs locaux down, semis manquant — corrigée
pour l'atelier démo), et quelques cas **à requalifier** (timeout à
froid,Assertions devenues trop strictes). Aucun de ces échecs ne
bloquait la feature 070, mais ils masquent les VRAIES régressions
futures : une suite rouge en permanence n'est plus un signal.

## Contexte mesuré (inventaire du 20/11, post-070)

Échecs observés sur deux passages complets de `playwright test`
(128 tests, workers 2–4, serveur dev :3777 + Neon + Ollama) :

| Spec | Symptôme mesuré | Cause probable |
|---|---|---|
| `dockcheck.spec.ts` | `[data-dock-space-wrap-gestion]` introuvable | Attribut renommé : le code rend `data-testid="dock-space-wrap-*"` |
| `lot23-catalogue-code` C2 | `data-dock-item='assistant'`/`'agents'` absents | Apps `assistant`/`agents` retirées (surface figée à 15) |
| `production-hub` voix | `voice-trigger`/`voice-orb`/`voice-input`/`voice-submit` absents | UI vocale remplacée : plus aucun de ces testids dans `src/` |
| `mail-navigation` ×3 | 9 onglets ≠ 6 attendus ; clic `mail` en timeout | Réglages passés à 9 onglets ; timeout probablement overlay 070 (corrigé) — à rejouer |
| `settings-pricing` P1 | `pricing-panel` absent | L'onglet `tarifaire` n'est pas cliqué (8→9 onglets) |
| `ux-startup-boot` | texte « Moteurs du catalogue » absent | Section renommée « Moteurs » (hint « catalogue complet + futurs ») |
| `atelier-schema` | `atelier-schema` absent après clic reverse | À requalifier : cold compile + introspection > 60 s ? |
| `p062-reception` R1 | `data-dock-item='dashboard'` invisible après reload | À requalifier : compile à froid probable |
| `planner-ollama` PL3 | mission FAILED « lanceur de tests local introuvable » | `test.run` confiné à l'atelier démo sans `node_modules` — refus nommmé honnête, regex de spec trop large |
| `lot18-operator-core` | `[data-dock-item='agents']` absent | App `agents` retirée ; le cockpit vit dans Dashboard |
| `cockpit-orchestrated` E10/E11/E13/E17 | clic dock intercepté par `briefing-overlay` | **Corrigé en 070** (overlay ne se re-présente plus) — à rejouer |
| `audit-explore` ×2 | timeouts 4–5 min | Specs d'exploration exhaustives — budgets à revoir ou découpage |
| `voice-debug` | micro `disabled` | `llama-server` injoignable (env) — spec à conditionner |
| `workspace-root` | 2×403 console (`/api/voice/status`) | Bruit pré-existant hors 070 ; la partie briefing (4 erreurs) est corrigée |

## Exigences

### Spec Kit

- **FR-001** Chaque spec E2E reprise DOIT refléter l'UI et les
  contrats RÉELS actuels (testids, onglets, apps du dock) — jamais
  l'inverse (aff Faible le code pour faire passer une spec).
- **FR-002** Les apps retirées (`assistant`, `agents`) ne doivent
  plus être attendues ; les remplaçantes documentées.
- **FR-003** Les sélecteurs renommés (`data-testid` vs
  `data-dock-*`) sont alignés sur le code.
- **FR-004** Les specs dépendantes d'un moteur local down
  (`voice-debug`, `planner-ollama` selon dispo) DOIVENT sauter
  nommément (`test.skip` motivé) plutôt qu'échouer — ou documenter
  le pré-requis.
- **FR-005** Aucun aff Faible : si un échec révèle un bug produit
  réel, il est corrigé dans le code ou consigné comme bug ouvert —
  pas masqué.

### AIDF / gouvernance

- **FR-006** Isolation tenant et scopes inchangés ; les specs
  continuent de provisionner des tenants éphémères supprimés en
  `afterAll`.
- **FR-007** Preuves : chaque spec corrigée rejouée verte (ou
  skip motivé) ; compte final consigné dans `tasks.md`.

## Succès

- **SC-001** `playwright test` ne conserve que des échecs
  **nommés et justifiés** (skip documenté ou bug ouvert tracé) —
  zéro échec « mystère ».
- **SC-002** Les specs voix/cockpit reflètent l'UI actuelle
  (orphe/contrôles `VoiceControls`, onglet Dashboard).
- **SC-003** `dockcheck`, `mail-navigation`, `settings-pricing`,
  `ux-startup-boot`, `lot23`, `production-hub` verts.

## Hors périmètre

- Refactor de la suite E2E (workers, parallélisme, découpage des
  audits longs) — mesuré mais non traité ici.
- specs/071/072/073 — chantiers propres.
