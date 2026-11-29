# 070 — Briefing & débriefing vocaux de direction

**Statut** : ADMISE le 20/11/2026 — retour test propriétaire : « le
briefing se déclenche à chaque démarrage au lieu du premier de la
journée ; Kelyos récite des souvenirs hors sujet et semble halluciner ;
le briefing doit être un vrai point de direction comme un chef
d'entreprise le matin, avec fenêtre dédiée et export PDF ».

## Clarifications

### Session 2026-11-20

- Q: Sous quelle forme le briefing doit-il s'afficher dans sa fenêtre dédiée ? → A: Overlay transitoire — fenêtre dédiée hors dock, ré-ouvrable via une icône/orbe ; pas de nouvelle app.
- Q: Quand le débriefing de fin de journée doit-il se déclencher automatiquement ? → A: Après heure de coupure — premier lancement après une heure configurable (proposition : 18 h), ou sur demande.
- Q: Faut-il pouvoir consulter les briefings des jours précédents ? → A: Oui — historique persisté par jour, ré-ouvrable.
- Q: Quelles sources « mails » le briefing doit-il couvrir ? → A: Boîte mail connectée + notifications internes Kelyos (approbations #09, routines, alertes).

## Contexte mesuré (audit du 20/11)

- `VoicePanel.tsx:1496-1508` — `greetedRef` déclenche
  `GET /api/voice/briefing` **une fois par montage du composant**, donc
  à chaque lancement de Kelyos. Aucun flag « jour » côté client.
- `src/app/api/voice/briefing/route.ts` +
  `composeBriefingText` (`src/lib/routines/runner.ts:77-123`) — la route
  ne déduplique **rien** : chaque appel re-synthétise. Et la composition
  n'interroge que **3 sources** : `mail.list` (5 mails),
  `crm.pipeline.summary`, `calendar.list`. Ni atelier, ni ERP, ni
  notifications, ni mémoire métier.
- Le briefing est un **prompt unique** vers `/api/brain/ollama` (rôle
  `converse`, ~3900 car.) : sections vides ou en erreur sont marquées
  « AUCUNE DONNÉE », mais le modèle comble encore les trous — d'où les
  « souvenirs » récités et les hallucinations constatées.
- `speakLocal` énonce le texte sans fenêtre dédiée : le briefing n'est
  **jamais affiché** de façon persistante — impossible de le relire.
- Aucun export PDF du briefing n'existe (`pdf.ts` de l'atelier est
  réutilisable comme gabarit).
- `POST /api/voice/brief` (spec 060) existe pour un brief **à la
  demande** — il doit rester disponible sans doublonner le briefing
  du matin.
- La routine `briefing.daily` (specs/066) compose le même texte pour
  notification — les deux chemins doivent partager le même moteur.

## Exigences

- **FR-001 — Moteur de briefing** : un module dédié (hors
  `runner.ts`) qui agrège **100 % des sources pertinentes** avant
  synthèse : boîte mail connectée (non lus + importants) **et**
  notifications internes (approbations #09, routines, alertes),
  agenda du jour, pipeline CRM, finances ERP, avancement atelier.
  Chaque source est lue via les routes gouvernées existantes
  (session mintée, scopes, isolation tenant — jamais de SQL direct
  depuis la voix).
- **FR-002 — Moteur de débriefing** : pendant de fin de journée —
  bilan de la journée (mails traités, actions #09 décidées, missions
  accomplies, atelier, points à reporter au lendemain). Déclenché au
  **premier lancement après une heure de coupure configurable**
  (proposition : 18 h, réglable dans Paramètres) **ou** à la demande
  (« Kelyos, fais le débriefing »).
- **FR-003 — Déclenchement honnête** : le briefing matinal part au
  **premier démarrage de la journée** (flag persisté par tenant +
  principal + date, pas par montage de composant) **et** reste
  redemandable à la voix (« refais le briefing », « briefing du
  jour ») sans doublon intempestif — la dédup porte sur le
  déclenchement automatique, jamais sur la demande explicite.
- **FR-004 — Fenêtre overlay dédiée** : le briefing s'affiche dans
  une **fenêtre overlay** (hors dock, au-dessus du bureau), mise en
  page professionnelle : sections mails / agenda / agence / atelier /
  priorités. Elle **reste consultable après l'énonciation** et se
  **ré-ouvre** depuis une icône/orbe dédiée — pas de nouvelle app
  dock. L'énonciation vocale et l'affichage sont deux sorties du
  même artefact.
- **FR-005 — Export PDF** : le briefing (et le débriefing) exportable
  en PDF A4 via le gabarit `pdf.ts` existant — téléchargement à la
  demande depuis la fenêtre.
- **FR-006 — Anti-hallucination structurelle** : le modèle ne reçoit
  que des **faits sourcés** (chaque section = donnée réelle ou
  mention explicite « aucune donnée ») ; les souvenirs/mémoire
  #05/#68 ne sont injectés que s'ils portent sur la journée ou la
  demande — jamais de récitation de souvenirs au briefing. Une
  section en erreur est dite comme telle, jamais comblée.
- **FR-007 — Synthèse par sections** : la génération se fait en
  **plusieurs appels bornés** (une synthèse par famille de sources,
  puis assemblage), pas un seul prompt fourre-tout — chaque appel a
  un budget de contexte maîtrisé. Le texte final est validé (bornes,
  absence de markdown, secret-scan) avant énonciation.
- **FR-008 — Traçabilité & historique** : chaque briefing/débriefing
  produit est **persisté** (date, type, sources interrogées,
  erreurs, modèle, texte) — **historique consultable par jour**
  depuis la fenêtre overlay ; le débriefing alimente la mémoire
  #68 comme fait `source:"action"`.
- **FR-009 — Honnêteté dégradée** : une source indisponible
  (Speaches/LLM/ERP down) est nommée dans le briefing (« l'ERP est
  injoignable »), jamais silencieusement omise.

## Critères d'acceptation (SC)

- **SC-001** : premier lancement du jour → briefing énoncé **une
  fois** ; second lancement le même jour → aucun briefing automatique
  (mesuré sur flag persisté).
- **SC-002** : « refais le briefing » à la voix → nouveau briefing
  complet, dédup contournée par la demande explicite (mesuré).
- **SC-003** : le briefing cite des faits **traçables** : chaque
  élément énoncé correspond à une donnée réelle d'une source listée —
  zéro souvenir hors sujet (mesuré sur 3 lancements).
- **SC-004** : la fenêtre briefing affiche les sections et reste
  consultable après la fin de l'énonciation ; export PDF produit un
  fichier A4 valide (mesuré sur fichier).
- **SC-005** : le débriefing liste les faits de la journée réels
  (approbations #09, missions, atelier) — mesuré sur journée de test.
- **SC-006** : une source coupée → le briefing la nomme au lieu de
  l'inventer (mesuré en coupant une route).
- **SC-007** : la routine `briefing.daily` et la voix partagent le
  même moteur — même texte source, deux sorties (notification + voix).

## Hors périmètre (reporté)

- Briefing multilingue / voix clonée — la voix choisie s'applique,
  la langue reste le français.
- Briefing planifié à heure fixe (ex. 8 h pile) sans lancement — la
  routine `schedule` existante couvre déjà ce cas.
- Débriefing vocal proactif en fin de journée **sans** lancement —
  non fiable sans présence ; déclenchement = lancement ou demande.
- Scoring/priorisation par ML — v1 = règles + synthèse LLM.
