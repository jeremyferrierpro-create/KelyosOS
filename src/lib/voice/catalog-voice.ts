/**
 * KelyOS — catalogue vocal FERMÉ (spec 060 phase 2, T020 — outil de la
 * toolcall-bridge). Inspiré du `service_catalog.json` Jarvis (134 actions)
 * et de son système d'actions JSON.
 *
 * Règle dure : ce catalogue est FERMÉ — le modèle ne peut demander que des
 * intents déclarés ici. Chaque intent porte son statut d'exécution honnête :
 *   - `local`    : résolveur local, zéro LLM, zéro risque ;
 *   - `governed` : passe par proposition #09 → consentement → kernel ;
 *   - `declared` : référencé, exécution pas encore câblée (honnêteté).
 *
 * `web.search` est le point d'entrée SERPAPI : la route `/api/search` +
 * le connecteur déclaré `search.serpapi` font le travail — la voix ne
 * voit qu'un intent borné.
 */

import { APP_ACTIONS } from "@/lib/apps/actions";

export type VoiceToolStatus = "local" | "governed" | "declared";

export interface VoiceTool {
  /** Nom d'intent stable (snake_case) — ce que le modèle peut émettre. */
  id: string;
  /** Catégorie de regroupement (affichage catalogue). */
  family: "conversation" | "savoir" | "mémoire" | "fichiers" | "recherche" | "applications" | "systeme";
  status: VoiceToolStatus;
  /** Paramètres acceptés — liste fermée, validés avant exécution. */
  params: readonly { name: string; required: boolean; max?: number }[];
  description: string;
}

// Phase 6 (FR-026) : intents métier DÉRIVÉS du registre des apps
// (`src/lib/apps/actions.ts`) — `read` = exécution locale sous scope `*:read`
// + audit ; `write` = gouverné #09. Le catalogue reste fermé : seuls les
// intents déclarés ici ou dans APP_ACTIONS sont atteignables.
const APP_VOICE_TOOLS: VoiceTool[] = APP_ACTIONS.map((a) => ({
  id: a.id,
  family: "applications" as const,
  status: (a.access === "read" ? "local" : "governed") as VoiceToolStatus,
  params: a.params,
  description: `${a.summary} [app:${a.app}]`,
}));

// specs/069 T045 — intentions Atelier (FR-007 : toute app dock nommable
// à la voix). Lectures `local` (session + scope atelier:read, zéro
// proposition) ; écritures `governed` → proposition #09 → apply
// `/api/atelier/voice/apply` (usage unique, empreinte intent+params).
// Le slot `project` accepte un nom/slug ou un id UUID ; `step`/`doc`
// sont des slots bornés validés côté serveur.
const ATELIER_VOICE_TOOLS: VoiceTool[] = [
  { id: "atelier.status", family: "applications", status: "local",
    params: [{ name: "project", required: true, max: 120 }],
    description: "Où en est un projet Atelier : étape courante, derniers documents, blocages réels — « où en est le projet X »." },
  { id: "atelier.list", family: "applications", status: "local",
    params: [],
    description: "Liste les projets Atelier avec compteurs réels (étapes, docs, fichiers)." },
  { id: "atelier.pdf", family: "applications", status: "local",
    params: [{ name: "project", required: true, max: 120 }, { name: "doc", required: false, max: 120 }],
    description: "Indique si le PDF KelyOS d'un document Atelier est disponible (« le PDF du CDC »)." },
  { id: "atelier.step.run", family: "applications", status: "governed",
    params: [{ name: "project", required: true, max: 120 }, { name: "step", required: true, max: 20 }],
    description: "Lance une étape du pipeline Atelier (specify, plan, tasks, generate, verify, deliver) — proposition #09, exécution après « oui »." },
  { id: "atelier.doc.gen", family: "applications", status: "governed",
    params: [{ name: "project", required: true, max: 120 }, { name: "doc", required: true, max: 120 }],
    description: "Régénère un document Atelier (docs/cdc.md, docs/planning.md…) — proposition #09." },
  { id: "atelier.deliver", family: "applications", status: "governed",
    params: [{ name: "project", required: true, max: 120 }],
    description: "Prépare le livrable Atelier (checks + docs de livraison, bundle ZIP) — proposition #09 ; le push GitHub reste une action séparée." },
];

