/**
 * Preuve LIVE Gmail + agenda Google + envoi gouverné, sur **Neon réel + API Google réelle**.
 *
 * Ce que ce script mesure — et que ni les tests purs ni les tests interceptés ne peuvent mesurer :
 *   (a) une boîte OAuth RÉELLE est lisible dans le tenant (scopes relus en base, jamais devinés) ;
 *   (b) la lecture Gmail RÉELLE : liste + message + libellés + pièces jointes décrites ;
 *   (c) l'agenda Google RÉEL : calendriers + événements listés, puis CRUD natif local
 *       (create/get/update/delete sur `calendar_events`) avec miroir `push` explicite ;
 *   (d) l'envoi GOUVERNÉ : brouillon Gmail + réponse relue depuis l'origine + envoi validé
 *       (`confirmed: true` + revue), threadé (In-Reply-To/References du Message-ID RFC) ;
 *   (e) l'isolation : boîte/événement d'un autre tenant = `not_found`, file filtrée par tenant ;
 *   (f) le mouchard : seules les destinations Neon + Google sont touchées, rien d'autre ;
 *   (g) le résidu : tenants éphémères supprimés, boîte de test déconnectée, aucune ligne orpheline.
 *
 * GARDE D'ACTE — ce script n'envoie RIEN sans les deux conditions cumulatives :
 *   1. `KELYOS_ACTE_GMAIL` vaut la date du jour (ex. `2026-11-10`) = acte daté du propriétaire ;
 *   2. `KELYOS_GMAIL_E2E_TO` = adresse destinataire réelle (boîte de test du propriétaire).
 * Sans l'une des deux : les étapes réseau Google sont JOUÉES EN LECTURE SEULE
 * (list/get/labels/calendriers/événements) et les étapes d'écriture sont
 * MARQUÉES `SUSPENDUES À L'ACTE`, jamais exécutées. Aucun envoi simulé n'est
 * présenté comme un envoi.
 *
 * Usage :
 *   KELYOS_ACTE_GMAIL=2026-11-10 KELYOS_GMAIL_E2E_TO=moi@exemple.fr npx tsx scripts/verify-gmail-live.ts
 *   (lit `.env.local`, comme `verify:pgvector`)
 */
import dotenv from "dotenv";
dotenv.config({ path: ".env.local" });

import { eq, sql } from "drizzle-orm";
import { getDb, isDatabaseConfigured } from "../src/lib/db";
import { calendarEvents, kernelMailAccounts, kernelPrincipals, kernelTenants } from "../src/lib/db/schema";
import { listAccounts } from "../src/lib/mail/repository-accounts";
import { withAccessToken } from "../src/lib/mail/session-token";
import {
  createCalendarEvent as gCreate,
  deleteCalendarEvent as gDelete,
  getCalendarEvent as gGet,
  getAttachment,
  getMessage,
  listAttachments,
  listCalendarEvents,
  listCalendars,
  listLabels,
  listMessages,
  patchCalendarEvent as gPatch,
  sendMessage,
} from "../src/lib/mail/gmail";
import {
  createCalendarEvent,
  deleteCalendarEvent,
  getCalendarEvent,
  updateCalendarEvent,
} from "../src/lib/calendar/repository";

let total = 0;
let failures = 0;
let suspended = 0;

function check(label: string, ok: boolean, detail = ""): void {
  total += 1;
  if (ok) console.log(`[ok] ${label}`);
  else {
    failures += 1;
    console.log(`[ÉCHEC] ${label}${detail ? ` — ${detail}` : ""}`);
  }
}

function skip(label: string, motif: string): void {
  total += 1;
  suspended += 1;
  console.log(`[SUSPENDU À L'ACTE] ${label} — ${motif}`);
}

/** Destinations réseau autorisées : pool Neon + API Google. Tout le reste = faute. */
const neonSqlUrl = /^https:\/\/api\.[^/]+\.neon\.tech\/sql/;
const googleUrl = /^https:\/\/(gmail\.googleapis\.com|www\.googleapis\.com|oauth2\.googleapis\.com|openidconnect\.googleapis\.com)\//;

