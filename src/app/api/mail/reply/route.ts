import { NextRequest } from "next/server";
import { baseContext, runGuarded } from "@/lib/kernel/http";
import { resolveAuth, requireScope } from "@/lib/kernel/auth";
import { defaultStore } from "@/lib/kernel/store";
import { assertTrustedOrigin, sessionBearer } from "@/lib/kernel/cookies";
import { KernelError } from "@/lib/kernel/errors";
import { SCOPE } from "@/lib/kernel/types";
import { encodeRaw, getMessage, gmailFetch, sendMessage, sendNewMessage, type GmailOutcome } from "@/lib/mail/gmail";
import { readAccountSecret } from "@/lib/mail/repository-accounts";
import { withAccessToken } from "@/lib/mail/session-token";
import { claimReplyReview, issueReplyReview, type ReplyReview } from "@/lib/mail/reply-review";
import { bareAddress, parseReplyInput } from "@/lib/mail/reply-input";
import { parseAddress } from "@/lib/mail/recipients";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  return runGuarded(baseContext(req), async c => {
    assertTrustedOrigin(req);
    const auth = await resolveAuth(sessionBearer(req), defaultStore());
    requireScope(auth.principal, SCOPE.mailWrite); c.auth = auth;
    const input = parseReplyInput(await req.json().catch(() => { throw KernelError.invalidInput("JSON invalide."); }));
    const secret = await readAccountSecret({ tenantId: auth.tenant.id, accountId: input.accountId });
    const compose = input.mode === "compose-review" || input.mode === "compose-send";
    const messageId = input.messageId ?? `compose:${(input.to ?? []).join(",")}:${input.subject ?? ""}`;
    const identity = { tenantId: auth.tenant.id, principalId: auth.principal.id, accountId: secret.id, messageId, body: input.body };
    // Consommation avant réseau ; ni refresh ni send ne sont retentés sur résultat ambigu.
    const approved = input.mode === "send" || input.mode === "compose-send" ? claimReplyReview(input.reviewToken!, identity) : null;
    const result = await withAccessToken<Record<string, unknown>>(secret, { tenantId: auth.tenant.id, fetchImpl: fetch }, async accessToken => {
      let args: ReplyReview;
      if (approved) args = approved;
      else if (compose) {
        const to = (input.to ?? []).map((a) => parseAddress(a)).filter((v) => v.ok).map((v) => (v as { ok: true; email: string }).email);
        if (to.length === 0) throw KernelError.invalidInput("Aucun destinataire valide.");
        args = { ...identity, to: to.join(", "), from: secret.email, subject: input.subject!, threadId: "" };
      } else {
        const original = await getMessage(accessToken, input.messageId!, { fetchImpl: fetch });
        if (!original.ok) return original;
        const to = bareAddress(original.value.from);
        if (!parseAddress(to).ok) throw KernelError.invalidInput("Expéditeur illisible : réponse refusée.");
        // Aucun identifiant interne Gmail n'est employé comme Message-ID RFC.
        const rfc = original.value.rfcMessageId;
        if (!rfc || !/^<[^<>\s]+@[^<>\s]+>$/.test(rfc)) throw KernelError.invalidInput("Message-ID d’origine absent ou invalide : réponse dans le fil impossible.");
        const subject = /^re:/i.test(original.value.subject) ? original.value.subject : `Re: ${original.value.subject}`;
        if (/[\r\n]/.test(subject)) throw KernelError.invalidInput("Objet d’origine invalide.");
        args = { ...identity, to, from: secret.email, subject, threadId: original.value.threadId, inReplyTo: rfc, references: [...(original.value.references?.match(/<[^<>\s]+@[^<>\s]+>/g) ?? []), rfc].slice(-20).join(" ") };
      }
      if (input.mode === "review") return { ok: true, value: { token: issueReplyReview(args), to: args.to, subject: args.subject, mode: "review" } };
      if (input.mode === "compose-review") return { ok: true, value: { token: issueReplyReview(args), to: args.to, subject: args.subject, mode: "compose-review", compose: true } };
      if (input.mode === "draft") {
        const draft = await gmailFetch<{ id: string }>("/users/me/drafts", accessToken, { fetchImpl: fetch }, { method: "POST", body: { message: { raw: encodeRaw(args), threadId: args.threadId || undefined } } });
        if (!draft.ok) return draft;
        return { ok: true, value: { id: draft.value.id, threadId: args.threadId, mode: "draft" } };
      }
      if (input.mode === "compose-send") {
        const sent = await sendNewMessage(accessToken, { from: secret.email, to: args.to.split(",").map((s) => s.trim()), subject: args.subject, body: input.body }, { fetchImpl: fetch });
        if (!sent.ok) return sent;
        return { ok: true, value: { ...sent.value, mode: "compose-send" } };
      }
      const sent = await sendMessage(accessToken, args, { fetchImpl: fetch });
      if (!sent.ok) return sent;
      return { ok: true, value: { ...sent.value, mode: "send" } };
    });
    if (!result.ok) {
      const failure = result as Extract<GmailOutcome<unknown>, { ok: false }>;
      if (input.mode === "send" || input.mode === "compose-send") throw KernelError.unavailable("Envoi non confirmé. Vérifiez les messages envoyés dans Gmail avant toute nouvelle action ; cette validation est consommée.");
      if (failure.code === "reauth_required") throw KernelError.unauthorized("Autorisation Gmail expirée : reconnectez cette boîte.");
      if (failure.code === "not_found") throw KernelError.notFound("Message d’origine introuvable.");
      throw KernelError.unavailable(`Gmail indisponible (${failure.code}).`);
    }
    return result.value;
  });
}
