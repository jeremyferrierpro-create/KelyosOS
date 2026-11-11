# Rapport d'unité — `specs/043` · Moteur de services, coûts et tarification (C-122 / P067 / moteur `#29`)

**Daté du 03/11/2026.** Périmètre : les **12** étapes du `plan.md` § 4, telles que `tasks.md` les a jouées.
Ce rapport n'est pas une synthèse de satisfaction : il met à plat **ce qui a été mesuré**, **ce qui manque**,
**pourquoi ça manque**, et **ce qui s'est cassé en route** — y compris quand c'est moi qui l'ai cassé.

---

## 1. L'engagement, et ce qui en est rendu

| Engagé (`plan.md` § 4, ligne `C-122` du tableau maître) | Rendu | Comment c'est vérifiable |
|---|---|---|
| **12** étapes | **10** jouées, **2** suspendues (E4 = l'acte W1, E11 = preuve live + E2E) → **12 sur 12 le 04/11** | `tasks.md`, **34 cases `[x]` sur 34**, chacune avec commande + compte + log |
| **34** tests unitaires minimum | **69** | `log/v6-e12-tests-unite.log` (remesuré à la clôture : **24 fichiers · 69 passed · 0 failed**) |
| **2** specs E2E | **0** → **2 le 04/11** (`settings-pricing`, `erp-services`), chacune **1** test, vertes sur serveur et base réels | § 10 ; `log/v8-t027-e2e-rejeu.log`, `log/v8-t028-e2e-2.log` |
| **1** preuve live à 100 % d'assertions jouées | script **écrit**, **0** assertion jouée, **sortie 3** → **22 assertions jouées, 0 rouges le 04/11** | `log/v6-verify-pricing.log` (préflight **10/10 tables absentes**, le script **s'arrête** au lieu de simuler) puis `log/v8-verify-pricing.log` (même script, préflight **0/10**) |
| Moteur déterministe, **13** familles, **aucun** LLM, **aucun** I/O | **16** modules purs, **13** familles testées, garde d'absence d'I/O verte **et démontrée capable de rougir** | `src/lib/pricing/*.ts`, `src/lib/pricing/absence-io.test.ts` (13 motifs interdits, commentaires et chaînes retirés **avant** jugement) |
| Deux écrans de saisie (**D14**) | **livrés** : Réglages › Paramétrage tarifaire ; ERP › onglet Prestations | `PricingSettingsPanel.test.ts` **6**, `ServicesSection.test.ts` **5**, `pricingClient.test.ts` **11** |
| Entrée catalogue `#29` | **créée**, `IMPLEMENTED` / `UNIT-PASSED`, preuve **COMPLETE** — puis **relevée à `PROVEN-LIVE` le 04/11, après l'acte W1** (13 preuves + **3** chemins d'exécution : `scripts/apply-0031.mjs` et les deux specs e2e), **5** limitations disant ce qui reste hors service | `log/v6-e11-catalogue.log` → `#29 services-pricing … COMPLETE`, **`total : 0`** ; révision : `log/v8-catalogue-statuts-revision.log`, `log/v8-gate-g6-catalogue-revision.log` |

**Le label de clôture n'est pas écrit.** `P067` et `C-122` portent « **IMPLÉMENTÉ · preuve LIVE SUSPENDUE à
l'acte W1** », avec les trois exigences non tenues nommées (`SC-001`, `SC-004`, `SC-005`). Ce n'est pas une
réserve de style ni de la pruderie : les compteurs engagés (**34**, **2**) restent **tendus** dans le tableau
maître tant que le rendu n'est pas mesuré, et l'écart est écrit dans les trois sections (`§ 2`, `§ 3`, `§ 5`).
→ **ÉCRIT LE 04/11/2026, après mesure** : les trois SC sont tenues (acte `0031` joué et relu en base, preuve live
**22/22**, **2** specs E2E vertes, **34/34** cases), donc `P067` passe **LIVRÉE‑PROUVÉE** et `C-122`
**LIVRÉ‑PROUVÉ**. La phrase ci-dessus reste **dans le rapport avec sa date** : elle est la preuve que le label
n'a pas été écrit d'avance, et que ce qui l'a fait basculer est un acte **autorisé, daté et mesuré** — pas une
hâte. Les limitations du § 5 et du § 7, elles, **ne basculent pas** : change non connecté, moteur non consommé
par `Production web`, recette humaine non jouée.

