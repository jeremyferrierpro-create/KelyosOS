# Quickstart — specs/070 briefing & débriefing vocaux

Guide de validation de bout en bout. Prérequis : Next.js lancé
(`127.0.0.1:3777`), session ouverte, Ollama `converse` disponible,
Neon migré (`0051` appliquée), sources connectées (mail/agenda/CRM
idéalement — les sections vides sont gérées honnêtement).

## 1. Unitaire (sans serveur)

```powershell
node node_modules/typescript/bin/tsc --noEmit          # 0 erreur
node node_modules/vitest/vitest.mjs run src/lib/briefing src/app/api/voice/briefings
```\n
Cas couverts par les tests : dédup auto (contrainte), versioning
manual, `compose` avec fournisseur mocké (sections + spoken bornés,
secret rejeté, source en échec → section nommée), `local_date`
calcule en TZ locale.

## 2. Migration

```powershell
node node_modules/drizzle-kit/bin.cjs migrate   # ou script projet habituel
```

Vérifier : `\d voice_briefings` sur Neon — index partiel présent.
**Écart constaté 20/11** : `drizzle-kit migrate` n'ayant pas encore
joué 0051 sur cette base, la migration a été appliquée par
`scripts/tmp/apply-0051.mts` (même patron que `apply-migrations.mjs` :
statements + hash dans `drizzle.__drizzle_migrations`) — table et
index vérifiés en base, sonde live 8/8.

## 3. Scénario live (sonde `scripts/check-briefing-live.mts` — REJOUÉE 20/11 : 8/8 OK)

1. `GET /api/voice/briefings/today?kind=briefing` → `null` (jour neuf).
2. `POST /api/voice/briefings {kind:"briefing"}` → `ready`, `spoken`
   non vide, `sources[]` avec ok/error par source.
3. Rejouer le même POST → `409` + `existing.id` (dédup auto).
4. `POST {kind:"briefing", force:true}` → version 2 `manual`.
5. `GET /api/voice/briefings?from=<date>&to=<date>` → liste ordonnée.
6. `GET /api/voice/briefings/<id>/pdf` → `%PDF` en tête, A4.
7. `GET /api/voice/briefing` (wrapper) → `{text}` = spoken du jour.
8. Routine : `POST /api/routines` briefing.daily → run `ok`, notification
   = même `spoken` (SC-007). **Non couvert par la sonde** (à rejouer à la main).
9. Isolation : session d'un second tenant → 404 sur `/:id` et liste vide.
   **Couvert partiellement** : la sonde provisionne un tenant neuf
   (today→null, puis artefacts) et nettoie — le 404 cross-tenant reste
   à prouver en live si exigé.

## 4. Parcours navigateur (Playwright)

1. Lancer Kelyos, session active → `VoicePanel` montage →
   briefing auto : `speakLocal` énonce + overlay s'ouvre avec les
   sections (vérifier `data-testid="briefing-overlay"`).
2. Recharger la page → **aucune** nouvelle énonciation auto (dédup).
3. « Kelyos, refais le briefing » → nouvelle version `manual`,
   overlay mise à jour, PDF téléchargeable.
4. Icône Briefing (MenuBar) → ré-ouvre l'overlay sur le briefing du jour.
5. Historique : jours précédents listés (si données semées).
6. Couper Ollama → POST briefing → `status:"failed"` ou sections
   « indisponible » nommées — jamais de texte inventé (SC-006).

## 5. Portes (constitution V)

```powershell
node node_modules/typescript/bin/tsc --noEmit
node node_modules/vitest/vitest.mjs run
node node_modules/@playwright/test/cli.js test
node scripts/race-atomicity.mjs
node node_modules/next/dist/bin/next build
```

## Critères de sortie (SC → preuve)

- SC-001/002 : étapes 3.1-3.4 + 4.1-4.2 (jour neuf vs rechargement).
- SC-003 : `spoken`/`sections` ne citent que les faits de `sources`
  — revue du JSON persisté + absence de termes mémoire dans les prompts
  (test unitaire sur le prompt assemblé).
- SC-004 : 4.1 overlay + 3.6 PDF `%PDF-`.
- SC-005 : sonde dédiée jour de test (runs routines + approbations
  #09 listés dans `sections`).
- SC-006 : 4.6.
- SC-007 : 3.8.
