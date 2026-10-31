/**
 * Applique la migration 0020 (réveil borné : table `kernel_notifications`) sur Neon.
 * Même discipline que `apply-0019.mjs` : hachage du fichier, application instruction par
 * instruction (Neon HTTP est mono-instruction), enregistrement dans
 * `drizzle.__drizzle_migrations`, puis VÉRIFICATION RÉELLE en base.
 *
 * CE QUI EST VÉRIFIÉ ICI, et pourquoi :
 *  1. les colonnes et leurs NULLABILITÉS relues dans `information_schema` (pas déduites du
 *     texte de migration — le défaut P054 où le miroir Drizzle mentait sur `artifacts`),
 *  2. les trois listes fermées (`kind`, `severity`, `entity_kind`) comparées à celle du
 *     module PUR : le DUO code ↔ base, mesuré sur `pg_get_constraintdef`,
 *  3. l'index unique PARTIEL de déduplication — et sa JUSTIFICATION COMPLÈTE vérifiée par
 *     les faits : deux alertes vivantes de même clé sont refusées (`23505`), la même clé est
 *     LIBÉRÉE quand l'alerte est révoquée (une contrainte totale ferait de toute révocation
 *     une interdiction perpétuelle de re-signalisation),
 *  4. la clé étrangère composite `ON DELETE SET NULL (project_id)` COMPORTALEMENT : une
 *     suppression d'espace doit laisser la notification en vie, son tenant intact et son
 *     lien profond nullifié. La variante non qualifiée (`SET NULL`) est MESURÉE comme
 *     cassante (`23502` sur `tenant_id`), ce qui casserait une capacité déjà `PROVEN-LIVE`.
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
const MIGRATION_FILE = "drizzle/0020_notifications.sql";
const text = readFileSync(MIGRATION_FILE, "utf8");
const hash = createHash("sha256").update(text).digest("hex");

const existing = await sql.query(`SELECT hash FROM drizzle.__drizzle_migrations`);
const applied = new Set(existing.map((r) => r.hash));
const alreadyRecorded = applied.has(hash);
if (alreadyRecorded) {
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

// --- Vérification réelle ---------------------------------------------------
const TABLE = "kernel_notifications";
let problems = 0;

const cols = await sql.query(
  `SELECT column_name, is_nullable, data_type FROM information_schema.columns
   WHERE table_schema='public' AND table_name='${TABLE}' ORDER BY ordinal_position`,
);
if (cols.length === 0) {
  console.error("MISSING TABLE: " + TABLE);
  console.log("VÉRIFICATION : " + problems + " écart(s)");
  process.exit(1);
}
console.log(
  `COLUMNS[${TABLE}]:`,
  cols.map((c) => `${c.column_name}(${c.data_type},null=${c.is_nullable})`).join(", "),
);

// Nullabilités ATTENDUES, relues en base.
const EXPECTED_NULL = {
  tenant_id: "NO",
  principal_id: "NO",
  kind: "NO",
  dedupe_key: "NO",
  title: "NO",
  body: "YES",
  severity: "NO",
  entity_kind: "NO",
  entity_id: "NO",
  project_id: "YES",
  as_of: "NO",
  created_at: "NO",
  read_at: "YES",
  dismissed_at: "YES",
  revoked_at: "YES",
};
for (const [name, expected] of Object.entries(EXPECTED_NULL)) {
  const row = cols.find((c) => c.column_name === name);
  if (!row) {
    console.error(`COLONNE ABSENTE: ${TABLE}.${name}`);
    problems += 1;
    continue;
  }
  if (row.is_nullable !== expected) {
    console.error(`NULLABILITÉ ${name}: base=${row.is_nullable}, attendu=${expected}`);
    problems += 1;
  }
}

const cons = await sql.query(
  `SELECT conname, contype, pg_get_constraintdef(oid) AS def FROM pg_constraint
   WHERE conrelid::regclass::text = '${TABLE}' ORDER BY contype, conname`,
);
for (const c of cons) console.log(`${c.contype.toUpperCase()}[${TABLE}] ${c.conname} :: ${c.def}`);

const byName = new Map(cons.map((c) => [c.conname, c.def ?? ""]));

// 2. Le DUO code ↔ base, sur les trois listes fermées.
const CODE_KINDS = [
  "approval_expiring",
  "approval_pending",
  "deal_expected_close",
  "deliverable_blocked",
  "deliverable_due_soon",
  "deliverable_overdue",
  "invoice_due_soon",
  "invoice_overdue",
  "mission_awaiting_approval",
  "orchestrated_blocked",
  "orchestrated_timed_out",
];
const CODE_SEVERITIES = ["info", "urgent", "warning"];
const CODE_ENTITY_KINDS = ["approval", "deal", "deliverable", "document", "mission", "orchestrated"];

function dbList(conname) {
  const def = byName.get(conname);
  if (!def) return null;
  return [...def.matchAll(/'([a-z_]+)'/g)].map((m) => m[1]).sort();
}
for (const [conname, expected, label] of [
  ["kernel_notifications_kind_chk", CODE_KINDS, "KINDS"],
  ["kernel_notifications_severity_chk", CODE_SEVERITIES, "SEVERITIES"],
  ["kernel_notifications_entity_kind_chk", CODE_ENTITY_KINDS, "ENTITY_KINDS"],
]) {
  const found = dbList(conname);
  if (!found) {
    console.error(`CONTRAINT ABSENT: ${TABLE}.${conname}`);
    problems += 1;
    continue;
  }
  console.log(`${label} base=[${found.join(",")}] code=[${expected.join(",")}]`);
  if (found.join(",") !== expected.join(",")) {
    console.error(`DUO DIVERGENT ${label} : la liste de la base n'est pas celle du module PUR.`);
    problems += 1;
  }
}

// 3. Les fragments signifiants des contraintes composites et partielles.
const EXPECTED = [
  {
    name: "kernel_notifications_principal_fk",
    must: ["FOREIGN KEY (tenant_id, principal_id)", "kernel_principals(tenant_id, id)", "ON DELETE CASCADE"],
  },
  {
    name: "kernel_notifications_tenant_id_unique",
    must: ["UNIQUE (tenant_id, id)"],
  },
  {
    name: "kernel_notifications_project_fk",
    must: [
      "FOREIGN KEY (tenant_id, project_id)",
      "kernel_projects(tenant_id, id)",
      "ON DELETE SET NULL (project_id)",
    ],
  },
  { name: "kernel_notifications_title_chk", must: ["char_length((title)::text) >= 1", "char_length((title)::text) <= 200"] },
  // `body` est de type `text` : la base normalise `char_length(body)` SANS couloir `::text`
  // (contrairement à `title`, varchar, qui le prend). Comparer sur la chaîne exacte de
  // `pg_get_constraintdef` serait donc une attente fausse — fragments SIGNIFIANTS seulement.
  { name: "kernel_notifications_body_chk", must: ["char_length(body) >= 1", "char_length(body) <= 500"] },
  { name: "kernel_notifications_cycle_chk", must: ["dismissed_at", "read_at"] },
];
for (const { name, must } of EXPECTED) {
  const def = byName.get(name);
  if (!def) {
    console.error(`CONTRAINT ABSENT: ${TABLE}.${name}`);
    problems += 1;
    continue;
  }
  const missing = must.filter((f) => !def.includes(f));
  if (missing.length > 0) {
    console.error(`ÉCART ${name} : fragments absents ${JSON.stringify(missing)}\n  constaté: ${def}`);
    problems += 1;
  } else {
    console.log(`VÉRIFIÉ ${name}`);
  }
}

// Les trois index, dont l'index PARTIEL de liste active.
const idx = await sql.query(
  `SELECT indexname, indexdef FROM pg_indexes WHERE schemaname='public' AND tablename='${TABLE}' ORDER BY indexname`,
);
for (const i of idx) console.log(`INDEX[${TABLE}] ${i.indexname} :: ${i.indexdef}`);
// Les index attendus, dont l'index unique PARTIEL de déduplication — la MESURE qui a corrigé
// l'écriture de la migration : une `CONSTRAINT … UNIQUE … WHERE` est un `42601` en base, seul
// un INDEX accepte le prédicat. Il est donc vérifié dans `pg_indexes`, pas dans `pg_constraint`.
const EXPECTED_INDEXES = [
  "kernel_notifications_dedupe_active_unique",
  "idx_kernel_notifications_tenant_created",
  "idx_kernel_notifications_tenant_principal_active",
  "idx_kernel_notifications_tenant_entity",
];
for (const name of EXPECTED_INDEXES) {
  if (!idx.some((i) => i.indexname === name)) {
    console.error(`INDEX ABSENT: ${name}`);
    problems += 1;
  }
}
const dedupeIdx = idx.find((i) => i.indexname === "kernel_notifications_dedupe_active_unique");
if (dedupeIdx) {
  const must = ["UNIQUE", "(tenant_id, dedupe_key)", "WHERE (revoked_at IS NULL)"];
  const missing = must.filter((f) => !dedupeIdx.indexdef.includes(f));
  console.log(`INDEX déduplication :: ${dedupeIdx.indexdef}`);
  if (missing.length > 0) {
    console.error(`ÉCART kernel_notifications_dedupe_active_unique : fragments absents ${JSON.stringify(missing)}`);
    problems += 1;
  }
}
const activeIdx = idx.find((i) => i.indexname === "idx_kernel_notifications_tenant_principal_active");
if (activeIdx && !/WHERE \(revoked_at IS NULL\)/.test(activeIdx.indexdef)) {
  console.error("ÉCART index actif : la condition partielle n'est pas en base.");
  problems += 1;
}

// L'index unique ADDITIF posé sur une table existante : sans lui, la clé composite du
// destinataire n'aurait pas pu être créée (Postgres refuse une FK sur cible non unique).
const targetUniques = await sql.query(
  `SELECT tablename, indexname FROM pg_indexes WHERE schemaname='public'
     AND indexname = 'kernel_principals_tenant_id_unique'`,
);
console.log("TARGET_UNIQUE_INDEXES:", targetUniques.map((u) => `${u.tablename}.${u.indexname}`).join(", ") || "(aucun)");
if (targetUniques.length !== 1) {
  console.error("INDEX UNIQUE CIBLE ABSENT : l'isolation du destinataire n'est pas tenue en base.");
  problems += 1;
}

// --- ÉPREUVES RÉELLES en tenant éphémère -----------------------------------
const slug = `verify-0020-${Date.now().toString(36)}`;
let ephemeralTenantId = null;
const sqlStr = (s) => s.replace(/'/g, "''");
// Tout littéral SQL construit depuis une valeur de ce script passe par `quote` : un apostrophe
// dans une chaîne française (« Espace d'épreuve ») FERME la chaîne et produit un `42601`. C'est
// le défaut réel que la première exécution de ce script a rencontré — consigné pour que la
// leçon tienne ailleurs que dans le journal de sortie.
const quote = (s) => `'${sqlStr(s)}'`;

try {
  const [t] = await sql.query(
    `INSERT INTO kernel_tenants (slug, name, is_demo) VALUES (${quote(slug)}, ${quote("Épreuve 0020")}, false) RETURNING id`,
  );
  ephemeralTenantId = t.id;
  const [p] = await sql.query(
    `INSERT INTO kernel_principals (tenant_id, label, kind, scopes) VALUES ('${t.id}', 'épreuve-0020', 'human', ARRAY['mission:read','notification:read','notification:write']) RETURNING id`,
  );
  const [proj] = await sql.query(
    `INSERT INTO kernel_projects (tenant_id, slug, name, status, created_by) VALUES ('${t.id}', 'espace-epreuve', ${quote("Espace d'épreuve")}, 'active', '${p.id}') RETURNING id`,
  );

  const insertNotif = (key, extra) =>
    sql.query(
      `INSERT INTO kernel_notifications (tenant_id, principal_id, kind, dedupe_key, title, severity, entity_kind, entity_id, project_id, as_of${extra ? ", " + extra.cols : ""}) ` +
        `VALUES ('${t.id}', '${p.id}', 'invoice_overdue', ${quote(key)}, ${quote("Alerte d'épreuve")}, 'urgent', 'document', gen_random_uuid(), '${proj.id}', '2026-10-29'${extra ? ", " + extra.vals : ""}) RETURNING id`,
    );

  // (a) Déduplication PARTIELLE : la même clé vivante est refusée.
  await insertNotif("dup-a");
  let conflictCode = null;
  try {
    await insertNotif("dup-a");
  } catch (e) {
    conflictCode = e.code ?? e.message;
  }
  const liveCount = await sql.query(
    `SELECT count(*)::int AS c FROM kernel_notifications WHERE tenant_id='${t.id}' AND dedupe_key='dup-a'`,
  );
  console.log(`DEDUPE doublon actif refusé=${conflictCode !== null} SQLSTATE=${conflictCode} lignes=${liveCount[0].c}`);
  if (conflictCode === null || liveCount[0].c !== 1) {
    console.error("ÉCART déduplication : deux alertes VIVANTES de même clé ont pu coexister.");
    problems += 1;
  }

  // (b) La clé se LIBÈRE à la révocation — ce qu'une contrainte totale aurait interdit.
  await sql.query(
    `UPDATE kernel_notifications SET revoked_at = now() WHERE tenant_id='${t.id}' AND dedupe_key='dup-a'`,
  );
  let afterRevokeError = null;
  try {
    await insertNotif("dup-a");
  } catch (e) {
    afterRevokeError = e.message;
  }
  const afterCount = await sql.query(
    `SELECT count(*)::int AS c FROM kernel_notifications WHERE tenant_id='${t.id}' AND dedupe_key='dup-a'`,
  );
  console.log(`CLE LIBÉRÉE après révocation := ${afterRevokeError === null} lignes=${afterCount[0].c}`);
  if (afterRevokeError !== null || afterCount[0].c !== 2) {
    console.error("ÉCART libération de clé : une alerte révoquée empêche encore le nouveau signal.");
    problems += 1;
  }

  // (c) `CHECK` du cycle : une lecture POSTÉRIEURE à l'écartement est refusée par la base.
  let cycleError = null;
  try {
    await insertNotif("cycle-bad", {
      cols: "read_at, dismissed_at",
      vals: "now(), (now() - interval '1 hour')",
    });
  } catch (e) {
    cycleError = e.message;
  }
  console.log("CYCLE lecture-after-dismiss refusé:", cycleError !== null, "::", (cycleError ?? "").slice(0, 90));
  if (cycleError === null) {
    console.error("ÉCART kernel_notifications_cycle_chk : la base n'a pas refusé le récit incohérent.");
    problems += 1;
  }

  // (d) Le `CHECK` de kind mord vraiment (un kind que le code ne connaît pas).
  let kindError = null;
  try {
    await sql.query(
      `INSERT INTO kernel_notifications (tenant_id, principal_id, kind, dedupe_key, title, entity_kind, entity_id, as_of)
       VALUES ('${t.id}', '${p.id}', 'kind_invente', 'k1', 'x', 'document', gen_random_uuid(), '2026-10-29')`,
    );
  } catch (e) {
    kindError = e.message;
  }
  console.log("KIND inconnu refusé:", kindError !== null);
  if (kindError === null) {
    console.error("ÉCART kernel_notifications_kind_chk : la base accepte un kind hors liste.");
    problems += 1;
  }

  // (e) L'ÉPREUVE COMPORTAMENTALE de la FK : supprimer l'ESPACE doit laisser la notification
  //     en vie, dans son tenant, le lien profond nullifié — et non échouer sur `tenant_id`.
  const beforeRows = await sql.query(
    `SELECT count(*)::int AS c FROM kernel_notifications WHERE tenant_id='${t.id}' AND project_id='${proj.id}'`,
  );
  let deleteError = null;
  try {
    await sql.query(`DELETE FROM kernel_projects WHERE id = '${proj.id}'`);
  } catch (e) {
    deleteError = e.message;
  }
  const afterRows = await sql.query(
    `SELECT tenant_id, project_id FROM kernel_notifications WHERE tenant_id='${t.id}' AND project_id IS NULL`,
  );
  console.log(
    `FK SET NULL (project_id) : suppression espace erreur=${deleteError === null ? "none" : "OUI"} · notifications liées avant=${beforeRows[0].c} · liens nullifiés après=${afterRows.length}`,
  );
  if (deleteError !== null) {
    console.error("ÉCART FK : la suppression d'un espace échoue à cause de kernel_notifications.");
    problems += 1;
  } else if (afterRows.length !== beforeRows[0].c || afterRows.length === 0) {
    console.error("ÉCART FK : les notifications ne sont pas toutes restées avec project_id NULL.");
    problems += 1;
  }
  const tenantIntact = await sql.query(
    `SELECT count(*)::int AS c FROM kernel_notifications WHERE tenant_id='${t.id}' AND tenant_id IS NOT NULL`,
  );
  console.log("TENANT INTACT après suppression espace:", tenantIntact[0].c);
  if (tenantIntact[0].c === 0) {
    console.error("ÉCART FK : aucune notification ne garde son tenant — l'action a nullé tenant_id.");
    problems += 1;
  }

  // (f) L'ISOLATION DU DESTINATAIRE, éprouvée dans les deux sens. CONTRÔLE POSITIF d'abord, pour
  //      qu'un refus ne soit pas gratuit : un principal qui appartient À CE tenant s'insère.
  const [ownProbe] = await sql.query(
    `INSERT INTO kernel_principals (tenant_id, label, kind, scopes) VALUES ('${t.id}', 'destinataire-propre', 'human', ARRAY['mission:read']) RETURNING id`,
  );
  let sameTenantError = null;
  try {
    await sql.query(
      `INSERT INTO kernel_notifications (tenant_id, principal_id, kind, dedupe_key, title, entity_kind, entity_id, as_of)
       VALUES ('${t.id}', '${ownProbe.id}', 'invoice_overdue', 'meme-tenant', 'x', 'document', gen_random_uuid(), '2026-10-29')`,
    );
  } catch (e) {
    sameTenantError = e.message;
  }
  console.log("DESTINATAIRE du même tenant accepté:", sameTenantError === null, (sameTenantError ?? "").slice(0, 80));
  if (sameTenantError !== null) {
    console.error("ÉCART : le contrôle positif échoue — la preuve de refus ci-dessous ne prouverait rien.");
    problems += 1;
  }

  //      Le voisin, lui, est REFUSÉ PAR LA BASE (et non par une convention du code).
  const [otherTenant] = await sql.query(
    `INSERT INTO kernel_tenants (slug, name, is_demo) VALUES (${quote(slug + "-b")}, ${quote("Voisin 0020")}, false) RETURNING id`,
  );
  const [otherPrincipal] = await sql.query(
    `INSERT INTO kernel_principals (tenant_id, label, kind, scopes) VALUES ('${otherTenant.id}', 'voisin', 'human', ARRAY['mission:read']) RETURNING id`,
  );
  let crossError = null;
  let crossState = null;
  try {
    await sql.query(
      `INSERT INTO kernel_notifications (tenant_id, principal_id, kind, dedupe_key, title, entity_kind, entity_id, as_of)
       VALUES ('${t.id}', '${otherPrincipal.id}', 'invoice_overdue', 'voisin', 'x', 'document', gen_random_uuid(), '2026-10-29')`,
    );
  } catch (e) {
    crossError = e.message;
    crossState = e.code ?? null;
  }
  console.log("DESTINATAIRE inter-tenant refusé:", crossError !== null, "SQLSTATE=" + crossState);
  if (crossError === null) {
    console.error("ÉCART kernel_notifications_principal_fk : une alerte peut viser le principal d'un voisin.");
    problems += 1;
  }

  // (g) CASCADE de suppression de TENANT : rien ne survit hors du cycle de vie du tenant.
  await sql.query(
    `INSERT INTO kernel_notifications (tenant_id, principal_id, kind, dedupe_key, title, entity_kind, entity_id, as_of)
     VALUES ('${otherTenant.id}', '${otherPrincipal.id}', 'invoice_overdue', 'cascade-1', 'x', 'document', gen_random_uuid(), '2026-10-29')`,
  );
  await sql.query(`DELETE FROM kernel_tenants WHERE id = '${otherTenant.id}'`);
  const cascadeLeft = await sql.query(
    `SELECT count(*)::int AS c FROM kernel_notifications WHERE tenant_id = '${otherTenant.id}'`,
  );
  console.log("CASCADE tenant : lignes orphelines =", cascadeLeft[0].c);
  if (cascadeLeft[0].c !== 0) problems += 1;

  // (h) CASCADE de suppression du PRINCIPAL : ses alertes partent avec lui, pas celles du voisin.
  await sql.query(`DELETE FROM kernel_principals WHERE id = '${ownProbe.id}'`);
  const principalLeft = await sql.query(
    `SELECT count(*)::int AS c FROM kernel_notifications WHERE tenant_id='${t.id}' AND principal_id='${ownProbe.id}'`,
  );
  const peerKept = await sql.query(
    `SELECT count(*)::int AS c FROM kernel_notifications WHERE tenant_id='${t.id}' AND principal_id='${p.id}'`,
  );
  console.log(`CASCADE principal : siennes=${principalLeft[0].c} (attendu 0) · celles de l'autre principal intactes=${peerKept[0].c}`);
  if (principalLeft[0].c !== 0 || peerKept[0].c === 0) problems += 1;
} finally {
  if (ephemeralTenantId) {
    // `ON DELETE CASCADE` sur tenant_id emporte notifications, espaces et principaux.
    await sql.query(`DELETE FROM kernel_notifications WHERE tenant_id = '${ephemeralTenantId}'`).catch(() => {});
    await sql.query(`DELETE FROM kernel_tenants WHERE id = '${ephemeralTenantId}'`).catch(() => {});
  }
  await sql.query(`DELETE FROM kernel_tenants WHERE slug LIKE 'verify-0020%'`).catch(() => {});
}

const residue = await sql.query(
  `SELECT count(*)::int AS c FROM kernel_notifications n WHERE NOT EXISTS (SELECT 1 FROM kernel_tenants t WHERE t.id = n.tenant_id)`,
);
const slugResidue = await sql.query(
  `SELECT count(*)::int AS c FROM kernel_tenants WHERE slug LIKE 'verify-0020%'`,
);
console.log(`RÉSIDU : notifications orphelines=${residue[0].c}, tenants d'épreuve=${slugResidue[0].c}`);
if (residue[0].c !== 0 || slugResidue[0].c !== 0) problems += 1;

// --- Grants ----------------------------------------------------------------
const principals = await sql.query(`SELECT array_to_string(scopes, ',') AS scopes FROM kernel_principals`);
for (const x of principals) console.log("SCOPES:", x.scopes);

const missingRead = await sql.query(
  `SELECT count(*)::int AS c FROM kernel_principals
    WHERE scopes @> ARRAY['mission:read']::text[]
      AND NOT (scopes @> ARRAY['notification:read']::text[])`,
);
const missingWrite = await sql.query(
  `SELECT count(*)::int AS c FROM kernel_principals
    WHERE scopes @> ARRAY['mission:write']::text[]
      AND NOT (scopes @> ARRAY['notification:write']::text[])`,
);
console.log(
  `GRANTS : mission:read sans notification:read = ${missingRead[0].c} ; mission:write sans notification:write = ${missingWrite[0].c}`,
);
if (missingRead[0].c !== 0 || missingWrite[0].c !== 0) problems += 1;

// Grant STRICTEMENT additif : aucun principal ne perd une portée préexistante.
const stillHasMission = await sql.query(
  `SELECT count(*)::int AS c FROM kernel_principals WHERE scopes && ARRAY['mission:read','mission:write']::text[]`,
);
console.log("PRINCIPALS_AYANT_MISSION (inchangé par 0020):", stillHasMission[0].c);

const total = await sql.query(`SELECT count(*)::int AS c FROM drizzle.__drizzle_migrations`);
console.log("DRIZZLE_MIGRATIONS:", total[0].c);

const serverVersion = await sql.query(`SHOW server_version`);
console.log("SERVER_VERSION:", JSON.stringify(serverVersion[0]));

console.log(problems === 0 ? "VÉRIFICATION : 100 % OK" : `VÉRIFICATION : ${problems} écart(s)`);
process.exit(problems === 0 ? 0 : 1);
