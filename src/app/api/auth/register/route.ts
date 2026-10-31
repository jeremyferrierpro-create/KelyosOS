import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { baseContext } from "@/lib/kernel/http";
import { ok, fail, statusOf } from "@/lib/kernel/envelope";
import { KernelError } from "@/lib/kernel/errors";
import {
  CORRELATION_HEADER,
  bootstrapEnabled,
  isLoopbackHost,
  realSessionAbsoluteTtlMs,
  realSessionTtlMs,
} from "@/lib/kernel/config";
import { assertTrustedOrigin, isSecureRequest, setSessionCookie } from "@/lib/kernel/cookies";
import { countCredentials, provisionRealUser } from "@/lib/kernel/identities";
import { mintSession } from "@/lib/kernel/session";
import { isDatabaseConfigured } from "@/lib/db";
import {
  REGISTER_DB_REASON,
  REGISTER_MAX_EMAIL_LENGTH,
  REGISTER_MIN_PASSWORD_LENGTH,
  bootstrapAvailability,
  deriveLabel,
  deriveTenantSlug,
  type BootstrapAvailability,
} from "@/lib/session/bootstrap";

export const dynamic = "force-dynamic";

/**
 * Grants of the FIRST operator account (013bis). Chosen once, server-side, and never
 * taken from the request: the operator owns the runtime it just claimed. Later accounts
 * (team members) go through the owner-managed path, not this one.
 *
 * Feature 021 (P056) : `notification:read`/`notification:write` suivent la règle posée en
 * base par la migration 0020 — la portée de réveil est accordée à qui porte déjà la lecture
 * (`mission:read`) puis l'écriture (`mission:write`) des missions. Elle n'ouvre AUCUN domaine
 * métier : le propriétaire verra ses alertes internes, pas la facturation d'un voisin.
 * La liste épinglée par `route.test.ts` est mise à jour dans la MÊME décision.
 */
const OWNER_SCOPES = [
  "identity:read",
  "mission:read",
  "mission:write",
  "tool:execute",
  "runtime:read",
  "notification:read",
  "notification:write",
  // Feature 022 — lecture seule : demander l'envoi d'un devis exige `erp:read`, que ce compte
  // n'a pas (les domaines commerciaux sont accordés en base, pas par l'inscription).
  "mail:read",
];

const RegisterSchema = z.object({
  email: z
    .string()
    .trim()
    .min(3)
    .max(REGISTER_MAX_EMAIL_LENGTH)
    .refine((v) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v), "Adresse e-mail invalide."),
  password: z.string().min(REGISTER_MIN_PASSWORD_LENGTH).max(1024),
});

/**
 * Single-flight guard for the ONE-SHOT creation. Two concurrent POSTs could both read
 * « zéro compte » and both provision; this closes the realistic race in a single process.
 * Honest limitation: with several instances behind a load balancer this guard is local,
 * so the remaining safety net is the unique constraint on the identity e-mail. The
 * bootstrap window is a first-boot concern, not a steady-state one.
 */
let bootstrapInFlight = false;

/**
 * Network reachability for the initial registration. Only the INBOUND `host` header is
 * trusted: `req.nextUrl.host` is normalised by Next to the server binding and would
 * wrongly report loopback on a publicly addressed request (see the origin-guard defect).
 * A missing header is treated as NOT loopback — fail-closed.
 */
function isLoopbackRequest(req: NextRequest): boolean {
  const inbound = req.headers.get("host");
  return inbound ? isLoopbackHost(inbound) : false;
}

/**
 * GET /api/auth/register — état de l'inscription initiale (lecture seule).
 *
 * Répond toujours 200 : « la porte est ouverte » et « la porte est close, voici pourquoi »
 * sont deux ÉTATS, pas des erreurs. Le motif est générique — ni adresse, ni décompte.
 * Une persistance indisponible dégrade en « indisponible » au lieu de lever.
 */
export async function GET(req: NextRequest) {
  const ctx = baseContext(req);
  let availability: BootstrapAvailability;
  try {
    const dbConfigured = isDatabaseConfigured();
    const credentialCount = dbConfigured ? await countCredentials() : 0;
    availability = bootstrapAvailability({
      credentialCount,
      loopback: isLoopbackRequest(req),
      flagEnabled: bootstrapEnabled(),
      dbConfigured,
    });
  } catch {
    // La sonde ne doit jamais casser l'interface : elle répond « indisponible ».
    availability = {
      available: false,
      reason: "Persistance du runtime indisponible : inscription initiale impossible.",
    };
  }
  return NextResponse.json(ok(ctx, availability), {
    status: 200,
    headers: { [CORRELATION_HEADER]: ctx.correlationId },
  });
}

/**
 * POST /api/auth/register — création du PREMIER compte opérateur.
 *
 * Ce chemin n'est pas une inscription publique : il n'aboutit que si la base ne contient
 * **aucun** justificatif de connexion, et il se referme définitivement au premier compte.
 * Ordre des gardes : origine, persistance, revendication, réseau — puis seulement le corps.
 * Le jeton n'apparaît que dans le cookie HttpOnly, jamais dans le JSON ni dans les logs.
 */
export async function POST(req: NextRequest) {
  const ctx = baseContext(req);
  try {
    assertTrustedOrigin(req);

    if (bootstrapInFlight) {
      throw KernelError.forbidden("Une création de compte est déjà en cours.");
    }

    const dbConfigured = isDatabaseConfigured();
    if (!dbConfigured) throw KernelError.unavailable(REGISTER_DB_REASON);
    const credentialCount = await countCredentials();
    const availability = bootstrapAvailability({
      credentialCount,
      loopback: isLoopbackRequest(req),
      flagEnabled: bootstrapEnabled(),
      dbConfigured,
    });
    if (!availability.available) throw KernelError.forbidden(availability.reason ?? "Inscription initiale close.");

    let raw: unknown;
    try {
      raw = await req.json();
    } catch {
      throw KernelError.invalidInput("Corps de requête invalide.");
    }
    const parsed = RegisterSchema.safeParse(raw);
    if (!parsed.success) {
      const first = parsed.error.issues[0];
      throw KernelError.invalidInput(first?.message || "Requête invalide.");
    }

    const email = parsed.data.email;
    bootstrapInFlight = true;
    try {
      // Re-vérification immédiatement avant l'écriture : la fenêtre est étroite mais réelle.
      if ((await countCredentials()) !== 0) throw KernelError.forbidden("Un compte existe déjà : l'inscription initiale est close définitivement.");

      const provisioned = await provisionRealUser({
        email,
        password: parsed.data.password,
        tenantSlug: deriveTenantSlug(email),
        label: deriveLabel(email),
        scopes: OWNER_SCOPES,
        status: "active",
        verified: true,
      });

      const ttlMs = Math.min(realSessionTtlMs(), realSessionAbsoluteTtlMs());
      const issued = await mintSession(
        { tenantId: provisioned.tenantId, principalId: provisioned.principalId },
        ttlMs,
      );

      const res = NextResponse.json(
        ok(ctx, { authenticated: true, mode: "real", expiresAt: issued.expiresAt }),
        { status: 201, headers: { [CORRELATION_HEADER]: ctx.correlationId } },
      );
      setSessionCookie(res, issued.token, Math.floor(ttlMs / 1000), isSecureRequest(req));
      return res;
    } finally {
      bootstrapInFlight = false;
    }
  } catch (err) {
    return NextResponse.json(fail(ctx, err), {
      status: err instanceof KernelError ? err.status : statusOf(err),
      headers: { [CORRELATION_HEADER]: ctx.correlationId },
    });
  }
}
