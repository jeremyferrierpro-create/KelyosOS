/**
 * KelyOS — exécuteur des actions applicatives vocales (spec 060 Phase 6).
 *
 * `read`  : GET gouverné — la route applique session + portées `*:read` ;
 *           le client ne fait que résumer la réponse pour la voix.
 * `write` : POST gouverné — n'est appelé QU'APRÈS approbation #09
 *           (resolvePendingProposal) ; la route revalide scopes et body.
 *
 * Jamais d'invention : une route en échec rend une phrase d'erreur honnête.
 */
import { appAction, type VoiceAppAction } from "@/lib/apps/actions";

type Envelope<T> = { ok: boolean; data?: T; error?: { message?: string } };

async function callApi(action: VoiceAppAction, params: Record<string, string>, bodyOverride?: Record<string, unknown>): Promise<{ ok: boolean; data?: unknown; error?: string }> {
  // specs/072 R-2 — canal « atelier-voice » : méta-route intent+params.
  // GET n'existe pas sur ce canal : lecture = POST /api/atelier/voice,
  // écriture = POST /api/atelier/voice/apply (appelée par VoicePanel avec
  // missionId+approvalId — jamais par callApi directement).
  if (action.channel === "atelier-voice") {
    try {
      const res = await fetch(action.path, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ intent: action.id, params }),
      });
      const env = (await res.json().catch(() => null)) as Envelope<unknown> | null;
      if (!res.ok || !env?.ok) {
        return { ok: false, error: env?.error?.message ?? `HTTP ${res.status}` };
      }
      return { ok: true, data: env.data };
    } catch {
      return { ok: false, error: "service injoignable" };
    }
  }
  const qs = action.method === "GET"
    ? "?" + new URLSearchParams(Object.entries(params).filter(([, v]) => v)).toString()
    : "";
  // POST : on ne transmet jamais les chaînes vides (les schémas zod
  // `.nullish()`/`EmailField` refusent "" là où "absent" est admis).
  const clean = Object.fromEntries(Object.entries(params).filter(([, v]) => v !== ""));
  try {
    const res = await fetch(`${action.path}${qs}`, {
      method: action.method,
      headers: action.method === "GET" ? undefined : { "content-type": "application/json" },
      body: action.method === "GET" ? undefined : JSON.stringify(bodyOverride ?? clean),
    });
    const env = (await res.json().catch(() => null)) as Envelope<unknown> | null;
    if (!res.ok || !env?.ok) {
      return { ok: false, error: env?.error?.message ?? `HTTP ${res.status}` };
    }
    return { ok: true, data: env.data };
  } catch {
    return { ok: false, error: "service injoignable" };
  }
}

// ── Résumés parlés bornés (jamais de dump JSON) ──────────────────────────

function asArray(v: unknown): Record<string, unknown>[] {
  if (Array.isArray(v)) return v as Record<string, unknown>[];
  const d = v as Record<string, unknown> | undefined;
  for (const k of ["events", "messages", "contacts", "deals", "documents", "notifications", "items", "results", "artifacts", "projects"]) {
    if (d && Array.isArray(d[k])) return d[k] as Record<string, unknown>[];
  }
  return [];
}

const pick = (o: Record<string, unknown>, keys: string[]): string => {
  for (const k of keys) {
    const v = o[k];
    if (typeof v === "string" && v.trim()) return v;
    if (typeof v === "number") return String(v);
  }
  return "";
};

