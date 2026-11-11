/**
 * Atelier — modèle de **schéma de données** (`specs/030`, FR-011/FR-012, décision D-6).
 *
 * Deux choses n'existent **pas** dans ce fichier, et c'est le sujet :
 *  - aucune **position** (x, y, largeur, couleur) : le MCD et le MLD sont deux **projections** du même modèle
 *    (`views.ts`), pas deux documents à maintenir en phase ;
 *  - aucun **état de la base** : le modèle décrit le schéma **du client** (ce que l'atelier invente) ou celui
 *    **de Kelyos** (que `reverse.ts` se contente de lire). L'atelier n'est pas une deuxième source du schéma
 *    réel — `spec.md` § 1 ligne 6 l'écrit, et le test croisé de T013 l'empêche de glisser.
 */

export type Cardinalite = "1-1" | "1-N" | "N-M";

export const CARDINALITES: readonly Cardinalite[] = ["1-1", "1-N", "N-M"];

/** Types proposés à l'écran. Une liste bornée : un type hors liste est un refus, pas une faute de frappe. */
export const TYPES_POURVUS: readonly string[] = [
  "text",
  "varchar",
  "integer",
  "bigint",
  "serial",
  "boolean",
  "date",
  "timestamptz",
  "numeric",
  "uuid",
  "jsonb",
];

/**
 * Réservés SQL **et** Postgres, en minuscules. La liste est courte et nommée : elle sert à refuser une
 * collision **avant** la génération, pas à simuler un parseur.
 */
export const RESERVES_SQL: readonly string[] = [
  "select", "insert", "update", "delete", "from", "table", "column", "index", "key", "primary", "foreign",
  "references", "constraint", "order", "group", "where", "create", "drop", "alter", "user", "current",
  "check", "default", "null", "not", "and", "or", "in", "is", "as", "by", "all", "distinct", "into",
];

const NOM_RE = /^[a-z][a-z0-9_]{0,62}$/;

/**
 * La règle de nom, exposée pour que la **voie** la teste avant l'appel à `validerModele` : un nom refusé à
 * l'entrée n'est pas une violation du modèle, c'est une requête hors format. Une seule règle dans le dépôt.
 */
export function nomEstValide(nom: string): boolean {
  return NOM_RE.test(nom);
}

export interface CleEtrangere {
  entite: string;
  attribut: string;
}

export interface Attribut {
  nom: string;
  type: string;
  obligatoire: boolean;
  /** Fait partie de la clef primaire de l'entité. */
  identifiant: boolean;
  /** Une clef étrangère désigne une **autre** entité ; `null` sinon. */
  cle: CleEtrangere | null;
  commentaire: string | null;
}

export interface Entite {
  nom: string;
  attributs: Attribut[];
  note: string | null;
}

export interface Relation {
  /** Entité « parent » (le côté 1 de `1-N`). */
  de: string;
  /** Entité « enfant » (le côté N de `1-N`). */
  vers: string;
  nom: string;
  cardinalite: Cardinalite;
}

export interface ModeleSchema {
  nom: string;
  entites: Entite[];
  relations: Relation[];
}

export function modeleVide(nom: string): ModeleSchema {
  return { nom, entites: [], relations: [] };
}

export interface ViolationSchema {
  code: string;
  /** L'entité en cause, quand la faute en désigne une. */
  entite: string | null;
  detail: string;
}

function entite(m: ModeleSchema, nom: string): Entite | undefined {
  return m.entites.find((e) => e.nom === nom);
}

/**
 * La validation **bloque** (FR-012, SC-006) : elle nomme chaque faute et ne corrige **rien** en silence.
 * Une cardinalité est tenue pour « impossible » quand elle promet une mécanisation que le modèle ne porte pas :
 *  - `1-N` sans clef étrangère de l'enfant vers le parent ;
 *  - `1-1` dont la clef étrangère n'est pas aussi identifiant (deux lignes filles pourraient alors coexister) ;
 *  - `N-M` sans entité de jointure portant les deux clefs.
 */
