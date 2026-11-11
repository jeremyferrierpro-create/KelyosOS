/**
 * Feature 047 (D-FK-01, FR-008 / SC-002) — GARDE n° 1, structurelle et SANS BASE.
 *
 * Le défaut mesuré : `ON DELETE SET NULL` **non qualifié** sur une FK **composite** met NULL sur
 * TOUTES les colonnes de la contrainte — y compris `tenant_id`, qui est `NOT NULL` — donc le
 * `DELETE` de la cible échoue en `23502` au lieu de détacher la référence. Le DDL est ACCEPTÉ :
 * aucune porte structurelle d'`apply-0018`/`apply-0019` ne l'a vu.
 *
 * Le risque réel n'est pas celui d'aujourd'hui (les trois contraintes sont traitées par `0030`)
 * mais celui de demain : une migration écrite à la main dans cette forme dans un dépôt qui en
 * compte déjà trente. Cette garde transforme la forme en **contrat gelé** :
 *
 *   Toute FK **à plusieurs colonnes locales** dont la déclaration FAISANT FOI (la plus récente
 *   dans l'ordre des fichiers de migration) porte `ON DELETE SET NULL` **non suivi de `(`** doit
 *   figurer dans `TOLÉRANCES_GELÉES`, avec la raison de chacune.
 *
 * La liste est **vide** et l'est restera. Le test échoue donc dans les DEUX sens, comme
 * `routes-governance.test.ts` de `046` : une forme nouvelle hors liste (ajout sans arbitrage) ET
 * une entrée de la liste devenue inutile. Rayer ou ajouter une tolérance est un ACTE D'ARBITRAGE,
 * pas une correction de test.
 *
 * « Déclaration faisant foi » = l'état NET que produit le jeu de migrations, pas l'accumulation
 * des textes historiques : `0018`/`0019`/`0025` portent la forme fautive et NE SE RÉÉCRIVENT PAS
 * (principe VI), `0030` les corrige par la paire `DROP` + `ADD` qualifiée. Sans `0030`, le net rend
 * les trois défauts — c'est la rougeur jouée avant la correction (T007).
 *
 * Cette garde lit les FICHIERS ; la sonde `scripts/probe-fk-setnull.mjs` lit `pg_constraint`.
 * L'une attrape ce qui est écrit ici, l'autre ce qui est appliqué en base. L'une ne remplace pas
 * l'autre (décision D-6).
 */
import { describe, it, expect } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const DOSSIER = join(process.cwd(), "drizzle");

/** Une déclaration de FK `ON DELETE SET NULL` lue dans un fichier de migration. */
type Declaration = {
  fichier: string;
  table: string;
  contrainte: string;
  /** Colonnes locales, dans l'ordre déclaré. */
  colonnes: string[];
  /** `true` si l'action est `SET NULL (<colonne>)` — la forme qui ne casse rien. */
  qualifiee: boolean;
  /** Colonne visée par la qualification, `null` si non qualifiée. */
  colonneQualifiee: string | null;
  /** Suite de la déclaration (`ON DELETE SET NULL … ON UPDATE …`) — sert au filtrage de l'action. */
  action: string;
};

/** Fichiers de migration dans l'ordre d'application — le préfixe numérique fait l'ordre. */
function migrationsTriees(): string[] {
  return readdirSync(DOSSIER)
    .filter((f) => /^\d{4}.*\.sql$/.test(f))
    .sort();
}

/**
 * Un fichier de migration est du SQL, pas un programme : on retire les lignes de commentaire
 * (elles documentent, elles ne déclarent rien) puis on découpe sur `--> statement-breakpoint`,
 * exactement comme le découpeur des `scripts/apply-*.mjs`. La garde lit donc le même langage que
 * celui qui sera joué en base.
 */
function instructions(texte: string): string[] {
  return texte
    .split("--> statement-breakpoint")
    .map((chunk) =>
      chunk
        .split("\n")
        .filter((line) => !line.trim().startsWith("--"))
        .join("\n"),
    )
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
}

/**
 * Tables porteuses d'un extrait d'instruction, avec leur position : une même découpe peut porter
 * plusieurs `ALTER TABLE`, et attribuer une FK à la première table du bloc serait une erreur de
 * lecture, pas une approximation.
 */
