/**
 * Applique la migration 0021 (mail gouverné : table `kernel_mail_outbox`) sur Neon.
 *
 * Même discipline que `apply-0020.mjs` : hachage du fichier, application instruction par
 * instruction (Neon HTTP est mono-instruction), enregistrement dans
 * `drizzle.__drizzle_migrations`, puis VÉRIFICATION RÉELLE en base.
 *
 * CE QUI EST VÉRIFIÉ ICI, et pourquoi :
 *  1. les colonnes et leurs NULLABILITÉS relues dans `information_schema` — le défaut P054
 *     (miroir Drizzle qui mentait sur `artifacts.tenant_id`) ne se rejoue pas ici ;
 *  2. la liste fermée des états comparée au TEXTE du module PUR `src/lib/mail/limits.ts` :
 *     le DUO code ↔ base est mesuré, pas supposé ;
 *  3. l'index unique PARTIEL de déduplication — et sa justification vérifiée PAR LES FAITS :
 *     deux demandes vivantes de même clé sont refusées (`23505`), la même clé est LIBÉRÉE
 *     après une décision (sinon un refus interdirait à jamais de redemander) ;
 *  4. la clé étrangère composite `ON DELETE SET NULL (document_id)` COMPORTALEMENT : supprimer
 *     le devis doit laisser la ligne vivante, son tenant intact et son lien nullifié. La
 *     variante non qualifiée est MESURÉE comme cassante depuis 0020 (`23502` sur `tenant_id`).
 *
 * Les objets d'épreuve sont TOUJOURS supprimés (bloc finally) et le résidu est COMPTÉ.
 * `drizzle/meta/_journal.json` n'est pas touché.
 */
import { neon } from "@neondatabase/serverless";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { config } from "dotenv";

config({ path: ".env.local" });

const url = process.env.DATABASE_URL;
if (!url) {
  console.error("NO_DATABASE_URL");
  process.exit(1);
}

const sql = neon(url);
const MIGRATION_FILE = "drizzle/0021_mail_outbox.sql";
const text = readFileSync(MIGRATION_FILE, "utf8");
const hash = createHash("sha256").update(text).digest("hex");

const existing = await sql.query(`SELECT hash FROM drizzle.__drizzle_migrations`);
const applied = new Set(existing.map((r) => r.hash));
if (applied.has(hash)) {
  console.log("SKIP — déjà enregistrée, VÉRIFICATION quand même. hash=" + hash.slice(0, 12));
} else {
  const statements = text
    .split("--> statement-breakpoint")
    .map((s) => s.trim())
    .filter(Boolean);
  console.log(`APPLY ${MIGRATION_FILE} (${statements.length} statements)`);
  for (const stmt of statements) {
    await sql.query(stmt);
    const label = stmt.split("\n").find((l) => l.trim() && !l.trim().startsWith("--")) ?? "";
    console.log("  OK:", label.trim().slice(0, 72));
  }
  await sql.query(
    `INSERT INTO drizzle.__drizzle_migrations (hash, created_at) VALUES ('${hash}', '${String(Date.now())}') ON CONFLICT DO NOTHING`,
  );
  console.log("RECORDED hash=" + hash.slice(0, 12));
}

// --- Vérification réelle -----------------------------------------------------
const TABLE = "kernel_mail_outbox";
let problems = 0;
const fail = (msg) => {
  console.error("  ✗ " + msg);
  problems += 1;
};

const cols = await sql.query(
  `SELECT column_name, is_nullable, data_type FROM information_schema.columns
   WHERE table_schema='public' AND table_name='${TABLE}' ORDER BY ordinal_position`,
);
if (cols.length === 0) {
  console.error("MISSING TABLE: " + TABLE);
  console.log("VÉRIFICATION : 1 écart(s)");
  process.exit(1);
}
console.log(
  `COLUMNS[${TABLE}]:`,
  cols.map((c) => `${c.column_name}(${c.data_type},null=${c.is_nullable})`).join(", "),
);

