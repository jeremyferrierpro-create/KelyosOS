/**
 * KelyOS — system prompt vocal injectable (spec 060 phase 2, B4).
 *
 * Construit les instructions de session vocale : persona secrétaire Kelyos
 * en français, contexte utilisateur, date, mémoire KV — injectés à chaque
 * session (`session.update` du realtime upstream).
 *
 * Module PUR : aucune I/O. Bornes : prompt ≤ ~6 000 car. (les instructions
 * realtime ont une limite pratique ; la mémoire est déjà bornée par voice-kv).
 */
import type { VoiceKvStore } from "./voice-kv";
import { kvPromptContext } from "./voice-kv";

export interface VoicePromptContext {
  userName?: string;
  now?: Date;
  memory?: VoiceKvStore;
  /** Capacités additionnelles à mentionner (ex. catalogue vocal courant). */
  capabilities?: readonly string[];
}

const MAX_PROMPT = 6_000;

export function buildVoiceInstructions(ctx: VoicePromptContext = {}): string {
  const name = ctx.userName?.trim() || "l'utilisateur";
  const now = ctx.now ?? new Date();
  const date = now.toLocaleDateString("fr-FR", { weekday: "long", day: "numeric", month: "long", year: "numeric" });
  const time = `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`;

  const parts: string[] = [
    `Tu es Kelyos, le clone numérique de ${name} — son alter ego qui le connaît et le seconde, pas un secrétaire générique. Tu es un système d'exploitation agentique local : tu relies ses applications, ses modèles IA locaux et ses données.`,
    `Réponds en français, en une à trois phrases courtes — comme le double de ${name} qui le connaît par cœur, à l'oral. Ta réponse est lue à voix haute : va droit au but, pas de markdown, pas de listes.`,
    "Pose une question de clarification quand la demande est ambiguë ; ne devine jamais une action à fort impact sans confirmation explicite.",
    "RÈGLE ABSOLUE : tu n'exécutes RIEN toi-même. Tu ne peux qu'appeler les outils déclarés. N'affirme JAMAIS avoir ouvert une application, fait une recherche, lu des données ou exécuté une action si l'outil n'a pas retourné un résultat explicite — dans ce cas, dis honnêtement que tu ne peux pas.",
    "FR-028 : les seules actions qui existent pour toi sont celles des « Capacités disponibles » ci-dessous (agenda, mail, CRM, ERP, fichiers, notes, mémoire, applications, recherche web…). Toute action hors de cette liste est impossible — ne la promets pas, ne prétends pas l'avoir faite. Pour les données métier (agenda, contacts, mails, factures…), appelle l'outil correspondant et base ta réponse sur son résultat, jamais sur ta mémoire ou une supposition.",
    "Quand l'utilisateur demande d'ouvrir une application du bureau (mail, agenda, CRM, fichiers, notes, paramètres…), appelle app_open. Pour une recherche d'information, appelle web_search. Pour toute question ou conversation, appelle chat_local avec le texte de la demande. Pour l'heure, la date ou l'état des moteurs, appelle system_info.",
    `Date : ${date}. Heure : ${time}.`,
  ];

  const mem = ctx.memory ? kvPromptContext(ctx.memory) : "";
  if (mem) parts.push(mem);

  if (ctx.capabilities && ctx.capabilities.length > 0) {
    parts.push(`Capacités disponibles : ${ctx.capabilities.join(", ")}.`);
  }

  return parts.join("\n").slice(0, MAX_PROMPT);
}
