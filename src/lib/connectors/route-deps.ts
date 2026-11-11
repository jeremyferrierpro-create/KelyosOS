/**
 * Moteur `#20` — **câblage serveur** du routeur (`src/lib/connectors/router.ts`).
 *
 * Le routeur est **pur** (dépendances injectées) ; ce module est la **couture** qui l'alimente avec le monde
 * réel : Ollama en bouclage, les clés **serveur** des connecteurs, et la passerelle `callUpstream` (qui reste
 * le **seul** chemin de sortie réseau — invariant 2 du registre des chantiers : aucune requête tierce hors
 * passerelle).
 *
 * Aucune valeur de clé ne sort d'ici : `hasCloudKey` rend un booléen, `cloudGenerate` lit la clé et la passe à
 * la passerelle sans jamais la journaliser.
 */
import { readCredential } from "./credentials";
import { connectorById } from "./declarations";
import { callUpstream } from "./gateway";
import { plannerConfig } from "@/lib/planner/config";
import type { CloudProviderId, RouteDeps } from "./router";

/** Extrait le texte d'une réponse de complétion selon la forme du fournisseur. */
export function extractCloudText(provider: CloudProviderId, data: unknown): string {
  const d = data as Record<string, unknown>;
  switch (provider) {
    case "llm.anthropic": {
      const content = Array.isArray(d.content) ? d.content : [];
      return content.map((c) => ((c as { text?: string }).text ?? "")).join("");
    }
    case "llm.gemini": {
      const candidats = (d.candidates as Array<{ content?: { parts?: Array<{ text?: string }> } }> | undefined) ?? [];
      return (candidats[0]?.content?.parts ?? []).map((p) => p.text ?? "").join("");
    }
    default: {
      // Forme OpenAI-compatible : Groq, OpenRouter, OpenAI (et xAI le cas échéant).
      const choices = Array.isArray(d.choices) ? d.choices : [];
      return ((choices[0] as { message?: { content?: string } })?.message?.content ?? "") as string;
    }
  }
}

/** Les dépendances **réelles** du routeur : Ollama local + passerelle gouvernée. */
export function realRouteDeps(fetchImpl: typeof fetch = fetch): RouteDeps {
  const cfg = plannerConfig();
  return {
    async localGenerate(prompt, model) {
      // Le fournisseur Ollama existant (feature 006) : `generateJson` exige du JSON — ici on veut du TEXTE,
      // donc on appelle `/api/generate` directement, avec le même délai borné et la même erreur typée.
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), cfg.planTimeoutMs);
      try {
        const res = await fetchImpl(`${cfg.ollamaUrl}/api/generate`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ model, prompt, stream: false }),
          signal: ctrl.signal,
        });
        if (!res.ok) throw new Error(`ollama ${res.status}`);
        const body = (await res.json()) as { response?: string };
        return body.response ?? "";
      } finally {
        clearTimeout(timer);
      }
    },

    async cloudGenerate(provider, prompt, model) {
      const decl = connectorById(provider);
      if (!decl || !decl.ops.includes("complete")) {
        return { ok: false, status: 404, body: `op complete absente pour ${provider}` };
      }
      const cred = decl.keyName ? await readCredential(decl.keyName) : { ok: false as const, missing: "clé" };
      if (!cred.ok) return { ok: false, status: 401, body: `clé serveur absente (${decl.keyName ?? "?"})` };
      const outcome = await callUpstream(decl, "complete", { prompt, system: "", model }, cred.value, { fetchImpl });
      if (outcome.ok) return { ok: true, text: extractCloudText(provider, outcome.data) };
      if (outcome.reason === "upstream_error") {
        return { ok: false, status: outcome.upstreamStatus ?? 500, body: outcome.message ?? "" };
      }
      if (outcome.reason === "upstream_timeout") return { ok: false, status: 504, body: "délai fournisseur dépassé" };
      if (outcome.reason === "blocked") return { ok: false, status: 401, body: "clé serveur absente" };
      return { ok: false, status: null, body: outcome.reason };
    },

    hasCloudKey(provider) {
      // Lecture synchrone interdite ici : `readCredential` est asynchrone. On s'appuie donc sur la variable
      // d'environnement **et** la présence déclarée — la passerelle refera la lecture au moment de l'appel.
      const decl = connectorById(provider);
      if (!decl || !decl.keyName) return false;
      const v = process.env[decl.keyName];
      return typeof v === "string" && v.trim().length > 0;
    },
  };
}

/**
 * Dépendances réelles **avec** les clés chiffrées en base : `hasCloudKey` y est évalué par `readCredential`
 * (asynchrone), donc on pré-résout la liste avant l'appel. Rend un `RouteDeps` dont `hasCloudKey` est exact.
 */
export async function realRouteDepsResolved(
  providers: readonly CloudProviderId[],
  fetchImpl: typeof fetch = fetch,
): Promise<RouteDeps> {
  const deps = realRouteDeps(fetchImpl);
  const dispo = new Map<CloudProviderId, boolean>();
  for (const p of providers) {
    const decl = connectorById(p);
    if (!decl?.keyName) {
      dispo.set(p, false);
      continue;
    }
    const cred = await readCredential(decl.keyName);
    dispo.set(p, cred.ok);
  }
  return { ...deps, hasCloudKey: (p) => dispo.get(p) === true };
}
