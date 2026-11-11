/**
 * P072 / `specs/048` — le journal des migrations est **dérivé** des fichiers, il n'est plus écrit à la main.
 *
 * Pourquoi : `drizzle/meta/_journal.json` déclarait **5** entrées pendant que `drizzle/*.sql` en comptait
 * **27** (`log/v4-probe-journal.log`, 03/11). Un journal incomplet n'est pas un détail : c'est lui que
 * `drizzle-kit migrate` lit pour décider ce qu'il applique. Ce script ne change le **contenu** d'aucun DDL
 * (les fichiers `.sql` restent la source de vérité, D-1) ; il rend l'**ordre** vérifiable.
 *
 * Trois modes :
 *   `--check`      lecture seule — compare le journal au produit, sort **1** avec l'écart nommé.
 *   (défaut)       écrit le journal **candidat** (`--out <fichier>`, sinon stdout) ; ne touche à rien.
 *   `--write`      remplace le journal après sauvegarde de l'original sous `log/`.
 *
 * Le `when` de chaque entrée porte une **source nommée** (D-3) : la date de l'enregistrement live au même
 * hash SHA-256, sinon la date d'ajout au dépôt (`git log`), sinon **0** écrit comme tel. Aucune date n'est
 * inventée. **Aucun snapshot `NNNN_snapshot.json` n'est fabriqué** (D-2) et **aucun DDL n'est exécuté**.
 */
import { readFileSync, writeFileSync, readdirSync, existsSync } from "node:fs";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { neon } from "@neondatabase/serverless";

const JOURNAL = "drizzle/meta/_journal.json";
const PROVENANCE = "drizzle/meta/RECONSTRUCTION-P072.md";

