# Quickstart: rejouer la cérémonie de preuve (045)

**Prérequis** : base Neon configurée (`.env.local`), atelier de démo semé (décision
31/10 — `seedDemoAtelier`, racine **hors dépôt** via `KELYOS_WORKSHOP_ROOT`), serveur
`next dev` sur `:3777` avec `KELYOS_DEMO_ENABLED=1`.

## 1. Tests unitaires (hors base)

```powershell
npx vitest run src/lib/kernel/approval.test.ts src/lib/kernel/orchestrated-approval.test.ts src/lib/kernel/orchestrated-approvalstore.test.ts src/lib/kernel/orchestrator-approval-gate.test.ts src/lib/kernel/orchestrated-resume.test.ts src/app/api/cockpit/missions/orchestrated
```

Attente : tous verts ; les tests de garde utilisent le store **en mémoire** et un
registre factice à outil `high` — aucun fs, aucun réseau.

## 2. Épreuve live Neon

```powershell
node --env-file=.env.local --experimental-strip-types scripts/verify-approval-orchestrated-live.ts
```

Attente : `EXIT 0`, **100 % OK**, résidu 0 compté ; les cinq scènes C10 (0 octet avant
décision, approve→resume→effet dans l'atelier, deny→`failed` 0 octet, pauses
séquentielles à deux pas `high`, cross-tenant 404 + attente traversant la
réconciliation).

## 3. E2E navigateur

```powershell
npx playwright test e2e/orchestrated-approval.spec.ts
```

Attente : 2/2 — cérémonie complète **à l'écran** : lancement orchestré → panneau
« approbation requise » visible → Approuver → Reprendre → mission `succeeded` et
fichier réellement écrit dans l'atelier ; puis Refuser → `failed` motif `denied`.

## 4. Portes agrégées (principe V)

```powershell
npx tsc --noEmit ; npx eslint . ; npx vitest run ; node scripts/race-atomicity.mjs ; npx playwright test ; npx next build
```

Attente : chaque porte EXIT 0 ; les écarts d'environnement préexistants sont **dits**,
pas forcés en vert (discipline P061).
