/**
 * P072 / C-125 — T011 · T012 · T013 : applique **toutes** les migrations dans l'ordre du **journal**.
 *
 * Trois règles, toutes mesurées avant d'être écrites :
 *  1. **l'ordre vient de `drizzle/meta/_journal.json`**, pas du système de fichiers : le journal est
 *     l'ordre, le fichier `.sql` est le contenu (décision D-1). Une entrée sans fichier est **fatals**
 *     (exit 2) — un journal qui ment n'est pas un ordre.
 *  2. **le hash est le SHA-256 brut du contenu du fichier** : la forme réellement stockée en base a
 *     été mesurée (`log/v4-probe-forme-hash.log`, 23 fichiers reconnus sur 27, forme « sans
 *     commentaires » : 0 reconnaissance). C'est cette mesure qui fixe la règle de `SKIP`.
 *  3. **une transaction par fichier** : `neon(url).query()` multi-instructions est **refusé** par le
 *     serveur (« cannot insert multiple commands into a prepared statement », mesuré dans
 *     `log/v4-probe-transport-neon.log`), la session `Pool` fonctionne. Le bookkeeping
 *     `(hash, created_at)` est inséré **dans la même transaction** que le DDL : un fichier est
 *     enregistré ou ne l'est pas, jamais à moitié. `drizzle-kit migrate` n'est pas utilisé — son
 *     en-tête historique (`scripts/apply-migrations.mjs`) consigne qu'il exécutait le SQL sans écrire
 *     la ligne de bookkeeping.
 *
 * Garde-fou (T012) : sans `--confirm-live`, le script **refuse avant toute connexion** si l'URL cible
 * n'est pas locale. `--dry-run` ne connecte qu'en **lecture seule** et ne peut rien écrire.
 * `created_at` est en **millisecondes** (mesuré : la division par 1000 de l'énoncé décalerait chaque
 * date en 1970).
 *
 * Aucune valeur d'environnement n'est jamais affichée : seulement la **longueur** de l'URL.
 */
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { pathToFileURL } from "node:url";
import { resolve } from "node:path";
import { Pool } from "@neondatabase/serverless";

const JOURNAL = "drizzle/meta/_journal.json";
const DOSSIER_MIGRATIONS = "drizzle";

