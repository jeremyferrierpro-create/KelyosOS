/**
 * P072 / C-125 — T018 : **l'épreuve de reconstruction sur base vierge** (D-5), jouée ici de bout en
 * bout, avec son nettoyage.
 *
 * Ce que la tâche refuse d'être : une affirmation. Le dépôt prétend « pouvoir reconstruire sa base » ;
 * la seule manière de le savoir est de la reconstruire **ailleurs** — une base vide dans un conteneur
 * **nommé et jetable** — puis de comparer la **structure** obtenue à celle de l'atelier
 * (`scripts/schema-fingerprint.mjs`, D-6 : des objets, jamais des lignes).
 *
 * Ordre joué, et c'est cet ordre que le log doit montrer :
 *   1. conteneur `pgvector/pgvector:pg18` — l'image porte l'extension `vector` que `0001` et `0013`
 *      demandent ; `postgres:16-alpine` échouerait sur ce point (D-5, mesuré) ;
 *   2. mot de passe **généré et jamais affiché**, port **lié à 127.0.0.1** uniquement ;
 *   3. attente **bornée par requête** : `pg_isready` en boucle fermée (aucun `sleep` à l'aveugle) ;
 *   4. `CREATE SCHEMA drizzle` (le schéma du bookkeeping, pas un objet métier) ;
 *   5. `apply-all` **passage 1** → `APPLY 27` (SC-001) ;
 *   6. `apply-all` **passage 2** → `SKIP 27`, 0 instruction rejouée, `EXIT 0` (SC-002) ;
 *   7. empreinte de la base reconstruite, puis `--diff` contre l'empreinte live ;
 *   8. `docker rm -f` et **résidu compté** (conteneurs nommés, volumes) — FR-007.
 *
 * La base de l'atelier n'est **jamais** écrite par ce script : la cible est le conteneur, et le diff
 * lit un fichier d'empreinte produit au préalable.
 */
