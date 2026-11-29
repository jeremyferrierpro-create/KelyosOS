# 072 — Catalogue d'actions exécutables & couverture du dock à la voix

**Statut** : ADMISE le 20/11/2026 — retour test propriétaire : « Kelyos
doit utiliser les applications du dock pour exécuter des actions ;
vérifions ensemble le catalogue d'actions exécutables et le catalogue
d'applications ».

## Contexte mesuré (audit du 20/11)

- Registre `src/lib/apps/actions.ts` — **20 actions** déclarées :
  calendar (2), mail (3), crm (3), erp (2), production/dev (8),
  notifications (1), system.status (1). Chaque action porte
  `read` (auto sous scope `*:read` + audit) ou `write` (#09).
- Catalogue vocal `catalog-voice.ts` — dérive `APP_ACTIONS` +
  intents transverses (mémoire, recherche, app.open/close,
  os.*, consent.resolve, atelier.*) — **fermé** par construction.
- Apps du dock (`src/lib/apps`) : dashboard, workspaces, crm, erp,
  code, terminal, files, notes, calendar, settings, diagrammes,
  maquettes, mail, production/atelier, dev — **15 apps**.
- **Écarts mesurés** : notes, files, code, terminal, workspaces,
  diagrammes, maquettes n'ont **aucune ou quasi aucune action
  vocale** — « note ça », « montre mes fichiers », « crée un
  diagramme » ne sont pas exécutables aujourd'hui.
- `atelier.*` (5 intents, specs/069 T045) existe en dur dans
  `catalog-voice.ts` — **hors** `APP_ACTIONS` : deux sources à
  réconcilier.
- Bug constaté en test : `atelier.step.run` sur « coab » a renvoyé
  « Plusieurs projets correspondent » puis la voix a enchaîné sur
  des réponses d'approbation déconnectées — la résolution
  d'ambiguïté projet n'est pas conversationnelle.
- Les erreurs 400 `/api/atelier/voice/apply` dans les logs montrent
  des apply rejetés sans que l'utilisateur comprenne pourquoi.

## Exigences

- **FR-001 — Audit canonique des deux catalogues** : produire un
  document de référence unique listant (a) chaque app du dock avec
  son id stable, son libellé, sa fenêtre, ses routes API ; (b)
  chaque action exécutable avec app, accès (`read`/`write`),
  route, paramètres, statut (#09 ou non). L'audit est **généré
  depuis le code** (script de lecture), pas écrit à la main —
  il ne peut pas dériver.
- **FR-002 — Couverture minimale par app** : chaque app du dock DOIT
  avoir au moins une intention vocale `read` couvrant sa requête
  principale (« montre X », « où en est X »). Les apps sans route
  API ne peuvent pas recevoir d'action — l'écart est alors
  documenté comme `NOT_APPLICABLE` motivé, jamais ignoré.
- **FR-003 — Actions write gouvernées** : toute action à effet de
  bord passe par #09 (proposition → consentement → apply à usage
  unique). Aucune action write n'entre dans le catalogue sans
  passer par la chaîne existante — pas de contournement.
- **FR-004 — Unification des sources** : `APP_ACTIONS` devient la
  source unique des actions par app ; `atelier.*` est migré dedans
  (ou référencé par lui) — un seul endroit à maintenir, un test
  de garde interdit la dérive (le mécanisme existe déjà pour
  `catalog-voice`).
- **FR-005 — Résolution d'ambiguïté conversationnelle** : quand un
  paramètre matche plusieurs entités (« coab » → coab, coab2), le
  système pose une question de clarification bornée listant les
  choix RÉELS (noms exacts) — jamais d'échec sec ni d'exécution
  sur le mauvais candidat. La réponse « coab2 » ou « le premier »
  résout le tour.
- **FR-006 — Feedback d'exécution honnête** : chaque action
  vocale rend un accusé clair — succès (ce qui a été fait), refus
  (#09 denied), échec (raison nommée : route down, scope
  manquant, paramètre invalide). Un 400 apply est expliqué à
  l'oral, pas juste loggé.
- **FR-007 — Catalogue consultable** : l'utilisateur peut demander
  « que sais-tu faire ? » / « quelles actions as-tu sur le CRM ? »
  → réponse générée **depuis le catalogue réel**, jamais inventée.
- **FR-008 — Priorités d'implémentation** : les apps sans action
  sont comblées par ordre d'usage métier : notes, files, code,
  terminal, workspaces, diagrammes, maquettes — chacune avec au
  moins `read` + les `write` à fort signal (créer une note, écrire
  un fichier — sous #09).

## Critères d'acceptation (SC)

- **SC-001** : l'audit généré liste 15 apps × actions avec zéro
  écart non justifié entre code et document (mesuré par script).
- **SC-002** : « montre mes notes » / « liste mes fichiers » →
  réponse réelle depuis l'app correspondante (mesuré live).
- **SC-003** : une action write → proposition #09 → « oui » →
  exécution ; « non » → rien ne s'écrit (mesuré sur notes/files).
- **SC-004** : paramètre ambigu → question de clarification avec
  choix réels → résolution correcte (mesuré sur le cas « coab »).
- **SC-005** : « que peux-tu faire sur l'ERP ? » → réponse alignée
  sur le catalogue (mesuré, zéro action fantôme).
- **SC-006** : test de garde vert : toute action du catalogue a
  une route existante et des paramètres cohérents ; toute app a
  au moins une action ou un `NOT_APPLICABLE` motivé.

## Hors périmètre (reporté)

- Nouvelles apps du dock — la spec couvre les 15 existantes.
- Connecteurs MCP externes (`mcp.connector.call` reste `declared`).
- Personnalisation des actions par utilisateur — catalogue unique
  par tenant.
- Automatisation de workflows multi-actions (« fais A puis B ») —
  le chaînage relève de 071/073.