---

## 2. Mesures AVANT (terrain, écrit avant toute ligne de code)

- Catalogue : **29** entrées, `legacyNumber` maximum **28** → le moteur demandé est l'**entrée 30, numéro
  `#29`**, pas la « 31ᵉ » de la décision D11. Écart **consigné**, l'intuition était juste, l'inventaire l'a recalée.
- **45** tables dans `drizzle/` : **aucune** de prestation, de tarif/TJM, de coût, d'échéancier. `ref_*` =
  `country_packs`, `currencies`, `tax_rates`, `unit_codes` seulement.
- `prd_time_entries` porte `minutes_int` : **la matière du coût existe, le taux qui la convertit en argent
  n'existe pas**. `crm_deals.amount_cents` = une intention saisie à la main, pas un calcul.
- `erp_document_lines` (21 colonnes relevées) : **ni `service_id` ni `cost_cents`** → liaison additive à prévoir.
- Preuves catalogue : **174** déclarées, **160** chemins exacts, **0** violation d'invariant.
- Socle `vitest` de référence : **2867 passed / 22 skipped** (`log/v5-gate-vitest.log`, clôture de `specs/041`).
- Non-chevauchement de cartes de taux : la **prémisse** du cadrage (« exclusion scopée peut-être impossible sur
  Neon, rôle non superuser ») a été **testée avant d'être encodée** : `CREATE EXTENSION btree_gist` **OK**, `EXCLUDE
  USING gist (tenant_id WITH =, period WITH &&)` **tenue** (chevauchement → `23P01`). La décision **D-3** a donc
  été **rendue par la mesure**, pas par la prudence (`log/v6-probe-exclusion.log`, `PROBE_EXIT=0`).

## 3. Mesures APRÈS

- Catalogue : **30** moteurs · **187** preuves · **173** chemins exacts · **4** tables · **6** prose ·
  **4** hors dépôt · **0** imprécis · **0** introuvable · **`total : 0`** violation. Delta depuis l'audit du
  03/11 : **+1 moteur · +13 preuves · +13 chemins exacts**, recraché par la sonde, pas soustrait de mémoire.
- Socle `vitest` : **2936 passed / 22 skipped / 0 failed** (234 fichiers + 4 skipés) — delta **+24 fichiers ·
  +69 tests · 0 disparu**, décomposé **17 purs · 39 tests** + **4 routes · 8** + **3 écrans · 22**, et ce delta
  est **le même** que celui mesuré en E9 (`log/v6-e9-socle.log`) : E11 n'ajoute **aucun** test et ne fait
  bouger **aucun** compte, ce qui est **contrôlé par l'égalité des deux relevés** et non affirmé.
- Build : **75** routes `/api` (71 → 75, les 4 nouvelles voies de la feature) ; sonde de surface : **0** opération
  monétaire dans les composants, **0** import hors liste blanche.
- Modèle : `drizzle/0031_pricing_engine.sql` — **10** tables additives (non 11, la onzième du document de chaîne
  était l'**échéance de deal**, qui appartient à `C-123`), `EXCLUDE USING gist`, index partiel,
  `margin_chk BETWEEN 0 AND 9999`, `share_chk 1..10000`, `RATE_CARD_IMMUTABLE` **sans voie d'écriture en place**.
  Journal **reconstruit par dérivation** puis `--check` vert — la règle issue de `specs/048` s'applique ici
  sans dérogation.
- Base de l'atelier : **rien de créé**. Sonde `log/v6-probe-0031.log` : **7/7 ABSENTES**, `erp_rate_cards`
  **0 colonne**. **Effet persistant d'une sonde, dit au lieu d'être tu** : `btree_gist 1.8` est **désormais
  installée** dans la base de l'atelier (la sonde annoncée « lecture seule » a écrit cet objet) ; `0031` le
  déclare donc `CREATE EXTENSION IF NOT EXISTS` et la dépendance est **dite dans le DDL** plutôt qu'héritée
  d'un accident.

---

## 4. Les huit portes (formes validées, aucune garde affaiblie)

| # | Porte | Mesure | Log |
|---|---|---|---|
| G1 | `npx tsc --noEmit` (cache supprimé avant le relevé) | 1ʳᵉ jouée **EXIT 2** → après correction **EXIT 0, 0 octet**, rejouée **à froid** | `log/v6-e11-tsc.log`, `log/v6-e11-tsc-cold.log` |
| G2 | `npx eslint src --ext .ts,.tsx` | **0 erreur · 48 warnings** (51 avant nettoyage de la feature elle-même) | `log/v6-e11-eslint.log` |
| G3 | `node_modules/vitest/vitest.mjs run` **sans** `--env-file` | **2936 passed / 22 skipped / 0 failed** | `log/v6-e11-socle.log` |
| G4 | intégrations **avec** `--env-file`, 4 fichiers nommés | **4 fichiers · 22 passed** | `log/v6-e11-integration.log` |
| G5 | `node scripts/race-atomicity.mjs` | **9 PASS / 0 FAIL**, résidu nettoyé | `log/v6-e11-race.log` |
| G6 | `audit-catalogue-evidence` | **`total : 0`** · 30 / 187 / 173 | `log/v6-e11-catalogue.log` |
| G7 | `next build` **sans** `--env-file` | **`BUILD_EXIT=0`**, 75 routes `/api`, sonde 0 calcul client | `log/v6-e11-build.log`, `log/v6-e11-probe.log` |
| G8 | suite Playwright **entière** | **86 passed / 4 skipped / 0 failed**, `PW_EXIT=0` | `log/v6-e11-playwright.log` |

Les **4** skipés de G8 sont `e2e/prod-serve-smoke.spec.ts` (P072 : ils exigent un artefact **servi**, pas un
serveur de dev) — ce ne sont **pas** des skips de la feature.

---

## 5. Ce qui manque, et pourquoi cela manque

**Un seul bloqueur, et il n'est pas de l'exécution : c'est un acte qui appartient au propriétaire.**

- `tasks.md` **T008** (case ouverte depuis l'admission) : appliquer `drizzle/0031_pricing_engine.sql` à la base
  Neon de l'atelier **exige une confirmation explicite consignée avec sa date**. Elle n'est pas consignée.
- Sans ces **10** tables : **T025** (preuve live) ne peut jouer **aucune** assertion, **T027**/**T028** (les deux
  E2E) écriraient dans le vide, donc `SC-001` (modèle en base), `SC-004` (preuve live 100 % jouée, résidu 0,
  cloisonnement lu depuis un tenant voisin) et `SC-005` (parcours navigateur des deux écrans) restent suspendues.
- Ce que l'unité **n'a pas fait** pour contourner : aucune écriture de DDL tentée « pour voir », aucun tenant
  éphémère utilisé pour **simuler** l'application d'une migration (un tenant éphémère prouve une mécanique, pas
  un modèle), aucun statut de catalogue monté à `PROVEN-LIVE` alors que l'invariant `I3b` aurait exigé un
  artefact exécuté, aucun `describe.skip` déguisé en preuve.
- **La demande, en une ligne** : « j'applique `0031` à la base de l'atelier ? » — avec sa date, elle débloque
  T008, T025, T027, T028, et le label. **`specs/044` (C-123) butera sur le même mur** : il écrit dans
  `crm_deals` (remplacement d'un `CHECK` existant) et dans l'outbox.
  → **CORRIGÉ LE 04/11/2026, en place, avec son motif (invariant 14) :** la demande a été faite **en une seule
  fois pour les deux actes**, et la réponse est **« Les deux, 0031 puis 0032 »**. Les deux actes sont joués, les
  quatre cases sont rendues, et `specs/044` n'a pas buté sur le mur : il a reçu le **même** acte le **même** jour.
  Ce qui **reste** hors service n'est pas un bloqueur de base : **aucun change connecté**, **`Production web`
  (`specs/042`) ne consomme pas encore le moteur**, et **la recette humaine des deux écrans n'est pas jouée**.
  Tout le détail est en **§ 10**.

---

## 6. Accidents consignés (tous sont de mon fait, sauf la ligne finale)

1. **`tsc` vert sur cache.** La porte E9 avait rendu « EXIT 0, 0 octet » alors que `scripts/verify-pricing-live.ts`
   portait une erreur `TS2345` : `incremental: true` + `tsconfig.tsbuildinfo` (ignoré par `.gitignore:40`) ont
   rendu le relevé **non refaisable à l'identique**. Contre-mesure **jouée** : suppression du cache puis rejeu
   **à froid**. Leçon : une porte `tsc` se dit **froide** ou ne se dit pas.
2. **`next build` joué avant Playwright.** Les deux partagent `.next` ; le build refroidit le serveur de dev et
   fabrique un rouge sur un écran **vert la veille** (`p062-company-settings.spec.ts:263`). Portée au
   `GUIDE-PREUVES` § 4.7 + checklist n° 7.
3. **Une tentative d'isolation qui n'a rien mesuré.** Vouloir rejouer `p062` seul sur `:3788` : Next 16
   n'autorise **qu'un** serveur `dev` par dossier → `Another next dev server is already running`,
   `ECONNREFUSED ::1:3788`, `1 failed (0 ms) · 5 did not run`. J'écris ce que ce relevé **n'est pas** : il n'est
   **ni** la preuve d'une régression **ni** celle de son absence. Attribution faite autrement, sur serveur chaud
   (**11 passed**), puis suite entière (**86 / 4**).
4. **Deux fois la même erreur de périmètre d'assertion, dans ma propre correction.** (a) Le test `lot18`
   attendait `Étapes réussies : 2/2` — un chiffre **deviné** d'une course ; remplacé par le compte **lu** au
   journal persisté, plus une garde anti-gonflage. (b) En corrigeant (a), j'ai sorti
   `not.toContain("Mission complete")` du garde d'état : une mission **légitimement** `succeeded` rougissait
   pour une phrase honnête. Le garde est revenu dans son périmètre, avec le motif écrit **dans le fichier**.
5. **Garde de population du catalogue rouge, corrigée sans l'élargir.** `catalogue.test.ts:40` comptait
   « 28 historiques » et a rendu **29** dès que `#29` a existé. Correction : la plage historique reste
   **1–28**, `#29` est compté **à part**, et une assertion **nouvelle** interdit un second `29` ; l'autorisation
   est **nominative** (`legacyNumber === 29 && id === "services-pricing"`), pas une plage élargie. Six compteurs
   `29 → 30` tenus par test.
