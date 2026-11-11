/**
 * Applique la migration 0032 (pipeline borné, relances governées, échéancier — feature 044 /
 * P068 / C-123, acte D-1) sur Neon, et en JOUE la preuve comportementale.
 *
 * Discipline mesurée, reprise des `apply-0030` / `apply-0031` :
 *  1. **état avant** relu EN BASE (pas dans le fichier) : les deux tables, la colonne, les trois
 *     bornes et le journal. Si tout est déjà en forme corrective ET enregistré : `SKIP`, aucune
 *     instruction rejouée, **EXIT 0** — l'idempotence est jouée par la seconde exécution ;
 *  2. **épreuve AVANT** (T010) dans un **tenant éphémère** (D-3, jamais l'atelier de démo) : le
 *     rouge gate 7 est **reproduit** (`SELECT installment_id` → `42703`), les trois défauts de borne
 *     sont **reproduits** (`relance_1`, `followup_due`, `followup` → `23514` en nommant la contrainte),
 *     les deux tables absentes rendent `42P01`. Un défaut non reproduit ARRÊTE l'application :
 *     on ne prouve pas une correction qu'on n'a pas vu casser ;
 *  3. **application** instruction par instruction (découpeur `--> statement-breakpoint`) ;
 *  4. **vérification structurelle** : tables + colonne + index + FK `RESTRICT` + les trois bornes
 *     relues à **10 / 13 / 8** valeurs, avec les valeurs NOUVELLES nommées et les anciennes
 *     **conservées** (une borne remplacée, pas élargie en cachette) ;
 *  5. **épreuve APRÈS** : `installment_id` se lit, `relance_1` passe mais `'quoted'` reste **refusé**,
 *     `followup_due`/`followup`/`installment` passent mais un kind inventé reste **refusé** — la garde
 *     n'est pas affaiblie, elle est **remplacée** ; la relance est insérable, un canal hors liste et
 *     une clôture **partielle** (`crm_followups_closure_chk`) sont refusés ; l'échéance refuse la
 *     part+montant simultanés, le rang dupliqué et la date/délai mélangés ; un règlement descend
 *     d'un cran et la suppression de son échéance est **refusée en 23503** (`RESTRICT`) ; le
 *     `SET NULL ("mail_outbox_id")` **qualifié** survit à la purge du mail sans toucher au `tenant_id` ;
 *     une relance **ne peut pas** s'accrocher à l'affaire d'un autre tenant (`23503`) ;
 *  6. **FR-011** : le compte de lignes des **autres** tenants est relevé **avant = après** ;
 *  7. **résidu COMPTÉ** : 0 ligne des huit tables pour les deux tenants de preuve, les deux tenants
 *     n'existent plus.
 *
 * Aucune valeur de `.env.local` n'est affichée : seulement la longueur de `DATABASE_URL` (FR-012).
 */
import { neon } from "@neondatabase/serverless";
import { readFileSync } from "node:fs";
import { createHash, randomUUID } from "node:crypto";
import { config } from "dotenv";

config({ path: ".env.local" });

const url = process.env.DATABASE_URL;
if (!url) {
  console.error("NO_DATABASE_URL");
  process.exit(1);
}
console.log("DATABASE_URL présent : longueur", url.length, "(valeur jamais affichée)");

const sql = neon(url);
const MIGRATION_FILE = "drizzle/0032_pipeline_followups_schedules.sql";
const text = readFileSync(MIGRATION_FILE, "utf8");
const hash = createHash("sha256").update(text).digest("hex");

const quote = (s) => `'${String(s).replace(/'/g, "''")}'`;

/** Les trois bornes remplacées, avec le compte attendu et les valeurs que l'acte doit ajouter. */
const BORNES = [
  {
    contrainte: "crm_deals_stage_chk",
    table: "crm_deals",
    colonne: "stage",
    compteAttendu: 10,
    nouvelles: ["relance_1", "relance_2", "relance_3", "dead"],
    anciennes: ["new", "qualified", "proposal", "negotiation", "won", "lost"],
  },
  {
    contrainte: "kernel_notifications_kind_chk",
    table: "kernel_notifications",
    colonne: "kind",
    compteAttendu: 13,
    nouvelles: ["followup_due", "installment_due"],
    anciennes: ["invoice_overdue", "deal_expected_close", "orchestrated_timed_out"],
  },
  {
    contrainte: "kernel_notifications_entity_kind_chk",
    table: "kernel_notifications",
    colonne: "entity_kind",
    compteAttendu: 8,
    nouvelles: ["followup", "installment"],
    anciennes: ["document", "deliverable", "mission", "approval", "orchestrated", "deal"],
  },
];

const TABLES_NOUVELLES = ["crm_followups", "erp_document_installments"];
const HUIT_TABLES = [
  "erp_payments",
  "erp_document_installments",
  "erp_documents",
  "kernel_notifications",
  "crm_followups",
  "kernel_mail_outbox",
  "crm_deals",
  "crm_contacts",
];

let problems = 0;
/** Le(s) tenant(s) de preuve, visibles par le filet : un accident ne doit pas laisser de résidu SILENCIEUX. */
let ctx = null;
process.on("unhandledRejection", (e) => {
  console.error("FILET : instruction interrompue ::", String(e?.message ?? e).replace(/\s+/g, " ").trim().slice(0, 200));
  if (ctx) {
    console.error(
      `FILET : tenants de preuve possiblement résiduels → preuve=${ctx.tenantId} témoin=${ctx.temoinId} — à purger NOMMÉMENT, pas en silence`,
    );
  }
  console.log("APPLY_EXIT=1");
  process.exit(1);
});
const fail = (msg) => {
  console.error("  ✗ " + msg);
  problems += 1;
};
const ok = (msg) => console.log("  ✓ " + msg);

