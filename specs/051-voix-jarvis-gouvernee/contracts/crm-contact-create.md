# Contrat — outil gouverné crm.contact.create

`ToolDefinition` (`src/lib/kernel/tools.ts:35-49`) enregistré dans `buildDefaultRegistry`
via `CRM_TOOLS` (additif, forme `MAIL_TOOLS`).

| Champ | Valeur | Effet |
|---|---|---|
| `id` | `crm.contact.create` | seul outil CRM livré ; enum fermé du routeur |
| `permissions` | `[SCOPE.crmWrite]` | exigées avec `tool:execute` (`execution.ts:138`) |
| `risk` | `high` | garde #09 automatique : `awaiting_approval`, outil jamais appelé sans approbation valide pour l'empreinte exacte (`execution.ts:155`) |
| `readOnly` | `false` | écriture réelle |
| `real` | `true` | pas un outil de démo |

## Args

Schéma = `ContactCreateInputSchema` (`crm-input.ts:93-106`) + clés **serveur** `tenantId`,
`createdBy` : injectées par `execution.ts` (branche additive `tool.id.startsWith("crm.")`,
patron `mail.*:142-144`), **refusées** si présentes dans les args client (`validateArgs`
strict). `name` et `email` requis ; `projectId` optionnel vérifié en tenant.

## Run

Appelle `createContact(tenantId, input, createdBy)` (`src/lib/crm/repository.ts:151`) —
la fonction même de `POST /api/crm/contacts`, aucune copie. Rend `{ contact }` (forme de la
route). Erreurs rendues telles quelles : `conflict` doublon email (409, unicité par la BASE),
`not_found` projet hors tenant (404).

## Exécution

Voie unique : `runGovernedTool` → mission gouvernée → `/api/cockpit/missions/:id/execute` →
`executeMission` → #09 → dispatch. Reprise après décision = **nouvel appel humain**
(`missionId` fourni), jamais automatique (`useKelyos.ts:1347`).

## Catalogue

`crm-engine.toolRefs` : `[] → ["crm.contact.create"]` (`engines.ts:796`) ; preuve ajoutée à
`evidence` à la livraison ; G6 `total : 0` exigé.