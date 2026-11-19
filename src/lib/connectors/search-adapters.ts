/**
 * Feature 025 (P061) / T014 — adaptateurs PURS des réponses de recherche.
 *
 * La passerelle rend une réponse `assainie, bornée, sans clé` ; la route `/api/search`
 * conserve SA forme `{results:[{title,snippet,url}], source}` (contrat § 5 — seul le refus
 * s'ajoute). Ces fonctions ne touchent jamais le réseau : elles se testent sur charge brute.
 */

export interface SearchRow {
  title: string;
  snippet: string;
  url: string;
}

const WIKI_URL = (title: string): string =>
  `https://fr.wikipedia.org/wiki/${encodeURIComponent(title.replace(/ /g, "_"))}`;

/** Charge brute `search.duckduckgo` (Instant Answer API) → lignes, au plus 6. */
export function fromDuckDuckGo(data: unknown): SearchRow[] {
  const d = (data ?? {}) as Record<string, unknown>;
  const out: SearchRow[] = [];
  if (typeof d.AbstractText === "string" && d.AbstractText) {
    out.push({
      title: typeof d.Heading === "string" ? d.Heading : "",
      snippet: d.AbstractText,
      url: typeof d.AbstractURL === "string" ? d.AbstractURL : "",
    });
  }
  const topics = Array.isArray(d.RelatedTopics) ? d.RelatedTopics : [];
  for (const t of topics) {
    const item = (t ?? {}) as Record<string, unknown>;
    if (typeof item.Text === "string" && typeof item.FirstURL === "string") {
      out.push({ title: item.Text.split(" - ")[0], snippet: item.Text, url: item.FirstURL });
    } else if (Array.isArray(item.Topics)) {
      for (const s of item.Topics.slice(0, 2)) {
        const sub = (s ?? {}) as Record<string, unknown>;
        if (typeof sub.Text === "string" && typeof sub.FirstURL === "string") {
          out.push({ title: sub.Text.split(" - ")[0], snippet: sub.Text, url: sub.FirstURL });
        }
      }
    }
    if (out.length >= 6) break;
  }
  return out.slice(0, 6);
}

/** Charge brute `search.wikipedia` (api.php list=search, hôte déclaré fr) → lignes, au plus 4. */
export function fromWikipedia(data: unknown): SearchRow[] {
  const d = (data ?? {}) as { query?: { search?: unknown } };
  const rows = Array.isArray(d.query?.search) ? d.query.search : [];
  return rows
    .map((raw) => {
      const x = (raw ?? {}) as Record<string, unknown>;
      const title = typeof x.title === "string" ? x.title : "";
      const snippet = typeof x.snippet === "string" ? x.snippet.replace(/<[^>]+>/g, "") : "";
      return { title, snippet, url: title ? WIKI_URL(title) : "" };
    })
    .filter((r) => r.title !== "")
    .slice(0, 4);
}

/**
 * Charge brute `search.serpapi` (SerpAPI google, `hl=fr&gl=fr` figés côté
 * passerelle) → lignes SearchRow, au plus 5. Actualités prioritaires comme
 * chez Jarvis ; sinon organiques. Pur : testable sur charge factice.
 */
export function fromSerpApi(data: unknown): SearchRow[] {
  const d = (data ?? {}) as Record<string, unknown>;
  const out: SearchRow[] = [];

  const push = (items: unknown, titleKey: string, snippetKey: string, urlKey: string, source?: string) => {
    if (!Array.isArray(items)) return;
    for (const raw of items) {
      const it = (raw ?? {}) as Record<string, unknown>;
      const title = typeof it[titleKey] === "string" ? (it[titleKey] as string) : "";
      const snippet = typeof it[snippetKey] === "string" ? (it[snippetKey] as string) : "";
      const url = typeof it[urlKey] === "string" ? (it[urlKey] as string) : "";
      if (!title || !url) continue;
      out.push({ title, snippet: snippet || source || "", url });
      if (out.length >= 5) return;
    }
  };

  // Actualités d'abord (comme Jarvis), puis résultats organiques.
  push(d.news_results, "title", "snippet", "link", typeof d.source === "string" ? d.source : "news");
  if (out.length === 0) {
    push(d.organic_results, "title", "snippet", "link");
  }
  if (out.length === 0) {
    // knowledge_graph / answer_box en dernier recours
    const kg = (d.knowledge_graph ?? {}) as Record<string, unknown>;
    const kgSource = (kg.source ?? {}) as Record<string, unknown>;
    const title = typeof kg.title === "string" ? kg.title : "";
    const desc = typeof kg.description === "string" ? kg.description : "";
    if (title && desc) out.push({ title, snippet: desc, url: typeof kgSource.link === "string" ? kgSource.link : "" });
  }
  return out.slice(0, 5);
}

/** Fusion dédupliquée sur l'URL, comme l'ancienne route (borne 6) — forme {results, source}. */
export function mergeSearchResults(ddg: SearchRow[], wiki: SearchRow[]): { results: SearchRow[]; source: string } {
  const seen = new Set<string>();
  const results = [...ddg, ...wiki].filter((r) => {
    if (!r.snippet || seen.has(r.url)) return false;
    seen.add(r.url);
    return true;
  });
  return { results: results.slice(0, 6), source: "ddg+wikipedia" };
}
