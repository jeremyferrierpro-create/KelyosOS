/**
 * Applique la migration 0030 (clés `ON DELETE SET NULL` qualifiées par colonne — feature 047 /
 * P071 / C-101, défaut D-FK-01) sur Neon, et en JOUE la preuve comportementale.
 *
 * Discipline mesurée, reprise des `apply-0020` / `apply-0026` / `apply-0028` :
 *  1. **journal** : hash du fichier, lookup dans `drizzle.__drizzle_migrations` → si déjà
 *     enregistrée ET déjà qualifiée en base : `SKIP`, aucune instruction rejouée, **EXIT 0**
 *     (l'idempotence est jouée par la seconde exécution, pas promie) ;
 *  2. **état avant** : `pg_constraint` + `pg_get_constraintdef` des trois contraintes doivent être
 *     lues **non qualifiées** — sinon le script ÉCHOUÉ EN NOMMANT : on ne prouve pas une
 *     correction sur un état déjà corrigé ;
 *  3. **épreuve AVANT** (T011) : dans un **tenant éphémère** (D-3 — jamais l'atelier de démo),
 *     créer artefact + livrable lié + pièce jointe liée + devis + facture dérivée, puis tenter les
 *     trois `DELETE` de cible et **attendre `23502`**, en citant le message lu ;
 *  4. **application** instruction par instruction (découpeur `--> statement-breakpoint`) ;
 *  5. **vérification structurelle** : `pg_get_constraintdef` relu contient `SET NULL (<colonne>)`
 *     pour les trois, et `tenant_id` n'est JAMAIS la colonne visée ;
 *  6. **épreuve APRÈS** (T014) : les trois mêmes `DELETE` **réussissent**, la ligne fille **existe
 *     encore**, son lien est **NULL**, son `tenant_id` est **identique** à la valeur relevée avant ;
 *  7. **résidu COMPTÉ** : lignes des cinq tables pour le tenant de preuve = 0, le tenant n'existe
 *     plus, et le compte de lignes des **autres** tenants est relevé **avant = après** (FR-011).
 *
 * Aucune valeur de `.env.local` n'est affichée : seulement la longueur de `DATABASE_URL` (FR-012).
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
console.log("DATABASE_URL présent : longueur", url.length, "(valeur jamais affichée)");

const sql = neon(url);
const MIGRATION_FILE = "drizzle/0030_fk_set_null_columns.sql";
const text = readFileSync(MIGRATION_FILE, "utf8");
const hash = createHash("sha256").update(text).digest("hex");

/** Les trois contraintes de la mesure, avec la colonne que la qualification doit viser. */
const LES_TROIS = [
  { table: "prd_deliverables", contrainte: "prd_deliverables_artifact_fk", lien: "artifact_id" },
  { table: "erp_documents", contrainte: "erp_documents_source_quote_fk", lien: "source_quote_id" },
  {
    table: "erp_document_attachments",
    contrainte: "erp_document_attachments_artifact_fk",
    lien: "artifact_id",
  },
];

const noms = LES_TROIS.map((c) => c.contrainte);
const quote = (s) => `'${String(s).replace(/'/g, "''")}'`;

let problems = 0;
const fail = (msg) => {
  console.error("  ✗ " + msg);
  problems += 1;
};
const ok = (msg) => console.log("  ✓ " + msg);

/** Forme réellement stockée des trois contraintes, relue en base (jamais depuis un fichier). */
async function lireFormeDesContraintes() {
  const rows = await sql.query(
    `SELECT con.conname AS contrainte, con.conrelid::regclass::text AS table_porteuse,
            con.confdeltype AS action, pg_get_constraintdef(con.oid) AS definition
     FROM pg_constraint con
     WHERE con.contype = 'f' AND con.conname IN (${noms.map(quote).join(", ")})
     ORDER BY con.conname`,
  );
  return rows.map((r) => ({
    ...r,
    qualifiee: /SET NULL\s*\(([^)]*)\)/i.exec(r.definition)?.[1]?.replace(/"/g, "").trim() ?? null,
  }));
}

