/**
 * Feature 024 (P059) — interpréteur de commande vocale, module PUR.
 *
 * Une commande qui PILOTE ne peut pas être devinée : un modèle peut inventer une intention,
 * une grammaire fermée ne le peut pas. Ce module transforme donc une phrase française en
 * **intention typée** selon des règles ordonnées, sans réseau, sans horloge, sans aléa, sans
 * import React/store/DOM. Le même module sert la voix, la commande écrite et la preuve live —
 * c'est ce qui garantit que les trois chemins disent la même chose.
 *
 * Trois choix qui comptent (spec 024, D1/D3/D4) :
 *   - `kind` est une liste FERMÉE : aucune autre intention ne peut être produite ;
 *   - l'exécution est REFUSÉE, pas devinée : la voix crée une mission, elle ne lance rien ;
 *   - la clé d'idempotence est DÉRIVÉE du contenu : un rejeu de la même phrase ne crée pas
 *     une seconde mission (l'arbitre reste le serveur, via `findByIdempotencyKey`).
 */
import { APP_MAP, APPS, type AppId } from "@/lib/apps";

export const VOICE_COMMAND_KINDS = [
  "mission.create",
  "app.open",
  "mail.read",
  "mail.reply",
  "mail triage",
  "mail.agenda",
  "mission.execute",
  "help",
  "unknown",
] as const;
export type VoiceCommandKind = (typeof VOICE_COMMAND_KINDS)[number];

/** Borne identique à `MissionCreateSchema` : au-delà, le serveur refuserait. On refuse avant. */
export const VOICE_REQUEST_MAX = 4000;

/** Longueur minimale d'une demande : en dessous, il n'y a pas de mission, il y a un mot. */
export const VOICE_REQUEST_MIN = 3;

export interface VoiceCommand {
  kind: VoiceCommandKind;
  /** Texte normalisé (sans accents) : sert de preuve, jamais prononcé tel quel. */
  text: string;
  /** Demande de mission, accents et casse d'origine conservés. */
  request?: string;
  appId?: AppId;
  /** Libellé français de l'intention reconnue. */
  label: string;
  /** Fragment qui a déclenché la règle (traçabilité de l'interprétation). */
  matched?: string;
  /** Motif d'un refus, en français. */
  reason?: string;
}

/**
 * Issue d'une commande vocale RÉELLEMENT traitée (spec 024, §7 du contrat).
 *
 * Le nom des statuts est délibérément pauvre : `created` n'est rendu qu'après une
 * **relecture** du noyau, et un refus serveur reste un `error` portant le message du
 * serveur mot pour mot. Aucun statut ne dit « exécuté » : la voix n'exécute pas.
 */
export type VoiceOutcomeStatus = "created" | "opened" | "help" | "refused" | "error";

export interface VoiceOutcome {
  status: VoiceOutcomeStatus;
  /** La commande interprétée — rendue même en cas de refus, pour la trace à l'écran. */
  command: VoiceCommand;
  /** Message affiché ET prononcé. Jamais un message de succès pour un échec. */
  message: string;
  /** Code machine d'un refus ou d'une erreur (jamais traduit). */
  code?: string;
  /** Identifiant kernel de la mission, dès que le serveur en a créé une. */
  missionId?: string;
  /** État gouverné **relu** après création — jamais l'état supposé. */
  missionState?: string;
  appId?: AppId;
}

/** Mots d'exécution : présents avec « mission », ils déclenchent un REFUS, pas une création. */
const EXECUTE_VERBS = [
  "lance",
  "lancez",
  "lancer",
  "execute",
  "executez",
  "executer",
  "demarre",
  "demarrez",
  "demarrer",
  "relance",
  "relancez",
  "relancer",
  "approuve",
  "approuvez",
  "approuver",
  "valide",
  "validez",
  "valider",
];

const EXECUTE_VERB_SET = new Set(EXECUTE_VERBS);

