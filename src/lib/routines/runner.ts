/**
 * KelyOS — exécuteur de routines (specs/066).
 *
 * D1 : la routine s'exécute en frappant les MÊMES routes gouvernées que
 * la voix — une session kernel est mintée côté serveur pour le
 * principal propriétaire (ttl court, révoquée après usage) et l'appel
 * passe par `Authorization: Bearer`. Aucune garde n'est contournée :
 * scopes, isolation tenant et #09 sont re-jugés par les routes.
 *
 * D2 : une routine `write` ne produit JAMAIS d'écriture — elle dépose
 * une notification `routine_approval_pending` ; #09 reste le seul
 * moteur de consentement.
 *
 * D3 : scheduler in-process (setInterval 60 s) + hook `at_launch`.
 * Limite honnête : pas de rattrapage si le serveur dort ; la dédup
 * (routine_id, run_date) garantit l'idempotence au sein d'un jour.
 */
import { appAction } from "@/lib/apps/actions";
import { mintSession, revokeSession } from "@/lib/kernel/session";
import { SESSION_COOKIE } from "@/lib/kernel/config";
import type { VoiceRoutineRow } from "@/lib/db/schema";
import { dueScheduledRoutines, launchRoutines, notifyRoutineResult, recordRun, type RunStatus } from "./store";
import { rememberActionFact } from "@/lib/voice/memory-store";

type RoutineIdentity = Pick<VoiceRoutineRow, "tenantId" | "principalId">;

const SELF_URL = process.env.KELYOS_SELF_URL
  ?? `http://127.0.0.1:${process.env.PORT ?? process.env.KELYOS_PORT ?? "3777"}`;
const SESSION_TTL_MS = 5 * 60_000;

/** Appel HTTP générique sous session mintée — mêmes gardes que la voix. */
async function callGovernedRoute(
  routine: RoutineIdentity, path: string, method: string, body?: unknown,
): Promise<{ ok: boolean; status: number; data?: unknown; error?: string }> {
  const { token } = await mintSession({ tenantId: routine.tenantId, principalId: routine.principalId }, SESSION_TTL_MS);
  try {
    const res = await fetch(`${SELF_URL}${path}`, {
      method,
      headers: { cookie: `${SESSION_COOKIE}=${token}`, ...(method === "GET" ? {} : { "content-type": "application/json" }) },
      body: method === "GET" ? undefined : JSON.stringify(body ?? {}),
      signal: AbortSignal.timeout(45_000),
    });
    const env = (await res.json().catch(() => null)) as { ok?: boolean; data?: unknown; error?: { message?: string } } | null;
    return res.ok && env?.ok !== false
      ? { ok: true, status: res.status, data: env?.data }
      : { ok: false, status: res.status, error: env?.error?.message ?? `HTTP ${res.status}` };
  } catch (e) {
    return { ok: false, status: 0, error: e instanceof Error ? e.message.slice(0, 200) : "injoignable" };
  } finally {
    await revokeSession(token).catch(() => {});
  }
}

async function governedFetch(routine: RoutineIdentity, actionId: string, params: Record<string, string>): Promise<{ ok: boolean; status: number; data?: unknown; error?: string }> {
  const action = appAction(actionId);
  if (!action) return { ok: false, status: 0, error: `action inconnue: ${actionId}` };
  const qs = action.method === "GET"
    ? "?" + new URLSearchParams(Object.entries(params).filter(([, v]) => v)).toString()
    : "";
  const clean = Object.fromEntries(Object.entries(params).filter(([, v]) => v !== ""));
  return callGovernedRoute(routine, `${action.path}${qs}`, action.method, clean);
}

function brief(data: unknown): string {
  const d = data as Record<string, unknown> | undefined;
  const rows = Array.isArray(data) ? data : d ? Object.values(d).find(Array.isArray) as unknown[] ?? [] : [];
  if (!rows.length) return "aucune donnée";
  const first = rows[0] as Record<string, unknown>;
  const label = String(first.subject ?? first.title ?? first.name ?? first.label ?? "").slice(0, 80);
  return `${rows.length} élément(s)${label ? ` — ex. ${label}` : ""}`;
}

