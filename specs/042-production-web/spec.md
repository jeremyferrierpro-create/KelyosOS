# Feature Specification: Production web — hub CRM/ERP/agenda/mail (042)

**Feature Branch**: aucune création de branche autorisée
**Created**: 2026-11-10
**Status**: Admise (P066, C-121) — cadrage écrit, À spécifier au sens plan/tâches
**Input**: Le hub orchestre brief → CDC → maquettes → prix → devis → acompte → livraison
en consommant 100% des apps existantes (CRM, ERP, agenda natif, Mail Gmail + outbox),
sans les réécrire et sans table nouvelle tant que le besoin n'est pas nommé.

## User Scenarios & Testing

### User Story 1 — Piloter une affaire de bout en bout (P1)
Depuis Production web, l'utilisateur voit pour un deal : fiche CRM, devis ERP,
rendez-vous agenda, fils Mail liés, échéancier et relances. Chaque écriture passe
par la route gouvernée de son domaine (pas de court-circuit).
Test indépendant : ouvrir un deal → les 5 blocs se chargent depuis leurs routes ;
une portée manquante affiche le refus nommé, jamais un bloc vide.

### User Story 2 — Devis → envoi validé → relance (P1)
Depuis le hub : émettre le devis ERP, composer via l'outbox (décision humaine),
prolonger en fil Gmail si besoin, programmer la relance CRM. Aucun envoi sans validation.
Test indépendant : devis `sent` → outbox `approved` → relance `crm_followups` créée ;
chaque étape relue depuis sa route.

### User Story 3 — Agenda et mail au service du chantier (P2)
Créer un rendez-vous natif lié au deal, pousser la copie miroir Google en option,
retrouver le fil Gmail du client. La voix prépare (« crée un rendez-vous demain
avec le client »), l'écran valide.
Test indépendant : rendez-vous créé avec `dealId`, visible dans Agenda et dans le hub.

### Edge Cases
- Deal sans devis / sans rendez-vous / sans mail : blocs « à créer », jamais d'invention.
- Outbox `blocked` : le hub l'affiche et propose la re-décision, pas un renvoi auto.
- Compte Gmail déconnecté : le bloc mail dit la reconnexion, l'agenda natif reste utilisable.
- Tenant isolé : un deal d'un autre tenant = 404, jamais deviné.

## Requirements

### Functional Requirements
- FR-001 : lecture seule agrégée (CRM `crm:read`, ERP `erp:read`, agenda `mail:read`,
  Mail `mail:read`) — le hub ne duplique aucune donnée.
- FR-002 : toute écriture par la route de son domaine (`crm:write`, `erp:write`,
  `mail:write` + `confirmed: true`) ; le hub n'écrit jamais directement en base.
- FR-003 : liens par `dealId`/`documentId`/`contactId` existants ; aucune colonne nouvelle.
- FR-004 : outbox gouvernée conservée (décision humaine, pas de renvoi auto).
- FR-005 : agenda natif = référence ; Google = copie miroir optionnelle (push/pull explicites).
- FR-006 : voix = préparation + validation écran, jamais d'envoi.
- FR-007 : modèle Ollama `tools` (`qwen3:4b`) pour les résumés du hub, rôle `converse`
  pour le dialogue ; jamais de nom libre.
- FR-008 : aucun commit, push ni migration sans demande explicite.

### Key Entities
Deal (CRM) ; devis/facture (ERP) ; rendez-vous natif ; fil Mail ; relance ; échéance.

## Success Criteria

### Measurable Outcomes
- SC-001 : un deal affiche ses 5 blocs relus depuis leurs routes, en lecture seule.
- SC-002 : parcours devis → outbox → relance rejoué sans écriture directe.
- SC-003 : rendez-vous lié au deal créé, modifiable, supprimable avec validation.
- SC-004 : refus de portée nommé par bloc, jamais un écran vide.

## Assumptions
CRM/ERP/agenda/Mail existent et restent seuls maîtres de leurs tables.
`docs/vibecoding/` = méthode (gates, preuves), pas du code à copier.
Aucune table `maquettes` ni moteur `#32` : le hub consomme l'atelier via `artifacts`.
