/**
 * KelyOS — bridge WebSocket vocal (spec 060, T014).
 *
 *   node node_modules/tsx/dist/cli.mjs scripts/voice-bridge.ts
 *
 * Écoute ws://127.0.0.1:3778/voice?session=<id> (loopback uniquement),
 * valide la session auprès de Kelyos (GET /api/voice/session?id=), puis
 * relaie vers llama-server /v1/realtime. Voir src/lib/voice/bridge.ts.
 */
import { defaultBridgeConfig, startVoiceBridge } from "../src/lib/voice/bridge";

async function main() {
  const cfg = defaultBridgeConfig();
  const bridge = await startVoiceBridge(cfg);
  console.log(`[voice-bridge] en écoute sur 127.0.0.1:${bridge.port}/voice`);
  console.log(`[voice-bridge] amont ${cfg.upstreamUrl} · Kelyos ${cfg.kelyosUrl}`);

  const shutdown = async () => {
    console.log("\n[voice-bridge] arrêt…");
    await bridge.close();
    process.exit(0);
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

main().catch((err) => {
  console.error("[voice-bridge] échec du démarrage :", err);
  process.exit(1);
});
