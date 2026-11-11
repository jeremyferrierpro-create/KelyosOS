/**
 * P072 / C-125 — T021 · T022 : **réconciliation** des fichiers du dépôt qui ne sont **pas**
 * enregistrés dans `drizzle.__drizzle_migrations` de la base de l'atelier.
 *
 * Le défaut mesuré (`log/v4-probe-forme-hash.log`, 03/11) : sur 27 fichiers, **23** ont leur hash en
 * base, **4** non — `0009_executor_id`, `0010_mission_steps_journal`, `0012_real_auth_us1`,
 * `0021_mail_outbox` — et **1** enregistrement est orphelin (`id=15`, `8f249588e08b4c4b…`, 29/10).
 * Ces quatre fichiers ont-ils été **appliqués sans être enregistrés**, ou **jamais appliqués** ? La
 * réponse n'est pas déduite de leur présence dans le dépôt : elle est **lue** dans les catalogues.
 *
 * Deux modes, et l'ordre importe :
 *
 *   `--check` (lecture seule, **aucune écriture possible**) — pour chaque fichier, extraire les
 *   **objets cités** (`CREATE TABLE`, `ADD COLUMN`, `ADD CONSTRAINT`, `CREATE INDEX`, `CREATE TYPE`)
 *   et vérifier un par un qu'ils **existent** en base, avec le **nom de l'objet** dans le compte rendu.
 *
 *   `--confirm-live` (acte engagé) — **seulement** pour les fichiers dont **tous** les objets existent
 *   déjà : `INSERT` d'une ligne `(hash, created_at)` au hash **actuel** du fichier. **Aucun DDL
 *   rejoué** (D-4) : ce mode n'émet que des insertions dans le tableau de bookkeeping. Un fichier dont
 *   un objet manque est **refusé et nommé** — l'enregistrer sans l'avoir joué ferait croire à une base
 *   reconstruisible ce qu'elle n'est pas.
 *
 * L'orphelin n'est **pas** effacé : la ligne existante est une trace d'exécution, pas une erreur de
 * saisie. Le script la **dit** et la laisse en place.
 *
 * Aucune valeur d'environnement affichée : seulement la **longueur** de l'URL.
 */
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { Pool } from "@neondatabase/serverless";

export const FICHIERS_NON_ENREGISTRES = [
  "0009_executor_id",
  "0010_mission_steps_journal",
  "0012_real_auth_us1",
  "0021_mail_outbox",
];

/**
 * Les objets **cités** par un fichier, extraits du texte **après retrait des lignes de commentaire** :
 * une phrase comme « trois tables nouvelles » dans un en-tête n'est pas du DDL (leçon consignée dans la
 * sonde `log/v4-probe-journal.mjs`).
 */
export function objetsCites(texte) {
  const propre = texte
    .split("\n")
    .filter((l) => !l.trim().startsWith("--"))
    .join("\n");
  const o = [];
  const nom = (s) => (s.includes(".") ? s.split(".") : ["public", s]);
  for (const m of propre.matchAll(/CREATE TABLE(?:\s+IF NOT EXISTS)?\s+"?([A-Za-z0-9_.]+)"?/gi)) {
    const [schema, n] = nom(m[1]);
    o.push({ famille: "table", schema, nom: n });
  }
  for (const m of propre.matchAll(
    /ALTER TABLE\s+"?([A-Za-z0-9_.]+)"?\s+ADD COLUMN\s+(?:IF NOT EXISTS\s+)?"?([A-Za-z0-9_]+)"?/gi,
  )) {
    const [schema, table] = nom(m[1]);
    o.push({ famille: "colonne", schema, nom: `${table}.${m[2]}` });
  }
  for (const m of propre.matchAll(/ADD CONSTRAINT\s+"?([A-Za-z0-9_]+)"?/gi)) {
    o.push({ famille: "contrainte", schema: "public", nom: m[1] });
  }
  for (const m of propre.matchAll(
    /CREATE (?:UNIQUE )?INDEX(?:\s+IF NOT EXISTS)?\s+"?([A-Za-z0-9_]+)"?/gi,
  )) {
    o.push({ famille: "index", schema: "public", nom: m[1] });
  }
  for (const m of propre.matchAll(/CREATE TYPE\s+"?([A-Za-z0-9_.]+)"?/gi)) {
    const [schema, n] = nom(m[1]);
    o.push({ famille: "type", schema, nom: n });
  }
  const vus = new Set();
  return o.filter((x) => {
    const k = `${x.famille}|${x.schema}|${x.nom}`;
    if (vus.has(k)) return false;
    vus.add(k);
    return true;
  });
}