const EXPECTED_NULL = {
  tenant_id: "NO",
  principal_id: "NO",
  // NULLABLE par nécessité mesurée : `ON DELETE SET NULL (document_id)`.
  document_id: "YES",
  to_email: "NO",
  to_name: "YES",
  subject: "NO",
  body_text: "NO",
  state: "NO",
  dedupe_key: "NO",
  error_code: "YES",
  provider_message_id: "YES",
  attempts: "NO",
  expires_at: "NO",
  decided_at: "YES",
  decided_by: "YES",
  created_at: "NO",
  updated_at: "NO",
};
for (const [name, expected] of Object.entries(EXPECTED_NULL)) {
  const row = cols.find((c) => c.column_name === name);
  if (!row) {
    fail(`COLONNE ABSENTE: ${TABLE}.${name}`);
    continue;
  }
  if (row.is_nullable !== expected) {
    fail(`NULLABILITÉ ${name}: base=${row.is_nullable}, attendu=${expected}`);
  }
}

const cons = await sql.query(
  `SELECT conname, contype, pg_get_constraintdef(oid) AS def FROM pg_constraint
   WHERE conrelid::regclass::text = '${TABLE}' ORDER BY contype, conname`,
);
for (const c of cons) console.log(`${c.contype.toUpperCase()}[${TABLE}] ${c.conname} :: ${c.def}`);
const byName = new Map(cons.map((c) => [c.conname, c.def ?? ""]));

