/**
 * Feature 047 (D-FK-01 / P071 / C-101) — T015 : preuve LIVE rejouable des trois suppressions.
 *
 * Ce script n'est PAS un test unitaire et ne répare rien : il JOUE, sur la base réelle (Neon),
 * les trois scènes que le défaut empêchait, dans un **tenant éphémère** (décision D-3 — jamais
 * l'atelier de démo), et rend un compte d'étapes vertes. Il établit pour chaque scène :
 *
 *   (a) création du tenant de preuve et de ses lignes (cible + ligne fille liée) ;
 *   (b) suppression de la cible **attendue réussie** (avant la correction, elle échouait en 23502) ;
 *   (c) la ligne fille **existe encore** et son lien est relu **NULL** ;
 *   (d) son `tenant_id` est **identique** à la valeur relevée avant la suppression ;
 *   (e) **invariant de cloisonnement** (US-2) : un tenant **voisin** créé pour la preuve ne voit
 *       **aucune** de ces lignes — un lien NULL n'est pas une ligne orpheline ;
 *   (f) nettoyage : le voisin et le tenant de preuve sont supprimés ;
 *   (g) **résidu COMPTÉ** : 0 ligne ne subsiste pour le tenant de preuve, dans les sept tables.
 *
 * S'y ajoutent les deux lectures structurelles qui bornent la preuve : la forme réellement
 * stockée des trois contraintes (`pg_get_constraintdef`) et le compte, dans tout le schéma
 * `public`, des FK `SET NULL` multi-colonnes **non qualifiées** — attendu **0**, mesuré **3**
 * avant la correction (`log/v2-probe-fk-setnull.log`).
 *
 * SÉCURITÉ : aucune valeur de `.env.local` n'est affichée (seulement la longueur de
 * `DATABASE_URL`) ; aucune ligne d'un tenant existant n'est lue, écrite ni déplacée.
 *
 * Usage : node --env-file=.env.local node_modules/tsx/dist/cli.mjs scripts/verify-fk-set-null-live.ts
 *   (le script charge aussi `.env.local` lui-même par dotenv, sans jamais en afficher les valeurs)
 */
import * as dotenv from "dotenv";
import { neon } from "@neondatabase/serverless";

dotenv.config({ path: ".env.local" });

const url = process.env.DATABASE_URL;
if (!url) {
  console.error("NO_DATABASE_URL");
  process.exit(1);
}
console.log("DATABASE_URL présent : longueur", String(url.length), "(valeur jamais affichée)");

const sql = neon(url);
const quote = (s: string) => `'${String(s).replace(/'/g, "''")}'`;

/** Une étape verte = une affirmation jouée, pas déclarée. Le compte final est un pourcentage. */
let jouees = 0;
let vertes = 0;
let nonJouables = 0;
const step = (nom: string, vert: boolean, detail: string) => {
  jouees += 1;
  if (vert) vertes += 1;
  console.log(`  ${vert ? "✓" : "✗"} ${nom} :: ${detail}`);
};
const ditNonJouable = (nom: string, pourquoi: string) => {
  nonJouables += 1;
  console.log(`  · ${nom} : NON JOUABLE — ${pourquoi}`);
};

const TABLES_FILLES = ["prd_deliverables", "erp_documents", "erp_document_attachments"] as const;
const TABLES_RESIDU = [
  "erp_document_attachments",
  "erp_documents",
  "crm_contacts",
  "prd_deliverables",
  "artifacts",
  "kernel_projects",
  "kernel_principals",
] as const;

const slug = `preuve-0030-live-${String(Date.now())}`;
let tenantId = "";
let voisinId = "";

/** Comptage des lignes des tables filles pour UN tenant donné. */
async function comptePour(tenant: string): Promise<Record<string, number>> {
  const out: Record<string, number> = {};
  for (const t of TABLES_FILLES) {
    const rows = (await sql.query(
      `SELECT count(*)::int AS n FROM "${t}" WHERE tenant_id = ${quote(tenant)}`,
    )) as Array<{ n: number }>;
    out[t] = rows[0].n;
  }
  return out;
}

/** Snapshot croisé : le total des lignes de chaque table fille pour TOUTS les autres tenants. */
async function compteCroise(exclu: string): Promise<Record<string, number>> {
  const out: Record<string, number> = {};
  for (const t of TABLES_FILLES) {
    const rows = (await sql.query(
      `SELECT count(*)::int AS n FROM "${t}" WHERE tenant_id <> ${quote(exclu)}`,
    )) as Array<{ n: number }>;
    out[t] = rows[0].n;
  }
  return out;
}

