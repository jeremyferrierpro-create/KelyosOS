/**
 * P072 / T022 — d'où vient l'**orphelin** `8f249588e08b4c4b…` (id=15, 29/10) ?
 *
 * La sonde (`log/v4-probe-forme-hash.log`) comptait **1** enregistrement de la base live auquel aucun
 * fichier `.sql` **de l'état courant** du dépôt ne correspond. Deux lectures possibles, très
 * différentes : soit le dépôt a **perdu** un fichier (migration fantôme — la base contient un objet
 * que plus rien ne décrit), soit le hash a **dérivé** parce que le fichier a été **modifié après** son
 * application (le principe VI interdit de réécrire une migration appliquée — si c'est ce cas, la
 * réécriture est à dire).
 *
 * La mesure : parcourir l'**histoire Git** de chaque fichier `drizzle/*.sql`, calculer le SHA-256 de
 * chaque version commitée, et chercher celle qui porte le hash orphelin. Les versions non commitées
 * (fichier né après le dernier commit qui le touchait) sont aussi essayées.
 *
 * Lecture seule : git uniquement, aucune base touchée, aucune écriture.
 */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { Pool } from "@neondatabase/serverless";

/** Les orphelins sont lus en base (pas recopiés d'un log) : la mesure est le point de départ. */
async function orphelinsLive() {
  const url = process.env.DATABASE_URL || process.env.NEON_DATABASE_URL;
  if (!url) throw new Error("NO_DATABASE_URL");
  const pool = new Pool({ connectionString: url });
  const client = await pool.connect();
  try {
    const r = await client.query(`select id, hash, created_at from drizzle.__drizzle_migrations order by id`);
    const connues = new Map(
      readdirSync("drizzle")
        .filter((f) => f.endsWith(".sql"))
        .map((f) => [createHash("sha256").update(readFileSync(`drizzle/${f}`, "utf8")).digest("hex"), f]),
    );
    return {
      total: r.rows.length,
      longueurUrl: String(url).length,
      orphelins: r.rows.filter((x) => !connues.has(x.hash)),
    };
  } finally {
    client.release();
    await pool.end();
  }
}

const { total, longueurUrl, orphelins } = await orphelinsLive();
console.log(`DATABASE_URL présent : longueur ${longueurUrl} (valeur jamais affichée)`);
console.log(`enregistrements en base : ${total} · orphelins (aucun fichier de l'état courant) : ${orphelins.length}`);
for (const o of orphelins) {
  console.log(`  ORPHELIN id=${o.id} hash=${o.hash} created_at=${o.created_at} (${new Date(Number(o.created_at)).toISOString()})`);
}

const ORPHELIN = orphelins.length > 0 ? orphelins[0].hash.slice(0, 16) : "aucun";

const git = (args) =>
  execFileSync("git", args, { encoding: "utf8" });

const commits = git(["log", "--all", "--format=%H|%cI"])
  .split("\n")
  .filter((l) => l.trim().length > 0)
  .map((l) => {
    const [h, quand] = l.split("|");
    return { h, quand };
  });

const fichiers = [...new Set(
  git(["log", "--all", "--diff-filter=ACDMRT", "--name-only", "--format=", "--", "drizzle"])
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l.endsWith(".sql")),
)];

console.log(`commits parcourus : ${commits.length} · fichiers .sql vus dans l'histoire : ${fichiers.length}`);

let trouve = [];
for (const f of fichiers) {
  for (const c of commits) {
    let contenu;
    try {
      contenu = git(["show", `${c.h}:${f}`]);
    } catch {
      continue;
    }
    const h = createHash("sha256").update(contenu).digest("hex");
    if (h.startsWith(ORPHELIN)) {
      trouve.push({ f, commit: c.h, quand: c.quand, hash: h });
    }
  }
}

console.log(`\nversions commitées dont le SHA-256 commence par ${ORPHELIN} : ${trouve.length}`);
for (const t of trouve) console.log(`  ${t.f} · commit ${t.commit.slice(0, 12)} · ${t.quand} · ${t.hash.slice(0, 24)}…`);

if (trouve.length === 0) {
  console.log(
    "\nAUCUNE version commitée d'un fichier drizzle/*.sql ne produit ce hash. " +
      "Conséquence à écrire au registre : l'objet correspondant a été appliqué depuis un fichier " +
      "qui n'a JAMAIS été commité (ou depuis une saisie directe) — il n'est donc PAS réductible à un " +
      "fichier du dépôt. La ligne n'est pas effacée (principe VI : elle est une trace d'exécution).",
  );
}
process.exitCode = 0;
