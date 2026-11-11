/**
 * Diagnostic Gmail — lecture seule, AUCUNE écriture.
 * Lit la boîte en base, rafraîchit un access token, puis interroge
 * `oauth2/v3/tokeninfo` : ce sont les scopes RÉELLEMENT accordés par Google,
 * pas ceux que la base croit. Le 403 `insufficient authentication scopes`
 * vient toujours d'un écart entre les deux.
 */
import { eq } from "drizzle-orm";
import { getDb } from "../src/lib/db/index.ts";
import { kernelMailAccounts } from "../src/lib/db/schema.ts";
import { decryptSecret } from "../src/lib/crypto/secrets.ts";
import { readGoogleClient } from "../src/lib/mail/oauth.ts";
import { refreshAccessToken, GMAIL_SCOPES } from "../src/lib/mail/gmail.ts";

const box = (process.argv[2] ?? "jeremy.ferrierpro@gmail.com").toLowerCase();

const db = getDb();
const rows = await db.select().from(kernelMailAccounts).where(eq(kernelMailAccounts.email, box));

if (rows.length === 0) {
  console.log(`AUCUNE boîte ${box} en base.`);
  process.exit(1);
}
const row = rows[0];
console.log("email :", row.email);
console.log("état  :", row.disabledAt ? "disabled" : row.lastAuthError ? `reauth_required (${String(row.lastAuthError).slice(0, 80)})` : "connected");
console.log("scopes STOCKÉS :", String(row.scopes ?? "").split(/\s+/).filter(Boolean));

let refresh;
try {
  refresh = await decryptSecret(row.refreshTokenEnc);
  console.log("déchiffrement refresh token : OK");
} catch (e) {
  console.log("déchiffrement refresh token : ÉCHEC", e instanceof Error ? e.message : e);
  process.exit(1);
}

const client = await readGoogleClient();
if (!client.ok) { console.log("client Google :", client.reason); process.exit(1); }
console.log("client Google : configuré");

const refreshed = await refreshAccessToken(
  { clientId: client.value.clientId, clientSecret: client.value.clientSecret, refreshToken: refresh },
  { fetchImpl: fetch },
);
if (!refreshed.ok) {
  console.log("refresh :", refreshed.code, refreshed.message);
  process.exit(1);
}
console.log("refresh access token : OK");

const info = await fetch(`https://oauth2.googleapis.com/tokeninfo?access_token=${encodeURIComponent(refreshed.value.accessToken)}`).then((r) => r.json());
const reels = String(info.scope ?? "").split(" ").filter(Boolean);
console.log("scopes RÉELS (tokeninfo) :", reels);
const manquants = [...GMAIL_SCOPES].filter((s) => !reels.includes(s));
console.log(manquants.length === 0 ? "VERDICT : grant COMPLET — le 403 ne vient pas des scopes." : `VERDICT : grant PARTIEL — manquent : ${manquants.join(", ")}`);
process.exit(0);
