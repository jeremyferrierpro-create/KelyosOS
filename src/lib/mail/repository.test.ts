/**
 * Feature 022 / P057 — T019 : le dépôt de la boîte d'envoi, sur un faux FIDÈLE au pilote.
 *
 * CE QUE CE FAUX PROUVE, ET CE QU'IL NE PROUVE PAS, écrit d'emblée : les `CHECK`, les FK composites,
 * l'index unique PARTIEL et la libération de la clé après décision sont établis sur **Neon réel**
 * (`scripts/apply-0021.mjs`, puis `scripts/verify-mail-live.ts`). Ce fichier verrouille ce que la
 * preuve live ne regarde pas : l'ORDRE des lectures (devis → contact → écriture), l'isolation de
 * CHAQUE instruction rendue, les codes de refus, et ce que le dépôt ÉCRIT — ou n'écrit pas — quand
 * une décision manque ou qu'aucun fournisseur n'existe.
 *
 * DEUX CHOIX DE SIMULATION, hérités de la feature 021 et tenus ici :
 *  - `getDocument` et `getContact` sont simulés au niveau du MODULE : ils ont leur propre SQL, leurs
 *    propres tests, et le dépôt du mail n'a pas à les re-prouver — mais leur ORDRE d'appel est
 *    enregistré, parce que c'est lui qui décide si une demande refusée a laissé une ligne ;
 *  - le `db` n'est PAS un Proxy : c'est le VRAI `drizzle(...)` de `drizzle-orm/neon-http` monté sur
 *    une fausse fonction HTTP de même signature (`{ rows, fields }`, lignes TABLEAU en `arrayMode`),
 *    la forme mesurée dans `neon-http/session.cjs`. Un Proxy ne construit aucun SQL : les
 *    assertions sur « la requête rendue » porteraient alors sur du vide.
 */
import { describe, it, expect, beforeEach, vi } from "vitest";

const h = vi.hoisted(() => {
  type Step = { rows?: unknown[]; error?: unknown };
  const steps: Step[] = [];
  const statements: Array<{ sql: string; params: unknown[] }> = [];
  const calls: string[] = [];

  const take = (): Step => steps.shift() ?? { rows: [] };

  /** L'ordre des colonnes rendues — c'est lui, et pas le nom de propriété, que le pilote mappe. */
  function columnOrderOf(sqlText: string): string[] {
    const returningAt = sqlText.search(/\breturning\b/i);
    const source =
      returningAt >= 0
        ? sqlText.slice(returningAt + "returning".length)
        : /^\s*select\b/i.test(sqlText)
          ? sqlText.slice("select".length, sqlText.search(/\bfrom\b/i))
          : "";
    const names: string[] = [];
    let depth = 0;
    let chunk = "";
    const flush = () => {
      const quoted = [...chunk.matchAll(/"([^"]+)"/g)].pop();
      if (quoted) names.push(quoted[1]);
      chunk = "";
    };
    for (const ch of source) {
      if (ch === "(") depth += 1;
      else if (ch === ")") depth -= 1;
      if (ch === "," && depth === 0) {
        flush();
        continue;
      }
      chunk += ch;
    }
    if (chunk.trim()) flush();
    return names;
  }

  const data: {
    configured: boolean;
    document: unknown;
    contact: unknown;
  } = { configured: true, document: null, contact: null };

  async function read(name: string, value: unknown) {
    calls.push(name);
    return value;
  }

  return {
    rows: (v: unknown[]) => steps.push({ rows: v }),
    fail: (e: unknown) => steps.push({ error: e }),
    reset: () => {
      steps.length = 0;
      statements.length = 0;
      calls.length = 0;
      Object.assign(data, { configured: true, document: null, contact: null });
    },
    data,
    read,
    calls: () => calls,
    statements: () => statements,
    client: async (sqlText: string, params?: unknown[], config?: { arrayMode?: boolean }) => {
      statements.push({ sql: sqlText, params: params ?? [] });
      const step = take();
      if (step.error) throw step.error;
      const rows = (step.rows ?? []) as Array<Record<string, unknown>>;
      if (config?.arrayMode === false) return { rows, fields: [] };
      const columns = columnOrderOf(sqlText);
      return {
        rows: rows.map((r) => columns.map((c) => r[c] ?? null)),
        fields: columns.map((name) => ({ name })),
      };
    },
  };
});

