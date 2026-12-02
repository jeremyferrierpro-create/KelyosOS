# Provenance du journal des migrations — unité P072 (`specs/048`)

Produit par `node scripts/build-journal.mjs --write`. Ce fichier est une **sortie** de l'unité,
pas une promesse : chaque date qu'il porte est accompagnée de sa source, et chaque trou est nommé.

## Ce que ce journal est, et ce qu'il n'est pas

`drizzle/*.sql` reste la **source du contenu** des migrations (décision D-1 de `spec.md`) ;
`_journal.json` n'apporte que l'**ordre**. Trois cas pour dater une entrée, dans cet ordre (D-3) :

1. la **base live** sait — un enregistrement de `drizzle.__drizzle_migrations` porte le même hash
   SHA-256 que le fichier → sa `created_at` (millisecondes) ;
2. sinon le **dépôt** sait → la date d'ajout du fichier (`git log --diff-filter=A --format=%at`) ;
3. sinon `when: 0`, **écrit comme tel** : un zéro visible vaut mieux qu'une date plausible.

## Pourquoi aucun snapshot n'est produit (D-2)

`drizzle/meta/` ne portait que **4** snapshots (`0000`–`0003`) pour 27 fichiers ; même `0004`, qui
**est** au journal, n'avait pas le sien. Un snapshot inventé depuis le `schema.ts` d'aujourd'hui
ferait de `drizzle-kit generate` une machine à **réécrire l'histoire** : les 23 migrations
suivantes seraient « conformes » à un état qui n'a jamais existé. Le dépôt se passe donc de
`generate` et compare des **empreintes de schéma** (`scripts/schema-fingerprint.mjs`), ce qui
n'exige aucun snapshot et n'invente rien.

## Trous de numérotation (dits, pas rebouchés)

Les préfixes `0005`, `0006`, `0007`, `0008` n'ont **aucun** fichier correspondant. `git log --all --diff-filter=A` ne rend aucune ligne pour eux : ces fichiers n'ont **jamais** été committés (mesure du 03/11, `log/v4-probe-journal.log`). Ils ne sont pas « reconstitués » — reboucher un trou fabriquerait une migration que personne n'a jouée. Ce qu'ils laissent inconnu (colonnes, contraintes, index portés par la base et produits par nul fichier) est traité par l'épreuve d'empreinte de schéma (T016–T020), pas par un fichier de complaisance.

## Écarts de date avec le journal écrit à la main

- `0031_pricing_engine` : le journal écrit à la main portait `when` = `0` (1970-01-01) ; la source nommée rend `1793780257400` (2026-11-04). Le `when` n'entre dans **aucun** hash : aucune migration n'est rejouée pour autant.
- `0032_pipeline_followups_schedules` : le journal écrit à la main portait `when` = `0` (1970-01-01) ; la source nommée rend `1793780799390` (2026-11-04). Le `when` n'entre dans **aucun** hash : aucune migration n'est rejouée pour autant.

## Provenance, entrée par entrée