async function lireJournal() {
  const rows = await sql.query(`SELECT hash FROM drizzle.__drizzle_migrations`);
  return new Set(rows.map((r) => r.hash));
}

// ---------------------------------------------------------------- 1. état avant
console.log("\n=== 1. ÉTAT AVANT (relu en base, pas dans le fichier) ===");
const formesAvant = await lireFormeDesContraintes();
const formesParNom = new Map(formesAvant.map((f) => [f.contrainte, f]));
for (const { contrainte, table, lien } of LES_TROIS) {
  const lue = formesParNom.get(contrainte);
  if (!lue) {
    fail(`${contrainte} ABSENTE de pg_constraint — rien à corriger, rien à prouver`);
    continue;
  }
  const nu = (lue.definition.match(/FOREIGN KEY \(([^)]*)\)/i)?.[1] ?? "").replace(/"/g, "");
  console.log(`  ${contrainte} :: ${lue.definition}`);
  console.log(`     colonnes locales lues = [${nu}] · qualification = ${lue.qualifiee ?? "AUCUNE"}`);
  if (lue.qualifiee === lien) ok(`${contrainte} est DÉJÀ qualifiée sur (${lien})`);
  else if (lue.qualifiee !== null) fail(`${contrainte} qualifiée sur (${lue.qualifiee}), attendu (${lien})`);
}
const dejaCorrigees = LES_TROIS.every((c) => formesParNom.get(c.contrainte)?.qualifiee === c.lien);
const dejasEnregistree = (await lireJournal()).has(hash);
console.log(
  `  état : ${dejaCorrigees ? "TROIS DÉJÀ QUALIFIÉES" : "au moins une non qualifiée"} · ` +
    `journal : ${dejasEnregistree ? "0030 DÉJÀ ENREGISTRÉE" : "0030 absente du journal"}`,
);

// ---------------------------------------------------------------- scénarios d'épreuve
/**
 * Trois scènes de suppression, une par contrainte. Chaque scène connaît sa cible, sa ligne fille,
 * la colonne de lien et le tenant ; elle ne connaît pas l'issue, qui est mesurée.
 */
const scenes = (id) => [
  {
    nom: "artefact → livrable (prd_deliverables_artifact_fk)",
    cibleTable: "artifacts",
    cibleId: id.artefactLivrable,
    filleTable: "prd_deliverables",
    filleId: id.livrable,
    lien: "artifact_id",
  },
  {
    nom: "artefact → pièce jointe (erp_document_attachments_artifact_fk)",
    cibleTable: "artifacts",
    cibleId: id.artefactPiece,
    filleTable: "erp_document_attachments",
    filleId: id.piece,
    lien: "artifact_id",
  },
  {
    nom: "devis → facture dérivée (erp_documents_source_quote_fk)",
    cibleTable: "erp_documents",
    cibleId: id.devis,
    filleTable: "erp_documents",
    filleId: id.facture,
    lien: "source_quote_id",
  },
];

const etatFille = async (s) => {
  const rows = await sql.query(
    `SELECT "${s.lien}" AS lien, "tenant_id" FROM "${s.filleTable}" WHERE id = ${quote(s.filleId)}`,
  );
  return rows[0] ?? null;
};

/**
 * Tente les trois suppressions et REND ce qui s'est passé sans décider de l'attendu : `code` vaut
 * `"23502"` (le défaut joué), `null` (suppression réussie) ou une autre SQLSTATE (écart nommé).
 * La colonne citée par la base est relevée avec le code : `23502` sans `tenant_id` ne serait pas
 * le défaut de cette unité.
 */
