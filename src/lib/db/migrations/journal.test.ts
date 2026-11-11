/**
 * Feature 048 (P072, FR-001 / FR-002 / FR-018, SC-003) — GARDE du journal, structurelle et SANS BASE.
 *
 * Le défaut mesuré (`log/v4-probe-journal.log`, 03/11/2026) : `drizzle/meta/_journal.json` déclarait
 * **5** entrées pendant que `drizzle/*.sql` en comptait **27**. Ce n'est pas un défaut de présentation :
 * c'est lui que `drizzle-kit migrate` lit. Un journal incomplet rend le dépôt **incapable de reconstruire
 * sa propre base**, et le cache en donnant l'apparence d'un ordre là où il y a un trou.
 *
 * La garde transforme trois choses en **contrat** :
 *
 *   1. **recouvrement dans les deux sens** — tout fichier a son entrée, toute entrée a son fichier ;
 *   2. **l'ordre est le nom** — `idx` est le préfixe numérique du `tag` et strictement croissant ;
 *   3. **les trous sont dits** — la liste des préfixes absents est **gelée** (`0005`–`0008`, mesurés comme
 *      jamais committés) ; l'allonger ou la raccourcir est un **acte d'arbitrage**, pas une correction de test.
 *
 * Elle garde aussi les deux décisions qui engagent l'unité : **D-2** (aucun snapshot inventé — la liste
 * des snapshots présents est gelée à celle qui existait avant l'unité) et **D-3** (un `when: 0` n'est
 * toléré que s'il est **nommé** dans la page de provenance).
 *
 * Comme `fk-set-null.test.ts` de `047`, cette garde lit les **fichiers**. La preuve que la base peut être
 * reconstruite se joue ailleurs (`scripts/reconstruct-blank.mjs`, T018/T019). L'une ne remplace pas l'autre.
 */
import { describe, it, expect } from "vitest";
import { readdirSync, readFileSync, existsSync } from "node:fs";
import { join } from "node:path";

const RACINE = process.cwd();
const DOSSIER_MIGRATIONS = join(RACINE, "drizzle");
const CHEMIN_JOURNAL = join(DOSSIER_MIGRATIONS, "meta", "_journal.json");
const CHEMIN_PROVENANCE = join(DOSSIER_MIGRATIONS, "meta", "RECONSTRUCTION-P072.md");

/** Trous de numérotation **mesurés** le 03/11 (aucun fichier, aucun commit les ajoutant : `git log --all --diff-filter=A` → 0 ligne). */
const TROUS_GELÉS = ["0005", "0006", "0007", "0008"];

/** Snapshots présents **avant** l'unité P072 (D-2 : la garde interdit d'en fabriquer, pas d'en lire). */
const SNAPSHOTS_GELÉS = ["0000_snapshot.json", "0001_snapshot.json", "0002_snapshot.json", "0003_snapshot.json"];

type Entree = { idx: number; version: string; when: number; tag: string; breakpoints: boolean };

const journal = JSON.parse(readFileSync(CHEMIN_JOURNAL, "utf8")) as {
  version: string;
  dialect: string;
  entries: Entree[];
};

const fichiersSql = readdirSync(DOSSIER_MIGRATIONS)
  .filter((f) => f.endsWith(".sql"))
  .sort();

const tagsFichiers = fichiersSql.map((f) => f.replace(/\.sql$/, ""));
const tagsJournal = journal.entries.map((e) => e.tag);

const prefixesFichiers = fichiersSql.map((f) => f.slice(0, 4));
const trousReels = (() => {
  const trous: string[] = [];
  const max = Math.max(...prefixesFichiers.map(Number));
  for (let n = 0; n <= max; n++) {
    const p = String(n).padStart(4, "0");
    if (!prefixesFichiers.includes(p)) trous.push(p);
  }
  return trous;
})();