function porteursDe(instr: string): Array<{ pos: number; table: string }> {
  const marquee = /(?:CREATE TABLE(?: IF NOT EXISTS)?|ALTER TABLE)\s+"([\w]+)"/gi;
  const vus: Array<{ pos: number; table: string }> = [];
  let m: RegExpExecArray | null;
  while ((m = marquee.exec(instr)) !== null) vus.push({ pos: m.index, table: m[1] });
  return vus;
}

/** Table du porteur immédiatement avant la déclaration, ou `null` si la FK est hors table. */
function tablePorteuse(porteurs: Array<{ pos: number; table: string }>, pos: number): string | null {
  let retenue: string | null = null;
  for (const p of porteurs) if (p.pos < pos) retenue = p.table;
  return retenue;
}

/**
 * `CONSTRAINT "x" FOREIGN KEY (…colonnes locales…) REFERENCES "t"(…cibles…) <suite>` — la `<suite>`
 * s'arrête à la virgule ou au point-virgule suivante, ce qui couvre `ON DELETE SET NULL`,
 * `SET NULL ("col")` (aucune virgule à l'intérieur) et `ON UPDATE …`.
 */
const FK =
  /CONSTRAINT\s+"([\w]+)"\s+FOREIGN KEY\s+\(([^)]*)\)\s*REFERENCES\s+"?([\w.]+)"?\s*\(([^)]*)\)([^,;]*)/gi;

/** Parse d'un texte de migration — exporté aux fixtures pour que la garde s'éprouve elle-même. */
function lireTexteMigration(texte: string, fichier: string): Declaration[] {
  const trouvees: Declaration[] = [];
  for (const instr of instructions(texte.replace(/\r\n/g, "\n"))) {
    const porteurs = porteursDe(instr);
    if (porteurs.length === 0) continue;
    FK.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = FK.exec(instr)) !== null) {
      const table = tablePorteuse(porteurs, m.index);
      if (!table) continue;
      const [, contrainte, brut, , , suite] = m;
      const queue = suite.replace(/\s+/g, " ").trim();
      // Une seule expression distingue les deux formes : `SET NULL` immédiatement suivi de `(`.
      const qualifiee = /ON DELETE SET NULL\s*\(([^)]*)\)/i.exec(queue);
      trouvees.push({
        fichier,
        table,
        contrainte,
        colonnes: brut
          .split(",")
          .map((c) => c.trim().replace(/"/g, ""))
          .filter((c) => c.length > 0),
        qualifiee: qualifiee !== null,
        colonneQualifiee: qualifiee ? qualifiee[1].trim().replace(/"/g, "") : null,
        action: queue,
      });
    }
  }
  // Seule l'action `SET NULL` est le sujet de cette garde : `CASCADE`, `RESTRICT` et `NO ACTION`
  // sont des choix d'arbitrage différents, hors périmètre (D-1) et hors filet.
  return trouvees.filter((d) => /ON DELETE SET NULL/i.test(d.action));
}

function declarationsDeFichier(fichier: string): Declaration[] {
  return lireTexteMigration(readFileSync(join(DOSSIER, fichier), "utf8"), fichier);
}

/** L'inventaire des FK `SET NULL` (qualifiées ou non) de toutes les migrations, dans l'ordre. */
function toutesDeclarations(): Declaration[] {
  return migrationsTriees().map(declarationsDeFichier).flat();
}

/**
 * Déclaration faisant foi : la plus récente par `table.contrainte`. C'est l'état que le jeu de
 * migrations produit en base — pas l'archive des fautes écrites.
 */
function declarationsFaisantFoi(): Map<string, Declaration> {
  const foi = new Map<string, Declaration>();
  for (const d of toutesDeclarations()) {
    const cle = `${d.table}.${d.contrainte}`;
    const actuelle = foi.get(cle);
    if (!actuelle || actuelle.fichier <= d.fichier) foi.set(cle, d);
  }
  return foi;
}

