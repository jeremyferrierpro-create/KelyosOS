/**
 * specs/030 (C-109 / P073) **T024 + T025** — preuve live de l'atelier, contre **Neon réel**.
 *
 * Deux modes, et c'est le cœur du fichier :
 *
 *  **preflight** (défaut) — **lecture seule stricte**, zéro `INSERT`. Rejoue la mesure de T001 dont toute
 *  l'unité dépend : `artifacts.type` n'a **aucun** `CHECK`, donc ajouter `diagram` et `schema_model` au
 *  contrat zod n'exige **ni migration ni acte d'écriture** (T024). Nomme les objets attendus et absents,
 *  rejoue le moteur et la relecture du catalogue hors HTTP.
 *
 *  `--ecrire` — les cinq mouvements de la preuve de persistance (T025) : écriture et relecture d'un
 *  diagramme et d'un modèle de schéma, identité déjà prise, **tenant voisin qui ne voit rien**, résidu
 *  compté à 0. **Ce mode écrit dans la base de l'atelier.** Il exige la confirmation **datée** du
 *  propriétaire : sans l'argument, le script s'arrête avant la première instruction d'écriture et le dit.
 *  Il ne simule pas la preuve et ne se colore pas en succès.
 *
 * Ce que les mocks (`route.test.ts`, `atelierClient.test.ts`) ne peuvent pas prouver : que la valeur
 * `diagram` est **acceptée par la base elle-même**. Un contrat zod qui laisse passer n'engage pas le
 * column ; un `CHECK` oublié ferait échouer l'écran en production alors que 271 tests sont verts.
 *
 * Aucune valeur d'environnement n'est jamais affichée : longueurs et booléens seulement.
 *
 * Exécution :
 *   node --env-file=.env.local node_modules/tsx/dist/cli.mjs scripts/verify-atelier-live.ts
 *   node --env-file=.env.local node_modules/tsx/dist/cli.mjs scripts/verify-atelier-live.ts --ecrire
 *   (sorties : log/v9-atelier-live-preflight.log · log/v9-atelier-live.log)
 */
import { sql, inArray, eq } from "drizzle-orm";
import * as dotenv from "dotenv";

import { artifacts, getDb, isDatabaseConfigured, kernelProjects, kernelTenants } from "../src/lib/db";
import { pgErrorCode } from "../src/lib/db/pg-error";
import { artifactInTenant, deleteArtifact, listArtifacts, saveArtifact } from "../src/lib/persistence/artifact-repository";
import { renderDiagram } from "../src/lib/atelier/diagrams/render";
import { attribut, entiteDe, modeleVide, relation } from "../src/lib/atelier/schema/model";
import { genererDdl } from "../src/lib/atelier/schema/generate";
import { versSourceErDiagram, vueMcd, vueMld } from "../src/lib/atelier/schema/views";

dotenv.config({ path: ".env.local" });

const MARQUE = `v9-atelier-${Date.now().toString(36)}`;

let jouees = 0;
let rouges = 0;

function assert(label: string, cond: boolean, mesure: string): void {
  jouees += 1;
  if (cond) console.log(`  [OK]    ${label} · ${mesure}`);
  else {
    rouges += 1;
    console.log(`  [ROUGE] ${label} · ${mesure}`);
  }
}

function die(msg: string): never {
  console.error(`\n✗ ${msg}\n`);
  process.exit(1);
}

/** Le pilote serveurless rend `{ rows }` ; un rendu en tableau direct ne doit pas se lire comme « rien ». */
function lignesDe<T>(relu: unknown): T[] {
  if (Array.isArray(relu)) return relu as T[];
  return ((relu as { rows?: T[] })?.rows ?? []) as T[];
}