async function jouerSuppressions(label, id) {
  const resultats = [];
  for (const s of scenes(id)) {
    const avant = await etatFille(s);
    let erreur = null;
    try {
      await sql.query(`DELETE FROM "${s.cibleTable}" WHERE id = ${quote(s.cibleId)}`);
    } catch (e) {
      erreur = {
        code: e?.code ?? /SQLSTATE (\d{5})/i.exec(String(e?.message ?? e))?.[1] ?? "INCONNU",
        message: String(e?.message ?? e),
        colonne: e?.column ?? null,
      };
    }
    const apres = await etatFille(s);
    resultats.push({
      scene: s.nom,
      lienAvant: avant?.lien ?? null,
      tenantAvant: avant?.tenant_id ?? null,
      ligneFilleSupprimee: apres === null,
      lienApres: apres?.lien ?? null,
      tenantApres: apres?.tenant_id ?? null,
      code: erreur?.code ?? "AUCUNE_ERREUR",
      colonne: erreur?.colonne ?? null,
      message: erreur?.message?.replace(/\s+/g, " ").trim().slice(0, 180) ?? null,
    });
  }
  console.log(`\n=== ${label} ===`);
  for (const r of resultats) {
    console.log(`  · ${r.scene}`);
    console.log(
      `      suppression cible : SQLSTATE=${r.code}${r.colonne ? ` colonne=${r.colonne}` : ""}${r.message ? ` :: ${r.message}` : ""}`,
    );
    console.log(
      `      ligne fille : présente=${!r.ligneFilleSupprimee} lien=${JSON.stringify(r.lienAvant)}→${JSON.stringify(r.lienApres)} tenant=${r.tenantAvant ? "intact" : "ABSENT"}${r.tenantAvant && r.tenantAvant === r.tenantApres ? " (identique)" : " (CHANGE)"}`,
    );
  }
  return resultats;
}

/** Le tenant de preuve et ses cinq tables, vidés dans l'ordre qui satisfait les `RESTRICT`. */
async function nettoyer(tenantId) {
  const dansLeMonde = [
    "erp_document_attachments",
    "erp_documents",
    "crm_contacts",
    "prd_deliverables",
    "artifacts",
    "kernel_projects",
    "kernel_principals",
  ];
  for (const t of dansLeMonde) {
    await sql.query(`DELETE FROM "${t}" WHERE tenant_id = ${quote(tenantId)}`);
  }
  await sql.query(`DELETE FROM kernel_tenants WHERE id = ${quote(tenantId)}`);
}

// ---------------------------------------------------------------- 2/3. épreuve AVANT
const slug = `epreuve-0030-${String(Date.now())}`;
let tenantId = null;
let ids = null;

/** Les lignes du tenant de preuve, créées une seule fois et réutilisées avant/après. */
async function creerTenantDePreuve() {
  const [t] = await sql.query(
    `INSERT INTO kernel_tenants (slug, name, is_demo) VALUES (${quote(slug)}, ${quote("Épreuve 0030")}, false) RETURNING id`,
  );
  const [p] = await sql.query(
    `INSERT INTO kernel_principals (tenant_id, label, kind, scopes)
     VALUES (${quote(t.id)}, ${quote("épreuve-0030")}, 'human', ARRAY['mission:read']) RETURNING id`,
  );
  const [proj] = await sql.query(
    `INSERT INTO kernel_projects (tenant_id, slug, name, status, created_by)
     VALUES (${quote(t.id)}, ${quote("espace-0030")}, ${quote("Espace d'épreuve 0030")}, 'active', ${quote(p.id)}) RETURNING id`,
  );
  const [contact] = await sql.query(
    `INSERT INTO crm_contacts (tenant_id, name, status)
     VALUES (${quote(t.id)}, ${quote("Client d'épreuve 0030")}, 'client') RETURNING id`,
  );
  const insereArt = async (titre) =>
    sql.query(
      `INSERT INTO artifacts (tenant_id, kernel_project_id, title, type, content, checksum)
       VALUES (${quote(t.id)}, ${quote(proj.id)}, ${quote(titre)}, 'note', ${quote("preuve 0030")}, ${quote("0".repeat(64))}) RETURNING id`,
    );
  const [artefactLivrable] = await insereArt("Artefact preuve de livraison 0030");
  const [artefactPiece] = await insereArt("Artefact pièce jointe 0030");
  const [livrable] = await sql.query(
    `INSERT INTO prd_deliverables (tenant_id, kernel_project_id, title, state, artifact_id, created_by)
     VALUES (${quote(t.id)}, ${quote(proj.id)}, ${quote("Livrable lié 0030")}, 'done', ${quote(artefactLivrable.id)}, ${quote(p.id)}) RETURNING id`,
  );
  const annee = "2030";
  const [devis] = await sql.query(
    `INSERT INTO erp_documents (tenant_id, kernel_project_id, contact_id, kind, number, status, issued_on,
       subtotal_cents, tax_cents, total_cents, created_by)
     VALUES (${quote(t.id)}, ${quote(proj.id)}, ${quote(contact.id)}, 'quote',
       ${quote(`DE-${annee}-0001`)}, 'draft', CURRENT_DATE, 10000, 2000, 12000, ${quote(p.id)}) RETURNING id`,
  );
  const [facture] = await sql.query(
    `INSERT INTO erp_documents (tenant_id, kernel_project_id, contact_id, kind, number, status, issued_on,
       source_quote_id, subtotal_cents, tax_cents, total_cents, created_by)
     VALUES (${quote(t.id)}, ${quote(proj.id)}, ${quote(contact.id)}, 'invoice',
       ${quote(`FA-${annee}-0001`)}, 'draft', CURRENT_DATE, ${quote(devis.id)}, 10000, 2000, 12000, ${quote(p.id)}) RETURNING id`,
  );
  const [piece] = await sql.query(
    `INSERT INTO erp_document_attachments (tenant_id, document_id, filename, mime_type, artifact_id)
     VALUES (${quote(t.id)}, ${quote(facture.id)}, ${quote("piece-0030.pdf")}, 'application/pdf', ${quote(artefactPiece.id)}) RETURNING id`,
  );
  return {
    tenantId: t.id,
    ids: {
      artefactLivrable: artefactLivrable.id,
      artefactPiece: artefactPiece.id,
      livrable: livrable.id,
      devis: devis.id,
      facture: facture.id,
      piece: piece.id,
    },
  };
}

