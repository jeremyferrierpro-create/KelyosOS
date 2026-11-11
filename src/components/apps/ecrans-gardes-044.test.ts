import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

/**
 * specs/044 (C-123 / P068) **T032** — les **greps de garde** des écrans : « pas de recalcul client »,
 * « aucun `fetch` dans un module pur », « aucun bouton d'envoi ». **2** tests, comme la case l'écrit.
 *
 * LE RENDU N'EST PAS REJOUE ICI, IL EST CREDITÉ. Le « rendu testé hors navigateur » (patron `C-122`)
 * est déjà prouvé et compté ailleurs : `CrmRelances.test.ts` (**7** tests, T030),
 * `ErpEcheancier.test.ts` (**10**, T031), `ServerNotifications.test.ts` (**4**, T031). Ce fichier-ci
 * ajoute ce que ces suites **ne peuvent pas** voir : la **structure des fichiers**, jugée sur le source.
 * Une suite de rendu prouve qu'**un** affichage donné ne contient pas de bouton d'envoi ; elle ne prouve
 * pas qu'un recalcul ne s'est pas glissé dans une autre branche du composant, ni qu'un `fetch` n'a pas
 * éclos dans un module pur que personne n'a monté ce soir.
 *
 * POURQUOI LES COMMENTAIRES SONT ÔTÉS **AVANT** DE JUGER, et c'est le point dur du fichier : les
 * en-têtes des trois écrans **nomment** ce qu'ils refusent de faire. Mesuré par
 * `log/v7-t032-sonde.log` — `CrmRelances.tsx` écrit « il ne rappellerait `dueStateOf` »,
 * `ErpEcheancier.tsx` nomme **huit** fonctions de dérivation dans son bloc de documentation. Juger la
 * prose ferait rougir la garde sur une phrase vraie. Le patron est celui de
 * `src/lib/absence-io-044.test.ts` (T022), relu avant copiage.
 *
 * LE PÉRIMÈTRE EST MESURÉ, PAS DÉCRÉTÉ (`log/v7-t032-sonde.log`, `log/v7-t032-sonde4.log`) :
 *  - les trois écrans 044 rappellent **zéro** fonction de dérivation et **zéro** lecture d'horloge dans
 *    leur code exécutable — l'attente de la garde est donc un **fait mesuré**, pas un souhait ;
 *  - `Facturation.tsx`, lui, rappelle `settlementOf` **une** fois, et c'est **légitime** : la loi 3 de
 *    `erpClient.ts` (feature 018) veut que les **totaux de document** soient refaits par la fonction
 *    pure partagée, pendant que les **sommes d'échéancier** se **lisent** (loi 4, écrite en T031).
 *    Exclure `Facturation.tsx` en silence eût été cacher cette frontière ; elle est donc **nominée et
 *    contingentalée**, dans les deux sens, à la fin du premier test.
 *
 * CE QUE LA GARDE NE JUGERA **PAS**, dit pour ne pas la faire mentir : les portes interdites d'un
 * **écran** ne sont pas celles d'un module pur. Chez T022, `client`, `route` et `session` sont des
 * portes parce qu'un module de calcul ne doit ni appeler le réseau ni ouvrir de session ; un écran, lui,
 * n'existe **que** par sa porte `*Client` — c'est son seul chemin vers le serveur, et la base ne lui est
 * pas accessible. La liste ci-dessous porte donc la porte de **base** et les portes d'**écriture**, pas
 * la porte de réseau. Et `type="submit"` n'est pas un envoi : le seul formulaire des trois écrans est
 * celui de la **pose** (`CrmRelances.tsx:345`), dont la phrase rendue en `:356` dit « Programmer
 * n'envoie rien » — programmer écrit une ligne à faire, invariant 4.
 *
 * ROUGE **JOUÉE** : `log/v7-t032-rouge.log` — un `{settlementOf(schedule?.lines ?? [])}` et un
 * `<button type="submit">Envoyer le rappel</button>` ajoutés **pour de vrai** dans `ErpEcheancier.tsx`,
 * la garde désigne les **deux** défauts (`…/rouge.log` : `nom: settlementOf, compte: 1` et
 * `verbe: Envoyer, compte: 1`), puis le dépôt est rendu à son état mesuré et le vert rejoué
 * (`log/v7-t032-vert.log`, **2 passed**). Une garde qui n'a jamais rougi n'a pas été montrée capable de
 * rougir.
 */