vi.mock("@/lib/db", async () => {
  const { drizzle } = await import("drizzle-orm/neon-http");
  const schema = await import("@/lib/db/schema");
  let db: unknown = null;
  return {
    isDatabaseConfigured: () => h.data.configured,
    getDb: () => (db ??= drizzle(h.client as never, { schema })),
  };
});
vi.mock("@/lib/erp/repository", () => ({
  getDocument: async () => h.read("getDocument", h.data.document),
}));
vi.mock("@/lib/crm/repository", () => ({
  getContact: async () => h.read("getContact", h.data.contact),
}));

import {
  composeForDocument,
  decideMessage,
  dispatchMessage,
  listMessages,
  readMessage,
} from "./repository";

const TENANT = "11111111-1111-4111-8111-111111111111";
const OTHER_TENANT = "22222222-2222-4222-8222-222222222222";
const PRINCIPAL = "33333333-3333-4333-8333-333333333333";
const DOC = "44444444-4444-4444-8444-444444444444";
const MSG = "55555555-5555-4555-8555-555555555555";
const NOW = new Date("2026-10-29T12:00:00.000Z");

const QUOTE = {
  id: DOC,
  kind: "quote",
  number: "DE-2026-0007",
  status: "draft",
  currency: "EUR",
  contactId: "66666666-6666-4666-8666-666666666666",
  contactName: "Client Épreuve",
  projectId: null,
  sourceQuoteId: null,
  issuedOn: "2026-10-27",
  dueOn: "2026-11-26",
  paymentTermDays: 30,
  subtotalCents: 102_880,
  taxCents: 20_576,
  totalCents: 123_456,
  lineCount: 1,
  paidCents: 0,
  notes: null,
  createdAt: "2026-10-27T09:00:00.000Z",
  updatedAt: "2026-10-27T09:00:00.000Z",
};

const CONTACT = {
  id: QUOTE.contactId,
  projectId: null,
  name: "Client Épreuve",
  company: "Épreuve SARL",
  email: "Client@Exemple.FR",
  phone: null,
  status: "client",
  notes: null,
  createdAt: "2026-10-20T09:00:00.000Z",
  updatedAt: "2026-10-20T09:00:00.000Z",
};

/** Une ligne de `kernel_mail_outbox` en NOMS DE COLONNES SQL, comme les rend neon-http. */
function mailRow(overrides: Record<string, unknown> = {}) {
  return {
    id: MSG,
    tenant_id: TENANT,
    principal_id: PRINCIPAL,
    document_id: DOC,
    to_email: "client@exemple.fr",
    to_name: "Client Épreuve",
    subject: "Devis DE-2026-0007 — récapitulatif (1\u202f234,56 EUR)",
    body_text: "Bonjour Client Épreuve,\n\nMontant total : 1\u202f234,56 EUR",
    state: "approval_required",
    dedupe_key: `${DOC}:client@exemple.fr`,
    error_code: null,
    provider_message_id: null,
    attempts: 0,
    expires_at: "2026-10-29T13:00:00.000Z",
    decided_at: null,
    decided_by: null,
    created_at: "2026-10-29T12:00:00.000Z",
    updated_at: "2026-10-29T12:00:00.000Z",
    ...overrides,
  };
}

beforeEach(() => h.reset());

/**
 * La partie ÉCRITE d'un `INSERT`, et de quoi la juger VRAIMENT : un `.returning()` énumère toutes
 * les colonnes, donc juger `result.message.expiresAt` revient à juger la ligne fabriquée par le test.
 * On résout les `$n` vers les paramètres réellement liés.
 */
function writtenInsert(statement: { sql: string; params: unknown[] }) {
  const head = statement.sql.slice(0, statement.sql.toLowerCase().indexOf("returning")).toLowerCase();
  // La LISTE DE COLONNES entre parenthèses — pas le nom de table, qui est aussi quoté.
  const columnList = head.slice(head.indexOf("(") + 1, head.indexOf(") values"));
  const columns = [...columnList.matchAll(/"([^"]+)"/g)].map((m) => m[1]);
  const valuesClause = head.slice(head.indexOf("values ("));
  const values = valuesClause
    .slice(valuesClause.indexOf("(") + 1, valuesClause.lastIndexOf(")"))
    .split(",")
    .map((v) => v.trim());
  const valueOf = (column: string) => values[columns.indexOf(column)];
  const paramOf = (column: string): unknown => {
    const placeholder = valueOf(column);
    if (!placeholder?.startsWith("$")) return placeholder; // `default`, ou un littéral
    return statement.params[Number(placeholder.slice(1)) - 1];
  };
  return { head, columns, values, valueOf, paramOf };
}

