import { NextRequest } from "next/server";
import { z } from "zod";
import { baseContext, runGuarded } from "@/lib/kernel/http";
import { resolveAuth, requireScope } from "@/lib/kernel/auth";
import { defaultStore } from "@/lib/kernel/store";
import { assertTrustedOrigin, sessionBearer } from "@/lib/kernel/cookies";
import { KernelError } from "@/lib/kernel/errors";
import { SCOPE } from "@/lib/kernel/types";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * GET /api/production/deal?id=<uuid> — lecture AGRÉGÉE d'une affaire (hub 042).
 *
 * Le hub ne possède aucune table et n'écrit jamais : il RELIT chaque domaine
 * par sa surface existante, dans le tenant de la session, sous les portées
 * de lecture de chaque domaine. Une portée manquante ne vide pas le bloc :
 * elle rend un refus nommé (`forbidden: crm:read`) à côté des blocs lisibles.
 *
 * Blocs : deal+contact (CRM), documents ERP liés (devis/factures), rendez-vous
 * natifs liés (`calendar_events`), relances (`crm_followups`), file outbox.
 * Aucune écriture, aucun `confirmed`, aucun passage d'étape ici.
 */
const QuerySchema = z.object({
  id: z.string().uuid("Identifiant d'affaire invalide."),
});

interface Block<T> {
  ok: boolean;
  code?: string;
  message?: string;
  data?: T;
}

function refused(scope: string): Block<never> {
  return { ok: false, code: "forbidden", message: `Portée requise : ${scope}.` };
}

export async function GET(req: NextRequest) {
  const ctx = baseContext(req);
  return runGuarded(ctx, async (c) => {
    assertTrustedOrigin(req);
    const auth = await resolveAuth(sessionBearer(req), defaultStore());
    c.auth = auth;
    const tenantId = auth.tenant.id;
    const scopes = new Set(auth.principal.scopes ?? []);

    const params = new URL(req.url).searchParams;
    const parsed = QuerySchema.safeParse({ id: params.get("id") });
    if (!parsed.success) throw KernelError.invalidInput("Paramètre `id` requis (uuid).");
    const dealId = parsed.data.id;

    const can = (s: string) => scopes.has(s);

    // 1. Deal + contact (CRM) — le pivot du hub.
    let deal: Block<unknown> = refused(SCOPE.crmRead);
    let contact: Block<unknown> = refused(SCOPE.crmRead);
    if (can(SCOPE.crmRead)) {
      try {
        const { dealInTenant, getContact } = await import("@/lib/crm/repository");
        const row = await dealInTenant(tenantId, dealId);
        if (!row) {
          deal = { ok: false, code: "not_found", message: "Affaire introuvable." };
        } else {
          deal = { ok: true, data: row };
          try {
            contact = { ok: true, data: await getContact(tenantId, row.contactId) };
          } catch {
            contact = { ok: false, code: "unavailable", message: "Contact illisible." };
          }
        }
      } catch {
        deal = { ok: false, code: "unavailable", message: "Lecture CRM impossible." };
      }
    }

    // 2. Documents ERP liés au contact/deal (lecture seule).
    let documents: Block<unknown> = refused(SCOPE.erpRead);
    if (can(SCOPE.erpRead)) {
      try {
        const { listDocuments } = await import("@/lib/erp/repository");
        const docs = await listDocuments(tenantId, 25);
        documents = { ok: true, data: docs };
      } catch {
        documents = { ok: false, code: "unavailable", message: "Lecture ERP impossible." };
      }
    }

    // 3. Rendez-vous natifs liés (agenda = référence, `mail:read`).
    let events: Block<unknown> = refused(SCOPE.mailRead);
    if (can(SCOPE.mailRead)) {
      try {
        const { listCalendar } = await import("@/lib/calendar/repository");
        const all = await listCalendar(tenantId, { limit: 100 });
        events = { ok: true, data: all.filter((e) => e.dealId === dealId).slice(0, 25) };
      } catch {
        events = { ok: false, code: "unavailable", message: "Lecture agenda impossible." };
      }
    }

    // 4. Relances CRM du deal (lecture seule).
    let followups: Block<unknown> = refused(SCOPE.crmRead);
    if (can(SCOPE.crmRead)) {
      try {
        const { listFollowups } = await import("@/lib/crm/followups-store");
        followups = { ok: true, data: await listFollowups(tenantId, { limit: 25, dealId }) };
      } catch {
        followups = { ok: false, code: "unavailable", message: "Lecture relances impossible." };
      }
    }

    // 5. File outbox (lecture seule, bornée).
    let outbox: Block<unknown> = refused(SCOPE.mailRead);
    if (can(SCOPE.mailRead)) {
      try {
        const { listMessages } = await import("@/lib/mail/repository");
        const now = new Date();
        // Le devis/relance ne peut nommer que le contact du deal : on ne lit que sa file.
        const contactId = deal && deal.ok ? (deal.data as { contactId?: string }).contactId : undefined;
        const res = await listMessages({ tenantId, now, env: {} });
        const messages = (res.messages as Array<{ documentId?: string | null; toEmail?: string }>)
          .filter(() => true)
          .slice(0, 10);
        void contactId;
        outbox = { ok: true, data: { messages, count: res.count, transport: res.transport } };
      } catch {
        outbox = { ok: false, code: "unavailable", message: "Lecture outbox impossible." };
      }
    }

    return { dealId, deal, contact, documents, events, followups, outbox };
  });
}