/** Vérification existentielle, objet par objet, en lecture de catalogues uniquement. */
export async function verifieObjets(client, objets) {
  const sortie = [];
  for (const o of objets) {
    let existe = false;
    if (o.famille === "table") {
      const r = await client.query(
        `select count(*)::int as n from information_schema.tables where table_schema = $1 and table_name = $2`,
        [o.schema, o.nom],
      );
      existe = r.rows[0].n > 0;
    } else if (o.famille === "colonne") {
      const [table, colonne] = o.nom.split(".");
      const r = await client.query(
        `select count(*)::int as n from information_schema.columns
          where table_schema = $1 and table_name = $2 and column_name = $3`,
        [o.schema, table, colonne],
      );
      existe = r.rows[0].n > 0;
    } else if (o.famille === "contrainte") {
      const r = await client.query(
        `select count(*)::int as n from pg_constraint con
          join pg_namespace n on n.oid = con.connamespace
         where n.nspname = $1 and con.conname = $2`,
        [o.schema, o.nom],
      );
      existe = r.rows[0].n > 0;
    } else if (o.famille === "index") {
      const r = await client.query(
        `select count(*)::int as n from pg_indexes where schemaname = $1 and indexname = $2`,
        [o.schema, o.nom],
      );
      existe = r.rows[0].n > 0;
    } else {
      const r = await client.query(
        `select count(*)::int as n from pg_type t
          join pg_namespace n on n.oid = t.typnamespace
         where n.nspname = $1 and t.typname = $2`,
        [o.schema, o.nom],
      );
      existe = r.rows[0].n > 0;
    }
    sortie.push({ ...o, existe });
  }
  return sortie;
}

