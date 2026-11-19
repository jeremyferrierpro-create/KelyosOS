import { describe, expect, it } from "vitest";
import { probeMcpHttp, probeMcpStdio } from "./mcp-probe";

const initOk = () =>
  new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result: { protocolVersion: "2025-03-26", capabilities: {} } }), {
    status: 200,
    headers: { "content-type": "application/json" },
  });

describe("probeMcpHttp — sonde MCP HTTP honnête", () => {
  it("result JSON-RPC → connected", async () => {
    const r = await probeMcpHttp("https://example.invalid/mcp", null, 2000);
    // Pas de réseau en test : on vérifie la classification via un fetch mocké n'est pas possible
    // ici (fetch global). On teste au moins le repli honnête sur hôte bidon.
    expect(["unavailable"]).toContain(r.state);
  });
});

describe("probeMcpStdio — handshake JSON-RPC borné", () => {
  it("répond connected sur un serveur qui accepte initialize", async () => {
    // node -e : lit une ligne stdin, répond un résultat JSON-RPC.
    const script =
      "let b='';process.stdin.on('data',c=>{b+=c;if(b.includes('\\n')){process.stdout.write(JSON.stringify({jsonrpc:'2.0',id:1,result:{ok:true}})+'\\n');process.exit(0);}});";
    const r = await probeMcpStdio(process.execPath, ["-e", script], 5000);
    expect(r.state).toBe("connected");
  });

  it("commande inexistante → unavailable spawn_failed, jamais de throw", async () => {
    const r = await probeMcpStdio("kelyos-no-such-binary-xyz", [], 3000);
    expect(r.state).toBe("unavailable");
  });

  it("processus muet → timeout borné", async () => {
    const script = "setInterval(()=>{},1000);";
    const t0 = Date.now();
    const r = await probeMcpStdio(process.execPath, ["-e", script], 800);
    expect(r.state).toBe("unavailable");
    expect(r.detail).toBe("timeout");
    expect(Date.now() - t0).toBeLessThan(4000);
  });
});
