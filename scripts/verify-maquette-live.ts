/**
 * specs/032 (C-111 / P074) **T026** — preuve de la maquette, contre **Neon réel**.
 *
 * Deux modes, et c'est le cœur du fichier (plan § 8.2, D-7 / E7) :
 *
 *  **preflight** (défaut) — **lecture seule stricte**, zéro `INSERT`/`UPDATE`/`DELETE`/DDL. Rejoue la mesure
 *  dont toute l'unité dépend : `artifacts.type` n'a **aucun** `CHECK`, donc ajouter `maquette` au contrat zod
 *  n'exige **ni migration ni acte d'écriture** (FR-017). Nomme les objets attendus et absents, rejoue le
 *  moteur **pur** hors HTTP (validation, génération, bornes) et la lecture des jetons sur une source simulée.
 *
 *  `--ecrire` — les mouvements de la preuve **live** : écriture et relecture d'un artefact `maquette` dans un
 *  tenant **éphémère**, versionnement, **tenant voisin qui ne voit rien**, résidu compté à 0, puis suppression.
 *  **Ce mode écrit dans la base de l'atelier.** Il exige la confirmation **datée** du propriétaire : sans
 *  l'argument, le script s'arrête avant la première instruction d'écriture et le dit. Il ne simule pas la
 *  preuve et ne se colore pas en succès.
 *
 * Ce que les mocks (`route.test.ts`, `Maquettes.test.ts`, `export-gouverne.test.ts`) ne peuvent pas prouver :
 * que la valeur `maquette` est **acceptée par la base elle-même**, et que la relecture rend le contenu octet
 * pour octet. Un contrat zod qui laisse passer n'engage pas la colonne.
 *
 * Aucune valeur d'environnement n'est jamais affichée : longueurs et booléens seulement.
 *
 * Exécution :
 *   node --env-file=.env.local node_modules/tsx/dist/cli.mjs scripts/verify-maquette-live.ts
 *   node --env-file=.env.local node_modules/tsx/dist/cli.mjs scripts/verify-maquette-live.ts --ecrire
 *   (sorties : log/v11-maquette-live-preflight.log · log/v11-maquette-live.log)
 */
import { sql, eq } from "drizzle-orm";
import * as dotenv from "dotenv";

import { artifacts, getDb, isDatabaseConfigured, kernelTenants } from "../src/lib/db";
import { artifactInTenant, deleteArtifact, listArtifacts, saveArtifact } from "../src/lib/persistence/artifact-repository";
import { BLOCK_KINDS, isBlockKind } from "../src/lib/atelier/maquettes/blocks";
import { addDefinition, addInstance, effectiveOrder, emptyProject, setWidthOverride } from "../src/lib/atelier/maquettes/model";
import { validateProject } from "../src/lib/atelier/maquettes/validate";
import { WIDTHS } from "../src/lib/atelier/maquettes/widths";
import { generateTsx, diffLines } from "../src/lib/atelier/maquettes/generate";
import { readTokens, UNEXPOSED_TOKENS, REDECLARED_TOKENS } from "../src/lib/atelier/maquettes/tokens";
import { checkExportBounds } from "../src/lib/atelier/maquettes/bounds";

dotenv.config({ path: ".env.local" });

const MARQUE = `v11-maquette-${Date.now().toString(36)}`;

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

/** Le projet de la preuve : trois blocs, deux définitions, un écart de largeur. */
function projetDePreuve(nom: string) {
  let p = emptyProject("p-preuve", nom);
  const r1 = addDefinition(p, { id: "def-hero", kind: "hero", label: "Accroche", text: "Bonjour, monde.", columns: 1, spacing: 8 });
  if (!r1.ok) die(r1.reason);
  p = r1.value;
  const r2 = addDefinition(p, { id: "def-cards", kind: "card_grid", label: "Cartes", text: "Trois cartes.", columns: 3, spacing: 6 });
  if (!r2.ok) die(r2.reason);
  p = r2.value;
  for (const [defId, id] of [["def-hero", "i-hero"], ["def-cards", "i-cards"], ["def-cards", "i-cards-2"]] as const) {
    const r = addInstance(p, defId, id);
    if (!r.ok) die(r.reason);
    p = r.value;
  }
  const r3 = setWidthOverride(p, "desktop", { order: ["i-cards", "i-hero", "i-cards-2"] });
  if (!r3.ok) die(r3.reason);
  return r3.value;
}

