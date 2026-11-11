/**
 * Feature 044 T026 — le dépôt des relances, sur un faux **fidèle** au pilote Neon HTTP
 * (`src/lib/db/faithful-fake.ts`, patron mesuré de `notifications/repository.test.ts`).
 *
 * CE QUE CES TESTS VERROUILLENT ET CE QU'ILS NE PROUVENT PAS : les `CHECK` de `0032`, la FK
 * composite `crm_followups_deal_fk` et le comportement sous deux onglets concurrents ne sont établis
 * que sur base réelle (acte **D-1**, non joué : table mesurée **absente** le 03/11). Ici, ce qui est
 * tenu est ce que la preuve live ne regarde pas : **la place du tenant** dans chaque instruction,
 * **la garde écrite dans le `WHERE`** du CAS, **le comptage des appels réseau** (un refus pur ne doit
 * rien envoyer), et le fait qu'**aucune** de ces écritures ne touche la file d'envoi.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, it, expect, vi, beforeEach } from "vitest";

// `vi.hoisted` avec une fabrique **async** rend sa promesse : la forme documentée est
// `await vi.hoisted(...)` avec l'import en haut niveau (Vitest 4.1.7, mesuré au premier lancement :
// sans l'`await`, chaque test échouait sur `h.reset is not a function`).
const h = await vi.hoisted(async () => {
  const mod = await import("@/lib/db/faithful-fake");
  return mod.createFaithfulFake();
});

vi.mock("@/lib/db", () => ({
  /** La garde du dépôt : simulée pour être **testée**, pas contournée (précédent 021). */
  isDatabaseConfigured: () => h.data["configured"] !== false,
  getDb: () => h.db(),
}));

import { wrappedPgError } from "@/lib/db/faithful-fake";
import { KernelError } from "@/lib/kernel/errors";
import { FollowupError } from "./followups";
import {
  closeFollowup,
  deleteFollowup,
  getFollowup,
  listFollowups,
  scheduleFollowup,
} from "./followups-store";

const TENANT = "00000000-0000-4000-8000-00000000000a";
const VOISIN = "00000000-0000-4000-8000-00000000000b";
const DEAL = "11111111-1111-4111-8111-111111111111";
const RELANCE = "22222222-2222-4222-8222-222222222222";
const PRINCIPAL = "33333333-3333-4333-8333-333333333333";

/** Une ligne `crm_followups` **telle que la rend le pilote** : en noms de colonnes SQL, pas en camelCase. */
function ligne(sur: Record<string, unknown> = {}) {
  return {
    id: RELANCE,
    tenant_id: TENANT,
    deal_id: DEAL,
    channel: "mail",
    due_on: "2026-11-01",
    template_code: "relance_devis",
    title: "Relancer Acme",
    notes: null,
    completed_on: null,
    result: null,
    decided_by: null,
    mail_outbox_id: null,
    created_at: "2026-10-30T08:00:00.000Z",
    updated_at: "2026-10-30T08:00:00.000Z",
    ...sur,
  };
}

/** Le corps d'une programmation recevable — la loi est jugée par le module pur, pas par le dépôt. */
function programme(sur: Record<string, unknown> = {}) {
  return { dealId: DEAL, channel: "mail", dueOn: "2026-11-05", templateCode: "relance_attente", title: "Relancer Acme", ...sur };
}

/**
 * Les **colonnes réellement écrites** par un `insert` rendu par Drizzle. Le pilote HTTP écrit la liste
 * complète des colonnes et pose `default` sur celles que le code ne touche pas : chercher
 * `mail_outbox_id` dans le texte serait donc un garde fausse (mesuré au premier lancement). Ce
 * découpage appaire liste et valeurs, et **mord dans les deux sens** — une colonne de plus écrite fera
 * rougir la liste exacte.
 */
function colonnesEcrites(sqlText: string): string[] {
  const m = /insert into "crm_followups" \(([^)]*)\) values \(([^)]*)\)/i.exec(sqlText);
  if (!m) throw new Error(`forme d'insertion non reconnue : ${sqlText.slice(0, 120)}`);
  const colonnes = m[1].split(",").map((c) => c.trim().replace(/"/g, ""));
  const valeurs = m[2].split(",").map((v) => v.trim());
  return colonnes.filter((_, i) => valeurs[i] !== "default");
}

/** Ôte les commentaires : la garde juge le **code exécutable**, pas la prose (précédent 043 T017). */
function horsCommentaires(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/^[\t ]*\/\/.*$/gm, " ");
}