/** Les valeurs litérales d'un `CHECK ... IN (...)` relu, dans l'ordre de la définition stockée. */
const valeurs = (def) => (String(def).match(/'[^']*'/g) ?? []).map((v) => v.slice(1, -1));

async function tableExiste(table) {
  const rows = await sql.query(`SELECT to_regclass('public.${table}') AS t`);
  return rows[0]?.t !== null;
}

async function colonneExiste(table, colonne) {
  const rows = await sql.query(
    `SELECT 1 FROM information_schema.columns
     WHERE table_schema='public' AND table_name=${quote(table)} AND column_name=${quote(colonne)}`,
  );
  return rows.length > 0;
}

/** Forme réellement stockée des trois bornes, relue en base (jamais depuis le fichier). */
async function lireBornes() {
  const rows = await sql.query(
    `SELECT con.conname AS contrainte, con.conrelid::regclass::text AS table_porteuse,
            pg_get_constraintdef(con.oid) AS definition
     FROM pg_constraint con
     WHERE con.contype = 'c' AND con.conname IN (${BORNES.map((b) => quote(b.contrainte)).join(", ")})
     ORDER BY con.conname`,
  );
  return new Map(rows.map((r) => [r.contrainte, { def: r.definition, values: valeurs(r.definition) }]));
}

async function lireContrainte(nom) {
  const rows = await sql.query(
    `SELECT con.conname AS contrainte, con.contype, con.confdeltype AS action,
            pg_get_constraintdef(con.oid) AS definition
     FROM pg_constraint con WHERE con.conname = ${quote(nom)}`,
  );
  return rows[0] ?? null;
}

async function lireJournal() {
  const rows = await sql.query(`SELECT hash FROM drizzle.__drizzle_migrations`);
  return new Set(rows.map((r) => r.hash));
}

/**
 * Tente une instruction et REND ce qui s'est passé sans décider de l'attendu : `code` vaut la
 * SQLSTATE lue, `null` si l'instruction a réussi.
 */
async function tente(label, instruction) {
  try {
    const rows = await sql.query(instruction);
    return { label, instruction, code: null, lignes: Array.isArray(rows) ? rows.length : 0 };
  } catch (e) {
    return {
      label,
      instruction,
      code: e?.code ?? /SQLSTATE (\d{5})/i.exec(String(e?.message ?? e))?.[1] ?? "INCONNU",
      message: String(e?.message ?? e).replace(/\s+/g, " ").trim().slice(0, 200),
      contrainte: e?.constraint ?? null,
    };
  }
}

/**
 * Les six défauts de l'acte, écrits comme des questions posées à la base. Chacun nomme la SQLSTATE
 * qu'il faut lire pour que la correction ait un sens ; `refuse` = l'instruction doit ÉCHOUER.
 */
function defautsAVANT(id, tenantId, contactId, principalId) {
  return [
    {
      nom: "rouge gate 7 — drizzle relit la colonne de rattachement",
      instruction: `SELECT "installment_id" FROM "erp_payments" LIMIT 1`,
      attendu: "42703",
      motif: 'la colonne "installment_id" doit être inexistante',
    },
    {
      nom: "la relance n'existe ni comme donnée ni comme geste",
      instruction: `INSERT INTO "crm_followups" ("tenant_id","deal_id","channel","due_on","title")
        VALUES (${quote(tenantId)}, ${quote(id.dealA)}, 'mail', CURRENT_DATE, ${quote("relance avant")})`,
      attendu: "42P01",
      motif: "relation « crm_followups » absente",
    },
    {
      nom: "l'échéancier n'existe pas",
      instruction: `INSERT INTO "erp_document_installments" ("tenant_id","document_id","label","position","amount_cents","trigger_code","due_on")
        VALUES (${quote(tenantId)}, ${quote(id.facture)}, ${quote("Acompte avant")}, 1, 40000, 'date', CURRENT_DATE)`,
      attendu: "42P01",
      motif: "relation « erp_document_installments » absente",
    },
    {
      nom: "le pipeline refuse les trois étapes de relance",
      instruction: `INSERT INTO "crm_deals" ("tenant_id","contact_id","title","stage")
        VALUES (${quote(tenantId)}, ${quote(contactId)}, ${quote("Affaire relance 1")}, 'relance_1')`,
      attendu: "23514",
      motif: "crm_deals_stage_chk",
    },
    {
      nom: "la notification refuse le signal de relance",
      instruction: `INSERT INTO "kernel_notifications" ("tenant_id","principal_id","kind","dedupe_key","title","entity_kind","entity_id","as_of")
        VALUES (${quote(tenantId)}, ${quote(principalId)}, 'followup_due', ${quote("epreuve-0032-avant-kind")},
          ${quote("Relance due")}, 'deal', ${quote(id.dealA)}, CURRENT_DATE)`,
      attendu: "23514",
      motif: "kernel_notifications_kind_chk",
    },
    {
      nom: "la notification refuse la nature d'objet « relance »",
      instruction: `INSERT INTO "kernel_notifications" ("tenant_id","principal_id","kind","dedupe_key","title","entity_kind","entity_id","as_of")
        VALUES (${quote(tenantId)}, ${quote(principalId)}, 'deal_expected_close', ${quote("epreuve-0032-avant-entity")},
          ${quote("Nature inconnue")}, 'followup', ${quote(id.dealA)}, CURRENT_DATE)`,
      attendu: "23514",
      motif: "kernel_notifications_entity_kind_chk",
    },
  ];
}

/** Les gestes d'après application : ce qui doit PASSER (`refuse:false`) et ce qui doit rester REFUSÉ. */
function gestesAPRES(ctx) {
  const { tenantId, contactId, principalId, ids } = ctx;
  return [
    {
      nom: "le rattachement se lit (le rouge gate 7 est éteint)",
      instruction: `SELECT "installment_id" FROM "erp_payments" LIMIT 1`,
      attendu: null,
    },
    { nom: "`relance_1` est une étape licite", instruction: `INSERT INTO "crm_deals" ("tenant_id","contact_id","title","stage") VALUES (${quote(tenantId)}, ${quote(contactId)}, ${quote("Affaire en relance 1")}, 'relance_1')`, attendu: null },
    { nom: "`relance_2` idem", instruction: `INSERT INTO "crm_deals" ("tenant_id","contact_id","title","stage") VALUES (${quote(tenantId)}, ${quote(contactId)}, ${quote("Affaire en relance 2")}, 'relance_2')`, attendu: null },
    { nom: "`dead` idem", instruction: `INSERT INTO "crm_deals" ("tenant_id","contact_id","title","stage") VALUES (${quote(tenantId)}, ${quote(contactId)}, ${quote("Affaire morte")}, 'dead')`, attendu: null },
    { nom: "BORNE NON AFFAIBLIE : une étape inventée reste refusée", instruction: `INSERT INTO "crm_deals" ("tenant_id","contact_id","title","stage") VALUES (${quote(tenantId)}, ${quote(contactId)}, ${quote("Affaire hors pipeline")}, 'quoted')`, attendu: "23514", motif: "crm_deals_stage_chk" },
    { nom: "les six étapes d'avant sont conservées (`proposal` passe)", instruction: `UPDATE "crm_deals" SET "stage"='proposal' WHERE "id"=${quote(ids.dealA)}`, attendu: null },
    { nom: "BORNE NON AFFAIBLIE : `won` reste licite, 'gagné' refuse", instruction: `INSERT INTO "crm_deals" ("tenant_id","contact_id","title","stage") VALUES (${quote(tenantId)}, ${quote(contactId)}, ${quote("Affaire")}, 'gagné')`, attendu: "23514", motif: "crm_deals_stage_chk" },
    { nom: "`kind='followup_due'` est licite", instruction: `INSERT INTO "kernel_notifications" ("tenant_id","principal_id","kind","dedupe_key","title","entity_kind","entity_id","as_of") VALUES (${quote(tenantId)}, ${quote(principalId)}, 'followup_due', ${quote("epreuve-0032-kind-relance")}, ${quote("Relance due")}, 'followup', ${quote(ids.dealA)}, CURRENT_DATE)`, attendu: null },
    { nom: "`kind='installment_due'` + `entity_kind='installment'` licites", instruction: `INSERT INTO "kernel_notifications" ("tenant_id","principal_id","kind","dedupe_key","title","entity_kind","entity_id","as_of") VALUES (${quote(tenantId)}, ${quote(principalId)}, 'installment_due', ${quote("epreuve-0032-kind-echeance")}, ${quote("Échéance à rappeler")}, 'installment', ${quote(ids.dealA)}, CURRENT_DATE)`, attendu: null },
    { nom: "BORNE NON AFFAIBLIE : un kind inventé reste refusé", instruction: `INSERT INTO "kernel_notifications" ("tenant_id","principal_id","kind","dedupe_key","title","entity_kind","entity_id","as_of") VALUES (${quote(tenantId)}, ${quote(principalId)}, 'relance_bloquee', ${quote("epreuve-0032-kind-invente")}, ${quote("Kind hors liste")}, 'deal', ${quote(ids.dealA)}, CURRENT_DATE)`, attendu: "23514", motif: "kernel_notifications_kind_chk" },
    { nom: "la relance s'écrit (canal mail, due aujourd'hui, ouverte)", instruction: `INSERT INTO "crm_followups" ("id","tenant_id","deal_id","channel","due_on","template_code","title","created_by") VALUES (${quote(ids.followup)}, ${quote(tenantId)}, ${quote(ids.dealA)}, 'mail', CURRENT_DATE, 'relance_devis', ${quote("Relance du devis")}, ${quote(principalId)})`, attendu: null },
    { nom: "canal hors liste refusé", instruction: `INSERT INTO "crm_followups" ("tenant_id","deal_id","channel","due_on","title") VALUES (${quote(tenantId)}, ${quote(ids.dealA)}, 'sms', CURRENT_DATE, ${quote("Canal inconnu")})`, attendu: "23514", motif: "crm_followups_channel_chk" },
    { nom: "modèle hors liste refusé", instruction: `INSERT INTO "crm_followups" ("tenant_id","deal_id","due_on","title","template_code") VALUES (${quote(tenantId)}, ${quote(ids.dealA)}, CURRENT_DATE, ${quote("Modèle inconnu")}, 'relance_jamais')`, attendu: "23514", motif: "crm_followups_template_chk" },
    { nom: "clôture PARTIELLE refusée : un résultat sans jour ni auteur", instruction: `UPDATE "crm_followups" SET "result"='answered' WHERE "id"=${quote(ids.followup)}`, attendu: "23514", motif: "crm_followups_closure_chk" },
    { nom: "clôture PARTIELLE refusée : jour et résultat, pas d'auteur", instruction: `UPDATE "crm_followups" SET "result"='no_answer', "completed_on"=CURRENT_DATE WHERE "id"=${quote(ids.followup)}`, attendu: "23514", motif: "crm_followups_closure_chk" },
    { nom: "clôture COMPLÈTE acceptée : résultat + jour + humain", instruction: `UPDATE "crm_followups" SET "result"='rescheduled', "completed_on"=CURRENT_DATE, "decided_by"=${quote(principalId)} WHERE "id"=${quote(ids.followup)}`, attendu: null },
    { nom: "l'échéance se gèle : rang 1 au montant", instruction: `INSERT INTO "erp_document_installments" ("id","tenant_id","document_id","label","position","amount_cents","trigger_code","due_on","source_terms_code") VALUES (${quote(ids.echeance1)}, ${quote(tenantId)}, ${quote(ids.facture)}, ${quote("Acompte")}, 1, 40000, 'date', CURRENT_DATE + 30, '30j_net')`, attendu: null },
    { nom: "rang 2 à la part (le plan se complète)", instruction: `INSERT INTO "erp_document_installments" ("id","tenant_id","document_id","label","position","share_bps","trigger_code","due_after_days") VALUES (${quote(ids.echeance2)}, ${quote(tenantId)}, ${quote(ids.facture)}, ${quote("Solde")}, 2, 6000, 'on_delivery', 30)`, attendu: null },
    { nom: "part ET montant sur la même ligne refusés", instruction: `INSERT INTO "erp_document_installments" ("tenant_id","document_id","label","position","share_bps","amount_cents","trigger_code","due_on") VALUES (${quote(tenantId)}, ${quote(ids.facture)}, ${quote("Double")}, 3, 1000, 1000, 'date', CURRENT_DATE)`, attendu: "23514", motif: "erp_document_installments_kind_chk" },
    { nom: "ni part ni montant refusés", instruction: `INSERT INTO "erp_document_installments" ("tenant_id","document_id","label","position","trigger_code","due_on") VALUES (${quote(tenantId)}, ${quote(ids.facture)}, ${quote("Vide")}, 4, 'date', CURRENT_DATE)`, attendu: "23514", motif: "erp_document_installments_kind_chk" },
    { nom: "rang dupliqué refusé (l'ordre n'est pas décoratif)", instruction: `INSERT INTO "erp_document_installments" ("tenant_id","document_id","label","position","amount_cents","trigger_code","due_on") VALUES (${quote(tenantId)}, ${quote(ids.facture)}, ${quote("Acomante bis")}, 1, 5000, 'date', CURRENT_DATE)`, attendu: "23505", motif: "erp_document_installments_document_position_unique" },
    { nom: "déclencheur `date` avec un délai refusé", instruction: `INSERT INTO "erp_document_installments" ("tenant_id","document_id","label","position","amount_cents","trigger_code","due_on","due_after_days") VALUES (${quote(tenantId)}, ${quote(ids.facture)}, ${quote("Deux vérités")}, 5, 5000, 'date', CURRENT_DATE, 15)`, attendu: "23514", motif: "erp_document_installments_date_chk" },
    { nom: "déclencheur sur événement sans date saisie, mais SANS délai refusé", instruction: `INSERT INTO "erp_document_installments" ("tenant_id","document_id","label","position","amount_cents","trigger_code") VALUES (${quote(tenantId)}, ${quote(ids.facture)}, ${quote("Sans jour")}, 6, 5000, 'on_acceptance')`, attendu: "23514", motif: "erp_document_installments_date_chk" },
    { nom: "le règlement descend d'un cran (rattaché à l'échéance)", instruction: `INSERT INTO "erp_payments" ("id","tenant_id","document_id","installment_id","amount_cents","paid_on") VALUES (${quote(ids.paiement)}, ${quote(tenantId)}, ${quote(ids.facture)}, ${quote(ids.echeance1)}, 40000, CURRENT_DATE)`, attendu: null },
    { nom: "règlement rattaché à une échéance d'UN AUTRE TENANT refusé", instruction: `INSERT INTO "erp_payments" ("tenant_id","document_id","installment_id","amount_cents","paid_on") VALUES (${quote(tenantId)}, ${quote(ids.facture)}, ${quote(ids.echeanceAutreTenant)}, 1000, CURRENT_DATE)`, attendu: "23503", motif: "erp_payments_installment_fk" },
    { nom: "relance accrochée à l'affaire d'UN AUTRE TENANT refusée", instruction: `INSERT INTO "crm_followups" ("tenant_id","deal_id","channel","due_on","title") VALUES (${quote(tenantId)}, ${quote(ids.dealAutreTenant)}, 'mail', CURRENT_DATE, ${quote("Relance hors tenant")})`, attendu: "23503", motif: "crm_followups_deal_fk" },
    { nom: "trace de mail rattachée (FK qualifiée posée)", instruction: `UPDATE "crm_followups" SET "mail_outbox_id"=${quote(ids.outbox)} WHERE "id"=${quote(ids.followup)}`, attendu: null },
    { nom: "part hors bornes refusée (10 001 bps)", instruction: `INSERT INTO "erp_document_installments" ("tenant_id","document_id","label","position","share_bps","trigger_code","due_after_days") VALUES (${quote(tenantId)}, ${quote(ids.facture)}, ${quote("Trop")}, 7, 10001, 'on_delivery', 5)`, attendu: "23514", motif: "erp_document_installments_share_chk" },
  ];
}

/** Les deux suppressions de cible qui disent ce que l'acte tient : `RESTRICT` d'un côté, `SET NULL qualifié` de l'autre. */
function suppressionsAPRES(ctx) {
  const { ids } = ctx;
  return [
    {
      nom: "SUPPRESSION D'UNE ÉCHÉANCE RAPPROCHÉE — `RESTRICT`, la trace du paiement survit",
      instruction: `DELETE FROM "erp_document_installments" WHERE "id"=${quote(ids.echeance1)}`,
      // **23001** et non 23503, mesuré au premier passage : PostgreSQL rend un code propre pour
      // `restrict_violation` (`on_del = 'r'`). La contrainte est nommée dans le message, la ligne fille
      // et son lien restent intacts — c'est ce que l'épreuve juge, pas le chiffre que j'attendais.
      attendu: "23001",
      motif: "erp_payments_installment_fk",
      fille: { table: "erp_payments", id: ids.paiement, lien: "installment_id" },
    },
    {
      nom: "PURGE DU MESSAGE DE RELANCE — `SET NULL (mail_outbox_id)`, la relance survit et garde son tenant",
      instruction: `DELETE FROM "kernel_mail_outbox" WHERE "id"=${quote(ids.outbox)}`,
      attendu: null,
      fille: { table: "crm_followups", id: ids.followup, lien: "mail_outbox_id" },
    },
  ];
}

/** Le tenant de preuve (et le témoin « autre tenant ») avec toutes leurs lignes valides. */
async function creerTenantDePreuve(slug, slugTemoine) {
  const [t] = await sql.query(
    `INSERT INTO kernel_tenants (slug, name, is_demo) VALUES (${quote(slug)}, ${quote("Épreuve 0032")}, false) RETURNING id`,
  );
  const [tm] = await sql.query(
    `INSERT INTO kernel_tenants (slug, name, is_demo) VALUES (${quote(slugTemoine)}, ${quote("Témoin 0032")}, false) RETURNING id`,
  );
  const [p] = await sql.query(
    `INSERT INTO kernel_principals (tenant_id, label, kind, scopes)
     VALUES (${quote(t.id)}, ${quote("epreuve-0032")}, 'human', ARRAY['mission:read']) RETURNING id`,
  );
  const [cpt] = await sql.query(
    `INSERT INTO crm_contacts (tenant_id, name, status)
     VALUES (${quote(t.id)}, ${quote("Client d'épreuve 0032")}, 'client') RETURNING id`,
  );
  const [deal] = await sql.query(
    `INSERT INTO crm_deals (tenant_id, contact_id, title, stage)
     VALUES (${quote(t.id)}, ${quote(cpt.id)}, ${quote("Affaire d'épreuve 0032")}, 'new') RETURNING id`,
  );
  const [doc] = await sql.query(
    `INSERT INTO erp_documents (tenant_id, contact_id, kind, number, status, issued_on,
       subtotal_cents, tax_cents, total_cents)
     VALUES (${quote(t.id)}, ${quote(cpt.id)}, 'invoice', ${quote(`FA-2032-0001`)}, 'sent', CURRENT_DATE,
       100000, 20000, 120000) RETURNING id`,
  );
  // Le témoin : une affaire et une échéance **appartenant à un autre tenant**, pour que les épreuves
  // d'isolation échouent pour la BONNE raison (FK composite) et non parce que la ligne manque.
  const [cptB] = await sql.query(
    `INSERT INTO crm_contacts (tenant_id, name, status)
     VALUES (${quote(tm.id)}, ${quote("Client témoin 0032")}, 'client') RETURNING id`,
  );
  const [dealB] = await sql.query(
    `INSERT INTO crm_deals (tenant_id, contact_id, title, stage)
     VALUES (${quote(tm.id)}, ${quote(cptB.id)}, ${quote("Affaire témoin 0032")}, 'new') RETURNING id`,
  );
  const [docB] = await sql.query(
    `INSERT INTO erp_documents (tenant_id, contact_id, kind, number, status, issued_on,
       subtotal_cents, tax_cents, total_cents)
     VALUES (${quote(tm.id)}, ${quote(cptB.id)}, 'invoice', ${quote(`FA-2032-0002`)}, 'sent', CURRENT_DATE,
       100000, 20000, 120000) RETURNING id`,
  );
  return {
    tenantId: t.id,
    temoinId: tm.id,
    principalId: p.id,
    contactId: cpt.id,
    ids: {
      dealA: deal.id,
      facture: doc.id,
      followup: cryptoRandomUuid(),
      echeance1: cryptoRandomUuid(),
      echeance2: cryptoRandomUuid(),
      echeanceAutreTenant: cryptoRandomUuid(),
      paiement: cryptoRandomUuid(),
      outbox: cryptoRandomUuid(),
      dealAutreTenant: dealB.id,
      docAutreTenant: docB.id,
    },
  };
}

/** Identifiants pré-alloués : chaque épreuve est nommable et rejouable ligne par ligne. */
function cryptoRandomUuid() {
  return randomUUID();
}

/**
 * Les lignes pré-allouées qui n'existeront qu'APÈS application : échéance du témoin et message de
 * relance. Créées ici si possible (elles échouent avant, c'est le défaut), sinon juste avant les
 * gestes d'après.
 */
async function creerLignesAttendues(ctx) {
  const { tenantId, temoinId, principalId, ids } = ctx;
  await sql.query(
    `INSERT INTO "erp_document_installments" ("id","tenant_id","document_id","label","position","amount_cents","trigger_code","due_on")
     VALUES (${quote(ids.echeanceAutreTenant)}, ${quote(temoinId)}, ${quote(ids.docAutreTenant)}, ${quote("Acompte témoin")}, 1, 40000, 'date', CURRENT_DATE)`,
  );
  await sql.query(
    `INSERT INTO "kernel_mail_outbox" ("id","tenant_id","principal_id","to_email","subject","body_text","dedupe_key","expires_at","state")
     VALUES (${quote(ids.outbox)}, ${quote(tenantId)}, ${quote(principalId)}, 'client@epreuve.invalid',
       ${quote("Relance 0032")}, ${quote("Corps de preuve")}, ${quote("epreuve-0032-outbox")},
       CURRENT_TIMESTAMP + INTERVAL '1 day', 'approval_required')`,
  );
}

async function etatFille(fille) {
  const rows = await sql.query(
    `SELECT "${fille.lien}" AS lien, "tenant_id" FROM "${fille.table}" WHERE id = ${quote(fille.id)}`,
  );
  return rows[0] ?? null;
}

/** Vidage dans l'ordre qui satisfait les `RESTRICT` / `CASCADE`. */
async function nettoyer(tenants) {
  for (const t of tenants) {
    if (!t) continue;
    for (const table of ["erp_payments", "erp_document_installments", "erp_documents", "kernel_notifications",
      "crm_followups", "kernel_mail_outbox", "crm_deals", "crm_contacts", "kernel_principals"]) {
      await sql.query(`DELETE FROM "${table}" WHERE tenant_id = ${quote(t)}`);
    }
    await sql.query(`DELETE FROM kernel_tenants WHERE id = ${quote(t)}`);
  }
}

/** Comptage des lignes HORS tenants de preuve — le contrôle FR-011. */
async function compteHorsPreuve(exclus) {
  const out = {};
  for (const table of HUIT_TABLES) {
    if (!(await tableExiste(table))) {
      out[table] = "TABLE_ABSENTE";
      continue;
    }
    const rows = await sql.query(
      `SELECT count(*)::int AS n FROM "${table}" WHERE tenant_id NOT IN (${exclus.map(quote).join(", ")})`,
    );
    out[table] = rows[0].n;
  }
  return out;
}

// ---------------------------------------------------------------- 1. état avant
console.log("\n=== 1. ÉTAT AVANT (relu en base, pas dans le fichier) ===");
const presente = {};
for (const t of TABLES_NOUVELLES) presente[t] = await tableExiste(t);
const colonneLue = await colonneExiste("erp_payments", "installment_id");
const bornesAvant = await lireBornes();
for (const b of BORNES) {
  const lue = bornesAvant.get(b.contrainte);
  if (!lue) {
    fail(`${b.contrainte} ABSENTE de pg_constraint — rien à remplacer`);
    continue;
  }
  console.log(`  ${b.contrainte} :: ${lue.values.length} valeurs lues [${lue.values.join(", ")}]`);
}
console.log(
  `  crm_followups : ${presente.crm_followups ? "PRÉSENTE" : "ABSENTE"} · ` +
    `erp_document_installments : ${presente.erp_document_installments ? "PRÉSENTE" : "ABSENTE"} · ` +
    `erp_payments.installment_id : ${colonneLue ? "PRÉSENTE" : "ABSENTE"}`,
);
const fkAvant = await lireContrainte("erp_payments_installment_fk");
console.log(`  erp_payments_installment_fk : ${fkAvant ? fkAvant.definition : "ABSENTE"}`);

const dejaEnForme =
  presente.crm_followups &&
  presente.erp_document_installments &&
  colonneLue &&
  BORNES.every((b) => {
    const lue = bornesAvant.get(b.contrainte);
    return lue && lue.values.length === b.compteAttendu && b.nouvelles.every((n) => lue.values.includes(n));
  }) &&
  fkAvant?.action === "r";
const dejaEnregistree = (await lireJournal()).has(hash);
console.log(
  `  état : ${dejaEnForme ? "0032 DÉJÀ EN FORME CORRECTIVE" : "acte non joué"} · ` +
    `journal : ${dejaEnregistree ? "0032 DÉJÀ ENREGISTRÉE" : "0032 absente du journal"}`,
);

const slug = `epreuve-0032-${Date.now()}`;
const slugTemoine = `temoin-0032-${Date.now()}`;

if (dejaEnForme) {
  if (dejaEnregistree) {
    console.log(`SKIP — déjà enregistrée, AUCUNE instruction rejouée. hash=${hash.slice(0, 12)}`);
  }
  console.log(
    "\n=== 2. ÉPREUVE AVANT — NON JOUÉE : la base est déjà corrective, les six défauts ne sont plus reproductibles ici ===",
  );
  console.log(
    `  · la reproduction du ${colonneLue ? "42703" : "(aucun)"} et des trois 23514 est consignée au premier passage joué (log/v8-apply-0032.log) ;`,
  );
  if (!dejaEnregistree) {
    fail("base corrigée mais migration absente du journal — état incohérent, à nommer avant d'agir");
  }
} else {
  // ------------------------------------------------------------ 2. tenant de preuve + épreuve AVANT
  ctx = await creerTenantDePreuve(slug, slugTemoine);
  console.log(
    `\nTenants éphémères créés : preuve=${ctx.tenantId} (slug ${slug}) · témoin=${ctx.temoinId} — l'atelier de démo n'est pas touché.`,
  );
  console.log("\n=== 2. ÉPREUVE AVANT — les six défauts, chacun attendu par sa SQLSTATE (T010) ===");
  for (const d of defautsAVANT(ctx.ids, ctx.tenantId, ctx.contactId, ctx.principalId)) {
    const r = await tente(d.nom, d.instruction);
    const nommee =
      r.contrainte === d.motif || String(r.message ?? "").toLowerCase().includes(String(d.motif).toLowerCase());
    if (r.code !== d.attendu) {
      fail(
        `AVANT : ${d.nom} → lu ${r.code ?? "SUCCÈS"}, attendu ${d.attendu}${r.message ? ` :: ${r.message}` : ""} — le défaut n'est pas reproduit, la preuve serait fausse`,
      );
    } else if (d.attendu === "23514" && !nommee) {
      ok(`${d.nom} → ${r.code} (motif « ${d.motif} » non nommé dans le message, contrainte lue = ${r.contrainte ?? "?"})`);
    } else {
      ok(`${d.nom} → ${r.code}${r.contrainte ? ` contrainte=${r.contrainte}` : ""}${nommee ? " · motif nommé" : ""}`);
    }
  }
  if (problems > 0) {
    console.error(
      `\nARRÊT AVANT APPLICATION : ${problems} écart(s) sur l'épreuve AVANT. On n'applique pas une correction dont le défaut n'est pas joué.`,
    );
    await nettoyer([ctx.tenantId, ctx.temoinId]);
    console.log("APPLY_EXIT=1");
    process.exit(1);
  }

  // ------------------------------------------------------------ 3. application
  console.log(`\n=== 3. APPLICATION ${MIGRATION_FILE} ===`);
  if (dejaEnregistree) {
    fail("le journal contient déjà 0032 alors que la base n'est pas corrective — application refusée, état à nommer");
  } else {
    const instructions = text
      .split("--> statement-breakpoint")
      .map((chunk) => chunk.trim())
      .filter((chunk) => chunk.replace(/--.*$/gm, "").trim().length > 0);
    console.log(`  ${instructions.length} instructions à jouer`);
    for (const instruction of instructions) {
      const premiere =
        instruction.split("\n").find((l) => l.trim() && !l.trim().startsWith("--")) ?? "";
      const r = await tente(premiere.trim().slice(0, 78), instruction);
      if (r.code === null) console.log("  OK:", premiere.trim().slice(0, 78));
      else fail(`instruction refusée par la base :: ${r.message}\n     (${premiere.trim().slice(0, 78)})`);
    }
    if (problems === 0) {
      await sql.query(
        `INSERT INTO drizzle.__drizzle_migrations (hash, created_at) VALUES ('${hash}', '${String(Date.now())}') ON CONFLICT DO NOTHING`,
      );
      console.log("  RECORDED hash=" + hash.slice(0, 12));
    } else {
      console.error(
        "  ÉCARTS pendant l'application — le journal N'EST PAS écrit (une migration à moitié jouée n'est pas une migration).",
      );
    }
  }
}

// ---------------------------------------------------------------- 4. vérification structurelle
console.log("\n=== 4. VÉRIFICATION STRUCTURELLE RELUE EN BASE (FR-005) ===");
for (const t of TABLES_NOUVELLES) {
  if (await tableExiste(t)) ok(`${t} PRÉSENTE`);
  else fail(`${t} absente après application`);
}
if (await colonneExiste("erp_payments", "installment_id")) ok("erp_payments.installment_id PRÉSENTE (nullable)");
else fail("erp_payments.installment_id absente après application — le rouge gate 7 n'est pas éteint");
const fk = await lireContrainte("erp_payments_installment_fk");
if (!fk) fail("erp_payments_installment_fk absente après application");
else if (fk.action !== "r") fail(`erp_payments_installment_fk : action lue = ${fk.action}, attendu « r » (RESTRICT)`);
else ok(`erp_payments_installment_fk :: ${fk.definition} (ON DELETE RESTRICT lu)`);
const idx = await sql.query(
  `SELECT indexname FROM pg_indexes WHERE schemaname='public'
     AND indexname IN ('crm_deals_tenant_id_unique_index','idx_crm_followups_tenant_open_due','idx_erp_payments_tenant_installment','idx_crm_followups_tenant_deal')`,
);
console.log(`  index créés relus : ${idx.length} / 4 attendu(s) :: ${idx.map((i) => i.indexname).join(", ")}`);
if (idx.length !== 4) fail("index attendus manquants après application");
const bornesApres = await lireBornes();
for (const b of BORNES) {
  const lue = bornesApres.get(b.contrainte);
  if (!lue) {
    fail(`${b.contrainte} introuvable après application — la paire DROP/ADD n'a pas laissé de contrainte`);
    continue;
  }
  const manqueNouvelles = b.nouvelles.filter((n) => !lue.values.includes(n));
  const manqueAnciennes = b.anciennes.filter((n) => !lue.values.includes(n));
  if (lue.values.length !== b.compteAttendu) {
    fail(`${b.contrainte} :: ${lue.values.length} valeurs lues, attendu ${b.compteAttendu} :: ${lue.values.join(", ")}`);
  } else if (manqueNouvelles.length > 0) {
    fail(`${b.contrainte} : valeurs nouvelles absentes :: ${manqueNouvelles.join(", ")}`);
  } else if (manqueAnciennes.length > 0) {
    fail(`${b.contrainte} : l'élargissement a PERDU des valeurs antérieures :: ${manqueAnciennes.join(", ")}`);
  } else {
    ok(`${b.contrainte} :: ${lue.values.length} valeurs, ${b.nouvelles.length} nouvelles présentes, ${b.anciennes.length} anciennes conservées`);
  }
  console.log(`     relu = [${lue.values.join(", ")}]`);
}
const multiBrut = await sql.query(
  `SELECT con.conname, pg_get_constraintdef(con.oid) AS def FROM pg_constraint con
   JOIN pg_namespace ns ON ns.oid = con.connamespace
   WHERE con.contype='f' AND ns.nspname='public' AND con.confdeltype='d'
     AND pg_get_constraintdef(con.oid) !~ 'SET NULL \\('`,
);
console.log(`  compte « SET NULL brut non qualifié » en base : ${multiBrut.length} (0 attendu, invariant 12)`);
for (const m of multiBrut) fail(`FK SET NULL non qualifiée : ${m.conname} :: ${m.def}`);

// ---------------------------------------------------------------- 5. épreuve APRÈS
let apresValide = true;
if (problems > 0) {
  console.log("\n=== 5. ÉPREUVE APRÈS — NON JOUÉE : l'application n'est pas saine ===");
  apresValide = false;
} else {
  if (ctx === null) {
    ctx = await creerTenantDePreuve(slug, slugTemoine);
    console.log(`\nTenants éphémères créés pour l'épreuve APRÈS : preuve=${ctx.tenantId} · témoin=${ctx.temoinId}`);
  }
  try {
    await creerLignesAttendues(ctx);
  } catch (e) {
    fail(`préparation des lignes d'épreuve refusée :: ${String(e?.message ?? e).slice(0, 180)}`);
    apresValide = false;
  }
}
if (apresValide) {
  const exclus = [ctx.tenantId, ctx.temoinId];
  const horsAvant = await compteHorsPreuve(exclus);
  console.log(`\n=== 5. ÉPREUVE APRÈS (T010 / T034) ===`);
  console.log(`lignes hors tenants de preuve AVANT les gestes : ${JSON.stringify(horsAvant)}`);
  for (const g of gestesAPRES(ctx)) {
    const r = await tente(g.nom, g.instruction);
    if (g.attendu === null) {
      if (r.code === null) ok(`${g.nom} : accepté`);
      else fail(`${g.nom} : REFUSÉ (${r.code}) :: ${r.message}`);
    } else {
      if (r.code === g.attendu) ok(`${g.nom} : refusé en ${r.code}${r.contrainte ? ` (${r.contrainte})` : ""}`);
      else fail(`${g.nom} : lu ${r.code ?? "SUCCÈS"}, attendu ${g.attendu}${r.message ? ` :: ${r.message}` : ""}`);
    }
  }

  console.log("\n--- les deux suppressions de cible (RESTRICT d'un côté, SET NULL qualifié de l'autre) ---");
  for (const s of suppressionsAPRES(ctx)) {
    const filleAvant = await etatFille(s.fille);
    const r = await tente(s.nom, s.instruction);
    const filleApres = await etatFille(s.fille);
    const rendu = r.code ?? "AUCUNE_ERREUR";
    console.log(`  · ${s.nom}`);
    console.log(`      cible : SQLSTATE=${rendu}${r.contrainte ? ` contrainte=${r.contrainte}` : ""}${r.message ? ` :: ${r.message}` : ""}`);
    if (s.attendu === null) {
      if (rendu !== "AUCUNE_ERREUR") fail(`${s.nom} : la cible n'a pas pu être supprimée (${rendu})`);
      else if (!filleApres) fail(`${s.nom} : la ligne fille a été DÉTRUITE — la promesse SET NULL n'est pas tenue`);
      else if (filleApres.lien !== null) fail(`${s.nom} : lien laissé à ${JSON.stringify(filleApres.lien)}, attendu NULL`);
      else if (filleApres.tenant_id !== filleAvant?.tenant_id) fail(`${s.nom} : tenant de la ligne fille déplacé — la qualification par colonne a échoué`);
      else ok(`${s.nom} : cible supprimée, ligne fille vivante, lien NULL, tenant_id intact (${filleApres.tenant_id})`);
    } else {
      if (rendu !== s.attendu) fail(`${s.nom} : lu ${rendu}, attendu ${s.attendu}`);
      else if (!filleApres) fail(`${s.nom} : le refus a tout de même effacé la ligne fille`);
      else if (filleApres.lien !== filleAvant?.lien) fail(`${s.nom} : lien passé de ${JSON.stringify(filleAvant?.lien)} à ${JSON.stringify(filleApres.lien)} malgré le refus`);
      else ok(`${s.nom} : suppression refusée en ${s.attendu}, ligne fille et lien intacts (${filleApres.lien})`);
    }
  }

  const horsApres = await compteHorsPreuve(exclus);
  console.log(`\nlignes hors tenants de preuve APRÈS les gestes : ${JSON.stringify(horsApres)}`);
  for (const k of Object.keys(horsApres)) {
    if (horsAvant[k] !== horsApres[k]) {
      fail(`FR-011 : ${k} est passé de ${horsAvant[k]} à ${horsApres[k]} lignes hors tenants de preuve`);
    } else ok(`FR-011 : ${k} inchangé pour les autres tenants (${horsApres[k]})`);
  }
}

// ---------------------------------------------------------------- 6. résidu compté
console.log("\n=== 6. RÉSIDU COMPTÉ (SC-004) ===");
let residu = 0;
if (ctx !== null) {
  const exclus = [ctx.tenantId, ctx.temoinId];
  await nettoyer(exclus);
  for (const table of [...HUIT_TABLES, "kernel_principals"]) {
    if (!(await tableExiste(table))) continue;
    let n = 0;
    for (const t of exclus) {
      const rows = await sql.query(`SELECT count(*)::int AS n FROM "${table}" WHERE tenant_id = ${quote(t)}`);
      n += rows[0].n;
    }
    residu += n;
    console.log(`  ${table} : ${n} ligne(s) des deux tenants de preuve`);
  }
  const restants = await sql.query(
    `SELECT count(*)::int AS n FROM kernel_tenants WHERE id IN (${exclus.map(quote).join(", ")})`,
  );
  console.log(`  kernel_tenants : ${restants[0].n} des deux tenants de preuve (0 attendu)`);
  residu += restants[0].n;
  const horsFin = await compteHorsPreuve(exclus);
  console.log(`lignes des huit tables pour les AUTRES tenants en fin de course : ${JSON.stringify(horsFin)}`);
}
if (residu !== 0) fail(`résidu = ${residu}, attendu 0`);
else ok("résidu = 0 — aucun résidu de preuve");

console.log(`\n=== BILAN === ${problems} écart(s)`);
console.log(problems === 0 ? "APPLY_EXIT=0" : "APPLY_EXIT=1");
process.exit(problems === 0 ? 0 : 1);