// --- Composition -------------------------------------------------------------

describe("mail/repository — composer depuis un devis", () => {
  it("lit le devis puis le contact, et n'écrit qu'ensuite", async () => {
    h.data.document = QUOTE;
    h.data.contact = CONTACT;
    h.rows([mailRow()]);

    const result = await composeForDocument({ tenantId: TENANT, principalId: PRINCIPAL, documentId: DOC, now: NOW });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.created).toBe(true);
    expect(h.calls()).toEqual(["getDocument", "getContact"]);
    expect(result.message.state).toBe("approval_required");
    // L'adresse est NORMALISÉE par le module pur : domaine en minuscules, partie locale intacte.
    // On la lit dans la requête ÉCRITE — le faux ne renvoie que ce qu'on lui scripte, donc juger
    // `result.message.toEmail` reviendrait à juger la ligne fabriquée par le test, pas le dépôt.
    expect(h.statements()[0].params[3]).toBe("Client@exemple.fr");
    // `expires_at` est une BORNE dérivée de la fenêtre par défaut (1 h), pas un verdict — et elle
    // se lit dans la requête ÉCRITE, pas dans l'écho du faux. Le pilote HTTP sérialise les dates en
    // ISO : on juge la valeur RÉELLEMENT liée, telle que la base la recevra.
    const { paramOf } = writtenInsert(h.statements()[0]);
    expect(paramOf("created_at")).toBe("2026-10-29T12:00:00.000Z");
    expect(paramOf("expires_at")).toBe("2026-10-29T13:00:00.000Z");
    // Aucun montant recopié d'un client : le total vient du devis lu.
    expect(result.message.subject).toContain("1\u202f234,56 EUR");
  });

  it("l'INSERT porte le tenant en premier paramètre, et n'invente aucune décision", async () => {
    h.data.document = QUOTE;
    h.data.contact = CONTACT;
    h.rows([mailRow()]);

    await composeForDocument({ tenantId: TENANT, principalId: PRINCIPAL, documentId: DOC, now: NOW });

    const [insert] = h.statements();
    expect(insert.sql.toLowerCase()).toContain('insert into "kernel_mail_outbox"');
    expect(insert.params[0]).toBe(TENANT);
    expect(insert.params[1]).toBe(PRINCIPAL);
    // On juge la partie ÉCRITE (`values`), pas le `returning` qui énumère toutes les colonnes.
    const { head: written, columns, values, valueOf } = writtenInsert(insert);
    expect(values).toHaveLength(columns.length); // sinon les index ci-dessous mentiraient
    // Aucune décision, aucun identifiant de fournisseur : ces colonnes prennent leur DÉFAUT.
    expect(valueOf("decided_at")).toBe("default");
    expect(valueOf("decided_by")).toBe("default");
    expect(valueOf("provider_message_id")).toBe("default");
    expect(valueOf("state")).toBe("default"); // `approval_required` par défaut, jamais décidé à la naissance
    // La déduplication est arbitrée par la base (index partiel), jamais par un pré-lecture.
    expect(written).toContain("on conflict do nothing");
  });

  it("la borne d'échéance est STRICTEMENT après la création — le CHECK de la base, tenu par le code", async () => {
    h.data.document = QUOTE;
    h.data.contact = CONTACT;
    h.rows([mailRow()]);

    await composeForDocument({ tenantId: TENANT, principalId: PRINCIPAL, documentId: DOC, now: NOW });

    // `kernel_mail_outbox_expires_chk` exige `expires_at > created_at` : une borne antérieure à sa
    // création n'a pas de sens. Cette règle a été MESURÉE en la violant pendant la preuve live
    // (T024) — la base a refusé l'écriture. On la verrouille ici, au niveau du code qui la produit.
    const { paramOf } = writtenInsert(h.statements()[0]);
    const created = String(paramOf("created_at"));
    const expires = String(paramOf("expires_at"));
    expect(Number.isFinite(Date.parse(created)) && Number.isFinite(Date.parse(expires))).toBe(true);
    expect(Date.parse(expires)).toBeGreaterThan(Date.parse(created));
  });

  it("un contact SANS adresse est un refus nommé, et RIEN n'est écrit", async () => {
    h.data.document = QUOTE;
    h.data.contact = { ...CONTACT, email: null };

    const result = await composeForDocument({ tenantId: TENANT, principalId: PRINCIPAL, documentId: DOC, now: NOW });

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.code).toBe("no_recipient");
    expect(result.reason).toContain("Client Épreuve");
    expect(h.statements()).toHaveLength(0);
  });

  it("une adresse non exploitable est refusée AVANT toute écriture", async () => {
    h.data.document = QUOTE;
    h.data.contact = { ...CONTACT, email: "pas-une-adresse" };

    const result = await composeForDocument({ tenantId: TENANT, principalId: PRINCIPAL, documentId: DOC, now: NOW });

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.code).toBe("invalid_input");
    expect(result.reason).toContain("shape");
    expect(h.statements()).toHaveLength(0);
  });

  it("une facture n'est pas « envoyée comme un devis »", async () => {
    h.data.document = { ...QUOTE, kind: "invoice" };

    const result = await composeForDocument({ tenantId: TENANT, principalId: PRINCIPAL, documentId: DOC, now: NOW });

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.code).toBe("not_a_quote");
    expect(h.calls()).toEqual(["getDocument"]); // le contact n'est même pas lu
    expect(h.statements()).toHaveLength(0);
  });

  it("un devis absent (ou d'un autre tenant) est une ABSENCE, sans lecture de contact", async () => {
    h.data.document = null;

    const result = await composeForDocument({ tenantId: TENANT, principalId: PRINCIPAL, documentId: DOC, now: NOW });

    expect(result).toEqual({ ok: false, code: "not_found", reason: "Devis introuvable." });
    expect(h.calls()).toEqual(["getDocument"]);
  });

  it("une fenêtre hors bornes est refusée AVANT de lire quoi que ce soit", async () => {
    const result = await composeForDocument({
      tenantId: TENANT,
      principalId: PRINCIPAL,
      documentId: DOC,
      windowMs: 1_000.5,
      now: NOW,
    });

    expect(result).toEqual({
      ok: false,
      code: "invalid_input",
      reason: "Fenêtre de décision hors bornes (5 minutes à 7 jours).",
    });
    expect(h.calls()).toEqual([]); // ni devis, ni contact : un corps hors bornes ne mérite pas une lecture
    expect(h.statements()).toHaveLength(0);
  });

  it("une demande VIVANTE déjà présente est rendue telle quelle (created: false)", async () => {
    h.data.document = QUOTE;
    h.data.contact = CONTACT;
    h.rows([]); // l'index partiel refuse le doublon : `ON CONFLICT DO NOTHING` ne rend rien
    h.rows([mailRow()]); // la relecture retrouve la demande vivante

    const result = await composeForDocument({ tenantId: TENANT, principalId: PRINCIPAL, documentId: DOC, now: NOW });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.created).toBe(false);
    expect(result.message.id).toBe(MSG);
    const [insert, live] = h.statements();
    expect(insert.sql.toLowerCase()).toContain("on conflict do nothing");
    // La relecture est GARDÉE : tenant + clé + états vivants.
    expect(live.sql.toLowerCase()).toContain('"tenant_id" =');
    expect(live.sql.toLowerCase()).toContain("approval_required");
    expect(live.params[0]).toBe(TENANT);
  });

  it("une clé libérée entre l'insertion refusée et la relecture est dite, pas devinée", async () => {
    h.data.document = QUOTE;
    h.data.contact = CONTACT;
    h.rows([]);
    h.rows([]);

    const result = await composeForDocument({ tenantId: TENANT, principalId: PRINCIPAL, documentId: DOC, now: NOW });

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.code).toBe("already_decided");
  });

  it("sans base configurée, le dépôt refuse au lieu de rendre une file vide", async () => {
    h.data.configured = false;
    await expect(
      composeForDocument({ tenantId: TENANT, principalId: PRINCIPAL, documentId: DOC, now: NOW }),
    ).rejects.toThrow(/indisponible/i);
  });
});