6. **Deux imports et un paramètre sans destinataire.** `eslint` nommait 3 warnings dans
   `src/lib/services/store.ts`. Vérifié d'abord (`drizzle/0031:349-365`) : `erp_pricing_settings` n'a **aucune
   colonne d'auteur**. Le `principalId` descendu aurait **ressemblé** à une piste d'audit sans l'être :
   supprimé, avec le motif écrit dans la route.
7. **Outillage d'édition (écrit, pas effacé).** (a) Un remplacement multi-lignes en Python a rendu **0
   occurrence** sans crier — refait motif par motif. (b) Le shell a dépouillé des guillemets doubles et produit
   `e.id === services-pricing` — repatché à l'éditeur. (c) Une édition de `specs/REGISTRE.md` a inséré un `|`
   parasite et un chemin `specs/src/components/…` dans un tableau de § P067 — corrigé sur place, colonnes
   revérifiées. (d) **Ce jour** : l'insertion de la section `### C-122` de `specs/CHANTIERS.md` avait pour ancre
   le titre `## 4. Historique — chantiers clos` et ne l'a **pas rendu** → le fichier est resté un instant
   **dépourvu de § 4** ; le contrôle structurel (`grep -nE "^#{2,3} "`) l'a trouvé, le titre est restauré, et la
   leçon est actée : **contrôler la structure après avoir écrit, pas seulement relire ce qu'on a écrit.**
   (e) La première branche ajoutée à la sonde de totaux testait `/IMPL.CMENT/` là où la cellule écrit
   `IMPLÉMENTÉ` → classement en `autre` **persistant** ; regex corrigée (`/IMPL.MENT/`), sonde rejouée.