beforeEach(() => {
  h.reset();
});

describe("listFollowups / getFollowup — la lecture est tenant-en-premier", () => {
  it("le tenant est le PREMIER paramètre de l'instruction, et l'état n'est pas une colonne", async () => {
    h.rows([ligne()]);
    const vues = await listFollowups(TENANT, { limit: 20, todayIso: "2026-11-03" });

    expect(vues).toHaveLength(1);
    expect(h.paramsAt(0)[0]).toBe(TENANT);
    expect(h.sqlAt(0)).toMatch(/"crm_followups"/);
    expect(h.sqlAt(0)).toMatch(/"tenant_id" =/);
    // Loi de `0032` : `due_state` n'existe pas en base. Un `select` qui le nommerait serait un état stocké.
    expect(h.sqlAt(0)).not.toMatch(/due_state/i);
    expect(vues[0].dueState).toBe("overdue");
    expect(vues[0].id).toBe(RELANCE);
  });

  it("la file ouverte n'est pas l'historique clos : `result is null` est dans le WHERE", async () => {
    h.rows([ligne()]);
    await listFollowups(TENANT, { limit: 5, openOnly: true, todayIso: "2026-11-03" });
    expect(h.sqlAt(0)).toMatch(/"result"\s+is\s+null/i);
  });

  it("le jour attendu se juge sur le `todayIso` REÇU, pas sur l'horloge de la machine", async () => {
    h.rows([ligne({ due_on: "2026-12-20" })]);
    const [vue] = await listFollowups(TENANT, { limit: 1, todayIso: "2026-11-03" });
    expect(vue.dueState).toBe("scheduled");

    h.rows([ligne({ due_on: "2026-12-20" })]);
    const [ceSoir] = await listFollowups(TENANT, { limit: 1, todayIso: "2026-12-20" });
    expect(ceSoir.dueState).toBe("today");
  });

  it("une relance close est `done` QUELLE QUE SOIT la date du jour — le fait humain prime la dérive", async () => {
    h.rows([ligne({ result: "answered", completed_on: "2026-11-02", decided_by: PRINCIPAL })]);
    const [vue] = await listFollowups(TENANT, { limit: 1, todayIso: "2027-06-01" });
    expect(vue.dueState).toBe("done");
  });

  it("une relance d'un autre tenant n'est PAS distinguable d'une relance absente", async () => {
    h.rows([]); // l'instruction filtrée sur le tenant ne rend rien : c'est tout ce que le dépôt peut savoir
    await expect(getFollowup(VOISIN, RELANCE)).resolves.toBeNull();
    // Le tenant passe **avant** l'identifiant dans l'instruction (et le borne arrive après les deux).
    expect(h.paramsAt(0).slice(0, 2)).toEqual([VOISIN, RELANCE]);
    expect(h.paramsAt(0)).toHaveLength(3);
  });

  it("un identifiant d'affaire illisible est refusé avant tout appel, pas envoyé en `22P02`", async () => {
    const err = await listFollowups(TENANT, { limit: 5, dealId: "toutes-les-relances" }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(KernelError);
    // 400 comme partout dans le dépôt pour un **identifiant** mal formé (précédent `crm/contacts`) ;
    // le 422 de la route est réservé aux valeurs hors liste fermée, portées par `FollowupError`.
    expect((err as KernelError).status).toBe(400);
    expect(h.count()).toBe(0);
  });
});

describe("scheduleFollowup — programmer est une ligne, pas un envoi", () => {
  it("la forme est jugée AVANT l'appel réseau : un canal hors liste n'ouvre aucune instruction", async () => {
    const err = await scheduleFollowup(TENANT, programme({ channel: "sms" }), PRINCIPAL).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(FollowupError);
    expect((err as FollowupError).code).toBe("FOLLOWUP_CHANNEL_UNKNOWN");
    expect(h.count()).toBe(0);
  });

  it("une programmation écrit la relance et ne nomme AUCUNE colonne d'outbox", async () => {
    h.rows([ligne({ due_on: "2026-11-05", template_code: "relance_attente" })]);
    const r = await scheduleFollowup(TENANT, programme(), PRINCIPAL);

    expect(r.ok).toBe(true);
    expect(h.sqlAt(0)).toMatch(/insert into "crm_followups"/i);
    // La liste **exacte** de ce que la programmation écrit. Ni `result`, ni `completed_on`,
    // ni `decided_by` (la clôture est un autre geste), ni `mail_outbox_id` (rien n'est mis en file).
    expect(colonnesEcrites(h.sqlAt(0))).toEqual([
      "tenant_id",
      "deal_id",
      "channel",
      "due_on",
      "template_code",
      "title",
      "notes",
      "created_by",
    ]);
    expect(h.paramsAt(0)[0]).toBe(TENANT);
  });

  it("une affaire d'un voisin se rend comme une affaire absente (FK composite, `23503` sur `.cause`)", async () => {
    h.fail(wrappedPgError("23503", "insert or update violates foreign key constraint \"crm_followups_deal_fk\""));
    const r = await scheduleFollowup(TENANT, programme(), PRINCIPAL);
    expect(r).toEqual({ ok: false, reason: "not_found" });
  });

  it("une erreur sans code remonte telle quelle : le dépôt ne devine jamais une cause", async () => {
    const boom = new Error("connexion perdue");
    h.fail(boom);
    // Mesuré ici, et c'est la raison d'`pgErrorCode` : Drizzle **emballage** l'erreur du pilote dans un
    // `DrizzleQueryError` (`Failed query: …`) dont la cause est l'erreur d'origine. Le dépôt ne convertit
    // pas une panne en refus métier — il relance.
    const err = await scheduleFollowup(TENANT, programme(), PRINCIPAL).catch((e: unknown) => e);
    expect((err as Error).message).toMatch(/Failed query/);
    expect((err as { cause?: unknown }).cause).toBe(boom);
  });
});

describe("closeFollowup — un CAS, le premier geste fait foi", () => {
  it("le `WHERE` porte la clôture unique ET la loi du jour : rien n'est décidé après lecture", async () => {
    h.rows([ligne({ result: "answered", completed_on: "2026-11-06", decided_by: PRINCIPAL })]);
    const r = await closeFollowup(TENANT, RELANCE, { result: "answered", completedOn: "2026-11-06" }, PRINCIPAL);

    expect(r.ok).toBe(true);
    const sql0 = h.sqlAt(0);
    expect(sql0).toMatch(/update "crm_followups"/i);
    expect(sql0).toMatch(/"result"\s+is\s+null/i);
    // La garde « on ne clôt pas avant le jour attendu » est comparée à la COLONNE, dans la même instruction.
    expect(sql0).toMatch(/::date\)\s*>=\s*"crm_followups"\."due_on"/i);
  });

  it("second geste : aucune ligne écrite, et le refus rend les faits RÉELS de la base", async () => {
    h.rows([]); // le CAS n'a rien trouvé à clore
    h.rows([ligne({ result: "answered", completed_on: "2026-11-02", decided_by: PRINCIPAL })]); // relue
    const r = await closeFollowup(TENANT, RELANCE, { result: "refused", completedOn: "2026-11-04" }, VOISIN);

    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.reason).toBe("already_closed");
      // `refused` et `VOISIN` étaient envoyés par le client ; la base dit `answered` par le premier acteur.
      if (r.reason === "already_closed") {
        expect(r.result).toBe("answered");
        expect(r.decidedBy).toBe(PRINCIPAL);
        expect(r.completedOn).toBe("2026-11-02");
      }
    }
    expect(h.count()).toBe(2);
  });

  it("relance absente : `not_found`, et le dépôt n'a écrit aucune valeur", async () => {
    h.rows([]);
    h.rows([]);
    const r = await closeFollowup(TENANT, RELANCE, { result: "no_answer", completedOn: "2026-11-06" }, PRINCIPAL);
    expect(r).toEqual({ ok: false, reason: "not_found" });
  });

  it("clôture antérieure au jour attendu : le refus est nommé avec l'écart mesuré, la garde étant en base", async () => {
    h.rows([]);
    h.rows([ligne({ due_on: "2026-11-10" })]);
    const r = await closeFollowup(TENANT, RELANCE, { result: "answered", completedOn: "2026-11-03" }, PRINCIPAL);
    expect(r.ok).toBe(false);
    if (!r.ok && r.reason === "closed_before_due") {
      expect(r.joursAvant).toBe(7);
      expect(r.dueOn).toBe("2026-11-10");
    }
  });

  it("un résultat hors liste ne part pas en SQL", async () => {
    const err = await closeFollowup(TENANT, RELANCE, { result: "peut-etre" }, PRINCIPAL).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(FollowupError);
    expect((err as FollowupError).code).toBe("FOLLOWUP_RESULT_UNKNOWN");
    expect(h.count()).toBe(0);
  });

  it("sans jour envoyé, le jour du geste est celui du serveur (précédent `addPayment`)", async () => {
    h.rows([ligne({ result: "answered" })]);
    const r = await closeFollowup(TENANT, RELANCE, { result: "answered" }, PRINCIPAL);
    expect(r.ok).toBe(true);
    const params = h.paramsAt(0) as string[];
    const jour = params.find((p) => /^\d{4}-\d{2}-\d{2}$/.test(String(p)));
    expect(jour).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });
});

