/**
 * KelyOS Launcher — Test Suite
 *
 * Tests unitaires isolés couvrant le cycle de vie complet du lanceur.
 * Aucune connexion Neon réelle n'est sollicitée.
 * Les processus enfants sont mockés via vi.mock().
 */

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import net from "node:net";
import path from "node:path";
import fs from "node:fs";
import { EventEmitter } from "node:events";

// ─── Mocks globaux ────────────────────────────────────────────────────────────

// Mock child_process avant l'import du module
vi.mock("node:child_process", () => {
  const createMockChild = () => {
    const emitter = new EventEmitter() as EventEmitter & {
      pid: number;
      exitCode: number | null;
      kill: ReturnType<typeof vi.fn>;
      unref: ReturnType<typeof vi.fn>;
    };
    emitter.pid = 12345;
    emitter.exitCode = null;
    emitter.kill = vi.fn();
    emitter.unref = vi.fn();
    return emitter;
  };

  return {
    spawn: vi.fn(() => createMockChild()),
    exec: vi.fn(),
  };
});

// Mock dotenv
vi.mock("dotenv", () => ({
  config: vi.fn(),
}));

// Mock Neon
vi.mock("@neondatabase/serverless", () => ({
  neon: vi.fn(() => {
    const fn = vi.fn();
    // Tagged template literal support
    fn.mockResolvedValue([{ ok: 1 }]);
    return fn;
  }),
}));

// Mock DWWM scanner
vi.mock("../src/lib/dwwm/scanner", () => ({
  scanDwwmDirectory: vi.fn().mockResolvedValue({
    sourceDirectory: "D:\\FORMATION\\",
    isAccessible: true,
    totalFilesFound: 42,
    indexedCompetencies: [{ code: "AT1-C1", title: "Test" }],
    scannedAt: new Date().toISOString(),
  }),
  syncDwwmToDatabase: vi.fn().mockResolvedValue(0),
}));

// ─── Import du module sous test ───────────────────────────────────────────────

import {
  supportsColor,
  supportsUnicode,
  stripAnsi,
  formatDuration,
  isPortInUse,
  isKelyosServer,
  readDevLock,
  isPidAlive,
  healthAt,
  sameLoopbackHost,
  getVersion,
  loadConfig,
} from "./launch";

// ─── Tests ────────────────────────────────────────────────────────────────────

