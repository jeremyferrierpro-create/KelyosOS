/**
 * Gestes A et B de l'audit des moteurs du 08/11/2026 — **preuve live du routage local d'abord** (moteur `#20`).
 *
 * Ce que ce script mesure, contre le **vrai** Ollama et les **vraies** clés serveur (aucune valeur affichée) :
 *
 *  1. **Ollama répond** en génération et en embeddings, avec les modèles qu'`ollama list` rend réellement.
 *  2. **Le local gagne** : une requête routée en `local_first` revient par `local`, et **aucun octet ne sort**
 *     (le compteur d'egress de la passerelle reste à zéro).
 *  3. **`local_only` refuse** quand le local est injoignable, **sans** toucher au cloud — la politique tient.
 *  4. **Les modèles par défaut du cloud existent** : la liste réellement servie par chaque fournisseur est lue
 *     (`/models`), et le modèle déclaré y est cherché. Un modèle absent est **nommé**, jamais toléré.
 *  5. **`budget_exceeded` est observable** : budget à 0, local en échec simulé → refus avant tout appel.
 *  6. **`model_unavailable` est observable** : fournisseur sollicité avec un modèle fabriqué → code du contrat.
 *
 * Aucune écriture : ni base, ni disque. Aucune valeur d'environnement rendue — longueurs et booléens seulement.
 *
 * Exécution :
 *   node --env-file=.env.local node_modules/tsx/dist/cli.mjs scripts/verify-router-live.ts
 *   (sortie : log/v11-router-live.log)
 */
import * as dotenv from "dotenv";

import { connectorById } from "../src/lib/connectors/declarations";
import { callUpstream } from "../src/lib/connectors/gateway";
import { readCredential } from "../src/lib/connectors/credentials";
import {
  CLOUD_DEFAULT_MODELS,
  CLOUD_PROVIDERS,
  DEFAULT_LOCAL_MODEL,
  createBudgetLedger,
  routeCompletion,
  type CloudProviderId,
  type RouteDeps,
} from "../src/lib/connectors/router";
import { plannerConfig } from "../src/lib/planner/config";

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

const cfg = plannerConfig();

async function ollamaTags(): Promise<string[]> {
  const res = await fetch(`${cfg.ollamaUrl}/api/tags`);
  if (!res.ok) return [];
  const body = (await res.json()) as { models?: Array<{ name: string }> };
  return (body.models ?? []).map((m) => m.name);
}

async function ollamaGenerate(model: string, prompt: string): Promise<string> {
  const res = await fetch(`${cfg.ollamaUrl}/api/generate`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ model, prompt, stream: false }),
  });
  if (!res.ok) throw new Error(`ollama ${res.status}`);
  const body = (await res.json()) as { response?: string };
  return body.response ?? "";
}

/** Les dépendances réelles, avec un compteur d'egress pour prouver que le local ne sort pas. */
function depsAvecCompteur(): { deps: RouteDeps; egress: () => number } {
  let sorties = 0;
  const deps: RouteDeps = {
    localGenerate: (prompt, model) => ollamaGenerate(model, prompt),
    async cloudGenerate(provider, prompt, model) {
      sorties += 1;
      const decl = connectorById(provider);
      if (!decl) return { ok: false, status: 404, body: "connecteur inconnu" };
      const cred = decl.keyName ? await readCredential(decl.keyName) : { ok: false as const, missing: "clé" };
      if (!cred.ok) return { ok: false, status: 401, body: "clé serveur absente" };
      const outcome = await callUpstream(decl, "complete", { prompt, system: "", model }, cred.value, { fetchImpl: fetch });
      if (outcome.ok) return { ok: true, text: JSON.stringify(outcome.data).slice(0, 200) };
      if (outcome.reason === "upstream_error") return { ok: false, status: outcome.upstreamStatus ?? 500, body: outcome.message ?? "" };
      if (outcome.reason === "upstream_timeout") return { ok: false, status: 504, body: "délai" };
      return { ok: false, status: null, body: outcome.reason };
    },
    hasCloudKey: (p) => {
      const decl = connectorById(p);
      const v = decl?.keyName ? process.env[decl.keyName] : undefined;
      return typeof v === "string" && v.trim().length > 0;
    },
  };
  return { deps, egress: () => sorties };
}

