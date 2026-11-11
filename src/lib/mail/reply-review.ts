import { createHash, randomUUID } from "node:crypto";
import { KernelError } from "@/lib/kernel/errors";
export interface ReplyReview {
  tenantId: string; principalId: string; accountId: string; messageId: string;
  body: string; to: string; subject: string; from: string;
  threadId: string; inReplyTo?: string; references?: string;
}
/** Accords éphémères : un redémarrage invalide les revues, jamais de reprise automatique. */
const reviews = new Map<string, { value: ReplyReview; expires: number; state: "ready" | "claimed" }>();
const digest = (value: string) => createHash("sha256").update(value).digest("hex");
export function issueReplyReview(value: ReplyReview, now = Date.now()): string {
  for (const [key, entry] of reviews) if (entry.expires <= now) reviews.delete(key);
  if (reviews.size >= 500) throw KernelError.unavailable("Trop de revues en cours. Réessayez plus tard.");
  const token = randomUUID();
  reviews.set(token, { value: { ...value }, expires: now + 10 * 60_000, state: "ready" });
  return token;
}
/** Claim synchrone avant tout appel réseau : un jeton est utilisable une seule fois. */
export function claimReplyReview(token: string, expected: Pick<ReplyReview, "tenantId" | "principalId" | "accountId" | "messageId" | "body">, now = Date.now()): ReplyReview {
  const entry = reviews.get(token);
  if (!entry || entry.expires <= now || entry.state !== "ready") throw KernelError.invalidInput("Validation absente, expirée ou déjà utilisée. Aucun rejeu d’envoi automatique.");
  const v = entry.value;
  if (v.tenantId !== expected.tenantId || v.principalId !== expected.principalId || v.accountId !== expected.accountId || v.messageId !== expected.messageId || digest(v.body) !== digest(expected.body)) {
    throw KernelError.invalidInput("La revue ne correspond pas à ce compte, ce message ou ce texte. Relisez la réponse.");
  }
  entry.state = "claimed";
  return { ...v };
}
export function resetReplyReviews(): void { reviews.clear(); }