export const VOICE_CATALOGUE: readonly VoiceTool[] = [
  ...APP_VOICE_TOOLS,
  ...ATELIER_VOICE_TOOLS,
  // ── conversation : les résolveurs locaux (B1) — jamais de LLM ──
  { id: "chat.local", family: "conversation", status: "local",
    params: [{ name: "text", required: true, max: 500 }],
    description: "Réponse conversationnelle via le cerveau Ollama configuré (salutations, questions, demandes) — 16/11 : le client la route vers /api/brain/ollama." },
  // ── briefing/débriefing persistés (specs/070) — locaux : lecture de
  // l'artefact du jour ou génération bornée historisée ; aucune donnée
  // métier mutée (seule la table voice_briefings est écrite).
  { id: "briefing.read", family: "systeme", status: "local",
    params: [{ name: "kind", required: false, max: 20 }],
    description: "Lit le briefing ou débriefing persisté du jour et l'affiche (overlay + énonciation)." },
  { id: "briefing.generate", family: "systeme", status: "local",
    params: [{ name: "kind", required: false, max: 20 }],
    description: "Génère une nouvelle version du briefing/débriefing (artefact persisté, historisé)." },
  // ── mémoire KV vocale (B4) — locale, session ──
  { id: "memory.remember", family: "mémoire", status: "local",
    params: [{ name: "key", required: true, max: 64 }, { name: "value", required: true, max: 500 }],
    description: "Mémorise un fait pour la session (« souviens-toi que … »)." },
  { id: "memory.forget", family: "mémoire", status: "local",
    params: [{ name: "key", required: true, max: 64 }],
    description: "Oublie un fait mémorisé." },
  { id: "memory.list", family: "mémoire", status: "local",
    params: [],
    description: "Liste les faits mémorisés." },
  // ── recherche web : SERPAPI via passerelle gouvernée (B6) ──
  { id: "web.search", family: "recherche", status: "governed",
    params: [{ name: "query", required: true, max: 400 }],
    description: "Recherche web — serpapi/google via /api/search (connecteur déclaré, clé serveur)." },
  // ── applications : interne Kelyos (fenêtre du bureau) vs externe OS ──
  // `app.open` = local : ouvrir une fenêtre du bureau ne touche ni le poste
  // ni une donnée — zéro risque, exécution immédiate côté client.
  { id: "app.open", family: "applications", status: "local",
    params: [{ name: "app", required: true, max: 64 }],
    description: "Ouvre une application INTERNE du bureau Kelyos (mail, agenda, CRM, ERP, fichiers, notes, production, code, terminal, paramètres…)." },
  // `app.close` = local : fermer une fenêtre du bureau — même justification
  // qu'`app.open`, zéro risque, exécution immédiate côté client.
  { id: "app.close", family: "applications", status: "local",
    params: [{ name: "app", required: true, max: 64 }],
    description: "Ferme la fenêtre d'une application INTERNE du bureau Kelyos (mail, agenda, CRM, ERP, fichiers, notes…)." },
  // `os.app.open` = gouverné os:execute : lancer un programme EXTERNE via
  // l'agent OS — la session doit porter os:execute (rejet franc sinon).
  { id: "os.app.open", family: "applications", status: "governed",
    // max 260 (MAX_PATH) : l'audit T102 (specs/065) a résolu des alias en
    // chemins absolus vérifiés — la borne 64 rejetterait ces cibles.
    params: [{ name: "app", required: true, max: 260 }],
    description: "Ouvre un programme EXTERNE du poste via l'agent OS (ex. notepad, chrome) — exige os:execute et #09." },
  { id: "os.file.read", family: "fichiers", status: "governed",
    params: [{ name: "path", required: true, max: 400 }],
    description: "Lit un fichier autorisé (périmètre borné, deny-list credentials)." },
  // T030 — saisie UI bornée : la fenêtre cible est EXIGÉE (jamais de frappe
  // dans le vide) et la classe `type` impose la confirmation renforcée.
  { id: "os.ui.type", family: "applications", status: "governed",
    params: [{ name: "app", required: true, max: 64 }, { name: "text", required: true, max: 500 }],
    description: "Tape un texte borné dans une fenêtre désignée (pywinauto — confirmation renforcée)." },
  // specs/065 FR-003 — couverture agent du poste :
  { id: "os.window.list", family: "applications", status: "governed",
    params: [{ name: "filter", required: false, max: 64 }],
    description: "Liste les fenêtres visibles du poste (titres bornés, filtre optionnel) — lecture OS." },
  { id: "os.ui.key", family: "applications", status: "governed",
    params: [{ name: "app", required: true, max: 64 }, { name: "key", required: true, max: 16 }],
    description: "Envoie UNE touche bornée (enter, tab, esc, backspace, flèches, espace…) dans une fenêtre désignée — confirmation renforcée." },
  // ── connecteurs MCP externes (B5) — déclarés, exécution phase 3 ──
  { id: "mcp.connector.call", family: "applications", status: "declared",
    params: [{ name: "connector", required: true, max: 64 }, { name: "tool", required: true, max: 128 }, { name: "args", required: false, max: 2000 }],
    description: "Appelle un outil d'un connecteur MCP déclaré (Gmail, Notion, GitHub…) — catalogue appconnectors." },
  // ── consentement #09 : le modèle ENTEND le « oui »/« non » (l'API realtime
  //    ne fournit pas de transcription ici — le modèle est l'oreille) et
  //    résout la proposition en attente via ce intent borné. Le client
  //    vérifie que l'approbation correspond à la proposition pendante. ──
  { id: "consent.resolve", family: "systeme", status: "local",
    params: [{ name: "decision", required: true, max: 10 }, { name: "approvalId", required: true, max: 64 }],
    description: "Résout la proposition #09 en attente après un « oui » (approve) ou « non » (deny) de l'utilisateur." },
  // ── système : infos locales bornées ──
  { id: "system.info", family: "systeme", status: "local",
    params: [],
    description: "État des moteurs locaux (llama-server, Ollama, VAD) — lecture seule." },
];