async function preflight(): Promise<boolean> {
  const db = getDb();

  /* ── T024 — la mesure de T001 **rejouée**, pas recopiée ───────────────────────────── */
  console.log("\nT024 — `artifacts.type` porte-t-il un CHECK ? (rejoué en base, lecture seule)");
  const colType = lignesDe<Record<string, unknown>>(
    await db.execute(
      sql`SELECT data_type, character_maximum_length, is_nullable
            FROM information_schema.columns
           WHERE table_schema = 'public' AND table_name = 'artifacts' AND column_name = 'type'`,
    ),
  );
  const col = colType[0];
  if (!col) {
    console.log("  ARRET : la colonne `artifacts.type` est ABSENTE — la base contredit la sonde de T001.");
    return false;
  }
  const largeur = Number(col.character_maximum_length ?? 0);
  console.log(
    `  colonne mesurée : ${String(col.data_type)}(${largeur}) nullable=${String(col.is_nullable)} — lu en base, pas supposé`,
  );

  const checks = lignesDe<{ conname: string; def: string }>(
    await db.execute(
      sql`SELECT con.conname AS conname, pg_get_constraintdef(con.oid) AS def
            FROM pg_constraint con
            JOIN pg_class rel ON rel.oid = con.conrelid
            JOIN pg_namespace nsp ON nsp.oid = rel.relnamespace
           WHERE rel.relname = 'artifacts' AND nsp.nspname = 'public' AND con.contype = 'c'
           ORDER BY con.conname`,
    ),
  );
  const surType = checks.filter((r) => /\btype\b/i.test(r.def));
  console.log(`  contraintes CHECK de la table : ${checks.length} (${checks.map((c) => c.conname).join(" ") || "aucune"})`);
  assert(
    "aucun CHECK sur `type` : `diagram` et `schema_model` sont légaux en base, sans migration",
    surType.length === 0,
    `CHECK sur type = ${surType.length}${surType.length > 0 ? ` → ${surType.map((c) => c.conname).join(", ")}` : ""}`,
  );
  assert(
    "les deux valeurs nouvelles tiennent dans la largeur mesurée",
    "schema_model".length <= largeur && "diagram".length <= largeur,
    `largeur = ${largeur}, « schema_model » = ${"schema_model".length} caractères`,
  );

  const valeurs = lignesDe<{ type: string; n: number }>(
    await db.execute(sql`SELECT type, COUNT(*)::int AS n FROM artifacts GROUP BY type ORDER BY type`),
  );
  console.log(`  valeurs présentes en base : ${valeurs.length} (${valeurs.map((r) => `${r.type}:${r.n}`).join(" ") || "table vide"})`);
  for (const v of valeurs) {
    // La mesure qui compte : une valeur **déjà** `diagram` en base aurait dû être prise en compte avant T016.
    if (v.type === "diagram" || v.type === "schema_model") {
      console.log(`  note : « ${v.type} » est déjà présent en base (${v.n} ligne(s)) — l'ajout de T016 est une reconnaissance, pas une invention`);
    }
  }

  /* ── objets attendus, nommés s'ils manquent ───────────────────────────────────────── */
  console.log("\nPRÉFLET — objets attendus par l'atelier");
  const relus = lignesDe<{ name: string; reg: string | null }>(
    await db.execute(
      sql`SELECT t AS name, to_regclass('public.' || t) AS reg
            FROM unnest(string_to_array('artifacts,kernel_projects,kernel_tenants', ',')) AS t`,
    ),
  );
  const absents = relus.filter((r) => r.reg === null);
  for (const r of relus) console.log(`  ${r.reg === null ? "ABSENT   " : "présent  "} ${r.name}`);
  assert("les trois objets de la persistance atelier existent", relus.length === 3 && absents.length === 0, `rendus = ${relus.length}, absents = ${absents.length}`);

  /* ── la relecture du catalogue, hors HTTP : la voie de T018 est-elle jouable en vrai ? */
  console.log("\nPRÉFLET — relecture du catalogue (la voie de T018, sans passer par HTTP)");
  const { lireSchemaPublic } = await import("../src/lib/atelier/schema/reverse");
  try {
    const lu = await lireSchemaPublic(["artifacts", "kernel_tenants"]);
    assert("relecture ciblée : les deux tables sont rendues", lu.tables.length === 2, `tables = ${lu.tables.length}, colonnes = ${lu.colonnes.length}`);
    assert("et la relecture porte des clés étrangères réelles", lu.clesEtrangeres.length > 0, `clés étrangères = ${lu.clesEtrangeres.length}`);
  } catch (e) {
    assert("relecture ciblée réussit", false, e instanceof Error ? e.message : String(e));
  }

  /* ── la relecture NON filtrée, celle que le bouton de l'écran déclenche ─────────────── */
  console.log("\nPRÉFLET — relecture NON filtrée : ce que l'écran demande vraiment");
  try {
    const { versModeleSchema, MAX_TABLES } = await import("../src/lib/atelier/schema/reverse");
    const tout = await lireSchemaPublic();
    const modele = versModeleSchema(tout);
    console.log(`  tables = ${tout.tables.length} · colonnes = ${tout.colonnes.length} · plafond = ${MAX_TABLES}`);
    console.log(`  modèle = ${modele.entites.length} entité(s), ${modele.relations.length} relation(s)`);
    assert("relecture non filtrée : un modèle est rendu", modele.entites.length > 0, `entités = ${modele.entites.length}`);
    const ddl = genererDdl(modele);
    if (ddl.ok) {
      console.log(`  DDL généré : ${ddl.texte.split("\n").length} ligne(s)`);
      assert("et son texte est un DDL", ddl.texte.includes("CREATE TABLE"), `lignes = ${ddl.texte.split("\n").length}`);
    } else {
      console.log(`  DDL BLOQUÉ : ${ddl.violations.length} violation(s), désignées :`);
      for (const v of ddl.violations.slice(0, 20)) console.log(`    - ${v.code} · ${v.entite ?? "—"} · ${v.detail}`);
      // Le blocage n'est pas une panne : c'est la garde FR-012 qui mord sur le catalogue réel. Ce qui
      // est exigé ici, c'est que **chaque** faute soit nommée — un blocage muet serait le vrai défaut.
      assert(
        "chaque violation est nommée (code + détail)",
        ddl.violations.every((v) => v.code.length > 0 && v.detail.length > 0),
        `violations = ${ddl.violations.length}, sans code = ${ddl.violations.filter((v) => v.code.length === 0).length}`,
      );
    }
  } catch (e) {
    assert("relecture non filtrée réussit", false, e instanceof Error ? e.message : String(e));
  }

  /* ── la relecture **ciblée** rend-elle un DDL générable, elle que l'écran va montrer ? ── */
  console.log("\nPRÉFLET — relecture ciblée : le DDL se génère-t-il sur un sous-ensemble ?");
  try {
    const { versModeleSchema } = await import("../src/lib/atelier/schema/reverse");
    const cible = await lireSchemaPublic(["artifacts", "kernel_projects", "kernel_tenants"]);
    const ddlCible = genererDdl(versModeleSchema(cible));
    console.log(`  ${ddlCible.ok ? `DDL généré : ${ddlCible.texte.split("\n").length} ligne(s)` : `DDL bloqué : ${ddlCible.violations.map((v) => v.code).join(", ") || "sans faute"}`}`);
    assert(
      "le sous-ensemble artéfacts/projets/tenants se génère",
      ddlCible.ok && ddlCible.texte.includes("CREATE TABLE"),
      ddlCible.ok ? `CREATE TABLE présent, ${ddlCible.texte.split("\n").length} lignes` : `violations = ${ddlCible.violations.length}`,
    );
  } catch (e) {
    assert("relecture ciblée : génération jouée", false, e instanceof Error ? e.message : String(e));
  }

  /* ── le moteur, rejoué sur la source réelle de l'écran ────────────────────────────── */
  console.log("\nPRÉFLET — le moteur de rendu rejoué (hors fenêtre, hors horloge)");
  const rendu = renderDiagram(["flowchart TD", "A[Demande reçue] --> B([Facturation])"].join("\n"));
  assert(
    "le gabarit de l'écran se rend",
    rendu.ok,
    rendu.ok ? `${rendu.canvas.width}×${rendu.canvas.height}, ${rendu.svg.length} caractères` : JSON.stringify(rendu.diagnostics),
  );
  return rouges === 0;
}