async function preflight(): Promise<boolean> {
  if (!isDatabaseConfigured()) {
    console.log("\nARRET : aucune base configurée (`DATABASE_URL` absent) — le préflight ne peut rien mesurer.");
    return false;
  }
  const db = getDb();

  /* ── la mesure de T001 rejouée, pas recopiée ───────────────────────────────────────── */
  console.log("\nT001 rejoué — `artifacts.type` porte-t-il un CHECK ? (lecture seule)");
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
  console.log(`  colonne mesurée : ${String(col.data_type)}(${largeur}) nullable=${String(col.is_nullable)}`);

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
    "aucun CHECK sur `type` : `maquette` est légal en base, sans migration",
    surType.length === 0,
    `CHECK sur type = ${surType.length}`,
  );
  assert(
    "« maquette » tient dans la largeur mesurée",
    "maquette".length <= largeur,
    `largeur = ${largeur}, « maquette » = ${"maquette".length} caractères`,
  );

  const valeurs = lignesDe<{ type: string; n: number }>(
    await db.execute(sql`SELECT type, COUNT(*)::int AS n FROM artifacts GROUP BY type ORDER BY type`),
  );
  console.log(
    `  valeurs présentes en base : ${valeurs.length} (${valeurs.map((r) => `${r.type}:${r.n}`).join(" ") || "table vide"})`,
  );
  for (const v of valeurs) {
    if (v.type === "maquette") {
      console.log(`  note : « maquette » est déjà présent en base (${v.n} ligne(s)) — mesuré, pas supposé`);
    }
  }

  /* ── objets attendus, nommés s'ils manquent ───────────────────────────────────────── */
  console.log("\nPRÉFLIGHT — objets attendus par la maquette");
  const relus = lignesDe<{ name: string; reg: string | null }>(
    await db.execute(
      sql`SELECT t AS name, to_regclass('public.' || t) AS reg
            FROM unnest(string_to_array('artifacts,kernel_projects,kernel_tenants', ',')) AS t`,
    ),
  );
  const absents = relus.filter((r) => r.reg === null);
  for (const r of relus) console.log(`  ${r.reg === null ? "ABSENT   " : "présent  "} ${r.name}`);
  assert(
    "les trois objets de la persistance existent",
    relus.length === 3 && absents.length === 0,
    `rendus = ${relus.length}, absents = ${absents.length}`,
  );

  /* ── le moteur pur, hors HTTP : c'est lui qui rend tout le reste testable ─────────── */
  console.log("\nPRÉFLIGHT — le moteur pur, hors HTTP");
  const projet = projetDePreuve(`${MARQUE}-projet`);
  const validation = validateProject(projet);
  assert("le projet de preuve est valide", validation.ok, `violations = ${validation.violations.length}`);
  assert("la liste des natures est fermée et lisible", BLOCK_KINDS.length === 10 && isBlockKind("hero"), `natures = ${BLOCK_KINDS.length}`);

  const ordreMobile = effectiveOrder(projet, "mobile");
  const ordreDesktop = effectiveOrder(projet, "desktop");
  assert(
    "un seul contenu, trois largeurs : l'écart desktop ne fuit pas sur mobile",
    ordreMobile.join(",") === "i-hero,i-cards,i-cards-2" && ordreDesktop.join(",") === "i-cards,i-hero,i-cards-2",
    `mobile = ${ordreMobile.join(",")} · desktop = ${ordreDesktop.join(",")}`,
  );
  assert("trois largeurs fermées", WIDTHS.map((w) => w.px).join("/") === "390/768/1024", WIDTHS.map((w) => w.px).join("/"));

  const gen = generateTsx(projet);
  assert("le générateur produit un texte", gen.ok && gen.text.length > 0, `${gen.text.length} caractères, composant ${gen.componentName}`);
  assert(
    "l'échappement hostile tient sur la chaîne produite",
    (() => {
      // Le projet hostile est **complet** (les trois instances restent : sinon les deux définitions sont
      // orphelines et le générateur refuse — ce qui est un autre refus, pas celui qu'on éprouve ici).
      const hostile = generateTsx({
        ...projet,
        definitions: [
          { id: "def-hero", kind: "hero", label: "</div><script>", text: "${x}", columns: 1, spacing: 8 },
          { id: "def-cards", kind: "card_grid", label: "Cartes", text: "Trois cartes.", columns: 3, spacing: 6 },
        ],
      });
      // Le texte échappé contient encore les mots « script » et « x » : ce qui doit être absent, c'est la
      // **balise ouvrante** et le **début d'expression**. C'est cette forme-là qui est exécutable en JSX.
      return hostile.ok && !hostile.text.includes("<script") && !hostile.text.includes("${");
    })(),
    "« <script » et « ${ » absents du texte produit (les mots restent, la balise et l'expression non)",
  );
  const diff = diffLines(gen.text, gen.text);
  assert("le diff d'un texte contre lui-même est vide", diff.every((l) => l.kind === "same"), `${diff.length} lignes identiques`);

  const bornes = checkExportBounds({ subpath: "src/app/maquette/page.tsx", content: gen.text });
  assert("les bornes de l'outil sont tenues avant dispatch", bornes.ok, `subpath = 30 car., contenu = ${gen.text.length} car.`);

  /* ── les jetons : lus d'une source simulée, jamais recopiés ──────────────────────── */
  console.log("\nPRÉFLIGHT — jetons (source simulée : le préflight n'ouvre pas de navigateur)");
  const faux: Record<string, string> = Object.fromEntries([
    ...WIDTHS.map(() => [] as [string, string][]).flat(),
  ]);
  void faux;
  const lecture = readTokens((n) => (n.startsWith("--") ? `valeur-de-${n}` : null));
  assert("les 20 valeurs `:root` sont demandées", lecture.roots.length === 20, `roots = ${lecture.roots.length}`);
  assert("les 16 alias sont demandés", lecture.aliases.length === 16, `aliases = ${lecture.aliases.length}`);
  assert("les 4 non exposées sont NOMMÉES", UNEXPOSED_TOKENS.length === 4, UNEXPOSED_TOKENS.join(", "));
  assert("les 2 redéclarées sont NOMMÉES", REDECLARED_TOKENS.length === 2, REDECLARED_TOKENS.join(", "));
  assert("les limites sont dites (4 phrases)", lecture.limits.length === 4, `${lecture.limits.length} phrases`);

  /* ── le tenant de la session, sans écrire ────────────────────────────────────────── */
  console.log("\nPRÉFLIGHT — tenants (lecture seule)");
  const tenants = lignesDe<{ n: number }>(await db.execute(sql`SELECT COUNT(*)::int AS n FROM kernel_tenants`));
  const nTenants = Number(tenants[0]?.n ?? 0);
  console.log(`  tenants présents : ${nTenants}`);
  assert("au moins deux tenants existent : l'isolation est PROUVABLE (tenant voisin)", nTenants >= 2, `tenants = ${nTenants}`);

  return rouges === 0;
}

