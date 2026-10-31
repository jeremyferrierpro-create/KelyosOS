# Checklist des exigences — feature 024 (P059 · G8 · la voix dit la vérité et pilote ARIA)

Contrôle de complétude **avant** plan, comme pour 014→023. Une ligne sans `[x]` est une raison de
ne pas ouvrir `/speckit.plan`.

## Spécification

- [x] Chaque exigence est **mesurable** (FR-001→FR-022, SC-001→SC-008) et renvoie à un test unitaire,
  à une assertion de preuve live ou à une preuve navigateur nommée.
- [x] Le terrain est **mesuré**, pas supposé : 2 fichiers / 377 lignes, **0** test vocal, `lang="en-US"`
  (L87), 5 voix anglophones (L31-43), troncature 600 sans annonce (L55), `onend`≡`onerror` (L61-62),
  `onError → idle` sans message (L52-54), `catch {}` vide (L106-110), 6 chaînes anglaises, **1** seul
  appel `sendChat` et **0** `openApp` (L68).
- [x] Le contrat réutilisé est **vérifié** : `POST`/`GET /api/cockpit/missions`, portées
  `mission:write`/`mission:read`, `createGovernedMission`/`readGovernedMission`, idempotence serveur
  `findByIdempotencyKey` (`operator.ts:24-49`).
- [x] L'entrée réelle est **mesurée** : la démo est refusée sur ce serveur (`403`), la connexion réelle
  répond → les preuves se font sur un **opérateur réel** (leçon P058).
- [x] Aucun `NEEDS CLARIFICATION` : les dix décisions (D1→D10) sont tranchées **par mesure** et écrites
  avant tout plan.
- [x] Le périmètre exclu est **écrit** : écoute continue/VAD/barge-in (024-C/G9), STT/TTS local, exécution
  ou approbation par la voix, historique vocal, deep-link.

## Architecture

- [x] Cinq étages respectés : interpréteur **PUR** (`src/lib/voice/` ou `voiceCommands`) → action de store
  **mince** → **route existante** → client **existant** → vue **additive** dans l'orbe.
- [x] **Aucune** `AppId`, **aucune** fenêtre, **aucun** thème, **aucune** table, **aucune** migration,
  **aucun** groupe de route, **aucune** portée nouveaux (D10).
- [x] L'interpréteur n'importe ni React, ni store, ni DOM, ni `fetch`, ni `node:crypto` (NFR-001) : il
  tourne en Node seul et **le même module** sert la voix, la commande écrite et le script live.
- [x] La création de mission **crée** et n'**exécute** pas (D3) : aucune mission ne peut entrer en
  `running` par la voix ; aucune approbation n'est demandée.
- [x] L'idempotence est **dérivée du contenu** (D4), pas d'un identifiant aléatoire : un rejeu ne
  duplique pas, et la limite (reformuler) est **dite**.
- [x] La preuve navigateur **assume** son artifice : faux `SpeechRecognition` injecté (`addInitScript`)
  pour exercer le parcours applicatif réel, capture micro déclarée **NON EXÉCUTÉE**.

## Gouvernance

- [x] Admission `P059` dans `specs/REGISTRE.md` **avant** ce plan (FR-004), statut honnête « Admise ·
  Spécifié », plan non ouvert.
- [x] **Aucun** statut de moteur relevé : `#10` reste `IMPLEMENTED` / `NOT_PROVEN` (D9) ; seules les
  preuves citées qui deviendraient **fausses** sont corrigées.
- [x] Les refus serveur sont rendus **verbatim** avec leur code (FR-021) : 403 démo désactivée, 401
  session requise, 403 portée manquante. L'orbe n'élargit aucune session.
- [x] **Aucune conservation** de matière vocale (D6, FR-018) : ni audio, ni transcription, ni historique.
- [x] Isolation multi-tenant : le tenant vient de la session serveur ; une mission d'un autre tenant est
  « introuvable » (SC-003).
- [x] Aucun commit/push sans demande explicite.

## Porte

- [x] `tsc --noEmit` EXIT 0 exigé.
- [x] Suite complète verte exigée, socle **2001** tests **non régressé**.
- [x] `eslint --max-warnings=0` sur les fichiers livrés exigé.
- [x] `evidence.test.ts` (I1/I2/I3a/I3b) et `scripts/audit-catalogue-evidence.ts` restent à
  **0 violation** : les preuves corrigées doivent rester **exactes** (chemins réels).
- [x] Preuve live **exigée** (script contre Neon réel) **et** preuve navigateur **exigée** (orbe réelle,
  opérateur réel, mission recoupée par un appel API indépendant).

## Notes

- Les cases ci-dessus qualifient la **qualité des exigences**, pas l'avancement de l'implémentation.
- Toute case non cochée après revue bloque `/speckit.plan`.
- La mention « écoute continue / barge-in / local » est renvoyée à **024-C** (G9) : cette unité ne la
  promet pas.
