/** Relève la FORME réelle de la réponse `recherche-entreprises.api.gouv.fr` (sans clé). */
const url = "https://recherche-entreprises.api.gouv.fr/search?q=552100554&per_page=1";
const res = await fetch(url, { headers: { accept: "application/json" } });
console.log("HTTP", res.status, res.headers.get("content-type"));
const json = await res.json();
const first = json?.results?.[0];
if (!first) {
  console.log("AUCUN RÉSULTAT", JSON.stringify(json).slice(0, 300));
  process.exit(1);
}
console.log("CLÉS RACINE:", Object.keys(first).sort().join(", "));
console.log("CLÉS SIEGE:", Object.keys(first.siege ?? {}).sort().join(", "));
const pick = {
  siren: first.siren,
  nom_complet: first.nom_complet,
  nom_raison_sociale: first.nom_raison_sociale,
  nature_juridique: first.nature_juridique,
  etat_administratif: first.etat_administratif,
  activite_principale: first.activite_principale,
  tranche_effectif_salarie: first.tranche_effectif_salarie,
  date_creation: first.date_creation,
  siege: first.siege,
};
console.log("EXTRAIT:", JSON.stringify(pick, null, 2));
console.log("TOTAL RESULTS:", json.total_results, "| page:", json.page, "| per_page:", json.per_page);

const empty = await fetch("https://recherche-entreprises.api.gouv.fr/search?q=000000000&per_page=1");
const emptyJson = await empty.json();
console.log("HTTP(siren nul)", empty.status, "| total_results:", emptyJson.total_results, "| results:", Array.isArray(emptyJson.results) ? emptyJson.results.length : "absent");
