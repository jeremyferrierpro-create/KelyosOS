# Implementation Plan — 044 · Pipeline borné, relances gouvernées et échéancier (C-123 / P068)

**Spec** : [`spec.md`](spec.md) · **Checklist** : [`checklists/requirements.md`](checklists/requirements.md)
**Registres** : `specs/REGISTRE.md` § P068 · `specs/CHANTIERS.md` C-123 · **Écrit le 03/11/2026, avant toute exécution.**

## 1. Ce que le plan tient pour acquis (mesuré, pas supposé)

Six faits **lus** ce jour, trois contre la base (`log/v7-probe-pipeline.mjs` → `log/v7-probe-pipeline.log`,
`PROBE_EXIT=0`, lecture seule), trois contre le dépôt :

1. **La borne existe.** `crm_deals_stage_chk` est **vivant** en base (`pg_constraint`, **17** contraintes sur
   la table) et liste `new · qualified · proposal · negotiation · won · lost`. Il est écrit à **trois** endroits
   qui doivent bouger ensemble : `drizzle/0017_crm_governed.sql:73`, `src/lib/db/schema.ts:1079-1082`,
   `src/lib/crm/pipeline.ts:16`. **Donc** : `DROP CONSTRAINT` puis `ADD CONSTRAINT` — une écriture
   **non additive**, et un acte à faire approuver (**D-1** de la spec).
2. **Le planificateur n'existe pas, et la relance non plus.** `crm_followups` **ABSENTE**, `crm_activities`
   **ABSENTE**, **0** table homonyme. Dans `src/`, les **14** occurrences de `relance` sont des
   **interdictions** écrites (`ServerNotifications.tsx:26`, `api/notifications/route.ts:8-13`, catalogue
   engines `:868` et `:919`). Le dépôt a **choisi** de ne pas relancer ; cette unité change le **modèle**, pas
   la **posture**.
3. **Le contenant de l'échéance manque, le rattachement au document existe.** `erp_documents` (35 colonnes)
   porte `due_on` **une** fois ; `erp_payments.document_id` est `NOT NULL` avec FK composite `RESTRICT`
   (`schema.ts:1310-1327`). Il manque **la ligne d'échéance** et **le lien règlement ↔ ligne**.
4. **`#29` a déjà livré la moitié du modèle d'encaissement.** `drizzle/0031:163` `erp_payment_terms`,
   `:176` `erp_payment_term_lines`, et surtout `src/lib/pricing/schedule.ts` qui **exporte déjà** la garde de
   somme (`assertScheduleLines`, parts = **exactement** `BPS_FULL` 10 000, positions uniques, XOR part/montant)
   et le découpage exact (`scheduleAmounts`, solde à la dernière ligne, égalité au centime). **Ce plan ne
   réécrit pas ces deux fonctions : il les rappelle.** Son propre commentaire dit que « l'échéance portée sur
   une affaire » est `specs/044` — la frontière est donc **écrite d'avance dans le code**.
5. **La règle de l'état dérivé est déjà édictée.** `src/lib/erp/schedule.ts:1-20` : le règlement et le retard
   ne sont **pas stockés** (« Les stocker produirait une écriture qui ment le lendemain »), et
   `src/lib/notifications/signals.ts` les **rappelle** sans les réécrire (`signals.delegation.test.ts`).
   Le plan **prolonge** cette règle (D-5 de la spec) au lieu de la contourner par une colonne `status`.
6. **Journal et ordre.** `drizzle.__drizzle_migrations` : **28** enregistrements, max **28** → la nouvelle est
   **`0032`**. Le journal est **dérivé** par `scripts/build-journal.mjs` et gardé par `journal.test.ts`
   (invariant 13) ; `btree_gist` est **installé** en base depuis la sonde de `C-122` (fait consigné au rapport
   de clôture), ce qui n'est **pas** requis ici.

## 2. Architecture de l'unité

### 2.1 Modèle additif + **un** remplacement — `drizzle/0032_pipeline_followups_schedules.sql` (FR-001)

