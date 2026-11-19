/**
 * Preuve live de l'agent OS (specs/065 T007) — contre un sidecar dédié
 * (KELYOS_OS_AGENT_URL, ex. :3790). Lecture seule + refus honnêtes :
 * JAMAIS d'app.open ni de ui.key valide (effets réels sur le poste).
 *
 *   KELYOS_OS_AGENT_PORT=3790 python scripts/os-agent/server.py &
 *   KELYOS_OS_AGENT_URL=http://127.0.0.1:3790 npx tsx scripts/check-os-agent.ts
 */
import { executeOsAction } from "../src/lib/voice/os-agent-client";

let pass = 0, fail = 0;
const check = (n: string, c: boolean, x = "") => { c ? pass++ : fail++; console.log(`${c ? "PASS" : "FAIL"} ${n} ${x}`); };

async function main() {
  const wl = await executeOsAction("window.list", {});
  check("window.list joint", wl !== null, wl === null ? "sidecar injoignable" : `HTTP ${wl.status}`);
  if (wl) {
    const body = wl.body as { ok?: boolean; windows?: string[]; count?: number };
    check("window.list ok", wl.ok && body.ok === true);
    check("windows bornées", Array.isArray(body.windows) && body.windows.length <= 50 && body.windows.every((w) => w.length <= 120), `count=${body.count}`);
  }

  const wlf = await executeOsAction("window.list", { filter: "introuvable-xyz" });
  const fb = wlf?.body as { windows?: string[] } | undefined;
  check("window.list filtre sans match → 0", wlf?.ok === true && (fb?.windows ?? []).length === 0, `count=${fb?.windows?.length}`);

  // Défense en profondeur : le sidecar re-valide la touche même si la
  // policy Node a été contournée — une touche hors VK map est refusée.
  const bad = await executeOsAction("ui.key", { app: "peu importe", key: "f13" });
  check("ui.key touche inconnue → refus sidecar", bad !== null && bad.ok === false && bad.status === 400, `status=${bad?.status}`);

  // Fenêtre inexistante → 404 honnête, jamais de frappe dans le vide.
  const nowin = await executeOsAction("ui.key", { app: "fenetre-inexistante-xyz-123", key: "enter" });
  check("ui.key sans fenêtre → 404 honnête", nowin !== null && nowin.ok === false && nowin.status === 404, `status=${nowin?.status}`);

  console.log(`\n${pass} PASS / ${fail} FAIL`);
  process.exit(fail ? 1 : 0);
}
main().catch((e) => { console.error(e); process.exit(1); });
