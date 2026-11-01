/**
 * KelyOS kernel — Phase 1+2 demo seed (explicit, re-runnable, NEVER auto in prod).
 *
 * Creates/refreshes isolated DEMO identities and governed demo missions so the
 * runtime can be exercised in the browser/curl with a real bearer token:
 *   - two demo tenants (primary + secondary) to demonstrate tenant isolation,
 *   - a human principal per tenant with the Phase 1/2 read/write scopes,
 *   - a session per principal (token HMAC-hashed at rest; raw printed ONCE),
 *   - demo missions for the primary tenant driven through the REAL state machine
 *     (queued, running, completed, failed, cancelled) so each has an event history.
 *
 * Re-runnable & idempotent: demo missions are removed and re-created; identities
 * are reused. It NEVER touches non-demo data and NEVER runs in production.
 * Requires DATABASE_URL + KELYOS_RUNTIME_SECRET.
 *
 * Usage: node node_modules/tsx/dist/cli.mjs scripts/seed-kernel.ts
 */
import { eq } from "drizzle-orm";
import * as dotenv from "dotenv";
import {
  getDb,
  isDatabaseConfigured,
  kernelTenants,
  kernelPrincipals,
  kernelSessions,
  kernelMissions,
} from "../src/lib/db";
import { generateToken, hashToken } from "../src/lib/kernel/token";
import { newCorrelationId } from "../src/lib/kernel/correlation";
import { postgresMissionStore } from "../src/lib/kernel/missionstore";
import { createMission, startMission, recordTerminal, cancelMission } from "../src/lib/kernel/operator";
import type { AuthContext, Principal, Tenant, Session } from "../src/lib/kernel/types";
import { SCOPE } from "../src/lib/kernel/types";
import { seedDemoAtelier } from "../src/lib/workspace/demo-atelier";

dotenv.config({ path: ".env.local" });

const PRIMARY_SLUG = "kelyos-demo";
const SECONDARY_SLUG = "kelyos-demo-2";
const PRINCIPAL_LABEL = "demo-operator";
const SCOPES = [SCOPE.runtimeRead, SCOPE.identityRead, SCOPE.demoTenantRead, SCOPE.missionRead, SCOPE.missionWrite, SCOPE.toolExecute];

function die(msg: string): never {
  console.error(`\n✗ ${msg}\n`);
  process.exit(1);
}

async function ensureTenant(db: ReturnType<typeof getDb>, slug: string, name: string) {
  let [row] = await db.select().from(kernelTenants).where(eq(kernelTenants.slug, slug)).limit(1);
  if (!row) {
    [row] = await db.insert(kernelTenants).values({ slug, name, isDemo: true }).returning();
  }
  return row;
}

async function ensurePrincipal(db: ReturnType<typeof getDb>, tenantId: string) {
  const rows = await db.select().from(kernelPrincipals).where(eq(kernelPrincipals.tenantId, tenantId));
  let row = rows.find((p) => p.label === PRINCIPAL_LABEL);
  if (!row) {
    [row] = await db
      .insert(kernelPrincipals)
      .values({ tenantId, label: PRINCIPAL_LABEL, kind: "human", scopes: SCOPES })
      .returning();
  } else {
    // Reconcile scopes on re-run: the Phase 2 scope set may be a superset of an
    // earlier seed's grant (e.g. mission:read/write added after Phase 1).
    [row] = await db
      .update(kernelPrincipals)
      .set({ scopes: SCOPES })
      .where(eq(kernelPrincipals.id, row.id))
      .returning();
  }
  return row;
}

async function refreshSession(db: ReturnType<typeof getDb>, principalId: string, tenantId: string) {
  await db.delete(kernelSessions).where(eq(kernelSessions.principalId, principalId));
  const token = generateToken();
  const tokenHash = await hashToken(token);
  const expiresAt = new Date(Date.now() + 7 * 24 * 3600 * 1000);
  const [session] = await db
    .insert(kernelSessions)
    .values({ principalId, tenantId, tokenHash, expiresAt })
    .returning();
  return { token, session };
}

function authFor(tenantRow: Awaited<ReturnType<typeof ensureTenant>>, principalRow: Awaited<ReturnType<typeof ensurePrincipal>>, sessionRow: Awaited<ReturnType<typeof refreshSession>>["session"]): AuthContext {
  const tenant: Tenant = {
    id: tenantRow.id,
    slug: tenantRow.slug,
    name: tenantRow.name,
    isDemo: tenantRow.isDemo,
    createdAt: tenantRow.createdAt.toISOString(),
  };
  const principal: Principal = {
    id: principalRow.id,
    tenantId: principalRow.tenantId,
    label: principalRow.label,
    kind: principalRow.kind as Principal["kind"],
    scopes: principalRow.scopes,
  };
  const session: Session = {
    id: sessionRow.id,
    principalId: sessionRow.principalId,
    tenantId: sessionRow.tenantId,
    tokenHash: sessionRow.tokenHash,
    createdAt: sessionRow.createdAt.toISOString(),
    expiresAt: sessionRow.expiresAt ? sessionRow.expiresAt.toISOString() : null,
    revokedAt: sessionRow.revokedAt ? sessionRow.revokedAt.toISOString() : null,
  };
  return { tenant, principal, session };
}