/** Découpe un fichier de migration sur le marqueur de Drizzle. */
export function decoupeInstructions(texte) {
  return texte
    .split(/-->\s*statement-breakpoint/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
}

/** Hash réellement comparé en base : sha256 du fichier tel quel (mesuré, pas supposé). */
export function hashFichier(texte) {
  return createHash("sha256").update(texte).digest("hex");
}

/** Entrées du journal, triées sur l'ordre qu'il déclare (`idx`), jamais sur un nom de fichier. */
export function lisLeJournal(texteJson) {
  const journal = JSON.parse(texteJson);
  if (!journal || !Array.isArray(journal.entries)) throw new Error("journal sans tableau `entries`");
  return [...journal.entries].sort((a, b) => a.idx - b.idx);
}

/**
 * Le plan : un `APPLY`/`SKIP` par entrée, avec sa raison. **Pur** — injecté par la garde
 * `src/lib/db/migrations/apply-all-plan.test.ts`, qui n'ouvre aucune base.
 */
export function construisLePlan({ entries, lectureFichier, hashesEnregistres }) {
  const plan = [];
  for (const e of entries) {
    const texte = lectureFichier(e.tag);
    if (texte === undefined || texte === null) {
      throw new Error(`entrée de journal sans fichier : ${e.tag}.sql`);
    }
    const hash = hashFichier(texte);
    const enregistre = hashesEnregistres.get(hash);
    plan.push(
      enregistre !== undefined
        ? { idx: e.idx, tag: e.tag, hash, action: "SKIP", raison: `hash déjà enregistré (id=${enregistre})` }
        : {
            idx: e.idx,
            tag: e.tag,
            hash,
            action: "APPLY",
            raison: "aucun enregistrement à ce hash",
            instructions: decoupeInstructions(texte),
          },
    );
  }
  return plan;
}

/** Cible « locale » : adresse de bouclage ou nom de conteneur de test — pas un atelier partagé. */
export function estLocale(url) {
  let hote;
  try {
    const sansAuth = String(url).replace(/^[a-z]+:\/\//i, "").replace(/^[^/@]*@/, "");
    hote = sansAuth.split("/")[0].split(":")[0];
  } catch {
    return false;
  }
  if (!hote) return false;
  if (["127.0.0.1", "localhost", "::1", "0.0.0.0"].includes(hote)) return true;
  // nom de conteneur Docker (sans point) : réseau privé du test, jamais une base d'atelier
  return /^[a-zA-Z0-9][a-zA-Z0-9_.-]*$/.test(hote) && !hote.includes(".");
}

/**
 * Joue le plan. En `dryRun`, **aucune** méthode d'écriture du runner n'est atteinte : la garde
 * `apply-all-plan.test.ts` le vérifie avec un faux runner qui compte les appels.
 */
export async function joueLePlan({ plan, runner, dryRun = false, quand }) {
  const resultats = [];
  for (const p of plan) {
    if (p.action === "SKIP") {
      resultats.push({ ...p, statut: "SKIP" });
      continue;
    }
    if (dryRun) {
      resultats.push({ ...p, statut: "DRY" });
      continue;
    }
    try {
      await runner.appliqueFichier({
        tag: p.tag,
        hash: p.hash,
        instructions: p.instructions,
        created_at: quand ?? Date.now(),
      });
      resultats.push({ ...p, statut: "APPLY" });
    } catch (err) {
      resultats.push({ ...p, statut: "ÉCHEC", message: String(err && err.message).split("\n")[0] });
      return { resultats, arreteA: p.tag, erreur: err };
    }
  }
  return { resultats, arreteA: null, erreur: null };
}

export function parseArgs(argv) {
  const opts = {
    dryRun: false,
    confirmLive: false,
    targetUrl: null,
    container: null,
    psql: null,
    journalPath: JOURNAL,
    aide: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--dry-run") opts.dryRun = true;
    else if (a === "--confirm-live") opts.confirmLive = true;
    else if (a === "--help" || a === "-h") opts.aide = true;
    else if (a === "--target-url") {
      i++;
      opts.targetUrl = argv[i];
    } else if (a === "--container") {
      i++;
      opts.container = argv[i];
    } else if (a === "--psql") {
      i++;
      opts.psql = argv[i] && !argv[i].startsWith("--") ? argv[i] : "psql";
      if (argv[i] && argv[i].startsWith("--")) i--;
    } else if (a === "--journal") {
      i++;
      opts.journalPath = argv[i];
    } else {
      throw new Error(`argument non reconnu : ${a}`);
    }
  }
  if (opts.container && opts.psql) {
    throw new Error("--container et --psql sont exclusifs (deux façons d'atteindre psql)");
  }
  if ((opts.container || opts.psql) && !opts.targetUrl) {
    throw new Error("--container / --psql exigent --target-url (l'URL descriptive de la base cible)");
  }
  return opts;
}

/** Transport « session Postgres » via `Pool` : une vraie transaction par fichier. */
function creeTransportNeon(url) {
  const pool = new Pool({ connectionString: url });
  return {
    nom: "neon (session Pool)",
    async lisHashs() {
      const client = await pool.connect();
      try {
        const existe = await client.query(
          `SELECT count(*)::int AS n FROM information_schema.tables
            WHERE table_schema = 'drizzle' AND table_name = '__drizzle_migrations'`,
        );
        if (existe.rows[0].n === 0) return new Map();
        const r = await client.query(`SELECT id, hash FROM drizzle.__drizzle_migrations`);
        return new Map(r.rows.map((x) => [x.hash, x.id]));
      } finally {
        client.release();
      }
    },
    async assureBookkeeping() {
      const client = await pool.connect();
      try {
        const existe = await client.query(
          `SELECT count(*)::int AS n FROM information_schema.tables
            WHERE table_schema = 'drizzle' AND table_name = '__drizzle_migrations'`,
        );
        if (existe.rows[0].n > 0) return false;
        // IF NOT EXISTS sur le seul objet de bookkeeping — jamais une migration rejouée (D-4).
        await client.query(`CREATE SCHEMA IF NOT EXISTS drizzle`);
        await client.query(
          `CREATE TABLE IF NOT EXISTS drizzle.__drizzle_migrations (
             id serial PRIMARY KEY, hash text NOT NULL, created_at bigint)`,
        );
        return true;
      } finally {
        client.release();
      }
    },
    async appliqueFichier({ tag, hash, instructions, created_at }) {
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        for (const ins of instructions) await client.query(ins);
        await client.query(
          `INSERT INTO drizzle.__drizzle_migrations (hash, created_at) VALUES ($1, $2)`,
          [hash, String(created_at)],
        );
        await client.query("COMMIT");
      } catch (err) {
        try {
          await client.query("ROLLBACK");
        } catch {
          /* la session meurt avec l'échec : rien de plus à faire */
        }
        throw new Error(`${tag} : ${String(err && err.message).split("\n")[0]}`);
      } finally {
        client.release();
      }
    },
    async ferme() {
      await pool.end();
    },
  };
}

/**
 * Transport `psql` décomposé : soit dans un conteneur Docker (`--container`, la base vierge locale),
 * soit directement (`--psql [binaire]`, le service Postgres d'une CI). **Le même script, le même plan,
 * la même transaction par fichier** — seule la façon d'atteindre le serveur change (D-5 : « même script
 * en CI » n'est pas une formule, c'est ce drapeau).
 */
function litConnexion(url) {
  const c = { user: "postgres", database: "postgres", host: "127.0.0.1", port: "5432", password: null };
  const sansSchema = String(url).replace(/^postgres(ql)?:\/\//i, "");
  const auth = sansSchema.match(/^([^@]*)@/);
  if (auth) {
    const [u, ...motDePasse] = auth[1].split(":");
    c.user = u || c.user;
    if (motDePasse.length > 0) c.password = motDePasse.join(":");
  }
  const autorite = sansSchema.split("@").pop().split("/")[0];
  if (autorite) {
    const [h, p] = autorite.split(":");
    if (h) c.host = h;
    if (p) c.port = p;
  }
  const chemin = sansSchema.split("@").pop().split("/")[1];
  if (chemin) c.database = chemin.split("?")[0] || c.database;
  return c;
}

function creeTransportPsql(url, { container = null, binaire = "psql" } = {}) {
  const c = litConnexion(url);
  const baseArgs = container
    ? ["exec", "-i", container, "psql", "-U", c.user, "-d", c.database]
    : [
        "-h",
        c.host,
        "-p",
        c.port,
        "-U",
        c.user,
        "-d",
        c.database,
      ];
  // Le mot de passe vient de l'URL de service ; il transite par l'environnement du fils et
  // n'est jamais echoed (sinon psql attendrait une saisie sur un stdin déjà occupé par le SQL).
  const env = c.password ? { ...process.env, PGPASSWORD: c.password } : process.env;
  const psql = (script) =>
    execFileSync(container ? "docker" : binaire, [...baseArgs, "-v", "ON_ERROR_STOP=1", "-tA"], {
      input: script,
      encoding: "utf8",
      maxBuffer: 64 * 1024 * 1024,
      env,
    });
  return {
    nom: container ? `conteneur ${container} (psql)` : `${binaire} (${c.host}:${c.port})`,
    async lisHashs() {
      try {
        const out = psql(`SELECT hash || ' ' || id FROM drizzle.__drizzle_migrations`);
        const map = new Map();
        for (const l of out.split("\n").filter((x) => x.trim().length > 0)) {
          const [h, id] = l.trim().split(" ");
          map.set(h, Number(id));
        }
        return map;
      } catch {
        return new Map(); // table absente sur une base vierge : plan = tout APPLY
      }
    },
    async assureBookkeeping() {
      // `true` = le tableau vient d'être créé (base vierge). La question est posée **avant** le DDL,
      // sinon le `IF NOT EXISTS` dirait « créé » alors qu'il a sauté : un log de preuve ne ment pas.
      let dejaLa = 0;
      try {
        dejaLa = Number(
          psql(
            `SELECT count(*) FROM information_schema.tables
              WHERE table_schema = 'drizzle' AND table_name = '__drizzle_migrations'`,
          ).trim(),
        );
      } catch {
        dejaLa = 0;
      }
      psql(
        `CREATE SCHEMA IF NOT EXISTS drizzle;
         CREATE TABLE IF NOT EXISTS drizzle.__drizzle_migrations (
           id serial PRIMARY KEY, hash text NOT NULL, created_at bigint);`,
      );
      return dejaLa === 0;
    },
    async appliqueFichier({ tag, hash, instructions, created_at }) {
      const statements = instructions.map((i) => i.trimEnd().replace(/;+$/, ""));
      // `hash` est un hex SHA-256 calculé ici, pas une saisie : pas d'échappement à inventer.
      statements.push(
        `INSERT INTO drizzle.__drizzle_migrations (hash, created_at) VALUES ('${hash}', ${created_at})`,
      );
      // Une session = une transaction : sans COMMIT atteint, la fermeture de session annule tout.
      const script = ["BEGIN", ...statements, "COMMIT"].join(";\n") + ";\n";
      try {
        psql(script);
      } catch (err) {
        throw new Error(`${tag} : ${String(err && err.message).split("\n").slice(-2).join(" · ")}`);
      }
    },
    async ferme() {},
  };
}

export function resousSource(opts) {
  if (opts.targetUrl) return opts.targetUrl;
  return process.env.DATABASE_URL || process.env.NEON_DATABASE_URL || null;
}

function aide() {
  console.log(
    [
      "usage : node scripts/apply-all.mjs [--dry-run] [--target-url <postgres://…>] [--container <nom>]",
      "                                [--psql [binaire]] [--journal …] [--confirm-live]",
      "",
      "  --dry-run      produit le plan (APPLY/SKIP + raison) — lecture seule, aucune écriture possible.",
      "  --target-url   base cible ; sinon DATABASE_URL / NEON_DATABASE_URL de l'environnement.",
      "  --container    applique via `psql` **dans ce conteneur Docker** (base de test locale).",
      "  --psql         applique via le **binaire psql du contexte courant** (service d'une CI) ;",
      "                 le mot de passe porté par l'URL transite par PGPASSWORD, jamais par la ligne de commande.",
      "  --confirm-live autorisé exigé pour écrire sur une cible non locale.",
    ].join("\n"),
  );
}

async function main() {
  let opts;
  try {
    opts = parseArgs(process.argv.slice(2));
  } catch (e) {
    console.error(`apply-all : ${String(e.message)}`);
    aide();
    return 2;
  }
  if (opts.aide) {
    aide();
    return 0;
  }

  const url = resousSource(opts);
  if (!url) {
    console.error("apply-all : AUCUNE URL cible (--target-url, ou DATABASE_URL dans l'environnement)");
    return 2;
  }
  const nomTransport = opts.container ? "conteneur" : opts.psql ? "psql" : "neon";
  console.log(`cible : longueur d'URL ${String(url).length} (valeur jamais affichée) · transport ${nomTransport}`);

  // ---- garde-fou T012 : AVANT toute connexion ---------------------------------------------------
  if (!opts.dryRun && !estLocale(url) && !opts.confirmLive) {
    console.error(
      "apply-all : REFUSÉ avant toute connexion — la cible n'est pas locale et `--confirm-live` est absent (FR-014).",
    );
    console.error("  locales acceptées sans confirmation : 127.0.0.1, localhost, ::1, nom de conteneur de test.");
    console.error("  pour lire l'état sans rien écrire : --dry-run.");
    return 3;
  }

  let entries;
  try {
    entries = lisLeJournal(readFileSync(opts.journalPath, "utf8"));
  } catch (e) {
    console.error(`apply-all : journal illisible (${opts.journalPath}) — ${String(e.message)}`);
    return 2;
  }

  const transport = opts.container
    ? creeTransportPsql(url, { container: opts.container })
    : opts.psql
      ? creeTransportPsql(url, { binaire: opts.psql })
      : creeTransportNeon(url);
  console.log(`transport : ${transport.nom} · journal ${entries.length} entrées (${opts.journalPath})`);

  const hashes = await transport.lisHashs();
  console.log(`enregistrements déjà en base : ${hashes.size}`);

  const lectureFichier = (tag) => {
    try {
      return readFileSync(`${DOSSIER_MIGRATIONS}/${tag}.sql`, "utf8");
    } catch {
      return undefined;
    }
  };

  let plan;
  try {
    plan = construisLePlan({ entries, lectureFichier, hashesEnregistres: hashes });
  } catch (e) {
    console.error(`apply-all : ${String(e.message)} — le journal promet un fichier qui n'existe pas.`);
    await transport.ferme();
    return 2;
  }

  if (opts.dryRun) {
    const { resultats } = await joueLePlan({ plan, runner: { appliqueFichier: async () => { throw new Error("écriture pendant un --dry-run"); } }, dryRun: true });
    for (const r of resultats) {
      console.log(`  [${r.action === "SKIP" ? "SKIP" : "APPLY"}] ${String(r.idx).padStart(4)} ${r.tag} · ${r.raison}${r.action === "APPLY" ? ` · ${r.instructions.length} instruction(s)` : ""}`);
    }
    const nb = (a) => resultats.filter((r) => r.action === a).length;
    console.log(`--dry-run : APPLY ${nb("APPLY")} · SKIP ${nb("SKIP")} · écriture tentée 0 · DDL rejoué 0`);
    await transport.ferme();
    return 0;
  }

  const cree = await transport.assureBookkeeping();
  if (cree) console.log("  bookkeeping : tableau drizzle.__drizzle_migrations créé (base vierge)");

  const { resultats, arreteA, erreur } = await joueLePlan({ plan, runner: transport });
  for (const r of resultats) {
    const marque = r.statut === "ÉCHEC" ? "ÉCHEC" : r.statut;
    console.log(`  [${marque}] ${String(r.idx).padStart(4)} ${r.tag}${r.message ? ` · ${r.message}` : ""}`);
  }
  const compte = (s) => resultats.filter((r) => r.statut === s).length;
  console.log(`apply-all : APPLY ${compte("APPLY")} · SKIP ${compte("SKIP")} · ÉCHEC ${compte("ÉCHEC")}`);

  if (arreteA) {
    console.error(`apply-all : ARRÊTÉ à ${arreteA} — aucune entrée postérieure n'est enregistrée. ${String(erreur && erreur.message).split("\n")[0]}`);
    await transport.ferme();
    return 1;
  }
  await transport.ferme();
  return 0;
}

// Le module s'exécute comme CLI ; importé par la garde, il n'ouvre **rien**.
const argv1 = process.argv[1] ? pathToFileURL(resolve(process.argv[1])).href : null;
if (argv1 === import.meta.url) {
  void main().then((code) => {
    process.exitCode = code;
  });
}
