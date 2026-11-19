import * as dotenv from "dotenv"; dotenv.config({ path: ".env.local" });
import { provisionRealUser, DEFAULT_REAL_USER_SCOPES } from "../src/lib/kernel/identities";
const BASE = "http://127.0.0.1:3777";
async function main() {
const stamp = Date.now().toString(36);
const email = `sk-${stamp}@kelyos.test`, pw = `pw-${stamp}-S!`;
await provisionRealUser({ email, password: pw, tenantSlug: `sk-${stamp}`, label: "sk", scopes: [...DEFAULT_REAL_USER_SCOPES, "runtime:read", "tool:execute"] });
const lr = await fetch(`${BASE}/api/auth/login`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email, password: pw }) });
const cookie = lr.headers.get("set-cookie")?.match(/kelyos_session=([^;]+)/)?.[1];
const api = async (p: string, o: RequestInit = {}) => { const r = await fetch(`${BASE}${p}`, { ...o, headers: { "content-type": "application/json", cookie: `kelyos_session=${cookie}` } }); return { s: r.status, b: await r.json().catch(() => null) }; };
const st = await api("/api/skills");
console.log("stats:", JSON.stringify(st.b?.data?.stats ?? st.b?.stats));
const s = await api("/api/skills?q=backend");
console.log("search backend:", s.s, (s.b?.data?.skills ?? s.b?.skills ?? []).slice(0,3).map((x:{id:string})=>x.id).join(", "));
const s2 = await api("/api/skills?q=OWASP");
console.log("search owasp:", (s2.b?.data?.skills ?? s2.b?.skills ?? []).slice(0,3).map((x:{id:string})=>x.id).join(", "));
const blocked = (s.b?.data?.skills ?? s.b?.skills ?? []).filter((x:{status:string})=>x.status!=="AVAILABLE");
console.log("blocked servis:", blocked.length);
const re = await api("/api/skills", { method: "POST" });
console.log("reindex:", JSON.stringify(re.b?.data?.reindex ?? re.b?.reindex));
process.exit(0);
}
main().catch((e)=>{console.error(e);process.exit(1)});
