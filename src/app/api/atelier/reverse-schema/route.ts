/**
 * 030 T018 — `GET /api/atelier/reverse-schema` : la **seule** voie d'entrée de la relecture (`specs/030`, FR-014).
 *
 * Ce que la voie fait, en une phrase : elle contrôle la session, exige `project:read`, appelle le module de
 * lecture (`atelier/schema/reverse.ts`, borné par `withTimeout`), et rend une **projection assainie** de la
 * structure — noms de tables, compteurs, cardinalités déduites, texte `erDiagram`. Rien d'autre.
 *
 * Ce qu'elle ne fait pas, et c'est l'objet de la garde :
 *  - **aucune écriture possible** — le module n'exporte que `GET`, et `reverse.ts` n'exporte aucune fonction
 *    mutante (`reverse.test.ts` le vérifie par lecture du code) ;
 *  - **aucune donnée** — la requête ne touche que `information_schema` ; un tenant ne reçoit pas les lignes
 *    d'un autre, parce qu'aucune ligne n'est lue du tout ;
 *  - **aucune énumération** — un nom demandé qui n'existe pas n'est pas distingué d'un nom écarté par le
 *    plafond : la réponse rend l'**intersection**, jamais un « celui-là existe / celui-là n'existe pas » ;
 *  - **aucune fuite brute** — les erreurs internes sont réduites à un code du noyau et un libellé générique ;
 *    la chaîne de connexion, les messages du pilote et les valeurs d'environnement ne sortent pas.
 *
 * Limite écrite, pas maquillée : Kelyos porte ses tenants en colonne dans un **schéma partagé**
 * (`src/lib/db/schema.ts`), donc la **structure** lue n'est pas filtrable par tenant. La voie est fermée par
 * portée, et la limite est dite à l'écran.
 */
import { NextRequest } from "next/server";
import { baseContext, runGuarded } from "@/lib/kernel/http";
import { requireScope, resolveAuth } from "@/lib/kernel/auth";
import { defaultStore } from "@/lib/kernel/store";
import { sessionBearer } from "@/lib/kernel/cookies";
import { KernelError } from "@/lib/kernel/errors";
import { SCOPE } from "@/lib/kernel/types";
import { nomEstValide } from "@/lib/atelier/schema/model";
import {
  compteCardinalites,
  lireSchemaPublic,
  MAX_TABLES,
  sourceErDiagramDepuisBase,
  versModeleSchema,
  type SchemaLu,
} from "@/lib/atelier/schema/reverse";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const ctx = baseContext(req);
  return runGuarded(ctx, async (c) => {
    const auth = await resolveAuth(sessionBearer(req), defaultStore());
    requireScope(auth.principal, SCOPE.projectRead);
    c.auth = auth;

    const brut = req.nextUrl.searchParams.get("tables");
    let noms: string[] | undefined;
    if (brut !== null && brut.trim().length > 0) {
      noms = brut.split(",").map((n) => n.trim()).filter((n) => n.length > 0);
      if (noms.length > MAX_TABLES) {
        throw KernelError.invalidInput(`Trop de tables demandées pour une relecture (${MAX_TABLES} au plus).`);
      }
      // Le format est vérifié **avant** la base : un nom hors format est une requête invalide, pas une table absente.
      if (noms.some((n) => !nomEstValide(n))) {
        throw KernelError.invalidInput("Nom de table hors du format attendu.");
      }
    }

    let lu: SchemaLu;
    try {
      lu = await lireSchemaPublic(noms);
    } catch (err) {
      if (err instanceof KernelError) throw err;
      const message = err instanceof Error ? err.message : "";
      if (/DATABASE_URL/.test(message)) {
        throw KernelError.unavailable("La relecture du schéma n'est pas configurée sur cette instance.");
      }
      if (/TROP_DE_TABLES/.test(message)) {
        throw KernelError.invalidInput("Trop d'objets en base pour une relecture en une fois : nommez les tables.");
      }
      throw KernelError.unavailable("La relecture du schéma a échoué.");
    }

    const horodatage = new Date().toISOString();
    const modele = versModeleSchema(lu);
    const { source, tables, violations } = sourceErDiagramDepuisBase(lu, horodatage, noms);

    return {
      horodatage,
      tables,
      demandees: noms ? noms.length : null,
      colonnes: lu.colonnes.length,
      clesEtrangeres: lu.clesEtrangeres.length,
      cardinalites: compteCardinalites(modele.relations),
      violations,
      source,
      nomsTables: lu.tables,
      // T021 — l'onglet schéma de l'écran projette MCD, MLD, DDL et drizzle depuis le **modèle**, pas
      // depuis le texte. Ce n'est toujours que de la **structure** (noms, types, clefs, cardinalités) :
      // aucune valeur de ligne n'est lue, et `route.test.ts` le vérifie en nommant le contenu rendu.
      modele,
      lectureSeule: true,
    };
  });
}
