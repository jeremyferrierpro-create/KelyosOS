# Tasks — Mail gouverné : envoyer un devis après décision humaine, dire `BLOCKED` (feature 022 · `#18`)

**Statut global** : **10 phases sur 10 faites** — feature **close** le 29/10/2026 en
`CONTRACT-PROVEN`, la livraison d'envoi restant **`BLOCKED` par construction** (aucun fournisseur).
Porte finale : `tsc` **0**, suite **1974 / 22 sautés** sur 140 fichiers, garde d'inventaire
**0** violation ; **aucun commit, aucun push**.
**Note** : comme pour 014→021, le plan et le modèle de données sont **repliés** dans `spec.md`
(§ 5 Entités / § 6 Architecture) — pas de `plan.md` ni `data-model.md` séparés.
**Une seule migration additive** (`0021_mail_outbox`) ; **aucune** nouvelle `AppId`, **aucun** thème.
**Admission** : `P057-mail-gouverne` inscrit dans `specs/REGISTRE.md` **avant** tout plan (FR-004).

## Phase 1 — Mesure avant écriture (2026-10-29)

- [x] **T001** Mesurer le code d'envoi : `smtp` = **0** occurrence dans `src/` hors chaînes de
  `catalogue/engines.ts` (796/799/807/812) ; aucun transport, aucun gabarit, aucun parsing.
- [x] **T002** Mesurer les dépendances : `package.json` ne porte **aucun** client SMTP/MIME
  (`nodemailer` absent) — un envoi réel exigerait une dépendance qui n'existe pas.
- [x] **T003** Mesurer la configuration : **aucune** clé `SMTP*`/`MAIL*` dans l'environnement ; les
  seules clés externes sont LLM et S3 → la livraison est `BLOCKED`, et cela sera **persisté**.
- [x] **T004** Mesurer la matière : `crm_contacts.email` `varchar(200)` **nullable**,
  `erp_documents.contact_id` **NOT NULL**, `getDocument()` rend `contactName` **joint**, lignes
  lisibles par `listDocumentLines()` et totaux calculables par `erp/money.ts`.
- [x] **T005** Mesurer les compteurs du dépôt : **29** `pgTable(`, **21** groupes de routes, `SCOPE`
  = **16** entrées, **14** migrations appliquées, **0** table de boîte d'envoi.

## Phase 2 — Admission, spec et checklist (FR-004)

