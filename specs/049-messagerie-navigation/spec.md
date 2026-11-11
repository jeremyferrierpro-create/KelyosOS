# Feature Specification: Messagerie et navigation groupée

**Feature Branch**: aucune création de branche autorisée
**Created**: 2026-11-09
**Status**: Admise
**Input**: Réglages à six onglets, dock groupé et application Mail avec réception, lecture, brouillons, réponse validée et commandes « lis mes mails », « réponds ».

## User Scenarios & Testing

### User Story 1 — Trouver ses réglages (P1)
L’utilisateur choisit Général, Entreprise, Tarifaire, Connecteurs, Messagerie ou Danger sans parcourir un écran unique.
Test indépendant : chaque onglet affiche sa section et les autres ne sont pas montées.

### User Story 2 — Lire et répondre (P1)
L’utilisateur sélectionne une boîte, consulte ses messages, ouvre un message et rédige une réponse. Il peut conserver un brouillon chez son fournisseur. Aucun envoi ne part sans revue et validation explicite.
Scénarios : aucune boîte → invitation à configurer ; boîte expirée → refus explicite ; échec réseau → erreur et non liste vide ; réponse → destinataire et fil dérivés du message réel.

### User Story 3 — Naviguer et commander (P2)
Le dock distingue Pilotage, Gestion, Atelier et Système. Les commandes « lis mes mails » et « réponds » ouvrent la messagerie et préparent la lecture ou la réponse, jamais l’envoi.

### Edge Cases
- Changement de compte pendant une lecture : aucune réponse de la boîte précédente ne doit remplacer le panneau courant.
- Brouillon modifié après validation : l’accord antérieur ne vaut plus pour le nouveau texte.
- Aucun message sélectionné : « réponds » ne choisit pas arbitrairement un destinataire.
- Fournisseur ou modèle local indisponible : refus nommé, aucun service d’intelligence distant de secours.
- Réponse réseau incertaine après envoi : ne pas relancer automatiquement.

## Requirements
### Functional Requirements
- FR-001 : six onglets de réglages, avec configuration des comptes dans Messagerie.
- FR-002 : quatre groupes de dock ; conserver Espaces dans Pilotage et préserver toutes les applications existantes.
- FR-003 : application Mail dédiée avec compte sélectionné, réception, lecture texte sûre, recherche et brouillons.
- FR-004 : chaque lecture/écriture doit rester limitée au tenant et au compte sélectionné, sous les portées existantes.
- FR-005 : aucun envoi à l’ouverture, à la génération ou par commande vocale ; revue et clic explicites obligatoires.
- FR-006 : l’aide à la rédaction utilise uniquement le modèle local, et traite le message reçu comme une donnée non fiable.
- FR-007 : les commandes vocales permettent la lecture et la préparation d’une réponse, mais ne valident rien.
- FR-008 : les refus d’accès et indisponibilités sont visibles, jamais remplacés par un succès ou des données fictives.
- FR-009 : aucun commit, push ni nouvelle migration de production sans demande explicite.

### Key Entities
Compte de messagerie ; message et fil ; brouillon ; décision de validation ; groupe d’applications.

## Success Criteria
### Measurable Outcomes
- SC-001 : les six onglets sont sélectionnables et une seule section métier est montée à la fois.
- SC-002 : chaque application du dock figure dans exactement un des quatre groupes.
- SC-003 : les deux commandes demandées sont reconnues et ne déclenchent aucun envoi.
- SC-004 : les parcours lecture, brouillon et refus sont reproductibles au navigateur ; la lecture réelle de Gmail n’est déclarée prouvée qu’après consentement utilisateur.
- SC-005 : aucun contenu reçu n’est interprété comme du code ou une validation d’envoi.

## Assumptions
Gmail est le premier fournisseur. Le consentement est donné par l’utilisateur. Les brouillons sont enregistrés chez Gmail ; pas de copie durable de courriels dans le stockage du navigateur. La migration 0033 existe déjà et son application antérieure n’est pas rejouée. Les fonctionnalités d’autres moteurs sont hors périmètre.
