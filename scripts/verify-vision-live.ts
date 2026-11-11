/**
 * Geste E de l'audit des moteurs du 08/11/2026 — **preuve live de la chaîne vision** (moteur `#11`).
 *
 * Ce que ce script mesure contre le **vrai** Ollama et de **vraies** images du dépôt :
 *
 *  1. la liste des modèles installés est **lue** (`/api/tags`), et aucun modèle de vision n'y est **inventé** ;
 *  2. la résolution rend un **refus nommé** `vision_model_unavailable` — avec l'hôte, les modèles cherchés, les
 *     modèles installés et la **commande exacte** — ou un modèle, s'il en existe un ;
 *  3. les **trois** capacités tenues par lecture d'en-tête restent tenues sur une image réelle ;
 *  4. `describe` et `ocr` **sans** modèle rendent `unavailable` — jamais une métadonnée déguisée en analyse ;
 *  5. **`image.analyze`** (l'outil du noyau) rend `capabilities[]` + `visionModel` et **plus** le `BLOCKED` figé ;
 *  6. si un modèle de vision EST installé, `describe` est appelé **réellement** et son texte est rendu.
 *
 * Aucune écriture : ni base, ni disque. Aucune valeur d'environnement rendue.
 *
 * Exécution :
 *   node --env-file=.env.local node_modules/tsx/dist/cli.mjs scripts/verify-vision-live.ts
 *   (sortie : log/v11-vision-live.log)
 */
import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import * as dotenv from "dotenv";

import { plannerConfig } from "../src/lib/planner/config";
import {
  CAPABILITIES,
  MODEL_BACKED_CAPABILITIES,
  VISION_UNAVAILABLE,
  resolveVisionModel,
  runCapability,
} from "../src/lib/vision/chain";
import { realVisionDeps } from "../src/lib/vision/service";
import { buildDefaultRegistry } from "../src/lib/kernel/tools";

dotenv.config({ path: ".env.local" });

let jouees = 0;
let rouges = 0;

function assert(label: string, cond: boolean, mesure: string): void {
  jouees += 1;
  if (cond) console.log(`  [OK]    ${label} · ${mesure}`);
  else {
    rouges += 1;
    console.log(`  [ROUGE] ${label} · ${mesure}`);
  }
}

/** Une image réelle du dépôt, si elle existe — sinon on le dit, on n'en fabrique pas. */
function imageDePreuve(): { subpath: string; base64: string } | null {
  for (const rel of ["public/screenshots/ux-desktop-revealed.png", "favicon.ico", "logo.ico"]) {
    const p = join(process.cwd(), rel);
    if (existsSync(p)) return { subpath: rel, base64: readFileSync(p).toString("base64") };
  }
  return null;
}

