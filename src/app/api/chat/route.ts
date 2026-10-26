import { NextRequest, NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { getDb, isDatabaseConfigured, settings } from "@/lib/db";
import { decryptSecret, apiKeySettingKey } from "@/lib/crypto/secrets";

export const runtime = "nodejs";

/**
 * Bring-your-own-key proxy. La clé peut venir (1) du navigateur — jamais persistée
 * en clair — ou (2) du serveur : elle est alors stockée chiffrée (AES-256-GCM) dans
 * la table `settings` et déchiffrée uniquement ici, côté serveur. Providers : OpenAI/Anthropic.
 */
interface Msg {
  role: "user" | "assistant";
  content: string;
}

interface Body {
  provider: "openai" | "anthropic";
  apiKey?: string;
  model?: string;
  system: string;
  prompt: string;
  /** optional prior turns for conversational memory */
  history?: Msg[];
}

/** Clé API stockée chiffrée côté serveur (AC 6) ; null si absente/indispo. */
async function resolveServerApiKey(provider: "openai" | "anthropic"): Promise<string | null> {
  if (!isDatabaseConfigured()) return null;
  try {
    const rows = await getDb()
      .select({ value: settings.value, encrypted: settings.isEncrypted })
      .from(settings)
      .where(eq(settings.key, apiKeySettingKey(provider)))
      .limit(1);
    const row = rows[0];
    if (!row) return null;
    return row.encrypted ? await decryptSecret(row.value) : row.value;
  } catch (e) {
    console.warn("resolveServerApiKey:", e);
    return null;
  }
}

export async function POST(req: NextRequest) {
  let body: Body;
  try {
    body = (await req.json()) as Body;
  } catch {
    return NextResponse.json({ error: "Bad JSON" }, { status: 400 });
  }

  const { provider, system, prompt } = body;
  const history = (body.history || []).slice(-10);
  const prov: "openai" | "anthropic" = provider || "openai";
  // Clé du navigateur (prioritaire), sinon clé stockée chiffrée côté serveur (AC 6).
  const apiKey = body.apiKey?.trim() || (await resolveServerApiKey(prov));
  if (!apiKey) {
    return NextResponse.json(
      { error: "Clé API absente — saisis-la ou stocke-la sur le serveur (Réglages → clé chiffrée)." },
      { status: 400 },
    );
  }

  try {
    if (prov === "anthropic") {
      const model = body.model || "claude-3-5-haiku-latest";
      const r = await fetch("https://api.anthropic.com/v1/messages", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-api-key": apiKey,
          "anthropic-version": "2023-06-01",
        },
        body: JSON.stringify({
          model,
          max_tokens: 1024,
          system,
          messages: [...history, { role: "user", content: prompt }],
        }),
      });
      const data = await r.json();
      if (!r.ok) {
        return NextResponse.json(
          { error: data?.error?.message || "Anthropic error" },
          { status: r.status },
        );
      }
      const text =
        data?.content?.map((c: { text?: string }) => c.text || "").join("") ||
        "";
      return NextResponse.json({ text });
    }

    // default: OpenAI
    const model = body.model || "gpt-4o-mini";
    const r = await fetch("https://api.openai.com/v1/chat/completions", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model,
        max_tokens: 1024,
        messages: [
          { role: "system", content: system },
          ...history,
          { role: "user", content: prompt },
        ],
      }),
    });
    const data = await r.json();
    if (!r.ok) {
      return NextResponse.json(
        { error: data?.error?.message || "OpenAI error" },
        { status: r.status },
      );
    }
    const text = data?.choices?.[0]?.message?.content || "";
    return NextResponse.json({ text });
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "Upstream error" },
      { status: 502 },
    );
  }
}
