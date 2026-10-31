/**
 * Kelyos — rendu du journal persisté d'une mission (module **PUR**, aucune I/O).
 *
 * Feature 020 (P055) · FR-003, FR-006, FR-014.
 *
 * Le journal affiché par le shell est celui **relu de la route gouvernée**
 * (`kernel_mission_events`, append-only, PROVEN-LIVE en #24) : ce module le **met en lignes**.
 * Il n'en invente aucun événement, n'en supprime aucun, et ne reconstitue pas une chaîne depuis
 * l'état courant.
 *
 * **Ordre** : chronologique croissant, déterminé sur les horodatages LUS. La preuve live
 * feature 020 (T-B) a mesuré que le magasin sert le journal **du plus récent au plus ancien**
 * (`desc(at)`) — rendre « l'ordre servi » dans un shell inverserait donc le récit d'une
 * exécution. Le tri est stable : à horodatage égal, l'ordre servi est conservé, et un
 * horodatage illisible est repoussé en fin de journal plutôt que réinventé.
 *
 * Un type d'événement que le libellé ne connaît pas est rendu **avec son type brut**
 * et la mention « libellé inconnu » : une amputation silencieuse du journal est
 * exactement le défaut mesuré T005 côté contrat.
 */

export interface JournalEventLike {
  readonly type: string;
  readonly at: string;
  readonly fromState: string | null;
  readonly toState: string;
}

export interface JournalSourceLike {
  missionId: string;
  correlationId: string;
  /** État terminal lu, pour la ligne de pied. */
  state: string;
  createdAt: string;
  finishedAt: string | null;
}

/** Libellés français — couvrent TOUT le vocabulaire serveur (parité verrouillée par test). */
export const EVENT_LABELS: Readonly<Record<string, string>> = {
  created: "mission créée",
  started: "exécution démarrée",
  approval_required: "en attente de ta décision",
  approved: "approuvée par décision humaine",
  denied: "refusée par décision humaine",
  completed: "terminée",
  failed: "échouée",
  cancelled: "annulée",
};

/** Deux chiffres, séparateur français de l'horloge 24 h. */
function pad(n: number): string {
  return n < 10 ? `0${n}` : String(n);
}

/** Heure locale de l'horodatage serveur (`at` ISO) ; `--:--:--` si l'horodatage est illisible. */
export function formatClock(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "--:--:--";
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

/**
 * Durée mesurée entre deux horodatages **lus** (ms), ou null si l'un manque ou est
 * illisible. Aucune durée n'est devinée ni arrondie vers le haut.
 */
export function measuredDurationMs(startIso: string | null, endIso: string | null): number | null {
  if (!startIso || !endIso) return null;
  const a = new Date(startIso).getTime();
  const b = new Date(endIso).getTime();
  if (Number.isNaN(a) || Number.isNaN(b)) return null;
  return Math.max(0, b - a);
}

/**
 * Ordre chronologique croissant sur `at`, **stable** (index de service en départage),
 * horodatages illisibles en fin. C'est la règle mesurée, pas une préférence de rendu.
 */
function chronological(events: readonly JournalEventLike[]): JournalEventLike[] {
  return events
    .map((e, i) => ({ e, i }))
    .sort((a, b) => {
      const ta = Number.isNaN(Date.parse(a.e.at)) ? Number.POSITIVE_INFINITY : Date.parse(a.e.at);
      const tb = Number.isNaN(Date.parse(b.e.at)) ? Number.POSITIVE_INFINITY : Date.parse(b.e.at);
      return ta - tb || a.i - b.i;
    })
    .map((x) => x.e);
}

/**
 * Lignes de journal prêtes à imprimer. `events` est pris tel que servi puis **ordonné par
 * horodatage** (le magasin sert du plus récent au plus ancien — mesuré feature 020).
 */
export function renderJournal(source: JournalSourceLike, events: readonly JournalEventLike[]): string[] {
  const head = [
    `journal · mission ${source.missionId}`,
    `corrélation ${source.correlationId} · état lu : ${source.state}`,
  ];
  if (events.length === 0) {
    return [...head, "  (aucun événement persisté relu — le journal n'est pas reconstitué)"];
  }
  const rows = chronological(events).map((e) => {
    const label = EVENT_LABELS[e.type] ?? `libellé inconnu : ${e.type}`;
    const transition = e.fromState ? `${e.fromState} → ${e.toState}` : `→ ${e.toState}`;
    return `  ${formatClock(e.at)}  ${label}  (${transition})`;
  });
  const duration = measuredDurationMs(source.createdAt, source.finishedAt);
  const foot = [`  durée mesurée : ${duration === null ? "non bornée (mission non terminée)" : `${duration} ms`}`];
  return [...head, ...rows, ...foot];
}

/** Le journal contient-il une demande d'approbation (surface humaine à proposer) ? */
export function journalAwaitsDecision(events: readonly JournalEventLike[]): boolean {
  return events.some((e) => e.type === "approval_required");
}
