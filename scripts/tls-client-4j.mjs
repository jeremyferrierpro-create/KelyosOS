/**
 * KELYOS — Phase 4J · ephemeral real-TLS client (validation ON).
 *
 * Uses Node's own TLS stack (not Windows Schannel) to perform GENUINE certificate
 * verification against the pre-existing mkcert root CA. Two requests:
 *   1) ca = rootCA  -> must succeed (real chain verification) and emit a Secure cookie.
 *   2) rejectUnauthorized default, system CAs only -> must FAIL verification,
 *      proving validation is NOT disabled.
 * Never logs the raw cookie value (masked).
 */
import fs from "node:fs";
import https from "node:https";

const ca = fs.readFileSync(process.env.KELYOS_CA);
const post = (opts) =>
  new Promise((resolve, reject) => {
    const req = https.request({ method: "POST", path: "/api/session", host: "localhost", port: 3443, ...opts }, (res) => {
      let b = "";
      res.on("data", (d) => (b += d));
      res.on("end", () => resolve({ res, body: b, socket: req.socket }));
    });
    req.on("error", reject);
    req.end();
  });

// 1) VALIDATED connection.
const ok = await post({ ca, servername: "localhost" });
const sc = (ok.res.headers["set-cookie"] || []).join(" | ");
const masked = sc.replace(/(kelyos_session=)[0-9a-f]+/i, "$1<REDACTED>");
const peer = ok.socket.getPeerCertificate();
console.log("CASE-1 (ca=rootCA, validation ON):");
console.log("  statusCode        :", ok.res.statusCode);
console.log("  tlsProtocol       :", ok.socket.getProtocol());
console.log("  cipher            :", ok.socket.getCipher?.().name);
console.log("  authorized        :", ok.socket.authorized);
console.log("  peer subject      :", JSON.stringify(peer.subject));
console.log("  peer issuer       :", JSON.stringify(peer.issuer));
console.log("  set-cookie(masked):", masked || "(none)");

// 2) NEGATIVE control — no custom CA, rely on system store (mkcert root is NOT trusted) => must reject.
try {
  const bad = await post({ servername: "localhost" });
  console.log("CASE-2 (system CAs, no --cacert): UNEXPECTED SUCCESS", bad.res.statusCode);
} catch (e) {
  console.log("CASE-2 (system CAs, validation ON) -> REJECTED as expected:", e.code);
}
