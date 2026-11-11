/**
 * P072 / C-125 — T016 : **empreinte de structure** d'une base Postgres, et diff objet par objet.
 *
 * Pourquoi ce script et pas un `pg_dump` : la décision **D-6** dit que l'empreinte porte la
 * **structure, jamais les données**. Tout ce qui est lu ici vient de **catalogues**
 * (`information_schema`, `pg_constraint`, `pg_indexes`, `pg_extension`, `pg_type`/`pg_enum`) — aucune
 * table applicative n'est sélectionnée. C'est ce qui permet de comparer la base de l'atelier (données
 * réelles) à une base vierge reconstruite (aucune ligne) sans exposer un contenu.
 *
 * Sept familles, chacune en lignes canoniques triées, puis SHA-256 :
 *   tables · colonnes (`type|nullabilité|défaut`) · contraintes (`pg_get_constraintdef`) ·
 *   index (`indexdef`, hors index portés par une contrainte — sinon chaque PK serait comptée deux fois) ·
 *   vues · séquences · types `enum` (valeurs ordonnées) · extensions (nom + version).
 *
 * `--diff A B` ne rend **pas** seulement « deux hachages différents » : il cite **objet par objet**
 * ce qui est absent de l'un, absent de l'autre, ou **différent** avec les deux définitions. C'est la
 * condition de la branche **D-8 / FR-017** (T020) : statuer sur un écart exige de le nommer.
 *
 * Aucun DDL, aucune écriture — la cible peut être la base de l'atelier sans risque.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { pathToFileURL } from "node:url";
import { resolve } from "node:path";
import { Pool } from "@neondatabase/serverless";

/** Une requête par famille ; chaque ligne est **déjà** la forme canonique (concaténée en SQL). */
export const REQUETTES_EMPREINTE = [
  `select 'table|' || t.table_schema || '.' || t.table_name
     from information_schema.tables t
    where t.table_schema = 'public' and t.table_type = 'BASE TABLE'`,
  `select 'col|' || c.table_schema || '.' || c.table_name || '.' || c.column_name || '|' ||
          c.data_type || '|' || c.is_nullable || '|' ||
          coalesce(replace(c.column_default, chr(10), ' '), '<nul>')
     from information_schema.columns c
    where c.table_schema = 'public'`,
  `select 'contrainte|' || n.nspname || '.' || c.relname || '.' || con.conname || '|' ||
          replace(pg_get_constraintdef(con.oid), chr(10), ' ')
     from pg_constraint con
     join pg_class c on c.oid = con.conrelid
     join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public'`,
  `select 'index|' || i.schemaname || '.' || i.indexname || '|' ||
          replace(i.indexdef, chr(10), ' ')
     from pg_indexes i
    where i.schemaname = 'public'
      and i.indexname not in (select con.conname from pg_constraint con)`,
  `select 'vue|' || v.table_schema || '.' || v.table_name
     from information_schema.views v
    where v.table_schema = 'public'`,
  `select 'sequence|' || s.sequence_schema || '.' || s.sequence_name
     from information_schema.sequences s
    where s.sequence_schema = 'public'`,
  `select 'enum|' || n.nspname || '.' || t.typname || '|' ||
          coalesce(string_agg(e.enumlabel, ',' order by e.enumsortorder), '<vide>')
     from pg_type t
     join pg_namespace n on n.oid = t.typnamespace
     left join pg_enum e on e.enumtypid = t.oid
    where n.nspname = 'public' and t.typtype = 'e'
    group by n.nspname, t.typname`,
  `select 'extension|' || e.extname || '|' || e.extversion
     from pg_extension e
    where e.extname <> 'plpgsql'`,
];

/** Une empreinte = lignes canoniques triées + SHA-256 de cet ensemble. */
export function fabriqueEmpreinte(lignes, meta = {}) {
  const propres = [...new Set(lignes.map((l) => String(l).trim()).filter((l) => l.length > 0))].sort();
  const canonique = propres.join("\n");
  return {
    ...meta,
    objets: propres.length,
    parFamille: compteFamilles(propres),
    sha256: createHash("sha256").update(canonique).digest("hex"),
    lignes: propres,
  };
}

export function compteFamilles(lignes) {
  const par = {};
  for (const l of lignes) {
    const fam = l.split("|")[0];
    par[fam] = (par[fam] || 0) + 1;
  }
  return par;
}

/** Clé d'un objet (famille + nom) : c'est elle que le diff cite, pas la ligne entière. */
export function cleObjet(ligne) {
  const parties = String(ligne).split("|");
  return parties.slice(0, 2).join("|");
}

/**
 * Diff **objet par objet** (FR-017). Trois listes nommées, jamais un simple « les hachages diffèrent ».
 * Une ligne présente des deux côtés mais de définition différente est un écart **de contenu**, le plus
 * dangereux : il dit que le dépôt reconstruit un objet qui n'est pas le même.
 */