const HELP_RE =
  /^(?:aide|de l'aide|help|commandes?|que peux[- ]tu faire|que sais[- ]tu faire|que puis[- ]je dire|quoi dire)\b/;

const CREATE_WITH_MISSION_RE =
  /^(?:cree|creez|creer|prepare|preparez|preparer|enregistre|enregistrez|enregistrer|fais|faites|faire|ajoute|ajoutez)\s+(?:une\s+|la\s+|ma\s+|cette\s+|nouvelle\s+)?mission\b\s*(.*)$/;

const MISSION_PREFIX_RE = /^mission\b\s*(.*)$/;

const OPEN_RE =
  /^(?:ouvre|ouvrez|ouvrir|affiche|affichez|afficher|montre|montrez|montrer)(?:[- ]moi)?\s+(.+)$|^(?:va|vas|aller)\s+sur\s+(.+)$/;

/** Listes FERMÉES : aucune application hors `AppId` ne peut être ouverte par la voix. */
export const VOICE_APP_ALIASES: Record<AppId, readonly string[]> = {
  assistant: ["assistant", "kelyos", "chat", "l'assistant"],
  agents: ["agents", "equipe", "equipe d'agents", "les agents"],
  dashboard: ["tableau de bord", "dashboard", "accueil"],
  workspaces: ["espaces", "espace", "espaces de travail", "projets", "workspace", "workspaces"],
  crm: ["crm", "contacts", "clients"],
  erp: ["facturation", "factures", "devis", "commercial", "erp"],
  code: ["code", "code runner", "editeur de code"],
  terminal: ["terminal", "console", "shell"],
  files: ["fichiers", "files"],
  notes: ["notes", "note"],
  calendar: ["agenda", "calendrier", "calendars", "rendez-vous", "rendez vous", "planning", "evenements", "événements", "event"],
  mail: ["mail", "mails", "messagerie", "courrier", "courriels", "gmail"],
  settings: ["reglages", "parametres", "settings", "preferences"],
  // 030 T023 — la douzième entrée d'une liste FERMÉE : aucune règle nouvelle, le test « toutes les
  // applications du registre sont adressables » (`commands.test.ts:177`) rougit tout seul si l'entrée
  // manque, et le libellé entendu reste dérivé de `APP_MAP` (`:275`).
  diagrammes: ["diagrammes", "diagramme", "les diagrammes", "atelier"],
  // 032 T018/T023 — la treizième entrée d'une liste FERMÉE. `"atelier"` **n'est pas revendiqué** (D-9) :
  // `diagrammes` le possède déjà et l'index est une `Map` remplie dans l'ordre de `APPS` — un alias revendiqué
  // deux fois est volé au dernier inscrit (`commands.test.ts:246` garde la collision).
  maquettes: ["maquettes", "maquette", "maquettage", "wireframes", "wireframe"],
  production: ["production", "production web", "hub", "chantier", "affaire", "deal"],
};

/** Articles et qualificatifs retirés avant de comparer une cible d'application. */
const FILLER_PREFIX =
  /^(?:l'|d'|le\s+|la\s+|les\s+|un\s+|une\s+|des\s+|de\s+la\s+|de\s+|du\s+|application\s+|app\s+|fenetre\s+|page\s+)/;

export const VOICE_HELP =
  "Je peux créer une mission, ouvrir une application, lire le courrier, trier, voir l'agenda, créer un rendez-vous ou préparer une réponse : « lis mes mails non lus », « trie mes mails », « mes rendez-vous », « crée un rendez-vous demain 10h avec Marie », « réponds ». Aucun envoi vocal. Je n'exécute jamais une mission : l'exécution reste un geste explicite.";

export const VOICE_EXECUTE_REFUSAL =
  "La voix n'exécute rien. Elle peut créer une mission ; l'exécution reste un geste explicite, depuis le tableau de bord.";

export const VOICE_UNKNOWN_REFUSAL = `Je n'ai pas compris cette commande. ${VOICE_HELP}`;

/** Minuscules, accents retirés, apostrophes unifiées, ponctuation finale ôtée, espaces compactés. */
export function normalizeVoiceText(input: string): string {
  if (typeof input !== "string") return "";
  return stripAccents(input)
    .toLowerCase()
    .replace(/[\u2018\u2019\u02bc]/g, "'")
    .trim()
    .replace(/[.,;:!?…]+$/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function stripAccents(input: string): string {
  return input.normalize("NFD").replace(/[\u0300-\u036f]/g, "");
}

/** Texte d'origine « préparé » : casse et accents conservés, ponctuation de séparation retirée. */
function prepareOriginal(input: string): string {
  return input
    .replace(/[\u2018\u2019\u02bc]/g, "'")
    .replace(/\s*:\s*/g, " ")
    .replace(/[.,;!?…]+$/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

function wordsOf(value: string): string[] {
  return value.split(" ").filter(Boolean);
}

/**
 * Retrouve la partie « demande » dans le texte d'ORIGINE : le nombre de mots consommés par la
 * règle est déduit de la forme normalisée, puis appliqué au texte original — les accents et la
 * casse de la demande sont ainsi conservés sans que la règle ait à les connaître.
 */
function tailOfOriginal(original: string, normalized: string, normalizedTail: string): string {
  const consumed = wordsOf(normalized).length - wordsOf(normalizedTail).length;
  return wordsOf(original).slice(consumed).join(" ").trim();
}

let aliasIndex: Map<string, AppId> | null = null;

function aliases(): Map<string, AppId> {
  if (aliasIndex) return aliasIndex;
  const index = new Map<string, AppId>();
  for (const app of APPS) {
    for (const alias of VOICE_APP_ALIASES[app.id]) {
      index.set(normalizeVoiceText(alias), app.id);
    }
  }
  aliasIndex = index;
  return index;
}

/** Résout une cible d'application par liste fermée. `null` = inconnue (aucune supposition). */
export function resolveVoiceApp(raw: string): AppId | null {
  let candidate = normalizeVoiceText(raw);
  for (let i = 0; i < 4; i += 1) {
    const next = candidate.replace(FILLER_PREFIX, "");
    if (next === candidate) break;
    candidate = next;
  }
  if (!candidate) return null;
  return aliases().get(candidate) ?? null;
}

/** Noms d'applications disponibles, pour un refus qui informe sans inventer. */
export function voiceAppCatalogue(): string {
  return APPS.map((a) => a.name).join(", ");
}

/** Libellé français d'un état gouverné — un état inconnu est rendu tel quel, jamais embelli. */
const STATE_LABELS: Record<string, string> = {
  queued: "en file d'attente",
  running: "en cours",
  awaiting_approval: "en attente de décision",
  completed: "terminée",
  failed: "échouée",
  cancelled: "annulée",
};

export function governedStateLabel(state: string): string {
  return STATE_LABELS[state] ?? state;
}

export function parseVoiceCommand(input: string): VoiceCommand {
  const original = prepareOriginal(typeof input === "string" ? input : "");
  const text = normalizeVoiceText(original);

  if (!text) {
    return {
      kind: "unknown",
      text: "",
      label: "Commande vide",
      reason: "Aucune commande n'a été reçue. Dites « aide » pour connaître les formes comprises.",
    };
  }

  if (/^(?:lis|lire|lis-moi) (?:mes|les) (?:mails|emails|courriels|messages)(?: (?:non lus|importants|suivis))?$/.test(text)) {
    return { kind: "mail.read", text, appId: "mail", label: "Lire mes mails" };
  }
  if (/^reponds(?: (?:a ce mail|au mail|a ce message))?$/.test(text)) {
    return { kind: "mail.reply", text, appId: "mail", label: "Préparer une réponse" };
  }
  if (/^(?:trie|classe|archive|corbeille|supprime|etoile|marque) (?:mes |les |ce |cet |cette )?(?:mails|courriels|messages|mail)(?: (?:lus|non lus|suivis|importants|en spam|a la corbeille))?$/.test(text)) {
    return { kind: "mail triage", text, appId: "mail", label: "Trier le courrier" };
  }
  const agendaCreate = /^(?:cree|creez|creer|ajoute|ajoutez|ajouter|planifie|planifiez|planifier)\s+(?:un\s+|une\s+)?(?:rendez-vous|rendez vous|reunion|evenement|event)\b(.*)$/.exec(text);
  if (agendaCreate) {
    return { kind: "mail.agenda", text, appId: "calendar", label: "Créer un rendez-vous", matched: agendaCreate[1]?.trim() || agendaCreate[0], request: (agendaCreate[1] ?? "").trim() || undefined };
  }
  const agendaCancel = /^(?:supprime|supprimez|supprimer|annule|annulez|annuler|deplace|deplacez|deplacer|reporte|reportez|reporter)\s+(?:le\s+|la\s+|l'|mon\s+|ma\s+)?(?:rendez-vous|rendez vous|reunion|evenement|event)\b(.*)$/.exec(text);
  if (agendaCancel) {
    return { kind: "mail.agenda", text, appId: "calendar", label: "Gérer un rendez-vous", matched: agendaCancel[1]?.trim() || agendaCancel[0], request: (agendaCancel[1] ?? "").trim() || undefined };
  }
  if (/^(?:agenda|calendrier|prochains rendez-vous|mes rendez-vous|mon planning|ouvre l'agenda|ouvre le calendrier|affiche l'agenda|montre l'agenda|voir l'agenda)(?: (?:de |du |de la )?(?:demain|cette semaine|semaine prochaine))?$/.test(text)) {
    return { kind: "mail.agenda", text, appId: "calendar", label: "Voir l'agenda" };
  }

  // 1. Aide — avant tout, pour qu'« aide » ne soit jamais interprété comme une cible.
  const help = HELP_RE.exec(text);
  if (help) {
    return { kind: "help", text, label: "Aide", matched: help[0] };
  }

  // 2. Exécution — REFUS explicite, jamais une création déguisée. Le verbe doit être en TÊTE :
  //    « une mission de relance » contient « relance » sans rien demander d'exécuter, et refuser
  //    cette phrase serait aussi faux que de lancer quelque chose (défaut trouvé par le corpus).
  const firstWord = wordsOf(text)[0] ?? "";
  if (EXECUTE_VERB_SET.has(firstWord) && /\bmission\b/.test(text)) {
    return {
      kind: "mission.execute",
      text,
      label: "Exécution refusée",
      matched: firstWord,
      reason: VOICE_EXECUTE_REFUSAL,
    };
  }

  // 3. Création d'une mission — verbe + « mission » + demande.
  const create = CREATE_WITH_MISSION_RE.exec(text);
  if (create) {
    return creationOf(text, original, create[1], wordsOf(text)[0] ?? "mission");
  }

  // 3 bis. Forme directe « mission : … ».
  const prefixed = MISSION_PREFIX_RE.exec(text);
  if (prefixed) {
    return creationOf(text, original, prefixed[1], "mission");
  }

  // 4. Ouverture d'une application — liste fermée.
  const open = OPEN_RE.exec(text);
  if (open) {
    const target = (open[1] ?? open[2] ?? "").trim();
    const appId = resolveVoiceApp(target);
    if (appId) {
      return {
        kind: "app.open",
        text,
        appId,
        label: `Ouvrir ${APP_MAP[appId].name}`,
        matched: target,
      };
    }
    return {
      kind: "unknown",
      text,
      label: "Application inconnue",
      matched: target,
      reason: `Je ne connais pas « ${tailOfOriginal(original, text, target) || target} ». Applications disponibles : ${voiceAppCatalogue()}.`,
    };
  }

  // 5. Tout le reste : refus + aide. Le dialogue n'est PAS déclenché automatiquement (D1).
  return { kind: "unknown", text, label: "Commande non comprise", reason: VOICE_UNKNOWN_REFUSAL };
}

/** Un connecteur en tête n'est pas la mission : « pour », « de », « afin de » sont des liants. */
function stripConnector(value: string): string {
  return value.replace(/^(?:pour\s+|de\s+|d'|a\s+|afin\s+de\s+|afin\s+d')/i, "").trim();
}

function creationOf(text: string, original: string, normalizedTail: string, matched: string): VoiceCommand {
  const request = stripConnector(tailOfOriginal(original, text, normalizedTail));
  if (request.length < VOICE_REQUEST_MIN) {
    return {
      kind: "unknown",
      text,
      label: "Mission sans contenu",
      matched,
      reason: "La mission n'a pas de contenu. Dites par exemple « crée une mission pour vérifier les relances ».",
    };
  }
  if (request.length > VOICE_REQUEST_MAX) {
    return {
      kind: "unknown",
      text,
      label: "Mission trop longue",
      matched,
      reason: `La demande dépasse la borne du serveur (${VOICE_REQUEST_MAX} caractères) : elle n'est pas tronquée en silence.`,
    };
  }
  return {
    kind: "mission.create",
    text,
    request,
    label: "Créer une mission",
    matched,
  };
}

/**
 * Clé d'idempotence DÉRIVÉE du contenu : la même demande rend la même clé, donc le serveur rend
 * la même mission (aucun second événement `created`). Empreinte 64 bits sans crypto ni BigInt :
 * la clé n'est pas un secret, elle n'a qu'à être stable et discriminante.
 */
export function voiceIdempotencyKey(command: VoiceCommand): string {
  const seed = `${command.kind}|${normalizeVoiceText(command.request ?? "")}`;
  return `voix-${hash64(seed)}`;
}

function hash64(text: string): string {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (h2 >>> 0).toString(16).padStart(8, "0") + (h1 >>> 0).toString(16).padStart(8, "0");
}