const RACINE = process.cwd();

/** Les trois écrans de la feature 044 (`plan.md` § 2, E11–E12). Un de moins = garde rouge. */
const ECRANS_044 = [
  "src/components/apps/CrmRelances.tsx",
  "src/components/apps/ErpEcheancier.tsx",
  "src/components/os/ServerNotifications.tsx",
] as const;

/** Les six modules purs de `044`, les mêmes que chez T022 : la garde réseau doit les relire ici. */
const MODULES_PURS = [
  "src/lib/crm/pipeline.ts",
  "src/lib/crm/followups.ts",
  "src/lib/crm/relance-policy.ts",
  "src/lib/crm/followup-message.ts",
  "src/lib/erp/installments.ts",
  "src/lib/erp/reconcile.ts",
] as const;

/** Le module qui a **droit** au recalcul des totaux de document, et lui seul, contingentalé. */
const EXCEPTION_TOTALS = { fichier: "src/components/apps/Facturation.tsx", rappels: 1 };

/**
 * Tout ce qu'un écran peut rappeler et qui **refait** un calcul du serveur : dérivations d'échéance et
 * de document, contrôle de cohérence, fabrication du plan, totaux, transition du pipeline. La liste est
 * **nominative** parce qu'un import de plus dans un écran est un second moteur qui tourne dans le
 * navigateur.
 */
const DERIVATIONS_INTERDITES = [
  "dueStateOf",
  "installmentStateOf",
  "settlementOf",
  "scheduleAmounts",
  "assertScheduleLines",
  "buildInstallments",
  "computeDocumentTotals",
  "canTransition",
];

/** Le jour est celui du serveur (`asOf` et `dueState` **servis**). Un écran qui lit l'horloge se donne une seconde vérité. */
const HORLOGE_INTERDITE = ["Date.now", "toISOString", "new Date"];

/** Portes interdites à un écran : la **base** et l'**écriture**, pas le réseau (voir l'en-tête). */
const PORTS_INTERDITES: Array<[nom: string, motif: RegExp]> = [
  ["@/lib/db", /(^|[/.])db([/.]|$)/],
  ["drizzle", /\bdrizzle\b/],
  ["neondatabase", /neondatabase/],
  ["repository", /repository/i],
  ["-store", /store/i],
  ["outbox", /outbox/i],
  ["kernel", /kernel/i],
  ["fs / net / processus enfant", /node:(fs|net|child_process)/],
];

/**
 * Liste **fermée** des spécificateurs que les trois écrans ont le droit d'importer, mesurée ce soir sur
 * leurs sources (16 importations, **12** spécificateurs distincts). Elle est la moitié **positive** de
 * la garde : sans elle, un écran pourrait importer un second moteur sous un nom qui ne figure dans
 * aucune liste d'interdits.
 */
const IMPORTS_PERMIS = [
  "react",
  "@/components/ui/Icon",
  "@/lib/crm/followups",
  "@/lib/crm/pipeline",
  "@/lib/crmClient",
  "@/lib/erp/installments",
  "@/lib/erp/reconcile",
  "@/lib/erp/schedule",
  "@/lib/erpClient",
  "@/lib/notificationClient",
  "@/lib/notifications/limits",
  "@/lib/session/auth-display",
];

/** Les verbes et affordances d'**envoi** : ce que la voie e-mail gouvernée décide, jamais l'écran. */
const AFFORDANCES_ENVOI = [
  "Envoyer",
  "Envoi",
  "Renvoyer",
  "Exécuter",
  "Exécution",
  "Approuver",
  "Encaisser",
  "Payer",
  "Rappeler",
  "Relancer",
  "mailto:",
  "tel:",
  "window.open",
  "sendBeacon",
];