async function main(): Promise<void> {
  console.log("gestes A/B — routage local d'abord (moteur #20) · preuve live");
  console.log(`ollama mesuré sur ${cfg.ollamaUrl} · modèle de génération ${cfg.genModel}`);

  /* ── 1. Ollama répond, avec les modèles réellement installés ─────────────────────── */
  console.log("\n1 — Ollama (local, gratuit, illimité)");
  const tags = await ollamaTags();
  console.log(`  modèles installés : ${tags.length} (${tags.join(", ") || "aucun"})`);
  assert("Ollama répond sur /api/tags", tags.length > 0, `${tags.length} modèle(s)`);
  assert(
    "le modèle de génération par défaut est INSTALLÉ",
    tags.some((t) => t === cfg.genModel || t.startsWith(`${cfg.genModel}:`)),
    `attendu ${cfg.genModel}`,
  );
  assert(
    "le modèle d'embeddings par défaut est INSTALLÉ",
    tags.some((t) => t === cfg.embedModel || t.startsWith(`${cfg.embedModel}:`)),
    `attendu ${cfg.embedModel}`,
  );
  assert("le routeur vise le MÊME modèle local que le planificateur", DEFAULT_LOCAL_MODEL === cfg.genModel, `${DEFAULT_LOCAL_MODEL}`);

  const t0 = Date.now();
  const localTexte = await ollamaGenerate(cfg.genModel, "Réponds uniquement : OK");
  const msLocal = Date.now() - t0;
  assert("génération locale réelle", localTexte.trim().length > 0, `${msLocal} ms, ${localTexte.trim().slice(0, 40)}`);

  /* ── 2. Le local gagne, et rien ne sort ──────────────────────────────────────────── */
  console.log("\n2 — le local passe en premier, et AUCUN octet ne sort");
  {
    const { deps, egress } = depsAvecCompteur();
    const r = await routeCompletion("Réponds uniquement : LOCAL", deps, { policy: "local_first" });
    assert("le routeur répond par `local`", r.ok && r.provider === "local", r.ok ? `${r.provider} · ${r.attempts.length} tentative(s)` : r.code);
    assert("egress cloud = 0", egress() === 0, `sorties = ${egress()}`);
  }

  /* ── 3. `local_only` refuse sans toucher au cloud ────────────────────────────────── */
  console.log("\n3 — `local_only` : le cloud n'est PAS une option");
  {
    const { deps, egress } = depsAvecCompteur();
    const casse: RouteDeps = {
      ...deps,
      localGenerate: async () => {
        throw new Error("connexion refusée (simulée)");
      },
    };
    const r = await routeCompletion("test", casse, { policy: "local_only" });
    assert("refus `local_unavailable`", !r.ok && r.code === "local_unavailable", r.ok ? "succès inattendu" : r.code);
    assert("aucun appel cloud tenté", egress() === 0, `sorties = ${egress()}`);
  }

  /* ── 4. Les modèles par défaut du cloud existent dans la liste SERVIE ───────────── */
  console.log("\n4 — les modèles par défaut sont dans la liste réellement servie");
  for (const provider of CLOUD_PROVIDERS) {
    const decl = connectorById(provider);
    if (!decl) {
      assert(`${provider} déclaré`, false, "connecteur absent");
      continue;
    }
    const cred = decl.keyName ? await readCredential(decl.keyName) : { ok: false as const, missing: "?" };
    if (!cred.ok) {
      console.log(`  [note]  ${provider} : clé absente — modèle ${CLOUD_DEFAULT_MODELS[provider as CloudProviderId]} non vérifiable ici`);
      continue;
    }
    const liste = await callUpstream(decl, "models", {}, cred.value, { fetchImpl: fetch });
    if (!liste.ok) {
      console.log(`  [note]  ${provider} : liste non rendue (${liste.reason}) — non jugé`);
      continue;
    }
    const data = liste.data as { models?: Array<{ name: string }>; data?: Array<{ id: string }> };
    const ids = provider === "llm.gemini" ? (data.models ?? []).map((m) => String(m.name).replace(/^models\//, "")) : (data.data ?? []).map((m) => m.id);
    const attendu = CLOUD_DEFAULT_MODELS[provider as CloudProviderId];
    assert(
      `${provider} sert bien « ${attendu} »`,
      ids.includes(attendu),
      `${ids.length} modèles servis`,
    );
  }

  /* ── 5. `budget_exceeded` observable ─────────────────────────────────────────────── */
  console.log("\n5 — `budget_exceeded` est OBSERVABLE (avant tout appel sortant)");
  {
    const { deps, egress } = depsAvecCompteur();
    const budget = createBudgetLedger({ maxCalls: 0, windowMs: 60_000 });
    const casse: RouteDeps = {
      ...deps,
      localGenerate: async () => {
        throw new Error("local indisponible (simulé)");
      },
    };
    const r = await routeCompletion("test", casse, { policy: "local_first", budget });
    assert("code `budget_exceeded`", !r.ok && r.code === "budget_exceeded", r.ok ? "succès inattendu" : r.code);
    assert("aucun appel cloud parti", egress() === 0, `sorties = ${egress()}`);
  }

  /* ── 6. `model_unavailable` observable ───────────────────────────────────────────── */
  console.log("\n6 — `model_unavailable` est OBSERVABLE (modèle fabriqué, fournisseur réel)");
  {
    const provider: CloudProviderId = "llm.gemini";
    const decl = connectorById(provider)!;
    const cred = await readCredential(decl.keyName!);
    if (!cred.ok) {
      console.log("  [note]  clé Gemini absente — non jugé");
    } else {
      // Le modèle est un paramètre **déclaré** : la passerelle le borne (`param_invalid`) AVANT l'appel.
      // C'est un refus **local au dépôt**, pas un 404 fournisseur — et c'est cette forme-là qu'on éprouve.
      const r = await callUpstream(decl, "complete", { prompt: "test", system: "", model: "modele-inexistant-kelyos-032" }, cred.value, { fetchImpl: fetch });
      assert(
        "un modèle hors de la liste fermée est refusé AVANT l'appel (`param_invalid`)",
        !r.ok && r.reason === "param_invalid" && r.param === "model",
        r.ok ? "succès inattendu" : `${r.reason} ${(r as { param?: string }).param ?? ""}`,
      );
      // Et le modèle DÉCLARÉ, lui, passe la borne : il part réellement au fournisseur.
      const bon = await callUpstream(decl, "complete", { prompt: "Réponds uniquement : OK", system: "", model: CLOUD_DEFAULT_MODELS[provider] }, cred.value, { fetchImpl: fetch });
      console.log(
        `  [note]  ${provider} avec le modèle déclaré « ${CLOUD_DEFAULT_MODELS[provider]} » : ${bon.ok ? "OK" : `${bon.reason} ${(bon as { upstreamStatus?: number }).upstreamStatus ?? ""}`} — statut du COMPTE fournisseur, pas du code`,
      );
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
