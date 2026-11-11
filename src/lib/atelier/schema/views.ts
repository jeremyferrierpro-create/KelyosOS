/**
 * Atelier — **deux projections d'un seul modèle** (`specs/030`, FR-011, décision D-7).
 *
 * Le MCD et le MLD ne sont pas deux documents : ce sont deux **lectures** du même `ModeleSchema`. Un modèle
 * qui n'aurait qu'une seule vue trahirait la spec ; un modèle qui aurait deux sources la trahirait deux fois.
 * La troisième projection, `versSourceErDiagram`, est celle qui **rend** : elle écrit du texte `erDiagram` que
 * le moteur de l'unité relit lui-même (`diagrams/parse.ts`) — la boucle est fermée et testée (SC-005).
 */

import type { Entite, ModeleSchema, Relation } from "./model";
import { CARDINALITES } from "./model";

/** Crochet lisible d'une cardinalité, écrit en français et non en symbole, pour le MCD. */
function cardinaliteLisible(r: Relation): string {
  const [, droite] = r.cardinalite.split("-");
  const dite = droite === "N" ? "plusieurs" : "un seul";
  return `un « ${r.de} » ↔ ${dite} « ${r.vers} » (${r.cardinalite})`;
}

function ligneEntite(e: Entite): string[] {
  const out = [`  ${e.nom}${e.note ? `  — ${e.note}` : ""}`];
  for (const a of e.attributs) {
    const marques = [a.identifiant ? "PK" : null, a.cle ? "FK" : null, !a.obligatoire ? "null" : null].filter(Boolean);
    out.push(`    ${a.nom} : ${a.type}${marques.length ? ` [${marques.join(", ")}]` : ""}${a.commentaire ? ` — ${a.commentaire}` : ""}`);
  }
  return out;
}

/** Le MCD : entités et cardinalités écrites. Aucune clef technique n'y figure — c'est un modèle **conceptuel**. */
export function vueMcd(m: ModeleSchema): string {
  const lignes: string[] = [`MCD — ${m.nom}`, "", `${m.entites.length} entité(s), ${m.relations.length} relation(s)`];
  for (const e of m.entites) lignes.push(...ligneEntite(e), "");
  if (m.relations.length > 0) {
    lignes.push("relations :");
    for (const r of m.relations) lignes.push(`  ${r.nom} : ${cardinaliteLisible(r)}`);
  }
  return lignes.join("\n");
}

/** Le MLD : tables, colonnes, clefs. C'est la couche **logique**, celle dont le DDL sera dérivé mot à mot. */
export function vueMld(m: ModeleSchema): string {
  const lignes: string[] = [`MLD — ${m.nom}`, ""];
  for (const e of m.entites) {
    const pk = e.attributs.filter((a) => a.identifiant).map((a) => a.nom);
    const cols = e.attributs.map((a) => `${a.nom}${a.obligatoire && !a.identifiant ? " NOT NULL" : ""} : ${a.type}${a.cle ? ` (→ ${a.cle.entite}.${a.cle.attribut})` : ""}`);
    lignes.push(`${e.nom}(${cols.join(", ")})`);
    if (pk.length > 0) lignes.push(`  PRIMARY KEY (${pk.join(", ")})`);
    for (const a of e.attributs) {
      if (a.cle) lignes.push(`  FOREIGN KEY (${a.nom}) REFERENCES ${a.cle.entite} (${a.cle.attribut})`);
    }
    lignes.push("");
  }
  return lignes.join("\n");
}

/** Les types à un seul mot que l'ERD sait écrire (`character varying` → `varchar`) ; la donnée ne change pas. */
function typePourErd(type: string): string {
  return type.trim().replace(/[^A-Za-z0-9_]/g, "_") || "text";
}

/**
 * Source `erDiagram` — la projection **rendable**. Elle est écrite pour être relue par `parse.ts` : un ERD que
 * le moteur ne sait pas relire serait une vue morte (SC-005 exige le aller‑retour).
 */
export function versSourceErDiagram(m: ModeleSchema): string {
  const lignes: string[] = ["erDiagram"];
  if (m.nom) lignes.push(`%% schéma : ${m.nom.replace(/[\r\n]/g, " ")}`);
  for (const r of m.relations) {
    const crosse = CARROSSERIE[r.cardinalite];
    if (!crosse) continue;
    lignes.push(`  ${r.de} ${crosse} ${r.vers} : ${r.nom}`);
  }
  for (const e of m.entites) {
    lignes.push(`  ${e.nom} {`);
    for (const a of e.attributs) {
      const cle = a.identifiant ? " PK" : a.cle ? " FK" : "";
      const commentaire = a.commentaire ? ` "${a.commentaire.replace(/["\r\n]/g, " ")}"` : "";
      lignes.push(`    ${typePourErd(a.type)} ${a.nom}${cle}${commentaire}`);
    }
    lignes.push("  }");
  }
  return lignes.join("\n");
}

/** Les crosses Mermaid qui correspondent à chaque cardinalité tenue (`spec.md` § 4 FR-012). */
export const CARROSSERIE: Record<(typeof CARDINALITES)[number], string> = {
  "1-1": "||--||",
  "1-N": "||--o{",
  "N-M": "}o--o{",
};