/** specs/066 FR-010..012 — briefing de lancement : compose les lectures
 *  gouvernées existantes (5 mails, pipeline, agenda) puis fait
 *  synthétiser par le cerveau (`converse` — mémoire injectée côté route).
 *  Aucune écriture : la proposition de réponse mail reste #09. */
export async function composeBriefingText(identity: RoutineIdentity): Promise<{ text: string; error?: string }> {
  const [mails, pipeline, agenda] = await Promise.all([
    governedFetch(identity, "mail.list", { limit: "5" }),
    governedFetch(identity, "crm.pipeline.summary", {}),
    governedFetch(identity, "calendar.list", {}),
  ]);
  // Compactage honnête : le cerveau reçoit des FAITS lisibles, pas un
  // dump JSON tronqué (source d'hallucinations — retour du 17/11).
  const rows = (d: unknown): Record<string, unknown>[] => {
    if (Array.isArray(d)) return d as Record<string, unknown>[];
    const o = d as Record<string, unknown> | undefined;
    for (const k of ["messages", "events", "contacts", "deals", "notifications", "items"]) {
      if (o && Array.isArray(o[k])) return o[k] as Record<string, unknown>[];
    }
    return [];
  };
  const pick = (o: Record<string, unknown>, keys: string[]) =>
    Object.fromEntries(keys.filter((k) => o[k] !== undefined && o[k] !== null).map((k) => [k, typeof o[k] === "string" ? (o[k] as string).slice(0, 120) : o[k]]));
  const mailRows = mails.ok ? rows(mails.data).slice(0, 5).map((m) => pick(m, ["subject", "from", "date", "receivedAt", "unread", "isRead", "snippet"])) : null;
  const agendaRows = agenda.ok ? rows(agenda.data).slice(0, 8).map((e) => pick(e, ["title", "summary", "start", "startAt", "end", "endAt", "location"])) : null;
  // Section vide/erreur = marquée explicitement « AUCUNE DONNÉE » — le
  // modèle ne peut plus la combler d'exemples inventés.
  const facts = {
    mails: mailRows === null ? { erreur: mails.error ?? "mail illisible" } : mailRows.length ? mailRows : "AUCUN MAIL — boîte vide ou non connectée",
    agence: pipeline.ok ? pipeline.data : { erreur: pipeline.error ?? "pipeline illisible" },
    agenda: agendaRows === null ? { erreur: agenda.error ?? "agenda illisible" } : agendaRows.length ? agendaRows : "AGENDA VIDE — aucun événement",
  };
  const prompt = [
    "Briefing de direction du matin, ton professionnel et percutant (un vrai point avec ton chef, pas un chatbot).",
    "Règle anti-invention ABSOLUE : chaque phrase doit citer une donnée fournie ci-dessous. Section « AUCUNE/AGENDA VIDE/erreur » = dis-le, ne la remplace JAMAIS par un exemple. Si tu ne peux rien affirmer, réponds sobrement.",
    "1) Accueille par le prénom si connu, en une phrase. 2) Mails : cite les SUJETS les plus importants/non lus (max 5), pas une liste à puces — phrases courtes.",
    "3) État de l'agence : pipeline commercial (étapes, montants si présents) + agenda du jour.",
    "4) Priorité du jour : UNE action concrète et comment l'atteindre (ex. « répondre au mail X avant 10h »).",
    "Format oral : 5-6 phrases maximum, zéro markdown, zéro excuse.",
    // /api/brain/ollama borne prompt à 4000 car. — données compressées.
    "DONNÉES : " + JSON.stringify(facts).slice(0, 2600),
  ].join("\n").slice(0, 3900);
  const brain = await callGovernedRoute(identity, "/api/brain/ollama", "POST", {
    system: "Tu es Kelyos, le clone numérique de l'utilisateur. Briefing matinal honnête. Tu ne mentionnes QUE ce qui figure dans les données — aucune déduction, aucun exemple, aucun nom inventé.",
    prompt, role: "converse",
  });
  if (!brain.ok) return { text: "", error: brain.error ?? `HTTP ${brain.status}` };
  const text = String((brain.data as { text?: string; answer?: string; reply?: string })?.text
    ?? (brain.data as { answer?: string })?.answer
    ?? (brain.data as { reply?: string })?.reply ?? "").slice(0, 1500);
  return text ? { text } : { text: "", error: "réponse cerveau vide" };
}