| objet | contenu | gardes |
|---|---|---|
| `crm_followups` | `id`, `tenant_id`, `deal_id`, `channel`, `due_on`, `template_code`, `title`, `notes`, `completed_on`, `result`, `mail_outbox_id`, `created_by`, `decided_by`, `created_at`, `updated_at` | `UNIQUE (tenant_id, id)` ; FK composite `(tenant_id, deal_id) → crm_deals(tenant_id, id)` `CASCADE` ; FK composite `(tenant_id, mail_outbox_id) → kernel_mail_outbox(tenant_id, id)` **`SET NULL (mail_outbox_id)`** (invariant **12** : la forme **qualifiée par colonne** est une règle de modèle, et le `SET NULL` non qualifié nullerait `tenant_id` `NOT NULL` — les deux index uniques existent déjà, `schema.ts:2005` et `0031:54`) ; `channel IN ('mail','tel')` ; `result` **NULL ou** dans la liste fermée ; **pairing** `(completed_on IS NULL) = (result IS NULL)` (la même forme que le `CHECK` de l'outbox avec `decided_at`) ; `title 1..200`, `notes ≤ 2000` ; index partiel `WHERE completed_on IS NULL` sur `(tenant_id, due_on)` |
| `erp_document_installments` | `id`, `tenant_id`, `document_id`, `label`, `position`, `percent_bps`, `amount_cents`, `trigger_kind`, `due_on`, `source_terms_code`, `created_at`, `updated_at` | `UNIQUE (tenant_id, id)` ; `UNIQUE (tenant_id, document_id, position)` ; FK composite `(tenant_id, document_id) → erp_documents(tenant_id, id)` `CASCADE` ; **XOR** `CHECK ((percent_bps IS NOT NULL) <> (amount_cents IS NOT NULL))` ; `percent_bps 1..10000` ; `amount_cents > 0` ; `trigger_kind IN ('on_acceptance','on_delivery','date')` ; `trigger_kind <> 'date' OR due_on IS NOT NULL` ; **`source_terms_code` est une trace sans FK** (D-4 : `erp_payment_terms` vit dans `0031`, non appliqué — une FK rendrait `0032` **dépendant** de l'acte `0031`, ce que D-6 refuse ; et une échéance **se gèle**, invariant **6**) |
| `erp_payments` | + `installment_id uuid NULL` | FK composite `(tenant_id, installment_id) → erp_document_installments(tenant_id, id)` **`RESTRICT`** : un règlement garde son lien, et effacer une échéance rapprochée est **refusé**, pas cascaded. `ADD COLUMN IF NOT EXISTS` + `DROP/ADD CONSTRAINT IF EXISTS` (patron mesuré de `0031:371-377`) |
| `crm_deals` | **aucune colonne touchée** | `DROP CONSTRAINT IF EXISTS crm_deals_stage_chk` puis `ADD CONSTRAINT … CHECK (stage IN (10 valeurs))`. Les **0** ligne de la table (mesuré § 1.8 de la spec) rendent l'opération sans revalidation de données ; le `NOT NULL` et le `DEFAULT 'new'` sont **intacts** |

Et une ligne **de dépendance assumée, écrite dans le fichier** : `CREATE UNIQUE INDEX IF NOT EXISTS
crm_deals_tenant_id_unique_index` (le **même** que `0031:54`), parce que la FK de `crm_followups` en a besoin
et que `0032` ne doit pas **conditionner** son application à l'acte `0031` (**D-6**).

### 2.2 Modules purs — six fichiers, et **zéro** arithmétique dupliquée (FR-002…FR-007)

| fichier | responsabilité | rappelle (ne réécrit pas) |
|---|---|---|
| `src/lib/crm/pipeline.ts` (étendu) | `DEAL_STAGES` **10** valeurs, `OPEN_STAGES` 7, `DEAL_STAGE_LABELS`/`PROBABILITY` complétés, `canTransition` **étendue**, `isRelanceStage`, `relanceRank`, `nextRelanceStage` | — (autorité unique des étapes, déjà testée par `pipeline.test.ts`) |
| `src/lib/crm/followups.ts` | `FOLLOWUP_CHANNELS`, `FOLLOWUP_RESULTS`, `RELANCE_TEMPLATES` (listes **fermées**, libellés français), `dueStateOf({dueOn, completedOn, todayIso})` → `done`/`scheduled`/`overdue` **dérivé**, `assertFollowupInput`, `assertNotFutureForExecution` (une relance à date future **n'est pas exécutable**), `plannedNextRelance(dealStage, lastDoneOn, policy)` | `isIsoDate` (`crm/pipeline.ts`), `daysBetween`/`addDaysIso` (`erp/schedule.ts`) |
| `src/lib/crm/relance-policy.ts` | la **forme** de D-3 : `RelancePolicy = { mode: "per_case" \| "pre_approved", maxRelances, intervalDays, templateCode }`, résolution **pure** injectée, défaut `per_case` **et** refus d'automatiser si la politique n'est pas **signée** (trace d'auteur + date) | — |
| `src/lib/crm/followup-message.ts` | suivre → **contrat** d'une ligne d'outbox : sujet et corps **bornés** issus du modèle + titre du deal + libellé d'étape ; `dedupeKey` déterministe ; **aucune** I/O, aucun `fetch`, aucune lecture d'environnement | `dealStageLabel` (`crm/pipeline.ts`) |
| `src/lib/erp/installments.ts` | **construire** un échéancier de document : lignes → `assertScheduleLines` → `scheduleAmounts`, résolution des dates par déclencheur (`on_acceptance` → date **posée** par l'humain ou `due_on` nul tant que l'acceptation n'est pas survenue ; `on_delivery` idem ; `date` → `due_on` obligatoire), contrôle de somme contre `total_cents`, refus nommé | **`pricing/schedule.ts`** (`assertScheduleLines`, `scheduleAmounts`), **`pricing/money.ts`** (`bpsOfCents`, `sumCents`), `erp/money.ts` |
| `src/lib/erp/reconcile.ts` | état **dérivé** d'une échéance (payée / partielle / solde), capacité restante par échéance, « l'acompte est-il encaissé ? » (FR-008), trop-perçu = anomalie **dite** | **`erp/schedule.ts`** (`settlementOf`, `isOverdue`, `overdueDays`, `outstandingCents`, `daysBetween`, `todayIsoUtc`) |

Un septième étage, **additif** : `src/lib/notifications/signals.ts` reçoit `fromFollowups` et
`fromInstallments` (mêmes règles que `signals.delegation.test.ts` : les nombres viennent des fonctions
rappelées ; contenus bornés et **non sensibles** — un libellé, une date, un nombre de jours, **jamais** un
montant).

**Garde de non-duplication** : un test **compare** le rendu de `reconcile.ts` à celui de `erp/schedule.ts` sur
les mêmes entrées (patron mesuré `signals.delegation.test.ts`), et un second atteste qu'aucun module nouveau
de `src/lib/crm` ou `src/lib/erp` ne déclare de `fetch`, de `fs`, de `process.env` ni de `new Date()` autre
que celui **reçu en paramètre** (`todayIsoUtc(now)`).

### 2.3 Routes gouvernées (FR-010) — **deux** voies nouvelles, **une** voie existante enrichie

- `src/app/api/crm/followups/route.ts` — `GET` (liste par deal, `crm:read`), `POST` (programmer, `crm:write`),
  `PATCH` (clore par un résultat, **et** poser `decided_by` ; la relance `mail` appelle **la voie outbox
  existante**, jamais un envoi), `DELETE`. Patron mesuré de `src/app/api/crm/deals/route.ts` : collection +
  `id` dans le corps/paramètre, `runGuarded` + `resolveAuth(sessionBearer(req))` + `requireScope` +
  `assertTrustedOrigin`, refus dans l'enveloppe, succès au premier niveau.
- `src/app/api/erp/installments/route.ts` — `GET` (échéancier d'un document), `POST` (poser/regénérer
  l'échéancier **entier** en une transaction, refuse si une ligne est déjà rapprochée), `PATCH` (une ligne
  non rapprochée), `DELETE`. Portées `erp:read` / `erp:write`.
- `src/app/api/erp/payments/route.ts` — `POST` **additif** : un `installmentId` optionnel, validé, et le
  contrôle de capacité devient **par échéance** quand le lien est posé. **Aucune route d'encaissement
  parallèle** : invariant 2 (« un seul chemin d'écriture ») et le `over_capacity` existant (`:74-78`) est la
  garde qui mord.

**Aucune portée nouvelle** : `crm:read/write`, `erp:read/write`, `mail:read/write` sont mesurées dans
`src/lib/kernel/types.ts:72-102`. **Aucun endpoint d'envoi** : la décision d'un mail d'outbox reste à
`src/app/api/mail/[id]/route.ts` (et `:13` — « décider n'envoie rien »).

### 2.4 Écrans (FR-009) — trois surfaces, effet nommé, et pas un calcul client de plus

- `src/components/apps/Crm.tsx` — la vue pipeline (`tab === "pipeline"`, `buildPipelineView` **déjà** partagé
  client/serveur) affiche **sept** colonnes ouvertes au lieu de quatre ; la fiche d'affaire ajoute un bloc
  **Relances** : liste (canal, date, état **dérivé**), « programmer », « clore par un résultat ». Les
  options d'étape viennent de `allowedStagesFrom` — donc l'interface **grise** ce que le serveur refuse, sans
  règle locale.
- `src/components/apps/Erp.tsx` — sur le détail d'un document : **Échéancier** (lignes, part ou montant,
  déclencheur, date, état dérivé, somme **lue du serveur**), et le **total** n'est jamais recomposé à partir
  des champs du navigateur.
- `src/components/os/ServerNotifications.tsx` — les nouvelles **sorties** de `signals.ts` s'affichent dans la
  liste déjà gouvernée ; le fichier garde sa ligne écrite (`:26`) : **aucun bouton d'approbation, de relance
  ni d'exécution** n'est ajouté ici. Un signal **signale**.

**Ce qui n'apparaît pas, et est voulu** : pas de bouton « envoyer la relance » (l'envoi se **décide** dans la
voie outbox gouvernée, et le transport est `blocked`), pas de « démarrer la production » automatique.

### 2.5 Preuve live et E2E — **conditionnelles à l'acte D-1**, comme pour `C-122` la veille

- `scripts/verify-pipeline-live.ts` — cinq mouvements : créer deal + document de démo dans un tenant dédié →
  poser un échéancier (3 lignes, somme **exactement** 10 000 bps) → programmer une relance `mail` → relire
  l'**absence** de ligne d'outbox → rapprocher un règlement et relire l'état **dérivé**. Neuf refus
  nommés (étape hors liste, somme fausse, XOR violé, échéance payée réécrite, recul d'étape, relance à date
  future « exécutable », cross-tenant lu depuis un voisin, `result` sans auteur, suppression d'une échéance
  rapprochée). **Préflight qui s'arrête** si `crm_followups` est absente : **sortie 3, 0 assertion jouée**, et
  le log **dit** l'acte manquant (patron mesuré `log/v6-verify-pricing.log`).
  > **Phrase corrigée en place (T033, 04/11)** : ce § 2.5 annonçait le quatrième mouvement comme
  > « relire la ligne d'outbox en `approval_required` ». **Mesuré contre le module joué**, `scheduleFollowup`
  > n'écrit **aucune** ligne d'outbox — « programmer » pose **une** ligne `crm_followups` et rien d'autre
  > (invariant 4, et le docblock de `src/lib/crm/followups-store.ts:158`). Le mouvement écrit vérifie donc
  > **0 ligne** dans `kernel_mail_outbox` : c'est **plus fort** que la phrase du plan, et la phrase du plan
  > restait fausse telle quelle. Corriger ici, pas enterrer.
- **Deux** specs E2E (`e2e/crm-relances.spec.ts`, `e2e/erp-installments.spec.ts`) — écrites **après** l'acte,
  parce qu'elles écrivent dans des tables qui n'existeront pas avant. Le socle Playwright est **rejoué**, pas
  crédité à la feature.

### 2.6 Catalogue (FR-013)

Une entrée `pipeline-suivi-echeances`, **numéro rendu par la mesure** : au 03/11 l'audit rend **30** moteurs
et `legacyNumber` max **29**, donc **`#30` / 31ᵉ** — re-relevé à l'écriture, pas annoncé. Preuves `exact`
(module + migration + test + écran), statuts **dicités par la mesure**, limitations **nommant** ce qui reste
hors service (aucun envoi réel, aucun planificateur, échéancier non porté en base tant que l'acte n'est pas
joué). La garde de fraîcheur de `specs/041` s'applique.

## 3. Ordre TDD de l'unité

**Rouge avant verte, et la rougeur est jouée.** Pour chaque module : écrire le test qui **nomme** le refus,
le voir **rougir** sur l'implémentation absente, log archivé, puis implémenter et revoir vert. Pour la borne
d'étape : le test `relance_1` **rougit** contre `DEAL_STAGES` à six valeurs **avant** l'extension. Pour le
XOR de la ligne d'échéance : la rougeur est jouée **sans** base, donc c'est la garde **pure** qui rougit
d'abord, la contrainte SQL étant relue **après** l'acte.

## 4. Étapes engagées, et chiffres tenus

| Étape | Ce qu'elle livre | Preuve | Tests engagés |
|---|---|---|---|
| E1 | mesures de terrain **avant** écriture (base + dépôt), sonde lecture seule, résidu 0 | `log/v7-probe-pipeline.mjs` → `.log` (`PROBE_EXIT=0`) | 0 (sonde) |
| E2 | `pipeline.ts` étendu à **10** étapes + transitions de veille — rouge **jouée** | `log/v7-pipeline-rouge.log`, `log/v7-pipeline-vert.log` | **6** |
| E3 | `drizzle/0032_pipeline_followups_schedules.sql` + `schema.ts` additif + `DROP/ADD` du `CHECK` + journal dérivé | `log/v7-journal-check.log`, sonde de relecture `log/v7-probe-0032.log` | 0 |
| E4 | **l'acte** : application de `0032` à la base de l'atelier + relecture `pg_get_constraintdef` | `log/v7-apply-0032.log` | 0 — **conditionné à la confirmation datée du propriétaire (D-1)** |
| E5 | `followups.ts` (listes fermées, état **dérivé**, date future non exécutable, cadence) | `log/v7-followups-*.log` | **7** |
| E6 | `relance-policy.ts` + `followup-message.ts` (défaut `per_case`, bornes, `dedupeKey`, **aucune** I/O) | idem + garde d'absence d'I/O | **4** |
| E7 | `installments.ts` — **rappelle** `pricing/schedule.ts`, résout les déclencheurs, contrôle la somme contre `total_cents` | idem | **5** |
| E8 | `reconcile.ts` — état dérivé, capacité par échéance, acompte encaissé ; **test de non-duplication** contre `erp/schedule.ts` | idem | **5** |
| E9 | `signals.ts` additif (`fromFollowups`, `fromInstallments`) + bornage des contenus | idem | **3** |
| E10 | `crm/followups-store.ts` + `erp/installments-store.ts` (CAS, tenant en premier) + **trois** voies de route et leurs `route.test.ts` | `log/v7-gate-vitest.log` | **8** (401/403/422/refus, par voie) |
| E11 | trois écrans (CRM pipeline + fiche relance, ERP échéancier, notifications) | rendu testé hors navigateur + greps « aucun envoi », « aucun bouton d'exécution » | **2** |
| E12 | `verify-pipeline-live.ts` **100 % joué** + **2 E2E** + socle rejoué | `log/v7-verify-pipeline.log`, `log/v7-gate-e2e.log` | **2** specs — même condition que E4 |
| E13 | entrée catalogue **par la mesure**, huit portes agrégées, registres `P068`/`C-123`, totaux **par la sonde** | `log/v7-gate-*.log`, `log/v7-totaux.log` | — |

**Engagement chiffré : 13 étapes · 40 tests unitaires nouveaux minimum · 2 specs E2E · 1 preuve live.**
Deux étapes (**E4**, **E12**) sont **conditionnelles** : elles écrivent dans la base de l'atelier et exigent
la **confirmation datée du propriétaire**. La spec de `C-122`, close **la veille**, pose le même acte sous le
nom de **W1** — et **`0031` n'est toujours pas appliqué**. Cette unité **ne fait pas** semblant de croire que
ses tables existeront sans lui : la sonde **s'arrête** et **nomme**.

## 5. Écarts dits (avant l'écriture, pas après)

- **La borne était déjà là.** La ligne d'admission de P068 (« `stage` sans `CHECK` ») est **fausse**, re-mesurée
  et corrigée **en place** au REGISTRE. Conséquence de plan : la migration **n'est pas** purement additive,
  et `0032` doit être relu **contre la base** (`pg_get_constraintdef`), pas seulement contre `schema.ts`.
- **`quoted` → `proposal`.** D-2. Le mot du document de chaîne n'est pas le mot du dépôt ; renommer aurait
  réécrit trois lieux pour un synonyme.
- **Une table d'échéances, pas deux.** D-4. `docs/CHAINE-PRODUCTION-CLIENT.md` § 3 promet
  `erp_payment_schedules` + `erp_payment_schedule_lines` ; l'en-tête n'a **rien** à porter que le document ne
  porte déjà. La correction est à écrire **aussi** dans ce document à la clôture.
- **Dix étapes, pas huit noms.** `negotiation` (vivant, signé commercialement) reste ; la chaîne § 3 l'avait
  oublié.
- **`source_terms_code` sans FK.** D-6 + invariant 6 : la provenance d'un échéancier est **une trace**, pas
  une clef de résolution — même motif, même forme que `erp_document_lines.service_id` chez `C-122`.
- **Pas de colonne `status` sur les échéances.** Ce que la chaîne § 3 semblait demander (une échéance «
  payée » stockée) est **refusé** par la règle déjà édictée dans `erp/schedule.ts` ; l'état se **lit**.

## 6. Portes (FR-014), formes de commandes validées

Huit portes, formes **du `GUIDE-PREUVES`** (les mêmes que celles jouées pour `C-122` le 03/11) :

1. `npx tsc --noEmit` — **à froid** : `rm tsconfig.tsbuildinfo` d'abord (leçon jouée de `C-122`, le cache
   `incremental` a déjà rendu un « 0 octet » qui ne mesurait rien).
2. `npx eslint src --ext .ts,.tsx` — compte d'erreurs **et** de warnings comparé au relevé d'avant-unité
   (**0** erreur / **48** warnings au 03/11).
3. Socle `node_modules/vitest/vitest.mjs run` **sans** `--env-file` — relevé d'avant-unité : **2936 passed /
   22 skipped / 0 failed**.
4. Intégrations `node --env-file=.env.local node_modules/vitest/vitest.mjs run` sur les **4** fichiers nommés
   (`rag`, `login`, `session-lifecycle`, `fail-closed`).
5. `node scripts/race-atomicity.mjs` — **9 PASS / 0 FAIL** attendu ; c'est la porte qui regarde le CAS de
   clôture d'une relance et la pose d'échéancier en transaction.
6. `node node_modules/tsx/dist/cli.mjs scripts/audit-catalogue-evidence.ts` — `total : 0`.
7. Playwright `KELYOS_DEMO_ENABLED=1 node --env-file=.env.local node_modules/@playwright/test/cli.js test`.
8. `node node_modules/next/dist/bin/next build` **sans** `--env-file` — **après** la porte 7 : `next build` et
   `next dev` partagent `.next`, et jouer l'ordre inverse **fabrique** le rouge (leçon reçue le 03/11,
   `GUIDE-PREUVES` § 4.7).

## 7. Ce que ce plan ne fait PAS (scope guard)

Aucune **migration destructive** (pas de `DROP TABLE`, pas de colonne retirée ; le seul `DROP CONSTRAINT`
est **nommé** en FR-001 et immédiatement remplacé). Aucun **`drizzle-kit generate`** (4 snapshots pour 28
fichiers, acquis `specs/048`). Aucun **planificateur, cron ou réveil** (D-5). Aucun **envoi réel** et aucune
**implémentation de transport**. Aucun **encaissement automatique**. Aucun **prix inventé** : les montants
viennent de `#29` (frontière réciproque écrite dans les deux registres). Aucune **route d'envoi parallèle**.
Aucune **portée nouvelle**. **Aucun commit, aucun push** (principe VII / G12). **Aucune valeur de `.env.local`
lue ni affichée.**

## 8. Point d'engagement (écrit **avant** l'acte)

Je m'engage sur **13 étapes**, **40** tests unitaires minimum, **2** specs E2E et **1** preuve live, sur les
mesures de § 1 et aucune autre, et sur le fait que **E4** et **E12** ne sont **pas** jouables sans la
confirmation datée du propriétaire — la **même** demande que celle consignée à la clôture de `C-122`
(« j'applique `0031` à la base de l'atelier ? »), étendue ici à `0032`. Si un compte change, le **motif mesuré**
est écrit ; si une porte rougit, la cause est **jouée** avant toute correction ; si une garde dérange, on
**explique** et on **rejoue**, on ne l'affaiblit pas.
