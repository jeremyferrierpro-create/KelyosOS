/**
 * Feature 044 (C-123 / P068) **T031** — le centre de notifications rend les deux signaux neufs,
 * et **rien d'autre** que ses deux gestes humains.
 *
 * La case exige deux choses, et la seconde est la plus difficile à prouver : « les deux nouveaux
 * kinds de signaux s'affichent, **sans** bouton d'exécution ni de relance (la ligne `:26` du fichier
 * reste vraie) ». Une phrase de docblock qui dit « aucun bouton » ne vaut rien tant qu'un rendu ne
 * le mesure pas — d'où ce fichier, sur le patron `C-122` (`renderToString`, pas de navigateur).
 *
 * Le jugé est la **sortie fermée** de `KIND_LABELS` : les treize `kind` de `limits.ts` traversent
 * `AlertRow`, et le compte de boutons est **compté**, pas espéré. Un `kind` sans libellé rendrait la
 * chaîne `undefined` dans l'`aria-label` — le test le voit. Un bouton de plus, et le compte bouge.
 *
 * ROUGE **JOUÉE**, et son motif vaut la peine d'être écrit (`log/v7-t031-rendu-rouge.log`) : le grep
 * de mots a rougi sur… **le titre de ma propre fixture** (« devis à relancer »). Le panneau, lui,
 * était propre. Deux conséquences, toutes deux appliquées ici : la fixture est rendue neutre, et la
 * garde qui MORD vraiment est l'**extraction des étiquettes de boutons** — un grep de mots sur un
 * rendu mêle la chrome de l'écran et les données qu'il affiche, et ne distingue donc pas un bouton
 * d'exécution d'une phrase d'affaire. C'est la leçon de `C-122` reprise sur son objet.
 *
 * Ce que ce fichier ne prouve **pas**, et c'est dit : `renderToString` ne joue pas les effets, donc
 * la ligne « Relance à faire » n'est **pas** encore produite en base — `0032` § 5 n'est pas appliqué
 * (acte **D-1**, case **T010**) et la borne de base reste à onze valeurs : un scan live refuserait
 * `23514` une telle ligne. C'est le **rendu** qui est prouvé ici, la **production** du signal se joue
 * en T033/T034 après l'acte.
 */
import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { AlertRow } from "./ServerNotifications";
import { NOTIFICATION_KINDS, type NotificationKind } from "@/lib/notifications/limits";
import type { GovernedNotification } from "@/lib/notificationClient";

const ID = "77777777-7777-4777-8777-777777777777";

function alerte(sur: Partial<GovernedNotification> = {}): GovernedNotification {
  return {
    id: ID,
    kind: "followup_due",
    severity: "warning",
    entityKind: "followup",
    entityId: ID,
    projectId: null,
    title: "À traiter : devis FAC-2026-0001",
    body: "Une relance est attendue sur cette affaire.",
    asOf: "2026-11-04",
    createdAt: "2026-11-04T08:00:00.000Z",
    readAt: null,
    dismissedAt: null,
    state: "unread",
    stateMatch: true,
    ...sur,
  };
}

/** `renderToString` intercale `<!-- -->` et échappe l'apostrophe : on lit le texte, pas son enveloppe. */
const rendu = (alert: GovernedNotification) =>
  renderToString(createElement(AlertRow, { alert, busy: false, onGesture: () => {} }))
    .replace(/<!-- -->/g, "")
    .replace(/&#x27;/g, "'");

describe("T031 — les deux signaux de la feature 044 s'affichent", () => {
  it("dit « Relance à faire » et « Échéance à rappeler », avec leur objet et leur jour lus", () => {
    expect(NOTIFICATION_KINDS).toHaveLength(13);
    expect(NOTIFICATION_KINDS).toContain("followup_due");
    expect(NOTIFICATION_KINDS).toContain("installment_due");

    const relance = rendu(alerte());
    expect(relance).toContain("Relance à faire");
    expect(relance).toContain("followup");
    expect(relance).toContain("jugé le 2026-11-04");
    expect(relance).toContain("à traiter");

    const echeance = rendu(
      alerte({ kind: "installment_due", entityKind: "installment", title: "Échéance à rappeler : FAC-2026-0001" }),
    );
    expect(echeance).toContain("Échéance à rappeler");
    expect(echeance).toContain("installment");
  });

  it("les treize kinds de la liste fermée ont un libellé — aucun ne rend `undefined`", () => {
    const renduDeTous = NOTIFICATION_KINDS.map((k: NotificationKind) => rendu(alerte({ kind: k })));
    for (const html of renduDeTous) {
      expect(html).not.toMatch(/undefined/);
    }
    // Le libellé rendu n'est pas une reformulation d'écran : le corps est LU de la ligne source.
    expect(renduDeTous[0]).toContain("Une relance est attendue sur cette affaire.");
  });
});

describe("T031 — et la ligne `:26` du panneau reste vraie", () => {
  it("ne rend QUE deux gestes, sur les treize kinds : « Marquer lu » et « Écarter »", () => {
    const tout = NOTIFICATION_KINDS.map((k) => rendu(alerte({ kind: k }))).join("\n");

    // LA GARDE STRUCTURELLE : on **extrait** l'étiquette de chaque bouton et on la compare à la liste
    // close. Un bouton d'exécution, de relance ou d'approbation de plus changerait le compte ET le jeu.
    const etiquettes = [...tout.matchAll(/<button[^>]*>([^<]*)<\/button>/g)].map((m) => m[1]);
    expect(etiquettes).toHaveLength(13 * 2);
    // L'ordre est celui du tri par unité de code (É = U+00C9 après M), pas un goût : le jeu d'abord,
    // l'ordre ensuite — les deux sont écrits, aucun n'est laissé à l'interprétation du runtime.
    expect([...new Set(etiquettes)].sort()).toEqual(["Marquer lu", "Écarter"]);

    // COMPTÉ, pas espéré : une ligne en `unread` rend exactement deux boutons, treize en rendent
    // vingt-six.
    expect((tout.match(/<button/g) ?? []).length).toBe(13 * 2);
    expect((tout.match(/Marquer lu/g) ?? []).length).toBe(13);
    expect((tout.match(/Écarter/g) ?? []).length).toBe(13);

    // Et les mots qu'un geste d'exécution porterait n'apparaissent NULLE PART du rendu — ni dans un
    // libellé, ni dans un `title`, ni dans une `href`.
    expect(tout).not.toMatch(/Exécuter|Exécution|Relancer|Renvoyer|Envoyer|Approuver|Démarrer|Programmer|mailto:/i);
  });

  it("un état clos ne rend plus le geste de lecture, et jamais un geste d'action", () => {
    const lue = rendu(alerte({ state: "read", readAt: "2026-11-04T09:00:00.000Z" }));
    expect(lue).toContain("lue");
    expect(lue).not.toContain("Marquer lu");
    expect((lue.match(/<button/g) ?? []).length).toBe(1);

    const ecartee = rendu(alerte({ state: "dismissed", dismissedAt: "2026-11-04T09:00:00.000Z" }));
    expect(ecartee).toContain("écartée");
    // Zéro : « écarter » est un geste sur L'ALERTE, pas une action sur l'objet — la ligne close n'a
    // donc plus aucune prise, et c'est précisément ce qui prouve qu'aucune action n'a été glissée là.
    expect((ecartee.match(/<button/g) ?? []).length).toBe(0);
  });
});
