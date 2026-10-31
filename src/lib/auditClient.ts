/**
 * KelyOS — Feature 009 (#24) · Client frontend de la vue d'audit (navigateur, sans privilège).
 *
 * Point d'entrée de la vue « Audit de mission ». Consomme le contrat GOUVERNÉ RÉEL :
 *   GET /api/cockpit/missions/:id/audit → { audit: AuditTrailView } (lecture seule).
 *
 * Règles :
 *   - same-origin fetch SANS header Authorization : la session démo HttpOnly transite
 *     uniquement par le cookie (comme les autres vues cockpit) ; aucune credential ne
 *     transite dans le code ;
 *   - la vue est INFORMATIVE et en LECTURE SEULE : aucun bouton de mutation, aucun
 *     ré-échantillonnage d'exécution, aucun contournement du kernel ;
 *   - le contenu est déjà ASSAINI côté serveur (`audit.ts` : ni `args_hash`, ni
 *     identifiants internes #09, ni `result` d'outil). Le client ne fait que projeter.
 *
 * `parseAuditResponse` est une fonction PURE exportée (testable en node, sans réseau).
 */

export type AuditIssueCode =
  | "gap"
  | "illegal_transition"
  | "state_divergence"
  | "missing_correlation"
  | "empty_journal";

export interface AuditEntryView {
  seq: number;
  at: string;
  type: string;
  fromState: string | null;
  toState: string;
  correlationId: string;
  origin: "lifecycle";
}

export interface AuditIssueView {
  code: AuditIssueCode;
  seq?: number;
  detail: string;
}

export interface AuditApprovalView {
  tool: string;
  risk: string;
  status: string;
  requestedAt: string;
  decidedAt: string | null;
}

export interface AuditTerminalView {
  state: string;
  code?: string;
  message?: string;
}

export interface AuditTrailView {
  missionId: string;
  correlationId: string;
  entries: AuditEntryView[];
  approvals: AuditApprovalView[];
  terminal: AuditTerminalView;
  verdict: { consistent: boolean; issues: AuditIssueView[] };
  attestationHash: string;
}

/** Erreur de lecture d'audit, message non sensible, prête pour l'UI. */
export class AuditError extends Error {
  readonly status: number;
  constructor(message: string, status = 0) {
    super(message);
    this.name = "AuditError";
    this.status = status;
  }
}

const VALID_ISSUE: ReadonlySet<string> = new Set<AuditIssueCode>([
  "gap",
  "illegal_transition",
  "state_divergence",
  "missing_correlation",
  "empty_journal",
]);

/**
 * Projection SÛRE d'une réponse enveloppe du noyau. Rejette toute forme inattendue
 * (aucune valeur inventée) ; les codes d'issue hors enum sont normalisés à `gap`
 * (défense en profondeur : on ne rend jamais un code non contractuel).
 */
export function parseAuditResponse(json: unknown): AuditTrailView {
  const env = json as { ok?: boolean; data?: { audit?: unknown } };
  if (!env || env.ok !== true || !env.data || typeof env.data.audit !== "object" || env.data.audit === null) {
    throw new AuditError("Réponse d'audit inattendue.");
  }
  const a = env.data.audit as Record<string, unknown>;
  const asArray = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

  const entries: AuditEntryView[] = asArray(a.entries).map((raw) => {
    const e = raw as Record<string, unknown>;
    return {
      seq: Number(e.seq) || 0,
      at: String(e.at ?? ""),
      type: String(e.type ?? ""),
      fromState: e.fromState == null ? null : String(e.fromState),
      toState: String(e.toState ?? ""),
      correlationId: String(e.correlationId ?? ""),
      origin: "lifecycle",
    };
  });

  const issues: AuditIssueView[] = asArray((a.verdict as Record<string, unknown> | undefined)?.issues).map((raw) => {
    const i = raw as Record<string, unknown>;
    const code = VALID_ISSUE.has(String(i.code)) ? (String(i.code) as AuditIssueCode) : "gap";
    return {
      code,
      ...(typeof i.seq === "number" ? { seq: i.seq } : {}),
      detail: String(i.detail ?? ""),
    };
  });

  const approvals: AuditApprovalView[] = asArray(a.approvals).map((raw) => {
    const p = raw as Record<string, unknown>;
    return {
      tool: String(p.tool ?? ""),
      risk: String(p.risk ?? ""),
      status: String(p.status ?? ""),
      requestedAt: String(p.requestedAt ?? ""),
      decidedAt: p.decidedAt == null ? null : String(p.decidedAt),
    };
  });

  const term = (a.terminal as Record<string, unknown> | undefined) ?? {};
  const terminal: AuditTerminalView = {
    state: String(term.state ?? ""),
    ...(term.code != null ? { code: String(term.code) } : {}),
    ...(term.message != null ? { message: String(term.message) } : {}),
  };

  return {
    missionId: String(a.missionId ?? ""),
    correlationId: String(a.correlationId ?? ""),
    entries,
    approvals,
    terminal,
    verdict: { consistent: (a.verdict as { consistent?: boolean })?.consistent === true, issues },
    attestationHash: String(a.attestationHash ?? ""),
  };
}

/** Lit la trace d'audit vérifiée d'une mission (gouvernée, tenant-isolée, lecture seule). */
export async function fetchMissionAudit(missionId: string): Promise<AuditTrailView> {
  let res: Response;
  try {
    res = await fetch(`/api/cockpit/missions/${encodeURIComponent(missionId)}/audit`, { credentials: "same-origin" });
  } catch {
    throw new AuditError("Le service d'audit est injoignable.");
  }
  if (!res.ok) {
    throw new AuditError(`Le service d'audit a refusé la requête (HTTP ${res.status}).`, res.status);
  }
  let json: unknown;
  try {
    json = await res.json();
  } catch {
    throw new AuditError("Réponse d'audit illisible.");
  }
  return parseAuditResponse(json);
}
