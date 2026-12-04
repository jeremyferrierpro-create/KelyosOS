# Spec 066 — Routines & automatisations (Kelyos agit sans qu'on le lui demande)

> Statut : **PLANIFIÉE + IMPLÉMENTÉE le 16/11/2026** — P1–P3 livrés
> (migration 0042/0043, runner gouverné, routes /api/routines, voix,
> briefing at_launch prouvé live 6,4 s, UI RoutinesSection) ; reste T012
> (preuve scheduler au boot) + couverture FR-004 oralisation et FR-011
> proposition d'envoi (cf. analyze 04/12).
> Origine : question propriétaire « le coffre peut-il déclencher des
> actions ? » → réponse honnête : non, il faut un ordonnanceur.
> Références : specs/064 (coffre), specs/065 (agent poste), #09.

## Problème

Kelyos sait se souvenir (064) et agir (catalogue+#09) mais **rien ne
planifie ni ne déclenche** : pas de « lis mes mails à 7h », pas de
« au lancement, résume mon agenda ». Il manque la couche
**déclencheur → intention → exécution gouvernée → audit**.

## User stories

- **US1** En tant que Jérémy, je veux définir des routines (« tous les
  matins à 7h, lis mes mails et résume-les », « au lancement, donne
  l'agenda du jour ») exécutées automatiquement.
- **US2** En tant que Jérémy, je veux que chaque exécution de routine
  soit auditée et que toute écriture déclenchée reste soumise à #09.
- **US3** En tant qu'agence (multi-tenant futur), chaque routine
  appartient à un principal et n'agit que dans son périmètre.

## Exigences fonctionnelles (proposition — à clarifier)

- **FR-001** Table `voice_routines` : id, tenant_id, principal_id,
  label, trigger (`schedule` HH:MM | `at_launch` | `on_event`),
  intent (catalogue actions.ts), params JSON borné, enabled, dernier
  run, created_at.
- **FR-002** Déclencheurs v1 : `at_launch` (quand le shell OS monte) et
  `schedule` quotidien HH:MM (timer dans le process Next.js, fuseau
  local de l'utilisateur).
- **FR-003** Exécution : la routine appelle le MÊME chemin que la voix
  — intent `read` → exécution directe auditée ; intent `write` →
  **proposition #09**, jamais d'exécution silencieuse.
- **FR-004** Résultat : notification dans le centre de notifications +
  résumé parlé si la session vocale est active.
- **FR-005** API : `GET/POST/PATCH/DELETE /api/routines` — CRUD borné,
  scopes `voice:read`/`voice:write`, tenant+principal session.
- **FR-006** Voix : « crée une routine qui lit mes mails à 7h » →
  clarification #09 (params à confirmer) ; « liste mes routines ».
- **FR-007** Audit : chaque run écrit une ligne (routine, intent,
  résultat, horodatage) — table `voice_routine_runs`.
- **FR-008** Robustesse : une routine en échec est nommée (pas de
  retry infini), désactivable, et n'empêche jamais le lancement de
  Kelyos.

## Briefing de lancement (ajouté le 16/11/2026 — exigence utilisateur)

Au lancement de Kelyos, l'utilisateur doit être accueilli **par son
prénom** et recevoir un **briefing complet** :

- **FR-009** Accueil personnalisé : Kelyos salue l'utilisateur par son
  prénom (mémoire `user_name` / session), plus de persona
  « secrétaire de direction » — persona = **clone de l'utilisateur**.
- **FR-010** Résumé des 5 derniers mails lus et annoncés à voix haute.
- **FR-011** Analyse de l'état de l'agence (pipeline CRM, agenda du
  jour, finances) et proposition d'envoi de réponses mail — envoi
  réel uniquement après #09.
- **FR-012** Objectifs de la journée : Kelyos propose comment les
  atteindre (priorités issues des mails + pipeline + agenda).

Ce briefing est la **routine `at_launch` par défaut** du principal —
implémenté comme une composition de lectures gouvernées existantes
(mail.list/mail.read, crm.pipeline.summary, calendar.list) + synthèse
cerveau, jamais comme un chemin d'exécution parallèle.

## Hors périmètre v1

- Déclencheurs `on_event` complexes (webhook, mail reçu…) — phase 2.
- Routines multi-principaux / partagées agence — phase 2.
- Boucle événementielle (routine déclenchée par une autre routine).

## Critères d'acceptation

- SC-001 : routine `at_launch` exécutée au boot, preuve en audit.
- SC-002 : routine `schedule` 07:00 tirée à l'heure (test horloge
  injectée), mail.list lu, résumé en notification.
- SC-003 : routine write → proposition #09, refus = aucune écriture.
- SC-004 : isolation tenant — routine d'un principal invisible à un
  autre (prouvé en base).
- SC-005 : routine en échec → statut `failed` nommé + Kelyos démarre
  quand même.
