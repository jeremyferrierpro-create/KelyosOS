import { neon } from '@neondatabase/serverless';
import { config } from 'dotenv';
config({ path: '.env.local' });
const sql = neon(process.env.DATABASE_URL);
const result = await sql.query('ALTER TABLE "kernel_orchestrated_missions" ADD COLUMN IF NOT EXISTS "executor_id" varchar(64)');
console.log('Migration OK:', result);
process.exit(0);
