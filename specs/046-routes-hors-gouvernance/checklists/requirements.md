# Specification Quality Checklist: 046 · D-FK-02 — trois routes sensibles hors gouvernance

**Purpose**: Validate specification completeness and quality before proceeding to planning
**Created**: 2026-11-02
**Feature**: [spec.md](../spec.md)

## Content Quality

- [x] No implementation details leak as *requirements* — les chemins de fichier, numéros de
      ligne et noms de fonctions (`sessionBearer`, `resolveBucket`, `grantScopes`) sont cités
      comme **preuves du défaut mesuré** (sonde `log/v1-probe-routes.mjs` rejouée le jour de
      l'admission) ; le choix du format d'enveloppe par route, des fichiers de test et de
      l'ordre des garde reste une décision de `/speckit.plan`.
- [x] Focused on user value and business needs (US1 les secrets de l'entreprise ne sont plus à
      la porte du visiteur, US2 le stockage n'obéit plus au client, US3 catalogue sous portée,
      US4 la route qui accepte un chemin de fichier disparaît)
- [x] Written for non-technical stakeholders — chaque exigence est énoncée en comportement
      observable (code de refus, ce que l'écran affiche, ce que la base ne contient plus)
- [x] All mandatory sections completed (Clarifications, Decisions D-1…D-9, User Scenarios,
      Edge Cases, Requirements FR-001…FR-018, Key Entities, Success Criteria SC-001…SC-008,
      Limites assumées, Assumptions, Done When)

## Requirement Completeness

- [x] No `[NEEDS CLARIFICATION]` markers remain — **0** marqueur (compté par grep sur le
      fichier, pas déclaré). Les quatre points qui en auraient demandé un sont **tranchés et
      recommandés** : G6 (portée `runtime:read` existante, pas de jumelle), G7 (suppression de
      `dwwm`), `storage` accessible au navigateur (**oui**, sous portées), journal des refus
      (**trace corrélée, pas une table** — décision D-6 justifiée par le budget « aucune
      migration » et par la mesure : aucune table d'audit HTTP n'existe).
- [x] Requirements are testable and unambiguous — chaque FR énonce une vérification (401 sans
      session, 403 sans portée, refus **nommant** la clé, `?bucket=` **sans effet**, fichier
      **absent**, `expiresInSeconds` = 900).
- [x] Success criteria are measurable — SC-001 est un **compte** à deux niveaux (fossé
      d'accès **10 → 4**, les 4 restants justifiés nommément, sortie de sonde archivée),
      SC-002/SC-003 des cérémonies rejouables, SC-006 des comptes comparés au socle mesuré du
      02/11 (2739/22/0 et 81/0), SC-008 un `git diff --stat` attendu **vide**.
- [x] Success criteria are technology-agnostic dans leur énoncé (comportements HTTP et effets en
      base ; le `correlationId` est un contrat du noyau déjà publié, pas un choix d'outillage)
- [x] All acceptance scenarios are defined (US1 : 5, US2 : 5, US3 : 4, US4 : 2) + 7 edge cases
- [x] Edge cases identified (session expirée, `Origin` non fiable, base non configurée,
      `isS3Configured()` faux, `isEncrypted` faux envoyé par le client, table **globale** sans
      tenant, autres appelants du client tolérant)
- [x] Scope is clearly bounded — **exclusions écrites** : `auth` ×3 (légitimement publics),
      `chat`/`search`/`image` (choix déjà prouvé par `specs/025`/P061, FR-016),
      `health`/`diagnostic` (contrainte d'acquis mesurée `e2e/ux-startup-boot.spec.ts` L21),
      **aucune migration** (FR-017), cloisonnement tenant de `settings` (Limites n° 1)
- [x] Dependencies and assumptions identified (distribution des portées par
      `scripts/operator-account.ts --grant`, reprise du client tolérant `src/lib/api.ts`
      L24–56 **dans la même unité** sous peine de garde invisible, environnement de preuve et
      règles de commande de `docs/GUIDE-PREUVES-KELYOS.md`)

## Feature Readiness

- [x] All functional requirements have clear acceptance criteria (FR → scénario ou SC nommé)
- [x] User scenarios cover primary flows (refus, autorisation, effet de bord nul, écran honnête)
- [x] Feature meets measurable outcomes defined in Success Criteria
- [x] No implementation detail leaks into the requirement text

## Notes

- **Trois mesures ont réduit le périmètre avant l'écriture** — c'est le point à relire en
  priorité au plan : (1) `e2e/ux-startup-boot.spec.ts` L21 consomme `/api/runtime/diagnostic`
  **sans session** et attend 200 + ≥ 8 trames : gate-er cette route ferait **régresser un
  acquis** ; (2) `/api/storage` a **0** appelant mesuré (`getStorageUrl`, `src/lib/api.ts`
  L64–67, appelé par personne dans `src/`, `e2e/`, `scripts/`) **et** une voie déjà gouvernée
  atteint le même S3 (`/api/artifacts` L67–70 pour la garde, L130/L171 pour les objets) — la
  spec **bord** la route quand même et **dit pourquoi** (D-3 : un faisceau n'est pas une preuve
  d'absence pour un appelant hors dépôt), en reportant la suppression au propriétaire ;
  (3) la table `settings` (schema.ts L165–173) n'a **aucune colonne tenant** — donc border
  l'accès **ne cloisonne pas** les locataires, et la spec le dit au lieu de le suggérer.
- Le contrat de réponse change de forme (enveloppe gouvernée + codes 401/403) : **FR-014** lie
  explicitement la reprise du client à cette unité, parce qu'un `getJSON` qui renvoie `null`
  sur `!res.ok` (**L24–28**) transformerait un vrai verrouillage serveur en **écran vide** —
  exactement le « faux succès » que le projet interdit.
- Aucune clause ne demande d'affaiblir une garde existante (FR-018) ; le budget de D-FK-02
  (« une migration = zéro ») est tenu **au mot** par FR-017.
- **Prêt pour `/speckit.plan`** après inscription **P070** au `specs/REGISTRE.md` (règle
  d'admission FR-004 de la constitution : naître feature, être inscrit à l'index, **puis**
  planifier).