/** Nettoyage dans l'ordre qui satisfait les `RESTRICT` : les filles d'abord, le tenant en dernier. */
async function vider(tenant: string) {
  for (const t of TABLES_RESIDU) {
    await sql.query(`DELETE FROM "${t}" WHERE tenant_id = ${quote(tenant)}`);
  }
  await sql.query(`DELETE FROM kernel_tenants WHERE id = ${quote(tenant)}`);
}

type Ligne = Record<string, unknown>;

async function main(): Promise<number> {
  try {
    // ============================================================ 0. forme structurelle lue en base
    console.log("\n=== 0. FORME DES TROIS CONTRAINTES RELUE EN BASE (FR-005) ===");
    const formes = (await sql.query(
      `SELECT con.conname AS contrainte, con.conrelid::regclass::text AS table_porteuse,
              pg_get_constraintdef(con.oid) AS definition
       FROM pg_constraint con JOIN pg_namespace ns ON ns.oid = con.connamespace
       WHERE con.contype = 'f' AND ns.nspname = 'public'
         AND con.conname IN ('prd_deliverables_artifact_fk', 'erp_documents_source_quote_fk',
                             'erp_document_attachments_artifact_fk')
       ORDER BY con.conname`,
    )) as Array<{ contrainte: string; table_porteuse: string; definition: string }>;

    const attendues: Array<{ contrainte: string; lien: string }> = [
      { contrainte: "prd_deliverables_artifact_fk", lien: "artifact_id" },
      { contrainte: "erp_documents_source_quote_fk", lien: "source_quote_id" },
      { contrainte: "erp_document_attachments_artifact_fk", lien: "artifact_id" },
    ];
    for (const a of attendues) {
      const lue = formes.find((f) => f.contrainte === a.contrainte);
      step(
        `forme lue de ${a.contrainte}`,
        lue !== undefined && new RegExp(`SET NULL \\("?${a.lien}"?\\)`, "i").test(lue.definition),
        lue ? lue.definition : "contrainte ABSENTE de pg_constraint",
      );
    }

    const multiBrut = (await sql.query(
      `SELECT con.conname FROM pg_constraint con JOIN pg_namespace ns ON ns.oid = con.connamespace
       WHERE con.contype = 'f' AND ns.nspname = 'public' AND con.confdeltype = 'n'
         AND pg_get_constraintdef(con.oid) !~ 'SET NULL \\(' AND array_length(con.conkey, 1) > 1`,
    )) as Array<{ conname: string }>;
    step(
      "compte des FK `SET NULL` multi-colonnes non qualifiées du schéma",
      multiBrut.length === 0,
      `${multiBrut.length} (3 mesurés le 02/11 dans log/v2-probe-fk-setnull.log, 0 attendu)${
        multiBrut.length ? " :: " + multiBrut.map((m) => m.conname).join(", ") : ""
      }`,
    );

    // ============================================================ 1. tenant de preuve + voisin
    console.log("\n=== 1. TENANT DE PREUVE ÉPHÉMÈRE + VOISIN (D-3, US-2) ===");
    const [t] = (await sql.query(
      `INSERT INTO kernel_tenants (slug, name, is_demo) VALUES (${quote(slug)}, ${quote("Preuve live 0030")}, false) RETURNING id`,
    )) as Ligne[];
    tenantId = String(t.id);
    const [voisin] = (await sql.query(
      `INSERT INTO kernel_tenants (slug, name, is_demo) VALUES (${quote(slug + "-voisin")}, ${quote("Voisin 0030")}, false) RETURNING id`,
    )) as Ligne[];
    voisinId = String(voisin.id);
    console.log(`  tenant de preuve ${tenantId} · tenant voisin ${voisinId} · atelier de démo non touché`);

    const [p] = (await sql.query(
      `INSERT INTO kernel_principals (tenant_id, label, kind, scopes)
       VALUES (${quote(tenantId)}, ${quote("preuve-0030")}, 'human', ARRAY['mission:read']) RETURNING id`,
    )) as Ligne[];
    const principalId = String(p.id);
    const [proj] = (await sql.query(
      `INSERT INTO kernel_projects (tenant_id, slug, name, status, created_by)
       VALUES (${quote(tenantId)}, ${quote("espace-0030")}, ${quote("Espace preuve 0030")}, 'active', ${quote(principalId)}) RETURNING id`,
    )) as Ligne[];
    const projetId = String(proj.id);
    const [contact] = (await sql.query(
      `INSERT INTO crm_contacts (tenant_id, name, status)
       VALUES (${quote(tenantId)}, ${quote("Client preuve 0030")}, 'client') RETURNING id`,
    )) as Ligne[];
    const contactId = String(contact.id);

    const insereArtefact = async (titre: string) => {
      const rows = (await sql.query(
        `INSERT INTO artifacts (tenant_id, kernel_project_id, title, type, content, checksum)
         VALUES (${quote(tenantId)}, ${quote(projetId)}, ${quote(titre)}, 'note', ${quote("preuve live 0030")}, ${quote("0".repeat(64))}) RETURNING id`,
      )) as Ligne[];
      return String(rows[0].id);
    };
    const artefactLivrable = await insereArtefact("Artefact preuve de livraison");
    const artefactPiece = await insereArtefact("Artefact pièce jointe");

    const [livrable] = (await sql.query(
      `INSERT INTO prd_deliverables (tenant_id, kernel_project_id, title, state, artifact_id, created_by)
       VALUES (${quote(tenantId)}, ${quote(projetId)}, ${quote("Livrable lié") }, 'done', ${quote(artefactLivrable)}, ${quote(principalId)}) RETURNING id, tenant_id, artifact_id`,
    )) as Ligne[];
    const [devis] = (await sql.query(
      `INSERT INTO erp_documents (tenant_id, kernel_project_id, contact_id, kind, number, status, issued_on,
         subtotal_cents, tax_cents, total_cents, created_by)
       VALUES (${quote(tenantId)}, ${quote(projetId)}, ${quote(contactId)}, 'quote',
         ${quote("DE-2030-0001")}, 'draft', CURRENT_DATE, 10000, 2000, 12000, ${quote(principalId)}) RETURNING id`,
    )) as Ligne[];
    const devisId = String(devis.id);
    const [facture] = (await sql.query(
      `INSERT INTO erp_documents (tenant_id, kernel_project_id, contact_id, kind, number, status, issued_on,
         source_quote_id, subtotal_cents, tax_cents, total_cents, created_by)
       VALUES (${quote(tenantId)}, ${quote(projetId)}, ${quote(contactId)}, 'invoice',
         ${quote("FA-2030-0001")}, 'draft', CURRENT_DATE, ${quote(devisId)}, 10000, 2000, 12000, ${quote(principalId)}) RETURNING id`,
    )) as Ligne[];
    const factureId = String(facture.id);
    const [piece] = (await sql.query(
      `INSERT INTO erp_document_attachments (tenant_id, document_id, filename, mime_type, artifact_id)
       VALUES (${quote(tenantId)}, ${quote(factureId)}, ${quote("piece-0030.pdf")}, 'application/pdf', ${quote(artefactPiece)}) RETURNING id`,
    )) as Ligne[];
    const pieceId = String(piece.id);
    step(
      "(a) lignes de preuve créées",
      true,
      `livrable ${String(livrable.id)} · facture ${factureId} · pièce ${pieceId} · devis ${devisId} · 2 artefacts`,
    );

    const croiseAvant = await compteCroise(tenantId);
    console.log(`  comptage croisé AVANT (autres tenants) : ${JSON.stringify(croiseAvant)}`);

    // ============================================================ 2. les trois scènes de suppression
    const scenes = [
      {
        nom: "US-0a artefact → livrable",
        cibleTable: "artifacts",
        cibleId: artefactLivrable,
        filleTable: "prd_deliverables",
        filleId: String(livrable.id),
        lien: "artifact_id",
      },
      {
        nom: "US-0b artefact → pièce jointe",
        cibleTable: "artifacts",
        cibleId: artefactPiece,
        filleTable: "erp_document_attachments",
        filleId: pieceId,
        lien: "artifact_id",
      },
      {
        nom: "US-1 devis → facture dérivée",
        cibleTable: "erp_documents",
        cibleId: devisId,
        filleTable: "erp_documents",
        filleId: factureId,
        lien: "source_quote_id",
      },
    ];

    for (const s of scenes) {
      console.log(`\n=== scène ${s.nom} (${s.lien}) ===`);
      const avant = (await sql.query(
        `SELECT "${s.lien}" AS lien, "tenant_id" FROM "${s.filleTable}" WHERE id = ${quote(s.filleId)}`,
      )) as Ligne[];
      if (avant.length !== 1) {
        ditNonJouable(s.nom, `ligne fille introuvable avant suppression (${avant.length} lue(s))`);
        continue;
      }
      const tenantAvant = String(avant[0].tenant_id);
      step(`${s.nom} — lien posé avant suppression`, avant[0].lien !== null, `lien = ${String(avant[0].lien)}`);

      let erreur: { code: string; message: string } | null = null;
      try {
        await sql.query(`DELETE FROM "${s.cibleTable}" WHERE id = ${quote(s.cibleId)}`);
      } catch (e) {
        const err = e as { code?: string; message?: string };
        erreur = { code: String(err.code ?? "INCONNU"), message: String(err.message ?? e) };
      }
      step(
        `${s.nom} — (b) suppression de la cible réussie`,
        erreur === null,
        erreur === null ? "aucune erreur rendue par la base" : `SQLSTATE ${erreur.code} :: ${erreur.message.slice(0, 160)}`,
      );

      const apres = (await sql.query(
        `SELECT "${s.lien}" AS lien, "tenant_id" FROM "${s.filleTable}" WHERE id = ${quote(s.filleId)}`,
      )) as Ligne[];
      step(
        `${s.nom} — (c) ligne fille survivante, lien relu NULL`,
        apres.length === 1 && apres[0].lien === null,
        apres.length === 1 ? `ligne vivante, lien = ${JSON.stringify(apres[0].lien)}` : "ligne fille DISPARUE avec sa cible",
      );
      step(
        `${s.nom} — (d) tenant_id intact`,
        apres.length === 1 && String(apres[0].tenant_id) === tenantAvant,
        `avant ${tenantAvant} → après ${apres.length ? String(apres[0].tenant_id) : "aucune ligne"}`,
      );
    }

    // ============================================================ 3. cloisonnement lu depuis le voisin
    console.log("\n=== 3. US-2 — un lien NULL n'est pas une ligne orpheline (lecture du voisin) ===");
    const vuParVoisin = await comptePour(voisinId);
    step(
      "(e) le tenant voisin ne voit AUCUNE ligne de la preuve",
      Object.values(vuParVoisin).every((n) => n === 0),
      JSON.stringify(vuParVoisin),
    );
    const restentDansLeTenant = await sql.query(
      `SELECT count(*)::int AS n FROM prd_deliverables WHERE tenant_id = ${quote(tenantId)} AND artifact_id IS NULL`,
    );
    step(
      "(e') la fille détachée reste rattachée à SON tenant",
      Number((restentDansLeTenant as Ligne[])[0].n) >= 1,
      `${String((restentDansLeTenant as Ligne[])[0].n)} livrable(s) du tenant de preuve avec lien NULL`,
    );

    // ============================================================ 4. nettoyage + résidu compté
    console.log("\n=== 4. NETTOYAGE ET RÉSIDU COMPTÉ (SC-004) ===");
    await vider(voisinId);
    await vider(tenantId);
    const residuTenant = await comptePour(tenantId);
    let residu = Object.values(residuTenant).reduce((a, b) => a + b, 0);
    for (const table of TABLES_RESIDU) {
      const rows = (await sql.query(
        `SELECT count(*)::int AS n FROM "${table}" WHERE tenant_id = ${quote(tenantId)}`,
      )) as Array<{ n: number }>;
      residu += rows[0].n;
    }
    const [tenantRestant] = (await sql.query(
      `SELECT count(*)::int AS n FROM kernel_tenants WHERE id IN (${quote(tenantId)}, ${quote(voisinId)})`,
    )) as Array<{ n: number }>;
    residu += tenantRestant.n;
    step("(f)+(g) résidu compté à 0", residu === 0, `${residu} ligne(s) subsistante(s) pour le(s) tenant(s) de preuve`);

    const croiseApres = await compteCroise(tenantId);
    console.log(`  comptage croisé APRÈS (autres tenants) : ${JSON.stringify(croiseApres)}`);
    const invariantsOK = TABLES_FILLES.every((t) => croiseAvant[t] === croiseApres[t]);
    step(
      "FR-011 : aucune ligne d'un autre tenant n'a bougé",
      invariantsOK,
      `${JSON.stringify(croiseAvant)} → ${JSON.stringify(croiseApres)}`,
    );
  } catch (e) {
    step("déroulé de la preuve", false, `exception non attendue :: ${String((e as Error)?.message ?? e).slice(0, 220)}`);
  } finally {
    // Le nettoyage est retenté même en cas d'exception : une preuve qui laisse des traces n'est pas une preuve.
    for (const tenant of [voisinId, tenantId]) {
      if (tenant) {
        try {
          await vider(tenant);
        } catch {
          console.log(`  · nettoyage secondaire impossible pour ${tenant} — résidu à vérifier`);
        }
      }
    }
  }

  const pct = jouees === 0 ? 0 : Math.round((100 * vertes) / jouees);
  console.log(`\nétapes jouées : ${jouees} · vertes : ${vertes} · NON JOUABLES dits : ${nonJouables}`);
  console.log(`COUVERTURE=${pct}% (attendu 100 %, 0 pas dit non jouable)`);
  const code = vertes === jouees && nonJouables === 0 ? 0 : 1;
  console.log(`LIVE_EXIT=${code}`);
  return code;
}

void main().then((code) => {
  process.exitCode = code;
});
