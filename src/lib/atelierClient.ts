/**
 * Feature 030 (C-109 / P073) T021 — client GOUVERNÉ de l'atelier : la seule porte de l'écran vers
 * `GET /api/atelier/reverse-schema`.
 *
 * Même discipline que `persistenceClient` et `crmClient`, relue avant copiage : same-origin, cookie de
 * session HttpOnly porté par le navigateur, **aucun** bearer manipulé, **aucun** `tenantId` envoyé — le
 * tenant vient de la session résolue serveur, et l'écran n'a pas à le savoir.
 *
 * Deux décisions qui engagent l'écran, et non ce module :
 *  1. **un refus lève** (`AtelierClientError` porteuse du code serveur). Une liste vide silencieuse ferait
 *     croire à une base sans table alors que la session est expirée ou que la portée manque — exactement le
 *     mensonge que la feature 016 a fait disparaître ;
 *  2. la projection est **décrite champ à champ**, modèle compris : un `modele` absent ou mal formé est une
 *     **réponse illisible**, jamais un « modèle vide ». L'onglet schéma n'a aucun moyen de deviner l'un de
 *     l'autre, et c'est ici que la différence se décide.
 *
 * Ce que ce module NE fait PAS : il n'appelle aucune voie d'écriture (la persistance des artefacts reste
 * `persistenceClient`, donc `/api/artifacts` — `plan.md` § 2.4 : l'atelier n'ouvre qu'**une** voie), et il
 * n'importe aucun module serveur (donc aucun secret, ni `DATABASE_URL`, dans le bundle).
 */
import type { Cardinalite, ModeleSchema } from "@/lib/atelier/schema/model";
import { CARDINALITES } from "@/lib/atelier/schema/model";

/**
 * Le porteur de la liste fermée est le moteur (`CARDINALITES`) : l'écran ne peut pas accepter une
 * cardinalité que le moteur ne saurait dessiner. Un `string` qui passe par `!==` ne se rétrécit pas
 * aux yeux de TypeScript, d'où la prédication de type plutôt qu'une comparaison en ligne.
 */
function estCardinalite(v: string): v is Cardinalite {
  return (CARDINALITES as readonly string[]).includes(v);
}

export interface RelectureSchema {
  horodatage: string;
  tables: number;
  /** Combien de noms avaient été demandés ; `null` quand la relecture est totale. */
  demandees: number | null;
  colonnes: number;
  clesEtrangeres: number;
  cardinalites: Record<string, number>;
  violations: number;
  /** Le texte `erDiagram` horodaté, rendu tel quel par la voie. */
  source: string;
  nomsTables: string[];
  modele: ModeleSchema;
  lectureSeule: true;
}

export class AtelierClientError extends Error {
  readonly code: string;
  readonly status: number;
  readonly correlationId?: string;

  constructor(code: string, message: string, status: number, correlationId?: string) {
    super(message);
    this.name = "AtelierClientError";
    this.code = code;
    this.status = status;
    this.correlationId = correlationId;
  }
}

const VOIE = "/api/atelier/reverse-schema";