- `0000_init` — idx 0 — when `1792771555026` (2026-10-23) — base live · `drizzle.__drizzle_migrations.created_at` de l'enregistrement au hash `617629747f60…`
- `0001_cool_johnny_blaze` — idx 1 — when `1792775858744` (2026-10-23) — base live · `drizzle.__drizzle_migrations.created_at` de l'enregistrement au hash `229217399554…`
- `0002_kernel_foundation` — idx 2 — when `1792780369789` (2026-10-23) — base live · `drizzle.__drizzle_migrations.created_at` de l'enregistrement au hash `d4a661cb16b3…`
- `0003_kernel_missions` — idx 3 — when `1792781607996` (2026-10-23) — base live · `drizzle.__drizzle_migrations.created_at` de l'enregistrement au hash `0ef3e886331b…`
- `0004_orchestrated_missions` — idx 4 — when `1793003959326` (2026-10-26) — base live · `drizzle.__drizzle_migrations.created_at` de l'enregistrement au hash `8e4663de461c…`
- `0009_executor_id` — idx 9 — when `1793699303777` (2026-11-03) — base live · `drizzle.__drizzle_migrations.created_at` de l'enregistrement au hash `1b399df33668…` — **enregistrement postérieur de 8 j à l'ajout du fichier au dépôt** (2026-10-26) : la date portée est celle de l'**enregistrement**, pas celle de l'exécution du DDL
- `0010_mission_steps_journal` — idx 10 — when `1793699303872` (2026-11-03) — base live · `drizzle.__drizzle_migrations.created_at` de l'enregistrement au hash `87988361c8de…` — **enregistrement postérieur de 8 j à l'ajout du fichier au dépôt** (2026-10-26) : la date portée est celle de l'**enregistrement**, pas celle de l'exécution du DDL
- `0011_workflow_continuity` — idx 11 — when `1793084642344` (2026-10-27) — base live · `drizzle.__drizzle_migrations.created_at` de l'enregistrement au hash `edfbe03e1cef…`
- `0012_real_auth_us1` — idx 12 — when `1793699303966` (2026-11-03) — base live · `drizzle.__drizzle_migrations.created_at` de l'enregistrement au hash `b5cd792b6d9e…` — **enregistrement postérieur de 6 j à l'ajout du fichier au dépôt** (2026-10-28) : la date portée est celle de l'**enregistrement**, pas celle de l'exécution du DDL
- `0013_rag_chunks` — idx 13 — when `1793200000000` (2026-10-28) — base live · `drizzle.__drizzle_migrations.created_at` de l'enregistrement au hash `20d2d007b748…`
- `0014_mission_approvals` — idx 14 — when `1793300000000` (2026-10-29) — base live · `drizzle.__drizzle_migrations.created_at` de l'enregistrement au hash `595c0c101711…`
- `0015_kernel_projects` — idx 15 — when `1793217781945` (2026-10-28) — base live · `drizzle.__drizzle_migrations.created_at` de l'enregistrement au hash `029fe6ff4878…`
- `0016_govern_missions_artifacts` — idx 16 — when `1793253429106` (2026-10-29) — base live · `drizzle.__drizzle_migrations.created_at` de l'enregistrement au hash `fb713aa70f9b…`
- `0017_crm_governed` — idx 17 — when `1793254522704` (2026-10-29) — base live · `drizzle.__drizzle_migrations.created_at` de l'enregistrement au hash `e6f0eb508316…`
- `0018_erp_governed` — idx 18 — when `1793261882032` (2026-10-29) — base live · `drizzle.__drizzle_migrations.created_at` de l'enregistrement au hash `71cc7be912fc…`
- `0019_production_governed` — idx 19 — when `1793268142697` (2026-10-29) — base live · `drizzle.__drizzle_migrations.created_at` de l'enregistrement au hash `19b6f62522b8…`
- `0020_notifications` — idx 20 — when `1793277974195` (2026-10-29) — base live · `drizzle.__drizzle_migrations.created_at` de l'enregistrement au hash `3a0fab1cebfb…`
- `0021_mail_outbox` — idx 21 — when `1793699304060` (2026-11-03) — base live · `drizzle.__drizzle_migrations.created_at` de l'enregistrement au hash `214cd30a0177…` — **enregistrement postérieur de 3 j à l'ajout du fichier au dépôt** (2026-10-31) : la date portée est celle de l'**enregistrement**, pas celle de l'exécution du DDL
- `0022_party_and_seller` — idx 22 — when `1793344332391` (2026-10-30) — base live · `drizzle.__drizzle_migrations.created_at` de l'enregistrement au hash `00dad846f4f4…`
- `0023_seller_test_identity_correction` — idx 23 — when `1793347561572` (2026-10-30) — base live · `drizzle.__drizzle_migrations.created_at` de l'enregistrement au hash `73724064c9a9…`
- `0024_documents_and_inbound` — idx 24 — when `1793368423606` (2026-10-30) — base live · `drizzle.__drizzle_migrations.created_at` de l'enregistrement au hash `1e136dcad522…`
- `0025_en16931_full` — idx 25 — when `1793381296086` (2026-10-30) — base live · `drizzle.__drizzle_migrations.created_at` de l'enregistrement au hash `1db6f7e20b7d…`
- `0026_project_workspace` — idx 26 — when `1793464920568` (2026-10-31) — base live · `drizzle.__drizzle_migrations.created_at` de l'enregistrement au hash `6d8f3c271a1c…`
- `0027_orchestrated_mission_project` — idx 27 — when `1793466467712` (2026-10-31) — base live · `drizzle.__drizzle_migrations.created_at` de l'enregistrement au hash `11f215f6bc00…`
- `0028_direct_mission_project` — idx 28 — when `1793488596081` (2026-10-31) — base live · `drizzle.__drizzle_migrations.created_at` de l'enregistrement au hash `533d47aa8a5d…`
- `0029_orchestrated_mission_approvals` — idx 29 — when `1793559828374` (2026-11-01) — base live · `drizzle.__drizzle_migrations.created_at` de l'enregistrement au hash `794747d4ee96…`
- `0030_fk_set_null_columns` — idx 30 — when `1793690483330` (2026-11-03) — base live · `drizzle.__drizzle_migrations.created_at` de l'enregistrement au hash `f68272194e09…`
- `0031_pricing_engine` — idx 31 — when `1793780257400` (2026-11-04) — base live · `drizzle.__drizzle_migrations.created_at` de l'enregistrement au hash `02764c063181…`
- `0032_pipeline_followups_schedules` — idx 32 — when `1793780799390` (2026-11-04) — base live · `drizzle.__drizzle_migrations.created_at` de l'enregistrement au hash `fedda4f296e5…`
- `0033_mail_accounts` — idx 33 — when `1794225945328` (2026-11-09) — base live · `drizzle.__drizzle_migrations.created_at` de l'enregistrement au hash `04c553f5acfc…`
- `0034_calendar_events` — idx 34 — when `0` (AUCUNE source : fichier non committé au 10/11/2026) — ajouté localement mais pas encore enregistré dans le dépôt
- `0035_voice_scopes` — idx 35 — when `0` (AUCUNE source : fichier non committé au 13/11/2026) — ajouté localement mais pas encore enregistré dans le dépôt (grants additifs `voice:read`/`voice:write`, spec 060 / P084 / C-133) — **enregistré en base le 14/11/2026** par `apply-all`
- `0036_voice_turns` — idx 36 — when `0` (AUCUNE source : fichier non committé au 14/11/2026) — ajouté localement mais pas encore enregistré dans le dépôt (table `kernel_voice_turns`, audit des tours vocaux, spec 060 / T024 / FR-012) — **enregistré en base le 14/11/2026** par `apply-all`
- `0037_os_execute_scope` — idx 37 — when `0` (AUCUNE source : fichier non committé au 14/11/2026) — ajouté localement mais pas encore enregistré dans le dépôt (portée `os:execute` aux porteurs de `voice:write`, spec 060 / T030 / FR-009) — **enregistré en base le 14/11/2026** par `apply-all`
- `0038_approval_executed` — idx 38 — when `0` (AUCUNE source : fichier non committé au 14/11/2026) — ajouté localement mais pas encore enregistré dans le dépôt (colonne `executed_at` + consommation unique CAS des approbations, spec 060 / T032)
- `0039_dwwm_module_catalog` — idx 39 — when `1794843950865` (2026-11-16) — base live · `drizzle.__drizzle_migrations.created_at` de l'enregistrement
- `0040_voice_memory` — idx 40 — when `1794848378727` (2026-11-16) — base live · `drizzle.__drizzle_migrations.created_at` de l'enregistrement
- `0041_aidf_skills_index` — idx 41 — when `1794851636877` (2026-11-16) — base live · `drizzle.__drizzle_migrations.created_at` de l'enregistrement
- `0042_voice_routines` — idx 42 — when `1794855080855` (2026-11-16) — base live · `drizzle.__drizzle_migrations.created_at` de l'enregistrement
- `0043_routine_notification_kinds` — idx 43 — when `1794855111706` (2026-11-16) — base live · `drizzle.__drizzle_migrations.created_at` de l'enregistrement
- `0044_capability_failures` — idx 44 — when `1794898636798` (2026-11-17) — base live · `drizzle.__drizzle_migrations.created_at` de l'enregistrement
- `0045_aidf_scopes` — idx 45 — when `1794904721543` (2026-11-17) — base live · `drizzle.__drizzle_migrations.created_at` de l'enregistrement
- `0046_voice_external_voices` — idx 46 — when `1794911180202` (2026-11-17) — base live · `drizzle.__drizzle_migrations.created_at` de l'enregistrement
- `0047_memory_trust` — idx 47 — when `1794988474444` (2026-11-18) — base live · `drizzle.__drizzle_migrations.created_at` de l'enregistrement
- `0048_memory_embeddings` — idx 48 — when `1794995438603` (2026-11-18) — base live · `drizzle.__drizzle_migrations.created_at` de l'enregistrement
- `0049_voice_memory_stats` — idx 49 — when `1795027183134` (2026-11-18) — base live · `drizzle.__drizzle_migrations.created_at` de l'enregistrement
- `0050_atelier_projects` — idx 50 — when `1795090000000` (2026-11-19) — base live · `drizzle.__drizzle_migrations.created_at` de l'enregistrement au hash `571212f5d416…` — **`when` arrondi à la main** (pas de timestamp `drizzle-kit` ; valeur ronde 12:06:40 UTC) : la date portée est approximative, le hash est le vrai discriminateur
- `0051_voice_briefings` — idx 51 — when `1795200000000` (2026-11-20) — base live · `drizzle.__drizzle_migrations.created_at` de l'enregistrement au hash `4960e0e501ee…` — **`when` arrondi à la main** (migration appliquée manuellement puis enregistrée par le helper du dépôt pour la sonde live 070) : la date portée est approximative, le hash est le vrai discriminateur
- `0052_atelier_code_substeps` — idx 52 — when `1796232639294` (2026-11-29) — base live · `drizzle.__drizzle_migrations.created_at` de l'enregistrement au hash `1ddeedcfa4cf…` — appliquée par `apply-all --confirm-live` (spec 081, sous-étapes `generate.*`)
- `0053_doc_engine_generated_by` — idx 53 — when `1796241563163` (2026-11-29) — base live · `drizzle.__drizzle_migrations.created_at` de l'enregistrement au hash `de970eda94cb…` — appliquée par `apply-all --confirm-live` (correctif CHECK `generated_by` pour `llm:doc-engine`, bug live spec 079)