async function preuveEcriture(): Promise<void> {
  const db = getDb();

  console.log("\nT025 — écriture et relecture réelles (deux tenants éphémères)");
  const [tenantA] = await db
    .insert(kernelTenants)
    .values({ slug: `${MARQUE}-a`, name: "Vérif atelier A", isDemo: true, countryCode: "FR" })
    .returning();
  const [tenantB] = await db
    .insert(kernelTenants)
    .values({ slug: `${MARQUE}-b`, name: "Vérif atelier voisin", isDemo: true })
    .returning();
  const tA = tenantA!.id;
  const tB = tenantB!.id;

  const [projet] = await db
    .insert(kernelProjects)
    .values({ tenantId: tA, slug: `${MARQUE}-espace`, name: "Espace atelier", status: "active" })
    .returning();
  const pid = projet!.id;

  const rendu = renderDiagram(["flowchart TD", "A[Demande reçue] --> B([Facturation])"].join("\n"));
  if (!rendu.ok) die("le gabarit ne se rend pas : la preuve n'a plus de matière");

  /* M1 — un diagramme, avec la nature nouvelle, écrit puis RELU depuis la base */
  const diagramme = await saveArtifact(
    tA,
    {
      id: undefined,
      title: `${MARQUE}-flux`,
      type: "diagram",
      filePath: "atelier/flux-devis.md",
      content: rendu.svg,
      version: 1,
    },
    pid,
    { language: "mermaid", tags: ["atelier", "flux"] },
  );
  assert("M1 `diagram` accepté par la base", diagramme.type === "diagram", `id = ${diagramme.id}, type = ${diagramme.type}`);
  const relusA = await listArtifacts(tA, { limit: 50, kernelProjectId: pid });
  assert(
    "M1 relecture : contenu intact octet pour octet",
    relusA.some((a) => a.id === diagramme.id && a.content === rendu.svg),
    `artefacts du projet = ${relusA.length}, longueur relue = ${relusA.find((a) => a.id === diagramme.id)?.content.length ?? 0}`,
  );
  // La nature est portée par `language` + `tags`, **déclarés** dans le schéma fermé du contrat (T016).
  console.log(`  M1 metadata relu : ${JSON.stringify(diagramme.metadata)} — aucune clé libre n'est passée par la voie`);

  /* M2 — un modèle de schéma : DDL et `erDiagram` stockés comme texte, relus */
  const modele = modeleVide(`${MARQUE}-modele`);
  modele.entites.push(
    entiteDe("client", [attribut("id", "uuid", { identifiant: true }), attribut("raison_sociale", "text", { obligatoire: true })]),
    entiteDe("devis", [
      attribut("id", "uuid", { identifiant: true }),
      attribut("client_id", "uuid", { cle: { entite: "client", attribut: "id" }, obligatoire: true }),
    ]),
  );
  modele.relations.push(relation("client", "devis", "1-N", "signe"));
  const ddl = genererDdl(modele);
  assert("M2 le modèle de preuve est valide (DDL généré)", ddl.ok, ddl.ok ? `${ddl.texte.length} caractères` : JSON.stringify(ddl.violations));
  const modeleArt = await saveArtifact(
    tA,
    {
      title: `${MARQUE}-modele`,
      type: "schema_model",
      filePath: "atelier/modele.sql",
      content: ddl.ok ? ddl.texte : "",
      version: 1,
    },
    pid,
    { language: "sql", tags: ["atelier", "modele"] },
  );
  assert("M2 `schema_model` accepté par la base", modeleArt.type === "schema_model", `id = ${modeleArt.id}, type = ${modeleArt.type}`);
  const relusB = await listArtifacts(tA, { limit: 50, kernelProjectId: pid });
  assert(
    "M2 le DDL relu est celui qui a été envoyé",
    relusB.some((a) => a.id === modeleArt.id && a.content === (ddl.ok ? ddl.texte : "")),
    `artefacts = ${relusB.length}`
  );
  assert("M2 les deux vues se relisent depuis le même modèle (SC-002)", vueMcd(modele) !== vueMld(modele) && versSourceErDiagram(modele).includes("client"),
    `MCD ${vueMcd(modele).length} · MLD ${vueMld(modele).length} caractères`);

  /* M3 — identité déjà prise : la voie refuse, rien n'est écrasé en silence */
  let conflit: unknown = null;
  try {
    await saveArtifact(
      tA,
      { id: diagramme.id, title: `${MARQUE}-flux`, type: "diagram", filePath: "atelier/flux-devis.md", content: rendu.svg, version: 1 },
      pid,
      { language: "mermaid", tags: ["atelier", "flux"] },
    );
  } catch (e) {
    conflit = e;
  }
  assert("M3 la même identité n'est pas écrasée silencieusement", conflit !== null, `SQLSTATE = ${conflit === null ? "aucune erreur" : pgErrorCode(conflit) ?? "?"}`);
  const apresConflit = await db.select({ id: artifacts.id }).from(artifacts).where(eq(artifacts.tenantId, tA));
  assert("M3 aucune ligne double n'a été insérée", apresConflit.length === 2, `lignes du tenant = ${apresConflit.length}`);
  const reluConflit = await db.select({ content: artifacts.content }).from(artifacts).where(eq(artifacts.id, diagramme.id));
  assert("M3 le contenu d'origine est resté intact", reluConflit[0]?.content === rendu.svg, `longueur relue = ${reluConflit[0]?.content.length ?? 0}`);

  /* M4 — le voisin ne voit rien */
  const chezVoisin = await listArtifacts(tB, { limit: 50 });
  assert("M4 le tenant voisin ne liste aucun artefact", chezVoisin.length === 0, `chez le voisin = ${chezVoisin.length}`);
  assert("M4 le voisin ne possède pas l'artefact de A", (await artifactInTenant(tB, diagramme.id)) === false, "artifactInTenant(voisin) = false");
  assert("M4 A possède bien son artefact", await artifactInTenant(tA, diagramme.id), "artifactInTenant(A) = true");
  const projetsVoisin = await db.select({ id: kernelProjects.id }).from(kernelProjects).where(eq(kernelProjects.tenantId, tB));
  assert("M4 le voisin n'hérite d'aucun espace", projetsVoisin.length === 0, `espaces du voisin = ${projetsVoisin.length}`);

  /* M5 — résidu compté à 0 */
  console.log("\nM5 — nettoyage et résidu MESURÉ");
  for (const id of [diagramme.id, modeleArt.id]) await deleteArtifact(tA, id);
  await db.delete(kernelProjects).where(inArray(kernelProjects.id, [pid]));
  await db.delete(kernelTenants).where(inArray(kernelTenants.id, [tA, tB]));

  let residu = 0;
  residu += (await db.select({ id: artifacts.id }).from(artifacts).where(inArray(artifacts.tenantId, [tA, tB]))).length;
  residu += (await db.select({ id: kernelProjects.id }).from(kernelProjects).where(eq(kernelProjects.id, pid))).length;
  residu += (await db.select({ id: kernelTenants.id }).from(kernelTenants).where(inArray(kernelTenants.id, [tA, tB]))).length;
  assert("M5 résidu 0 sur les trois tables", residu === 0, `lignes résiduelles = ${residu}`);

  const resteMarque = await db.select({ id: artifacts.id }).from(artifacts).where(inArray(artifacts.title, [`${MARQUE}-flux`, `${MARQUE}-modele`]));
  assert("M5 aucune ligne ne porte la marque de la preuve", resteMarque.length === 0, `lignes marquées = ${resteMarque.length}`);
}