function estObjet(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function champChaine(v: unknown, champ: string): string {
  if (typeof v !== "string") throw new AtelierClientError("invalid_response", `Champ « ${champ} » illisible.`, 200);
  return v;
}

function champNombre(v: unknown, champ: string): number {
  if (typeof v !== "number" || !Number.isFinite(v)) {
    throw new AtelierClientError("invalid_response", `Compteur « ${champ} » illisible.`, 200);
  }
  return v;
}

function champTableauxNom(v: unknown, champ: string): string[] {
  if (!Array.isArray(v) || !v.every((n) => typeof n === "string")) {
    throw new AtelierClientError("invalid_response", `Liste « ${champ} » illisible.`, 200);
  }
  return v as string[];
}

/** Le modèle est **re-décrit**, pas projeté depuis `unknown` : une entité sans attributs est une panne. */
function decrireModele(v: unknown): ModeleSchema {
  if (!estObjet(v)) throw new AtelierClientError("invalid_response", "Modèle de schéma absent.", 200);
  const nom = champChaine(v.nom, "modele.nom");
  if (!Array.isArray(v.entites) || !Array.isArray(v.relations)) {
    throw new AtelierClientError("invalid_response", "Modèle de schéma incomplet.", 200);
  }
  const entites = v.entites.map((e) => {
    if (!estObjet(e)) throw new AtelierClientError("invalid_response", "Entité illisible.", 200);
    if (!Array.isArray(e.attributs)) throw new AtelierClientError("invalid_response", "Attributs d'entité illisibles.", 200);
    return {
      nom: champChaine(e.nom, "entite.nom"),
      note: typeof e.note === "string" ? e.note : null,
      attributs: e.attributs.map((a) => {
        if (!estObjet(a)) throw new AtelierClientError("invalid_response", "Attribut illisible.", 200);
        return {
          nom: champChaine(a.nom, "attribut.nom"),
          type: champChaine(a.type, "attribut.type"),
          obligatoire: a.obligatoire === true,
          identifiant: a.identifiant === true,
          cle: estObjet(a.cle)
            ? { entite: champChaine(a.cle.entite, "cle.entite"), attribut: champChaine(a.cle.attribut, "cle.attribut") }
            : null,
          commentaire: typeof a.commentaire === "string" ? a.commentaire : null,
        };
      }),
    };
  });
  const relations = v.relations.map((r) => {
    if (!estObjet(r)) throw new AtelierClientError("invalid_response", "Relation illisible.", 200);
    const cardinalite = champChaine(r.cardinalite, "relation.cardinalite");
    if (!estCardinalite(cardinalite)) {
      throw new AtelierClientError("invalid_response", "Cardinalité inconnue dans la relecture.", 200);
    }
    return {
      de: champChaine(r.de, "relation.de"),
      vers: champChaine(r.vers, "relation.vers"),
      nom: champChaine(r.nom, "relation.nom"),
      cardinalite,
    };
  });
  return { nom, entites, relations };
}

async function call(path: string): Promise<Record<string, unknown>> {
  let res: Response;
  try {
    res = await fetch(path, { method: "GET", credentials: "same-origin" });
  } catch {
    throw new AtelierClientError("network", "Runtime injoignable.", 0);
  }

  let json: unknown = null;
  try {
    json = await res.json();
  } catch {
    json = null;
  }
  if (!estObjet(json)) {
    throw new AtelierClientError("invalid_response", "Réponse illisible du runtime.", res.status);
  }
  if (!res.ok || json.ok !== true || !estObjet(json.data)) {
    const erreur = estObjet(json.error) ? json.error : {};
    const code =
      typeof erreur.code === "string"
        ? erreur.code
        : res.status === 401
          ? "unauthorized"
          : res.status === 403
            ? "forbidden"
            : "internal";
    const message = typeof erreur.message === "string" ? erreur.message : `Requête refusée (${res.status}).`;
    const correlationId = typeof json.correlationId === "string" ? json.correlationId : undefined;
    throw new AtelierClientError(code, message, res.status, correlationId);
  }
  return json.data;
}

/**
 * Relit la **structure** de la base de l'atelier. `tables` = liste de noms, jamais un tenant ni une
 * valeur : la voie ne sert que des identifiants d'objets et refuse le reste avant d'interroger la base.
 */
export async function lireRelectureSchema(tables?: readonly string[]): Promise<RelectureSchema> {
  const propre = (tables ?? []).map((t) => t.trim()).filter((t) => t.length > 0);
  const qs = propre.length > 0 ? `?tables=${encodeURIComponent(propre.join(","))}` : "";
  const data = await call(`${VOIE}${qs}`);

  const cardinalites: Record<string, number> = {};
  if (estObjet(data.cardinalites)) {
    for (const [c, n] of Object.entries(data.cardinalites)) {
      if (typeof n === "number" && Number.isFinite(n)) cardinalites[c] = n;
    }
  }

  // La voie **se dit** en lecture seule ; une réponse qui ne le dirait pas n'est pas la voie attendue.
  if (data.lectureSeule !== true) {
    throw new AtelierClientError("invalid_response", "La relecture ne se dit pas en lecture seule.", 200);
  }

  return {
    horodatage: champChaine(data.horodatage, "horodatage"),
    tables: champNombre(data.tables, "tables"),
    demandees: typeof data.demandees === "number" ? data.demandees : null,
    colonnes: champNombre(data.colonnes, "colonnes"),
    clesEtrangeres: champNombre(data.clesEtrangeres, "clesEtrangeres"),
    cardinalites,
    violations: champNombre(data.violations, "violations"),
    source: champChaine(data.source, "source"),
    nomsTables: champTableauxNom(data.nomsTables, "nomsTables"),
    modele: decrireModele(data.modele),
    lectureSeule: true,
  };
}
