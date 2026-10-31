// Sonde de dé-risquage : vérifie que le compte réel créé se connecte par la vraie route.
// Usage : node scripts/probe-login-p062.mjs
const BASE = process.env.PROBE_BASE_URL ?? "http://127.0.0.1:3777";
const EMAIL = "test@kelyos.io";
const PASSWORD = "KelyosTest3110!";

async function main() {
  const res = await fetch(`${BASE}/api/auth/login`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      origin: BASE,
      "sec-fetch-site": "same-origin",
    },
    body: JSON.stringify({ email: EMAIL, password: PASSWORD }),
  });
  const setCookie = res.headers.get("set-cookie") ?? "";
  const hasSession = /kelyos_session=/.test(setCookie);
  let bodyText = "";
  try {
    bodyText = await res.text();
  } catch {
    /* ignore */
  }
  console.log(`login status = ${res.status}`);
  console.log(`session cookie présent = ${hasSession}`);
  console.log(`corps = ${bodyText.slice(0, 200)}`);
  process.exitCode = res.ok && hasSession ? 0 : 1;
}

main().catch((e) => {
  console.error("probe échouée:", e);
  process.exitCode = 1;
});
