/**
 * KelyOS — audit canonique + catalogue consultable (specs/072 FR-001/007).
 *
 * Module PUR : dérive TOUT depuis `APPS` + `APP_ACTIONS` — jamais de
 * texte en dur. Consommé par l'intent `catalog.describe` (réponse « que
 * sais-tu faire ? ») et par `scripts/audit-voice-catalog.ts` (doc généré).
 */
import { APPS, APP_MAP, type AppId } from "@/lib/apps";
import { APP_ACTIONS } from "@/lib/apps/actions";

/** Apps sans backend API exploitable — motivation OBLIGATOIRE (FR-002). */
export const APP_NOT_APPLICABLE: Partial<Record<AppId, string>> = {
  code: "runner 100% client (Code.tsx sans fetch) — aucun état persisté côté API ; seule app.open s'applique",
  terminal: "session shell non persistée ; l'exécution relève des intents os.* (governed) — pas de lecture",
  dev: "actions dev.* déclarées sous app « production » (Atelier) — l'app Dev du dock est un alias UI sans registre propre (documenté, non migré : specs/072)",
};

/** Actions d'une app, lues depuis le registre — jamais inventées. */
export function actionsForApp(appId: AppId) {
  return APP_ACTIONS.filter((a) => a.app === appId);
}

const APP_LABELS: Partial<Record<AppId, string>> = {
  production: "Atelier",
  workspaces: "Espaces",
  diagrammes: "Diagrammes",
  maquettes: "Maquettes",
};

const appLabel = (id: AppId) => APP_LABELS[id] ?? APP_MAP[id]?.name ?? id;

/** « Sur le CRM je peux : … » — généré depuis le registre réel. */
export function describeAppActions(appId: AppId | "all" | string): string {
  if (appId === "all" || !appId) {
    const parts = APPS.map((app) => {
      const acts = actionsForApp(app.id);
      if (!acts.length) {
        const why = APP_NOT_APPLICABLE[app.id];
        return why ? `${appLabel(app.id)} (pas d'action vocale : ${why})` : appLabel(app.id);
      }
      const reads = acts.filter((a) => a.access === "read").length;
      const writes = acts.length - reads;
      return `${appLabel(app.id)} (${acts.length} action${acts.length > 1 ? "s" : ""} : ${reads} lecture${reads > 1 ? "s" : ""}${writes ? `, ${writes} avec ton accord` : ""})`;
    });
    return `Je peux agir sur ${APP_ACTIONS.length} actions réparties sur le dock : ${parts.join(" ; ")}.`;
  }
  const meta = APP_MAP[appId as AppId];
  if (!meta) return `Je ne connais pas d'application « ${appId} » dans le dock.`;
  const acts = actionsForApp(appId as AppId);
  if (!acts.length) {
    const why = APP_NOT_APPLICABLE[appId as AppId];
    return why
      ? `Sur ${meta.name}, je n'ai pas d'action vocale : ${why}.`
      : `Sur ${meta.name}, aucune action vocale n'est déclarée.`;
  }
  const lines = acts.map((a) => `- ${a.summary}${a.access === "write" ? " (avec ton accord)" : ""}`);
  return `Sur ${meta.name} je peux :\n${lines.join("\n")}`;
}

/** Résumé global pour « que sais-tu faire ? » — comptage réel. */
export function catalogSummary(): string {
  const reads = APP_ACTIONS.filter((a) => a.access === "read").length;
  const writes = APP_ACTIONS.length - reads;
  return `${APP_ACTIONS.length} actions vocales sur ${APPS.length} applications du dock : `
    + `${reads} lectures automatiques, ${writes} actions qui demandent ton « oui » (#09). `
    + `Demande « que peux-tu faire sur le CRM ? » pour le détail d'une app.`;
}

export interface CatalogAuditRow {
  app: string;
  appName: string;
  action: string;
  access: string;
  channel: string;
  route: string;
  status: string;
}

/** Lignes de l'audit — une par action, tout du registre. */
export function catalogAuditRows(): CatalogAuditRow[] {
  return APP_ACTIONS.map((a) => ({
    app: a.app,
    appName: appLabel(a.app),
    action: a.id,
    access: a.access,
    channel: a.channel ?? "api",
    route: `${a.method} ${a.path}`,
    status: a.access === "read" ? "local (*:read + audit)" : "governed (#09)",
  }));
}