async function main() {
  const argv = process.argv.slice(2);
  const opt = (nom) => argv.includes(`--${nom}`);
  const valeurDe = (nom) => {
    const i = argv.indexOf(`--${nom}`);
    return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith("--") ? argv[i + 1] : null;
  };
  const CHECK = opt("check");
  const WRITE = opt("write");
  const CIBLE = valeurDe("journal") || JOURNAL;
  const SORTIE = valeurDe("out");

  if (CHECK && WRITE) {
    console.error("build-journal : `--check` est un mode lecture seule ; il refuse d'être combiné à `--write`.");
    return 2;
  }

  // ---- 1. le produit : ce que le dépôt contient réellement -------------------------------
  const fichiers = readdirSync("drizzle").filter((f) => f.endsWith(".sql")).sort();
  const prefixes = fichiers.map((f) => Number(f.slice(0, 4)));
  const trous = [];
  for (let n = 0; n <= Math.max(...prefixes); n++) {
    if (!prefixes.includes(n)) trous.push(String(n).padStart(4, "0"));
  }
  const hashDe = (f) => createHash("sha256").update(readFileSync(`drizzle/${f}`, "utf8")).digest("hex");

  // ---- 2. les horodatages possibles (D-3) ------------------------------------------------
  /** `drizzle.__drizzle_migrations` lu en base live → Map(hash → created_at en millisecondes). */
  async function lectureLive() {
    if (opt("offline")) return new Map();
    const url = process.env.DATABASE_URL || process.env.NEON_DATABASE_URL;
    if (!url) {
      console.error("build-journal : DATABASE_URL absent → les dates viennent du dépôt (`git log`), source écrite.");
      return new Map();
    }
    console.error(`build-journal : base live consultée en LECTURE SEULE (DATABASE_URL longueur ${String(url).length}, valeur jamais affichée)`);
    const sql = neon(url);
    const lignes = await sql`select hash, created_at from drizzle.__drizzle_migrations`;
    const par = new Map();
    for (const r of lignes) par.set(String(r.hash), Number(r.created_at));
    return par;
  }

  /** Date d'ajout du fichier au dépôt, en millisecondes ; `null` si le fichier n'est pas suivi. */
  function dateDepot(fichier) {
    try {
      const s = execFileSync("git", ["log", "--diff-filter=A", "--format=%at", "-1", "--", `drizzle/${fichier}`], {
        encoding: "utf8",
        // stderr « fatal: not a git repository » n'est pas une erreur du journal : c'est l'absence
        // de source « dépôt », déjà rendue par le `when: 0` écrit (règle 3 de D-3).
        stdio: ["ignore", "pipe", "ignore"],
      }).trim();
      return s ? Number(s) * 1000 : null;
    } catch {
      return null;
    }
  }

  const parLive = await lectureLive();
  const ancien = existsSync(CIBLE) ? JSON.parse(readFileSync(CIBLE, "utf8")) : { version: "7", entries: [] };
  const ancienParTag = new Map(ancien.entries.map((e) => [e.tag, e]));

  // ---- 3. production des entrées ---------------------------------------------------------
  const entrees = [];
  const lignesProvenance = [];
  const ecartsWhen = [];

  for (const fichier of fichiers) {
    const tag = fichier.replace(/\.sql$/, "");
    const hash = hashDe(fichier);
    const enBase = parLive.get(hash);
    const dansDepot = dateDepot(fichier);
    let quand;
    let source;
    if (enBase !== undefined) {
      quand = enBase;
      source = `base live · \`drizzle.__drizzle_migrations.created_at\` de l'enregistrement au hash \`${hash.slice(0, 12)}…\``;
      // Le hash vit en base, mais sa **ligne** peut être postérieure de plusieurs jours à l'ajout du
      // fichier (réconciliation d'une migration appliquée sans bookkeeping). La date portée est alors
      // celle de **l'enregistrement**, pas celle de l'exécution du DDL — la distinction est écrite.
      if (dansDepot !== null && enBase > dansDepot + 86_400_000) {
        const jours = Math.round((enBase - dansDepot) / 86_400_000);
        source += ` — **enregistrement postérieur de ${jours} j à l'ajout du fichier au dépôt** (${new Date(dansDepot).toISOString().slice(0, 10)}) : la date portée est celle de l'**enregistrement**, pas celle de l'exécution du DDL`;
      }
    } else if (dansDepot !== null) {
      quand = dansDepot;
      source = `dépôt · date d'ajout du fichier (${new Date(dansDepot).toISOString().slice(0, 10)}), **aucun enregistrement en base à ce hash**`;
    } else {
      quand = 0;
      source = "**AUCUNE source** : ni enregistrement en base, ni fichier suivi — `when: 0` écrit comme tel";
    }
    const avant = ancienParTag.get(tag);
    if (avant && Number(avant.when) !== quand) {
      ecartsWhen.push(
        `\`${tag}\` : le journal écrit à la main portait \`when\` = \`${avant.when}\` (${new Date(Number(avant.when)).toISOString().slice(0, 10)}) ; la source nommée rend \`${quand}\` (${new Date(quand).toISOString().slice(0, 10)}). Le \`when\` n'entre dans **aucun** hash : aucune migration n'est rejouée pour autant.`,
      );
    }
    entrees.push({ idx: Number(tag.slice(0, 4)), version: "7", when: quand, tag, breakpoints: true });
    lignesProvenance.push(`- \`${tag}\` — idx ${Number(tag.slice(0, 4))} — when \`${quand}\`${quand === 0 ? "" : ` (${new Date(quand).toISOString().slice(0, 10)})`} — ${source}`);
  }

  const idxCroissant = entrees.every((e, i) => i === 0 || e.idx > entrees[i - 1].idx);
  const produit = { version: ancien.version || "7", dialect: "postgresql", entries: entrees };

  // ---- 4. `--check` : lecture seule, écart nommé, code de sortie -------------------------
  if (CHECK) {
    const ecarts = [];
    const tagsJournal = new Set(ancien.entries.map((e) => e.tag));
    const tagsProduit = new Set(entrees.map((e) => e.tag));
    for (const t of tagsProduit) if (!tagsJournal.has(t)) ecarts.push(`fichier présent sans entrée de journal : ${t}.sql`);
    for (const t of tagsJournal) if (!tagsProduit.has(t)) ecarts.push(`entrée de journal sans fichier : ${t}`);
    for (const e of ancien.entries) {
      if (tagsProduit.has(e.tag) && e.idx !== Number(e.tag.slice(0, 4))) {
        ecarts.push(`idx incohérent : ${e.tag} déclaré idx=${e.idx}, préfixe du fichier = ${Number(e.tag.slice(0, 4))}`);
      }
    }
    if (!idxCroissant) ecarts.push("idx non strictement croissant dans le produit");
    console.log(`--check : journal ${ancien.entries.length} entrées (${CIBLE}) · produit ${entrees.length} entrées · trous de numérotation : ${trous.length ? trous.join("/") : "aucun"}`);
    if (ecarts.length === 0) {
      console.log(`CHECK_EXIT=0 — le journal est dérivé des fichiers : ${entrees.length} entrées, idx strictement croissant, aucun fantôme.`);
      return 0;
    }
    console.log(`CHECK_EXIT=1 — ${ecarts.length} écart(s) nommé(s) :`);
    ecarts.forEach((e) => console.log(`  · ${e}`));
    return 1;
  }

  // ---- 5. restitution --------------------------------------------------------------------
  const json = JSON.stringify(produit, null, 2) + "\n";
  if (WRITE) {
    const sauvegarde = `log/v4-journal-avant-${new Date().toISOString().slice(0, 10)}.json`;
    if (existsSync(CIBLE)) writeFileSync(sauvegarde, readFileSync(CIBLE, "utf8"), "utf8");
    writeFileSync(CIBLE, json, "utf8");
    console.log(`${CIBLE} : ${ancien.entries.length} → ${entrees.length} entrées · original sauvegardé sous ${sauvegarde}`);
  } else if (SORTIE) {
    writeFileSync(SORTIE, json, "utf8");
    console.log(`candidat écrit : ${SORTIE} (${entrees.length} entrées) — ${CIBLE} non touché`);
  } else {
    process.stdout.write(json);
  }

  if (WRITE || opt("provenance")) {
    const md = [
      "# Provenance du journal des migrations — unité P072 (`specs/048`)",
      "",
      "Produit par `node scripts/build-journal.mjs --write`. Ce fichier est une **sortie** de l'unité,",
      "pas une promesse : chaque date qu'il porte est accompagnée de sa source, et chaque trou est nommé.",
      "",
      "## Ce que ce journal est, et ce qu'il n'est pas",
      "",
      "`drizzle/*.sql` reste la **source du contenu** des migrations (décision D-1 de `spec.md`) ;",
      "`_journal.json` n'apporte que l'**ordre**. Trois cas pour dater une entrée, dans cet ordre (D-3) :",
      "",
      "1. la **base live** sait — un enregistrement de `drizzle.__drizzle_migrations` porte le même hash",
      "   SHA-256 que le fichier → sa `created_at` (millisecondes) ;",
      "2. sinon le **dépôt** sait → la date d'ajout du fichier (`git log --diff-filter=A --format=%at`) ;",
      "3. sinon `when: 0`, **écrit comme tel** : un zéro visible vaut mieux qu'une date plausible.",
      "",
      "## Pourquoi aucun snapshot n'est produit (D-2)",
      "",
      "`drizzle/meta/` ne portait que **4** snapshots (`0000`–`0003`) pour 27 fichiers ; même `0004`, qui",
      "**est** au journal, n'avait pas le sien. Un snapshot inventé depuis le `schema.ts` d'aujourd'hui",
      "ferait de `drizzle-kit generate` une machine à **réécrire l'histoire** : les 23 migrations",
      "suivantes seraient « conformes » à un état qui n'a jamais existé. Le dépôt se passe donc de",
      "`generate` et compare des **empreintes de schéma** (`scripts/schema-fingerprint.mjs`), ce qui",
      "n'exige aucun snapshot et n'invente rien.",
      "",
      "## Trous de numérotation (dits, pas rebouchés)",
      "",
      trous.length > 0
        ? `Les préfixes ${trous.map((t) => "`" + t + "`").join(", ")} n'ont **aucun** fichier correspondant. ` +
          "`git log --all --diff-filter=A` ne rend aucune ligne pour eux : ces fichiers n'ont **jamais** été " +
          "committés (mesure du 03/11, `log/v4-probe-journal.log`). Ils ne sont pas « reconstitués » — " +
          "reboucher un trou fabriquerait une migration que personne n'a jouée. Ce qu'ils laissent inconnu " +
          "(colonnes, contraintes, index portés par la base et produits par nul fichier) est traité par " +
          "l'épreuve d'empreinte de schéma (T016–T020), pas par un fichier de complaisance."
        : "Aucun trou.",
      "",
      "## Écarts de date avec le journal écrit à la main",
      "",
      ecartsWhen.length > 0 ? ecartsWhen.map((e) => "- " + e).join("\n") : "- Aucun : les `when` du journal existant sont les dates des sources nommées.",
      "",
      "## Provenance, entrée par entrée",
      "",
      ...lignesProvenance,
      "",
    ].join("\n");
    writeFileSync(PROVENANCE, md, "utf8");
    console.log(`provenance écrite : ${PROVENANCE} (${lignesProvenance.length} entrées datées avec source · ${ecartsWhen.length} écart(s) de \`when\` écrits)`);
  }
  return 0;
}

void main().then((code) => {
  process.exitCode = code;
});