// --- Décision ----------------------------------------------------------------

describe("mail/repository — décider une fois, et une seule", () => {
  it("approuver écrit l'état, la date et l'AUTEUR de la session", async () => {
    h.rows([mailRow()]); // relecture
    h.rows([mailRow({ state: "approved", decided_at: NOW.toISOString(), decided_by: PRINCIPAL })]);

    const result = await decideMessage({ tenantId: TENANT, principalId: PRINCIPAL, id: MSG, action: "approve", now: NOW });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.message.state).toBe("approved");
    expect(result.message.decidedBy).toBe(PRINCIPAL);
    const [, update] = h.statements();
    expect(update.params[0]).toBe("approved");
    expect(update.params).toContain(PRINCIPAL);
    // La garde est dans l'INSTRUCTION : deux décisions concurrentes ne s'écrasent pas.
    expect(update.sql.toLowerCase()).toContain('"state" =');
    expect(update.params).toContain("approval_required");
  });

  it("refuser est une fin, et la ligne le garde", async () => {
    h.rows([mailRow()]);
    h.rows([mailRow({ state: "rejected", decided_at: NOW.toISOString(), decided_by: PRINCIPAL })]);

    const result = await decideMessage({ tenantId: TENANT, principalId: PRINCIPAL, id: MSG, action: "reject", now: NOW });

    expect(result.ok).toBe(true);
    if (result.ok) expect(result.message.state).toBe("rejected");
  });

  it("une décision déjà prise n'est PAS réécrite", async () => {
    h.rows([mailRow({ state: "approved", decided_at: NOW.toISOString(), decided_by: PRINCIPAL })]);

    const result = await decideMessage({ tenantId: TENANT, principalId: PRINCIPAL, id: MSG, action: "reject", now: NOW });

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.code).toBe("already_decided");
    expect(h.statements()).toHaveLength(1); // la relecture, et c'est tout
  });

  it("une demande périmée ne se décide plus (le verdict est DÉRIVÉ, pas stocké)", async () => {
    h.rows([mailRow({ expires_at: "2026-10-29T11:00:00.000Z" })]);

    const result = await decideMessage({ tenantId: TENANT, principalId: PRINCIPAL, id: MSG, action: "approve", now: NOW });

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.code).toBe("approval_expired");
    expect(h.statements()).toHaveLength(1);
  });

  it("un message d'un autre tenant est une ABSENCE (404, pas un refus bavard)", async () => {
    h.rows([]);

    const result = await decideMessage({
      tenantId: OTHER_TENANT,
      principalId: PRINCIPAL,
      id: MSG,
      action: "approve",
      now: NOW,
    });

    expect(result).toEqual({ ok: false, code: "not_found", reason: "Message introuvable." });
    const [select] = h.statements();
    expect(select.params[0]).toBe(OTHER_TENANT);
  });

  it("une transition perdue entre lecture et écriture est dite, jamais maquillée en succès", async () => {
    h.rows([mailRow()]);
    h.rows([]); // l'UPDATE gardé n'a rien touché

    const result = await decideMessage({ tenantId: TENANT, principalId: PRINCIPAL, id: MSG, action: "approve", now: NOW });

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.code).toBe("already_decided");
  });
});

