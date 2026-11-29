/**
 * KelyOS — proactivité gouvernée (specs/071, FR-007).
 *
 * Module PUR : évalue un instantané de faits et décide si Kelyos peut
 * prendre la parole. Bornes strictes :
 *   - liste d'événements FERMÉE — rien d'autre ne déclenche jamais ;
 *   - budget N=3 interruptions / heure glissante — au-delà, silence ;
 *   - `null` est le résultat normal : pas d'événement, pas de bavardage ;
 *   - chaque décision est journalisée par l'appelant (tour `utterance`
 *     avec intent `proactive.<event>`).
 *
 * Le texte parlé n'est PAS inventé ici : `spoken` est produit par un
 * gabarit borné — la route qui l'énonce peut le reformuler via le
 * cerveau, mais l'événement et sa sévérité restent ceux évalués.
 */

export type ProactiveEventKind = "approval_stale" | "routine_failed" | "agenda_soon";
export type ProactiveSeverity = "high" | "normal";

export interface ProactiveEvent {
  event: ProactiveEventKind;
  severity: ProactiveSeverity;
}

/** Instantané de faits — collecté par l'appelant depuis les routes
 *  gouvernées existantes (approbations, routines, agenda). */
export interface ProactiveSnapshot {
  /** Approbations #09 en attente depuis plus de `approvalStaleMinutes`. */
  staleApprovals: number;
  /** Âge max d'une approbation pendante, en minutes. */
  oldestApprovalMinutes: number;
  /** Routines en échec depuis le dernier run. */
  failedRoutines: number;
  /** Événements agenda dans les `agendaSoonMinutes` prochaines. */
  agendaInMinutes: number | null;
}

export interface ProactiveBudget {
  /** Début de la fenêtre glissante (epoch ms). */
  windowStart: number;
  /** Interruptions proactives déjà prononcées dans la fenêtre. */
  spokenThisHour: number;
}

/** Seuils déclarés — v1 constantes documentées (spec § Hors périmètre). */
export const PROACTIVE_LIMITS = {
  maxPerHour: 3,
  approvalStaleMinutes: 120,   // approbation pendante > 2 h
  agendaSoonMinutes: 30,       // RDV < 30 min
  windowMs: 60 * 60 * 1000,
} as const;

const EVENT_ORDER: readonly ProactiveEventKind[] = [
  "approval_stale",
  "agenda_soon",
  "routine_failed",
];

function spokenFor(e: ProactiveEvent, s: ProactiveSnapshot): string {
  switch (e.event) {
    case "approval_stale":
      return `Vous avez ${s.staleApprovals} action${s.staleApprovals > 1 ? "s" : ""} en attente de validation depuis plus de deux heures — voulez-vous les examiner ?`;
    case "agenda_soon":
      return `Attention : un événement agenda arrive dans ${Math.max(1, Math.round(s.agendaInMinutes ?? 0))} minutes.`;
    case "routine_failed":
      return `Une routine automatisée a échoué — ${s.failedRoutines} échec${s.failedRoutines > 1 ? "s" : ""} à vérifier.`;
  }
}

/**
 * Décide la prochaine interruption proactive. Retourne `null` dans tous
 * les cas non déclenchés — jamais d'exception, jamais d'invention.
 */
export function evaluateProactivity(
  snapshot: ProactiveSnapshot,
  budget: ProactiveBudget,
  now: number = Date.now(),
): { event: ProactiveEvent; spoken: string } | null {
  // Fenêtre glissante : si l'epoch du budget est vieille de plus d'une
  // heure, le compteur repart à zéro (l'appelant fournit les deux).
  const inWindow = now - budget.windowStart < PROACTIVE_LIMITS.windowMs;
  const spoken = inWindow ? budget.spokenThisHour : 0;
  if (spoken >= PROACTIVE_LIMITS.maxPerHour) return null;

  // Collecte des événements déclenchés, dans l'ordre de priorité.
  const triggered: ProactiveEvent[] = [];
  if (snapshot.staleApprovals > 0 && snapshot.oldestApprovalMinutes >= PROACTIVE_LIMITS.approvalStaleMinutes) {
    triggered.push({ event: "approval_stale", severity: "high" });
  }
  if (snapshot.agendaInMinutes !== null && snapshot.agendaInMinutes <= PROACTIVE_LIMITS.agendaSoonMinutes && snapshot.agendaInMinutes >= 0) {
    triggered.push({ event: "agenda_soon", severity: "normal" });
  }
  if (snapshot.failedRoutines > 0) {
    triggered.push({ event: "routine_failed", severity: "normal" });
  }
  if (triggered.length === 0) return null;

  triggered.sort((a, b) => EVENT_ORDER.indexOf(a.event) - EVENT_ORDER.indexOf(b.event));
  const event = triggered[0];
  return { event, spoken: spokenFor(event, snapshot) };
}