/** Comptage des lignes des tables filles HORS tenant de preuve — le contrôle FR-011. */
async function compteHorsPreuve(tenantExclu) {
  const requetes = {
    prd_deliverables: "prd_deliverables",
    erp_documents: "erp_documents",
    erp_document_attachments: "erp_document_attachments",
  };
  const out = {};
  for (const [nom, table] of Object.entries(requetes)) {
    const rows = await sql.query(
      `SELECT count(*)::int AS n FROM "${table}" WHERE tenant_id <> ${quote(tenantExclu)}`,
    );
    out[nom] = rows[0].n;
  }
  return out;
}

if (dejaCorrigees) {
  if (dejasEnregistree) {
    console.log(`SKIP — déjà enregistrée, AUCUNE instruction rejouée. hash=${hash.slice(0, 12)}`);
  }
  console.log(
    "\n=== 2/3. ÉPREUVE AVANT — NON JOUEE : la base est déjà qualifiée, le défaut n'est plus reproductible ici ===",
  );
  console.log(
    `  · le ${dejasEnregistree ? "journal contient 0030 et" : "journal ne contient PAS 0030 mais"} la forme en base est corrective ;`,
  );
  console.log("  · la reproduction du 23502 est consignée dans log/v3-apply-0030.log (premier passage joué).");
  if (!dejasEnregistree) {
    fail("base corrigée mais migration absente du journal — état incohérent, à nommer avant d'agir");
  }
} else {
  const preuve = await creerTenantDePreuve();
  tenantId = preuve.tenantId;
  ids = preuve.ids;
  console.log(`\nTenant éphémère créé : ${tenantId} (slug ${slug}) — l'atelier de démo n'est pas touché.`);
  const horsAvant = await compteHorsPreuve(tenantId);
  console.log(`lignes hors tenant de preuve AVANT : ${JSON.stringify(horsAvant)}`);

  const avant = await jouerSuppressions("2/3. ÉPREUVE AVANT — défaut attendu (23502 sur tenant_id)", ids);
  for (const r of avant) {
    const citeTenant = r.colonne === "tenant_id" || /tenant_id/i.test(r.message ?? "");
    if (r.code !== "23502") {
      fail(`épreuve AVANT : ${r.scene} n'a PAS rendu 23502 (lu : ${r.code}) — le défaut n'est pas reproduit, la preuve serait fausse`);
    } else if (!citeTenant) {
      fail(`épreuve AVANT : ${r.scene} échoue en 23502 mais pas sur tenant_id :: colonne=${r.colonne} message=${r.message}`);
    } else {
      ok(`${r.scene} : 23502 reproduit, colonne citée = ${r.colonne ?? "tenant_id (dans le message)"}`);
    }
    if (r.ligneFilleSupprimee) fail(`épreuve AVANT : ${r.scene} a supprimé la ligne fille — ce qui n'était pas demandé`);
  }

  // ---------------------------------------------------------------- 4. application
  if (problems > 0) {
    console.error(
      `\nARRÊT AVANT APPLICATION : ${problems} écart(s) sur l'épreuve AVANT. On n'applique pas une correction dont le défaut n'est pas joué.`,
    );
    await nettoyer(tenantId);
    console.log(`APPLY_EXIT=1`);
    process.exit(1);
  }

  console.log(`\n=== 4. APPLICATION ${MIGRATION_FILE} ===`);
  if (dejasEnregistree) {
    fail("le journal contient déjà 0030 alors que la base n'est pas qualifiée — application refusée, état à nommer");
  } else {
    const instructions = text
      .split("--> statement-breakpoint")
      .map((chunk) => chunk.trim())
      .filter((chunk) => chunk.replace(/--.*$/gm, "").trim().length > 0);
    console.log(`  ${instructions.length} instructions à jouer`);
    for (const instruction of instructions) {
      const premiere = instruction.split("\n").find((l) => l.trim() && !l.trim().startsWith("--")) ?? "";
      try {
        await sql.query(instruction);
        console.log("  OK:", premiere.trim().slice(0, 78));
      } catch (e) {
        fail(`instruction refusée par la base :: ${String(e?.message ?? e).slice(0, 200)}\n     (${premiere.trim().slice(0, 78)})`);
      }
    }
    if (problems === 0) {
      await sql.query(
        `INSERT INTO drizzle.__drizzle_migrations (hash, created_at) VALUES ('${hash}', '${String(Date.now())}') ON CONFLICT DO NOTHING`,
      );
      console.log("  RECORDED hash=" + hash.slice(0, 12));
    } else {
      console.error("  ÉCARTS pendant l'application — le journal N'EST PAS écrit (une migration à moitié jouée n'est pas une migration).");
    }
  }
}

