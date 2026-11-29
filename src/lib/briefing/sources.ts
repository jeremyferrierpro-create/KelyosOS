/**
 * specs/070 (R-3/R-4) — collecte des FAITS par famille de sources.
 *
 * Chaque source est appelée via les routes gouvernées (session mintée,
 * scopes re-jugés côté route — jamais de SQL direct depuis le service).
 * Une source en échec est NOMMÉE (`ok:false, error borné`) : le prompt de
 * synthèse reçoit le marqueur, jamais une invention.
 *
 * Bornes : max N éléments par famille, champs tronqués — le prompt reste
 * sous les 4000 car. acceptés par /api/brain/ollama.
 */
import { callGovernedRoute, governedFetch, type GovernedIdentity, type GovernedResult } from "@/lib/kernel/governed-route";
import { collectDebriefExtras } from "./debriefing-extras";
import type { BriefingFacts, BriefingKind, SourceReport } from "./types";

const pick = (o: Record<string, unknown>, keys: string[]) =>
  Object.fromEntries(
    keys.filter((k) => o[k] !== undefined && o[k] !== null).map((k) => [
      k,
      typeof o[k] === "string" ? (o[k] as string).slice(0, 140) : o[k],
    ]),
  );

/** Extrait les lignes d'une enveloppe `{data:{…:[…]}}` ou tableau brut. */
function rowsOf(data: unknown): Record<string, unknown>[] {
  if (Array.isArray(data)) return data as Record<string, unknown>[];
  const o = data as Record<string, unknown> | undefined;
  if (!o || typeof o !== "object") return [];
  for (const k of ["messages", "events", "contacts", "deals", "notifications", "items", "projects", "documents", "invoices", "entries"]) {
    const v = o[k];
    if (Array.isArray(v)) return v as Record<string, unknown>[];
  }
  return [];
}

interface FamilySpec {
  key: string;
  label: string;
  /** actionId d'APP_ACTIONS, ou chemin direct pour les routes hors registre. */
  run: (id: GovernedIdentity) => Promise<GovernedResult>;
  limit: number;
  fields: string[];
  empty: string;
}

async function collect(spec: FamilySpec, id: GovernedIdentity): Promise<{ report: SourceReport; facts: unknown }> {
  const r = await spec.run(id);
  if (!r.ok) {
    return { report: { key: spec.key, label: spec.label, ok: false, error: (r.error ?? `HTTP ${r.status}`).slice(0, 200) }, facts: { erreur: r.error ?? `HTTP ${r.status}` } };
  }
  const rows = rowsOf(r.data).slice(0, spec.limit).map((row) => pick(row, spec.fields));
  const out = rows.length ? rows : spec.empty;
  return { report: { key: spec.key, label: spec.label, ok: true }, facts: out };
}

const FAMILIES: FamilySpec[] = [
  {
    key: "mails", label: "Boîte mail connectée",
    run: (id) => governedFetch(id, "mail.list", { limit: "8" }),
    limit: 8, fields: ["subject", "from", "date", "receivedAt", "unread", "isRead", "snippet"],
    empty: "AUCUN MAIL — boîte vide ou non connectée",
  },
  {
    key: "notifications", label: "Notifications internes Kelyos",
    run: (id) => governedFetch(id, "notif.list", { limit: "8" }),
    limit: 8, fields: ["title", "body", "kind", "severity", "createdAt", "read"],
    empty: "AUCUNE NOTIFICATION",
  },
  {
    key: "agenda", label: "Agenda",
    run: (id) => governedFetch(id, "calendar.list", {}),
    limit: 10, fields: ["title", "summary", "start", "startAt", "end", "endAt", "location"],
    empty: "AGENDA VIDE — aucun événement",
  },
  {
    key: "crm", label: "Pipeline commercial",
    run: (id) => governedFetch(id, "crm.pipeline.summary", {}),
    limit: 8, fields: ["stage", "label", "count", "total", "amount", "name"],
    empty: "PIPELINE VIDE — aucune affaire",
  },
  {
    key: "erp", label: "ERP — finances",
    run: (id) => governedFetch(id, "erp.finance.summary", {}),
    limit: 8, fields: ["label", "total", "count", "period", "amount", "currency", "status"],
    empty: "ERP — aucune donnée financière",
  },
  {
    key: "atelier", label: "Atelier — projets",
    run: (id) => callGovernedRoute(id, "/api/atelier/projects", "GET"),
    limit: 8, fields: ["name", "stage", "createdAt", "deliveredAt", "doneSteps", "totalSteps"],
    empty: "ATELIER — aucun projet",
  },
];

export interface CollectedSources {
  facts: BriefingFacts;
  sources: SourceReport[];
}

/** Collecte toutes les familles — parallèle, bornée, erreurs nommées.
 *  `debriefing` ajoute les faits de la journée (runs routines, approbations). */
export async function collectSources(identity: GovernedIdentity, kind: BriefingKind = "briefing"): Promise<CollectedSources> {
  const results = await Promise.all(FAMILIES.map((spec) => collect(spec, identity)));
  const facts: BriefingFacts = {};
  const sources: SourceReport[] = [];
  for (const { report, facts: f } of results) {
    facts[report.key] = f;
    sources.push(report);
  }
  if (kind === "debriefing") {
    const extras = await collectDebriefExtras(identity);
    facts.journee = { runs: extras.routineRuns, approbations: extras.approvals };
    sources.push({ key: "journee", label: "Activité du jour (routines, approbations)", ok: true });
  }
  return { facts, sources };
}
