/**
 * KelyOS — registre des ACTIONS par application (spec 060 Phase 6, FR-026).
 *
 * Source de vérité unique : chaque intent vocal métier déclare ici son
 * app, son accès (`read` = auto-approuvé sous scope `*:read` + audit,
 * `write` = proposition #09 obligatoire), sa route API et ses paramètres.
 * `catalog-voice.ts` en dérive les intents — un test de garde interdit
 * la dérive entre ce registre et le catalogue.
 */
import type { AppId } from "../apps";

export type VoiceActionAccess = "read" | "write";

export interface VoiceAppAction {
  /** Intent stable pointé (`calendar.list`) — exposé en `calendar_list` côté realtime. */
  id: string;
  app: AppId;
  access: VoiceActionAccess;
  /** Méthode + chemin API gouvernés (session + portées appliquées par la route). */
  method: "GET" | "POST" | "PATCH";
  path: string;
  /**
   * Canal d'exécution (specs/072 R-1) : `"api"` (défaut) = appel direct
   * method+path ; `"atelier-voice"` = méta-route intent+params
   * (`/api/atelier/voice` lecture, `/api/atelier/voice/apply` écriture #09).
   */
  channel?: "api" | "atelier-voice";
  /** Paramètres acceptés (noms → bornes) — validés avant tout appel. */
  params: readonly { name: string; required: boolean; max?: number }[];
  /** Résumé parlé de la capacité (catalogue + prompt). */
  summary: string;
}