export function voiceTool(id: string): VoiceTool | undefined {
  return VOICE_CATALOGUE.find((t) => t.id === id);
}

/**
 * Nom d'appel realtime : les function names OpenAI/realtime n'acceptent pas
 * les points — `memory.remember` devient `memory_remember`. Le pont
 * `decideToolCall` re-normalise `_` → `.` avant lookup.
 */
export function voiceCallName(id: string): string {
  return id.replace(/\./g, "_");
}

/** Retrouve un intent depuis un nom d'appel realtime (`memory_remember` → `memory.remember`). */
export function voiceToolByCallName(callName: string): VoiceTool | undefined {
  return voiceTool(callName.replace(/_/g, "."));
}

/**
 * Déclarations `tools` au format Realtime API — construites UNIQUEMENT depuis
 * le catalogue fermé. Envoyées dans `session.update` : le modèle peut alors
 * émettre de vrais `function_call`, que `toolcall-bridge` re-valide de toute
 * façon (défense en profondeur — la déclaration n'est jamais une autorisation).
 */
export function voiceToolDefinitions(): Array<Record<string, unknown>> {
  return VOICE_CATALOGUE.map((t) => ({
    type: "function",
    name: voiceCallName(t.id),
    description: t.description,
    parameters: {
      type: "object",
      properties: Object.fromEntries(
        t.params.map((p) => [p.name, { type: "string", description: p.name, ...(p.max ? { maxLength: p.max } : {}) }]),
      ),
      required: t.params.filter((p) => p.required).map((p) => p.name),
      additionalProperties: false,
    },
  }));
}

/** Liste des intents qu'un rôle peut émettre (filtre par statut). */
export function catalogueFor(status?: VoiceToolStatus): readonly VoiceTool[] {
  return status ? VOICE_CATALOGUE.filter((t) => t.status === status) : VOICE_CATALOGUE;
}

/**
 * Échec de validation STRUCTURÉ (T023) : `reason` reste la phrase historique,
 * `field`/`code` permettent à la clarification bornée de nommer le champ
 * attendu au lieu de rejeter sec. `unknown-param` n'est PAS clarifiable :
 * c'est une erreur du modèle, pas une information manquante chez l'humain.
 */
export type VoiceParamFailureCode = "missing" | "invalid" | "too-long" | "unknown-param";

export interface VoiceParamFailure {
  code: VoiceParamFailureCode;
  field?: string;
  reason: string;
}

export type VoiceParamResult =
  | { ok: true; params: Record<string, string> }
  | { ok: false; failure: VoiceParamFailure; reason: string };

/**
 * Valide les paramètres d'un appel contre la déclaration — jamais de
 * confiance au modèle : bornes de longueur, params requis, clés inconnues
 * rejetées (contrairement à connectors qui les ignorent — ici on est strict).
 */
export function validateVoiceParams(
  tool: VoiceTool,
  params: Record<string, unknown>,
): VoiceParamResult {
  const fail = (code: VoiceParamFailureCode, field: string | undefined, reason: string): VoiceParamResult => ({
    ok: false,
    failure: { code, field, reason },
    reason,
  });
  const allowed = new Set(tool.params.map((p) => p.name));
  for (const k of Object.keys(params)) {
    if (!allowed.has(k)) return fail("unknown-param", k, `paramètre inconnu: ${k}`);
  }
  const out: Record<string, string> = {};
  for (const p of tool.params) {
    const raw = params[p.name];
    if (raw === undefined || raw === null || raw === "") {
      if (p.required) return fail("missing", p.name, `paramètre requis manquant: ${p.name}`);
      continue;
    }
    const v = String(raw).trim();
    if (v.length === 0) {
      if (p.required) return fail("invalid", p.name, `paramètre requis vide: ${p.name}`);
      continue;
    }
    if (p.max !== undefined && v.length > p.max) return fail("too-long", p.name, `paramètre trop long: ${p.name}`);
    out[p.name] = v;
  }
  return { ok: true, params: out };
}
