/**
 * Feature 025 (P061) / T013 — le proxy réel du client. Rupture ratifiée D4 :
 * **plus jamais d'`apiKey` depuis le navigateur** — la clé est serveur-only (passerelle,
 * settings chiffrés). Un `401` est DIT (message portant « Session expirée »), pas muet :
 * c'est `think()` qui le remonte à l'écran, jamais un repli déguisé.
 */

export interface ApiConfig {
  provider: "openai" | "anthropic";
  model?: string;
}

export interface HistoryMsg {
  role: "user" | "assistant";
  content: string;
}

/** Call a real LLM through Kelyos's governed server-side gateway. Throws on failure. */
export async function callReal(
  cfg: ApiConfig,
  system: string,
  prompt: string,
  history: HistoryMsg[] = [],
): Promise<string> {
  const res = await fetch("/api/chat", {
    method: "POST",
    credentials: "same-origin",
    headers: { "content-type": "application/json" },
    // `apiKey` n'existe plus ici : le serveur refuse toute clé venue du navigateur (D4).
    body: JSON.stringify({ provider: cfg.provider, model: cfg.model, system, prompt, history }),
  });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401) {
    throw new Error("Session expirée — reconnecte-toi pour que le cerveau réel réponde.");
  }
  if (!res.ok) throw new Error(data?.error || "Request failed");
  return (data?.text as string) || "";
}