8. **04/11 — un plantage en cours d'acte, après l'acte.** `scripts/apply-0031.mjs` s'arrête sur
   `TypeError: (intermediate value) is not iterable` à sa ligne **219** : j'avais écrit `const [a] = await tente(…)`
   là où `tente` rend **une ligne**, pas un tableau. Ce qui est grave et ce qui ne l'est pas : le plantage est
   **après** les 25 instructions jouées, **après** `RECORDED hash=02764c063181` et **après** la relecture
   structurelle — le modèle était donc **en base**, et seule la fin de l'épreuve après-acte manque au premier log.
   La correction est **dans le script** (`const a = await tente(…)`), puis **rejeu** : le script prend le chemin
   `SKIP — déjà enregistrée et déjà en structure, AUCUNE instruction rejouée`, **rejoue** l'épreuve complète et
   rend `0031 : PREUVE OK`, `APPLY_EXIT=0`. Leçon : un acte qui plante à mi-course **ne se rejoue pas à la main**,
   il se rejoue **par le même script** — c'est le `SKIP` sur le même hash qui prouve qu'aucune instruction n'a
   été tapée deux fois.
9. **04/11 — deux rougeurs qui n'étaient pas des défauts de la feature, et que je n'ai pas laissées passer pour
   telles.** (a) `e2e/settings-pricing.spec.ts` : le bouton « Poser les marges » restait **désactivé** après la
   saisie. Sonde (`log/v8-probe-pricing-strictmode.log`) : le montage émet **4** requêtes
   (`GET /api/settings/pricing` **deux fois**, `…/rate-cards` **deux fois**, double montage React 19) et la
   seconde réponse **resemeait** le formulaire par-dessus la saisie — **dédef de l'écran**, pas du test, réparé
   dans le produit par `reseedOnReload` (`PricingSettingsPanel.tsx:237`, helper **déjà** éprouvé par la feature
   027). (b) `e2e/erp-services.spec.ts` : `getByLabel("prestation", { exact: true })` ne trouvait rien. Deux
   sondes disent pourquoi : l'ARIA rend `combobox "prestation"` (nom propre) mais le `<label>` **englobe** son
   `<select>` et son texte complet vaut `"prestation— choisir —"` — `exact` juge donc le markup, pas l'écran.
   J'ai d'abord **ajouté un `id`** au `<select>` pour faire passer `exact`, mesuré que ça ne réparait rien pour
   l'utilisateur, puis **retiré l'`id` du produit** et lâché `exact` dans le test **seulement** (la recherche
   Playwright reste stricte : deux étiquettes candidates la feraient échouer). Le motif est écrit dans le fichier.
