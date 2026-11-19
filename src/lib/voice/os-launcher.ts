/**
 * KelyOS — lanceurs dock des applications externes (specs/065 FR-006).
 *
 * Client navigateur PUR (fetch same-origin, cookies — aucun jeton
 * manipulé). Rejoue EXACTEMENT la chaîne gouvernée de la voix :
 *   POST /api/voice/proposals  → mission kernel + approbation #09 pending
 *   POST …/decision            → décision humaine approve|deny (CAS)
 *   POST /api/os/execute       → sidecar OS (portées + deny-list re-jugées)
 * Jamais de lancement direct : un clic dock sans consentement n'existe pas.
 */

export interface OsLaunchProposal {
  missionId: string;
  approvalId: string;
  intent: string;
  summary: string;
  params: Record<string, string>;
  expiresAt: string;
}

export type OsLaunchResult =
  | { ok: true; detail: string }
  | { ok: false; reason: string };

interface Envelope {
  ok?: boolean;
  data?: { proposal?: OsLaunchProposal };
  error?: { message?: string };
}

async function errorMessage(res: Response): Promise<string> {
  const body = (await res.json().catch(() => null)) as Envelope | null;
  return body?.error?.message ?? `HTTP ${res.status}`;
}

/** Étape 1 — proposition #09 `os.app.open` (idempotente par empreinte). */
export async function proposeOsAppOpen(app: string): Promise<OsLaunchResult & { proposal?: OsLaunchProposal }> {
  try {
    const res = await fetch("/api/voice/proposals", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ intent: "os.app.open", params: { app } }),
    });
    if (!res.ok) return { ok: false, reason: await errorMessage(res) };
    const env = (await res.json()) as Envelope;
    const p = env?.data?.proposal;
    if (!p?.missionId || !p?.approvalId) return { ok: false, reason: "réponse kernel sans proposition" };
    return { ok: true, detail: p.summary, proposal: p };
  } catch {
    return { ok: false, reason: "kernel injoignable" };
  }
}

/** Étape 2 — décision humaine sur l'approbation #09 (approve|deny). */
export async function decideOsLaunch(
  missionId: string,
  approvalId: string,
  decision: "approve" | "deny",
): Promise<OsLaunchResult> {
  try {
    const res = await fetch(`/api/missions/${missionId}/approvals/${approvalId}/decision`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ decision }),
    });
    if (!res.ok) return { ok: false, reason: await errorMessage(res) };
    return { ok: true, detail: decision === "approve" ? "approuvé" : "refusé" };
  } catch {
    return { ok: false, reason: "kernel injoignable" };
  }
}

/** Étape 3 — exécution réelle via l'agent OS borné (post-approbation). */
export async function executeOsLaunch(
  proposal: OsLaunchProposal,
  sessionRef: string,
): Promise<OsLaunchResult> {
  try {
    const res = await fetch("/api/os/execute", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        intent: proposal.intent,
        params: proposal.params,
        approvalId: proposal.approvalId,
        sessionRef,
      }),
    });
    const body = (await res.json().catch(() => null)) as {
      ok?: boolean;
      result?: Record<string, unknown>;
      error?: { message?: string };
    } | null;
    if (!res.ok || !body?.ok) {
      return { ok: false, reason: body?.error?.message ?? `HTTP ${res.status}` };
    }
    const r = body.result ?? {};
    const detail =
      typeof r.app === "string" ? String(r.app)
      : typeof r.content === "string" ? String(r.content).slice(0, 160)
      : "";
    return { ok: true, detail };
  } catch {
    return { ok: false, reason: "agent OS injoignable" };
  }
}