// ---------------------------------------------------------------- 5. vérification structurelle
console.log("\n=== 5. VÉRIFICATION STRUCTURELLE RELUE EN BASE (FR-005 / T013) ===");
const formesApres = await lireFormeDesContraintes();
for (const { contrainte, lien } of LES_TROIS) {
  const lue = formesApres.find((f) => f.contrainte === contrainte);
  if (!lue) {
    fail(`${contrainte} introuvable après application — la paire DROP/ADD n'a pas laissé de contrainte`);
    continue;
  }
  if (lue.qualifiee === lien) ok(`${contrainte} :: ON DELETE SET NULL (${lien}) relu en base`);
  else fail(`${contrainte} :: qualification lue = ${lue.qualifiee ?? "AUCUNE"}, attendu (${lien}) :: ${lue.definition}`);
  if (/tenant_id\s*\)?\s*$/i.test(String(lue.qualifiee ?? ""))) fail(`${contrainte} qualifierait tenant_id`);
}
const multiBrut = await sql.query(
  `SELECT con.conname FROM pg_constraint con
   JOIN pg_namespace ns ON ns.oid = con.connamespace
   WHERE con.contype = 'f' AND ns.nspname = 'public' AND con.confdeltype = 'n'
     AND pg_get_constraintdef(con.oid) !~ 'SET NULL \\('
     AND array_length(con.conkey, 1) > 1`,
);
console.log(`  compte « SET NULL multi-colonnes non qualifié » en base : ${multiBrut.length} (3 mesurés avant, 0 attendu)`);
if (multiBrut.length !== 0) {
  for (const m of multiBrut) fail(`contrainte encore en défaut : ${m.conname}`);
}

