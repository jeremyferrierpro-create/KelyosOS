import { beforeEach, describe, expect, it } from "vitest";
import { claimReplyReview, issueReplyReview, resetReplyReviews } from "./reply-review";
const value = { tenantId: "t", principalId: "p", accountId: "a", messageId: "m", body: "Bonjour", to: "a@example.com", subject: "Re: X", from: "b@example.com", threadId: "th" };
beforeEach(resetReplyReviews);
describe("049 — validation de réponse", () => {
  it("consomme une fois avant réseau", () => { const token = issueReplyReview(value, 0); expect(claimReplyReview(token, value, 1)).toEqual(value); expect(() => claimReplyReview(token, value, 2)).toThrow(); });
  it("refuse texte modifié et autre tenant", () => { const token = issueReplyReview(value, 0); expect(() => claimReplyReview(token, { ...value, body: "Autre" }, 1)).toThrow(); expect(() => claimReplyReview(token, { ...value, tenantId: "x" }, 1)).toThrow(); expect(claimReplyReview(token, value, 1)).toEqual(value); });
  it("refuse expiration et redémarrage", () => { const token = issueReplyReview(value, 0); expect(() => claimReplyReview(token, value, 600001)).toThrow(); resetReplyReviews(); expect(() => claimReplyReview(token, value, 1)).toThrow(); });
});
