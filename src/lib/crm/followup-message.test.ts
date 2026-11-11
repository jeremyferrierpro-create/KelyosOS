/**
 * specs/044 E6·T021 — le **contrat** du message de relance. Module PUR, et surtout : module muet.
 *
 * Rien ici n'appelle un SMTP, n'écrit en base ni ne décide d'envoyer. Le module rend la **matière**
 * d'une ligne d'outbox (`sujet`, `corps`, `dedupeKey`), que la route gouvernée ira proposer à un
 * humain. `mail/transport.ts` porte le verdict `blocked` mesuré (0 code SMTP dans le dépôt) ; ce
 * fichier-là n'a pas à savoir qu'une relance existe.
 */
import { describe, expect, it } from "vitest";

import { MAX_BODY_LEN, MAX_SUBJECT_LEN } from "@/lib/mail/limits";
import { buildRelanceMessage } from "./followup-message";

const FAITS = {
  dealId: "d16a0000-0000-4000-8000-000000000044",
  dealTitle: "Refonte du site Kelyos",
  stage: "relance_1",
  templateCode: "relance_devis",
  dueOn: "2026-11-10",
  contactName: "Camille Martin",
  documentNumber: "DE-2026-0007",
};

describe("buildRelanceMessage — la matière d'une ligne d'outbox, et rien de plus", () => {
  it("rend le même texte deux appels sur les mêmes faits", () => {
    const premier = buildRelanceMessage(FAITS);
    const second = buildRelanceMessage({ ...FAITS });
    expect(premier.ok).toBe(true);
    if (!premier.ok || !second.ok) return;
    expect(premier.message.subject).toBe(second.message.subject);
    expect(premier.message.body).toBe(second.message.body);
    expect(premier.dedupeKey).toBe(second.dedupeKey);
    expect(premier.message.subject.length).toBeLessThanOrEqual(MAX_SUBJECT_LEN);
    expect(premier.message.body.length).toBeLessThanOrEqual(MAX_BODY_LEN);
    expect(premier.message.body).toContain("DE-2026-0007");
    expect(premier.message.subject).toContain("Camille Martin");
  });

  it("refuse un modèle hors liste, une date qui n'existe pas et un identifiant vide", () => {
    expect(buildRelanceMessage({ ...FAITS, templateCode: "relance_4" })).toMatchObject({
      ok: false,
      reason: "template_unknown",
    });
    expect(buildRelanceMessage({ ...FAITS, dueOn: "2026-02-30" })).toMatchObject({
      ok: false,
      reason: "invalid_facts",
    });
    expect(buildRelanceMessage({ ...FAITS, dealId: "  " })).toMatchObject({
      ok: false,
      reason: "invalid_facts",
    });
    expect(buildRelanceMessage({ ...FAITS, documentNumber: "a".repeat(80) })).toMatchObject({
      ok: false,
      reason: "invalid_facts",
    });
  });

  it("ne charrie aucun montant : le message **pointe** le document, il ne le **redit** pas", () => {
    // Un total recopié dans un corps de message est une seconde copie d'un argent déjà gelé ailleurs.
    // Le module refuse la champ plutôt que de l'ignorer : ignorer, ce serait laisser l'appelant croire
    // qu'il a été transmis.
    const avecArgent = buildRelanceMessage({ ...FAITS, amountCents: 12_500_00 } as never);
    expect(avecArgent).toMatchObject({ ok: false, reason: "amount_not_carried" });
    const propre = buildRelanceMessage(FAITS);
    if (propre.ok) {
      expect(propre.message.body).not.toMatch(/EUR|€/);
      expect(propre.message.body).not.toMatch(/\d[\d\s]*,\d{2}/);
    }
  });

  it("refuse un caractère de contrôle et un intitulé hors borne ; la clef de déduplication porte le jour", () => {
    expect(buildRelanceMessage({ ...FAITS, contactName: "Camille\u0000Martin" })).toMatchObject({
      ok: false,
      reason: "control_chars",
    });
    expect(buildRelanceMessage({ ...FAITS, dealTitle: "t".repeat(201) })).toMatchObject({
      ok: false,
      reason: "too_long",
    });
    const rendu = buildRelanceMessage(FAITS);
    expect(rendu.ok).toBe(true);
    if (!rendu.ok) return;
    // `mail/outbox.dedupeKey` exclut volontairement le jour (un devis reréclamé le même jour est le
    // même envoi). Une relance est **datée par nature** : deux relances du même devis à deux jours
    // distincts sont deux actes distincts — le jour entre donc dans la clef, et le motif est écrit.
    expect(rendu.dedupeKey).toBe(`relance:${FAITS.dealId}:relance_devis:2026-11-10`);
  });
});