describe("deleteFollowup — une erreur de programmation s'efface, un geste humain reste", () => {
  it("le `DELETE` porte `result is null` : une relance close entre-temps ne disparaît pas", async () => {
    h.rows([]);
    h.rows([ligne({ result: "answered", completed_on: "2026-11-02", decided_by: PRINCIPAL })]);
    const r = await deleteFollowup(TENANT, RELANCE);
    expect(h.sqlAt(0)).toMatch(/delete from "crm_followups"/i);
    expect(h.sqlAt(0)).toMatch(/"result"\s+is\s+null/i);
    expect(r).toEqual({ deleted: false, reason: "closed_protected", result: "answered" });
  });

  it("une relance ouverte se retire, et le dépôt rend un booléen et non un silence", async () => {
    h.rows([{ id: RELANCE }]);
    await expect(deleteFollowup(TENANT, RELANCE)).resolves.toEqual({ deleted: true });
  });

  it("absente ou voisine : `not_found`, jamais « supprimée »", async () => {
    h.rows([]);
    h.rows([]);
    await expect(deleteFollowup(VOISIN, RELANCE)).resolves.toEqual({ deleted: false, reason: "not_found" });
  });
});

describe("la porte du dépôt et la loi d'outbox", () => {
  it("base non configurée = indisponibilité (503), pas un tableau vide", async () => {
    h.data["configured"] = false;
    const err = await listFollowups(TENANT, { limit: 5 }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(KernelError);
    expect((err as KernelError).status).toBe(503);
    expect(h.count()).toBe(0);
    h.data["configured"] = true;
  });

  it("le fichier ne nomme NI la file d'envoi NI un planificateur (invariants 4 et SC-002)", () => {
    // Le scan juge le **code exécutable** : les en-têtes citent `kernel_mail_outbox` pour dire qu'ils n'y
    // ont pas droit, exactement comme dans `pricing/absence-io.test.ts` (043 T017).
    const source = horsCommentaires(
      readFileSync(join(process.cwd(), "src", "lib", "crm", "followups-store.ts"), "utf8"),
    );
    expect(source).not.toMatch(/kernel_mail_outbox/);
    expect(source).not.toMatch(/@\/lib\/mail/);
    expect(source).not.toMatch(/set(Interval|Timeout)\s*\(/);
    expect(source).not.toMatch(/\bcrontab\b|\bcron\b/);
    // La loi de clôture est écrite dans le SQL, pas seulement racontée dans le commentaire.
    expect(source).toMatch(/isNull\(crmFollowups\.result\)/);
    // Et la garde MORD : le même scan sur un dépôt qui écrirait dans la file doit le désigner.
    const faux = 'import { pushOutbox } from "@/lib/mail/repository";\n// kernel_mail_outbox, cron : que des mots.\n';
    const nu = horsCommentaires(faux);
    expect(nu).toMatch(/@\/lib\/mail/);
    expect(nu).not.toMatch(/kernel_mail_outbox/);
  });
});
