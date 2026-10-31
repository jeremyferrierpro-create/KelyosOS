/**
 * Feature 016 — dépôt CRM, sur la SEULE propriété que les contrats de route ne peuvent
 * pas voir : la classification des erreurs PostgreSQL.
 *
 * Origine de ce fichier : la preuve live a rendu un **500** là où un doublon d'e-mail
 * devait répondre 409. Cause réelle — Drizzle relance l'erreur du pilote Neon dans un
 * `DrizzleQueryError` et le code `23505` vit sur `.cause`, pas à la racine. Les tests de
 * route moquaient le dépôt et ne pouvaient donc pas l'attraper ; celui-ci fixe la règle.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";

const insertReturning = vi.fn();

vi.mock("@/lib/db", () => ({
  getDb: () => ({
    insert: () => ({
      values: () => ({ returning: insertReturning }),
    }),
    update: () => ({
      set: () => ({ where: () => ({ returning: insertReturning }) }),
    }),
  }),
}));

import { createContact, updateContact } from "./repository";
import { KernelError } from "@/lib/kernel/errors";

/** Reproduit exactement la forme observée en base : erreur emballée par Drizzle. */
function wrapped(code: string, message: string) {
  const driver = Object.assign(new Error(message), { code });
  const drizzle = new Error(`Failed query: insert into "crm_contacts" …`, { cause: driver });
  return Object.assign(drizzle, { name: "DrizzleQueryError" });
}

beforeEach(() => {
  insertReturning.mockReset();
});

describe("createContact — classification des erreurs", () => {
  it("un 23505 emballé par Drizzle devient un conflit métier (409), pas un incident", async () => {
    insertReturning.mockRejectedValue(wrapped("23505", 'duplicate key value violates unique constraint "crm_contacts_tenant_email_unique"'));
    const err = await createContact("tA", { name: "Jean Martin", email: "jean@acme.fr" }, "pA").catch((e: unknown) => e);

    expect(err).toBeInstanceOf(KernelError);
    const kernel = err as KernelError;
    expect(kernel.code).toBe("conflict");
    expect(kernel.status).toBe(409);
    expect(kernel.publicMessage).toMatch(/existe déjà dans cet espace/);
  });

  it("un 23505 à la racine est reconnu de la même façon", async () => {
    insertReturning.mockRejectedValue(Object.assign(new Error("dup"), { code: "23505" }));
    const err = await createContact("tA", { name: "Jean Martin" }, null).catch((e: unknown) => e);
    expect((err as KernelError).code).toBe("conflict");
  });

  it("un 23503 (clé étrangère) N'EST PAS présenté comme un doublon", async () => {
    insertReturning.mockRejectedValue(wrapped("23503", "insert or update violates foreign key constraint"));
    const err = await createContact("tA", { name: "Jean Martin" }, null).catch((e: unknown) => e);
    expect(err).not.toBeInstanceOf(KernelError);
    expect((err as Error).message).toContain("Failed query");
  });

  it("une erreur sans code remonte telle quelle (aucun refus inventé)", async () => {
    const boom = new Error("connexion perdue");
    insertReturning.mockRejectedValue(boom);
    const err = await createContact("tA", { name: "Jean Martin" }, null).catch((e: unknown) => e);
    expect(err).toBe(boom);
  });
});

describe("updateContact — même règle sur l'écriture", () => {
  it("un changement d'e-mail vers un doublon répond aussi en conflit", async () => {
    insertReturning.mockRejectedValue(wrapped("23505", "duplicate key"));
    const err = await updateContact("tA", "11111111-1111-4111-8111-111111111111", { email: "pris@acme.fr" }).catch(
      (e: unknown) => e,
    );
    expect((err as KernelError).code).toBe("conflict");
  });

  it("une mise à jour sans ligne ne lève pas : elle rend null (le dépôt ne conclut pas)", async () => {
    insertReturning.mockResolvedValue([]);
    await expect(updateContact("tA", "11111111-1111-4111-8111-111111111111", { name: "Absent" })).resolves.toBeNull();
  });
});
