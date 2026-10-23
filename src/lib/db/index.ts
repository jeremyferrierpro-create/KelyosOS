import { neon, neonConfig } from "@neondatabase/serverless";
import { drizzle } from "drizzle-orm/neon-http";
import * as schema from "./schema";

// Cache global de connexion en développement
const globalForDb = globalThis as unknown as {
  conn: ReturnType<typeof neon> | undefined;
};

const databaseUrl = process.env.DATABASE_URL;

export function isDatabaseConfigured(): boolean {
  return Boolean(databaseUrl && databaseUrl.startsWith("postgres"));
}

export function getDb() {
  if (!isDatabaseConfigured()) {
    throw new Error(
      "DATABASE_URL n'est pas configuré. Veuillez renseigner votre chaîne de connexion Neon dans .env.local."
    );
  }

  const sql = globalForDb.conn ?? neon(databaseUrl!);
  if (process.env.NODE_ENV !== "production") {
    globalForDb.conn = sql;
  }

  return drizzle(sql, { schema });
}

// Export par défaut prêt à l'emploi si configuré
export const db = isDatabaseConfigured()
  ? drizzle(globalForDb.conn ?? neon(databaseUrl!), { schema })
  : (null as unknown as ReturnType<typeof drizzle<typeof schema>>);

export * from "./schema";