10. **04/11 — une casse faite en nettoyant une porte, trouvée par la porte d'après.** Pour ramener `eslint` à sa
    borne (48 warnings), je supprime la déclaration `let token = ""` de `e2e/erp-services.spec.ts` — mais il
    restait **une affectation** `token = who.token;` plus bas, que `no-unused-vars` ne signalait pas. Le
    `tsc --noEmit` **à froid** suivant rend `error TS2304: Cannot find name 'token'`, `TSC_EXIT=2`. Autrement :
    la porte large a **raté** ce que la porte froide a **attrapé**, et l'ordre des portes n'est pas décoratif.
    Corrigé en supprimant l'affectation morte (`log/v8-gate-tsc-froid-2.log` → **0 ligne, EXIT 0**), et la leçon
    rejoint la règle déjà écrite au § 6.1 — **une porte `tsc` se dit froide ou ne se dit pas.**

---

## 7. Ce que cette unité ne dit PAS

- Elle ne dit pas qu'un prix a été **calculé en base** : **0** ligne écrite, **0** version de prix posée.
  → **FAUX depuis le 04/11** : la preuve live `log/v8-verify-pricing.log` écrit et relit famille, prestation,
  carte, **replacement à date** et **22 assertions jouées, 0 rouge**, résidu compté à 0 ; et `e2e/erp-services.spec.ts`
  pose une **version de prix** par l'écran. Ce que l'unité **ne dit toujours pas** : qu'un prix a été calculé
  **pour un client réel** — toutes les lignes écrites l'ont été dans des tenants éphémères de preuve.