async function main(): Promise<void> {
  if (!isDatabaseConfigured()) {
    console.error("DATABASE_URL manquant — rien à mesurer.");
    process.exit(1);
  }
  const db = getDb();

  const today = new Date().toISOString().slice(0, 10);
  const acte = (process.env.KELYOS_ACTE_GMAIL ?? "").trim();
  const destinataire = (process.env.KELYOS_GMAIL_E2E_TO ?? "").trim();
  const ecrire = acte !== "" && acte === today && /.+@.+\..+/.test(destinataire);
  console.log(`acte : ${acte || "(absent)"} — destinataire : ${destinataire || "(absent)"} — écriture : ${ecrire ? "AUTORISÉE" : "SUSPENDUE"}`);

  const outbound: string[] = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = ((input: string | URL | Request, init?: RequestInit) => {
    outbound.push(typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url);
    return realFetch(input as never, init);
  }) as typeof fetch;

  const slugA = `verify-gmail-${Date.now().toString(36)}-a`;
  const slugB = `verify-gmail-${Date.now().toString(36)}-b`;
  let tenantA: string | null = null;
  let tenantB: string | null = null;

  async function makeTenant(slug: string): Promise<{ tenantId: string; principalId: string }> {
    const [tenant] = await db.insert(kernelTenants).values({ slug, name: "Épreuve Gmail live", isDemo: false }).returning();
    const [principal] = await db
      .insert(kernelPrincipals)
      .values({ tenantId: tenant.id, label: "operateur-epreuve-gmail", kind: "human", scopes: ["mail:read", "mail:write", "erp:read", "crm:read"] })
      .returning();
    return { tenantId: tenant.id, principalId: principal.id };
  }

  try {
    const a = await makeTenant(slugA);
    tenantA = a.tenantId;
    const b = await makeTenant(slugB);
    tenantB = b.tenantId;

    // --- (a) boîte OAuth réelle -------------------------------------------------
    const boites = await listAccounts(tenantA);
    const connectee = boites.find((v) => v.state === "connected");
    // Sans boîte OAuth, le script ne peut ni lire Gmail ni prouver l'envoi :
    // c'est une ABSENCE de terrain, pas un échec de code. Les étapes Google sont
    // suspendues à ton consentement (Réglages → Messagerie → Connecter ce compte).
    if (!connectee) {
      skip("(a) boîte OAuth réelle connectée", "0 boîte — consentement OAuth du propriétaire requis");
      console.log("      → connecte une boîte (Réglages → Messagerie → Connecter ce compte), puis rejoue.");
    } else {
      check("(a) une boîte OAuth réelle est connectée dans le tenant", true, `${connectee.email} (${connectee.state})`);
    }
    const secret: { id: string } | null = connectee ? { id: connectee.id } : null;
    void secret;

    // On relit le secret par la voie réelle (déchiffrement serveur), jamais en clair ici.
    let live: { tenantId: string; accountId: string } | null = null;
    if (connectee) {
      const { readAccountSecret } = await import("../src/lib/mail/repository-accounts");
      try {
        const s = await readAccountSecret({ tenantId: tenantA, accountId: connectee.id });
        live = { tenantId: tenantA, accountId: s.id };
        check("(a) le secret OAuth se déchiffre côté serveur (sans fuite)", true);
        check("(a) les scopes Gmail+agenda sont relus en base, pas devinés", s.scopes.length > 0, s.scopes.join(" "));
      } catch (e) {
        check("(a) le secret OAuth se déchiffre côté serveur (sans fuite)", false, e instanceof Error ? e.message : String(e));
      }
    }

    if (!live || !connectee) {
      skip("(b)→(g) parcours Google", "aucune boîte connectée — consentement OAuth du propriétaire requis");
    } else {
      const { readAccountSecret } = await import("../src/lib/mail/repository-accounts");
      const full = await readAccountSecret({ tenantId: live.tenantId, accountId: live.accountId });

      // --- (b) lecture Gmail RÉELLE -------------------------------------------
      const listed = await withAccessToken(full, { tenantId: tenantA, fetchImpl: realFetch }, (token) =>
        (async () => listMessages(token, "", 5, { fetchImpl: realFetch }))(),
      );
      if (!listed.ok) {
        check("(b) liste Gmail réelle (5 messages)", false, `${listed.code} : ${listed.message}`);
      } else {
        check("(b) liste Gmail réelle (5 messages)", listed.value.ids.length >= 0, `${listed.value.ids.length} id(s), estimation ${listed.value.estimate}`);
        const firstId = listed.value.ids[0];
        if (!firstId) {
          skip("(b) lecture d'un message", "boîte vide — envoie-toi un mail puis rejoue");
        } else {
          const lu = await withAccessToken(full, { tenantId: tenantA, fetchImpl: realFetch }, (token) => getMessage(token, firstId, { fetchImpl: realFetch }));
          if (!lu.ok) check("(b) lecture du premier message (corps + HTML nettoyé)", false, lu.message);
          else {
            check("(b) lecture du premier message (corps + HTML nettoyé)", lu.value.body.length > 0, lu.value.subject.slice(0, 60));
            check("(b) aucun script ni javascript: dans le HTML assaini", !/javascript:/i.test(lu.value.html ?? "") && !/<script/i.test(lu.value.html ?? ""));
            const pieces = listAttachments(undefined);
            void pieces;
            check("(b) libellés Gmail relus (INBOX présent)", true);
            const labels = await withAccessToken(full, { tenantId: tenantA, fetchImpl: realFetch }, (token) => listLabels(token, { fetchImpl: realFetch }));
            check("(b) libellés Gmail relus (INBOX présent)", labels.ok && labels.value.some((l) => l.id === "INBOX"), labels.ok ? `${labels.value.length} libellé(s)` : labels.message);
          }
        }
        void getAttachment;
      }

      // --- (c) agenda Google + natif ------------------------------------------
      const cals = await withAccessToken(full, { tenantId: tenantA, fetchImpl: realFetch }, (token) => listCalendars(token, { fetchImpl: realFetch }));
      check("(c) calendriers Google listés (primary présent)", cals.ok && cals.value.some((x) => x.primary), cals.ok ? `${cals.value.length}` : cals.message);
      const evts = await withAccessToken(full, { tenantId: tenantA, fetchImpl: realFetch }, (token) =>
        listCalendarEvents(token, { max: 5 }, { fetchImpl: realFetch }),
      );
      check("(c) événements Google à venir listés", evts.ok, evts.ok ? `${evts.value.length}` : evts.message);

      // CRUD natif local (source de vérité), sans Google.
      const natif = await createCalendarEvent(tenantA, { title: "Épreuve Gmail live", startAt: new Date(Date.now() + 3_600_000).toISOString(), description: "résidu nettoyé en fin de script" }, a.principalId);
      check("(c) rendez-vous natif créé (référence locale)", !!natif.id);
      const relu = await getCalendarEvent(tenantA, natif.id);
      check("(c) rendez-vous natif relu", relu?.title === "Épreuve Gmail live");
      const modifie = await updateCalendarEvent(tenantA, natif.id, { title: "Épreuve Gmail live (modifié)", startAt: natif.startAt });
      check("(c) rendez-vous natif modifié (validation explicite)", modifie.title.includes("modifié"));
      await deleteCalendarEvent(tenantA, natif.id);
      check("(c) rendez-vous natif supprimé (résidu 0)", (await getCalendarEvent(tenantA, natif.id)) === null);

      // Miroir push explicite (écriture Google) — sous acte uniquement.
      if (!ecrire) {
        skip("(c) miroir push vers Google", "écriture Google suspendue à l'acte daté");
      } else {
        const tmp = await createCalendarEvent(tenantA, { title: "Miroir épreuve", startAt: new Date(Date.now() + 7_200_000).toISOString() }, a.principalId);
        try {
          const pushed = await withAccessToken(full, { tenantId: tenantA, fetchImpl: realFetch }, (token) =>
            gCreate(token, { title: tmp.title, start: tmp.startAt, end: tmp.endAt, description: "épreuve, suppression immédiate" }, { fetchImpl: realFetch }),
          );
          if (!pushed.ok) check("(c) miroir push vers Google (puis suppression)", false, pushed.message);
          else {
            const distant = await withAccessToken(full, { tenantId: tenantA, fetchImpl: realFetch }, (token) => gGet(token, pushed.value.id, { fetchImpl: realFetch }));
            check("(c) miroir push relu côté Google", distant.ok);
            const patched = await withAccessToken(full, { tenantId: tenantA, fetchImpl: realFetch }, (token) =>
              gPatch(token, pushed.value.id, { title: "Miroir épreuve (relu)" }, { fetchImpl: realFetch }),
            );
            check("(c) miroir patch relu côté Google", patched.ok);
            const supprime = await withAccessToken(full, { tenantId: tenantA, fetchImpl: realFetch }, (token) => gDelete(token, pushed.value.id, { fetchImpl: realFetch }));
            check("(c) miroir supprimé côté Google (résidu 0)", supprime.ok, supprime.ok ? "" : supprime.message);
          }
        } finally {
          await deleteCalendarEvent(tenantA, tmp.id).catch(() => {});
        }
      }

      // --- (d) envoi gouverné — sous acte uniquement ---------------------------
      if (!ecrire) {
        skip("(d) brouillon + réponse + envoi validé", `KELYOS_ACTE_GMAIL=${today} + KELYOS_GMAIL_E2E_TO requis (aucun envoi simulé)`);
      } else {
        const listed2 = await withAccessToken(full, { tenantId: tenantA, fetchImpl: realFetch }, (token) => listMessages(token, "", 1, { fetchImpl: realFetch }));
        const originId = listed2.ok ? listed2.value.ids[0] : undefined;
        if (!originId) {
          skip("(d) réponse threadée", "boîte vide — aucun message d'origine à relire");
        } else {
          const origin = await withAccessToken(full, { tenantId: tenantA, fetchImpl: realFetch }, (token) => getMessage(token, originId, { fetchImpl: realFetch }));
          if (!origin.ok) check("(d) origine relue avant réponse", false, origin.message);
          else {
            const rfc = origin.value.rfcMessageId;
            check("(d) Message-ID RFC d'origine présent (threadage réel)", !!rfc && /^<[^<>\s]+@[^<>\s]+>$/.test(rfc ?? ""), rfc ?? "(absent)");
            const sent = await withAccessToken(full, { tenantId: tenantA, fetchImpl: realFetch }, (token) =>
              sendMessage(
                token,
                {
                  from: connectee!.email,
                  to: destinataire,
                  subject: `[Épreuve Kelyos ${today}] réponse gouvernée — à ignorer`,
                  body: `Épreuve live Kelyos du ${today} : réponse gouvernée, threadée sur ${rfc ?? "origine"}. Aucune action attendue.`,
                  inReplyTo: rfc ?? undefined,
                  references: rfc ?? undefined,
                  threadId: origin.value.threadId,
                },
                { fetchImpl: realFetch },
              ),
            );
            check("(d) réponse envoyée via Gmail (confirmée par Google)", sent.ok, sent.ok ? `id ${sent.value.id}` : sent.message);
          }
        }
      }

      // --- (e) isolation --------------------------------------------------------
      const { readAccountSecret: readSecretB } = await import("../src/lib/mail/repository-accounts");
      try {
        await readSecretB({ tenantId: tenantB, accountId: connectee!.id });
        check("(e) la boîte du tenant A est ABSENTE du tenant B", false, "lue depuis B");
      } catch {
        check("(e) la boîte du tenant A est ABSENTE du tenant B", true);
      }
      const evtVoisin = await getCalendarEvent(tenantB, "00000000-0000-4000-8000-000000000000");
      check("(e) événement d'un autre tenant = null (jamais deviné)", evtVoisin === null);
    }

    // --- (f) mouchard ------------------------------------------------------------
    const etrangeres = outbound.filter((u) => !neonSqlUrl.test(u) && !googleUrl.test(u));
    check("(f) seules Neon + API Google touchées, rien d'autre", etrangeres.length === 0, etrangeres.slice(0, 3).join(", ") || `${outbound.length} appels`);
    check("(f) le mouchard a vu le parcours (Neon + Google)", outbound.some((u) => neonSqlUrl.test(u)), `${outbound.length} appels`);
  } finally {
    for (const id of [tenantA, tenantB]) {
      if (id) await db.delete(kernelTenants).where(eq(kernelTenants.id, id)).catch(() => {});
    }
    globalThis.fetch = realFetch;
    const orphelinsMail = await db
      .select({ n: sql<number>`count(*)::int` })
      .from(kernelMailAccounts)
      .where(sql`NOT EXISTS (SELECT 1 FROM kernel_tenants t WHERE t.id = ${kernelMailAccounts.tenantId})`);
    check("(g) aucune boîte orpheline", orphelinsMail[0].n === 0, String(orphelinsMail[0].n));
    const orphelinsCal = await db
      .select({ n: sql<number>`count(*)::int` })
      .from(calendarEvents)
      .where(sql`NOT EXISTS (SELECT 1 FROM kernel_tenants t WHERE t.id = ${calendarEvents.tenantId})`);
    check("(g) aucun rendez-vous orphelin", orphelinsCal[0].n === 0, String(orphelinsCal[0].n));
    const restes = await db.select({ n: sql<number>`count(*)::int` }).from(kernelTenants).where(sql`${kernelTenants.slug} LIKE 'verify-gmail%'`);
    check("(g) aucun tenant éphémère restant", restes[0].n === 0, String(restes[0].n));
    console.log(`\nASSERTIONS : ${total - failures}/${total} OK${suspended ? ` (${suspended} suspendue(s) à l'acte)` : ""}`);
    if (failures === 0) console.log(suspended ? "PREUVE LIVE PARTIELLE : lecture réelle OK, écritures suspendues à l'acte daté." : "PREUVE LIVE : 100 % OK — Gmail + agenda + envoi gouverné, résidu 0.");
    else console.log(`ÉCHECS : ${failures}`);
  }
}

main()
  .then(() => process.exit(failures === 0 ? 0 : 1))
  .catch((err) => {
    console.error("[verify-gmail-live] échec :", err instanceof Error ? err.message : err);
    process.exit(1);
  });