async function main() {
  const argv = process.argv.slice(2);
  const checkSeul = argv.includes("--check");
  const confirme = argv.includes("--confirm-live");
  if (checkSeul === confirme) {
    console.error("usage : node --env-file=.env.local scripts/reconcile-live-journal.mjs --check | --confirm-live");
    console.error("  --check        lecture seule : les objets cités existent-ils ? (aucune écriture possible)");
    console.error("  --confirm-live acte engagé : enregistre au hash actuel, UNIQUEMENT les fichiers tout joués");
    return 2;
  }

  const url = process.env.DATABASE_URL || process.env.NEON_DATABASE_URL;
  if (!url) {
    console.error("NO_DATABASE_URL");
    return 2;
  }
  console.log(`DATABASE_URL présent : longueur ${String(url).length} (valeur jamais affichée)`);

  const pool = new Pool({ connectionString: url });
  const client = await pool.connect();
  let refus = 0;
  try {
    const ens = await client.query(
      `select id, hash, created_at from drizzle.__drizzle_migrations order by id`,
    );
    const parHash = new Map(ens.rows.map((r) => [r.hash, r]));
    console.log(`base : ${ens.rows.length} enregistrements · id max ${Math.max(...ens.rows.map((r) => r.id))}`);

    // ---- T022 : croiser avec la sonde ---------------------------------------------------------
    console.log(`\n=== T022 — croisement avec la sonde de hash ===`);
    const hashesActuels = new Map();
    for (const tag of FICHIERS_NON_ENREGISTRES) {
      const h = createHash("sha256").update(readFileSync(`drizzle/${tag}.sql`, "utf8")).digest("hex");
      hashesActuels.set(h, tag);
    }
    const reconnus = ens.rows.filter((r) => hashesActuels.has(r.hash));
    console.log(
      `des 4 fichiers non enregistrés, un porte-t-il DÉJÀ un enregistrement à son hash ACTUEL : ${reconnus.length} (attendu 0 — sinon ils ne seraient plus « non enregistrés »)`,
    );
    const orphelins = ens.rows.filter((r) => !hashesActuels.has(r.hash));
    console.log(
      `enregistrements sans hash correspondant à l'un de ces 4 fichiers : ${orphelins.length} — la sonde comparait aux 27 fichiers : elle disait 1 orphelin (id=15), il n'est PAS touché ici`,
    );

    // ---- T021 : les objets cités existent-ils ? ----------------------------------------------
    console.log(`\n=== T021 — les objets cités par chaque fichier existent-ils en base ? ===`);
    const etat = [];
    for (const tag of FICHIERS_NON_ENREGISTRES) {
      const texte = readFileSync(`drizzle/${tag}.sql`, "utf8");
      const hash = createHash("sha256").update(texte).digest("hex");
      const objets = await verifieObjets(client, objetsCites(texte));
      const deja = parHash.get(hash);
      const e = {
        tag,
        hash,
        deja: Boolean(deja),
        total: objets.length,
        presents: objets.filter((x) => x.existe).length,
        objets,
      };
      etat.push(e);
      console.log(
        `\n${tag} · hash ${hash.slice(0, 16)}… · ${e.presents}/${e.total} objets présents · ${deja ? `DÉJÀ ENREGISTRÉ id=${deja.id}` : "non enregistré"}`,
      );
      for (const x of e.objets) console.log(`  ${x.existe ? "présent" : "ABSENT"} · ${x.famille} ${x.schema}.${x.nom}`);
    }

    if (checkSeul) {
      const joues = etat.filter((e) => e.total > 0 && e.presents === e.total);
      const incomplets = etat.filter((e) => e.total === 0 || e.presents !== e.total);
      console.log(
        `\n--check : ${etat.length} fichiers · ${joues.length} entièrement joués · ${incomplets.length} à statuer (${incomplets.map((e) => e.tag).join(", ") || "aucun"})`,
      );
      console.log("--check : AUCUNE écriture émise.");
      return 0;
    }

    console.log(`\n=== --confirm-live : enregistrement des fichiers tout joués — AUCUN DDL rejoué ===`);
    for (const e of etat) {
      if (e.deja) {
        console.log(`  [RECORD] ${e.tag} — déjà enregistré, rien à faire`);
        continue;
      }
      if (e.total === 0) {
        console.error(`  [REFUSÉ] ${e.tag} — aucun objet vérifiable cité : l'enregistrer serait un aveugle`);
        refus++;
        continue;
      }
      if (e.presents !== e.total) {
        const m = e.objets.filter((x) => !x.existe).map((x) => `${x.famille} ${x.schema}.${x.nom}`);
        console.error(`  [REFUSÉ] ${e.tag} — objets absents en base : ${m.join(", ")} (DDL non rejoué, D-4)`);
        refus++;
        continue;
      }
      await client.query("BEGIN");
      try {
        await client.query(
          `insert into drizzle.__drizzle_migrations (hash, created_at) values ($1, $2)`,
          [e.hash, String(Date.now())],
        );
        await client.query("COMMIT");
        console.log(`  [ENREGISTRÉ] ${e.tag} · hash ${e.hash.slice(0, 16)}… · un seul INSERT, 0 instruction de DDL`);
      } catch (err) {
        await client.query("ROLLBACK");
        console.error(`  [ÉCHEC] ${e.tag} — ${String(err && err.message).split("\n")[0]}`);
        refus++;
      }
    }
    const apres = await client.query(`select count(*)::int as n from drizzle.__drizzle_migrations`);
    console.log(`après : ${apres.rows[0].n} enregistrements en base`);
    return refus === 0 ? 0 : 1;
  } finally {
    client.release();
    await pool.end();
  }
}

void main().then((code) => {
  process.exitCode = code;
});