/** Routine `briefing.daily` : compose + notifie + consigne. */
export async function runBriefingRoutine(routine: VoiceRoutineRow, triggerKind = routine.triggerKind): Promise<RunStatus> {
  const { text, error } = await composeBriefingText(routine);
  if (!text) {
    await notifyRoutineResult(routine, "Briefing du jour", `Briefing impossible : ${error ?? "cerveau muet"}`, { severity: "warning" });
    await recordRun(routine, "failed", error ?? "cerveau muet", triggerKind);
    return "failed";
  }
  await notifyRoutineResult(routine, "Briefing du jour", text.slice(0, 900));
  await recordRun(routine, "ok", text.slice(0, 400), triggerKind);
  // specs/068 FR-005 : routine aboutie → fait `source:"action"`.
  void rememberActionFact(routine.tenantId, routine.principalId, `routine « ${routine.label} »`, text.slice(0, 200));
  return "ok";
}

/** Exécute UNE routine et consigne le run. Jamais d'exception vers l'appelant. */
export async function runRoutine(routine: VoiceRoutineRow, triggerKind = routine.triggerKind): Promise<RunStatus> {
  if (routine.actionId === "briefing.daily") return runBriefingRoutine(routine, triggerKind);
  const action = appAction(routine.actionId);
  if (!action) {
    await recordRun(routine, "failed", `action inconnue ${routine.actionId}`, triggerKind);
    return "failed";
  }
  if (action.access === "write") {
    // D2 : écriture → notification d'approbation, JAMAIS d'exécution.
    await notifyRoutineResult(routine,
      `Routine « ${routine.label} » : action à approuver`,
      `${action.summary} — dites-la à voix haute ou approuvez-la dans le centre pour l'exécuter.`,
      { severity: "warning", approvalPending: true });
    await recordRun(routine, "approval_pending", action.summary, triggerKind);
    return "approval_pending";
  }
  const r = await governedFetch(routine, routine.actionId, routine.params ?? {});
  if (!r.ok) {
    const status: RunStatus = r.status === 403 ? "refused" : "failed";
    await notifyRoutineResult(routine, `Routine « ${routine.label} » en échec`, r.error ?? "erreur inconnue", { severity: "warning" });
    await recordRun(routine, status, r.error ?? `HTTP ${r.status}`, triggerKind);
    return status;
  }
  const summary = brief(r.data);
  await notifyRoutineResult(routine, `Routine « ${routine.label} »`, `${action.summary} : ${summary}`);
  await recordRun(routine, "ok", summary, triggerKind);
  // specs/068 FR-005 : routine aboutie → fait `source:"action"`.
  void rememberActionFact(routine.tenantId, routine.principalId, `routine « ${routine.label} »`, `${action.summary} : ${summary}`.slice(0, 300));
  return "ok";
}

let started = false;
let atLaunchDone = false;

/** Démarre le scheduler in-process. Appelé depuis instrumentation.ts —
 *  jamais bloquant, idempotent (un seul intervalle par process). */
export function startRoutineScheduler(): void {
  if (started || process.env.NEXT_RUNTIME !== "nodejs") return;
  started = true;
  const tick = async () => {
    try {
      const now = new Date();
      if (!atLaunchDone) {
        atLaunchDone = true;
        for (const r of await launchRoutines()) await runRoutine(r, "at_launch");
      }
      for (const r of await dueScheduledRoutines(now)) await runRoutine(r, "schedule");
    } catch {
      // une routine en échec ne doit jamais casser le scheduler
    }
  };
  setTimeout(() => void tick(), 15_000); // laisse le serveur finir de monter
  setInterval(() => void tick(), 60_000);
}