async function main(): Promise<void> {
  const cfg = plannerConfig();
  console.log(`geste E — chaîne vision (moteur #11) · preuve live · Ollama ${cfg.ollamaUrl}`);

  /* ── 1. La liste réelle des modèles installés ─────────────────────────────────────── */
  console.log("\n1 — modèles réellement installés (lecture /api/tags)");
  const deps = realVisionDeps();
  const installes = await deps.listModels();
  console.log(`  installés : ${installes.length} (${installes.join(", ")})`);
  assert("l'hôte local répond et rend sa liste", Array.isArray(installes), `${installes.length} modèle(s)`);
  const visionInstalles = installes.filter((m) => /llava|moondream|vision|qwen2\.5vl|qwen3-vl/i.test(m));
  console.log(`  modèles de vision détectés : ${visionInstalles.length} (${visionInstalles.join(", ") || "aucun"})`);

  /* ── 2. La résolution : un modèle, ou un refus NOMMÉ ─────────────────────────────── */
  console.log("\n2 — résolution du modèle de vision");
  const resolution = await resolveVisionModel(deps);
  if (resolution.ok) {
    assert("un modèle de vision est résolu", true, `${resolution.model} sur ${resolution.host}`);
  } else {
    assert("refus NOMMÉ `vision_model_unavailable`", resolution.code === VISION_UNAVAILABLE, resolution.code);
    assert("le refus nomme l'hôte", resolution.host.length > 0, resolution.host);
    assert("le refus liste les modèles CHERCHÉS", resolution.searched.length > 0, resolution.searched.join(", "));
    assert("le refus liste les modèles INSTALLÉS", Array.isArray(resolution.installed), resolution.installed.join(", ") || "aucun");
    assert("le refus donne la COMMANDE exacte", resolution.installCommand.startsWith("ollama pull "), resolution.installCommand);
  }

  /* ── 3. Les trois capacités TENUES, sur une image réelle ─────────────────────────── */
  console.log("\n3 — capacités tenues par lecture d'en-tête (image réelle du dépôt)");
  const img = imageDePreuve();
  assert("une image réelle existe pour la preuve", img !== null, img?.subpath ?? "aucune image trouvée");
  if (img) {
    const faits = {
      metadata: { subpath: img.subpath, bytes: img.base64.length },
      dimensions: { width: 0, height: 0 },
      format: img.subpath.split(".").pop(),
      base64: img.base64,
    };
    for (const cap of ["metadata", "dimensions", "format"] as const) {
      const out = await runCapability(cap, faits, deps);
      assert(`capacité \`${cap}\` TENUE`, out.status === "held", out.status === "held" ? "valeur rendue" : out.status);
    }
    assert("les cinq capacités sont déclarées, deux exigent un modèle", CAPABILITIES.length === 5 && MODEL_BACKED_CAPABILITIES.length === 2, `${CAPABILITIES.length} / ${MODEL_BACKED_CAPABILITIES.length}`);

    /* ── 4. Les deux capacités SÉMANTIQUES : un modèle, ou un refus nommé ─────────── */
    console.log("\n4 — capacités sémantiques (describe / ocr)");
    for (const cap of ["describe", "ocr"] as const) {
      const out = await runCapability(cap, faits, deps);
      if (out.status === "unavailable") {
        assert(`\`${cap}\` refusé NOMMÉMENT (pas de modèle)`, out.code === VISION_UNAVAILABLE, out.code);
        assert(`\`${cap}\` ne rend AUCUNE valeur d'analyse`, !("value" in out), "aucune valeur");
      } else if (out.status === "held") {
        const v = out.value as { model: string; text: string };
        assert(`\`${cap}\` TENUE par un modèle RÉEL`, v.text.length > 0, `${v.model} · ${v.text.slice(0, 60)}`);
      } else {
        assert(`\`${cap}\` : échec traduit`, false, out.message);
      }
    }

    /* ── 5. L'outil du noyau : plus de BLOCKED figé ───────────────────────────────── */
    console.log("\n5 — l'outil `image.analyze` du noyau (voie réelle)");
    const registry = buildDefaultRegistry();
    const outil = registry.get("image.analyze");
    assert("l'outil existe dans le registre par défaut", Boolean(outil), outil ? "présent" : "absent");
    if (outil) {
      const res = (await outil.run(
        { subpath: img.subpath, operations: ["metadata", "dimensions", "format", "describe"] },
        { signal: new AbortController().signal, root: process.cwd() },
      )) as Record<string, unknown>;
      assert("l'outil rend `capabilities[]`", Array.isArray(res.capabilities), `${(res.capabilities as unknown[]).length} capacité(s)`);
      assert("l'outil rend `visionModel`", typeof res.visionModel === "object" && res.visionModel !== null, JSON.stringify((res.visionModel as { model?: string | null }).model));
      const sem = res.semanticAnalysis as Record<string, unknown>;
      assert(
        "`semanticAnalysis` n'est plus un BLOCKED figé",
        sem.status !== "BLOCKED",
        String(sem.status),
      );
      if (!(res.visionModel as { ok: boolean }).ok) {
        assert("le refus porte la commande à jouer", String((res.visionModel as { installCommand?: string }).installCommand).includes("ollama pull"), String((res.visionModel as { installCommand?: string }).installCommand));
      }
    }
  }

  console.log(`\nASSERTIONS : ${jouees} jouées, ${rouges} rouges`);
  console.log(rouges === 0 ? "VERDICT : OK" : "VERDICT : ROUGE — une assertion n'est pas tenue");
  process.exit(rouges === 0 ? 0 : 1);
}

void main().catch((err) => {
  console.error("\n✗ échec inattendu :", err instanceof Error ? err.message : String(err));
  process.exit(1);
});
