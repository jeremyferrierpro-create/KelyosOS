import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

/**
 * specs/044 (C-123 / P068) **T022** — la garde d'**absence d'I/O** sur les modules purs de la relance
 * et de l'échéancier.
 *
 * LE PATRON VIENT DE `src/lib/pricing/absence-io.test.ts` (specs/043 T017), mesuré avant copiage :
 * mêmes motifs interdits, mêmes retraits des commentaires **avant** jugement, même preuve que la garde
 * **mord**. Une copie qui n'a pas été relue sur son objet ne garde rien.
 *
 * L'ÉCART EST DIT, PAS RAVALÉ. Chez `043`, la fermeture se tenait par le **dossier** : un module de
 * tarification n'a pas droit d'importer hors de `src/lib/pricing/`. Chez `044` c'est **impossible** et
 * ce serait même un défaut — la loi FR-003 du dépôt est de **rappeler** l'arithmétique déjà prouvée :
 * `installments.ts` rappelle `pricing/schedule.ts`, `reconcile.ts` rappelle `erp/schedule.ts`,
 * `followup-message.ts` rappelle les bornes de `mail/limits.ts`. La closure n'est donc plus géographique,
 * elle est portée par deux garde-**transitives** : (a) aucun import ne désigne une porte d'écriture ou
 * d'exécution (`db`, `repository`, `-store`, `outbox`, `route`, `client`, `session`, `kernel`), et
 * (b) chaque cible importée est **elle-même passée au scalpel** par les motifs interdits communs. Un
 * `fetch` glissé dans `mail/recipients.ts` rougit donc `044` **ici**, sans que personne n'ait touché un
 * module de 044.
 *
 * SEULE EXCEPTION, ÉCRITE ET **CONTINGENTÉE** : la lecture de l'**horloge**. Elle est interdite dans les
 * six modules (ADR-0001 — le jour s'injecte), mais elle appartient de droit à la **passerelle du jour**
 * d'une cible rappelée. La liste `TOLERANCES_HORLOGE` nominée ci-dessous porte cette exception avec son
 * **nombre maximal d'occurrences**, et mord dans les deux sens : une cible hors liste qui lit l'heure
 * rougit, une entrée de liste dont le fichier ne lit plus l'heure rougit aussi (tolérance devenue morte =
 * mensonge sur l'état du dépôt). Mesuré ce soir : **une** occurrence, `erp/schedule.ts:133`.
 *
 * LE MOTIF DE PLUS, ET C'EST LE CÔUR DU SUJET : `setTimeout(`, `setInterval(` et le mot `cron` dans le
 * code exécutable sont interdits. `0032` écrit noir sur blanc « aucun cron, aucun planificateur, aucun
 * réveil nocturne n'est requis » ; une cadence de relance qui réveillerait une machine serait exactement
 * la capacité que la gouvernance refuse (D-3, D-5). Les en-têtes de ces modules **citent** ces mots pour
 * les écarter — d'où le retrait des commentaires avant de juger.
 *
 * ROUGE **JOUÉE** (pas affirmée) : `log/v7-t022-rouge.log` — la liste des modules engagés portait d'abord
 * un module de **lecture** du domaine (`crm/repository.ts`, qui importe `@/lib/db`) ; la garde a désigné
 * `@/lib/db` et `drizzle`, puis la liste a été ramenée aux six modules purs et le scan a passé. Une garde
 * qui n'a jamais rougi n'a pas été montrée capable de rougir.
 */
const RACINE = join(process.cwd(), "src", "lib");

/** Les **six** modules purs engagés par la feature 044 (`plan.md` § 2, E5–E9). Un de moins = garde rouge. */
const MODULES_ENGAGES = [
  "crm/pipeline.ts",
  "crm/followups.ts",
  "crm/relance-policy.ts",
  "crm/followup-message.ts",
  "erp/installments.ts",
  "erp/reconcile.ts",
] as const;

