# Quickstart: Validation LOT 17

Chaque scénario est une commande exécutable depuis la racine du dépôt
(PowerShell, `node node_modules/...` — convention constitution). Attendus
écrits en **gras**.

## V1 — Unicité de l'autorité de transition (SM1)

```powershell
Select-String -Path src\lib\kernel\*.ts -Pattern 'VALID_TRANSITIONS|TERMINAL_STATES|TERMINAL_STEP_STATES' | Where-Object Line -notmatch 'import|from "'
```

**Attendu** : les définitions (`const … =`) n'apparaissent QUE dans
`state-machine.ts` ; les autres fichiers ne font que ré-exporter ou importer.

## V2 — Verdicts distincts échec/annulation/incertitude (FR-008)

```powershell
node node_modules/vitest/vitest.mjs run src/lib/kernel/lot17-reliability.test.ts
```

**Attendu** : vert ; les cas `coopératif→cancelled-confirmed`,
`non-coopératif→uncertain`, `timeout coopératif→timed_out/uncertain` et le
mapping journal sont couverts nommément.

## V3 — Timeout d'outil réellement appliqué (FR-010, SM7)

Un outil fictif `timeoutMs: 200` dormant 5 s dans une registry isolée :

```powershell
node node_modules/vitest/vitest.mjs run src/lib/kernel/lot17-reliability.test.ts -t "tool timeout"
```

**Attendu** : l'étape rend un verdict timeout/uncertain en < 1 s (la limite
déclarée borne le dispatch).

## V4 — Écrasement tardif impossible (FR-002, SM2/SM5)

```powershell
node node_modules/vitest/vitest.mjs run src/lib/kernel/state-machine.test.ts src/lib/kernel/lot17-reliability.test.ts -t "late"
```

**Attendu** : `updateMissionState` et `completeStep` sur terminal →
`already_terminal:*`, compteur `lateWritesRejected` incrémenté,
`blockPendingSteps` ne touche jamais une étape terminale.

## V5 — Réconciliation conservatrice (FR-005, SM4)

```powershell
node node_modules/vitest/vitest.mjs run src/lib/kernel/lot17-reliability.test.ts -t "inconsist"
node scripts/journal-crash-recovery.mjs
```

**Attendu** : incohérences typées détectées et traitées sans aucune
transition `pending→running` ; crash-recovery 10/10 + cas incertitude.

## V6 — Chaîne complète E2E (annulation/timeout réels)

```powershell
node node_modules/playwright/test/playwright.mjs test e2e/lot17-cancel-timeout.spec.ts
node scripts/race-atomicity.mjs
```

**Attendu** : passage annulation avant/pendant/après et timeout sur le
serveur loopback réel ; race-atomicity 7/7 (ou plus si cas ajouté).

## V7 — Portes globales sans régression

```powershell
node node_modules/typescript/bin/tsc --noEmit
node node_modules/vitest/vitest.mjs run
node node_modules/next/dist/bin/next build
```

**Attendu** : EXIT 0 ; vitest ≥ 355 tests verts (aucun existant cassé —
les tests dont l'attente est légitimement changée par TIMED_OUT↦uncertain sont
adaptés, pas supprimés) ; build EXIT 0.