// --- Expédition --------------------------------------------------------------

describe("mail/repository — expédier sans jamais simuler un envoi", () => {
  it("sans fournisseur, le blocage est PERSISTÉ : motif écrit, tentative comptée, aucun identifiant inventé", async () => {
    h.rows([mailRow({ state: "approved", decided_at: "2026-10-29T12:05:00.000Z", decided_by: PRINCIPAL })]);
    h.rows([
      mailRow({
        state: "blocked",
        error_code: "smtp_not_configured",
        attempts: 1,
        decided_at: "2026-10-29T12:05:00.000Z",
        decided_by: PRINCIPAL,
      }),
    ]);

    const result = await dispatchMessage({ tenantId: TENANT, id: MSG, now: NOW, env: {} });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.outcome).toBe("blocked");
    expect(result.errorCode).toBe("smtp_not_configured");
    expect(result.missing.length).toBeGreaterThan(0);
    expect(result.message.providerMessageId).toBeNull();

    const [, update] = h.statements();
    const written = update.sql.slice(0, update.sql.toLowerCase().indexOf("returning")).toLowerCase();
    expect(written).toContain('set "state" = ');
    expect(written).toContain('"attempts" + ');
    // La décision humaine n'est PAS redatée par la tentative (le `returning` la cite, pas le `set`).
    expect(written).not.toContain("decided_at");
    expect(written).not.toContain("decided_by");
    expect(update.params).toContain("approved"); // la garde
  });

  it("rien ne part sans décision : refus, et AUCUNE écriture", async () => {
    h.rows([mailRow()]);

    const result = await dispatchMessage({ tenantId: TENANT, id: MSG, now: NOW, env: {} });

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.code).toBe("approval_required");
    expect(h.statements()).toHaveLength(1);
  });

  it("une demande refusée ne part jamais", async () => {
    h.rows([mailRow({ state: "rejected", decided_at: NOW.toISOString(), decided_by: PRINCIPAL })]);
    const result = await dispatchMessage({ tenantId: TENANT, id: MSG, now: NOW, env: {} });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe("rejected");
  });

  it("une demande périmée est dite périmée, pas « en attente »", async () => {
    h.rows([
      mailRow({
        state: "approved",
        expires_at: "2026-10-29T11:00:00.000Z",
        decided_at: "2026-10-29T10:00:00.000Z",
        decided_by: PRINCIPAL,
      }),
    ]);
    const result = await dispatchMessage({ tenantId: TENANT, id: MSG, now: NOW, env: {} });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe("approval_expired");
    // FR-007 : rien n'est écrit — une approbation périmée ne devient pas « bloquée » par accident.
    expect(h.statements()).toHaveLength(1);
  });

  it("un message déjà bloqué ne rejoue pas une tentative identique", async () => {
    h.rows([mailRow({ state: "blocked", error_code: "smtp_not_configured", attempts: 1, decided_at: NOW.toISOString(), decided_by: PRINCIPAL })]);
    const result = await dispatchMessage({ tenantId: TENANT, id: MSG, now: NOW, env: {} });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe("already_blocked");
    expect(h.statements()).toHaveLength(1);
  });

  it("une config COMPLÈTE sans transport branché ne consume pas la décision", async () => {
    h.rows([mailRow({ state: "approved", decided_at: NOW.toISOString(), decided_by: PRINCIPAL })]);

    const result = await dispatchMessage({
      tenantId: TENANT,
      id: MSG,
      now: NOW,
      env: {
        KELYOS_SMTP_HOST: "smtp.exemple.fr",
        KELYOS_SMTP_PORT: "587",
        KELYOS_SMTP_FROM: "contact@exemple.fr",
      },
    });

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.code).toBe("provider_unavailable");
    // Aucune écriture : l'approbation reste valable pour le jour où un transport existera.
    expect(h.statements()).toHaveLength(1);
    expect(h.statements()[0].sql.toLowerCase()).toContain("select");
  });
});