// ---------------------------------------------------------------- 6. épreuve APRÈS
let apresValide = true;
if (problems > 0) {
  console.log("\n=== 6. ÉPREUVE APRÈS — NON JOUÉE : l'application n'est pas saine ===");
  apresValide = false;
} else if (tenantId === null) {
  // Second passage : la base est déjà corrigée, on crée le tenant de preuve pour la jouer quand même.
  const preuve = await creerTenantDePreuve();
  tenantId = preuve.tenantId;
  ids = preuve.ids;
  console.log(`\nTenant éphémère créé pour l'épreuve APRÈS : ${tenantId}`);
}
if (apresValide) {
  const horsAvantApres = await compteHorsPreuve(tenantId);
  const apres = await jouerSuppressions("6. ÉPREUVE APRÈS — suppression réussie, lien NULL, tenant intact", ids);
  for (const r of apres) {
    if (r.code !== "AUCUNE_ERREUR") {
      fail(`épreuve APRÈS : ${r.scene} échoue encore (${r.code}) :: ${r.message}`);
    } else if (r.ligneFilleSupprimee) {
      fail(`épreuve APRÈS : ${r.scene} a détruit la ligne fille — la promesse n'est pas tenue`);
    } else if (r.lienApres !== null) {
      fail(`épreuve APRÈS : ${r.scene} laisse le lien à ${JSON.stringify(r.lienApres)}, attendu NULL`);
    } else if (r.tenantAvant === null || r.tenantAvant !== r.tenantApres) {
      fail(`épreuve APRÈS : ${r.scene} a déplacé le tenant de la ligne fille (${JSON.stringify(r.tenantAvant)} → ${JSON.stringify(r.tenantApres)})`);
    } else {
      ok(`${r.scene} : cible supprimée, ligne fille vivante, lien NULL, tenant_id intact (${r.tenantAvant})`);
    }
  }
  const horsApres = await compteHorsPreuve(tenantId);
  console.log(`lignes hors tenant de preuve APRÈS : ${JSON.stringify(horsApres)}`);
  for (const k of Object.keys(horsApres)) {
    if (horsAvantApres[k] !== horsApres[k]) fail(`FR-011 : ${k} est passé de ${horsAvantApres[k]} à ${horsApres[k]} lignes hors tenant de preuve`);
    else ok(`FR-011 : ${k} inchangé pour les autres tenants (${horsApres[k]} lignes)`);
  }
}

// ---------------------------------------------------------------- 7. résidu compté
console.log("\n=== 7. RÉSIDU COMPTÉ (SC-004) ===");
let residuTotal = 0;
if (tenantId !== null) {
  await nettoyer(tenantId);
  for (const table of [
    "erp_document_attachments",
    "erp_documents",
    "crm_contacts",
    "prd_deliverables",
    "artifacts",
    "kernel_projects",
    "kernel_principals",
  ]) {
    const rows = await sql.query(
      `SELECT count(*)::int AS n FROM "${table}" WHERE tenant_id = ${quote(tenantId)}`,
    );
    residuTotal += rows[0].n;
    console.log(`  ${table} : ${rows[0].n} ligne(s) du tenant de preuve`);
  }
  const tenantRestant = await sql.query(
    `SELECT count(*)::int AS n FROM kernel_tenants WHERE id = ${quote(tenantId)}`,
  );
  residuTotal += tenantRestant[0].n;
  console.log(`  kernel_tenants (le tenant de preuve lui-même) : ${tenantRestant[0].n}`);
}
if (residuTotal !== 0) fail(`RÉSIDU ${residuTotal} — la preuve a laissé des traces`);
else ok("résidu compté : 0 ligne du tenant de preuve ne subsiste");

console.log(problems === 0 ? "\n0030 : PREUVE OK — les trois suppressions sont rendues" : `\n0030 : ${problems} écart(s)`);
console.log(`APPLY_EXIT=${problems === 0 ? 0 : 1}`);
process.exit(problems === 0 ? 0 : 1);