async function main() {
  const secret = process.env.KELYOS_RUNTIME_SECRET?.trim();
  if (!secret || secret.length < 32) {
    die("KELYOS_RUNTIME_SECRET absent ou trop court (<32). Ajoute-le dans .env.local.");
  }
  if (!isDatabaseConfigured()) {
    die("DATABASE_URL absent/invalide — seed de démonstration impossible sans Neon.");
  }

  const db = getDb();
  const store = postgresMissionStore();

  const tenantA = await ensureTenant(db, PRIMARY_SLUG, "Kelyos Demo (données de démonstration)");
  const tenantB = await ensureTenant(db, SECONDARY_SLUG, "Kelyos Demo 2 (autre tenant)");
  const principalA = await ensurePrincipal(db, tenantA.id);
  const principalB = await ensurePrincipal(db, tenantB.id);
  const { token: tokenA, session: sessionA } = await refreshSession(db, principalA.id, tenantA.id);
  const { token: tokenB, session: sessionB } = await refreshSession(db, principalB.id, tenantB.id);

  const authA = authFor(tenantA, principalA, sessionA);
  const authB = authFor(tenantB, principalB, sessionB);

  // Re-runnable: clear prior demo missions for BOTH demo tenants (cascade removes events).
  await db.delete(kernelMissions).where(eq(kernelMissions.tenantId, tenantA.id));
  await db.delete(kernelMissions).where(eq(kernelMissions.tenantId, tenantB.id));

  // 1) completed (via real transitions: queued → running → completed)
  let m = await createMission(store, authA, newCorrelationId(), { request: "Générer la spec du site vitrine Client Alpha", idempotencyKey: "seed-completed" });
  m = await startMission(store, authA, newCorrelationId(), m.id);
  await recordTerminal(store, authA, newCorrelationId(), m.id, {
    state: "completed",
    result: { note: "Résultat de DÉMONSTRATION — non produit par un moteur réel (Phase 2)." },
  });

  // 2) failed (queued → running → failed) — no executor, honest failure reason
  let mf = await createMission(store, authA, newCorrelationId(), { request: "Rédiger une landing page Client Beta", idempotencyKey: "seed-failed" });
  mf = await startMission(store, authA, newCorrelationId(), mf.id);
  await recordTerminal(store, authA, newCorrelationId(), mf.id, {
    state: "failed",
    error: { code: "engine_unavailable", message: "Aucun moteur d'exécution branché en Phase 2." },
  });

  // 3) running (dispatched; stays running — proves no fabricated completion)
  let mr = await createMission(store, authA, newCorrelationId(), { request: "Indexer la documentation DWWM", idempotencyKey: "seed-running" });
  mr = await startMission(store, authA, newCorrelationId(), mr.id);

  // 4) queued (accepted, never started)
  await createMission(store, authA, newCorrelationId(), { request: "Analyser le tunnel de conversion", idempotencyKey: "seed-queued" });

  // 5) cancelled (queued → cancelled)
  const mc = await createMission(store, authA, newCorrelationId(), { request: "Tâche abandonnée par l'utilisateur", idempotencyKey: "seed-cancelled" });
  await cancelMission(store, authA, newCorrelationId(), mc.id);

  // Foreign mission (tenant B) to demonstrate cross-tenant isolation on tenant A's token.
  const mForeign = await createMission(store, authB, newCorrelationId(), { request: "Mission du tenant B (isolée)", idempotencyKey: "seed-foreign" });

  // Feature 039 (C-118, D-FK-12) — ATELIER de démonstration : un projet réel dont la racine
  // est provisionnée sous `KELYOS_WORKSHOP_ROOT`. Les écritures de capacité FR-007 de la démo
  // (browser `code.execute`/`file.write`) s'ancrent EXPLICITEMENT ici, jamais dans le dépôt.
  // Provisionnement = acte serveur gouverné et unique (D4) : le compte démo ne porte pas
  // `project:write`. Si la mère est absente, `provisionWorkspaceRoot` refuse sans RIEN écrire.
  const atelier = await seedDemoAtelier(tenantA.id, principalA.id);
  const atelierLine =
    atelier.provision.kind === "provisioned"
      ? `✓ atelier démo provisionné : projet ${atelier.projectId} → ${atelier.provision.root}`
      : atelier.provision.kind === "already_provisioned"
        ? `✓ atelier démo déjà provisionné : projet ${atelier.projectId}`
        : `· atelier démo NON provisionné (${atelier.provision.kind === "refusal" ? atelier.provision.refusal : "projet introuvable"}) — définir KELYOS_WORKSHOP_ROOT (répertoire existant) puis relancer le seed ; les écritures de démo seront refusées jusqu'alors`;

  console.log(`✓ tenants démo : A=${tenantA.id}  B=${tenantB.id}`);
  console.log(`✓ 5 missions démo pour le tenant A (queued/running/completed/failed/cancelled) + 1 mission tenant B (${mForeign.id})`);
  console.log(atelierLine);
  console.log("\n────────────────────────────────────────────────────────────────");
  console.log("JETONS DE DÉMONSTRATION (à utiliser immédiatement — non stockés en clair) :");
  console.log("  KELYOS_DEMO_TOKEN=" + tokenA);
  console.log("  KELYOS_DEMO_TOKEN_B=" + tokenB);
  console.log("\nExemples :");
  console.log(`  curl -H "Authorization: Bearer ${tokenA}" http://localhost:3000/api/runtime/missions`);
  console.log(`  curl -X POST -H "Authorization: Bearer ${tokenA}" http://localhost:3000/api/runtime/missions -d '{"request":"nouvelle mission"}'`);
  console.log(`  curl -H "Authorization: Bearer ${tokenA}" http://localhost:3000/api/runtime/missions/${mForeign.id}   # → 404 (cross-tenant)`);
  console.log("────────────────────────────────────────────────────────────────\n");
}

main().catch((err) => die(err instanceof Error ? err.message : String(err)));