export const APP_ACTIONS: readonly VoiceAppAction[] = [
  // ── Agenda ──
  { id: "calendar.list", app: "calendar", access: "read", method: "GET", path: "/api/calendar",
    params: [], summary: "Liste les événements de l'agenda." },
  { id: "calendar.event.create", app: "calendar", access: "write", method: "POST", path: "/api/calendar",
    params: [{ name: "title", required: true, max: 200 }, { name: "start", required: true, max: 40 }, { name: "end", required: false, max: 40 }],
    summary: "Crée un événement dans l'agenda." },
  // ── Mail ──
  { id: "mail.list", app: "mail", access: "read", method: "GET", path: "/api/mail/messages",
    params: [{ name: "limit", required: false, max: 2 }], summary: "Liste les messages de la boîte mail." },
  { id: "mail.read", app: "mail", access: "read", method: "GET", path: "/api/mail/messages",
    params: [{ name: "id", required: true, max: 80 }], summary: "Lit un message mail par identifiant." },
  { id: "mail.reply", app: "mail", access: "write", method: "POST", path: "/api/mail/reply",
    params: [{ name: "messageId", required: true, max: 80 }, { name: "text", required: true, max: 2000 }],
    summary: "Répond à un message mail (brouillon — l'envoi reste une action séparée)." },
  // ── CRM ──
  { id: "crm.contact.list", app: "crm", access: "read", method: "GET", path: "/api/crm/contacts",
    params: [{ name: "limit", required: false, max: 2 }], summary: "Liste les contacts CRM." },
  { id: "crm.contact.create", app: "crm", access: "write", method: "POST", path: "/api/crm/contacts",
    params: [{ name: "name", required: true, max: 200 }, { name: "email", required: false, max: 200 }, { name: "phone", required: false, max: 40 }],
    summary: "Crée un contact CRM." },
  { id: "crm.pipeline.summary", app: "crm", access: "read", method: "GET", path: "/api/crm/pipeline",
    params: [], summary: "Résumé du pipeline commercial CRM." },
  // ── ERP ──
  { id: "erp.invoice.list", app: "erp", access: "read", method: "GET", path: "/api/erp/documents",
    params: [{ name: "limit", required: false, max: 2 }], summary: "Liste les documents/factures ERP." },
  { id: "erp.finance.summary", app: "erp", access: "read", method: "GET", path: "/api/erp/finance",
    params: [], summary: "Résumé financier ERP." },
  // ── Suite dev web (specs/062 Phase 2) — lectures bornées workspace ──
  { id: "dev.git.status", app: "production", access: "read", method: "GET", path: "/api/dev/git/status",
    params: [{ name: "project", required: false, max: 80 }], summary: "Statut git du workspace projet (branche, modifiés, non suivis, dernier commit)." },
  { id: "dev.db.schema", app: "production", access: "read", method: "GET", path: "/api/dev/db/schema",
    params: [{ name: "project", required: false, max: 80 }], summary: "Tables SQL déclarées dans le workspace projet (lecture seule)." },
  // ── Phase 3 : fichiers, environnements, bac à sable, ops ──
  { id: "dev.files.list", app: "production", access: "read", method: "GET", path: "/api/dev/files",
    params: [{ name: "project", required: false, max: 80 }, { name: "path", required: false, max: 200 }, { name: "mode", required: false, max: 10 }], summary: "Arborescence/fichier du workspace projet (lecture seule)." },
  { id: "dev.envs.status", app: "production", access: "read", method: "GET", path: "/api/dev/envs",
    params: [{ name: "project", required: false, max: 80 }], summary: "Environnements : docker, compose, conteneurs du projet." },
  { id: "dev.ops.status", app: "production", access: "read", method: "GET", path: "/api/dev/ops",
    params: [{ name: "project", required: false, max: 80 }], summary: "Diagnostic borné : git, fichiers, compose, docker." },
  { id: "dev.envs.action", app: "production", access: "write", method: "POST", path: "/api/dev/envs",
    params: [{ name: "project", required: true, max: 80 }, { name: "action", required: true, max: 10 }], summary: "docker compose up|down|restart sur le compose du workspace (#09 + os:execute)." },
  { id: "dev.sandbox.run", app: "production", access: "write", method: "POST", path: "/api/dev/sandbox",
    params: [{ name: "code", required: true, max: 10000 }, { name: "timeoutMs", required: false, max: 6 }], summary: "Exécute du JS en vm isolé — pas de fs/réseau (#09 + tool:execute)." },
  // ── Coffre mémoire (specs/064) — sensible = #09 obligatoire ──
  { id: "memory.sensitive.remember", app: "production", access: "write", method: "POST", path: "/api/voice/memory",
    params: [{ name: "fact", required: true, max: 500 }, { name: "category", required: false, max: 20 }], summary: "Mémorise un fait SENSIBLE au coffre — approbation #09 obligatoire." },
  // specs/064 FR-014 — un fait OBSERVÉ (correction répétée) ne devient souvenir
  // qu'après proposition #09 : cette écriture n'est jamais silencieuse.
  { id: "memory.observe.remember", app: "production", access: "write", method: "POST", path: "/api/voice/memory",
    params: [{ name: "fact", required: true, max: 500 }, { name: "category", required: false, max: 20 }], summary: "Mémorise un fait observé (correction de l'utilisateur) — approbation #09." },
  // ── Skills AIDF (specs/064 FR-008) ──
  { id: "skill.search", app: "production", access: "read", method: "GET", path: "/api/skills",
    params: [{ name: "q", required: true, max: 200 }], summary: "Recherche dans l'index des skills AIDF (savoir-faire gouverné)." },
  // ── Espaces / projets (specs/072) — /api/projects, scope project:* ──
  { id: "workspace.list", app: "workspaces", access: "read", method: "GET", path: "/api/projects",
    params: [{ name: "limit", required: false, max: 2 }], summary: "Liste les espaces/projets du tenant." },
  { id: "project.create", app: "workspaces", access: "write", method: "POST", path: "/api/projects",
    params: [{ name: "name", required: true, max: 120 }, { name: "description", required: false, max: 500 }],
    summary: "Crée un espace projet (#09)." },
  // ── Notes / fichiers / diagrammes / maquettes (specs/072) — tous
  // persistent comme artefacts `/api/artifacts` (type design|doc|diagram|
  // maquette) ; le filtre par type est fait côté client dans summarize().
  { id: "note.list", app: "notes", access: "read", method: "GET", path: "/api/artifacts",
    params: [{ name: "limit", required: false, max: 2 }], summary: "Liste les notes (artefacts type design)." },
  { id: "note.create", app: "notes", access: "write", method: "POST", path: "/api/artifacts",
    params: [{ name: "title", required: true, max: 200 }, { name: "content", required: true, max: 10000 }],
    summary: "Crée une note en artefact (#09)." },
  { id: "files.list", app: "files", access: "read", method: "GET", path: "/api/artifacts",
    params: [{ name: "limit", required: false, max: 2 }], summary: "Liste les fichiers/artefacts du tenant." },
  { id: "file.write", app: "files", access: "write", method: "POST", path: "/api/artifacts",
    params: [{ name: "title", required: true, max: 200 }, { name: "content", required: true, max: 10000 }],
    summary: "Écrit un fichier/document en artefact (#09)." },
  { id: "diagram.list", app: "diagrammes", access: "read", method: "GET", path: "/api/artifacts",
    params: [{ name: "limit", required: false, max: 2 }], summary: "Liste les diagrammes produits (artefacts type diagram)." },
  { id: "mockup.list", app: "maquettes", access: "read", method: "GET", path: "/api/artifacts",
    params: [{ name: "limit", required: false, max: 2 }], summary: "Liste les maquettes produites (artefacts type maquette)." },
  // ── Atelier (specs/069 T045, migré dans le registre specs/072 FR-004) —
  // channel "atelier-voice" : lectures POST /api/atelier/voice, écritures
  // POST /api/atelier/voice/apply après #09 (argsHash intent+params).
  { id: "atelier.status", app: "production", access: "read", method: "POST", path: "/api/atelier/voice", channel: "atelier-voice",
    params: [{ name: "project", required: true, max: 120 }],
    summary: "Où en est un projet Atelier : étape courante, derniers documents, blocages réels." },
  { id: "atelier.list", app: "production", access: "read", method: "POST", path: "/api/atelier/voice", channel: "atelier-voice",
    params: [],
    summary: "Liste les projets Atelier avec compteurs réels." },
  { id: "atelier.pdf", app: "production", access: "read", method: "POST", path: "/api/atelier/voice", channel: "atelier-voice",
    params: [{ name: "project", required: true, max: 120 }, { name: "doc", required: false, max: 120 }],
    summary: "Indique si le PDF KelyOS d'un document Atelier est disponible." },
  { id: "atelier.step.run", app: "production", access: "write", method: "POST", path: "/api/atelier/voice/apply", channel: "atelier-voice",
    params: [{ name: "project", required: true, max: 120 }, { name: "step", required: true, max: 20 }],
    summary: "Lance une étape du pipeline Atelier (specify, plan, tasks, generate, verify, deliver) — #09." },
  { id: "atelier.doc.gen", app: "production", access: "write", method: "POST", path: "/api/atelier/voice/apply", channel: "atelier-voice",
    params: [{ name: "project", required: true, max: 120 }, { name: "doc", required: true, max: 120 }],
    summary: "Régénère un document Atelier — #09." },
  { id: "atelier.deliver", app: "production", access: "write", method: "POST", path: "/api/atelier/voice/apply", channel: "atelier-voice",
    params: [{ name: "project", required: true, max: 120 }],
    summary: "Prépare le livrable Atelier (checks + bundle ZIP) — #09 ; le push GitHub reste séparé." },
  // ── Notifications / système ──
  { id: "notif.list", app: "dashboard", access: "read", method: "GET", path: "/api/notifications",
    params: [{ name: "limit", required: false, max: 2 }], summary: "Liste les notifications en attente." },
  { id: "system.status", app: "settings", access: "read", method: "GET", path: "/api/voice/status",
    params: [], summary: "État des moteurs et services locaux." },
];

const byId = new Map(APP_ACTIONS.map((a) => [a.id, a]));

export function appAction(id: string): VoiceAppAction | undefined {
  return byId.get(id);
}

/** Intents dérivés du registre — pour `catalog-voice.ts` et la garde. */
export function appActionToolIds(): string[] {
  return APP_ACTIONS.map((a) => a.id);
}
