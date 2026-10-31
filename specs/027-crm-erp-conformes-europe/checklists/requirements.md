# Checklist qualité des exigences — 027 · P062

**Cible** : `specs/027-crm-erp-conformes-europe/spec.md`
**Passage** : 30/10/2026, à l'ouverture du chantier C-106 ; **repassée le 30/10/2026** après
l'ajout des exigences vendeur de test / configuration entreprise / annuaire (FR-017 → FR-026).
**Règle** : une case n'est cochée que si la vérification a été **faite dans le document**, pas
si l'intention est bonne.

## Complétude

- [x] Chaque exigence a un identifiant stable (FR-001 → **FR-026**).
- [x] Chaque critère de succès est mesurable (SC-001 → SC-008).
- [x] Les récits couvrent les deux types de parties (particulier / professionnel).
- [x] Les cas de refus sont énumérés, pas seulement les cas de succès (FR-005, FR-006, FR-008).
- [x] Les limites sont écrites en section 9, dont trois `NON EXÉCUTÉ` assumés.
- [x] Le hors-périmètre est écrit (section 10) pour éviter l'élargissement silencieux.

## Clarté

- [x] Aucun `NEEDS CLARIFICATION` ne subsiste.
- [x] Les termes métier sont définis à leur première apparition (partie, pack, mentions).
- [x] Les codes sont donnés (`individual`/`company`, `billing`/`delivery`, catégories EN 16931).

## Cohérence avec l'existant

- [x] Le terrain mesuré précède les exigences (section 1).
- [x] **Deux portées nouvelles sont demandées, et elles sont déclarées** : `company:read` et
      `company:write` (FR-025, `SCOPE` 18 → 20, accordées et idempotentes **mesurées en base** par
      `apply-0022.mjs`). Écrit le premier jour comme « aucune portée nouvelle » : c'était vrai pour
      `crm:*` et `erp:*` (elles existent), faux pour une identité légale qui n'appartient à aucun des
      deux domaines. L'option refusée était de prêter `erp:write` à l'écran Réglages.
- [x] La garde utilise un point d'accroche **existant** (`canTransition`), pas une route de plus.
- [x] La migration est **additive** ; l'unique retrait (CHECK `tax_bps`) est justifié par un défaut
      mesuré, avec un contrôle de remplacement plus strict.
- [x] Aucune table existante n'est renommée ni supprimée.
- [x] Le stockage du XML réutilise `kernel_artifacts` (#25) au lieu d'une table nouvelle.

## Testabilité

- [x] Chaque FR a au moins un test prévu (**21 unitaires + 3 E2E + 2 scripts**, section 8 de
      `spec.md` et § 6 de `plan.md`). État **exécuté** au 30/10/2026 : tests **20** (`profile.test.ts`,
      19 cas) et **21** (`lookup.test.ts` 16 + `lookup/route.test.ts` 11), E2E-3 (6 jambes), et les
      deux scripts de migration sur Neon. Les tests **1 à 19** (dont le 19 « DOCUMENT DE TEST dans le
      CII, l'UBL et le PDF ») et E2E-1/E2E-2 restent **à exécuter** — voir l'état réel dans `tasks.md`.
- [x] Chaque garde a un test de **refus** nommé (SC-002 : cinq refus distincts).
- [x] Le gel d'identité est prouvé par une assertion sur les **valeurs** (SC-003), pas sur l'UI.
- [x] Le refus d'un pays sans pack est prouvé par **zéro écriture** (SC-004).

## Couverture des textes

- [x] Les mentions françaises sont toutes listées (FR-007), y compris l'indemnité forfaitaire.
- [x] La réception est couverte (FR-011), distincte de l'émission.
- [x] La conservation est couverte (FR-014).
- [x] Le cadre européen est cité avec sa source (ViDA, EN 16931, Peppol/Belgique).
- [ ] **Calendriers nationaux des 26 autres États** — non couverts **volontairement** : ils
      exigent une source par pays. Ouvert en dette explicite (section 9).

## Risques résiduels acceptés

| risque | traitement |
|---|---|
| PDF/A-3 impossible sans dépendance | étape 14 séparée, peut finir `blocked` avec motif ; le XML reste livré |
| Packs pays vides hors FR | refus nommé ; aucune valeur inventée |
| Impression de « 100 % Europe » | le spec dit exactement ce qui est prouvé : **un** pays, **deux** sérialisations |