// --- Lecture -----------------------------------------------------------------

describe("mail/repository — la file est bornée, l'état est DÉRIVÉ", () => {
  it("une demande en attente dont l'échéance est passée est rendue `expired`", async () => {
    h.rows([mailRow({ expires_at: "2026-10-29T11:00:00.000Z" })]);

    const result = await listMessages({ tenantId: TENANT, now: NOW, env: {} });

    expect(result.messages).toHaveLength(1);
    expect(result.messages[0].storedState).toBe("approval_required");
    expect(result.messages[0].state).toBe("expired"); // calculé, jamais stocké
    expect(result.truncated).toBe(false);
  });

  it("la borne atteinte est ANNONCÉE, et le verdict de transport ne divulgue aucun secret", async () => {
    h.rows([mailRow(), mailRow({ id: "77777777-7777-4777-8777-777777777777" })]);

    const result = await listMessages({
      tenantId: TENANT,
      limit: 2,
      now: NOW,
      env: {
        KELYOS_SMTP_HOST: "smtp.exemple.fr",
        KELYOS_SMTP_PORT: "587",
        KELYOS_SMTP_FROM: "contact@exemple.fr",
        KELYOS_SMTP_USER: "contact@exemple.fr",
        KELYOS_SMTP_PASSWORD: "secret-qui-ne-doit-pas-sortir",
      },
    });

    expect(result.truncated).toBe(true);
    expect(result.transport).toEqual({ status: "configured" });
    expect(JSON.stringify(result)).not.toContain("secret-qui-ne-doit-pas-sortir");
    // Le tenant reste le PREMIER filtre, même en liste.
    expect(h.statements()[0].params[0]).toBe(TENANT);
  });

  it("sans configuration, la file DIT pourquoi l'envoi est bloqué", async () => {
    h.rows([]);
    const result = await listMessages({ tenantId: TENANT, now: NOW, env: {} });
    expect(result.transport.status).toBe("blocked");
    if (result.transport.status !== "blocked") return;
    expect(result.transport.missing).toContain("KELYOS_SMTP_HOST");
  });

  it("lire UN message d'un autre tenant est une ABSENCE", async () => {
    h.rows([]);
    expect(await readMessage(OTHER_TENANT, MSG, NOW)).toBeNull();
    expect(h.statements()[0].params[0]).toBe(OTHER_TENANT);
  });
});