export function validerModele(m: ModeleSchema): ViolationSchema[] {
  const out: ViolationSchema[] = [];
  const faute = (code: string, ent: string | null, detail: string) => out.push({ code, entite: ent, detail });

  if (!m.nom || m.nom.trim().length === 0) faute("MODEL_NAME_EMPTY", null, "un schéma sans nom n'a pas d'artefact où être écrit");
  if (m.entites.length === 0) faute("MODEL_EMPTY", null, "au moins une entité");

  const vus = new Set<string>();
  for (const e of m.entites) {
    if (!e.nom) faute("ENTITY_NAME_EMPTY", null, "une entité sans nom ne peut être ni rendue ni générée");
    else if (RESERVES_SQL.includes(e.nom.toLowerCase())) faute("ENTITY_NAME_RESERVED", e.nom, `« ${e.nom} » est un mot réservé SQL`);
    else if (!NOM_RE.test(e.nom)) faute("ENTITY_NAME_INVALID", e.nom, `« ${e.nom} » : minuscule de départ, puis lettres minuscules, chiffres ou tiret bas (63 caractères au plus)`);
    else if (vus.has(e.nom)) faute("ENTITY_DUPLICATED", e.nom, `entité « ${e.nom} » déclarée deux fois`);
    vus.add(e.nom);

    if (e.attributs.length === 0) faute("ENTITY_WITHOUT_ATTRIBUTE", e.nom, `entité « ${e.nom} » sans attribut`);
    if (!e.attributs.some((a) => a.identifiant)) faute("ENTITY_WITHOUT_IDENTITY", e.nom, `entité « ${e.nom} » sans attribut d'identifiant`);

    const attributsVus = new Set<string>();
    for (const a of e.attributs) {
      if (!a.nom) faute("ATTRIBUTE_NAME_EMPTY", e.nom, "un attribut sans nom");
      else if (RESERVES_SQL.includes(a.nom.toLowerCase())) faute("ATTRIBUTE_NAME_RESERVED", e.nom, `attribut « ${a.nom} » est un mot réservé SQL`);
      else if (!NOM_RE.test(a.nom)) faute("ATTRIBUTE_NAME_INVALID", e.nom, `attribut « ${a.nom} » : mêmes règles que le nom d'entité`);
      else if (attributsVus.has(a.nom)) faute("ATTRIBUTE_DUPLICATED", e.nom, `attribut « ${a.nom} » déclaré deux fois dans « ${e.nom} »`);
      attributsVus.add(a.nom);

      if (!a.type) faute("ATTRIBUTE_TYPE_MISSING", e.nom, `attribut « ${a.nom} » sans type`);
      else if (!TYPES_POURVUS.includes(a.type)) faute("ATTRIBUTE_TYPE_UNKNOWN", e.nom, `attribut « ${a.nom} » de type « ${a.type} » hors des ${TYPES_POURVUS.length} types pourvus`);

      if (a.cle) {
        const cle = a.cle;
        const cible = entite(m, cle.entite);
        if (!cible) faute("FK_TARGET_UNKNOWN", e.nom, `« ${e.nom}.${a.nom} » pointe vers l'entité « ${cle.entite} », qui n'existe pas`);
        else if (!cible.attributs.some((x) => x.nom === cle.attribut)) {
          faute("FK_TARGET_ATTRIBUTE_UNKNOWN", e.nom, `« ${e.nom}.${a.nom} » pointe vers « ${cle.entite}.${cle.attribut} », attribut inexistant`);
        } else if (!cible.attributs.find((x) => x.nom === cle.attribut)!.identifiant) {
          faute("FK_TARGET_NOT_IDENTITY", e.nom, `« ${cle.entite}.${cle.attribut} » désigné par une clef étrangère n'est pas un identifiant`);
        }
      }
    }
  }

  const relationsVues = new Set<string>();
  for (const r of m.relations) {
    if (!entite(m, r.de)) faute("RELATION_ENDPOINT_UNKNOWN", r.de, `relation « ${r.nom} » partie de « ${r.de} », entité inconnue`);
    if (!entite(m, r.vers)) faute("RELATION_ENDPOINT_UNKNOWN", r.vers, `relation « ${r.nom} » arrivée sur « ${r.vers} », entité inconnue`);
    if (!CARDINALITES.includes(r.cardinalite)) faute("RELATION_CARDINALITY_UNKNOWN", r.de, `cardinalité « ${r.cardinalite} » inconnue (${CARDINALITES.join(", ")})`);
    const cle = `${r.de}→${r.vers}→${r.cardinalite}`;
    if (relationsVues.has(cle)) faute("RELATION_DUPLICATED", r.de, `relation « ${r.nom} » déclarée deux fois entre les mêmes entités`);
    relationsVues.add(cle);

    const enfant = entite(m, r.vers);
    const parent = entite(m, r.de);
    if (enfant && parent) {
      const porte = (e: Entite) => e.attributs.filter((a) => a.cle && a.cle.entite === parent.nom);
      if (r.cardinalite === "1-N" && porte(enfant).length === 0) {
        faute("CARDINALITY_IMPOSSIBLE", enfant.nom, `« ${parent.nom} » 1-N « ${enfant.nom} » demande que « ${enfant.nom} » porte une clef vers « ${parent.nom} »`);
      }
      if (r.cardinalite === "1-1") {
        const cles = porte(enfant);
        if (cles.length === 0) {
          faute("CARDINALITY_IMPOSSIBLE", enfant.nom, `« ${parent.nom} » 1-1 « ${enfant.nom} » demande une clef vers « ${parent.nom} »`);
        } else if (!cles.some((a) => a.identifiant)) {
          faute("CARDINALITY_IMPOSSIBLE", enfant.nom, `« ${parent.nom} » 1-1 « ${enfant.nom} » demande que la clef vers le parent soit **aussi** identifiant, sinon deux enfants pourraient exister`);
        }
      }
      if (r.cardinalite === "N-M") {
        const jointure = m.entites.find(
          (j) =>
            j.nom !== parent.nom &&
            j.nom !== enfant.nom &&
            j.attributs.some((a) => a.cle?.entite === parent.nom) &&
            j.attributs.some((a) => a.cle?.entite === enfant.nom),
        );
        if (!jointure) {
          faute("CARDINALITY_IMPOSSIBLE", parent.nom, `« ${parent.nom} » N-M « ${enfant.nom} » demande une entité de jointure portant les deux clefs`);
        }
      }
    }
  }
  return out;
}

export function modeleEstValide(m: ModeleSchema): boolean {
  return validerModele(m).length === 0;
}

/** Fabrique d'un attribut — les sept champs sont explicites, un modèle se construit sans oublier de champ. */
export function attribut(
  nom: string,
  type: string,
  opts: { obligatoire?: boolean; identifiant?: boolean; cle?: CleEtrangere; commentaire?: string } = {},
): Attribut {
  return {
    nom,
    type,
    obligatoire: opts.obligatoire ?? true,
    identifiant: opts.identifiant ?? false,
    cle: opts.cle ?? null,
    commentaire: opts.commentaire ?? null,
  };
}

export function entiteDe(nom: string, attributs: Attribut[], note: string | null = null): Entite {
  return { nom, attributs, note };
}

export function relation(de: string, vers: string, cardinalite: Cardinalite, nom = "lie"): Relation {
  return { de, vers, nom, cardinalite };
}
