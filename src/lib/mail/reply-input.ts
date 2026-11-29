/**
 * KelyOS — parsing borné des entrées de `POST /api/mail/reply`.
 *
 * Extrait de la route (Phase C durcissement) : Next.js 16 exige qu'un fichier
 * de route n'exporte que les handlers HTTP et la config — `parseReplyInput`
 * et `bareAddress` vivent donc ici, testables sans charger la route.
 */
import { KernelError } from "@/lib/kernel/errors";
import { parseAddress } from "@/lib/mail/recipients";

export interface ReplyInput {
  accountId?: string; messageId?: string; body: string;
  to?: string[]; cc?: string[]; subject?: string;
  mode: "draft" | "review" | "send" | "compose-review" | "compose-send"; confirmed: boolean; reviewToken?: string;
}

export function parseReplyInput(raw: unknown): ReplyInput {
  const b = (typeof raw === "object" && raw !== null ? raw : {}) as Record<string, unknown>;
  if (typeof b.body !== "string" || !b.body.trim() || b.body.length > 20000) throw KernelError.invalidInput("Corps vide ou supérieur à 20 000 caractères.");
  const mode = b.mode === undefined ? "draft" : b.mode;
  if (mode !== "draft" && mode !== "review" && mode !== "send" && mode !== "compose-review" && mode !== "compose-send") throw KernelError.invalidInput("Mode attendu : draft, review, send, compose-review, compose-send.");
  if (b.accountId !== undefined && (typeof b.accountId !== "string" || !b.accountId)) throw KernelError.invalidInput("Compte invalide.");
  const compose = mode === "compose-review" || mode === "compose-send";
  if (!compose) {
    if (typeof b.messageId !== "string" || !b.messageId.trim() || b.messageId.length > 256) throw KernelError.invalidInput("`messageId` requis et borné.");
  } else {
    const to = Array.isArray(b.to) ? b.to : [];
    if (to.length === 0 || to.length > 10 || !to.every((a) => typeof a === "string")) throw KernelError.invalidInput("1 à 10 destinataires requis.");
    for (const a of to) if (!parseAddress(String(a)).ok) throw KernelError.invalidInput(`Destinataire invalide : ${a}.`);
    const cc = Array.isArray(b.cc) ? b.cc : [];
    if (cc.length > 10 || !cc.every((a) => typeof a === "string")) throw KernelError.invalidInput("Cc invalide (10 max).");
    for (const a of cc) if (!parseAddress(String(a)).ok) throw KernelError.invalidInput(`Cc invalide : ${a}.`);
    if (typeof b.subject !== "string" || !b.subject.trim() || b.subject.length > 500) throw KernelError.invalidInput("Objet requis (500 max).");
    for (const s of [...to, ...cc, b.subject as string]) if (/[\r\n]/.test(String(s))) throw KernelError.invalidInput("Saut de ligne refusé dans un en-tête.");
  }
  if ((mode === "send" || mode === "compose-send") && (b.confirmed !== true || typeof b.reviewToken !== "string")) throw KernelError.invalidInput("Relisez puis validez explicitement avant envoi.");
  // Réponse : aucun destinataire/objet fourni par le client (ils viennent du message d'origine relu serveur).
  // Nouveau message : destinataires + objet fournis, messageId absent.
  if (!compose && (b.to !== undefined || b.cc !== undefined || b.subject !== undefined)) {
    throw KernelError.invalidInput("Réponse : destinataires et objet interdits — ils viennent du message d'origine.");
  }
  if (compose && b.messageId !== undefined) throw KernelError.invalidInput("Nouveau message : `messageId` interdit — utilisez la réponse pour répondre dans un fil.");
  return {
    accountId: b.accountId as string | undefined,
    messageId: compose ? undefined : (b.messageId as string).trim(),
    body: b.body, to: compose ? (b.to as string[]) : undefined,
    cc: compose ? (b.cc as string[]) : undefined,
    subject: compose ? (b.subject as string) : undefined,
    mode, confirmed: b.confirmed === true, reviewToken: typeof b.reviewToken === "string" ? b.reviewToken : undefined,
  };
}

export function bareAddress(header: string): string { return (header.match(/<([^>]+)>/)?.[1] ?? header).trim(); }