/** Ce qui rend un module pur **impur** : réseau, minuteur, réveil. Motifs repris de T022. */
const MOTIFS_IMPURS: Array<[nom: string, motif: RegExp]> = [
  ["fetch(", /\bfetch\s*\(/],
  ["minuteur (setInterval/setTimeout)", /\bset(Interval|Timeout)\s*\(/],
  ["mot `cron` dans le code exécutable", /\bcron\b/],
];

/** Ôte les commentaires (bloc puis ligne) : la garde juge le **code exécutable**, pas la prose. */
function horsCommentaires(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/^[\t ]*\/\/.*$/gm, " ");
}

function codeSource(relatif: string): string {
  return horsCommentaires(readFileSync(join(RACINE, relatif), "utf8"));
}

/** Un **appel** (un nom suivi de `(`), pas une mention, et pas un préfixe : `dueState` ne voit pas `dueStateOf`. */
function rappels(source: string, nom: string): number {
  const motif = new RegExp(`\\b${nom.replace(/[ .]/g, "\\$&")}\\s*\\(`, "g");
  return (source.match(motif) ?? []).length;
}

function occurrences(source: string, texte: string): number {
  return source.split(texte).length - 1;
}

function specifiers(source: string): string[] {
  return [...source.matchAll(/from\s+["']([^"']+)["']/g)].map((m) => m[1]);
}

describe("044 T032 — « pas de recalcul client » : les écrans lisent l'état dérivé, ils ne le refont pas", () => {
  it("les trois écrans ne rappellent aucune dérivation, ne lisent pas l'horloge et n'importent que la liste fermée", () => {
    const manquants = ECRANS_044.filter((f) => !existsSync(join(RACINE, f)));
    expect(manquants, JSON.stringify(manquants)).toEqual([]);
    expect(ECRANS_044).toHaveLength(3);

    const recalculs = ECRANS_044.flatMap((f) =>
      DERIVATIONS_INTERDITES.map((nom) => ({ fichier: f, nom, compte: rappels(codeSource(f), nom) })).filter(
        (r) => r.compte > 0,
      ),
    );
    expect(recalculs, JSON.stringify(recalculs)).toEqual([]);

    const horloges = ECRANS_044.flatMap((f) =>
      HORLOGE_INTERDITE.map((nom) => ({ fichier: f, nom, compte: rappels(codeSource(f), nom) })).filter(
        (r) => r.compte > 0,
      ),
    );
    expect(horloges, JSON.stringify(horloges)).toEqual([]);

    const portes = ECRANS_044.flatMap((f) =>
      specifiers(codeSource(f))
        .map((s) => ({ fichier: f, import: s, porte: PORTS_INTERDITES.find(([, m]) => m.test(s))?.[0] ?? "" }))
        .filter((r) => r.porte !== ""),
    );
    expect(portes, JSON.stringify(portes)).toEqual([]);

    const horsListe = [...new Set(ECRANS_044.flatMap((f) => specifiers(codeSource(f))))].filter(
      (s) => !IMPORTS_PERMIS.includes(s),
    );
    expect(horsListe, JSON.stringify(horsListe)).toEqual([]);
    expect(IMPORTS_PERMIS).toHaveLength(12);

    // L'exception est **jugée dans les deux sens**, comme la tolérance d'horloge de T022 : un second
    // recalcul installé à l'écran, ou un `settlementOf` qui disparaîtrait de `Facturation.tsx` (une
    // exception écrite pour rien est un mensonge sur l'état du dépôt), rougissent l'un et l'autre ici.
    const comptes = rappels(codeSource(EXCEPTION_TOTALS.fichier), "settlementOf");
    expect(
      comptes,
      `${EXCEPTION_TOTALS.fichier} rappelle settlementOf ${comptes} fois : la loi 3 de \`erpClient.ts\` ` +
        "(feature 018) lui en accorde **une** — ni plus, ni moins.",
    ).toBe(EXCEPTION_TOTALS.rappels);

    // Démonstration que le **détecteur voit** un rappel quand il y en a (une garde qui ne voit que le
    // vide n'est pas une garde) et ne confond pas un nom avec son préfixe.
    const faux = "const etat = dueStateOf(ligne.dueOn);\nconst dueState = etat;\n// dueStateOf n'est jamais rappelé ici.";
    expect(rappels(horsCommentaires(faux), "dueStateOf")).toBe(1);
    expect(rappels(horsCommentaires(faux), "dueState")).toBe(0);
    expect(rappels(horsCommentaires(faux), "installmentStateOf")).toBe(0);
  });
});

describe("044 T032 — « aucun bouton d'envoi » à l'écran, « aucun `fetch` dans un module pur »", () => {
  it("les trois écrans n'ont aucune affordance d'envoi (surface gelée au compte mesuré) et les six modules purs n'appellent ni réseau ni minuteur", () => {
    const envois = ECRANS_044.flatMap((f) =>
      AFFORDANCES_ENVOI.map((verbe) => ({ fichier: f, verbe, compte: occurrences(codeSource(f), verbe) })).filter(
        (r) => r.compte > 0,
      ),
    );
    expect(envois, JSON.stringify(envois)).toEqual([]);

    // Surface **comptée**, pas espérée — leçon de T031 : un grep de mots sur un rendu mélange l'habillage
    // et les données affichées ; un compte de `<button>` ne se laisse pas abuser par le mot « relance »
    // dans un titre. 1 / 0 / 3 = ce que le source porte ce soir, et ce que les suites de T030/T031
    // rendent : `CrmRelances.tsx:345` « Programmer », `ErpEcheancier` **aucun bouton**,
    // `ServerNotifications` « Réveiller » + « Marquer lu » + « Écarter ».
    const surfaces = ECRANS_044.map((f) => ({
      fichier: f,
      boutons: (codeSource(f).match(/<button/g) ?? []).length,
      formules: (codeSource(f).match(/<form/g) ?? []).length,
    }));
    expect(surfaces).toEqual([
      { fichier: "src/components/apps/CrmRelances.tsx", boutons: 1, formules: 1 },
      { fichier: "src/components/apps/ErpEcheancier.tsx", boutons: 0, formules: 0 },
      { fichier: "src/components/os/ServerNotifications.tsx", boutons: 3, formules: 0 },
    ]);

    // Le seul `type="submit"` des trois écrans est celui de la **pose** d'une relance, pas d'un envoi ; sa
    // phrase rendue (`CrmRelances.tsx:356`) est la preuve visible de l'invariant 4. Un second formulaire,
    // ou un submit ailleurs que sur « Programmer », rougit ici.
    const submits = ECRANS_044.map((f) => occurrences(codeSource(f), 'type="submit"'));
    expect(submits).toEqual([1, 0, 0]);

    // Démonstration que le détecteur mord sur une monture fausse **ressemblante** — et pas sur le même
    // mot écrit dans un commentaire.
    const quiEnvoie = '<button type="submit"><a href="mailto:x@y.z">Envoyer le rappel</a></button>';
    expect(occurrences(quiEnvoie, "mailto:")).toBe(1);
    expect(occurrences(quiEnvoie, "Envoyer")).toBe(1);
    expect((horsCommentaires(quiEnvoie).match(/<button/g) ?? []).length).toBe(1);
    const quiDocumente = "/* Aucun envoi : pas de mailto:, pas de bouton « Envoyer ». */";
    expect(occurrences(horsCommentaires(quiDocumente), "mailto:")).toBe(0);

    // La seconde phrase de la case, dans le même test parce qu'elle juge la **même** absence : les six
    // modules purs de `044` n'appellent ni réseau, ni minuteur, et ne nomment pas un `cron` dans leur
    // code exécutable.
    const manquants = MODULES_PURS.filter((f) => !existsSync(join(RACINE, f)));
    expect(manquants, JSON.stringify(manquants)).toEqual([]);
    expect(MODULES_PURS).toHaveLength(6);

    const releves = MODULES_PURS.flatMap((f) => {
      const code = horsCommentaires(readFileSync(join(RACINE, f), "utf8"));
      return MOTIFS_IMPURS.map(([nom, motif]) => ({
        fichier: f,
        motif: nom,
        compte: (code.match(motif) ?? []).length,
      })).filter((r) => r.compte > 0);
    });
    // T022 tient la garde **complète** (horloge, portes, closure *transitive* par le graphe d'imports).
    // Ce que cette case demande ici — « aucun `fetch` dans un module pur » — est re-mesuré sur l'agrégat,
    // parce que la phrase du plan doit se vérifier là où le plan la dit, pas seulement dans une garde voisine.
    expect(releves, JSON.stringify(releves)).toEqual([]);

    const quiAppelle = 'export async function h() { const r = await fetch("/api/x"); return r; }';
    expect(MOTIFS_IMPURS.filter(([, m]) => m.test(quiAppelle)).map(([n]) => n)).toContain("fetch(");
  });
});