describe("journal des migrations — il est dérivé des fichiers, pas écrit à la main (P072)", () => {
  it("ne contient aucun fichier sans entrée, et aucune entrée sans fichier", () => {
    const sansEntree = tagsFichiers.filter((t) => !tagsJournal.includes(t));
    const sansFichier = tagsJournal.filter((t) => !tagsFichiers.includes(t));
    expect(sansEntree, `fichiers .sql sans entrée de journal : ${sansEntree.join(", ") || "aucun"}`).toEqual([]);
    expect(sansFichier, `entrées de journal sans fichier .sql : ${sansFichier.join(", ") || "aucun"}`).toEqual([]);
    expect(new Set(tagsJournal).size, "deux entrées portent le même tag").toBe(tagsJournal.length);
  });

  it("porte l'ordre : idx = préfixe numérique du tag, strictement croissant", () => {
    for (const e of journal.entries) {
      expect(e.idx, `${e.tag} : idx=${e.idx} alors que le préfixe du fichier est ${Number(e.tag.slice(0, 4))}`).toBe(Number(e.tag.slice(0, 4)));
    }
    const décroissances = journal.entries
      .map((e, i) => (i === 0 ? null : e.idx > journal.entries[i - 1].idx ? null : `${journal.entries[i - 1].tag} → ${e.tag}`))
      .filter((x): x is string => x !== null);
    expect(décroissances, `ordre non croissant : ${décroissances.join(", ")}`).toEqual([]);
  });

  it("conserve les métadonnées que Drizzle attend (version 7, dialecte postgresql, breakpoints)", () => {
    expect(journal.version).toBe("7");
    expect(journal.dialect).toBe("postgresql");
    for (const e of journal.entries) {
      expect(e.version, `${e.tag} : version d'entrée`).toBe("7");
      expect(e.breakpoints, `${e.tag} : breakpoints doit rester vrai (les statements en dépendent)`).toBe(true);
      expect(Number.isInteger(e.when), `${e.tag} : when doit être un entier de millisecondes`).toBe(true);
    }
  });

  it("nomme ses trous de numérotation : la liste est gelée, ni allongée ni raccourcie", () => {
    // Égalité d'ensemble, donc échec **dans les deux sens** (comme les gardes de 046 et 047) :
    // un trou nouveau échoue, et un trou « rebouché pour faire propre » échoue aussi — reboucher
    // `0005` fabriquerait une migration que personne n'a jouée.
    expect(trousReels, `trous mesurés [${trousReels.join(",")}], liste gelée [${TROUS_GELÉS.join(",")}]`).toEqual(TROUS_GELÉS);
  });

  it("ne tolère un `when: 0` que s'il est écrit dans la page de provenance (D-3)", () => {
    expect(existsSync(CHEMIN_PROVENANCE), `${CHEMIN_PROVENANCE} doit exister : c'est la source des dates`).toBe(true);
    const provenance = readFileSync(CHEMIN_PROVENANCE, "utf8");
    const sansSource = journal.entries.filter((e) => e.when === 0);
    for (const e of sansSource) {
      expect(
        provenance.includes(`\`${e.tag}\``) && /AUCUNE source/.test(provenance),
        `${e.tag} : when = 0 doit être **dit** dans la provenance, pas laissé muet`,
      ).toBe(true);
    }
    // Et chaque entrée a sa ligne de provenance — une date sans source est une date inventée.
    const lignesSansProvenance = tagsJournal.filter((t) => !provenance.includes(`\`${t}\``));
    expect(lignesSansProvenance, `entrées sans ligne de provenance : ${lignesSansProvenance.join(", ") || "aucune"}`).toEqual([]);
  });

  it("n'a fabriqué aucun snapshot (D-2) : la liste des snapshots présents est gelée", () => {
    const dossierMeta = join(DOSSIER_MIGRATIONS, "meta");
    const snapshots = existsSync(dossierMeta) ? readdirSync(dossierMeta).filter((f) => f.endsWith("_snapshot.json")).sort() : [];
    const nouveaux = snapshots.filter((s) => !SNAPSHOTS_GELÉS.includes(s));
    expect(
      nouveaux,
      `snapshots hors liste d'origine : ${nouveaux.join(", ")} — un snapshot inventé ferait de \`drizzle-kit generate\` une machine à réécrire l'histoire depuis le \`schema.ts\` d'aujourd'hui`,
    ).toEqual([]);
    expect(snapshots.length, `${snapshots.length} snapshots trouvés, la liste gelée en compte ${SNAPSHOTS_GELÉS.length} — la liste dit ce qui existait avant P072, elle n'est pas un objectif`).toBe(SNAPSHOTS_GELÉS.length);
  });
});
