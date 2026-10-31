/**
 * Feature 016 — preuve LIVE du CRM gouverné (contacts / affaires / pipeline).
 *
 * Ce script n'est PAS un test unitaire : il touche la base réelle (Neon), ouvre de
 * vraies sessions par cookie et appelle les handlers de route importés. Il établit,
 * dans l'ordre :
 *   T-A  sans session, contacts et affaires répondent 401 (aucune donnée servie) ;
 *   T-B  un tenant neuf voit un CRM vide, sans identifiant de tenant dans la sortie ;
 *   T-C  l'unicité de l'e-mail est PAR TENANT : doublon → 409 dans A, accepté dans B ;
 *   T-D  un `tenantId` envoyé par le client est sans effet (le tenant vient de la session) ;
 *   T-E  une affaire ne peut pas pointer le contact d'un AUTRE tenant, ni par le dépôt
 *        (404) ni par la base (clé composite `(tenant_id, contact_id)` → 23503) ;
 *   T-F  lire/écrire les données d'autrui est INDISTINGUABLE de leur inexistence (404) ;
 *   T-G  le passage d'étape est décidé par `canTransition` : recul → 409, gagnée
 *        terminale → 409, avance légale → 200 avec horodatage ;
 *   T-H  supprimer un contact qui porte des affaires est REFUSÉ avec le compte réel,
 *        puis accepté une fois les affaires parties ;
 *   T-I  le pipeline ne mélange pas les devises et compte ce qui existe ;
 *   T-J  les portées sont réellement exigées (crm:read / crm:write), et une requête
 *        cross-site est refusée AVANT toute résolution de session.
 *
 * Aucun mot de passe, jeton ou identifiant interne n'est journalisé. Tous les tenants
 * créés sont supprimés à la fin (nettoyage de secours inclus).
 *
 * Usage : node node_modules/tsx/dist/cli.mjs scripts/verify-crm-live.ts
 */
import path from "node:path";
import * as dotenv from "dotenv";
import { NextRequest } from "next/server";
import { inArray } from "drizzle-orm";
import { getDb, isDatabaseConfigured } from "../src/lib/db";
import {
  crmContacts,
  crmDeals,
  kernelCredentials,
  kernelIdentities,
  kernelPrincipals,
  kernelProjects,
  kernelSessions,
  kernelTenants,
} from "../src/lib/db/schema";
import { provisionRealUser } from "../src/lib/kernel/identities";
import {
  DELETE as contactsDelete,
  GET as contactsGet,
  PATCH as contactsPatch,
  POST as contactsPost,
} from "../src/app/api/crm/contacts/route";
import {
  DELETE as dealsDelete,
  GET as dealsGet,
  PATCH as dealsPatch,
  POST as dealsPost,
} from "../src/app/api/crm/deals/route";
import { GET as pipelineGet } from "../src/app/api/crm/pipeline/route";
import { POST as loginPost } from "../src/app/api/auth/login/route";

const BASE = "http://localhost";
const PASSWORD = "verification-p016-2026";
const CRM_SCOPES = ["identity:read", "project:read", "project:write", "crm:read", "crm:write"];
const CRM_READ_ONLY_SCOPES = ["identity:read", "crm:read"];
const NO_CRM_SCOPES = ["identity:read", "project:read", "project:write"];

let failures = 0;

function check(label: string, condition: boolean, detail = ""): void {
  if (condition) {
    console.log(`[${label}] OK${detail ? ` — ${detail}` : ""}`);
  } else {
    failures += 1;
    console.error(`[${label}] KO${detail ? ` — ${detail}` : ""}`);
  }
}

function request(
  pathname: string,
  options: { method?: string; cookie?: string; body?: unknown; headers?: Record<string, string> } = {},
): NextRequest {
  const headers: Record<string, string> = { host: "localhost", ...options.headers };
  if (options.cookie) headers.cookie = `kelyos_session=${options.cookie}`;
  if (options.body !== undefined) headers["content-type"] = "application/json";
  return new NextRequest(`${BASE}${pathname}`, {
    method: options.method ?? "GET",
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });
}