function summarize(actionId: string, data: unknown): string {
  const rows = asArray(data);
  switch (actionId) {
    case "calendar.list": {
      if (!rows.length) return "Votre agenda est vide.";
      const items = rows.slice(0, 4).map((e) => pick(e, ["title", "summary", "name", "label"])).filter(Boolean);
      return `${rows.length} événement${rows.length > 1 ? "s" : ""} : ${items.join(", ") || "à venir"}.`;
    }
    case "mail.list":
    case "mail.read": {
      if (!rows.length) return "Aucun message.";
      const items = rows.slice(0, 4).map((m) => pick(m, ["subject", "title", "from"])).filter(Boolean);
      return `${rows.length} message${rows.length > 1 ? "s" : ""} : ${items.join(" ; ")}.`;
    }
    case "crm.contact.list": {
      if (!rows.length) return "Aucun contact dans le CRM.";
      const items = rows.slice(0, 4).map((c) => pick(c, ["name", "fullName", "email"])).filter(Boolean);
      return `${rows.length} contact${rows.length > 1 ? "s" : ""} : ${items.join(", ")}.`;
    }
    case "crm.pipeline.summary": {
      const d = data as Record<string, unknown> | undefined;
      const pipe = (d?.pipeline ?? d) as Record<string, unknown> | undefined;
      const parts = pipe ? Object.entries(pipe).slice(0, 4).map(([k, v]) => `${k} : ${Array.isArray(v) ? v.length : v}`) : [];
      return parts.length ? `Pipeline : ${parts.join(", ")}.` : "Pipeline CRM consulté.";
    }
    case "dev.git.status": {
      const d = data as { git?: { ok?: boolean; branch?: string; clean?: boolean; changed?: number; untracked?: number; lastCommit?: string; error?: string } } | undefined;
      const g = d?.git;
      if (!g) return "Aucun statut git disponible.";
      if (!g.ok) return `Git : ${g.error ?? "indisponible"}.`;
      return g.clean
        ? `Dépôt propre sur ${g.branch ?? "?"}. ${g.lastCommit ?? ""}`
        : `Sur ${g.branch ?? "?"} : ${g.changed ?? 0} modifié(s), ${g.untracked ?? 0} non suivi(s). ${g.lastCommit ?? ""}`;
    }
    case "dev.db.schema": {
      const d = data as { schema?: { tables?: { table: string }[] } } | undefined;
      const t = d?.schema?.tables ?? [];
      if (!t.length) return "Aucune table SQL trouvée dans le workspace.";
      return `${t.length} table${t.length > 1 ? "s" : ""} : ${t.slice(0, 6).map((x) => x.table).join(", ")}${t.length > 6 ? "…" : ""}.`;
    }
    case "dev.files.list": {
      const d = data as { dir?: { entries?: { name: string; kind: string }[] }; file?: { path?: string; content?: string; truncated?: boolean } } | undefined;
      if (d?.file) return `Fichier ${d.file.path ?? ""}${d.file.truncated ? " (tronqué)" : ""} : ${(d.file.content ?? "").slice(0, 300)}`;
      const e = d?.dir?.entries ?? [];
      return e.length ? `${e.length} élément(s) : ${e.slice(0, 8).map((x) => `${x.kind === "dir" ? "📁" : "📄"} ${x.name}`).join(", ")}` : "Dossier vide ou illisible.";
    }
    case "dev.envs.status": {
      const d = data as { envs?: { dockerAvailable?: boolean; dockerVersion?: string; compose?: string[]; containers?: { name: string; status: string }[] } } | undefined;
      const e = d?.envs;
      if (!e) return "Aucun état environnements.";
      const c = e.containers ?? [];
      return `Docker ${e.dockerAvailable ? `v${e.dockerVersion ?? "?"}` : "indisponible"}, compose : ${(e.compose ?? []).join(", ") || "aucun"}, conteneurs kelyos : ${c.length}${c.length ? ` (${c.slice(0, 3).map((x) => x.name).join(", ")})` : ""}.`;
    }
    case "dev.ops.status": {
      const d = data as { ops?: { files?: number; bytes?: number; compose?: string[]; dockerAvailable?: boolean; git?: { branch?: string; clean?: boolean } } } | undefined;
      const o = d?.ops;
      if (!o) return "Aucun diagnostic disponible.";
      return `${o.files ?? 0} fichiers (${Math.round((o.bytes ?? 0) / 1024)} Ko), git ${o.git?.branch ?? "?"}${o.git?.clean ? " propre" : " modifié"}, compose ${(o.compose ?? []).join(", ") || "aucun"}, docker ${o.dockerAvailable ? "ok" : "absent"}.`;
    }
    case "skill.search": {
      const d = data as { skills?: { name: string; description: string }[] } | undefined;
      const s = d?.skills ?? [];
      if (!s.length) return "Aucun skill AIDF ne correspond.";
      return `${s.length} skill(s) : ${s.slice(0, 4).map((x) => `${x.name} — ${x.description.slice(0, 80)}`).join(" ; ")}.`;
    }
    case "erp.invoice.list":
    case "erp.finance.summary":
    case "production.status":
    case "project.list":
    case "notif.list":
    default: {
      if (!rows.length) return "Aucune donnée à afficher.";
      const items = rows.slice(0, 3).map((r) => pick(r, ["title", "name", "subject", "label", "status"])).filter(Boolean);
      return `${rows.length} élément${rows.length > 1 ? "s" : ""}${items.length ? ` : ${items.join(", ")}` : ""}.`;
    }
  }
}

/** Filtre `type` d'artefact par intent de liste (specs/072) — la route
 *  /api/artifacts ne filtre pas par type : le résumé le fait. */
const ARTIFACT_TYPE_FOR: Record<string, string | null> = {
  "note.list": "design",   // kindFromType("design") → "note"
  "diagram.list": "diagram",
  "mockup.list": "maquette",
  "files.list": null,      // tous les artefacts
};

function artifactRows(actionId: string, data: unknown): Record<string, unknown>[] {
  const want = ARTIFACT_TYPE_FOR[actionId];
  const rows = asArray(data);
  if (want === undefined || want === null) return rows;
  return rows.filter((r) => r.type === want);
}

