import { neon } from "@neondatabase/serverless";
import { drizzle } from "drizzle-orm/neon-http";
import * as schema from "./schema";

// Cache global de connexion en développement
const globalForDb = globalThis as unknown as {
  conn: ReturnType<typeof neon> | undefined;
};

/**
 * Lit la chaîne Neon au moment de l'appel (et non à l'import du module),
 * afin que le launcher (`scripts/launch.ts`) qui charge .env.local après ses
 * imports puisse tout de même obtenir une connexion valide.
 */
function currentUrl(): string | undefined {
  return process.env.DATABASE_URL;
}

export function isDatabaseConfigured(): boolean {
  const url = currentUrl();
  return Boolean(url && url.startsWith("postgres"));
}

export function getDb() {
  const databaseUrl = currentUrl();
  if (!databaseUrl || !databaseUrl.startsWith("postgres")) {
    throw new Error(
      "DATABASE_URL n'est pas configuré. Veuillez renseigner votre chaîne de connexion Neon dans .env.local."
    );
  }

  const sql = globalForDb.conn ?? neon(databaseUrl);
  if (process.env.NODE_ENV !== "production") {
    globalForDb.conn = sql;
  }

  return drizzle(sql, { schema });
}

export * from "./schema";
