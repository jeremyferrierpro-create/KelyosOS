/**
 * Feature 025 (P061) / T014 — /api/search passe sous la passerelle gouvernée.
 *
 * Rupture mesurée : l'ancienne route était `runtime: "edge"` avec TROIS `fetch` directs
 * (tavily/ddg/wikipedia), garde zero. Désormais : session obligatoire (edge ne peut pas
 * lire la DB du noyau → `runtime: "nodejs"`), et les appels partent par les connecteurs
 * DÉCLARÉS `search.duckduckgo` + `search.wikipedia` (table fermée, délai, borne,
 * assainissement).
 *
 * Écarts consignés (clôture C-104) :
 *  - `search.tavily` : T014 le conditionnait à `TAVILY_API_KEY` (absente aujourd'hui). La
 *    table FERMÉE du contrat ne compte pas tavily — le contrat est source unique, tavily
 *    n'est pas déclaré ; le chemin reste donc « clé absente » au sens large : 0 fetch.
 *  - `ratelimit` : le limiter du noyau est celui des TENTATIVES DE CONNEXION (échecs), pas
 *    un quota de session — l'appliquer ici serait un faux-semblant. La garde d'usage réelle
 *    est la session + le délai déclaré des connecteurs. Un quota par session reste à créer
 *    (dit, non fait).
 *
 * Forme de succès CONSERVÉE : `{results, source}` ; `{error}` pour les refus, comme avant.
 */
import { NextRequest, NextResponse } from "next/server";
import { resolveAuth } from "@/lib/kernel/auth";
import { defaultStore } from "@/lib/kernel/store";
import { sessionBearer } from "@/lib/kernel/cookies";
import { connectorById } from "@/lib/connectors/declarations";
import { callUpstream } from "@/lib/connectors/gateway";
import { readCredential } from "@/lib/connectors/credentials";
import { fromDuckDuckGo, fromSerpApi, fromWikipedia, mergeSearchResults } from "@/lib/connectors/search-adapters";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  // 1. Session obligatoire — sans elle, AUCUN fetch sortant (le mouchard E2E le vérifie).
  let auth;
  try {
    auth = await resolveAuth(sessionBearer(req), defaultStore());
  } catch {
    return NextResponse.json({ error: "Session requise." }, { status: 401 });
  }
  void auth; // la session est la garde ; aucun domaine métier n'est lu ici.

  let query = "";
  try {
    ({ query } = await req.json());
  } catch {
    return NextResponse.json({ error: "Bad JSON" }, { status: 400 });
  }
  if (typeof query !== "string" || query.length < 2) {
    return NextResponse.json({ results: [], source: "none" });
  }
  const q = query.slice(0, 400);

  // 2. Les deux connecteurs déclarés, par la passerelle seulement.
  const ddgDecl = connectorById("search.duckduckgo");
  const wikiDecl = connectorById("search.wikipedia");
  const serpDecl = connectorById("search.serpapi");
  if (!ddgDecl || !wikiDecl || !serpDecl) return NextResponse.json({ error: "Connecteurs non déclarés." }, { status: 503 });

  // SERPAPI : seulement si la clé est configurée côté serveur — sinon absent
  // (dégradation honnête, jamais de fausse « recherche »).
  const serpCred = await readCredential(serpDecl.keyName ?? "SERPAPI_API_KEY").catch(() => null);
  const serpCredential = serpCred?.ok ? serpCred.value : null;

  const [ddgRes, wikiRes, serpRes] = await Promise.all([
    callUpstream(ddgDecl, "search", { q }, null, { fetchImpl: fetch }),
    callUpstream(wikiDecl, "search", { q, lang: "fr" }, null, { fetchImpl: fetch }),
    serpCredential
      ? callUpstream(serpDecl, "search", { q, num: 5 }, serpCredential, { fetchImpl: fetch })
      : Promise.resolve(null),
  ]);

  const ddg = ddgRes.ok ? fromDuckDuckGo(ddgRes.data) : [];
  const wiki = wikiRes.ok ? fromWikipedia(wikiRes.data) : [];
  const serp = serpRes?.ok ? fromSerpApi(serpRes.data) : [];

  // 3. Tous les canaux en échec = panne dite, jamais une liste vide maquillée.
  if (!ddgRes.ok && !wikiRes.ok && !serpRes?.ok) {
    return NextResponse.json({ results: [], source: "none", error: "recherche indisponible" });
  }

  // SERPAPI en tête quand disponible (résultats Google FR les plus riches),
  // fusion dédupliquée sur l'URL — la forme {results, source} est conservée.
  const merged = mergeSearchResults([...serp, ...ddg], wiki);
  return NextResponse.json({
    results: merged.results,
    source: serp.length > 0 ? "serpapi+ddg+wikipedia" : merged.source,
  });
}