- [x] **T006** Inscrire `P057` dans `specs/REGISTRE.md` (ligne d'index + § détaillé) **avant** tout
  plan ; orienter `.specify/feature.json` sur `specs/022-mail-gouverne`.
- [x] **T007** Écrire `spec.md` : terrain mesuré, US1→US6, FR-001→FR-017, NFR-001→003, entité unique
  `kernel_mail_outbox`, architecture cinq étages, SC-001→SC-008, **§ 8 Décisions (D1→D5)**, hors
  périmètre, hypothèses.
- [x] **T008** Écrire `checklists/requirements.md` — aucun `NEEDS CLARIFICATION`, le blocage est nommé
  et **n'est pas** présenté comme une livraison.

## Phase 3 — Structure (migration, portées, miroir)

- [x] **T009** `drizzle/0021_mail_outbox.sql` : **additif**, `IF NOT EXISTS` partout —
  `kernel_mail_outbox` avec `CHECK` fermés (état, objet, corps, `attempts`, décision *tout ou rien*),
  index unique **PARTIEL** de déduplication sur les états vivants, FK composites
  (`kernel_principals` **CASCADE**, `erp_documents` **`SET NULL (document_id)`** — action qualifiée,
  forme prouvée en 0020), **4** index. `drizzle/meta/_journal.json` **non touché**.
- [x] **T010** `scripts/apply-0021.mjs` (modèle `apply-0020.mjs`) : appliqué sur **Neon réel**, puis
  **vérifié en base** (nullabilités, lists fermées base↔code, index, FK) **plus** des épreuves
  comportementales en tenant éphémère (doublon vivant refusé, clé libérée après décision, cross-
  tenant refusé, `SET NULL (document_id)` vérifié par suppression réelle, résidu 0).
  **Appliqué sur Neon réel** : `VÉRIFICATION : 100 % OK`, `DRIZZLE_MIGRATIONS: 15`, résidu **0**,
  enregistré `hash=8f249588e08b`. Un premier passage à `1 écart` venait d'une sonde à moi —
  `number='DE-EPT-0021'` refusé par `erp_documents_number_chk`, une **autre** contrainte : une
  épreuve qu'un tiers rejette ne prouve rien. Corrigée (`DE-2026-0021`), elle passe.
- [x] **T011** `src/lib/kernel/types.ts` : `SCOPE.mailRead`/`mailWrite` (16 → **18**) + élargissement
  **dans la même décision** de `DEMO_SCOPES`, `OWNER_SCOPES`, `DEFAULT_REAL_USER_SCOPES`
  (**lecture seule**) et des **trois épingles** existantes.
- [x] **T012** `src/lib/db/schema.ts` : miroir `kernelMailOutbox` fidèle à la base, divergence du
  `SET NULL (document_id)` écrite comme en 0020 (drizzle-orm 0.45.4 ne l'exprime pas).

## Phase 4 — Modules PURs (sans I/O, sans horloge)

- [x] **T013** `src/lib/mail/limits.ts` : une seule source des bornes (objet 200, corps 20 000,
  adresse 320, nom 200, liste 100, fenêtre de décision par défaut et bornes, liste fermée des
  `state` et `action`) + table des libellés français.
- [x] **T014** `src/lib/mail/recipients.ts` : validation d'adresse (forme, longueur, **CR/LF
  interdits**, un seul `@`, partie locale et domaine non vides) + normalisation (minuscules du
  domaine) + refus typés ; aucun `?? ""`.
- [x] **T015** `src/lib/mail/message.ts` : rendu **déterministe** d'un message depuis un devis lu
  (numéro, contact, devise, total TTC formaté par `erp/money.ts`, échéance) ; en-têtes assainis ;
  deux appels = même texte ; aucun montant recopié d'un champ client.
- [x] **T016** `src/lib/mail/transport.ts` : interface `MailTransport` + `resolveTransportConfig(env)`
  **pur** → verdict discriminant `blocked` (avec `missing` non vide) ou `configured` (validé, sans
  secret) ; `ProviderReceipt`.
- [x] **T017** `src/lib/mail/outbox.ts` : états et transitions, `deriveState` (péremption **dérivée**),
  `dedupeKey` stable, refus typés ; `mail-input.ts` : schémas zod (`compose`, `decision`) et
  `MAIL_VERBS`. Tests purs des cinq modules + invariants de source (pureté).

## Phase 5 — Dépôt tenant-first

- [x] **T018** `src/lib/mail/repository.ts` : `composeForDocument` (devis + contact **lus en base**,
  refus `no_recipient`, déduplication par index partiel, insertion), `decideMessage` (décision unique,
  horodatée, attribuée), `dispatchMessage` (config → `blocked` persisté, `attempts + 1`, aucun
  `provider_message_id`), `listMessages` (borné, `truncated`), toutes les requêtes `tenant_id` premier.
- [x] **T019** `src/lib/mail/repository.test.ts` : faux **fidèle** `neon-http` (même leçon qu'en 018 :
  `{ rows }`, SQL en minuscules), ordre lecture→écriture, isolation sur **toute** instruction rendue,
  refus typés, déduplication, décision unique, `blocked` sans identifiant de fournisseur.
  **26** tests verts. Quatre échecs au premier passage : trois de mes assertions (un `.returning()`
  réécrit **toutes** les colonnes, la liste de colonnes inclut le nom de table — l'index valeur était
  décalé de un), un **vrai** défaut produit : `deriveState` n'expirait que `approval_required`, donc un
  message `approved` hors fenêtre partait encore (FR-007). Corrigé **dans le produit**, pas dans le test.

## Phase 6 — Routes gouvernées

- [x] **T020** `src/app/api/mail/route.ts` (**GET** file / **POST** composer),
  `src/app/api/mail/[id]/route.ts` (**PATCH** décision),
  `src/app/api/mail/[id]/dispatch/route.ts` (**POST** expédition) : `baseContext → runGuarded →
  assertTrustedOrigin → resolveAuth → requireScope → mustParse` ; `tenantId`/`principalId`/`to`
  client **jamais** retenus ; `now` du **serveur**.
- [x] **T021** Tests de contrat : gestes ≠ portées, refus typés rendus **verbatim** (409 +
  `{code, action}`), absence de tout chemin d'exécution (scan du source), corps absent vs illisible.
  **21** tests verts ; `tsc --noEmit` EXIT **0**. Le scan refuse `nodemailer`, `createTransport(`,
  `node:net`, `node:tls`, `fetch(`, `.connect(` dans **tout** `src/lib/mail/*.ts` non-test.

## Phase 7 — Client pur et vue additive

- [x] **T022** `src/lib/mailClient.ts` **pur** + `.test.ts` : parseurs **fail-fermés** (`state`,
  `action`, `errorCode`, identifiant non-UUID refusé **avant** l'appel), état **dérivé** affiché,
  parité de vocabulaire **importée** du serveur (jamais réécrite), une seule fabrique d'URL.
  **45** tests verts du premier coup. Deux invariants de source tenus : aucun module serveur
  (`@/lib/db`, `mail/repository`, `mail/transport`, `node:`, `neon`) importé, et la chaîne
  `approval_required` **absente** du client — qui ne peut donc pas décider ce que le serveur calcule.
  `MAIL_FETCH_LIMIT = min(50, MAX_LIST, PAGINATION_MAX_LIMIT)` : la borne du client ne peut pas
  dépasser celle de la route, la limite réelle étant de toute façon **relue de la réponse**.
- [x] **T023** `src/components/apps/MailSection.tsx` **additif**, monté **dans** `Facturation.tsx` :
  file, décision, expédition, `BLOCKED` dit explicitement, bornes **dites depuis la réponse**, erreur
  serveur rendue **telle quelle**, aucun libellé « Envoyé ». Quatrième onglet « Envois », options
  alimentées par les devis **déjà chargés** (aucune requête, aucune portée nouvelle) ; `tsc` **0**,
  eslint **0** sur les quatre fichiers touchés. Le `as { missing: string[] }` d'origine a été
  remplacé par une variable dérivée (`missingKeys`) : un cast qui ment n'est pas une garde.

## Phase 8 — Preuve live

- [x] **T024** `scripts/verify-mail-live.ts` sur **Neon réel**, tenants/principaux **éphémères**,
  assertions étiquetées : config **bloquée** mesurée (`missing` non vide), composition depuis un devis
  **réellement écrit**, déduplication, refus sans décision, décision unique, expiration dérivée,
  `blocked` persisté sans identifiant de fournisseur, **aucune** connexion réseau, cross-tenant =
  `not_found`, résidu **0**. **33 assertions / 33 OK**, EXIT **0**, en **trois** exécutions.
- [x] **T025** Corriger ce que la preuve révèle (dans le produit **et** dans l'épreuve), verrouiller par
  test ; aucune assertion relâchée. La preuve a trouvé **deux fautes de mon épreuve** et **une leçon** :
  (i) mon regex de montant attendait `148 147` quand le produit écrit `1 481,47 EUR` — le produit
  avait raison ; (ii) `UPDATE … SET expires_at = <passé>` a été **REFUSÉ par la base**
  (`kernel_mail_outbox_expires_chk CHECK (expires_at > created_at)`) : reculer une borne avant sa
  création n'a pas de sens, c'est l'**horloge** (`now` injecté) qu'il faut avancer, pas la ligne —
  l'épreuve a été refaite ainsi, plus une assertion que la relecture à l'instant de création rend
  toujours `approval_required` (donc **aucune** écriture de péremption) ; (iii) `neon-http` ne joint pas
  l'hôte de `DATABASE_URL` mais `api.<région>.aws.neon.tech` — le mouchard juge désormais une **classe**
  de destination, pas une chaîne. Verrou : `writtenInsert()` dans `repository.test.ts` juge ce que le
  dépôt **ÉCRIT** (paramètres liés, pas l'écho du faux) et un test neuf tient `expires_at > created_at`
  au niveau du code — il a remplacé une assertion qui jugeait la ligne fabriquée par le test.

## Phase 9 — Porte, catalogue et clôture

- [x] **T026** Porte : `tsc --noEmit` EXIT **0** ; suite complète **1973** verts / 22 sautés
  (136 fichiers verts, 4 sautés), EXIT **0**, 23,3 s — la barre était 1 853, la feature en apporte
  **120** ; `src/lib/mail` + `mailClient` + `src/app/api/mail` **120/120** ; `evidence.test.ts` et
  `audit-catalogue-evidence.ts` **0** violation à cet instant.
- [x] **T027** Catalogue `#18` : `IMPLEMENTED` / **`CONTRACT-PROVEN`** (jamais `PROVEN-LIVE`),
  `permissions: [mail:read, mail:write, erp:read, crm:read]`, `errorContract` réel
  (`invalid_input`, `not_found`, `conflict`, `provider_unavailable`), `evidence` par **chemins exacts**,
  `limitations` réécrites (aucun envoi/réception/connecteur). **Épingles mises à jour dans la même
  décision** : `evidence.test.ts` (`withoutExactProof` → `[]`), `catalogue.test.ts` (plus aucun moteur
  `PLANNED` → invariant plus fort écrit à la place), `coverage` si le décompte bouge.
  Mesuré : **13** entrées de preuve, toutes **exactes** ; `d.complete` = **29** = nombre de moteurs
  (`evidence.test.ts` 9/9) ; `MISSING` = **0** ; plus aucun `PLANNED` (le cas `ENGINE_BLOCKED` se teste
  désormais sur une entrée **synthétique**, pour ne pas dépendre de l'état du catalogue du jour) ;
  `dependencies` étendues à `erp-engine` + `crm-engine` (aucun cycle — `validateCatalogue` 0 ERROR).
  Suite complète après la bascule : **1974** verts / 22 sautés (140 fichiers), EXIT **0** ; `tsc` **0**.
- [x] **T028** `specs/REGISTRE.md` § P057 complet (statut, terrain, défauts réels, défauts de l'épreuve,
  effets mesurés, limites) + `docs/kelyos-transformation/*` et `docs/PLAN-ET-REGISTRE-MOTEURS-KELYOS.md`
  recalculés **depuis la sortie réelle**.
  Fait : `specs/REGISTRE.md` (ligne d'index `Spécifié` → `CONTRACT-PROVEN` + 9 lignes mesurées dans
  le § P057) ; `REGISTRE-MOTEURS-MESURE.md` (colonne `Après G6` des §11.4, paragraphe G6, ligne `#18`
  de la matrice alignée sur le précédent `#15`, et la phrase « le seul moteur restant sans preuve
  exacte est `PLANNED` » corrigée en « au sortir de G1 … G2→G6 l'ont refermé jusqu'à 0 ») ;
  `SUIVI-COUVERTURE.md` (six indicateurs, 30 tables, 22 groupes de routes, 14 `verify-*-live.*`,
  deux puces §2, ligne §4) ; `RISQUES-ET-BLOCAGES.md` (R-04 refermé, R-08 reformulé sur le fait
  mesuré, § « Blocages extérieurs » corrigé) ; `PLAN-IMPLEMENTATION-GLOBAL.md` (row Messagerie sortie
  de `ABSENT`, dépendances, ligne G6, phrase §11.2) ; `PLAN-ET-REGISTRE-MOTEURS-KELYOS.md`
  (D7, §1.1, `#18` + `#27`, synthèse de maturité **mesurée** — `PROVEN` 24 / `IMPLEMENTED` 4 /
  `SCAFFOLDED` 1 / `PLANNED` **0**, validation `PROVEN-LIVE` 23 · `CONTRACT-PROVEN` 2 ·
  `UNIT-PASSED` 2 · `NOT_PROVEN` 2 —, PHASE MOTEUR 18, capacité 54).
  **Une erreur de ma part a été attrapée par la mesure** : j'avais écrit que les deux
  `CONTRACT-PROVEN` étaient `#27` et `#18` ; l'inventaire imprimé donne `#18` et `#28` (`#27` est
  `PROVEN-LIVE`). Corrigé avant clôture.
- [x] **T029** Supprimer tout artefact temporaire ; **aucun commit/push** sans demande explicite.
  Fait : `tmp-mail-counts.json` (rapporteur JSON de Vitest) et `scripts/tmp-status-counts.ts`
  (script de comptage) supprimés ; `git status` ne montre plus aucun `tmp-*` créé par cette unité
  (les `scripts/tmp-migrate*.mjs` sont **suivis par git**, donc antérieurs : laissés en place).
  Porte re-mesurée après les dernières écritures documentaires : `tsc --noEmit` **EXIT 0** ;
  suite complète **1974 passed / 22 skipped** sur **140 fichiers** (136 + 4 ignorés), **EXIT 0** ;
  `audit-catalogue-evidence.ts` → **29** moteurs, **166** preuves déclarées, **152** exactes +
  **4** tables, **0** introuvable, **0** imprécise, **29** COMPLETE, **0** sans preuve exacte,
  `PROVEN-LIVE 23 | CONTRACT-PROVEN 2`, **0** violation. **Aucun commit, aucun push.**
