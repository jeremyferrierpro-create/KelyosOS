# Quickstart — cérémonie de preuve de 046

**Date**: 2026-11-02 · Formes de commandes **validées et consignées** dans
`docs/GUIDE-PREUVES-KELYOS.md` (§1 environnement, §2 portes, §4 E2E). Ce fichier est la
cérémonie **de cette unité**, dans l'ordre où elle doit être jouée.

## 0. Avant — l'état mesuré à reproduire

```bash
node log/v1-probe-routes.mjs > log/v1-probe-routes-before.log 2>&1
grep -c "" log/v1-probe-routes-before.log        # le journal existe avant la vague
node node_modules/typescript/bin/tsc --noEmit    # socle : EXIT 0
```

Attendu du journal : **72** `route.ts` · **60** gardés · **12** sans garde · **fossé d'accès 10**
· **2** sous session sans enveloppe (`search`, `image`). Ces quatre chiffres sont la **baseline** ;
sans eux, SC-001 ne serait pas mesurable, seulement affirmé.

## 1. Socle de la vague (unitaires, sans serveur)

```bash
node node_modules/vitest/vitest.mjs run src/lib/settings src/lib/storage src/app/api/settings src/app/api/storage src/app/api/runtime
```

Attendu : les refus nommés (401/403/400/422), la fenêtre de clés, `bucket` refusé, le fail-open
d'`engines` absent, `DEFAULT_REAL_USER_SCOPES` **toujours à 4 entrées**, et la garde structurelle
`src/app/api/egress.test.ts` **inchangée** (elle ne doit pas avoir été affaiblie).

## 2. Preuve live sur base managée (résidu 0)

```bash
node --env-file=.env.local node_modules/tsx/dist/cli.mjs scripts/verify-routes-governed-live.ts \
  > log/v1-routes-governed-live.log 2>&1
```

Le script (nouveau, même discipline que `verify-approval-orchestrated-live.ts`) joue sur Neon
réel, avec un **tenant éphémème préfixé** et un comptage avant/après :

1. un compte **sans** `settings:write` tente `POST /api/settings` sur `secret.apikey.openai` →
   refus 403 **et la ligne `settings` est relue inchangée** (c'est la chaîne de dommage de
   D-FK-02, jouée dans l'autre sens) ;
2. un anonyme tente la même écriture → 401, **aucune** ligne écrite ;
3. un porteur des deux portées pose puis retire une clé de test → **2** écritures, **résidu 0**
   (le décompte des lignes `secret.apikey.*` de test est le même avant et après) ;
4. une clé **hors** fenêtre (`secret.apikey.openai` est dedans, `x.apikey.evil` est dehors) →
   422 nommant la clé, **aucune** ligne en base ;
5. `GET /api/storage?key=…&bucket=…` → 400 nommant `bucket` ; le même `GET` valide rend un bucket
   **dérivé** et `expiresInSeconds = 900` ;
6. chaque tentative refusée a produit **exactement une** ligne `[governance]` portant le
   `correlationId` de la réponse (les deux sont relus et recoupés).

**Aucune valeur de `.env.local` n'est lue ni affichée** par le script ni par ce journal : les
secrets ne circulent que par variables d'environnement du serveur.

## 3. Navigateur

```bash
# serveur lancé AVEC le mode démo (sinon /api/session → 403 et le run est faux négatif — mesuré 02/11)
KELYOS_DEMO_ENABLED=1 node node_modules/next/dist/bin/next dev -p 3777 -H 127.0.0.1
node --env-file=.env.local node_modules/tsx/dist/cli.mjs scripts/seed-demo-atelier.ts
node node_modules/@playwright/test/cli.js test e2e/settings-guard.spec.ts
node node_modules/@playwright/test/cli.js test          # suite COMPLÈTE, socle 81 passed / 0 failed
```

`e2e/settings-guard.spec.ts` joue, à la souris réelle :

- **jamais** de cookie → l'écran Réglages affiche **un refus nommé** (pas l'inventaire vide
  d'aujourd'hui, et surtout pas le message « Renseigne DATABASE_URL » mesuré `Settings.tsx`
  L741–742) ;
- session d'opérateur **sans** `settings:write` → la pose est refusée et le refus **dit la
  portée manquante** ;
- session **avec** la portée (accordée par `scripts/operator-account.ts --grant`, et **pas** par
  une modification de `DEFAULT_REAL_USER_SCOPES`) → la clé est posée, l'inventaire se recharge,
  **aucune valeur** n'apparaît dans le DOM ni dans la réponse, et la clé de test est retirée en
  fin de scénario ;
- **aucune** régression sur `e2e/ux-startup-boot.spec.ts` (la voie publique maintenue, D-8).

## 4. Après — portes agrégées et comparaison au socle

```bash
node node_modules/typescript/bin/tsc --noEmit                          # EXIT 0
node node_modules/vitest/vitest.mjs run                                # socle 2739 passed / 22 skipped / 0 échec + les nouveaux
node node_modules/@playwright/test/cli.js test                         # socle 81 passed / 0 failed + settings-guard
node scripts/race-atomicity.mjs                                        # 9 PASS / 0 FAIL
node node_modules/next/dist/bin/next build                             # EXIT 0
node log/v1-probe-routes.mjs > log/v1-probe-routes-after.log 2>&1      # FOSSÉ D'ACCÈS = 4
git diff --stat -- drizzle/                                            # VIDE (FR-017)
```

**Le verdict de l'unité** s'écrit avec ces chiffres, pas avec des adjectifs : fossé d'accès
**10 → 4** (les 4 = `auth` ×3 + `diagnostic`, chacun justifié nommément en `spec.md` D-8 /
FR-016), `/api/dwwm` **404**, `settings` et `storage` **401** par défaut, **0** migration,
**0** nouvelle dépendance, **0** ligne `.env.local` affichée, **0** résidu en base.

## 5. Et si un test ne passe pas

La règle du projet (invariant, et `CHANTIERS.md` §6) : **on ne touche pas à la garde pour faire
vert**. Si une assertion échoue, la cause est soit dans la route, soit dans le test, soit dans la
commande (les trois formes qui ont piégé la Vague 0 sont écrites dans le guide §1). Le compte
rendu de clôture cite le log **tel quel**, y compris quand il dit non.