- Elle ne dit pas que le devis d'un client réel a été chiffré, ni que `Production web` (`specs/042`) consomme
  déjà le moteur.
- Elle ne dit pas que `SC-001`, `SC-004`, `SC-005` sont tenues, et ne dit pas que le moteur est `PROVEN-LIVE`.
  → **Régularisé le 04/11, et la distinction reste** : les trois SC sont **tenues par mesure** (acte joué et relu
  en base, `log/v8-apply-0031.log` ; preuve live 22/22 ; deux parcours navigateur verts), donc le statut du
  registre passe à **LIVRÉE‑PROUVÉE**. Ce que le label **ne dit pas** : que le moteur est **en service pour
  l'atelier de démo** (les écritures de preuve sont dans des tenants éphémères, détruits), qu'aucun change n'est
  connecté, ni que `#29` est **consommé** par `Production web`.
- Elle ne dit pas qu'**aucun** change n'est connecté : un taux de change entrant est une **donnée apportée**,
  jamais un appel — et il n'y a **aucun** connecteur de change.
- Elle ne **certifie** rien de comptable ni de fiscal : le moteur calcule, il ne garantit pas la légalité d'un
  devis.
- Elle ne dit pas que `specs/044` est ouvert. La frontière est **réciproque** et écrite des deux côtés : les
  montants de `044` viennent de `#29`, l'**échéance de deal** n'est pas livrée ici.
  → **Les deux unités sont jouées le même jour** (0031 **puis** 0032, 04/11) ; la frontière, elle, **ne bouge pas**.
- Elle ne dit pas que les écrans sont **recette humaine** : ils sont rendus et testés hors navigateur ; la
  cérémonie navigateur est précisément ce que W1 débloque.
  → **La cérémonie navigateur est jouée depuis le 04/11** (`e2e/settings-pricing.spec.ts`,
  `e2e/erp-services.spec.ts`, Playwright réel, **sans interception**), et **la recette humaine ne l'est pas** :
  une validation de la lisibilité des deux écrans par le propriétaire reste à faire.

---

## 8. Effet sur l'écran (invariant 11)

Deux surfaces **apparaissent**, et rien d'existant ne change de comportement :

1. **Réglages › Paramétrage tarifaire** — une carte de taux se lit « à compter du … — **ouverte** » ou « à
   compter du … à … **exclus** » ; neuf actions sont possibles à l'écran mais **deux** seulement sont légales
   côté serveur (clôturer **puis** remplacer) ; la marge cible se pose en **bps** par famille, la devise du
   tenant aussi ; un refus du serveur s'**affiche** avec son libellé — traduit par le module qui l'émet, pas
   réinventé par l'écran.
2. **ERP › onglet « Prestations »** — liste, création, et un **chiffrage** dont le total affiché est **relu du
   serveur** ; l'onglet est absent si `erp:read` manque, et l'absence est **dite**, jamais une liste vide.

Aucune interface ne propose « modifier le tarif » : le geste D14 (remplacer à compter d'une date) est le seul
chemin, et il est écrit **dans le code du moteur** autant que dans l'écran.

---

## 9. Gouvernance

**Aucun commit, aucun push** (principe VII / G12) — la régularisation des registres de cette unité reste dans
l'arbre de travail, comme tout le reste depuis le début de la campagne.
**Aucune valeur de `.env.local` lue ni affichée** : uniquement des longueurs, des noms et des compteurs.
**Aucune garde affaiblie** pour faire changer un compte : les trois rougeurs de cette unité (G1, G2, G8×2) ont
été **attribuées par mesure** avant toute correction, et la garde du catalogue a été **resserrée**, pas
relâchée.
**Aucune écriture en base** sans l'acte W1 confirmé et daté par le propriétaire. *(Cette dernière phrase est
l'état du 03/11 ; l'acte a été confirmé le **04/11** et joué — la section **10** dit ce qui a changé et ce qui
reste écrit.)*

