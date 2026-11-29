# Quickstart — 072

## Niveau 1 — unitaire (vitest)

```powershell
npx vitest run src/lib/apps/actions.test.ts src/lib/voice/catalog-audit.test.ts src/lib/voice/ambiguity.test.ts src/lib/voice/catalog-voice.test.ts
```

Couvre : dérivation catalogue↔registre (zéro intent orphelin),
`resolveAmbiguity` (premier/exact/partiel/aucun), `describeAppActions`
répond depuis le réel, `APP_NOT_APPLICABLE` couvre les apps sans action.

## Niveau 2 — garde structurelle

```powershell
npx tsx scripts/audit-voice-catalog.ts --check
```

Exit 0 = doc à jour + zéro écart (route manquante, app sans couverture
ni NOT_APPLICABLE). SC-001/SC-006.

## Niveau 3 — live (sonde)

```powershell
npx tsx scripts/check-voice-catalog.ts
```

Serveur dev requis. Vérifie : GET actions listées via intents ;
« note ça » → write #09 ; ambiguïté projet → clarification avec noms
réels (cas « coab » rejoué si les projets test existent).

## Niveau 4 — E2E (Playwright)

```powershell
npx playwright test e2e/voice-catalog.spec.ts
```

SC-002 (notes/files réels), SC-003 (#09 oui/non sur note.create),
SC-004 (clarification), SC-005 (« que peux-tu faire sur l'ERP »).

## Niveau 5 — oral

Redémarrer `next dev`, session voix : « montre mes notes », « crée une
note rappel RDV » → proposition #09 → « oui » → accusé ; « coab » sur
atelier.step.run → question de clarification → « le deuxième » →
exécution. SC-002/003/004/005 live.

## Ordre d'implémentation suggéré (tasks.md)

1. `actions.ts` : champs `channel`/`query` + 14 actions (R-1/R-3)
2. `catalog-voice.ts` : dérivation unique + `catalog.describe`
3. `ambiguity.ts` + tests
4. `catalog-audit.ts` + `APP_NOT_APPLICABLE` + tests
5. `scripts/audit-voice-catalog.ts` + doc généré
6. VoicePanel : `executeAppAction`, pendingClarification, intents
7. sondes + E2E + portes