export function diffEmpreintes(a, b) {
  const mapA = new Map(a.lignes.map((l) => [cleObjet(l), l]));
  const mapB = new Map(b.lignes.map((l) => [cleObjet(l), l]));
  const absentsDeB = [...mapA.keys()].filter((k) => !mapB.has(k)).map((k) => mapA.get(k));
  const absentsDeA = [...mapB.keys()].filter((k) => !mapA.has(k)).map((k) => mapB.get(k));
  const differents = [...mapA.keys()]
    .filter((k) => mapB.has(k) && mapA.get(k) !== mapB.get(k))
    .map((k) => ({ cle: k, A: mapA.get(k), B: mapB.get(k) }));
  return { absentsDeB, absentsDeA, differents, identique: a.sha256 === b.sha256 };
}

export function rendLeDiff(diff, sourceA, sourceB) {
  const lignes = [];
  lignes.push(`A = ${sourceA}`);
  lignes.push(`B = ${sourceB}`);
  lignes.push(`absents de B : ${diff.absentsDeB.length}`);
  for (const l of diff.absentsDeB) lignes.push(`  [-B] ${l}`);
  lignes.push(`absents de A : ${diff.absentsDeA.length}`);
  for (const l of diff.absentsDeA) lignes.push(`  [-A] ${l}`);
  lignes.push(`présents ailleurs mais DIFFÉRENTS : ${diff.differents.length}`);
  for (const d of diff.differents) {
    lignes.push(`  [≠] ${d.cle}`);
    lignes.push(`      A :: ${d.A}`);
    lignes.push(`      B :: ${d.B}`);
  }
  return lignes.join("\n");
}

function transportNeon(url) {
  const pool = new Pool({ connectionString: url });
  return {
    nom: "neon (session Pool)",
    async requete(sqlTexte) {
      const client = await pool.connect();
      try {
        const r = await client.query(sqlTexte);
        return r.rows.map((row) => Object.values(row)[0]);
      } finally {
        client.release();
      }
    },
    async ferme() {
      await pool.end();
    },
  };
}