/**
 * Le mode `--ecrire` : la preuve **live**. Il exige l'argument explicite, et il **nomme** la confirmation
 * datée du propriétaire. Sans elle, il s'arrête **avant** la première instruction d'écriture.
 */
async function ecrire(): Promise<boolean> {
  const acte = process.env.KELYOS_ACTE_032?.trim();
  if (!acte) {
    console.log(
      "\nARRET — le mode `--ecrire` exige la confirmation DATÉE du propriétaire (plan § 8.2, D-7 / E7).\n" +
        "  L'acte du 04/11/2026 couvrait les preuves de `specs/030`, PAS celles de `specs/032`.\n" +
        "  Renseigne `KELYOS_ACTE_032=<date + portée>` pour l'accorder, puis rejoue.\n" +
        "  Aucune instruction d'écriture n'a été exécutée : la preuve live reste SUSPENDUE, et c'est dit.",
    );
    return false;
  }

  if (!isDatabaseConfigured()) die("aucune base configurée — le mode `--ecrire` n'a rien à écrire.");
  const db = getDb();
  console.log(`\nACTE consigné : ${acte}`);

  /* ── tenants éphémères ──────────────────────────────────────────────────────────── */
  const suffixe = MARQUE;
  const [tenantA] = await db
    .insert(kernelTenants)
    .values({ name: `preuve-a-${suffixe}`, slug: `preuve-a-${suffixe}` })
    .returning({ id: kernelTenants.id });
  const [tenantB] = await db
    .insert(kernelTenants)
    .values({ name: `preuve-b-${suffixe}`, slug: `preuve-b-${suffixe}` })
    .returning({ id: kernelTenants.id });
  if (!tenantA || !tenantB) die("création des tenants éphémères impossible");
  console.log(`  tenants éphémères : A=${tenantA.id.slice(0, 8)}… B=${tenantB.id.slice(0, 8)}…`);

  const projet = projetDePreuve(`${MARQUE}-live`);
  const contenu = JSON.stringify(projet);
  const gen = generateTsx(projet);

  try {
    /* ── M1 — écriture d'un artefact `maquette` ───────────────────────────────────── */
    const ecrit = await saveArtifact(tenantA.id, { title: `${MARQUE} maquette`, type: "maquette", content: contenu, version: 1 }, null, null);
    assert("M1 — un artefact `maquette` est écrit dans le tenant A", Boolean(ecrit.id), `id = ${String(ecrit.id).slice(0, 8)}…`);

    /* ── M2 — relecture octet pour octet ──────────────────────────────────────────── */
    const relu = await db.select().from(artifacts).where(eq(artifacts.id, ecrit.id)).limit(1);
    const ligne = relu[0];
    assert("M2 — le contenu est relu OCTET POUR OCTET", ligne?.content === contenu, `octets relus = ${ligne?.content?.length ?? 0} / ${contenu.length}`);
    assert("M2 — la version rendue est celle écrite", Number(ligne?.version ?? 0) === 1, `version = ${String(ligne?.version)}`);
    assert("M2 — le checksum SHA-256 est calculé par le dépôt", (ligne?.checksum ?? "").length === 64, `checksum = ${(ligne?.checksum ?? "").length} caractères hex`);

    /* ── M3 — versionnement ───────────────────────────────────────────────────────── */
    const v2 = await saveArtifact(tenantA.id, { title: `${MARQUE} maquette`, type: "maquette", content: contenu, version: 2 }, null, null);
    assert("M3 — une seconde version est acceptée sans conflit de type", Boolean(v2.id), `version demandée = 2`);

    /* ── M4 — isolation : le tenant voisin ne voit RIEN ───────────────────────────── */
    const voisin = await artifactInTenant(tenantB.id, ecrit.id);
    assert("M4 — le tenant B ne lit pas l'artefact de A (`not_found`)", voisin === false, `rendu = ${String(voisin)}`);
    const listeB = await listArtifacts(tenantB.id, { limit: 100 });
    const vusParB = listeB.filter((a) => a.id === ecrit.id);
    assert("M4 — l'artefact n'apparaît dans aucune liste du tenant B", vusParB.length === 0, `trouvés = ${vusParB.length}`);

    /* ── M5 — le texte généré tient les bornes ────────────────────────────────────── */
    assert("M5 — le TSX généré tient dans les bornes de `file.write`", checkExportBounds({ subpath: "src/app/maquette/page.tsx", content: gen.text }).ok, `${gen.text.length} caractères`);

    /* ── M6 — suppression et résidu 0 ─────────────────────────────────────────────── */
    await deleteArtifact(tenantA.id, ecrit.id);
    if (v2.id !== ecrit.id) await deleteArtifact(tenantA.id, v2.id);
    const restant = lignesDe<{ n: number }>(
      await db.execute(sql`SELECT COUNT(*)::int AS n FROM artifacts WHERE content LIKE ${`%${MARQUE}%`}`),
    );
    assert("M6 — résidu 0 sur `artifacts` pour la marque de la preuve", Number(restant[0]?.n ?? -1) === 0, `lignes = ${String(restant[0]?.n)}`);
  } finally {
    /* ── M7 — tenants éphémères supprimés ─────────────────────────────────────────── */
    await db.delete(artifacts).where(eq(artifacts.tenantId, tenantA.id));
    await db.delete(artifacts).where(eq(artifacts.tenantId, tenantB.id));
    await db.delete(kernelTenants).where(eq(kernelTenants.id, tenantA.id));
    await db.delete(kernelTenants).where(eq(kernelTenants.id, tenantB.id));
    const restants = lignesDe<{ n: number }>(
      await db.execute(sql`SELECT COUNT(*)::int AS n FROM kernel_tenants WHERE slug LIKE ${`preuve-%-${MARQUE}`}`),
    );
    assert("M7 — les tenants éphémères sont supprimés (résidu 0)", Number(restants[0]?.n ?? -1) === 0, `tenants restants = ${String(restants[0]?.n)}`);
  }

  return rouges === 0;
}

async function main(): Promise<void> {
  const modeEcriture = process.argv.includes("--ecrire");
  console.log(`specs/032 — preuve de l'atelier Maquettes · mode ${modeEcriture ? "ÉCRITURE (acte requis)" : "preflight (lecture seule)"}`);

  const ok = modeEcriture ? await ecrire() : await preflight();

  console.log(`\nASSERTIONS : ${jouees} jouées, ${rouges} rouges`);
  console.log(rouges === 0 && ok ? "VERDICT : OK" : "VERDICT : ROUGE — une assertion n'est pas tenue");
  process.exit(rouges === 0 && ok ? 0 : 1);
}

void main().catch((err) => {
  console.error("\n✗ échec inattendu :", err instanceof Error ? err.message : String(err));
  process.exit(1);
});
