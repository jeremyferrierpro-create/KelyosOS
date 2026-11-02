/**
 * Feature 003 (LOT 18) — Couche de VUE pure du cockpit pour les missions orchestrées
 * RÉELLES du noyau gouverné (Operator Core). Client-safe : n'importe aucune module
 * serveur, ne lève jamais un succès inventé. Mappe l'état persisté relu du kernel
 * (mission + journal d'étapes LOT 15/16/17) en Markdown honnête.
 *
 * Règle d'honnêteté (contrainte LOT 18 / ADR-0002) : `uncertain`, `timed_out`,
 * `cancelled`, `blocked`, `failed` ne sont JAMAIS présentés comme un succès.
 */
import type {
  OrchMissionState,
  OrchestratedMissionDTO,
  StepJournalEntry,
  StepJournalResult,
  StepJournalState,
} from "./cockpitClient";

const TERMINAL_MISSION: readonly OrchMissionState[] = [
  "succeeded", "partial", "failed", "blocked", "timed_out", "cancelled",
];

/** États de mission qui ne progressent plus (terminaux au sens LOT 17/state-machine). */
export function isTerminalMission(state: OrchMissionState): boolean {
  return TERMINAL_MISSION.includes(state);
}

/**
 * Feature 045 (C-124) — pause humaine par pas : NON terminal (la reprise est possible),
 * mais aucune exécution en cours. Le polling du cockpit s'y arrête pour rendre l'attente
 * honnête au lieu d'un faux « en cours » prolongé ni d'un faux « échoué » sur timeout.
 */
export function isAwaitingApproval(state: OrchMissionState): boolean {
  return state === "awaiting_approval";
}

/** Seul `succeeded` compte comme succès d'étape. `uncertain` n'EST PAS un succès. */
export function isSuccessStep(state: StepJournalState): boolean {
  return state === "succeeded";
}

const MISSION_LABEL: Record<OrchMissionState, string> = {
  pending: "en file",
  running: "en cours",
  cancel_requested: "annulation demandée",
  succeeded: "réussie",
  partial: "partielle",
  failed: "échouée",
  blocked: "bloquée",
  timed_out: "expirée (timeout)",
  cancelled: "annulée",
  // Feature 045 — la pause attend une décision HUMAINE : ni succès, ni échec, ni exécution.
  awaiting_approval: "en attente de ta décision humaine",
};

const STEP_LABEL: Record<StepJournalState, string> = {
  pending: "en attente",
  running: "en cours",
  succeeded: "✓ réussi",
  failed: "✗ échoué",
  blocked: "⊘ bloqué (dépendance)",
  cancelled: "⨯ annulé",
  uncertain: "? incertain (issue non démontrée)",
};

function stepLine(s: StepJournalEntry): string {
  const dur = s.durationMs != null ? ` · ${s.durationMs} ms` : "";
  const err = s.error ? ` · \`${s.error.code}\`` : "";
  return `- [${s.order}] \`${s.stepId}\` (${s.tool}) — **${STEP_LABEL[s.state] ?? s.state}**${dur}${err}`;
}

/**
 * Rendu honnête d'une mission orchestrée réellement exécutée par le noyau gouverné.
 * Le texte ne contient QUE des faits lus du kernel : aucun résumé, aucune sortie,
 * aucune phrase n'est inventée ni substituée à un échec/incertitude.
 */
export function renderOrchestratedReport(
  mission: OrchestratedMissionDTO,
  journal: StepJournalResult | null,
): string {
  const header = "### Exécution gouvernée réelle — noyau Kelyos (orchestré, **non simulé**)";
  const stateLabel = MISSION_LABEL[mission.state] ?? mission.state;
  const lines: string[] = [
    header,
    `- Mission \`${mission.id}\` · objectif : ${mission.goal}`,
    `- État serveur relu (persistance) : **${stateLabel}**`,
    `- Corrélation : \`${mission.correlationId}\``,
  ];

  if (mission.error) {
    lines.push(`- Erreur : \`${mission.error.code}\` — ${mission.error.message}`);
  }

  const steps = journal?.steps ?? [];
  if (steps.length > 0) {
    lines.push("", `Journal d'étapes (${journal?.count ?? steps.length}) :`);
    for (const s of steps) lines.push(stepLine(s));
    const okCount = steps.filter((s) => isSuccessStep(s.state as StepJournalState)).length;
    const uncertain = steps.filter((s) => s.state === "uncertain").length;
    lines.push(
      "",
      `Étapes réussies : ${okCount}/${steps.length}${uncertain ? ` · incertaines : ${uncertain}` : ""}.`,
    );
  } else {
    lines.push("", "_Aucune étape journalisée disponible — résultat non simulé._");
  }

  if (mission.state !== "succeeded") {
    lines.push("", "_Aucune sortie simulée n'est substituée à l'issue réelle._");
  }

  if (mission.state === "awaiting_approval") {
    lines.push(
      "",
      "### En attente de ta décision humaine — aucune exécution en cours",
      "- Le pas à risque n'a **pas** été appelé : aucun effet n'a été produit.",
      "- Approuve ou refuse la demande, puis **reprends** explicitement — rien ne se relance seul.",
    );
  }
  return lines.filter(Boolean).join("\n");
}

/** Statut cockpit `Mission["status"]` aligné sur l'état de mission RÉEL (pas de fabriqué). */
export function orchestratedMissionStatus(state: OrchMissionState): "done" | "failed" | "running" {
  switch (state) {
    case "succeeded":
      return "done";
    case "failed":
    case "cancelled":
    case "blocked":
    case "timed_out":
    case "partial":
      return "failed";
    case "awaiting_approval":
      // Feature 045 — non terminal, la mission attend une main humaine. Le statut cockpit
      // grossier ne sait pas dire « en attente » : l'honnêteté est rendue par le RAPPORT
      // (section explicite ci-dessus), le drapeau `awaitingApproval` et le panneau C9 —
      // jamais par un faux « échoué ». Patron identique au chemin mono (#055, T020).
      return "running";
    default:
      return "running";
  }
}