// 1. Liste fermée : base ↔ texte du module PUR (pas une liste recopiée ici).
const limitsSrc = readFileSync("src/lib/mail/limits.ts", "utf8");
const codeStates = [...(limitsSrc.match(/MAIL_STATES = \[([\s\S]*?)\]/)?.[1] ?? "")]
  .join("")
  .replace(/[\s'"]/g, "");
const codeStateList = [...(limitsSrc.match(/MAIL_STATES = \[([\s\S]*?)\]/)?.[1] ?? "").matchAll(/'([a-z_]+)'/g)].map(
  (m) => m[1],
);
const stateDef = byName.get("kernel_mail_outbox_state_chk") ?? "";
const dbStates = [...stateDef.matchAll(/'([a-z_]+)'/g)].map((m) => m[1]);
if (codeStateList.length === 0) {
  fail("MAIL_STATES introuvable dans src/lib/mail/limits.ts (le DUO code ↔ base n'est plus vérifiable)");
} else if (JSON.stringify(codeStateList.slice().sort()) !== JSON.stringify(dbStates.slice().sort())) {
  fail(`ÉTATS divergents — code=[${codeStateList}] base=[${dbStates}]`);
} else {
  console.log(`STATES OK: [${dbStates}] (code="${codeStates}" == base)`);
}

// 2. Les deux FK composites, dans leur forme EXACTE.
const docFk = byName.get("kernel_mail_outbox_document_fk") ?? "";
if (!/FOREIGN KEY \(tenant_id, document_id\)/.test(docFk)) fail(`FK document inattendue: ${docFk}`);
if (!/ON DELETE SET NULL \(document_id\)/.test(docFk)) {
  fail(`FK document sans action QUALIFIÉE (le SET NULL brut casse la suppression en 23502): ${docFk}`);
}
const prinFk = byName.get("kernel_mail_outbox_principal_fk") ?? "";
if (!/ON DELETE CASCADE/.test(prinFk)) fail(`FK principal inattendue: ${prinFk}`);

// 3. Index : quatre, dont l'unique PARTIEL de déduplication.
const idx = await sql.query(
  `SELECT indexname, indexdef FROM pg_indexes WHERE schemaname='public' AND tablename='${TABLE}' ORDER BY indexname`,
);
for (const i of idx) console.log(`INDEX ${i.indexname} :: ${i.indexdef}`);
const dedupe = idx.find((i) => i.indexname === "kernel_mail_outbox_dedupe_live_unique");
if (!dedupe) fail("index unique partiel de déduplication ABSENT");
else if (!/UNIQUE/.test(dedupe.indexdef) || !/WHERE .*state.*approval_required/.test(dedupe.indexdef)) {
  fail(`index de déduplication non partiel ou mal formé: ${dedupe.indexdef}`);
}
for (const name of [
  "idx_kernel_mail_outbox_tenant_created",
  "idx_kernel_mail_outbox_tenant_state",
  "idx_kernel_mail_outbox_tenant_document",
]) {
  if (!idx.some((i) => i.indexname === name)) fail(`index absent: ${name}`);
}

// --- Épreuves comportementales, en tenant éphémère ---------------------------
const suffix = createHash("sha256").update(String(Date.now())).digest("hex").slice(0, 8);
const slugA = `apply0021-a-${suffix}`;
const slugB = `apply0021-b-${suffix}`;
let tenantA = null;
let tenantB = null;

/** Rend `{ ok, code, message }` : un refus attendu n'est pas une exception qui masque la suite. */
async function attempt(label, statement) {
  try {
    const rows = await sql.query(statement);
    console.log(`  ✓ ${label}`);
    return { ok: true, rows, code: null, message: null };
  } catch (e) {
    console.log(`  · ${label} → refus ${e.code ?? "?"}: ${String(e.message ?? "").slice(0, 120)}`);
    return { ok: false, rows: null, code: e.code ?? null, message: e.message ?? null };
  }
}

async function mailRow(tenantId, principalId, documentId, dedupeKey, overrides = {}) {
  const cols = {
    tenant_id: `'${tenantId}'`,
    principal_id: `'${principalId}'`,
    document_id: documentId ? `'${documentId}'` : "NULL",
    to_email: "'client@exemple.test'",
    to_name: "'Client Épreuve'",
    subject: "'Devis DE-2026-0001'",
    body_text: "'Bonjour, voici votre devis.'",
    dedupe_key: `'${dedupeKey}'`,
    expires_at: "now() + interval '1 hour'",
    ...overrides,
  };
  const names = Object.keys(cols).join(", ");
  const values = Object.values(cols).join(", ");
  return `INSERT INTO "${TABLE}" (${names}) VALUES (${values}) RETURNING id, state`;
}

try {
  const [ta] = await sql.query(
    `INSERT INTO kernel_tenants (slug, name, is_demo) VALUES ('${slugA}', 'Apply 0021 A', true) RETURNING id`,
  );
  const [tb] = await sql.query(
    `INSERT INTO kernel_tenants (slug, name, is_demo) VALUES ('${slugB}', 'Apply 0021 B', true) RETURNING id`,
  );
  tenantA = ta.id;
  tenantB = tb.id;

  const [pa] = await sql.query(
    `INSERT INTO kernel_principals (tenant_id, label, kind, scopes) VALUES ('${tenantA}', 'apply0021-a', 'human', ARRAY['mission:read','mission:write','erp:read','mail:read','mail:write']) RETURNING id`,
  );
  const [pb] = await sql.query(
    `INSERT INTO kernel_principals (tenant_id, label, kind, scopes) VALUES ('${tenantB}', 'apply0021-b', 'human', ARRAY['mission:read']) RETURNING id`,
  );
  const [contact] = await sql.query(
    `INSERT INTO crm_contacts (tenant_id, name, email) VALUES ('${tenantA}', 'Client Épreuve', 'client@exemple.test') RETURNING id`,
  );
  // Le numéro doit satisfaire `erp_documents_number_chk` (`^(DE|FA)-[0-9]{4}-[0-9]{4,6}$`) :
  // une épreuve dont la donnée est refusée par un AUTRE CHECK ne prouve rien du tout.
  const [doc] = await sql.query(
    `INSERT INTO erp_documents (tenant_id, contact_id, kind, number, issued_on) VALUES ('${tenantA}', '${contact.id}', 'quote', 'DE-2026-0021', CURRENT_DATE) RETURNING id`,
  );

  // (a) Un doublon VIVANT est refusé par l'index unique partiel.
  const first = await attempt("a) première demande vivante", await mailRow(tenantA, pa.id, doc.id, `d:${doc.id}:client@exemple.test`));
  if (!first.ok) fail("a) l'insertion initiale devait réussir");
  const dup = await attempt("b) doublon vivant (attendu 23505)", await mailRow(tenantA, pa.id, doc.id, `d:${doc.id}:client@exemple.test`));
  if (dup.ok || dup.code !== "23505") fail(`b) doublon vivant NON refusé (code=${dup.code})`);

  // (b) La clé est LIBÉRÉE après décision : un refus n'interdit pas de redemander.
  const decided = await attempt(
    "c) décision de refus (état + auteur + date)",
    `UPDATE "${TABLE}" SET state='rejected', decided_at=now(), decided_by='${pa.id}', updated_at=now() WHERE dedupe_key='d:${doc.id}:client@exemple.test' RETURNING id`,
  );
  if (!decided.ok) fail("c) la décision devait s'écrire");
  const again = await attempt(
    "d) nouvelle demande sur la clé LIBÉRÉE",
    await mailRow(tenantA, pa.id, doc.id, `d:${doc.id}:client@exemple.test`),
  );
  if (!again.ok) fail(`d) la clé devait être libre après décision (code=${again.code})`);

  // (c) Le principal d'un AUTRE tenant est inreprésentable (FK composite).
  const cross = await attempt(
    "e) principal du tenant B sur une ligne du tenant A (attendu 23503)",
    await mailRow(tenantA, pb.id, doc.id, `x:${doc.id}:cross`),
  );
  if (cross.ok || cross.code !== "23503") fail(`e) cross-tenant NON refusé (code=${cross.code})`);

  // (d) CHECK fermés.
  const badState = await attempt(
    "f) état inconnu (attendu 23514)",
    await mailRow(tenantA, pa.id, doc.id, `s:${doc.id}`, { state: "'sent'" }),
  );
  if (badState.ok || badState.code !== "23514") fail(`f) état inconnu NON refusé (code=${badState.code})`);
  const badBlocked = await attempt(
    "g) bloqué SANS motif (attendu 23514)",
    await mailRow(tenantA, pa.id, doc.id, `b:${doc.id}`, {
      state: "'blocked'",
      decided_at: "now()",
      decided_by: `'${pa.id}'`,
    }),
  );
  if (badBlocked.ok || badBlocked.code !== "23514") fail(`g) blocked sans error_code NON refusé (code=${badBlocked.code})`);
  const badPair = await attempt(
    "h) décision sans auteur (attendu 23514)",
    await mailRow(tenantA, pa.id, doc.id, `p:${doc.id}`, { state: "'approved'", decided_at: "now()" }),
  );
  if (badPair.ok || badPair.code !== "23514") fail(`h) decided_at sans decided_by NON refusé (code=${badPair.code})`);
  const badHeader = await attempt(
    "i) objet avec CR/LF — injection d'en-tête (attendu 23514)",
    await mailRow(tenantA, pa.id, doc.id, `h:${doc.id}`, { subject: "'Objet' || chr(13) || 'Bcc: x@y.z'" }),
  );
  if (badHeader.ok || badHeader.code !== "23514") fail(`i) injection d'en-tête NON refusée (code=${badHeader.code})`);

  // (e) Le chemin NORMAL d'un blocage : approuvé puis bloqué, avec motif, sans identifiant fournisseur.
  const blocked = await attempt(
    "j) approuvé puis bloqué avec motif",
    `UPDATE "${TABLE}" SET state='blocked', error_code='smtp_not_configured', attempts=attempts+1, decided_at=now(), decided_by='${pa.id}', updated_at=now() WHERE state='approved' RETURNING id`,
  );
  const approvedRow = await sql.query(
    `SELECT id FROM "${TABLE}" WHERE tenant_id='${tenantA}' AND state='approval_required' LIMIT 1`,
  );
  if (approvedRow.length > 0) {
    await attempt(
      "j2) approbation de la ligne en attente",
      `UPDATE "${TABLE}" SET state='approved', decided_at=now(), decided_by='${pa.id}', updated_at=now() WHERE id='${approvedRow[0].id}' RETURNING id`,
    );
    await attempt(
      "j3) blocage motivé de la ligne approuvée",
      `UPDATE "${TABLE}" SET state='blocked', error_code='smtp_not_configured', attempts=attempts+1, updated_at=now() WHERE id='${approvedRow[0].id}' RETURNING id`,
    );
  } else {
    fail("j) aucune ligne en attente à approuver — la séquence de blocage n'a pas pu être éprouvée");
  }
  void blocked;
  const [probe] = await sql.query(
    `SELECT provider_message_id, attempts, error_code FROM "${TABLE}" WHERE tenant_id='${tenantA}' AND state='blocked' LIMIT 1`,
  );
  if (!probe) fail("j) aucune ligne bloquée persistée");
  else {
    if (probe.provider_message_id !== null) fail("j) provider_message_id devait rester NULL");
    if (Number(probe.attempts) !== 1) fail(`j) attempts devait être 1, mesuré ${probe.attempts}`);
    if (probe.error_code !== "smtp_not_configured") fail(`j) motif attendu smtp_not_configured, mesuré ${probe.error_code}`);
    console.log(`BLOCKED persisté: error_code=${probe.error_code} attempts=${probe.attempts} provider_message_id=${probe.provider_message_id}`);
  }

  // (f) Suppression RÉELLE du devis : la trace survit, le lien est nullifié, le tenant intact.
  const [beforeDel] = await sql.query(
    `SELECT count(*)::int AS n FROM "${TABLE}" WHERE tenant_id='${tenantA}'`,
  );
  await sql.query(`DELETE FROM erp_documents WHERE tenant_id='${tenantA}' AND id='${doc.id}'`);
  const [afterDel] = await sql.query(
    `SELECT count(*)::int AS n FROM "${TABLE}" WHERE tenant_id='${tenantA}'`,
  );
  const [nulled] = await sql.query(
    `SELECT count(*)::int AS n FROM "${TABLE}" WHERE tenant_id='${tenantA}' AND document_id IS NULL`,
  );
  const [tenantAlive] = await sql.query(`SELECT count(*)::int AS n FROM kernel_tenants WHERE id='${tenantA}'`);
  if (beforeDel.n !== afterDel.n) fail(`k) la suppression du devis a emporté ${beforeDel.n - afterDel.n} ligne(s)`);
  if (nulled.n !== beforeDel.n) fail(`k) seules ${nulled.n}/${beforeDel.n} lignes ont vu leur lien nullifié`);
  if (tenantAlive.n !== 1) fail("k) le tenant a disparu avec le devis (action SET NULL non qualifiée ?)");
  console.log(`SET NULL (document_id) MESURÉ: lignes=${afterDel.n}, liens nullifiés=${nulled.n}, tenant intact=${tenantAlive.n}`);
} catch (e) {
  console.error("ÉPREUVE EN ERREUR:", e.code ?? "", String(e.message ?? e).slice(0, 240));
  problems += 1;
} finally {
  // Balayage TOUJOURS exécuté (leçon de la preuve live 021 : un `process.exit` dans le `try`
  // saute le `finally` et laisse les tenants d'épreuve au voisin).
  for (const slug of [slugA, slugB]) {
    await sql.query(`DELETE FROM kernel_tenants WHERE slug = '${slug}'`);
  }
  const [residual] = await sql.query(
    `SELECT count(*)::int AS n FROM kernel_tenants WHERE slug LIKE 'apply0021-%'`,
  );
  const [rows] = await sql.query(
    `SELECT count(*)::int AS n FROM "${TABLE}" t WHERE NOT EXISTS (SELECT 1 FROM kernel_tenants k WHERE k.id = t.tenant_id)`,
  );
  const [migrations] = await sql.query(`SELECT count(*)::int AS n FROM drizzle.__drizzle_migrations`);
  console.log(`RÉSIDU tenants d'épreuve: ${residual.n} · lignes orphelines: ${rows.n}`);
  console.log(`DRIZZLE_MIGRATIONS: ${migrations.n}`);
  if (residual.n !== 0 || rows.n !== 0) problems += 1;
}

console.log(problems === 0 ? "VÉRIFICATION : 100 % OK" : `VÉRIFICATION : ${problems} écart(s)`);
process.exit(problems === 0 ? 0 : 1);
