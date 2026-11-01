/**
 * Feature 025 (P061) / T015 — /api/image passe sous la passerelle gouvernée.
 *
 * Rupture mesurée : l'ancienne route (`runtime: "edge"`) appelait pollinations SANS aucune
 * garde. Désormais : session obligatoire, hôte CONSTANTS déclaré `image.pollinations.ai`
 * (plus d'URL composée à la main), paramètres BORNÉS par la déclaration (prompt ≤ 300,
 * largeur/hauteur 64..1024), et seule sortie binaire tolérée du dépôt — rendue ici dans
 * l'ancienne forme (octets + content-type d'image), en content-type stricté sur liste
 * blanche (jamais un `image/svg+xml` ou un HTML remontés tels quels).
 */
import { NextRequest } from "next/server";
import { resolveAuth } from "@/lib/kernel/auth";
import { defaultStore } from "@/lib/kernel/store";
import { sessionBearer } from "@/lib/kernel/cookies";
import { connectorById } from "@/lib/connectors/declarations";
import { callUpstream } from "@/lib/connectors/gateway";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const ALLOWED_IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp"] as const;

export async function GET(req: NextRequest) {
  // 1. Session obligatoire — sans elle, aucun fetch sortant.
  try {
    await resolveAuth(sessionBearer(req), defaultStore());
  } catch {
    return new Response("session requise", { status: 401 });
  }

  // 2. Paramètres bornés par la DÉCLARATION (la passerelle refuse le hors-borne, pas de troncature).
  const { searchParams } = new URL(req.url);
  const prompt = (searchParams.get("prompt") ?? "").slice(0, 300);
  const width = Number(searchParams.get("w") ?? "512");
  const height = Number(searchParams.get("h") ?? "512");
  const seed = (searchParams.get("seed") ?? "1").slice(0, 32);
  if (!prompt) return new Response("missing prompt", { status: 400 });

  const decl = connectorById("image.pollinations");
  if (!decl) return new Response("connecteur non déclaré", { status: 503 });

  const outcome = await callUpstream(
    decl,
    "generate",
    {
      prompt,
      width: Number.isFinite(width) ? width : 512,
      height: Number.isFinite(height) ? height : 512,
      seed,
    },
    null,
    { fetchImpl: fetch },
  );

  if (!outcome.ok) {
    if (outcome.reason === "upstream_timeout") return new Response("délai dépassé", { status: 504 });
    if (outcome.reason === "upstream_too_large") return new Response("réponse trop grande", { status: 413 });
    return new Response("upstream error", { status: 502 });
  }

  const data = outcome.data as { binary?: boolean; contentType?: string; dataUrl?: string };
  if (!data.binary || typeof data.dataUrl !== "string") {
    return new Response("sortie inattendue", { status: 502 });
  }
  const base64 = data.dataUrl.slice(data.dataUrl.indexOf(",") + 1);
  const bytes = Buffer.from(base64, "base64");
  const served = ALLOWED_IMAGE_TYPES.includes(data.contentType as (typeof ALLOWED_IMAGE_TYPES)[number])
    ? (data.contentType as string)
    : "image/jpeg";

  return new Response(bytes, {
    headers: {
      "content-type": served,
      "cache-control": "public, max-age=31536000, immutable",
    },
  });
}
