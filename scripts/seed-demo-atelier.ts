/**
 * Feature 045 (C-124) T019 — Semis GOUVERNÉ de l'atelier de démonstration NAVIGATEUR
 * (décision 31/10).
 *
 * Acte opérateur unique et idempotent : `ensureProject` (par nom) +
 * `provisionWorkspaceRoot` (réclamation atomique sous KELYOS_WORKSHOP_ROOT, HORS dépôt).
 * Les E2E missions (17 rouges `project_root_missing` dits à la porte 0.5 du REGISTRE)
 * exigent cet atelier ; le navigateur NE PEUT PAS le provisionner lui-même (le compte démo
 * ne porte pas `project:write`) et ne le doit pas.
 *
 * TENANT CIBLE = celui de la session démo du COCKPIT navigateur : `ensureDemoIdentity`
 * (slug `kelyos-cockpit-demo`, `DEMO_TENANT_SLUG`) — mesuré 01/11 : le pointeur
 * `/api/cockpit/demo-atelier` est scopé sur le tenant de la session ; semer l'atelier sous
 * `kelyos-demo` (le tenant du seed kernel, voie jetons) ne rend PAS la voie navigateur
 * exécutable. Dossier disque propre (`demo-browser`) : pas de double réclamation sur le
 * dossier `demo` déjà revendiqué par le seed kernel.
 *
 * Ne touche JAMAIS aux données non-démo (garde `tenant.isDemo`).
 *
 * Utilisation : node node_modules/tsx/dist/cli.mjs scripts/seed-demo-atelier.ts
 */
import * as dotenv from "dotenv";
import * as fs from "node:fs";
import * as path from "node:path";
import { getDb, isDatabaseConfigured, kernelTenants } from "../src/lib/db";
import { eq } from "drizzle-orm";
import { ensureDemoIdentity } from "../src/lib/kernel/session";
import { resolveDemoAtelier, DEMO_ATELIER_NAME } from "../src/lib/workspace/demo-atelier";
import { ensureProject } from "../src/lib/projects/repository";
import { provisionWorkspaceRoot } from "../src/lib/workspace/admin";

dotenv.config({ path: ".env.local" });

const COCKPIT_ATELIER_FOLDER = "demo-browser";

/** État LU de l'atelier : `state` n'existe que quand `found:true` (union `WorkspaceAdminState`). */
function readState(w: { found?: boolean; state?: string } | null | undefined): string {
  return w?.found === true && typeof w.state === "string" ? w.state : "absent";
}

async function main() {
  if (!isDatabaseConfigured()) {
    console.error("✗ DATABASE_URL absent — le semis d'atelier est un acte sur base réelle.");
    process.exit(1);
  }
  // Acte serveur idempotent : le tenant + principal démo du cockpit sont ceux que la
  // session navigateur présentera réellement (source : kernel, pas une copie locale).
  const identity = await ensureDemoIdentity();
  const [tenant] = await getDb()
    .select()
    .from(kernelTenants)
    .where(eq(kernelTenants.id, identity.tenantId))
    .limit(1);
  if (!tenant?.isDemo) {
    console.error("✗ le tenant démo du cockpit n'est pas marqué démo — refus.");
    process.exit(1);
  }

  const before = await resolveDemoAtelier(identity.tenantId);
  const { project } = await ensureProject(
    identity.tenantId,
    {
      name: DEMO_ATELIER_NAME,
      description: "Atelier de démonstration navigateur — les écritures de démo y atterrissent, jamais dans le dépôt.",
      status: "active",
    },
    identity.principalId,
  );
  const provision = await provisionWorkspaceRoot(identity.tenantId, project.id, COCKPIT_ATELIER_FOLDER);
  const after = await resolveDemoAtelier(identity.tenantId);
  const state = readState(after?.workspace);

  if (provision.kind === "provisioned") {
    console.log(`✓ atelier « ${DEMO_ATELIER_NAME} » provisionné : projet ${project.id} → ${provision.root}`);
  } else if (provision.kind === "already_provisioned") {
    console.log(`· atelier déjà provisionné (idempotent) : projet ${project.id}, état lu « ${state} »`);
  } else {
    console.error(`✗ provisionnement refusé : ${JSON.stringify(provision)} — la mère KELYOS_WORKSHOP_ROOT doit exister.`);
    process.exit(1);
  }
  if (state === "provisioned") {
    // Contenu LÉGITIME minimal dans l'atelier : les E2E missions analysent `src/lib`
    // (journal-steps S1, LOT 17 E4). Un atelier vide fait échouer ces pas pour
    // « répertoire introuvable » — semer une source de démo est dans le rôle du semis.
    const ws = after?.workspace as { root?: string } | undefined;
    if (typeof ws?.root !== "string" || ws.root.length === 0) {
      console.error("✗ racine relue sans chemin — refus d'inventer un dossier.");
      process.exit(1);
    }
    const srcLib = path.join(ws.root, "src", "lib");
    fs.mkdirSync(srcLib, { recursive: true });
    const sample = path.join(srcLib, "exemple.ts");
    if (!fs.existsSync(sample)) {
      fs.writeFileSync(sample, "export const demo = 'atelier de démonstration 045';\n", "utf-8");
    }
    console.log(`✓ état relu en base : provisioned (avant : ${readState(before?.workspace)}) — la voie navigateur peut s'ancrer.`);
    console.log(`✓ src/lib semé dans l'atelier (E2E missions) : ${srcLib}`);
    console.log(`  tenant=${tenant.slug} projectId=${project.id}`);
    process.exit(0);
  }
  console.error(`✗ état relu inattendu : ${JSON.stringify(state)}`);
  process.exit(1);
}

main().catch((err) => {
  console.error("✗ échec inattendu :", err instanceof Error ? err.stack || err.message : String(err));
  process.exit(1);
});
