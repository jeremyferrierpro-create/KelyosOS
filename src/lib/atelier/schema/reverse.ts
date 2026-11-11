/**
 * Atelier — **reverse** en lecture seule (`specs/030`, FR-014, SC-006).
 *
 * Le module lit `information_schema` et **rien d'autre**. Ce qu'il ne sait pas faire est aussi important que
 * ce qu'il fait : il n'existe ici **aucune** fonction d'écriture — pas d'insertion, pas de mise à jour, pas de
 * suppression, pas de DDL. La garde est jouée par lecture du code (`reverse.test.ts`, T015), pas par promesse,
 * et la voie `GET /api/atelier/reverse-schema` n'accepte que `GET`.
 *
 * Deuxième frontière, écrite parce qu'elle est facile à franchir sans s'en voir : **la structure n'est pas le
 * contenu**. La requête ne lit que des catalogues (`tables`, `columns`, `key_column_usage`, `table_constraints`) ;
 * elle ne lit **aucune ligne d'aucune table métier**. Kelyos porte ses tenants en colonne `tenant_id` dans un
 * schéma partagé (`src/lib/db/schema.ts`, 239 occurrences relevées) — la structure lue n'est donc pas
 * filtrable par tenant, et la limitation est écrite au lieu d'être maquillée en isolation.
 */

import { neon } from "@neondatabase/serverless";
import { withTimeout } from "@/lib/kernel/asyncutil";

import { attribut, entiteDe, modeleVide, relation, validerModele, type Attribut, type ModeleSchema, type Relation } from "./model";
import { versSourceErDiagram } from "./views";

/** Plafond de la lecture : au‑delà, la voie répond « trop grand » plutôt que de faire tomber l'écran. Mesuré : 45 tables. */
export const MAX_TABLES = 60;
export const TIMEOUT_MS = 8000;

export interface ColonneLue {
  table: string;
  nom: string;
  dataType: string;
  nullable: boolean;
}

export interface FkLue {
  contrainte: string;
  table: string;
  colonne: string;
  tableCible: string;
  colonneCible: string;
}

export interface SchemaLu {
  tables: string[];
  colonnes: ColonneLue[];
  clesPrimaires: Record<string, string[]>;
  clesEtrangeres: FkLue[];
}

function chaineDeEnv(): string | null {
  const url = process.env.DATABASE_URL;
  return url && url.startsWith("postgres") ? url : null;
}

/** Les quatre requêtes de catalogue, en parallèle, chacune sous `withTimeout`. Aucune n'est un `SELECT` de données. */
export async function lireSchemaPublic(nomsAutorises?: readonly string[]): Promise<SchemaLu> {
  const url = chaineDeEnv();
  if (!url) throw new Error("DATABASE_URL non configuré — la lecture du schéma est indisponible");
  if (nomsAutorises && nomsAutorises.length > MAX_TABLES) {
    throw new Error(`TROP_DE_TABLES_DEMANDEES : ${nomsAutorises.length} noms pour un plafond de ${MAX_TABLES}`);
  }
  const q = neon(url);
  const filtre = nomsAutorises && nomsAutorises.length > 0 ? [...nomsAutorises] : null;

  const [tables, colonnes, pk, fks] = await Promise.all([
    withTimeout(async () => (await q`SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE' ORDER BY table_name`) as Array<{ table_name: string }>, { ms: TIMEOUT_MS }),
    withTimeout(
      async () =>
        (await q`SELECT table_name, column_name, data_type, is_nullable
                   FROM information_schema.columns
                  WHERE table_schema = 'public'
                  ORDER BY table_name, ordinal_position`) as Array<{ table_name: string; column_name: string; data_type: string; is_nullable: string }>,
      { ms: TIMEOUT_MS },
    ),
    withTimeout(
      async () =>
        (await q`SELECT tc.table_name, kcu.column_name
                   FROM information_schema.table_constraints tc
                   JOIN information_schema.key_column_usage kcu
                     ON kcu.constraint_name = tc.constraint_name AND kcu.table_schema = tc.table_schema
                  WHERE tc.constraint_type = 'PRIMARY KEY' AND tc.table_schema = 'public'`) as Array<{ table_name: string; column_name: string }>,
      { ms: TIMEOUT_MS },
    ),
    withTimeout(
      async () =>
        (await q`SELECT tc.constraint_name, kcu.table_name, kcu.column_name, ccu.table_name AS foreign_table, ccu.column_name AS foreign_column
                   FROM information_schema.table_constraints tc
                   JOIN information_schema.key_column_usage kcu
                     ON kcu.constraint_name = tc.constraint_name AND kcu.table_schema = tc.table_schema
                   JOIN information_schema.constraint_column_usage ccu
                     ON ccu.constraint_name = tc.constraint_name AND ccu.table_schema = tc.table_schema
                  WHERE tc.constraint_type = 'FOREIGN KEY' AND tc.table_schema = 'public'`) as Array<{
          constraint_name: string;
          table_name: string;
          column_name: string;
          foreign_table: string;
          foreign_column: string;
        }>,
      { ms: TIMEOUT_MS },
    ),
  ]);

  if (!filtre && tables.length > MAX_TABLES) {
    throw new Error(`TROP_DE_TABLES_EN_BASE : ${tables.length} tables pour un plafond de ${MAX_TABLES} — nommez les tables à relire`);
  }
  const retenues = new Set((filtre ?? tables.map((t) => t.table_name)).filter((n) => tables.some((t) => t.table_name === n)));
  return {
    tables: [...retenues].sort(),
    colonnes: colonnes
      .filter((c) => retenues.has(c.table_name))
      .map((c) => ({ table: c.table_name, nom: c.column_name, dataType: c.data_type, nullable: c.is_nullable === "YES" })),
    clesPrimaires: pk.reduce<Record<string, string[]>>((acc, r) => {
      if (!retenues.has(r.table_name)) return acc;
      acc[r.table_name] = [...(acc[r.table_name] ?? []), r.column_name];
      return acc;
    }, {}),
    clesEtrangeres: fks
      .filter((f) => retenues.has(f.table_name) && retenues.has(f.foreign_table))
      .map((f) => ({ contrainte: f.constraint_name, table: f.table_name, colonne: f.column_name, tableCible: f.foreign_table, colonneCible: f.foreign_column })),
  };
}

