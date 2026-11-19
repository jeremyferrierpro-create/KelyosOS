/**
 * Feature 057 — /api/weather : météo courante via le connecteur déclaré
 * `weather.openmeteo` (Open-Meteo, sans clé, hôte figé côté serveur).
 *
 * Session obligatoire ; les coordonnées sont bornées par la table FERMÉE
 * (lat -90..90, lon -180..180) — jamais de valeur client hors bornes, jamais
 * d'URL fournie. Forme de succès : `{ weather }` ; refus : enveloppe du noyau
 * ou `{ error }` comme /api/search.
 */
import { NextRequest, NextResponse } from "next/server";
import { requireScope, resolveAuth } from "@/lib/kernel/auth";
import { defaultStore } from "@/lib/kernel/store";
import { sessionBearer } from "@/lib/kernel/cookies";
import { connectorById } from "@/lib/connectors/declarations";
import { callUpstream } from "@/lib/connectors/gateway";
import { fromOpenMeteo } from "@/lib/connectors/weather-adapters";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  let auth;
  try {
    auth = await resolveAuth(sessionBearer(req), defaultStore());
  } catch {
    return NextResponse.json({ error: "Session requise." }, { status: 401 });
  }
  try {
    requireScope(auth.principal, "mission:read");
  } catch {
    return NextResponse.json({ error: "Permission requise : mission:read." }, { status: 403 });
  }

  let body: { latitude?: unknown; longitude?: unknown };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Bad JSON" }, { status: 400 });
  }
  const latitude = Number(body.latitude);
  const longitude = Number(body.longitude);
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) {
    return NextResponse.json({ error: "latitude et longitude numériques requises." }, { status: 400 });
  }

  const decl = connectorById("weather.openmeteo");
  if (!decl) return NextResponse.json({ error: "Connecteur météo non déclaré." }, { status: 503 });

  const res = await callUpstream(decl, "forecast", { latitude, longitude }, null, { fetchImpl: fetch });
  if (!res.ok) {
    return NextResponse.json(
      { error: res.reason === "upstream_timeout" ? "météo injoignable (délai)" : "météo indisponible", reason: res.reason },
      { status: 502 },
    );
  }
  const weather = fromOpenMeteo(res.data);
  if (!weather) {
    return NextResponse.json({ error: "réponse météo illisible" }, { status: 502 });
  }
  return NextResponse.json({ weather });
}
