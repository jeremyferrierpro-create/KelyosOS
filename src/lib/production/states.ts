/**
 * Feature 019 — cycle de vie d'un livrable (module PUR, sans I/O).
 *
 * FR-005 : la transition est décidée par une **fonction pure** appliquée à la valeur
 * RÉELLEMENT en base, jamais à ce que le client prétend. Le dépôt lit l'état courant,
 * appelle `canTransitionDeliverable`, puis écrit — et une transition refusée répond `409`,
 * pas `400` : la requête est bien formée, c'est l'état du livrable qui s'y oppose.
 *
 * LA MATRICE EST DUO : elle est écrite ici **et** en base (`prd_deliverables_state_chk`,
 * migration 0019). Si le code autorisait un état que la base ignore, l'écriture échouerait
 * en `23514` ; si la base autorisait ce que le code refuse, on aurait une porte dérobée. La
 * liste est comparée par test (`production-pure.test.ts`) et la base réelle est relue en
 * preuve live (`apply-0019.mjs` affiche `ÉTATS base=[…] code=[…]`).
 *
 * DIFFÉRENCE AVEC L'ERP, et elle est volontaire : ici, **aucun état n'est terminal**. Un
 * livrable `terminé` peut reprendre (`done → doing`), parce que l'avancement est DÉRIVÉ des
 * états (FR-004) : interdire la reprise reviendrait à figer un pourcentage qui mentirait
 * dès le lendemain (US2.3 — « il redescend »). Un devis accepté est une pièce comptable ;
 * un livrable terminé est une intention, pas une écriture.
 *
 * `bloqué` s'atteint DEPUIS tout état qui travaille (`todo`, `doing`) et se quitte vers le
 * travail ou vers la file : bloquer n'est pas terminer, et débloquer ne signifie pas que le
 * travail a avancé.
 */
export const DELIVERABLE_STATES = ["todo", "doing", "done", "blocked"] as const;
export type DeliverableState = (typeof DELIVERABLE_STATES)[number];

export const DELIVERABLE_STATE_LABELS: Record<DeliverableState, string> = {
  todo: "À faire",
  doing: "En cours",
  done: "Terminé",
  blocked: "Bloqué",
};

/**
 * Graphe des transitions autorisées, par état de départ. Une destination absente de la liste
 * est REFUSÉE — la spec nomme le cycle, elle n'ouvre pas une voie implicite.
 */
const TRANSITIONS: Readonly<Record<DeliverableState, readonly DeliverableState[]>> = {
  todo: ["doing", "blocked"],
  doing: ["done", "blocked", "todo"],
  done: ["doing"],
  blocked: ["doing", "todo"],
};

export type TransitionCheck = { ok: true } | { ok: false; reason: string };

export function isDeliverableState(value: unknown): value is DeliverableState {
  return typeof value === "string" && (DELIVERABLE_STATES as readonly string[]).includes(value);
}

export function deliverableStateLabel(state: string): string {
  return (DELIVERABLE_STATE_LABELS as Record<string, string>)[state] ?? state;
}

/** Les destinations possibles depuis un état. Tableau vide = état sans issue (il n'y en a pas). */
export function allowedTransitions(from: string): DeliverableState[] {
  if (!isDeliverableState(from)) return [];
  return [...TRANSITIONS[from]];
}

/**
 * La règle complète. Elle ne juge ni l'échéance ni le temps : un livrable en retard reste
 * `doing`, et l'avancement ne se demande pas ici (`progress.ts`).
 */
export function canTransitionDeliverable(input: { from: string; to: string }): TransitionCheck {
  if (!isDeliverableState(input.from)) {
    return { ok: false, reason: `État actuel inconnu du système : « ${input.from} ».` };
  }
  if (!isDeliverableState(input.to)) {
    return { ok: false, reason: `État demandé inconnu du système : « ${input.to} ».` };
  }
  if (input.from === input.to) {
    return { ok: false, reason: `Le livrable est déjà « ${deliverableStateLabel(input.from)} ».` };
  }

  const targets = allowedTransitions(input.from);
  if (targets.length === 0) {
    return { ok: false, reason: `Un livrable « ${deliverableStateLabel(input.from)} » est dans un état terminal.` };
  }
  if (!targets.includes(input.to)) {
    return {
      ok: false,
      reason:
        `Transition interdite : « ${deliverableStateLabel(input.from)} » → « ${deliverableStateLabel(input.to)} ». ` +
        `Les états joignables sont : ${targets.map(deliverableStateLabel).join(", ")}.`,
    };
  }
  return { ok: true };
}

/** Un livrable compte-t-il comme avancé ? Seuls `doing` et `done` portent du travail. */
export function isWorkStarted(state: string): boolean {
  return state === "doing" || state === "done";
}

/** L'état initial de TOUTE création : le cycle se parcourt, il ne se déclare pas (FR-004). */
export const INITIAL_DELIVERABLE_STATE: DeliverableState = "todo";
