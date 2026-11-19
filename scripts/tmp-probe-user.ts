import * as dotenv from "dotenv"; dotenv.config({ path: ".env.local" });
import { provisionRealUser } from "../src/lib/kernel/identities";
const stamp = Date.now().toString(36);
const email = `probe-${stamp}@kelyos.test`;
provisionRealUser({
  email, password: "probe-pass-123!",
  tenantSlug: `probe-${stamp}`, label: "probe",
  scopes: ["voice:read","voice:write","mission:write","mission:read","tool:execute","project:read","project:write","aidf:read","aidf:write","os:execute","memory:read","memory:write"],
}).then(() => console.log("PROBE_EMAIL=" + email)).catch((e: any) => { console.error("ERR", e.message); process.exit(1); });