function transportConteneur(url, container) {
  let user = "postgres";
  let database = "postgres";
  const sansSchema = String(url).replace(/^postgres(ql)?:\/\//i, "");
  const auth = sansSchema.match(/^([^@]*)@/);
  if (auth) user = auth[1].split(":")[0];
  const chemin = sansSchema.split("@").pop().split("/")[1];
  if (chemin) database = chemin.split("?")[0];
  return {
    nom: `conteneur ${container} (psql)`,
    async requete(sqlTexte) {
      const out = execFileSync(
        "docker",
        ["exec", "-i", container, "psql", "-U", user, "-d", database, "-v", "ON_ERROR_STOP=1", "-tA"],
        { input: sqlTexte + ";\n", encoding: "utf8", maxBuffer: 64 * 1024 * 1024 },
      );
      return out.split("\n").filter((l) => l.trim().length > 0);
    },
    async ferme() {},
  };
}

function transportPsql(url, binaire = "psql") {
  let user = "postgres";
  let database = "postgres";
  let host = "127.0.0.1";
  let port = "5432";
  let password = null;
  const sansSchema = String(url).replace(/^postgres(ql)?:\/\//i, "");
  const auth = sansSchema.match(/^([^@]*)@/);
  if (auth) {
    const [u, ...motDePasse] = auth[1].split(":");
    user = u || user;
    if (motDePasse.length > 0) password = motDePasse.join(":");
  }
  const autorite = sansSchema.split("@").pop().split("/")[0];
  if (autorite) {
    const [h, p] = autorite.split(":");
    if (h) host = h;
    if (p) port = p;
  }
  const chemin = sansSchema.split("@").pop().split("/")[1];
  if (chemin) database = chemin.split("?")[0] || database;
  const env = password ? { ...process.env, PGPASSWORD: password } : process.env;
  return {
    nom: `${binaire} (${host}:${port})`,
    async requete(sqlTexte) {
      const out = execFileSync(
        binaire,
        ["-h", host, "-p", port, "-U", user, "-d", database, "-v", "ON_ERROR_STOP=1", "-tA"],
        { input: sqlTexte + ";\n", encoding: "utf8", maxBuffer: 64 * 1024 * 1024, env },
      );
      return out.split("\n").filter((l) => l.trim().length > 0);
    },
    async ferme() {},
  };
}

async function chargeDepuisCible(opts) {
  const transport = opts.container
    ? transportConteneur(opts.targetUrl, opts.container)
    : opts.psql
      ? transportPsql(opts.targetUrl, opts.psql)
      : transportNeon(opts.targetUrl);
  const lignes = [];
  for (const q of REQUETTES_EMPREINTE) {
    const r = await transport.requete(q);
    lignes.push(...r);
  }
  await transport.ferme();
  return lignes;
}

export function parseArgs(argv) {
  const opts = { dryRun: false, targetUrl: null, container: null, psql: null, out: null, diff: null, aide: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--help" || a === "-h") opts.aide = true;
    else if (a === "--target-url") opts.targetUrl = argv[++i];
    else if (a === "--container") opts.container = argv[++i];
    else if (a === "--psql") opts.psql = argv[i + 1] && !argv[i + 1].startsWith("--") ? argv[++i] : "psql";
    else if (a === "--out") opts.out = argv[++i];
    else if (a === "--diff") opts.diff = [argv[++i], argv[++i]];
    else throw new Error(`argument non reconnu : ${a}`);
  }
  if (opts.container && opts.psql) {
    throw new Error("--container et --psql sont exclusifs (le premier passe par docker exec, le second par le binaire local)");
  }
  if (opts.psql && !opts.targetUrl) {
    throw new Error("--psql exige --target-url (l'URL descriptive du service Postgres)");
  }
  return opts;
}

async function main() {
  let opts;
  try {
    opts = parseArgs(process.argv.slice(2));
  } catch (e) {
    console.error(`schema-fingerprint : ${String(e.message)}`);
    return 2;
  }
  if (opts.aide) {
    console.log(
      [
        "usage :",
        "  node --env-file=.env.local scripts/schema-fingerprint.mjs [--out log/empreinte.json]",
        "  node scripts/schema-fingerprint.mjs --target-url <postgres://…> --container <nom> [--out …]",
        "  node scripts/schema-fingerprint.mjs --target-url <postgres://…> --psql [binaire] [--out …]",
        "  node scripts/schema-fingerprint.mjs --diff <empreinteA.json> <empreinteB.json>",
        "",
        "Lecture de catalogues uniquement : aucune donnée applicative lue, aucun DDL exécuté.",
        "",
        "`--psql [binaire]` (défaut `psql`) : passe par le client Postgres local au lieu d'une session",
        "WebSocket. C'est la forme jouable en CI, où `psql` est installé et où la clé Neon ne l'est pas.",
      ].join("\n"),
    );
    return 0;
  }

  if (opts.diff) {
    const [cheminA, cheminB] = opts.diff;
    if (!cheminA || !cheminB) {
      console.error("schema-fingerprint : --diff exige deux fichiers");
      return 2;
    }
    const a = JSON.parse(readFileSync(cheminA, "utf8"));
    const b = JSON.parse(readFileSync(cheminB, "utf8"));
    const diff = diffEmpreintes(a, b);
    console.log(rendLeDiff(diff, cheminA, cheminB));
    console.log(
      `BILAN : A ${a.objets} objets (${a.sha256.slice(0, 16)}…) · B ${b.objets} objets (${b.sha256.slice(0, 16)}…) · ` +
        `absents de B ${diff.absentsDeB.length} · absents de A ${diff.absentsDeA.length} · différents ${diff.differents.length} · ` +
        `SHA IDENTIQUES : ${diff.identique ? "OUI" : "NON"}`,
    );
    return diff.absentsDeB.length + diff.absentsDeA.length + diff.differents.length === 0 ? 0 : 1;
  }

  if (!opts.targetUrl) {
    opts.targetUrl = process.env.DATABASE_URL || process.env.NEON_DATABASE_URL || null;
  }
  if (!opts.targetUrl) {
    console.error("schema-fingerprint : aucune cible (--target-url, ou DATABASE_URL)");
    return 2;
  }
  console.log(`cible : longueur d'URL ${String(opts.targetUrl).length} (valeur jamais affichée)`);
  const transport = opts.container ? "conteneur" : opts.psql ? "psql" : "neon";
  console.log(`transport : ${transport}`);

  const lignes = await chargeDepuisCible(opts);
  const empreinte = fabriqueEmpreinte(lignes, {
    prisLe: new Date().toISOString(),
    cible:
      transport === "conteneur"
        ? `conteneur ${opts.container}`
        : transport === "psql"
          ? `service Postgres via ${opts.psql} (lecture seule)`
          : "base live (lecture seule)",
  });
  console.log(
    `empreinte : ${empreinte.objets} objets · sha256 ${empreinte.sha256} · familles ${JSON.stringify(empreinte.parFamille)}`,
  );
  if (opts.out) {
    writeFileSync(opts.out, JSON.stringify(empreinte, null, 2), "utf8");
    console.log(`empreinte écrite : ${opts.out}`);
  }
  return 0;
}

const argv1 = process.argv[1] ? pathToFileURL(resolve(process.argv[1])).href : null;
if (argv1 === import.meta.url) {
  void main().then((code) => {
    process.exitCode = code;
  });
}