/** Une FK multi-colonnes dont l'action `SET NULL` n'est pas qualifiée = le défaut D-FK-01. */
function defautsNets(foi: Map<string, Declaration> = declarationsFaisantFoi()): string[] {
  return [...foi.values()]
    .filter((d) => d.colonnes.length > 1 && !d.qualifiee)
    .map((d) => `${d.table}.${d.contrainte}`)
    .sort();
}

/** Les tolérances sont un contrat, pas un tampon : la liste est vide et doit le rester. */
const TOLÉRANCES_GELÉES: ReadonlyArray<{ contrainte: string; raison: string }> = [];

/**
 * Les trois contraintes nommées par la sonde du 02/11, avec le fichier où la forme fautive a été
 * écrite et leur colonne de lien : la qualification doit porter sur ELLE, jamais sur `tenant_id`.
 */
const LES_TROIS: ReadonlyArray<{ cle: string; fichierFautif: string; lien: string }> = [
  {
    cle: "prd_deliverables.prd_deliverables_artifact_fk",
    fichierFautif: "0019_production_governed.sql",
    lien: "artifact_id",
  },
  {
    cle: "erp_documents.erp_documents_source_quote_fk",
    fichierFautif: "0018_erp_governed.sql",
    lien: "source_quote_id",
  },
  {
    cle: "erp_document_attachments.erp_document_attachments_artifact_fk",
    fichierFautif: "0025_en16931_full.sql",
    lien: "artifact_id",
  },
];