interface Envelope {
  ok: boolean;
  data?: Record<string, unknown>;
  error?: { code?: string; message?: string; details?: unknown };
  correlationId?: string;
}

async function readAll(res: Response): Promise<{ body: Envelope; text: string; status: number }> {
  const text = await res.text();
  try {
    return { body: JSON.parse(text) as Envelope, text, status: res.status };
  } catch {
    return { body: { ok: false }, text, status: res.status };
  }
}

async function envelope(res: Response): Promise<Envelope> {
  return (await readAll(res)).body;
}

function cookieOf(res: Response): string | null {
  const raw = res.headers.get("set-cookie") ?? "";
  const match = raw.match(/kelyos_session=([^;]+)/);
  return match ? match[1] : null;
}

async function login(email: string): Promise<string | null> {
  const res = await loginPost(request("/api/auth/login", { method: "POST", body: { email, password: PASSWORD } }));
  return res.status === 200 ? cookieOf(res) : null;
}

interface ContactJson {
  id?: string;
  name?: string;
  email?: string | null;
  status?: string;
}
interface DealJson {
  id?: string;
  contactId?: string;
  contactName?: string;
  stage?: string;
  amountCents?: number;
  currency?: string;
  wonAt?: string | null;
  lostAt?: string | null;
}
interface PipelineJson {
  openCount?: number;
  openTotalCents?: number;
  weightedTotalCents?: number;
  wonCount?: number;
  wonTotalCents?: number;
  lostCount?: number;
  currency?: string;
  columns?: Array<{ stage: string; deals: unknown[] }>;
  outcomes?: Array<{ stage: string; deals: unknown[] }>;
}

/** Vrai si l'erreur vient d'une contrainte d'intégrité PostgreSQL. */
function pgCode(err: unknown): string | null {
  if (typeof err === "object" && err !== null) {
    const record = err as Record<string, unknown>;
    const code = record.code ?? (record.cause as Record<string, unknown> | undefined)?.code;
    if (typeof code === "string") return code;
  }
  return null;
}