/** Interdits dans le chemin de calcul — motifs repris de `043`, plus les trois propres à `044`. */
const INTERDITS: Array<[nom: string, motif: RegExp]> = [
  ["require(", /require\s*\(/],
  ["module node:", /from\s+["']node:/],
  ["process.", /\bprocess\s*\./],
  ["fetch(", /\bfetch\s*\(/],
  ["@/lib/db", /@\/lib\/db/],
  ["drizzle", /\bdrizzle\b/],
  ["neondatabase", /neondatabase/],
  ["llm", /\bllm\b/i],
  ["Math.random", /Math\s*\.\s*random/],
  ["globalThis", /\bglobalThis\b/],
  // 044 : aucun réveil, aucune file, aucun minuteur — la cadence est un **nombre de jours**, pas un emploi du temps.
  ["minuteur (setInterval/setTimeout)", /\bset(Interval|Timeout)\s*\(/],
  ["mot `cron` dans le code exécutable", /\bcron\b/],
];

/**
 * Les trois motifs **d'horloge**, tenus À PART : dans un module de `044` ils sont interdits (ADR-0001,
 * le jour est injecté), mais dans une **cible rappelée** ils appartiennent à la passerelle du jour de
 * cette cible, pas à l'appelant. Les fondre dans la liste commune eût été la mauvaise réponse deux fois :
 * ou la garde devenait fausse sur `erp/schedule.ts`, ou elle cessait de juger les six modules.
 */
const MOTIFS_HORLOGE: Array<[nom: string, motif: RegExp]> = [
  ["Date.now()", /Date\s*\.\s*now\s*\(/],
  ["new Date()", /new\s+Date\s*\(\s*\)/],
  ["lecture de l'horloge locale (getHours/getMinutes/…)", /get(Time|Hours|Minutes|Seconds)\s*\(/],
];

/**
 * Liste **gelée** des cibles rappelées qui lisent l'horloge, avec leur **contingent**. Elle est vide par
 * défaut ailleurs et mord dans les DEUX sens : une cible hors liste qui lit l'heure rougit, et une entrée
 * de la liste dont le fichier ne lit plus l'heure rougit aussi (une tolérance devenue inutile est un
 * mensonge sur l'état du dépôt, pas une économie).
 */
const TOLERANCES_HORLOGE: Array<{ cible: string; occurrencesMax: number; motif: string }> = [
  {
    cible: "erp/schedule.ts",
    occurrencesMax: 1,
    motif:
      "`todayIsoUtc(now: Date = new Date())`, `erp/schedule.ts:133` — la passerelle du jour mesurée du dépôt : le jour est lu ICI et transmis en paramètre, jamais lu dans un calcul. Aucun des six modules de `044` ne la rappelle.",
  },
];

/** Portes d'écriture ou d'exécution : une cible importée qui les nomme est déjà une sortie hors du pur. */
const PORTS_INTERDITES: Array<[nom: string, motif: RegExp]> = [
  ["@/lib/db", /(^|[/.])db([/.]|$)/],
  ["repository", /repository/i],
  ["-store", /store/i],
  ["outbox", /outbox/i],
  ["route", /route/i],
  ["client", /client/i],
  ["session", /session/i],
  ["kernel", /kernel/i],
];

/** Ôte les commentaires (bloc puis ligne) : le scan juge le **code exécutable**, pas la prose. */
function horsCommentaires(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/^[\t ]*\/\/.*$/gm, " ");
}

function motifsPresentDans(source: string): string[] {
  const nu = horsCommentaires(source);
  return [...INTERDITS, ...MOTIFS_HORLOGE].filter(([, motif]) => motif.test(nu)).map(([nom]) => nom);
}

/** Un module **engagé** de 044 est jugé sans concession : interdits ET horloge. */
function motifsCibleRappelée(source: string): string[] {
  const nu = horsCommentaires(source);
  return INTERDITS.filter(([, motif]) => motif.test(nu)).map(([nom]) => nom);
}

/** Combien de lectures d'horloge dans le code exécutable d'une cible. */
function compteHorloge(source: string): number {
  const nu = horsCommentaires(source);
  return MOTIFS_HORLOGE.reduce((total, [, motif]) => total + (nu.match(motif) ?? []).length, 0);
}

/** Un `@/lib/x/y` du module `depuis` → `src/lib/x/y.ts` (le bord du dépôt, mesuré sur `tsconfig.json`). */
function resoudre(specifier: string, depuis: string): string | null {
  if (specifier.startsWith("./") || specifier.startsWith("../")) {
    const base = join(depuis, "..", specifier);
    return existsSync(`${base}.ts`) ? `${base}.ts` : null;
  }
  if (specifier.startsWith("@/lib/")) {
    const base = join(RACINE, specifier.slice("@/lib/".length));
    return existsSync(`${base}.ts`) ? `${base}.ts` : null;
  }
  return null;
}

function specifiers(source: string): string[] {
  return [...source.matchAll(/from\s+["']([^"']+)["']/g)].map((m) => m[1]);
}

/** Chemin rendu relatif à `src/lib`, séparateurs `/` — ce que lit la liste gelée. */
function relatifDepuisLib(absolu: string): string {
  return absolu.slice(RACINE.length + 1).split("\\").join("/");
}

describe("044 T022 — les six modules purs de la relance et de l'échéancier ne touchent ni réseau, ni disque, ni minuteur", () => {
  it("les six modules existent et ne contiennent aucun des motifs interdits, ni aucune lecture d'heure", () => {
    const manquants = MODULES_ENGAGES.filter((f) => !existsSync(join(RACINE, f)));
    expect(manquants, JSON.stringify(manquants)).toEqual([]);
    expect(MODULES_ENGAGES).toHaveLength(6);

    const relevés = MODULES_ENGAGES.map((f) => ({
      fichier: f,
      motifs: motifsPresentDans(readFileSync(join(RACINE, f), "utf8")),
    })).filter((r) => r.motifs.length > 0);
    expect(relevés, JSON.stringify(relevés)).toEqual([]);
  });

  it("aucun import ne désigne une porte d'écriture ou d'exécution", () => {
    const franchissements: Array<{ fichier: string; import: string; porte: string }> = [];
    for (const f of MODULES_ENGAGES) {
      for (const specifier of specifiers(readFileSync(join(RACINE, f), "utf8"))) {
        const porte = PORTS_INTERDITES.find(([, motif]) => motif.test(specifier));
        if (porte) franchissements.push({ fichier: f, import: specifier, porte: porte[0] });
      }
    }
    expect(franchissements, JSON.stringify(franchissements)).toEqual([]);
  });

  it("chaque cible importée est passée au même scalpel — la closure est portée par le graphe, pas par le dossier", () => {
    const horsPérimètre: Array<{ fichier: string; import: string; motif: string }> = [];
    const horlogesRencontrées: string[] = [];
    for (const f of MODULES_ENGAGES) {
      const absolu = join(RACINE, f);
      for (const specifier of specifiers(readFileSync(absolu, "utf8"))) {
        const cible = specifier.startsWith("node:") ? null : resoudre(specifier, absolu);
        if (!cible) {
          horsPérimètre.push({ fichier: f, import: specifier, motif: "cible hors de `src/lib/**/*.ts`" });
          continue;
        }
        const source = readFileSync(cible, "utf8");
        for (const motif of motifsCibleRappelée(source)) {
          horsPérimètre.push({ fichier: f, import: specifier, motif: `cible ${motif}` });
        }
        if (compteHorloge(source) > 0) horlogesRencontrées.push(relatifDepuisLib(cible));
      }
    }
    expect(horsPérimètre, JSON.stringify(horsPérimètre)).toEqual([]);

    // L'horloge des cibles rappelées est **rendue**, pas tue : toute cible lue ci-dessus qui demande
    // l'heure doit figurer dans la liste gelée, avec son contingent.
    const horsListe = [...new Set(horlogesRencontrées)].filter(
      (c) => !TOLERANCES_HORLOGE.some((t) => t.cible === c),
    );
    expect(horsListe, JSON.stringify(horsListe)).toEqual([]);

    for (const tolerance of TOLERANCES_HORLOGE) {
      const source = readFileSync(join(RACINE, tolerance.cible), "utf8");
      const occurrences = compteHorloge(source);
      // Deux sens : une tolérance sans lecture derrière elle est une entrée morte, et une lecture de
      // plus que le contingent est une horloge qui s'installe.
      expect(occurrences, `entrée morte de la liste gelée : ${tolerance.cible} — ${tolerance.motif}`).toBeGreaterThan(0);
      expect(
        occurrences,
        `contingent dépassé : ${tolerance.cible} lit l'heure ${occurrences} fois, la liste gelée en admet ${tolerance.occurrencesMax} — ${tolerance.motif}`,
      ).toBeLessThanOrEqual(tolerance.occurrencesMax);
    }
  });
});

describe("044 T022 — la garde MORD (une garde jamais vue rouge n'est pas une garde)", () => {
  it("désigne un module de lecture pour `@/lib/db`, `drizzle` ET sa porte d'import", () => {
    // Le **faux** est délibéré : sa forme est celle d'un store du dépôt (`crm/repository.ts`), et la
    // rougeur jouée ce soir l'a désigné **pour vrai** (voir l'en-tête et `log/v7-t022-rouge.log`).
    const faux = [
      'import { getDb } from "@/lib/db";',
      'import { eq } from "drizzle-orm";',
      "export async function liste() { return getDb().select(); }",
    ].join("\n");
    expect(motifsPresentDans(faux)).toEqual(expect.arrayContaining(["@/lib/db", "drizzle"]));
    // La porte se juge sur le **spécificateur** d'import, pas sur la ligne : c'est lui que le compilateur
    // résout, et `@/lib/db";` n'est pas un chemin.
    for (const specifier of specifiers(faux)) {
      if (specifier === "@/lib/db") {
        expect(PORTS_INTERDITES.filter(([, motif]) => motif.test(specifier)).map(([nom]) => nom)).toContain("@/lib/db");
      }
    }
    expect(specifiers(faux)).toContain("@/lib/db");
  });

  it("désigne un minuteur et un `cron` dans le code exécutable — la capacité que D-3/D-5 refusent", () => {
    const quiSeReveille = [
      "// aucun cron ici, promis.",
      "setInterval(() => relancer(), 86_400_000);",
      "const t = cron.schedule('* * * * *');",
    ].join("\n");
    const motifs = motifsPresentDans(quiSeReveille);
    expect(motifs).toContain("minuteur (setInterval/setTimeout)");
    expect(motifs).toContain("mot `cron` dans le code exécutable");
  });

  it("mais NE désigne PAS les mêmes mots quand ils sont écrits dans un commentaire", () => {
    // C'est la raison du retrait préalable : les six modules **documentent** ce qu'ils ne font pas
    // (« aucun cron », « pas de `fetch` »). Juger la prose ferait rougir la garde sur une phrase vraie.
    const prose = ["/**", " * Aucun `fetch`, aucun planificateur, aucun cron.", " */", "export const X = 1;"].join("\n");
    expect(motifsPresentDans(prose)).toEqual([]);
    expect(horsCommentaires(prose)).not.toMatch(/\bcron\b/);
  });
});