---

## 10. Régularisation du 04/11/2026 — l'acte W1 est joué, les trois preuves sont rejouées

**Ce qui a débloqué l'unité n'est pas de l'exécution : c'est un acte du propriétaire, et il est consigné avec sa
date et sa phrase.** À la question « j'applique `0031` et/ou `0032` à la base Neon de l'atelier ? », réponse :
**« Les deux, 0031 puis 0032 »** (04/11/2026). L'ordre demandé est respecté : `0031` d'abord (cette unité),
`0032` ensuite (`specs/044`). La date et la phrase sont portées dans `specs/043/tasks.md` **T008**, dans
`specs/044/tasks.md` **T010**, dans l'en-tête des deux scripts d'acte, et dans les deux registres.

**Les quatre cases qui étaient « BLOQUÉ, cause mesurée » sont maintenant rendues par l'exécution, et les phrases
d'avant restent écrites avec leur date** (invariant 14 — une case bloquée n'est pas une case honteuse, c'est la
mesure de ce qui manquait) :

| Case | Ce qu'elle disait | Ce qu'elle rend le 04/11 |
|---|---|---|
| **T008** (l'acte) | « accord non consigné » | `scripts/apply-0031.mjs` : **25** instructions `OK`, `RECORDED hash=02764c063181`, structure relue **10/10 tables** et leurs colonnes comptées, `EXCLUDE USING gist` **constaté en base**, `btree_gist` installée ; 2ᵉ course **tout `SKIP`**, même hash, **`APPLY_EXIT=0`** (`log/v8-apply-0031.log`, `log/v8-apply-0031-rejeu.log`) |
| **T025** (preuve live) | « préflight 10/10 absentes, **0** assertion jouée, sortie 3 » | le **même** script, préflight désormais **`0 / 10`** : **22 assertions jouées, 0 rouges**, cinq mouvements atteints, **cinq refus nommés**, voisin qui ne voit **rien**, résidu **0** (`log/v8-verify-pricing.log`) |
| **T027** (E2E Réglages) | « bloqué W1 » | **1 passed (15,7 s)** (`log/v8-t027-e2e-rejeu.log`) — après une **rougeur d'écran** corrigée dans le produit, pas dans le test (§ 6.8) |
| **T028** (E2E ERP › Prestations) | « bloqué W1 » | **1 passed (7,9 s)** (`log/v8-t028-e2e-2.log`) — après une **rougeur d'étiquette** attribuée par deux sondes (§ 6.9) |

**Comptes agrégés rejoués le 04/11, après acte** (formes inchangées, rien de rattrapé à l'arraché) :
`tsc --noEmit` **à froid** (`tsconfig.tsbuildinfo` supprimé avant le relevé) → **0 ligne, EXIT 0**
(`log/v8-gate-tsc-froid-2.log`) · `eslint` → **0 erreur, 48 warnings** = la borne d'avant-unité reprise
(`log/v8-gate-eslint-3.log`) · socle `vitest` → **3146 passed / 22 skipped / 0 failed** (254 fichiers),
**identique** au relevé de `specs/044` : cette unité n'a **pas** fait bouger le socle en rejouant ses preuves ·
**Playwright entière** → le relevé est **partagé** avec `specs/044` **T034** et n'est crédité à aucune des deux
features : **90 passed / 4 skipped / 0 failed / 0 did not run**, `PW_EXIT=0`, **3,1 m**
(`log/v8-socle-playwright-rejeu.log`). Décompte du delta contre les **86** d'avant-unité : **+4**, et les **4**
sont nommément les specs de ces deux unités — `settings-pricing P1` **16,8 s**, `erp-services S1` **11,0 s**
(cette unité) · `crm-relances R1` **26,7 s**, `erp-installments E1` **23,3 s** (`specs/044`). Les **4** skips
restent les **mêmes** (`e2e/prod-serve-smoke.spec.ts`), vérifié dans le log et non supposé.

**Ce que le statut devient.** `SC-001` (modèle en base), `SC-004` (preuve live 100 % jouée, résidu 0,
cloisonnement lu depuis un voisin) et `SC-005` (parcours navigateur des deux écrans) sont **tenues** : les trois
ont un log, un compte et une commande. Le label **LIVRÉE‑PROUVÉE** est donc écrit dans `specs/REGISTRE.md` et
`specs/CHANTIERS.md` — non pas parce que « tout marche », mais parce que les trois exigences qui le refusaient
sont **mesurées tenues**. Trois choses **restent hors service et sont dites comme telles** : **aucun change
connecté** (un taux entrant est une donnée apportée), **aucune consommation par `Production web`** (`specs/042`
ne consomme pas encore `#29`), et **la recette humaine n'est pas jouée** — les deux écrans sont passés par
Playwright, pas par un œil.

**Trois accidents de plus, consignés au § 6 (points 8, 9 et 10)**, et l'un d'eux est une casse que j'ai faite
en nettoyant une porte — le détail y est, avec la mesure qui l'a trouvée.

**Huit portes rejouées après l'acte, et le catalogue révisé par la mesure (04/11, fin de journée).** Les quatre
portes qui n'avaient pas été rejouées le sont avec les formes exactes des logs d'avant : **G4** intégrations avec
`--env-file` → **4 fichiers · 22 passed · 0 failed**, `INT_EXIT=0`, **0** chaîne de connexion affichée
(`log/v8-gate-g4-integration.log`) · **G5** `race-atomicity` → **9 PASS / 0 FAIL**, `RACE_EXIT=0`, résidu nettoyé
(« Deleted 8 test records ») (`log/v8-gate-g5-race.log`) · **G6** `audit-catalogue-evidence` → **`total : 0`**
(`log/v8-gate-g6-catalogue.log`) · **G8** `next build` **après** la porte navigateur → `✓ Compiled successfully
in 41s`, `BUILD_EXIT=0`, **77** routes `/api` (`log/v8-gate-g8-build-apres-catalogue.log`). Le socle `vitest`
rejoué **après la révision catalogue** rend de nouveau **3146 passed / 22 skipped / 0 failed**
(`log/v8-socle-vitest-apres-catalogue.log`) et `tsc --noEmit` **à froid** rend **0 ligne**
(`log/v8-gate-tsc-apres-catalogue.log`), `eslint` **0 erreur · 48 warnings** (`log/v8-gate-eslint-apres-catalogue.log`).

**`#29` passe à `PROVEN-LIVE` — et c'est l'audit qui le rend, pas l'agent qui le décrète.** La ligne du § 1 qui
disait `IMPLEMENTED` / `UNIT-PASSED` reste lisible avec sa date et son motif : sa prémisse était un acte W1 non
consigné — acte **joué le 04/11**, donc la prémisse est levée. Les preuves ajoutées à l'entrée sont **des chemins
du dépôt qui existent** —
`scripts/apply-0031.mjs`, `e2e/settings-pricing.spec.ts`, `e2e/erp-services.spec.ts` — et la garde
`evidence.test.ts` (« les chemins cités par un moteur PROVEN-LIVE existent ») est **verte** :
**121 passed** sur les 6 fichiers de catalogue (`log/v8-catalogue-statuts-revision.log`). L'audit rejoué après la
révision rend **31** moteurs · **221** preuves · **207** chemins exact · **`PROVEN-LIVE` 26** (contre **24** avant)
· `total : 0` (`log/v8-gate-g6-catalogue-revision.log`). Les **limitations sont réécrites pour dire ce qui manque
encore** — aucun connecteur de change, aucune consommation par `Production web`, recette humaine non jouée,
périmètre `specs/044` — et **non** pour célébrer ce qui vient d'être débloqué.