async function main(): Promise<void> {
  const url = process.env.DATABASE_URL ?? process.env.NEON_DATABASE_URL ?? "";
  console.log(`DATABASE_URL : ${url.length > 0 ? `présent, longueur ${url.length}` : "ABSENT"} (valeur jamais affichée)`);
  if (!isDatabaseConfigured()) {
    console.log("ARRET : base non configurée — la preuve live exige Neon réel, 0 assertion jouée.");
    process.exit(3);
  }

  console.log(`marque de la preuve : ${MARQUE}`);
  const vouloirEcrire = process.argv.includes("--ecrire");

  const ok = await preflight();
  if (!ok) {
    console.log(
      "\nARRET : la base contredit la sonde de T001 (ou un objet manque). L'unité **s'arrête et le dit** —\n" +
        "aucune écriture n'a été tentée, aucun artefact ajouté au catalogue, aucune case cochée.",
    );
    process.exit(1);
  }

  if (!vouloirEcrire) {
    console.log(
      `\nFIN DU PREFLIGHT — ${jouees} assertions jouées, ${rouges} rouges, **aucune écriture tentée**.\n` +
        "Les mouvements T025 (persistance réelle d'un diagramme et d'un modèle, identité déjà prise,\n" +
        "voisinage, résidu) écrivent dans la base de l'atelier : ils exigent la confirmation **datée** du\n" +
        "propriétaire, puis `--ecrire`. Ce script ne se colore pas en succès.",
    );
    process.exit(rouges === 0 ? 0 : 1);
  }

  await preuveEcriture();

  console.log(`\nASSERTIONS : ${jouees} jouées, ${rouges} rouges.`);
  if (rouges > 0) {
    console.log("\n✗ LA PREUVE LIVE N'EST PAS VERTE.\n");
    process.exit(1);
  }
  console.log("\n✅ PREUVE LIVE ATELIER VERTE SUR NEON RÉEL.\n");
  process.exit(0);
}

main().catch((err) => {
  console.error(err instanceof Error ? err.stack ?? err.message : String(err));
  die(err instanceof Error ? err.message : String(err));
});