describe("047 T006–T008 — garde structurelle n° 1 : aucune FK composite `SET NULL` non qualifiée ne survit", () => {
  it("le scan lit bien les migrations du dépôt (27 fichiers numérotés mesurés le 02/11)", () => {
    const fichiers = migrationsTriees();
    expect(fichiers.length).toBeGreaterThanOrEqual(27);
    for (const attendu of ["0018_erp_governed.sql", "0019_production_governed.sql", "0025_en16931_full.sql"]) {
      expect(fichiers).toContain(attendu);
    }
  });

  it("la détection reconnaît la forme fautive telle qu'elle a été écrite dans 0018 / 0019 / 0025", () => {
    for (const { cle, fichierFautif } of LES_TROIS) {
      const [table, contrainte] = cle.split(".");
      const lue = declarationsDeFichier(fichierFautif).find(
        (d) => d.table === table && d.contrainte === contrainte,
      );
      expect(lue, `${cle} est absente de ${fichierFautif}`).toBeDefined();
      expect(lue!.colonnes.length, `${cle} n'est pas une FK composite`).toBeGreaterThan(1);
      expect(lue!.colonnes).toContain("tenant_id");
      expect(lue!.qualifiee, `${cle} apparaît déjà qualifiée dans ${fichierFautif}`).toBe(false);
      expect(lue!.colonneQualifiee).toBeNull();
    }
  });

  it("l'état faisant foi est EXACTEMENT la liste gelée (ni un défaut de plus, ni une tolérance inutile)", () => {
    expect(defautsNets()).toEqual(TOLÉRANCES_GELÉES.map((t) => t.contrainte).sort());
  });

  it("la liste gelée est vide, et toute entrée future porterait sa raison", () => {
    expect(TOLÉRANCES_GELÉES).toHaveLength(0);
    for (const t of TOLÉRANCES_GELÉES) expect(t.raison.length).toBeGreaterThan(15);
  });

  it("les trois contraintes du défaut sont qualifiées sur leur seule colonne de lien", () => {
    const foi = declarationsFaisantFoi();
    for (const { cle, lien, fichierFautif } of LES_TROIS) {
      const declaree = foi.get(cle);
      expect(declaree, `${cle} n'a aucune déclaration faisant foi`).toBeDefined();
      expect(declaree!.qualifiee, `${cle} est encore en SET NULL non qualifié à l'état faisant foi`).toBe(true);
      // La qualification porte UNIQUEMENT sur la colonne facultative : nullifier `tenant_id`
      // serait le même défaut écrit autrement.
      expect(declaree!.colonneQualifiee).toBe(lien);
      expect(declaree!.colonnes).toContain("tenant_id");
      // Et la correction est un ACTE ADDITIF : elle est portée par un fichier postérieur à la
      // faute, pas par une réécriture de la faute (principe VI).
      expect(declaree!.fichier > fichierFautif, `${cle} corrigée dans ${declaree!.fichier}`).toBe(true);
    }
  });

  it("la FK `SET NULL` posée par `specs/044` est **lue** qualifiée dans son fichier (T019)", () => {
    // Le dépôt n'ajoute pas seulement « une contrainte de plus » : il en ajoute une dont la forme
    // exacte est l'objet de cette garde. Vérifiée **dans le fichier**, et non admise sur parole.
    const declaree = declarationsFaisantFoi().get("crm_followups.crm_followups_mail_outbox_fk");
    expect(declaree, "crm_followups_mail_outbox_fk n'a aucune déclaration faisant foi dans drizzle/").toBeDefined();
    expect(declaree!.fichier).toBe("0032_pipeline_followups_schedules.sql");
    expect(declaree!.colonnes).toEqual(["tenant_id", "mail_outbox_id"]);
    expect(declaree!.qualifiee, "SET NULL non qualifié : nullifierait tenant_id").toBe(true);
    expect(declaree!.colonneQualifiee).toBe("mail_outbox_id");
    expect(defautsNets()).not.toContain("crm_followups.crm_followups_mail_outbox_fk");
  });

  it("une FK mono-colonne en `SET NULL` brut n'est pas signalée (décision D-4)", () => {
    // Sans porteur `NOT NULL` à casser, la forme non qualifiée y est correcte ; crier dessus
    // rendrait la garde inutilisable, donc inappliquée.
    const monoColonneBrutes = toutesDeclarations().filter(
      (d) => d.colonnes.length === 1 && !d.qualifiee,
    );
    for (const d of monoColonneBrutes) {
      expect(defautsNets()).not.toContain(`${d.table}.${d.contrainte}`);
    }
  });

  it("injecter une forme non qualifiée dans une migration nouvelle fait échouer la garde", () => {
    // Épreuve de la garde elle-même : sans elle, « la liste est vide » ne veut rien dire.
    const injection = `
CREATE TABLE IF NOT EXISTS "fixture_injection" (
  "tenant_id" uuid NOT NULL,
  "id" uuid NOT NULL,
  "artifact_id" uuid,
  CONSTRAINT "fixture_injection_tenant_id_unique" UNIQUE ("tenant_id", "id"),
  CONSTRAINT "fixture_injection_artifact_fk" FOREIGN KEY ("tenant_id", "artifact_id")
    REFERENCES "artifacts"("tenant_id", "id") ON DELETE SET NULL
);`;
    const lues = lireTexteMigration(injection, "9999_fixture_injection.sql");
    expect(lues.map((d) => `${d.table}.${d.contrainte}`)).toEqual([
      "fixture_injection.fixture_injection_artifact_fk",
    ]);
    expect(lues[0].qualifiee).toBe(false);
    const filet = new Map(declarationsFaisantFoi());
    filet.set("fixture_injection.fixture_injection_artifact_fk", lues[0]);
    expect(defautsNets(filet)).toContain("fixture_injection.fixture_injection_artifact_fk");
    // …et donc l'égalité stricte avec la liste gelée rompt : la garde est rouge à bon escient.
    expect(defautsNets(filet)).not.toEqual(TOLÉRANCES_GELÉES.map((t) => t.contrainte).sort());
  });

  it("la forme positive `SET NULL (col)` passe sans être déclarée comme défaut", () => {
    const positive = `
ALTER TABLE "kernel_notifications"
  ADD CONSTRAINT "kernel_notifications_project_fk" FOREIGN KEY ("tenant_id", "project_id")
    REFERENCES "kernel_projects"("tenant_id", "id") ON DELETE SET NULL ("project_id");`;
    const lues = lireTexteMigration(positive, "9998_fixture_positive.sql");
    expect(lues).toHaveLength(1);
    expect(lues[0].qualifiee).toBe(true);
    expect(lues[0].colonneQualifiee).toBe("project_id");
    expect(lues[0].colonnes).toEqual(["tenant_id", "project_id"]);
    expect(defautsNets()).not.toContain("kernel_notifications.kernel_notifications_project_fk");
  });
});
