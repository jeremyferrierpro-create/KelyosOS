# Data Model 051 — Phase 1 (entités éphémères, 0 table, 0 migration)

## Proposition d'action (éphémère — store client + validation serveur)

| Champ | Type | Règle |
|---|---|---|
| `tool` | enum fermé | un seul membre livré : `crm.contact.create` ; tout autre nom → refus `tool-unknown` |
| `args` | `ContactCreateInputSchema.partial()` | champs validés par fragments zod ; `name` et `email` requis pour compléter (contrat `createContact`) ; `projectId` optionnel, vérifié en tenant au dispatch |
| `state` | enum | `incomplete → awaiting_consent → approved | refused | expired` |
| `missingFields` | `string[]` | calculé du contrat zod, jamais deviné |
| `questionsAsked` | `0..5` | borne D-3 ; à 5 sans compléter → `refused` avec motif |
| `expiresAt` | date | 15 min (aligné TTL #09) ; expirée → refus, jamais de relance auto (principe II) |
| `idempotencyKey` | chaîne | dérivée du contenu normalisé (patron `voiceIdempotencyKey`) |

**Interdit dans la proposition** : `tenantId`, `createdBy`, tout identifiant d'appartenance —
ils viennent de la session au dispatch (injection serveur `crm.*`, R-1). Le texte brut du
modèle n'est ni stocké ni rendu (principe IV).

**Transitions** : `incomplete → awaiting_consent` quand `missingFields` est vide ;
`awaiting_consent → approved` uniquement par décision #09 valide pour l'empreinte exacte ;
toute état → `refused` sur refus humain ou invalidité ; `→ expired` à l'échéance. Pas de
transition inverse ; pas de read-modify-write persisté (état éphémère, principe I).

## Tour de clarification (éphémère)

`{ field: keyof args, question: string (champ nommé), answer?: string, valid: boolean }` —
une seule question ouverte à la fois ; réponse validée par le fragment zod du champ ; une
réponse invalide repose la question **sans** dépasser la borne (compteur de questions posées,
pas de tentatives).

## Décision (réutilisée, pas de nouvelle entité)

L'entité approbation #09 existante (`approval.ts`, store Neon) porte la décision :
`pending → approved | denied | expired`, empreinte `argsHash(tool, args, scope)`, liée au
principal et au tenant. Le canal vocal est un **mode de saisie** de la même décision
(`decideGovernedApproval` existant), jamais une entité parallèle.

## Contact (existant, non modifié)

`crm_contacts` (migration 0017) : créé par `createContact` — unicité email par index partiel
de la BASE (409 doublon), `kernelProjectId` vérifié en tenant (404), `createdBy` = principal.
L'ERP le lit par les jointures existantes (`erp/repository.ts:226,253`) : **rien à ajouter**.

## Schéma : aucun changement

Tables **57 → 57**, migrations inchangées. Toute persistance nouvelle qui deviendrait
nécessaire au jeu est un **écart** à dire et à justifier, pas un ajout silencieux (D-8).