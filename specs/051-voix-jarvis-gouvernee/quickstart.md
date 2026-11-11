# Quickstart 051 — validation rejouable

## Prérequis

- Dev server du propriétaire : `localhost:3777` (ne pas lancer le sien, ne pas tuer 11272).
- Ollama vivant `127.0.0.1:11434`, 4 modèles (`ollama list`, `log/v13-audit-ollama-list.log`).
- Session réelle avec portées `mission:read/write`, `tool:execute`, `crm:write` (l'élargissement
  éventuel se **demande**, script `scripts/operator-account.ts`, accord daté exigé).
- E2E : `KELYOS_DEMO_ENABLED=1`, atelier de démo, données préfixées `JARVIS-051-`.

## Unitaires (lot 86, dans l'ordre TDD du plan § 3)

```bash
node node_modules/vitest/vitest.mjs run src/lib/voice/jarvis
node node_modules/vitest/vitest.mjs run src/lib/kernel/tools-crm.test.ts
node node_modules/vitest/vitest.mjs run   # socle : aucune rouge nouvelle (3 préexistantes nommées)
```

Attendu : lot vert, rouges d'abord jouées (test retiré → rouge nommée), injection tenant
`crm.*` prouvée **dans les deux sens** (client ne peut pas fournir `tenantId` ; serveur l'injecte).

## E2E (G7 avant G8, --workers=1)

```bash
KELYOS_DEMO_ENABLED=1 node node_modules/@playwright/test/cli.js test e2e/voice-jarvis.spec.ts e2e/voice-conversation.spec.ts e2e/voice-pilotage.spec.ts --workers=1
```

Attendu : 2 nouveaux + 7 conservés verts. Scénarios :
1. **Parcours refus** : « crée un client… » → questions → refus → **0 contact** (compté avant/après),
   **0 fenêtre** créée pour la voix (compteur `wins`).
2. **Parcours approuvé (démo)** : questions → accord → `awaiting_approval` → décision →
   contact `JARVIS-051-` créé, relu ; nettoyage ciblé en fin de scénario.

## Parcours navigateur (preuve humaine, session réelle)

1. Micro (barre de menus) depuis CRM : écoute, aucune fenêtre.
2. « crée un client pour le projet X » → proposition affichée, champs manquants nommés.
3. Répondre aux questions (≤ 5) → « en attente d'accord », outil/paramètres/risque visibles.
4. Refuser → 0 écriture. Rejouer, approuver → contact créé ; **ouvrir l'ERP : le contact y est
   lisible** (jointures existantes) — c'est la preuve « applications connectées ».
5. Brain → Ollama → `qwen3:4b` : un agent répond, modèle nommé ; Ollama éteint → refus nommé.

## Portes (huit, logs nommés, jamais réécrasés)

Formes exactes au plan § 6. G8 : routes comptées = **89**. Preuve live P11 (base réelle du
propriétaire) : **suspendue à l'acte daté** (plan § 8.2) — ne pas la jouer sans confirmation.