async function main(): Promise<number> {
  dotenv.config({ path: path.resolve(__dirname, "..", ".env.local") });

  if (!isDatabaseConfigured()) {
    console.error("DATABASE_URL absent : preuve live impossible (exit 2).");
    return 2;
  }

  const db = getDb();
  const stamp = Date.now().toString(36);
  const slugA = `p016-a-${stamp}`;
  const slugB = `p016-b-${stamp}`;
  const slugC = `p016-c-${stamp}`;
  const slugD = `p016-d-${stamp}`;
  const emailA = `operateur-a-${stamp}@p016.test`;
  const emailB = `operateur-b-${stamp}@p016.test`;
  const emailC = `operateur-c-${stamp}@p016.test`;
  const emailD = `operateur-d-${stamp}@p016.test`;
  const sharedEmail = `contact-partage-${stamp}@p016.test`;
  const createdSlugs = [slugA, slugB, slugC, slugD];

  let contactAId: string | null = null;
  let contactBId: string | null = null;
  const dealIds: string[] = [];

  try {
    /* ── T-A : rien sans session ─────────────────────────────────────────── */
    const anonContacts = await readAll(await contactsGet(request("/api/crm/contacts")));
    const anonDeals = await readAll(await dealsGet(request("/api/crm/deals")));
    const anonPipeline = await readAll(await pipelineGet(request("/api/crm/pipeline")));
    check("T-A", anonContacts.status === 401, `GET contacts sans session → ${anonContacts.status}`);
    check("T-A", anonDeals.status === 401, `GET deals sans session → ${anonDeals.status}`);
    check("T-A", anonPipeline.status === 401, `GET pipeline sans session → ${anonPipeline.status}`);
    check(
      "T-A",
      anonContacts.body.data === undefined && anonContacts.body.error?.code === "unauthorized",
      "refus gouverné, aucune donnée servie",
    );
    check(
      "T-A",
      (await contactsPost(request("/api/crm/contacts", { method: "POST", body: { name: "Sonde" } }))).status === 401,
      "POST contact sans session → 401",
    );
    check(
      "T-A",
      (await dealsDelete(request("/api/crm/deals?id=11111111-1111-4111-8111-111111111111"))).status === 401,
      "DELETE affaire sans session → 401",
    );

    /* ── Provisionnement de quatre espaces éphémères ─────────────────────── */
    for (const [email, slug, label, scopes] of [
      [emailA, slugA, "Opérateur A", CRM_SCOPES],
      [emailB, slugB, "Opérateur B", CRM_SCOPES],
      [emailC, slugC, "Opérateur C (lecture)", CRM_READ_ONLY_SCOPES],
      [emailD, slugD, "Opérateur D (sans CRM)", NO_CRM_SCOPES],
    ] as Array<[string, string, string, string[]]>) {
      await provisionRealUser({ email, password: PASSWORD, tenantSlug: slug, label, scopes });
    }

    const cookieA = await login(emailA);
    const cookieB = await login(emailB);
    const cookieC = await login(emailC);
    const cookieD = await login(emailD);
    check("T-B", Boolean(cookieA && cookieB && cookieC && cookieD), "quatre sessions réelles ouvertes");

    /* ── T-B : espaces neufs, CRM vide, projection sans tenant ───────────── */
    const listA0 = await readAll(await contactsGet(request("/api/crm/contacts", { cookie: cookieA ?? "" })));
    const dealsA0 = await readAll(await dealsGet(request("/api/crm/deals", { cookie: cookieA ?? "" })));
    const pipeA0 = await readAll(await pipelineGet(request("/api/crm/pipeline", { cookie: cookieA ?? "" })));
    check("T-B", listA0.status === 200 && listA0.body.data?.count === 0, "CRM de A vide à la naissance");
    check("T-B", dealsA0.status === 200 && dealsA0.body.data?.count === 0, "aucune affaire sur un tenant neuf");
    const pipeA0View = (pipeA0.body.data?.pipeline ?? {}) as PipelineJson;
    check("T-B", pipeA0.status === 200 && pipeA0View.openCount === 0, "pipeline vide");
    check(
      "T-B",
      !/tenantId|createdBy|kernel_project/i.test(listA0.text + dealsA0.text + pipeA0.text),
      "aucun identifiant de tenant ou d'auteur dans les sorties",
    );

    const [tenantARow] = await db.select().from(kernelTenants).where(inArray(kernelTenants.slug, [slugA]));
    const [tenantBRow] = await db.select().from(kernelTenants).where(inArray(kernelTenants.slug, [slugB]));
    check("T-B", Boolean(tenantARow && tenantBRow), "les deux espaces existent réellement en base");

    /* ── T-C / T-D : création, unicité PAR TENANT, tenant de session ──────── */
    const createdA = await readAll(
      await contactsPost(
        request("/api/crm/contacts", {
          method: "POST",
          cookie: cookieA ?? "",
          body: {
            name: "Jean Martin",
            company: "Acme",
            email: sharedEmail,
            phone: "+33 1 23 45 67 89",
            status: "lead",
            tenantId: "tenant-etranger",
          },
        }),
      ),
    );
    const contactA = (createdA.body.data?.contact ?? {}) as ContactJson;
    contactAId = typeof contactA.id === "string" ? contactA.id : null;
    check("T-C", createdA.status === 200, `POST contact A → ${createdA.status}`);
    check("T-C", typeof contactAId === "string" && contactAId.length === 36, "identifiant de contact émis");
    check("T-C", contactA.name === "Jean Martin" && contactA.status === "lead", "champs conservés");
    check("T-D", !/tenantId|tenant-etranger/i.test(createdA.text), "le tenant client n'apparaît nulle part");

    // Même e-mail, même tenant, casse différente : refusé par l'index partiel.
    const duplicateA = await readAll(
      await contactsPost(
        request("/api/crm/contacts", {
          method: "POST",
          cookie: cookieA ?? "",
          body: { name: "Jean Martin bis", email: sharedEmail.toUpperCase() },
        }),
      ),
    );
    check("T-C", duplicateA.status === 409, `doublon d'e-mail dans A → ${duplicateA.status}`);
    check("T-C", duplicateA.body.error?.code === "conflict", "code conflict");
    check(
      "T-C",
      /déjà|deja/i.test(String(duplicateA.body.error?.message ?? "")),
      "motif lisible sur le doublon",
    );

    // Le MÊME e-mail dans un autre tenant est légitime : l'unicité est par tenant.
    const createdB = await readAll(
      await contactsPost(
        request("/api/crm/contacts", {
          method: "POST",
          cookie: cookieB ?? "",
          body: { name: "Jean Martin (B)", email: sharedEmail },
        }),
      ),
    );
    const contactB = (createdB.body.data?.contact ?? {}) as ContactJson;
    contactBId = typeof contactB.id === "string" ? contactB.id : null;
    check("T-C", createdB.status === 200, `même e-mail dans B → ${createdB.status} (unicité par tenant)`);
    check("T-C", Boolean(contactBId) && contactBId !== contactAId, "deux contacts distincts, même e-mail");

    /* ── T-E : un contact d'un autre tenant est refusé, deux fois ────────── */
    const foreignContactDeal = await readAll(
      await dealsPost(
        request("/api/crm/deals", {
          method: "POST",
          cookie: cookieA ?? "",
          body: { contactId: contactBId, title: "Affaire sur le contact d'autrui" },
        }),
      ),
    );
    check("T-E", foreignContactDeal.status === 404, `contact de B depuis A → ${foreignContactDeal.status}`);
    check("T-E", foreignContactDeal.body.error?.code === "not_found", "404 indistinct, pas 403");

    // Le dépôt garde la porte ; la BASE la rend inreprésentable. On contourne le
    // dépôt pour prouver que la contrainte composite tient toute seule.
    let fkCode: string | null = null;
    try {
      await db.insert(crmDeals).values({
        tenantId: tenantARow.id,
        contactId: contactBId ?? "",
        title: "Insertion directe cross-tenant (doit échouer)",
      });
    } catch (err) {
      fkCode = pgCode(err);
    }
    check(
      "T-E",
      fkCode === "23503",
      `insertion directe (tenant A, contact B) refusée par la clé composite — code ${String(fkCode)}`,
    );
    const crossRows = await db
      .select({ id: crmDeals.id })
      .from(crmDeals)
      .where(inArray(crmDeals.tenantId, [tenantARow.id, tenantBRow.id]));
    check("T-E", crossRows.length === 0, "aucun lien cross-tenant n'a subsisté");

    /* ── Affaires réelles : avance, recul refusé, gagnée terminale ───────── */
    const deal1Res = await readAll(
      await dealsPost(
        request("/api/crm/deals", {
          method: "POST",
          cookie: cookieA ?? "",
          body: {
            contactId: contactAId,
            title: "Refonte du site",
            amountCents: 250000,
            currency: "EUR",
            expectedCloseDate: "2026-12-15",
            tenantId: "tenant-etranger",
          },
        }),
      ),
    );
    const deal1 = (deal1Res.body.data?.deal ?? {}) as DealJson;
    if (typeof deal1.id === "string") dealIds.push(deal1.id);
    check("T-E", deal1Res.status === 200, `POST affaire nominale → ${deal1Res.status}`);
    check("T-E", deal1.contactId === contactAId, "affaire rattachée au bon contact");
    check("T-E", deal1.contactName === "Jean Martin", "nom du contact joint dans la projection");
    check("T-E", deal1.stage === "new" && deal1.amountCents === 250000, "étape initiale et montant en centimes");

    const deal2Res = await readAll(
      await dealsPost(
        request("/api/crm/deals", {
          method: "POST",
          cookie: cookieA ?? "",
          body: { contactId: contactAId, title: "Audit UX", amountCents: 100000, currency: "EUR" },
        }),
      ),
    );
    const deal2 = (deal2Res.body.data?.deal ?? {}) as DealJson;
    if (typeof deal2.id === "string") dealIds.push(deal2.id);

    const deal3Res = await readAll(
      await dealsPost(
        request("/api/crm/deals", {
          method: "POST",
          cookie: cookieA ?? "",
          body: { contactId: contactAId, title: "Licence US", amountCents: 50000, currency: "USD" },
        }),
      ),
    );
    const deal3 = (deal3Res.body.data?.deal ?? {}) as DealJson;
    if (typeof deal3.id === "string") dealIds.push(deal3.id);
    check("T-I", deal2Res.status === 200 && deal3Res.status === 200, "trois affaires en base");

    const step = async (id: string | undefined, stage: string) =>
      readAll(await dealsPatch(request(`/api/crm/deals?id=${id ?? ""}`, { method: "PATCH", cookie: cookieA ?? "", body: { stage } })));

    const toQualified = await step(deal1.id, "qualified");
    const toProposal = await step(deal1.id, "proposal");
    check("T-G", toQualified.status === 200 && toProposal.status === 200, "avance new → qualified → proposal");
    check("T-G", ((toProposal.body.data?.deal ?? {}) as DealJson).stage === "proposal", "état écrit réellement");

    const backward = await step(deal1.id, "new");
    check("T-G", backward.status === 409, `recul proposal → new → ${backward.status} (et non 400/200)`);
    check("T-G", backward.body.error?.code === "conflict", "code conflict");
    check("T-G", /Recul/i.test(String(backward.body.error?.message ?? "")), "motif lisible sur le recul");

    const afterBackward = await readAll(await dealsGet(request("/api/crm/deals", { cookie: cookieA ?? "" })));
    const stillProposal = ((afterBackward.body.data?.deals ?? []) as DealJson[]).find((d) => d.id === deal1.id);
    check("T-G", stillProposal?.stage === "proposal", "l'état est resté « proposal » après le refus");

    const toWon = await step(deal1.id, "won");
    const wonDeal = (toWon.body.data?.deal ?? {}) as DealJson;
    check("T-G", toWon.status === 200 && wonDeal.stage === "won", "proposal → won accepté");
    check("T-G", typeof wonDeal.wonAt === "string" && wonDeal.wonAt.length > 0, "horodatage de clôture posé");
    check("T-G", wonDeal.lostAt === null, "aucun horodatage de perte parasite");

    const fromWon = await step(deal1.id, "lost");
    check("T-G", fromWon.status === 409, `ressortir une affaire gagnée → ${fromWon.status}`);
    check("T-G", /gagnée|gagnee/i.test(String(fromWon.body.error?.message ?? "")), "motif : gagnée est terminale");

    /* ── T-F : autrui est indistinguable de l'inexistant ─────────────────── */
    const foreignPatch = await contactsPatch(
      request(`/api/crm/contacts?id=${contactAId ?? ""}`, { method: "PATCH", cookie: cookieB ?? "", body: { name: "Détourné" } }),
    );
    const ghostPatch = await contactsPatch(
      request("/api/crm/contacts?id=11111111-1111-4111-8111-111111111111", {
        method: "PATCH",
        cookie: cookieB ?? "",
        body: { name: "Fantôme" },
      }),
    );
    check("T-F", foreignPatch.status === 404, `PATCH contact de A depuis B → ${foreignPatch.status}`);
    check("T-F", ghostPatch.status === 404, `PATCH contact inexistant → ${ghostPatch.status}`);
    check("T-F", (await envelope(foreignPatch)).error?.message === (await envelope(ghostPatch)).error?.message, "messages identiques");

    const foreignDealPatch = await dealsPatch(
      request(`/api/crm/deals?id=${deal1.id ?? ""}`, { method: "PATCH", cookie: cookieB ?? "", body: { title: "Détournée" } }),
    );
    check("T-F", foreignDealPatch.status === 404, `PATCH affaire de A depuis B → ${foreignDealPatch.status}`);

    const listB = await readAll(await dealsGet(request("/api/crm/deals", { cookie: cookieB ?? "" })));
    check("T-F", listB.body.data?.count === 0, `B ne voit aucune affaire de A (count=${String(listB.body.data?.count)})`);
    const contactBDeals = await db.select({ id: crmDeals.id }).from(crmDeals).where(inArray(crmDeals.tenantId, [tenantBRow.id]));
    check("T-F", contactBDeals.length === 0, "aucune affaire n'a été écrite dans le tenant B");

    /* ── T-H : un contact qui porte des affaires n'est pas supprimé ──────── */
    const refusedDelete = await readAll(
      await contactsDelete(request(`/api/crm/contacts?id=${contactAId ?? ""}`, { method: "DELETE", cookie: cookieA ?? "" })),
    );
    const refusedDetails = (refusedDelete.body.error?.details ?? {}) as { reason?: string; dealCount?: number };
    check("T-H", refusedDelete.status === 409, `suppression d'un contact chargé → ${refusedDelete.status}`);
    check("T-H", refusedDetails.reason === "has_deals" && refusedDetails.dealCount === 3, `compte réel transmis (${String(refusedDetails.dealCount)})`);

    /* ── T-I : pipeline — pas de mélange de devises ──────────────────────── */
    const pipeA1 = await readAll(await pipelineGet(request("/api/crm/pipeline", { cookie: cookieA ?? "" })));
    const view = (pipeA1.body.data?.pipeline ?? {}) as PipelineJson;
    check("T-I", pipeA1.status === 200, `GET pipeline → ${pipeA1.status}`);
    check("T-I", view.openCount === 2, `2 affaires ouvertes (${String(view.openCount)})`);
    check("T-I", view.wonCount === 1 && view.wonTotalCents === 250000, "une affaire gagnée, 2 500,00 €");
    check("T-I", view.currency === "EUR", "devise dominante EUR");
    check(
      "T-I",
      view.openTotalCents === 100000,
      `total ouvert = 1 000,00 € seulement (USD écarté, non additionné) — ${String(view.openTotalCents)}`,
    );
    // Deux affaires à « new » : EUR 1 000,00 (100000) et USD 500,00 (50000). La devise
    // dominante est EUR (2 affaires sur 3), donc seule l'affaire EUR entre dans le total
    // et le pondéré vaut 10 % de 100000 = 10000 — jamais 100000 + 50000.
    check(
      "T-I",
      view.weightedTotalCents === 10000,
      `pondéré = 10 % des seuls montants EUR = 100,00 € (${String(view.weightedTotalCents)})`,
    );
    check("T-I", (view.columns ?? []).some((c) => c.stage === "new" && c.deals.length === 2), "colonnes alimentées");

    /* ── T-J : portées et origine réellement exigées ─────────────────────── */
    const readOnlyPost = await contactsPost(
      request("/api/crm/contacts", { method: "POST", cookie: cookieC ?? "", body: { name: "Refusé" } }),
    );
    const readOnlyGet = await contactsGet(request("/api/crm/contacts", { cookie: cookieC ?? "" }));
    check("T-J", readOnlyGet.status === 200, "crm:read seul suffit pour LIRE");
    check("T-J", readOnlyPost.status === 403, `crm:read seul ne suffit pas pour ÉCRIRE → ${readOnlyPost.status}`);

    const noCrmGet = await contactsGet(request("/api/crm/contacts", { cookie: cookieD ?? "" }));
    const noCrmPost = await dealsPost(
      request("/api/crm/deals", { method: "POST", cookie: cookieD ?? "", body: { contactId: contactAId, title: "Refusé" } }),
    );
    check("T-J", noCrmGet.status === 403, `sans crm:read → ${noCrmGet.status}`);
    check("T-J", noCrmPost.status === 403, `sans crm:write → ${noCrmPost.status}`);

    const crossSite = await contactsPost(
      request("/api/crm/contacts", {
        method: "POST",
        cookie: cookieA ?? "",
        body: { name: "Origine douteuse" },
        headers: { "sec-fetch-site": "cross-site", origin: "https://evil.example" },
      }),
    );
    check("T-J", crossSite.status === 403, `origine cross-site → ${crossSite.status}`);
    const afterCrossSite = await readAll(await contactsGet(request("/api/crm/contacts", { cookie: cookieA ?? "" })));
    check("T-J", afterCrossSite.body.data?.count === 1, "rien n'a été créé par la requête cross-site");

    const invalidAmount = await dealsPost(
      request("/api/crm/deals", {
        method: "POST",
        cookie: cookieA ?? "",
        body: { contactId: contactAId, title: "Montant flottant", amountCents: 12.5 },
      }),
    );
    check("T-J", invalidAmount.status === 400, `montant flottant refusé → ${invalidAmount.status}`);

    /* ── T-H (suite) : nettoyage ordonné, puis suppression acceptée ──────── */
    for (const id of dealIds) {
      const res = await dealsDelete(request(`/api/crm/deals?id=${id}`, { method: "DELETE", cookie: cookieA ?? "" }));
      if (res.status !== 200) check("T-H", false, `suppression d'affaire ${id} → ${res.status}`);
    }
    const emptied = await readAll(await dealsGet(request("/api/crm/deals", { cookie: cookieA ?? "" })));
    check("T-H", emptied.body.data?.count === 0, "plus aucune affaire");

    const freedDelete = await readAll(
      await contactsDelete(request(`/api/crm/contacts?id=${contactAId ?? ""}`, { method: "DELETE", cookie: cookieA ?? "" })),
    );
    check("T-H", freedDelete.status === 200 && freedDelete.body.data?.deleted === contactAId, "suppression acceptée une fois libre");

    const reused = await readAll(
      await contactsPost(
        request("/api/crm/contacts", { method: "POST", cookie: cookieA ?? "", body: { name: "Retour", email: sharedEmail } }),
      ),
    );
    check("T-H", reused.status === 200, "l'e-mail libéré est réutilisable (aucune stèle d'unicité)");
    const reusedContact = (reused.body.data?.contact ?? {}) as ContactJson;
    if (typeof reusedContact.id === "string") {
      await contactsDelete(request(`/api/crm/contacts?id=${reusedContact.id}`, { method: "DELETE", cookie: cookieA ?? "" }));
    }
  } finally {
    try {
      const tenants = await db.select().from(kernelTenants).where(inArray(kernelTenants.slug, createdSlugs));
      const ids = tenants.map((t) => t.id);
      if (ids.length > 0) {
        const principals = await db.select().from(kernelPrincipals).where(inArray(kernelPrincipals.tenantId, ids));
        const principalIds = principals.map((p) => p.id);
        await db.delete(crmDeals).where(inArray(crmDeals.tenantId, ids));
        await db.delete(crmContacts).where(inArray(crmContacts.tenantId, ids));
        await db.delete(kernelSessions).where(inArray(kernelSessions.tenantId, ids));
        if (principalIds.length > 0) {
          await db.delete(kernelCredentials).where(inArray(kernelCredentials.principalId, principalIds));
        }
        await db.delete(kernelProjects).where(inArray(kernelProjects.tenantId, ids));
        await db.delete(kernelIdentities).where(inArray(kernelIdentities.tenantId, ids));
        await db.delete(kernelPrincipals).where(inArray(kernelPrincipals.tenantId, ids));
        await db.delete(kernelTenants).where(inArray(kernelTenants.id, ids));
        console.log(`[nettoyage] ${ids.length} tenant(s) éphémère(s) supprimé(s).`);
      }

      const residualTenants = await db.select().from(kernelTenants).where(inArray(kernelTenants.slug, createdSlugs));
      const residualContacts = contactAId
        ? await db.select().from(crmContacts).where(inArray(crmContacts.id, [contactAId]))
        : [];
      const residualDeals =
        dealIds.length > 0 ? await db.select().from(crmDeals).where(inArray(crmDeals.id, dealIds)) : [];
      check(
        "NET",
        residualTenants.length === 0 && residualContacts.length === 0 && residualDeals.length === 0,
        "aucun résidu",
      );
    } catch {
      console.error("[nettoyage] échec — vérifier manuellement les tenants p016-*.");
    }
  }

  console.log(failures === 0 ? "RÉSULTAT : 100 % OK" : `RÉSULTAT : ${failures} assertion(s) en échec`);
  return failures === 0 ? 0 : 1;
}

void main().then((code) => {
  process.exitCode = code;
});
