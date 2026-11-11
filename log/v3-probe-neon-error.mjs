import { neon } from "@neondatabase/serverless";
import { config } from "dotenv";
config({ path: ".env.local" });
const sql = neon(process.env.DATABASE_URL);
console.log("DATABASE_URL longueur", process.env.DATABASE_URL.length);
try { await sql.query("SELECT 1/0"); } catch (e) {
  console.log("code:", e?.code, "| cause.code:", e?.cause?.code);
  console.log("message:", String(e?.message).slice(0, 220));
  console.log("keys:", Object.keys(e ?? {}), "cause keys:", Object.keys(e?.cause ?? {}));
}