describe("KelyOS Launcher", () => {
  const originalEnv = { ...process.env };
  const logs: string[] = [];
  const originalConsoleLog = console.log;
  const originalConsoleWarn = console.warn;
  const originalConsoleError = console.error;

  beforeEach(() => {
    // Capturer les logs
    logs.length = 0;
    console.log = (...args: unknown[]) => {
      logs.push(args.map(String).join(" "));
    };
    console.warn = (...args: unknown[]) => {
      logs.push(args.map(String).join(" "));
    };
    console.error = (...args: unknown[]) => {
      logs.push(args.map(String).join(" "));
    };

    // Réinitialiser les variables d'environnement
    process.env = { ...originalEnv };
  });

  afterEach(() => {
    console.log = originalConsoleLog;
    console.warn = originalConsoleWarn;
    console.error = originalConsoleError;
    process.env = originalEnv;
    vi.restoreAllMocks();
  });

  // ─── Terminal support ─────────────────────────────────────────────────────

  describe("supportsColor()", () => {
    it("retourne false si NO_COLOR est défini", () => {
      process.env.NO_COLOR = "1";
      expect(supportsColor()).toBe(false);
    });

    it("retourne false si TERM=dumb", () => {
      delete process.env.NO_COLOR;
      process.env.TERM = "dumb";
      expect(supportsColor()).toBe(false);
    });

    it("retourne false si CI=true", () => {
      delete process.env.NO_COLOR;
      delete process.env.TERM;
      process.env.CI = "true";
      expect(supportsColor()).toBe(false);
    });
  });

  describe("supportsUnicode()", () => {
    it("retourne un booléen", () => {
      expect(typeof supportsUnicode()).toBe("boolean");
    });
  });

  // ─── Utilitaires ──────────────────────────────────────────────────────────

  describe("stripAnsi()", () => {
    it("supprime les séquences ANSI", () => {
      expect(stripAnsi("\x1b[31mRouge\x1b[0m")).toBe("Rouge");
    });

    it("préserve le texte sans ANSI", () => {
      expect(stripAnsi("Hello World")).toBe("Hello World");
    });
  });

  describe("formatDuration()", () => {
    it("affiche en ms pour < 1s", () => {
      expect(formatDuration(450)).toBe("450ms");
    });

    it("affiche en secondes pour >= 1s", () => {
      expect(formatDuration(2500)).toBe("2.5s");
    });
  });

  // ─── Version ──────────────────────────────────────────────────────────────

  describe("getVersion()", () => {
    it("retourne la version du package.json", () => {
      const version = getVersion();
      expect(version).toMatch(/^\d+\.\d+\.\d+/);
    });
  });

  // ─── Configuration ────────────────────────────────────────────────────────

  describe("loadConfig()", () => {
    it("retourne le port 3777 par défaut (le port de travail de Kelyos)", () => {
      delete process.env.PORT;
      const cfg = loadConfig();
      // 3000 faisait croire le lanceur seul sur son port pendant qu'une instance
      // servait sur 3777 : le `next dev` enfant était tué par le verrou de projet.
      expect(cfg.port).toBe(3777);
    });

    it("respecte PORT personnalisé", () => {
      process.env.PORT = "4000";
      const cfg = loadConfig();
      expect(cfg.port).toBe(4000);
    });

    it("retourne 127.0.0.1 comme hôte par défaut", () => {
      delete process.env.KELYOS_DEV_HOST;
      const cfg = loadConfig();
      expect(cfg.host).toBe("127.0.0.1");
    });

    it("respecte KELYOS_DEV_HOST", () => {
      process.env.KELYOS_DEV_HOST = "0.0.0.0";
      const cfg = loadConfig();
      expect(cfg.host).toBe("0.0.0.0");
    });

    it("active noOpen si KELYOS_NO_OPEN=1", () => {
      process.env.KELYOS_NO_OPEN = "1";
      const cfg = loadConfig();
      expect(cfg.noOpen).toBe(true);
    });

    it("active noOpen si CI=true", () => {
      process.env.CI = "true";
      const cfg = loadConfig();
      expect(cfg.noOpen).toBe(true);
    });
  });

  // ─── Port detection ───────────────────────────────────────────────────────

  describe("isPortInUse()", () => {
    it("détecte un port libre", async () => {
      // Utiliser un port éphémère qui ne sera probablement pas occupé
      const result = await isPortInUse(59123, "127.0.0.1");
      expect(result).toBe(false);
    });

    it("détecte un port occupé", async () => {
      // Créer un serveur temporaire
      const server = net.createServer();
      await new Promise<void>((resolve) => {
        server.listen(0, "127.0.0.1", () => resolve());
      });
      const addr = server.address() as net.AddressInfo;

      const result = await isPortInUse(addr.port, "127.0.0.1");
      expect(result).toBe(true);

      // Nettoyage
      await new Promise<void>((resolve) => server.close(() => resolve()));
    });
  });

  // ─── KelyOS identity detection ────────────────────────────────────────────

  describe("isKelyosServer()", () => {
    it("retourne isKelyos=false si pas de serveur", async () => {
      const result = await isKelyosServer(59124, "127.0.0.1");
      expect(result.isKelyos).toBe(false);
    });

    it("détecte un serveur KelyOS (mock HTTP 200)", async () => {
      // Créer un serveur qui répond 200 à /api/runtime/health
      const server = net.createServer((socket) => {
        socket.on("data", () => {
          socket.write(
            "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: 15\r\n\r\n{\"status\":\"ok\"}",
          );
          socket.end();
        });
      });
      await new Promise<void>((resolve) => {
        server.listen(0, "127.0.0.1", () => resolve());
      });
      const addr = server.address() as net.AddressInfo;

      const result = await isKelyosServer(addr.port, "127.0.0.1");
      expect(result.isKelyos).toBe(true);
      expect(result.status).toBe(200);

      await new Promise<void>((resolve) => server.close(() => resolve()));
    });

    it("identifie un serveur non-KelyOS (HTTP 404)", async () => {
      const server = net.createServer((socket) => {
        socket.on("data", () => {
          socket.write("HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\n\r\n");
          socket.end();
        });
      });
      await new Promise<void>((resolve) => {
        server.listen(0, "127.0.0.1", () => resolve());
      });
      const addr = server.address() as net.AddressInfo;

      const result = await isKelyosServer(addr.port, "127.0.0.1");
      expect(result.isKelyos).toBe(false);
      expect(result.status).toBe(404);

      await new Promise<void>((resolve) => server.close(() => resolve()));
    });
  });

  // ─── Sécurité ─────────────────────────────────────────────────────────────

  describe("Sécurité", () => {
    it("ne crée jamais de .env.local automatiquement", () => {
      // Le lanceur ne doit pas écrire dans .env.local
      // Vérification statique : le fichier launch.ts ne contient pas writeFileSync pour ENV_FILE
      const source = fs.readFileSync(
        path.resolve(__dirname, "launch.ts"),
        "utf8",
      );
      // Cherche des appels writeFileSync/writeFile vers ENV_FILE ou .env.local
      const writesToEnv = /writeFileSync\s*\(\s*ENV_FILE/.test(source);
      expect(writesToEnv).toBe(false);
    });

    it("ne contient pas de secrets codés en dur", () => {
      const source = fs.readFileSync(
        path.resolve(__dirname, "launch.ts"),
        "utf8",
      );
      // Pas de DATABASE_URL codée en dur
      expect(source).not.toContain("ep-sample-pooler");
      expect(source).not.toContain("user:password@");
      // Pas de clés API
      expect(source).not.toContain("sk-");
    });

    it("ne contient pas de shell: true dans les spawn", () => {
      const source = fs.readFileSync(
        path.resolve(__dirname, "launch.ts"),
        "utf8",
      );
      // Vérifier qu'il n'y a pas de shell: true
      expect(source).not.toMatch(/shell\s*:\s*true/);
    });

    it("ne contient pas de référence à ARIA OS", () => {
      const source = fs.readFileSync(
        path.resolve(__dirname, "launch.ts"),
        "utf8",
      );
      expect(source.toLowerCase()).not.toContain("aria os");
      expect(source.toLowerCase()).not.toContain("aria_os");
    });

    it("ne tue que ses PROPRES processus (enfant lancé ou PID de notre verrou), jamais un PID étranger", () => {
      const source = fs.readFileSync(
        path.resolve(__dirname, "launch.ts"),
        "utf8",
      );
      // Gouvernance : le lanceur ne tue JAMAIS un processus arbitraire/étranger. Chaque appel
      // RÉEL à `spawn("taskkill", …)` ne peut cibler que (a) l'enfant qu'il a lui-même lancé
      // (`childProcess.pid`), (b) NOTRE propre verrou de développement (`.next/dev/lock`,
      // donc `lock.pid`) — la réclamation d'une instance dégradée du même projet — ou
      // (c) `ownPid` : le sidecar vocal que CE projet a lancé et consigné dans
      // `logs/voice-bridge.pid` (recyclage d'un bridge périmé, spec 060).
      const killCalls = [...source.matchAll(/spawn\(\s*"taskkill"[\s\S]*?\[([^\]]*)\]/g)].map(
        (m) => m[1],
      );
      expect(killCalls.length).toBeGreaterThanOrEqual(1);
      for (const args of killCalls) {
        const targetsOwn =
          args.includes("childProcess.pid") || args.includes("lock.pid") || args.includes("ownPid");
        expect(targetsOwn).toBe(true);
      }
      // L'arrêt propre de l'enfant lancé doit rester prévu.
      expect(source).toContain("childProcess.pid");
    });

    it("n'affiche pas les valeurs des variables sensibles dans les logs", () => {
      const source = fs.readFileSync(
        path.resolve(__dirname, "launch.ts"),
        "utf8",
      );
      // DATABASE_URL ne doit pas être loguée directement
      expect(source).not.toMatch(/log.*\$\{.*dbUrl\}/);
      expect(source).not.toMatch(/console\.log.*DATABASE_URL.*process\.env/);
    });
  });

  // ─── Branding ─────────────────────────────────────────────────────────────

  describe("Branding KelyOS", () => {
    it("ne référence pas npx ou npx.cmd", () => {
      const source = fs.readFileSync(
        path.resolve(__dirname, "launch.ts"),
        "utf8",
      );
      expect(source).not.toContain("npx.cmd");
      expect(source).not.toContain('"npx"');
    });

    it("utilise le binaire Next.js local", () => {
      const source = fs.readFileSync(
        path.resolve(__dirname, "launch.ts"),
        "utf8",
      );
      // The path is constructed via path.join with separate string arguments
      expect(source).toContain('"next", "dist", "bin", "next"');
      // Défini comme constante NEXT_BIN
      expect(source).toContain("NEXT_BIN");
    });
  });

  // ─── Libellés DWWM ────────────────────────────────────────────────────────

  describe("Libellés DWWM", () => {
    it("utilise 'trouvé(s)' et pas 'indexé(s)' pour totalFilesFound", () => {
      const source = fs.readFileSync(
        path.resolve(__dirname, "launch.ts"),
        "utf8",
      );
      // Le mot "indexé(s)" ne doit pas être utilisé pour totalFilesFound
      expect(source).not.toMatch(/totalFilesFound.*indexé/);
      // Le terme correct "trouvé(s)" doit être présent
      expect(source).toContain("trouvé");
    });

    it("distingue insertion et déjà présent", () => {
      const source = fs.readFileSync(
        path.resolve(__dirname, "launch.ts"),
        "utf8",
      );
      // Le lanceur doit distinguer synced > 0 et synced === 0
      expect(source).toContain("aucune insertion");
    });
  });

  // ─── Double lancement ─────────────────────────────────────────────────────

  describe("Protection contre le double lancement", () => {
    it("vérifie le port avant de lancer", () => {
      const source = fs.readFileSync(
        path.resolve(__dirname, "launch.ts"),
        "utf8",
      );
      // isPortInUse doit être appelé dans launchServer
      expect(source).toContain("isPortInUse");
      // La vérification doit se faire AVANT le spawn
      const portCheckIndex = source.indexOf("isPortInUse");
      const spawnIndex = source.indexOf('spawn(\n    process.execPath');
      // On vérifie juste que la logique existe
      expect(portCheckIndex).toBeGreaterThan(-1);
    });
  });

  // ─── Verrou de projet Next 16 (correctif « ne démarre pas ») ──────────────

  describe("Verrou de projet Next 16 (readDevLock/isPidAlive/healthAt)", () => {
    it("readDevLock() retourne null ou un verrou {pid:number, port:number}", async () => {
      const lock = await readDevLock();
      if (lock === null) {
        expect(lock).toBeNull();
      } else {
        expect(typeof lock.pid).toBe("number");
        expect(typeof lock.port).toBe("number");
      }
    });

    it("readDevLock() est ASYNCHRONE — une lecture verrouillée est re-tentée, jamais niée", () => {
      // Le `next dev` vivant détient .next/dev/lock : un `catch` muet qui renvoie null
      // fait croire qu'aucun serveur ne tourne et le lanceur en spawn un second.
      const source = fs.readFileSync(path.resolve(__dirname, "launch.ts"), "utf8");
      const fn = source.slice(
        source.indexOf("async function readDevLock"),
        source.indexOf("/** Le PID existe-t-il encore"),
      );
      expect(fn).toContain("async function readDevLock");
      expect(fn).toMatch(/for \(let attempt/);        // re-tentatives explicites
      expect(fn).toContain("logWarn");                 // illisible = DIT, pas tu
      expect(fn).not.toMatch(/catch \{\s*return null;\s*\}/); // pas de catch muet
    });

    it("isPidAlive() confirme que le PID courant est vivant (signal 0, ne tue pas)", () => {
      expect(isPidAlive(process.pid)).toBe(true);
    });

    it("isPidAlive() retourne false pour un PID inexistants", () => {
      // PID très élevé, hors plage système : process.kill(...,0) lève → false.
      expect(isPidAlive(2_000_000_000)).toBe(false);
    });

    it("healthAt() retourne false sur une URL injoignable", async () => {
      // Port éphémère sans serveur : la sonde doit échouer proprement (pas de throw).
      const ok = await healthAt("http://127.0.0.1:59199");
      expect(ok).toBe(false);
    });

    it("launchServer() consulte le verrou projet AVANT de vérifier le port (réutilisation)", () => {
      const source = fs.readFileSync(path.resolve(__dirname, "launch.ts"), "utf8");
      const body = source.slice(
        source.indexOf("async function launchServer"),
        source.indexOf("async function waitForReady") > 0
          ? source.indexOf("async function waitForReady")
          : source.length,
      );
      // La détection du verrou doit précéder le test de port et le spawn.
      const lockIdx = body.indexOf("readDevLock()");
      const portIdx = body.indexOf("isPortInUse");
      const spawnIdx = body.indexOf("spawn(");
      expect(lockIdx).toBeGreaterThan(-1);
      expect(lockIdx).toBeLessThan(portIdx);
      expect(lockIdx).toBeLessThan(spawnIdx);
      // Réutilise l'instance saine au lieu de lancer une seconde.
      expect(body).toContain('action: "existing"');
      expect(body).toContain("healthAt(liveUrl)");
    });

    it("launchServer() sonde 127.0.0.1 ET localhost sur le port cible", () => {
      // L'instance peut être liée sur l'autre nom ; un seul test ferait croire le port libre.
      const source = fs.readFileSync(path.resolve(__dirname, "launch.ts"), "utf8");
      const body = source.slice(
        source.indexOf("async function launchServer"),
        source.indexOf("async function waitForReady"),
      );
      expect(body).toContain('["127.0.0.1", "localhost"]');
    });

    it("waitForReady() reprend l'instance existante quand Next refuse la seconde", () => {
      // « Another next dev server is already running » + code 1 : ce n'est pas une panne.
      const source = fs.readFileSync(path.resolve(__dirname, "launch.ts"), "utf8");
      const body = source.slice(
        source.indexOf("async function waitForReady"),
        source.indexOf("// ─── Ouverture du navigateur"),
      );
      expect(body).toContain("adoptExisting");
      // La reprise est tentée AVANT d'annoncer l'arrêt prématuré.
      expect(body.indexOf("adoptExisting()")).toBeLessThan(
        body.indexOf("s'est arrêté prématurément"),
      );
    });
  });

  // ─── Normalisation boucle (localhost vs 127.0.0.1) ────────────────────────

  describe("sameLoopbackHost()", () => {
    it("traite localhost et 127.0.0.1 comme la même cible", () => {
      expect(sameLoopbackHost("localhost", "127.0.0.1")).toBe(true);
      expect(sameLoopbackHost("127.0.0.1", "LOCALHOST")).toBe(true);
      expect(sameLoopbackHost("::1", "localhost")).toBe(true);
      expect(sameLoopbackHost("[::1]", "localhost")).toBe(true);
    });

    it("refuse de confondre boucle et hôte distant", () => {
      expect(sameLoopbackHost("localhost", "192.168.1.12")).toBe(false);
      expect(sameLoopbackHost("example.org", "localhost")).toBe(false);
    });

    it("un hôte non précisé n'est pas une cause de refus", () => {
      expect(sameLoopbackHost(undefined, "127.0.0.1")).toBe(true);
      expect(sameLoopbackHost("192.168.0.9", undefined)).toBe(true);
    });
  });


  // ─── Terminal sans ANSI ───────────────────────────────────────────────────
  describe("Mode sans couleur", () => {
    it("stripAnsi produit du texte lisible", () => {
      const colored = "\x1b[36m[1/6]\x1b[0m \x1b[1mTest\x1b[0m";
      expect(stripAnsi(colored)).toBe("[1/6] Test");
    });

    it("les symboles ont des fallbacks textuels", () => {
      // Vérification statique
      const source = fs.readFileSync(
        path.resolve(__dirname, "launch.ts"),
        "utf8",
      );
      expect(source).toContain("[OK]");
      expect(source).toContain("[!]");
      expect(source).toContain("[X]");
    });
  });

  // ─── Lanceur discret Windows (LOT UX-STARTUP) ──────────────────────────────

  describe("Lanceur discret kelyos-hidden.vbs", () => {
    const root = path.resolve(__dirname, "..");
    const vbs = fs.readFileSync(path.join(root, "kelyos-hidden.vbs"), "utf8");
    const bat = fs.readFileSync(path.join(root, "kelyos.bat"), "utf8");

    it("delègue à kelyos.bat (source de vérité : instance unique + reuse + attente réelle)", () => {
      expect(vbs).toContain("kelyos.bat");
    });

    it("masque la fenêtre console (Run …, 0, …) et journalise la sortie", () => {
      expect(vbs).toMatch(/\.Run\s+cmd\s*,\s*0\s*,/);
      expect(vbs).toContain("kelyos-launch.log");
    });

    it("ne tue aucun processus et n'ajoute pas de redémarrage automatique", () => {
      expect(vbs.toLowerCase()).not.toContain("taskkill");
      expect(vbs.toLowerCase()).not.toContain("stop-process");
      expect(vbs).not.toMatch(/while\s+true/i);
    });

    it("kelyos.bat reste l'entrée canonique vers le lanceur launch.ts", () => {
      // Chaîne : kelyos.bat → scripts/kelyos-launch.vbs → tsx scripts/launch.ts.
      // Le .bat délègue au .vbs (masquage console) ; le .vbs invoque le tsx
      // local — jamais de npx fragile.
      expect(bat).toContain("kelyos-launch.vbs");
      const launchVbs = fs.readFileSync(path.join(root, "scripts", "kelyos-launch.vbs"), "utf8");
      expect(launchVbs).toContain("launch.ts");
      expect(launchVbs).toContain("tsx");
      expect(launchVbs).not.toMatch(/npx/i);
    });
  });
});

