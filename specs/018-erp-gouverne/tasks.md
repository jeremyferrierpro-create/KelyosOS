# Tasks — ERP gouverné (devis, factures, encaissements) + mini-application Facturation (feature 018)

**Statut global** : **CLOSE — PROVEN-LIVE** (137 tests ERP, preuve live 11 OK/0 KO, suite complète 1385/0, catalogue #15 relevé).
**Note** : comme pour 014/015/016, le plan et le modèle de données sont **repliés** dans
`spec.md` (§ Entités / § Architecture) — pas de `plan.md` ni `data-model.md` séparés.

## Phase 1 — Mesure avant écriture

- [x] **T001** Vérifier l'existence réelle du moteur `#15` : `commercial-vertical.ts` et `/api/{invoices,quotes,orders,finance,erp}` **n'existent pas** ; `evidence: []` depuis la récitation G1. Le moteur est à **construire**, pas à rebrancher.
- [x] **T002** Mesurer les tables : 21 `pgTable(` dans `src/lib/db/schema.ts`, **aucune** de nature ERP.
- [x] **T003** Mesurer les dépendances : CRM (P051) et identité/portées (P005/P046) **livrées** — l'ERP peut s'y adosser.
- [x] **T004** **Défaut réel mesuré** : `crmClient` demande `limit=200` (et `pipeline?limit=200`) alors que `PaginationSchema` borne à **100** → `400` → l'écran CRM ne peut pas charger. Consigné en tête de `spec.md`.

## Phase 2 — Admission et spec (FR-004)

- [x] **T005** Inscrire `P053-erp-gouverne` dans `specs/REGISTRE.md` (ligne d'index) **avant** tout plan.
- [x] **T006** Écrire `specs/018-erp-gouverne/spec.md` : terrain mesuré, défaut CRM, US1→US6, FR-001→FR-018, entités, architecture, critères de succès, hors périmètre.

## Phase 3 — Correction du défaut CRM (FR-015 / FR-014)

- [x] **T007** `PAGINATION_MAX_LIMIT` : la borne n'existe qu'à un seul endroit (`src/lib/kernel/contracts.ts`) et `PaginationSchema` l'utilise.
- [x] **T008** `crmClient` : constante `CRM_FETCH_LIMIT`, `clampLimit()` sur **toute** demande, plus de `?limit=200` codé en dur ; les listes rendent `{items, truncated, limit}`.
- [x] **T009** Routes `contacts`/`deals`/`pipeline` : le tronçonnage est **dit** (`limit`, `truncated`).
- [x] **T010** `Crm.tsx` : limite par défaut du client, et **annonce lisible** quand une liste est tronquée.
- [x] **T011** Garde `src/lib/crmClient.pagination.test.ts` : compare la borne du client à celle de la route et vérifie qu'aucune URL émise (même sur demande `5000`, `0`, `-1`, `NaN`, `∞`) ne sort de la borne — **4 tests**.
- [x] **T012** `tsc --noEmit` → **EXIT 0** ; `crmClient` + routes CRM → **47 tests verts**.

## Phase 4 — Migration additive (0018, écrite à la main)

- [x] **T013** `drizzle/0018_erp_governed.sql` : `erp_documents`, `erp_document_lines`, `erp_payments`, `erp_number_sequences` — `IF NOT EXISTS` partout, `--> statement-breakpoint`, **aucun objet existant modifié**.
- [x] **T014** Clés composites `(tenant_id, …)` vers `crm_contacts` et `erp_documents` ; `UNIQUE (tenant_id, number)` ; `CHECK` de kind / statut / monnaie / centimes ; PK de séquence `(tenant_id, kind, year)`.
- [x] **T015** Élargir les portées **une fois, idempotemment** : `erp:read`/`erp:write` aux principaux portant déjà `project:write`.
- [x] **T016** `scripts/apply-0018.mjs` : hachage, application instruction par instruction, enregistrement au journal, **vérification réelle**. `drizzle/meta/_journal.json` **non touché**.
- [x] **T017** Appliquer sur Neon réel et consigner les comptes mesurés.

## Phase 5 — Schéma, portées et modules purs

- [x] **T018** `SCOPE.erpRead`/`erpWrite` (`src/lib/kernel/types.ts`) + les quatre tables dans `src/lib/db/schema.ts`.
- [x] **T019** Modules PURs : `money.ts` (centimes, `half-up`), `tax.ts` (taux autorisés), `numbering.ts` (masque + allocation), `schedule.ts` (échéance, retard dérivé), `transitions.ts` (cycle commercial), `finance-view.ts` (agrégats par devise), `erp-input.ts` (contrats Zod bornés).
- [x] **T020** Tests unitaires purs (aucun accès base) couvrant : quantité `1,50` × `1 200` c = `1800` c, arrondi `half-up`, taux hors liste refusés, transitions illégales, retard calculé sur la date du jour.

## Phase 6 — Dépôt tenant-first

- [x] **T021** `src/lib/erp/repository.ts` : tenant **premier paramètre** partout ; allocation de numéro par **UPSERT atomique** ; totaux **recalculés** à chaque écriture ; `pgErrorCode` (chaîne `cause` bornée) remontant `23505`→409, `23503`→404, erreur sans code→relance.
- [x] **T022** `repository.test.ts` sur les chemins d'erreur emballés par Drizzle.

## Phase 7 — Routes gouvernées

- [x] **T023** `/api/erp/documents` (GET/POST/PATCH/DELETE), `/api/erp/documents/convert` (POST), `/api/erp/payments` (GET/POST/DELETE), `/api/erp/finance` (GET **seul**) — enveloppe, portée, origine, `mustParse`, pagination bornée + `truncated`.
- [x] **T024** Tests de contrat par route (401/403/400/404/409/200), calqués sur `src/app/api/crm/contacts/route.test.ts`.

## Phase 8 — Client et mini-application

- [x] **T025** `src/lib/erpClient.ts` (pur, refus typé, **même fonction pure** pour les totaux affichés) + `erpClient.test.ts`, borne de pagination alignée sur `PAGINATION_MAX_LIMIT`.
- [x] **T026** `src/components/apps/Facturation.tsx` **additive** : `AppId` dans `apps.ts`, `case` dans `registry.tsx`, contact choisi parmi **mes** contacts CRM, messages serveur affichés tels quels.

## Phase 9 — Portes, preuve live et registre

- [x] **T027** `scripts/verify-erp-live.ts` : tenants éphémères, vraies sessions, assertions étiquetées T-A→T-J, nettoyage et **résidu zéro vérifié**, exécuté contre **Neon réel**.
- [x] **T028** Corriger ce que la preuve live révèle ; verrouiller par test.
- [x] **T029** `checklists/requirements.md` avec les **valeurs mesurées**.
- [x] **T030** Catalogue `#15 erp-engine` : `PLANNED`/`NOT_PROVEN`/`evidence: []` → statut **mesuré** avec preuves réelles ; mettre à jour la liste épinglée `withoutExactProof` de `evidence.test.ts` pour que l'invariant G1 reste vert.
- [x] **T031** Porte finale : `tsc --noEmit` EXIT 0 + suite complète, aucun échec, chiffres réels consignés.
- [x] **T032** `specs/REGISTRE.md` § P053 (détail) + `docs/kelyos-transformation/` (matrice, suivi de couverture) recalculés.
- [x] **T033** Supprimer tout artefact temporaire. **Aucun commit/push** sans demande explicite.
