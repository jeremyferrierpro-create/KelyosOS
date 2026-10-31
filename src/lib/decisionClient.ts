/**
 * KelyOS — Feature 010 (#02) · Client frontend de l'explication de décision (navigateur).
 *
 * Consomme le contrat GOUVERNÉ RÉEL, STRICTEMENT en lecture :
 *   POST /api/cockpit/decision/explain → { decision: DecisionTraceView }.
 *
 * Règles (défense en profondeur, aucune valeur inventée) :
 *   - same-origin fetch SANS header Authorization : la session démo HttpOnly ne transite
 *     que par le cookie ; aucune credential dans le code ;
 *   - vue INFORMATIVE, lecture seule : aucune mutation, aucune exécution, aucun contournement ;
 *   - le contenu est déjà ASSAINI côté serveur (`decision.ts` : ni `args`, ni empreinte
 *     d'arguments, ni identifiants internes #09). Le client ne projette que les champs du
 *     contrat et normalise HORS enum de façon FAIL-FERMÉE : un `outcome` inconnu ne peut
 *     JAMAIS s'afficher `allowed` (retombée `denied`) ; un `status` inconnu → `n/a`.
 *
 * `parseDecisionResponse` est une fonction PURE exportée (testable en node, sans réseau).
 */

export type DecisionOutcomeView = "allowed" | "denied" | "blocked_awaiting_approval";
export type FactorCodeView = "engine_resolution" | "scope" | "risk_tier" | "approval";
export type FactorStatusView = "pass" | "fail" | "n/a";

export interface DecisionFactorView {
  code: FactorCodeView;
  status: FactorStatusView;
  reason: string;
  scopesMissing?: string[];
}

export interface DecisionTraceView {
  tool: string;
  correlationId: string;
  missionId?: string;
  outcome: DecisionOutcomeView;
  factors: DecisionFactorView[];
  traceHash: string;
}

/** Erreur d'explication de décision, message non sensible, prête pour l'UI. */
export class DecisionError extends Error {
  readonly status: number;
  constructor(message: string, status = 0) {
    super(message);
    this.name = "DecisionError";
    this.status = status;
  }
}

const VALID_OUTCOME: ReadonlySet<string> = new Set<DecisionOutcomeView>([
  "allowed",
  "denied",
  "blocked_awaiting_approval",
]);
const VALID_CODE: ReadonlySet<string> = new Set<FactorCodeView>([
  "engine_resolution",
  "scope",
  "risk_tier",
  "approval",
]);
const VALID_STATUS: ReadonlySet<string> = new Set<FactorStatusView>(["pass", "fail", "n/a"]);
/** Ordre canonique d'affichage (re-stabilisé côté client, indépendamment du serveur). */
const CODE_ORDER: FactorCodeView[] = ["engine_resolution", "scope", "risk_tier", "approval"];

/**
 * Projection SÛRE d'une réponse enveloppe du noyau. Rejette toute forme inattendue ;
 * normalise les énums HORS liste de façon fail-fermée ; ne réintroduit jamais `args`/
 * empreinte (seuls les champs du contrat de vue sont relus).
 */
export function parseDecisionResponse(json: unknown): DecisionTraceView {
  const env = json as { ok?: boolean; data?: { decision?: unknown } };
  if (!env || env.ok !== true || !env.data || typeof env.data.decision !== "object" || env.data.decision === null) {
    throw new DecisionError("Réponse d'explication inattendue.");
  }
  const d = env.data.decision as Record<string, unknown>;

  // Fail-fermée : tout `outcome` non contractuel retombe sur `denied` (jamais un faux `allowed`).
  const rawOutcome = String(d.outcome ?? "");
  const outcome: DecisionOutcomeView = VALID_OUTCOME.has(rawOutcome) ? (rawOutcome as DecisionOutcomeView) : "denied";

  const rawFactors = Array.isArray(d.factors) ? d.factors : [];
  const seen = new Map<FactorCodeView, DecisionFactorView>();
  for (const raw of rawFactors) {
    const f = raw as Record<string, unknown>;
    const code = String(f.code ?? "");
    if (!VALID_CODE.has(code)) continue; // code moteur inconnu → ignoré (jamais rendu)
    const c = code as FactorCodeView;
    const status = VALID_STATUS.has(String(f.status)) ? (String(f.status) as FactorStatusView) : "n/a";
    const detail = (f.detail as Record<string, unknown> | undefined) ?? undefined;
    const scopesMissing = Array.isArray(detail?.scopesMissing)
      ? (detail!.scopesMissing as unknown[]).map((x) => String(x))
      : undefined;
    seen.set(c, {
      code: c,
      status,
      reason: String(f.reason ?? ""),
      ...(scopesMissing ? { scopesMissing } : {}),
    });
  }
  // Réordonne dans l'ordre canonique et n'émet que les facteurs connus.
  const factors = CODE_ORDER.map((c) => seen.get(c)).filter((f): f is DecisionFactorView => f !== undefined);

  const missionId = d.missionId == null ? undefined : String(d.missionId);
  return {
    tool: String(d.tool ?? ""),
    correlationId: String(d.correlationId ?? ""),
    ...(missionId ? { missionId } : {}),
    outcome,
    factors,
    traceHash: String(d.traceHash ?? ""),
  };
}

export interface ExplainInput {
  tool: string;
  missionId?: string;
  /** Facultatif : sert uniquement à reproduire l'empreinte #09 côté serveur ; jamais affiché. */
  args?: unknown;
}

/** Demande l'explication d'admission d'un outil (gouverné, tenant-isolé, lecture seule). */
export async function fetchDecisionExplain(input: ExplainInput): Promise<DecisionTraceView> {
  const body: Record<string, unknown> = { tool: input.tool };
  if (input.missionId) body.missionId = input.missionId;
  if (input.args !== undefined) body.args = input.args;

  let res: Response;
  try {
    res = await fetch("/api/cockpit/decision/explain", {
      method: "POST",
      credentials: "same-origin",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
  } catch {
    throw new DecisionError("Le service d'explication est injoignable.");
  }
  if (!res.ok) {
    throw new DecisionError(`Le service d'explication a refusé la requête (HTTP ${res.status}).`, res.status);
  }
  let json: unknown;
  try {
    json = await res.json();
  } catch {
    throw new DecisionError("Réponse d'explication illisible.");
  }
  return parseDecisionResponse(json);
}
