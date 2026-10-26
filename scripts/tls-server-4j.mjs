/**
 * KELYOS — Phase 4J · temporary TLS proof server (NOT production code).
 *
 * Serves the REAL Next.js app (including the real `/api/session` route) over a
 * genuine HTTPS socket using Next's documented custom-server API (next@16):
 *   import next from 'next'; app = next({ dev }); app.getRequestHandler()
 * TLS is terminated DIRECTLY by the app (scenario B), via `https.createServer`
 * fed a CA-signed localhost leaf issued by the ALREADY-PRESENT mkcert CA. No
 * reverse proxy, no `--experimental-https`, no `mkcert -install`, no system
 * trust-store change. Validation is kept ON client-side (--cacert).
 *
 * Ephemeral: exists only for this campaign; deleted afterward. Key/cert paths come
 * from env; their contents are NEVER logged.
 */
import fs from "node:fs";
import https from "node:https";
import next from "next";

const port = parseInt(process.env.TLS_PORT || "3443", 10);
const dev = process.env.NODE_ENV !== "production"; // dev => demo path allowed when flagged
const app = next({ dev, hostname: "localhost", port });
const handle = app.getRequestHandler();

const key = fs.readFileSync(process.env.TLS_KEY);
const cert = fs.readFileSync(process.env.TLS_CERT);

app.prepare().then(() => {
  const server = https.createServer({ key, cert }, (req, res) => handle(req, res));
  server.listen(port, "127.0.0.1", () => {
    // Log only the mode + a marker; never key/cert material.
    console.log(`TLS_SERVER_READY https://localhost:${port} dev=${dev} cookieSecure=${process.env.KELYOS_COOKIE_SECURE || "off"}`);
  });
});