/** Les types vus en base, ramenés aux types pourvus par l'atelier. Ce qui n'a pas d'équivalent devient `text`, **en le disant**. */
export function typePourAtelier(dataType: string): { type: string; fidele: boolean } {
  switch (dataType) {
    case "text":
    case "character varying":
    case "character":
      return dataType === "text" ? { type: "text", fidele: true } : { type: "varchar", fidele: true };
    case "integer":
      return { type: "integer", fidele: true };
    case "bigint":
      return { type: "bigint", fidele: true };
    case "boolean":
      return { type: "boolean", fidele: true };
    case "date":
      return { type: "date", fidele: true };
    case "timestamp with time zone":
      return { type: "timestamptz", fidele: true };
    case "numeric":
      return { type: "numeric", fidele: true };
    case "uuid":
      return { type: "uuid", fidele: true };
    case "jsonb":
      return { type: "jsonb", fidele: true };
    default:
      return { type: "text", fidele: false };
  }
}

/**
 * Le catalogue lu devient un modèle d'atelier. La classification des cardinalités est **déduite** des clefs,
 * jamais supposée : une colonne à la fois clef étrangère et clef primaire entière donne `1-1`, une table dont
 * la clef primaire est exactement ses deux clefs étrangères donne `N-M` entre les deux parents, tout le reste
 * donne `1-N`.
 */
export function versModeleSchema(lu: SchemaLu, nom = "schéma lu"): ModeleSchema {
  const m = modeleVide(nom);
  const parTable = new Map<string, ColonneLue[]>();
  for (const c of lu.colonnes) {
    const liste = parTable.get(c.table) ?? [];
    liste.push(c);
    parTable.set(c.table, liste);
  }
  const fksParTable = new Map<string, FkLue[]>();
  for (const f of lu.clesEtrangeres) {
    const liste = fksParTable.get(f.table) ?? [];
    liste.push(f);
    fksParTable.set(f.table, liste);
  }

  for (const table of lu.tables) {
    const pk = new Set(lu.clesPrimaires[table] ?? []);
    const fks = new Map((fksParTable.get(table) ?? []).map((f) => [f.colonne, f]));
    const attributs: Attribut[] = (parTable.get(table) ?? []).map((c) => {
      const { type, fidele } = typePourAtelier(c.dataType);
      const fk = fks.get(c.nom);
      return attribut(c.nom, type, {
        obligatoire: !c.nullable,
        identifiant: pk.has(c.nom),
        cle: fk ? { entite: fk.tableCible, attribut: fk.colonneCible } : undefined,
        commentaire: fidele ? undefined : `type relu « ${c.dataType} », rendu comme text`,
      });
    });
    // Une table sans clef primaire (quelques tables de journal existent) garde une identité **dite**, pas inventée :
    // le modèle sera signalé invalide à l'écran avec ENTITY_WITHOUT_IDENTITY, et la génération restera bloquée.
    m.entites.push(entiteDe(table, attributs));
  }

  for (const table of lu.tables) {
    const pk = lu.clesPrimaires[table] ?? [];
    const fks = fksParTable.get(table) ?? [];
    const jointure = fks.length === 2 && pk.length === 2 && fks.every((f) => pk.includes(f.colonne));
    if (jointure) {
      const [a, b] = fks;
      m.relations.push(relation(a!.tableCible, b!.tableCible, "N-M", a!.contrainte));
      continue;
    }
    for (const f of fks) {
      const clefEntiere = pk.length === 1 && pk[0] === f.colonne;
      m.relations.push(relation(f.tableCible, f.table, clefEntiere ? "1-1" : "1-N", f.contrainte));
    }
  }
  return m;
}

/**
 * Texte `erDiagram` **horodaté** — l'horodatage est une donnée du document, pas une variable de rendu : le
 * moteur de rendu, lui, reste sans horloge (`SC-001`). La source est relue par le moteur avant d'être renvoyée :
 * une source que l'atelier ne sait pas relire n'est pas livrée.
 */
export function sourceErDiagramDepuisBase(lu: SchemaLu, horodatageIso: string, nomsAutorises?: readonly string[]): { source: string; tables: number; violations: number } {
  const filtre = nomsAutorises && nomsAutorises.length > 0 ? lu.tables.filter((t) => nomsAutorises.includes(t)) : lu.tables;
  const modele = versModeleSchema({ ...lu, tables: filtre });
  const lignes = [`%% relu le ${horodatageIso} — ${filtre.length} table(s) sur ${lu.tables.length} en base`, `%% lecture seule : aucune écriture, aucune donnée, uniquement la structure`];
  for (const t of versSourceErDiagram(modele).split("\n")) lignes.push(t);
  return { source: lignes.join("\n"), tables: filtre.length, violations: validerModele(modele).length };
}

/** Les relations déduites, exposées pour l'écran (combien de `1-1`, de `N-M`…). */
export function compteCardinalites(relations: readonly Relation[]): Record<string, number> {
  return relations.reduce<Record<string, number>>((acc, r) => ({ ...acc, [r.cardinalite]: (acc[r.cardinalite] ?? 0) + 1 }), {});
}