import { execFileSync, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { createServer } from "node:net";
import { existsSync } from "node:fs";

const IMAGE = "pgvector/pgvector:pg18";
const NOM_DE_BASE = "aria-blank-p072";
const EMPREINTE_LIVE = "log/v4-fingerprint-live.json";
const EMPREINTE_VIERGE = "log/v4-fingerprint-blank.json";

const docker = (args, options = {}) =>
  execFileSync("docker", args, { encoding: "utf8", maxBuffer: 64 * 1024 * 1024, ...options });

/** Port libre lié à la bouclage (le conteneur n'est jamais exposé au réseau). */
function cherchePortLibre() {
  return new Promise((res, rej) => {
    const srv = createServer();
    srv.on("error", rej);
    srv.listen(0, "127.0.0.1", () => {
      const port = srv.address().port;
      srv.close(() => res(port));
    });
  });
}

const dors = (ms) => new Promise((r) => setTimeout(r, ms));

/** Attente **bornée** : `pg_isready` questionné, pas de sommeil à l'aveugle. */
async function attendPostgres(nom, { tentatives = 60, intervalleMs = 1000 } = {}) {
  for (let i = 0; i < tentatives; i++) {
    try {
      docker(["exec", "-i", nom, "pg_isready", "-U", "postgres", "-q"], { stdio: ["ignore", "ignore", "ignore"] });
      return { pret: true, apresTentatives: i + 1 };
    } catch {
      await dors(intervalleMs);
    }
  }
  return { pret: false, apresTentatives: tentatives };
}

function psqlDans(nom, script) {
  return docker(["exec", "-i", nom, "psql", "-U", "postgres", "-d", "postgres", "-v", "ON_ERROR_STOP=1", "-tA"], {
    input: script,
  });
}

function joueScript(nodeArgs) {
  const r = spawnSync(process.execPath, nodeArgs, { encoding: "utf8", cwd: process.cwd() });
  return { code: r.status, out: (r.stdout || "") + (r.stderr || "") };
}

function compteResidu(nom) {
  const conteneurs = docker(["ps", "-aq", "--filter", `name=${nom}`], { encoding: "utf8" })
    .split("\n")
    .filter((l) => l.trim().length > 0);
  const volumes = docker(["volume", "ls", "-q", "--filter", `name=${nom}`], { encoding: "utf8" })
    .split("\n")
    .filter((l) => l.trim().length > 0);
  return { conteneurs: conteneurs.length, volumes: volumes.length };
}

async function main() {
  if (!existsSync(EMPREINTE_LIVE)) {
    console.error(`reconstruct-blank : ${EMPREINTE_LIVE} absent — jouer d'abord l'empreinte live (T017).`);
    return 2;
  }

  const motDePasse = randomBytes(18).toString("base64url");
  const port = await cherchePortLibre();
  console.log(`étape 1 : image ${IMAGE} · conteneur nommé ${NOM_DE_BASE} · port 127.0.0.1:${port}`);
  console.log(`étape 2 : mot de passe généré, longueur ${motDePasse.length} (valeur jamais affichée)`);

  try {
    docker([
      "run",
      "-d",
      "--name",
      NOM_DE_BASE,
      "-e",
      `POSTGRES_PASSWORD=${motDePasse}`,
      "-p",
      `127.0.0.1:${port}:5432`,
      IMAGE,
    ]);
  } catch (e) {
    console.error(`reconstruct-blank : le conteneur n'a pas démarré — ${String(e.message).split("\n")[0]}`);
    return 2;
  }

  const attente = await attendPostgres(NOM_DE_BASE);
  console.log(`étape 3 : pg_isready → ${attente.pret ? "PRÊT" : "NON PRÊT"} après ${attente.apresTentatives} requête(s)`);
  if (!attente.pret) {
    docker(["rm", "-f", NOM_DE_BASE], { stdio: "ignore" });
    return 2;
  }

  psqlDans(NOM_DE_BASE, `CREATE SCHEMA IF NOT EXISTS drizzle;`);
  console.log("étape 4 : CREATE SCHEMA drizzle — fait");

  const urlCible = `postgres://postgres@127.0.0.1:${port}/postgres`;
  const args = ["scripts/apply-all.mjs", "--target-url", urlCible, "--container", NOM_DE_BASE];

  const p1 = joueScript(args);
  process.stdout.write(p1.out.replace(/^/gm, "  [p1] "));
  console.log(`étape 5 : apply-all passage 1 → EXIT ${p1.code}`);
  if (p1.code !== 0) {
    console.error("reconstruct-blank : ARRÊT — le premier passage échoue, la suite n'a pas de sens.");
    docker(["rm", "-f", NOM_DE_BASE], { stdio: "ignore" });
    const r = compteResidu(NOM_DE_BASE);
    console.log(`résidu après échec : conteneurs ${r.conteneurs} · volumes ${r.volumes}`);
    return 1;
  }

  const p2 = joueScript(args);
  process.stdout.write(p2.out.replace(/^/gm, "  [p2] "));
  const skip2 = (p2.out.match(/\[SKIP\]/g) || []).length;
  const apply2 = (p2.out.match(/\[APPLY\]/g) || []).length;
  console.log(`étape 6 : apply-all passage 2 → EXIT ${p2.code} · SKIP ${skip2} · APPLY ${apply2}`);

  const fp = joueScript(["scripts/schema-fingerprint.mjs", "--target-url", urlCible, "--container", NOM_DE_BASE, "--out", EMPREINTE_VIERGE]);
  process.stdout.write(fp.out.replace(/^/gm, "  [fp] "));
  console.log(`étape 7 : empreinte de la base reconstruite → EXIT ${fp.code}`);

  const d = joueScript(["scripts/schema-fingerprint.mjs", "--diff", EMPREINTE_LIVE, EMPREINTE_VIERGE]);
  process.stdout.write(d.out.replace(/^/gm, "  [diff] "));
  console.log(`étape 7 bis : --diff live ↔ vierge → EXIT ${d.code} (0 = 0 écart)`);

  docker(["rm", "-f", NOM_DE_BASE]);
  const residu = compteResidu(NOM_DE_BASE);
  console.log(`étape 8 : conteneur retiré · résidu compté — conteneurs nommés ${residu.conteneurs} · volumes ${residu.volumes}`);

  return p2.code === 0 && fp.code === 0 && residu.conteneurs === 0 && residu.volumes === 0 ? 0 : 1;
}

void main().then((code) => {
  process.exitCode = code;
});