/** Exécute un intent `read` et rend la phrase parlée (honnête si échec). */
export async function executeVoiceRead(id: string, params: Record<string, string> = {}): Promise<string> {
  const action = appAction(id);
  if (!action || action.access !== "read") return `${id} n'est pas une lecture applicative connue.`;
  const r = await callApi(action, params);
  if (!r.ok) return `Je n'ai pas pu lire ${action.summary.toLowerCase()} : ${r.error}.`;
  // Canal atelier-voice : le serveur répond déjà en phrases FAITES.
  if (action.channel === "atelier-voice") {
    const d = r.data as { spoken?: string } | undefined;
    return d?.spoken ?? "Réponse Atelier vide.";
  }
  if (id in ARTIFACT_TYPE_FOR) return summarizeArtifacts(id, r.data);
  return summarize(id, r.data);
}

/** Résumé parlé des listes d'artefacts — titres bornés, jamais de dump. */
function summarizeArtifacts(actionId: string, data: unknown): string {
  const noun: Record<string, string> = {
    "note.list": "note", "files.list": "fichier", "diagram.list": "diagramme", "mockup.list": "maquette",
  };
  const label = noun[actionId] ?? "élément";
  const rows = artifactRows(actionId, data);
  if (!rows.length) return `Aucun ${label} pour l'instant.`;
  const items = rows.slice(0, 4).map((r) => pick(r, ["title", "name", "filePath"])).filter(Boolean);
  return `${rows.length} ${label}${rows.length > 1 ? "s" : ""}${items.length ? ` : ${items.join(", ")}` : ""}.`;
}

/** Corps exact attendu par chaque route d'écriture — les routes Kelyos
 *  ont des contrats propres (`op`/`confirmed`/`mode`…), pas un CRUD naïf. */
function writeBody(id: string, params: Record<string, string>): Record<string, unknown> | undefined {
  const clean = Object.fromEntries(Object.entries(params).filter(([, v]) => v !== ""));
  switch (id) {
    case "calendar.event.create":
      // /api/calendar exige op + confirmed + startAt (pas `start`).
      return { op: "create", confirmed: true, title: clean.title, startAt: clean.start, endAt: clean.end || undefined };
    case "dev.envs.action": {
      const a = clean.action;
      if (!["up", "down", "restart"].includes(a)) return undefined;
      return { project: clean.project, action: a };
    }
    case "dev.sandbox.run":
      return { code: clean.code, timeoutMs: clean.timeoutMs ? Number(clean.timeoutMs) : undefined };
    case "memory.sensitive.remember":
      return { fact: clean.fact, category: clean.category || "contrainte", sensitive: true };
    case "memory.observe.remember":
      // FR-014 : fait observé → source "observation" (provenance honnête),
      // jamais sensible — le #09 est la porte, pas le flag sensitive.
      return { fact: clean.fact, category: clean.category || "fait", source: "observation" };
    case "mail.reply":
      // /api/mail/reply : `draft` = brouillon sans envoi (reviewToken
      // requis seulement pour send) — la voix ne peut pas envoyer.
      return { mode: "draft", messageId: clean.messageId, body: clean.text };
    case "crm.contact.create":
      return clean; // ContactCreateInputSchema : name/email/phone/nullish
    case "project.create":
      return { name: clean.name, description: clean.description || undefined };
    case "note.create":
    case "file.write":
      // /api/artifacts : ArtifactSaveSchema exige title+type+content non vide.
      return { title: clean.title || clean.name || "Sans titre", type: id === "note.create" ? "design" : "doc", content: clean.content || clean.text || "" };
    default:
      return undefined;
  }
}

/** Exécute un intent `write` — appelé UNIQUEMENT après approbation #09. */
export async function executeVoiceWrite(id: string, params: Record<string, string>, approvalId?: string): Promise<{ ok: boolean; detail: string }> {
  const action = appAction(id);
  if (!action || action.access !== "write") return { ok: false, detail: `${id} n'est pas une écriture applicative connue.` };
  // specs/072 — les écritures atelier.* passent par /api/atelier/voice/apply
  // avec missionId+approvalId (géré dans VoicePanel, branche dédiée) :
  // callApi ne connaît pas ce contrat — refus honnête plutôt que body faux.
  if (action.channel === "atelier-voice") {
    return { ok: false, detail: `${id} s'exécute via la route apply Atelier dédiée.` };
  }
  const body: Record<string, string> = { ...params };
  if (approvalId) body.approvalId = approvalId;
  const wb = writeBody(id, params);
  // L'approvalId #09 doit survivre au mapping de corps (ex. memory sensible).
  const payload = wb ? (approvalId && !("approvalId" in wb) ? { ...wb, approvalId } : wb) : body;
  const r = await callApi(action, body, payload);
  return r.ok
    ? { ok: true, detail: action.summary }
    : { ok: false, detail: r.error ?? "échec" };
}
