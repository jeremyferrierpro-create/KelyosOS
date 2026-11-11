/**
 * KelyOS — Lanceur de développement premium
 *
 * Responsabilités :
 * 1. Afficher une bannière d'identité KELYOS
 * 2. Valider l'environnement d'exécution (Node.js, dépendances)
 * 3. Vérifier la configuration (.env.local)
 * 4. Tester la connexion Neon et appliquer les migrations Drizzle
 * 5. Scanner et synchroniser le référentiel DWWM
 * 6. Détecter un serveur existant sur le port cible
 * 7. Lancer Next.js en processus enfant (sans shell) avec gestion propre du cycle de vie
 * 8. Vérifier la disponibilité effective avant d'annoncer le succès
 *
 * Contraintes :
 * - Aucune dépendance lourde ajoutée (utilise uniquement Node.js natif + deps déjà présentes)
 * - Respecte NO_COLOR, TERM=dumb, CI
 * - Ne crée jamais de .env.local fictif
 * - Ne tue JAMAIS un processus étranger ; peut en revanche réclamer l'instance DÉGRADÉE de
 *   CE projet (le PID consigné dans son propre verrou `.next/dev/lock`) pour repartir sur un
 *   serveur sain. Une instance HTTP-200 au socket HMR mort est un piège à écran noir.
 * - Ne lance qu'un seul processus Next.js
 * - Gère SIGINT/SIGTERM proprement sur Windows
 */

import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import net from "node:net";
import * as dotenv from "dotenv";
import { neon } from "@neondatabase/serverless";
import { scanDwwmDirectory, syncDwwmToDatabase } from "../src/lib/dwwm/scanner";

// ─── Résolution des chemins ───────────────────────────────────────────────────

const ROOT_DIR = path.resolve(__dirname, "..");
const ENV_FILE = path.join(ROOT_DIR, ".env.local");
const ENV_EXAMPLE = path.join(ROOT_DIR, ".env.example");
const NEXT_BIN = path.join(ROOT_DIR, "node_modules", "next", "dist", "bin", "next");
const PKG_PATH = path.join(ROOT_DIR, "package.json");
// Next.js 16 écrit un verrou de projet unique (un seul `next dev` par répertoire).
// Il contient le PID/port/URL de l'instance réellement en cours — source d'autorité
// pour détecter un serveur KelyOS déjà actif, y compris sur un port non standard.
const DEV_LOCK = path.join(ROOT_DIR, ".next", "dev", "lock");

// ─── Configuration ────────────────────────────────────────────────────────────

function loadConfig() {
  // Charger .env.local si présent (avant de lire les variables)
  if (fs.existsSync(ENV_FILE)) {
    dotenv.config({ path: ENV_FILE });
  }

  // 3777 et non 3000 : le port de travail de Kelyos est 3777. Viser 3000 faisait
  // croire au lanceur que « son » port était libre pendant qu'une instance servait
  // déjà ailleurs — le `next dev` enfant était alors tué par le verrou de projet.
  const port = parseInt(String(process.env.PORT || "3777"), 10);
  const host = process.env.KELYOS_DEV_HOST || "127.0.0.1";
  const noOpen = process.env.KELYOS_NO_OPEN === "1" || process.env.CI === "true";

  return { port, host, noOpen };
}

// ─── Détection du support terminal ────────────────────────────────────────────

function supportsColor(): boolean {
  if (process.env.NO_COLOR !== undefined) return false;
  if (process.env.TERM === "dumb") return false;
  if (process.env.CI === "true") return false;
  if (!process.stdout.isTTY) return false;
  return true;
}

function supportsUnicode(): boolean {
  if (process.platform === "win32") {
    // Windows Terminal and modern ConPTY support Unicode
    return !!process.env.WT_SESSION || !!process.env.TERM_PROGRAM;
  }
  return true;
}

// ─── Système de rendu terminal ────────────────────────────────────────────────

const useColor = supportsColor();
const useUnicode = supportsUnicode();

const C = {
  reset: useColor ? "\x1b[0m" : "",
  bold: useColor ? "\x1b[1m" : "",
  dim: useColor ? "\x1b[2m" : "",
  cyan: useColor ? "\x1b[36m" : "",
  green: useColor ? "\x1b[32m" : "",
  yellow: useColor ? "\x1b[33m" : "",
  magenta: useColor ? "\x1b[35m" : "",
  blue: useColor ? "\x1b[34m" : "",
  red: useColor ? "\x1b[31m" : "",
  white: useColor ? "\x1b[37m" : "",
  bgCyan: useColor ? "\x1b[46m" : "",
  bgBlue: useColor ? "\x1b[44m" : "",
};

const SYM = {
  ok: useUnicode ? "✓" : "[OK]",
  warn: useUnicode ? "⚠" : "[!]",
  fail: useUnicode ? "✗" : "[X]",
  bullet: useUnicode ? "●" : "*",
  arrow: useUnicode ? "→" : "->",
  rocket: useUnicode ? "🚀" : ">>",
  sparkle: useUnicode ? "✨" : "**",
  clock: useUnicode ? "⏱" : "[T]",
  link: useUnicode ? "🔗" : "[L]",
  stop: useUnicode ? "⏹" : "[S]",
  wait: useUnicode ? "⏳" : "[.]",
  skip: useUnicode ? "⊘" : "[-]",
  box: {
    tl: useUnicode ? "╔" : "+",
    tr: useUnicode ? "╗" : "+",
    bl: useUnicode ? "╚" : "+",
    br: useUnicode ? "╝" : "+",
    h: useUnicode ? "═" : "-",
    v: useUnicode ? "║" : "|",
  },
};

// ─── Fonctions de log ─────────────────────────────────────────────────────────

type StepStatus = "pending" | "running" | "ok" | "warn" | "fail" | "skip";

interface StepResult {
  name: string;
  status: StepStatus;
  message: string;
  durationMs: number;
}

const stepResults: StepResult[] = [];

function logStep(stepNum: number, total: number, desc: string) {
  console.log(`\n${C.cyan}[${stepNum}/${total}]${C.reset} ${C.bold}${desc}${C.reset}`);
}

function logOk(msg: string) {
  console.log(`  ${C.green}${SYM.ok}${C.reset} ${msg}`);
}

function logWarn(msg: string) {
  console.log(`  ${C.yellow}${SYM.warn}${C.reset} ${msg}`);
}

function logErr(msg: string) {
  console.log(`  ${C.red}${SYM.fail}${C.reset} ${msg}`);
}

function logInfo(msg: string) {
  console.log(`  ${C.dim}${SYM.arrow}${C.reset} ${msg}`);
}

function formatDuration(ms: number): string {
  if (ms < 1000) return `${Math.round(ms)}ms`;
  return `${(ms / 1000).toFixed(1)}s`;
}

function recordStep(name: string, status: StepStatus, message: string, durationMs: number) {
  stepResults.push({ name, status, message, durationMs });
}

// ─── Bannière KELYOS ──────────────────────────────────────────────────────────

function getVersion(): string {
  try {
    const pkg = JSON.parse(fs.readFileSync(PKG_PATH, "utf8"));
    return pkg.version || "0.0.0";
  } catch {
    return "0.0.0";
  }
}

function banner() {
  const version = getVersion();
  const now = new Date();
  const ts = now.toLocaleString("fr-FR", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
  const w = 62;
  const hLine = SYM.box.h.repeat(w);

  console.log("");
  console.log(`  ${C.cyan}${SYM.box.tl}${hLine}${SYM.box.tr}${C.reset}`);
  console.log(`  ${C.cyan}${SYM.box.v}${C.reset}${" ".repeat(w)}${C.cyan}${SYM.box.v}${C.reset}`);

  if (useUnicode) {
    // Bannière compacte avec art Unicode — lettres K E L Y O S (bloc 5 lignes, 29 colonnes).
    const k = [
      "█  █ ████ █    █  █  ██   ███",
      "█ █  █    █    █  █ █  █ █   ",
      "██   ███  █    ███  █  █  ██ ",
      "█ █  █    █     █   █  █    █",
      "█  █ ████ ████  █    ██   ███",
    ];
    // Largeur d'art réelle ; on centre proprement dans le cadre de largeur w.
    const artW = Math.max(...k.map((l) => l.length));
    for (const line of k) {
      const body = line.padEnd(artW, " ");
      const padLeft = Math.floor((w - artW) / 2);
      const padRight = w - artW - padLeft;
      console.log(`  ${C.cyan}${SYM.box.v}${C.reset}${" ".repeat(padLeft)}${C.bold}${C.cyan}${body}${C.reset}${" ".repeat(padRight)}${C.cyan}${SYM.box.v}${C.reset}`);
    }
  } else {
    const title = "KELYOS";
    const padLeft = Math.floor((w - title.length) / 2);
    const padRight = w - title.length - padLeft;
    console.log(`  ${SYM.box.v}${" ".repeat(padLeft)}${title}${" ".repeat(padRight)}${SYM.box.v}`);
  }

  console.log(`  ${C.cyan}${SYM.box.v}${C.reset}${" ".repeat(w)}${C.cyan}${SYM.box.v}${C.reset}`);

  // Sous-titre
  const subtitle = "Copilote d'agence web & IA personnelle";
  const subPadL = Math.floor((w - subtitle.length) / 2);
  const subPadR = w - subtitle.length - subPadL;
  console.log(`  ${C.cyan}${SYM.box.v}${C.reset}${" ".repeat(subPadL)}${C.magenta}${subtitle}${C.reset}${" ".repeat(subPadR)}${C.cyan}${SYM.box.v}${C.reset}`);

  console.log(`  ${C.cyan}${SYM.box.v}${C.reset}${" ".repeat(w)}${C.cyan}${SYM.box.v}${C.reset}`);

  // Stack technique
  const stack = `Next.js 16 ${SYM.bullet} TypeScript ${SYM.bullet} Neon PostgreSQL ${SYM.bullet} Drizzle ORM`;
  const stackPadL = Math.floor((w - stripAnsi(stack).length) / 2);
  const stackPadR = w - stripAnsi(stack).length - stackPadL;
  console.log(`  ${C.cyan}${SYM.box.v}${C.reset}${" ".repeat(stackPadL)}${C.blue}${stack}${C.reset}${" ".repeat(stackPadR)}${C.cyan}${SYM.box.v}${C.reset}`);

  // Version + datetime
  const meta = `v${version} ${SYM.bullet} ${ts} ${SYM.bullet} Développement local`;
  const metaPadL = Math.floor((w - stripAnsi(meta).length) / 2);
  const metaPadR = w - stripAnsi(meta).length - metaPadL;
  console.log(`  ${C.cyan}${SYM.box.v}${C.reset}${" ".repeat(metaPadL)}${C.dim}${meta}${C.reset}${" ".repeat(metaPadR)}${C.cyan}${SYM.box.v}${C.reset}`);

  console.log(`  ${C.cyan}${SYM.box.v}${C.reset}${" ".repeat(w)}${C.cyan}${SYM.box.v}${C.reset}`);
  console.log(`  ${C.cyan}${SYM.box.bl}${hLine}${SYM.box.br}${C.reset}`);
  console.log("");
}

function stripAnsi(str: string): string {
  // eslint-disable-next-line no-control-regex
  return str.replace(/\x1b\[[0-9;]*m/g, "");
}

// ─── Étape 1 : Environnement Node.js ─────────────────────────────────────────

async function checkNodeVersion(): Promise<boolean> {
  const t0 = performance.now();
  logStep(1, 6, "Environnement Node.js et dépendances");

  const version = process.version;
  const major = parseInt(version.replace("v", "").split(".")[0], 10);
  if (major < 20) {
    logErr(`Node.js v20+ requis. Version actuelle : ${version}`);
    recordStep("Node.js", "fail", `Version ${version} incompatible`, performance.now() - t0);
    return false;
  }
  logOk(`Node.js ${version}`);

  // Vérifier que les dépendances critiques sont installées
  const criticalDeps = ["next", "drizzle-orm", "@neondatabase/serverless"];
  for (const dep of criticalDeps) {
    const depPath = path.join(ROOT_DIR, "node_modules", dep);
    if (!fs.existsSync(depPath)) {
      logErr(`Dépendance manquante : ${dep}. Exécutez npm install.`);
      recordStep("Node.js", "fail", `${dep} manquant`, performance.now() - t0);
      return false;
    }
  }
  logOk("Dépendances critiques présentes (next, drizzle-orm, @neondatabase/serverless)");

  // Vérifier le binaire Next.js
  if (!fs.existsSync(NEXT_BIN)) {
    logErr(`Binaire Next.js introuvable à ${NEXT_BIN}`);
    recordStep("Node.js", "fail", "Binaire next manquant", performance.now() - t0);
    return false;
  }
  logOk("Binaire Next.js local résolu");

  recordStep("Node.js", "ok", `${version} — dépendances OK`, performance.now() - t0);
  return true;
}

// ─── Étape 2 : Configuration ──────────────────────────────────────────────────

function checkEnvironment(): boolean {
  const t0 = performance.now();
  logStep(2, 6, "Configuration et variables requises");

  if (!fs.existsSync(ENV_FILE)) {
    logErr("Fichier .env.local absent.");
    logInfo("Créez-le à partir du modèle fourni :");
    if (fs.existsSync(ENV_EXAMPLE)) {
      logInfo(`  cp .env.example .env.local`);
    } else {
      logInfo("  Créez .env.local avec au minimum DATABASE_URL=...");
    }
    logInfo("Variables requises :");
    logInfo("  DATABASE_URL  — chaîne de connexion Neon PostgreSQL");
    logInfo("Variables optionnelles :");
    logInfo("  DWWM_FORMATION_PATH — chemin du corpus DWWM");
    logInfo("  OPENAI_API_KEY, ANTHROPIC_API_KEY, DEEPSEEK_API_KEY");
    recordStep("Configuration", "fail", ".env.local absent", performance.now() - t0);
    return false;
  }

  logOk("Fichier .env.local présent");

  // Vérifier les variables critiques (sans afficher les valeurs)
  const dbUrl = process.env.DATABASE_URL;
  if (!dbUrl || !dbUrl.startsWith("postgres")) {
    logWarn("DATABASE_URL absent ou invalide — la persistance Neon sera désactivée.");
  } else {
    logOk("DATABASE_URL configurée");
  }

  // Avertissement sécurité si l'hôte n'est pas localhost
  const cfg = loadConfig();
  if (cfg.host !== "127.0.0.1" && cfg.host !== "localhost") {
    logWarn(`KELYOS_DEV_HOST = ${cfg.host} — le serveur sera accessible depuis le réseau.`);
    logWarn("En développement local, 127.0.0.1 est recommandé.");
  }

  recordStep("Configuration", "ok", ".env.local chargé", performance.now() - t0);
  return true;
}

// ─── Étape 3 : Base de données et migrations ─────────────────────────────────

async function verifyNeonConnection(url: string): Promise<boolean> {
  try {
    const sql = neon(url);
    await sql`SELECT 1 AS ok`;
    return true;
  } catch (err) {
    logErr(`Connexion Neon impossible : ${(err as Error).message}`);
    return false;
  }
}

function runDrizzleMigrate(): Promise<boolean> {
  return new Promise((resolve) => {
    const bin = path.join(ROOT_DIR, "node_modules", "drizzle-kit", "bin.cjs");
    if (!fs.existsSync(bin)) {
      logErr("Binaire drizzle-kit introuvable.");
      resolve(false);
      return;
    }
    const child = spawn(process.execPath, [bin, "migrate"], {
      cwd: ROOT_DIR,
      stdio: "inherit",
      env: process.env,
    });
    child.on("exit", (code) => resolve(code === 0));
    child.on("error", (err) => {
      logErr(`Erreur du processus de migration : ${err.message}`);
      resolve(false);
    });
  });
}

async function checkDatabaseAndMigrations(): Promise<"ok" | "offline" | "fail"> {
  const t0 = performance.now();
  logStep(3, 6, "Connexion Neon et migrations Drizzle");

  const dbUrl = process.env.DATABASE_URL;
  if (!dbUrl || !dbUrl.startsWith("postgres")) {
    logWarn("DATABASE_URL non configurée — mode hors-ligne (cache navigateur uniquement).");
    logInfo("Pour activer la persistance Neon, ajoutez DATABASE_URL dans .env.local");
    recordStep("Base de données", "warn", "Mode hors-ligne", performance.now() - t0);
    return "offline";
  }

  logOk("Chaîne de connexion Neon détectée");

  // 1. Healthcheck
  if (!(await verifyNeonConnection(dbUrl))) {
    logErr("Vérifiez DATABASE_URL, le réseau et l'état du projet Neon.");
    logWarn("Démarrage en mode hors-ligne (sans migrations).");
    recordStep("Base de données", "warn", "Connexion échouée — mode hors-ligne", performance.now() - t0);
    return "offline";
  }
  logOk("Connexion Neon vérifiée (SELECT 1)");

  // 2. Migrations
  logInfo("Application des migrations Drizzle…");
  const migrated = await runDrizzleMigrate();
  if (!migrated) {
    logErr("Échec des migrations Drizzle. Corrigez puis relancez.");
    recordStep("Base de données", "fail", "Migrations échouées", performance.now() - t0);
    return "fail";
  }
  logOk("Migrations Drizzle appliquées");

  recordStep("Base de données", "ok", "Connecté et migré", performance.now() - t0);
  return "ok";
}

// ─── Étape 4 : DWWM ──────────────────────────────────────────────────────────

async function checkDwwm(dbStatus: "ok" | "offline" | "fail"): Promise<void> {
  const t0 = performance.now();
  logStep(4, 6, "Référentiel et corpus DWWM");

  const dwwmPath = process.env.DWWM_FORMATION_PATH || "D:\\FORMATION\\";

  try {
    const scan = await scanDwwmDirectory();
    if (scan.isAccessible) {
      logOk(`Corpus DWWM accessible : ${scan.sourceDirectory}`);
      logOk(`${scan.totalFilesFound} fichier(s) trouvé(s) — ${scan.indexedCompetencies.length} compétence(s) référencées`);
    } else {
      logWarn(`Corpus DWWM non accessible (${scan.sourceDirectory}) — référentiel canonique utilisé`);
    }
  } catch (err) {
    logWarn(`Scan DWWM : ${(err as Error).message}`);
  }

  // Synchronisation vers Neon — uniquement si la DB est connectée
  if (dbStatus === "ok") {
    try {
      const synced = await syncDwwmToDatabase();
      if (synced > 0) {
        logOk(`${synced} compétence(s) insérée(s) dans Neon`);
      } else {
        logOk("Référentiel DWWM à jour dans Neon (aucune insertion nécessaire)");
      }
      recordStep("DWWM", "ok", "Synchronisé", performance.now() - t0);
    } catch (err) {
      logWarn(`Synchronisation DWWM non critique : ${(err as Error).message}`);
      recordStep("DWWM", "warn", "Sync échouée (non critique)", performance.now() - t0);
    }
  } else {
    logInfo("Synchronisation DWWM ignorée (base non connectée)");
    recordStep("DWWM", "skip", "Base non connectée", performance.now() - t0);
  }
}

// ─── Étape 5 : Détection et lancement du serveur ─────────────────────────────

/**
 * Vérifie si un port est utilisé en tentant une connexion TCP.
 */
function isPortInUse(port: number, host: string): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = new net.Socket();
    socket.setTimeout(2000);
    socket.on("connect", () => {
      socket.destroy();
      resolve(true);
    });
    socket.on("timeout", () => {
      socket.destroy();
      resolve(false);
    });
    socket.on("error", () => {
      resolve(false);
    });
    socket.connect(port, host);
  });
}

/**
 * Vérifie si le serveur qui écoute est une instance KelyOS
 * en interrogeant l'endpoint /api/runtime/health.
 */
async function isKelyosServer(port: number, host: string): Promise<{ isKelyos: boolean; status?: number }> {
  try {
    const url = `http://${host}:${port}/api/runtime/health`;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 3000);
    const res = await fetch(url, { signal: controller.signal });
    clearTimeout(timeout);
    return { isKelyos: res.status === 200, status: res.status };
  } catch {
    return { isKelyos: false };
  }
}

/**
 * Deux noms désignent la même cible sur une machine locale : `localhost` (ce que Next
 * écrit dans son verrou) et `127.0.0.1` (ce que le lanceur lie). Les comparer tels quels
 * ferait rejeter la reprise d'une instance saine — d'où la normalisation boucle.
 */
function sameLoopbackHost(a: string | undefined, b: string | undefined): boolean {
  if (a === undefined || a === null || b === undefined || b === null) return true;
  const norm = (h: string) => {
    const host = h.toLowerCase().replace(/^\[/, "").replace(/\]$/, "");
    return host === "localhost" || host === "127.0.0.1" || host === "::1" ? "loopback" : host;
  };
  return norm(a) === norm(b);
}

/**
 * Reprise d'une instance KelyOS déjà vivante et saine.
 * @param probe si absent, toute instance répondant 200 sur le port convient ;
 *              si présent, l'URL doit passer son test (garde d'origine).
 */
async function reuseIfHealthy(
  lock: DevLock,
  probe?: (url: string) => boolean,
): Promise<ServerLaunchResult | null> {
  const liveUrl = (lock.appUrl || `http://${lock.hostname || "localhost"}:${lock.port}`).replace(/\/$/, "");
  if (probe && !probe(liveUrl)) return null;
  if (!(await healthAt(liveUrl))) return null;
  logOk(`Instance KelyOS confirmée saine sur ${liveUrl}`);
  return { action: "existing", url: liveUrl, message: "Instance KelyOS réutilisée (verrou projet)" };
}

interface ServerLaunchResult {
  action: "launched" | "existing" | "error";
  url: string;
  childProcess?: ChildProcess;
  message: string;
}

/** Next 16 verrou de dev : {pid, port, hostname, appUrl, startedAt} ou null si absent/illisible. */
interface DevLock {
  pid: number;
  port: number;
  hostname?: string;
  appUrl?: string;
  startedAt?: number;
}

/**
 * Lit le verrou de projet. Le `next dev` courant peut détenir le fichier en exclusivité :
 * une erreur de lecture est donc RE-TENTÉE, jamais interprétée comme « aucun serveur ».
 * Retourne null seulement après épuisement des tentatives (verrou réellement absent).
 */
async function readDevLock(): Promise<DevLock | null> {
  for (let attempt = 0; attempt < 5; attempt++) {
    let raw: string | null = null;
    try {
      raw = fs.readFileSync(DEV_LOCK, "utf8");
    } catch (err) {
      // Fichier verrouillé par l'instance vivante : la cause est à dire, pas à taire.
      logWarn(
        `Verrou projet illisible (${(err as NodeJS.ErrnoException).code || "erreur"}) — nouvelle tentative…`,
      );
    }
    if (raw) {
      try {
        const j = JSON.parse(raw);
        if (typeof j.pid === "number" && typeof j.port === "number") {
          return { pid: j.pid, port: j.port, hostname: j.hostname, appUrl: j.appUrl, startedAt: j.startedAt };
        }
        logWarn("Verrou projet sans PID/port exploitables — verrou ignoré.");
        return null;
      } catch {
        logWarn("Verrou projet ne contient pas du JSON — verrou ignoré.");
        return null;
      }
    }
    // Windows : la libération du verrou est différée — on attend avant de relire.
    await new Promise((r) => setTimeout(r, 200 * (attempt + 1)));
  }
  logWarn("Verrou projet définitivement illisible — détection par port utilisée en repli.");
  return null;
}

/** Le PID existe-t-il encore ? (signal 0 = test d'existence, ne tue jamais le processus). */
function isPidAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/** Sonde /api/runtime/health sur une URL absolue ; vrai si l'instance KelyOS répond 200. */
async function healthAt(appUrl: string): Promise<boolean> {
  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 3000);
    const res = await fetch(`${appUrl.replace(/\/$/, "")}/api/runtime/health`, { signal: controller.signal });
    clearTimeout(timeout);
    return res.status === 200;
  } catch {
    return false;
  }
}

/** Socket minimal pour sonder le HMR sans dépendre du typage global WebSocket. */
interface HmrProbeSocket {
  close(): void;
  addEventListener?(type: string, listener: () => void): void;
  onopen?: (() => void) | null;
  onerror?: (() => void) | null;
  onclose?: (() => void) | null;
}

/**
 * Sonde le WebSocket de rechargement à chaud (HMR) d'une instance. Un serveur résiduel peut
 * répondre 200 en HTTP mais refuser ou refermer le socket `/_next/webpack-hmr` : la page se
 * charge alors sans jamais s'hydrater (écran noir). Si l'environnement ne fournit PAS d'API
 * WebSocket, on ne sonde pas et on renvoie `true` — on ne tue jamais une instance qu'on n'a pas
 * pu prouver dégradée (principe : ne pas détruire sur un signal muet).
 */
async function hmrSocketHealthy(port: number, host: string): Promise<boolean> {
  const WSImpl = (globalThis as { WebSocket?: new (url: string) => HmrProbeSocket }).WebSocket;
  if (typeof WSImpl !== "function") return true;
  return await new Promise<boolean>((resolve) => {
    let settled = false;
    let ws: HmrProbeSocket | undefined;
    const finish = (ok: boolean) => {
      if (settled) return;
      settled = true;
      try {
        ws?.close();
      } catch {
        /* déjà fermé */
      }
      resolve(ok);
    };
    try {
      ws = new WSImpl(`ws://${host}:${port}/_next/webpack-hmr`);
    } catch {
      resolve(false);
      return;
    }
    const timer = setTimeout(() => finish(false), 4000);
    const open = () => {
      clearTimeout(timer);
      finish(true);
    };
    const fail = () => {
      clearTimeout(timer);
      finish(false);
    };
    if (typeof ws.addEventListener === "function") {
      ws.addEventListener("open", open);
      ws.addEventListener("error", fail);
      ws.addEventListener("close", fail);
    } else {
      ws.onopen = open;
      ws.onerror = fail;
      ws.onclose = fail;
    }
  });
}

/**
 * Réclame l'instance de CE projet : tue le PID consigné dans NOTRE propre verrou de
 * développement (jamais un PID étranger) et attend la libération du port. Vrai si le port est
 * libre à la fin.
 */
async function reclaimOwnInstance(lock: DevLock, host: string): Promise<boolean> {
  if (isPidAlive(lock.pid)) {
    try {
      const killer = spawn("taskkill", ["/PID", String(lock.pid), "/T", "/F"], { stdio: "ignore" });
      await new Promise<void>((res) => {
        killer.on("exit", () => res());
        killer.on("error", () => res());
        setTimeout(res, 3000);
      });
    } catch {
      /* taskkill indisponible : on retombe sur l'attente du port */
    }
  }
  const probes = host === "127.0.0.1" ? ["127.0.0.1", "localhost"] : [host];
  const t0 = Date.now();
  while (Date.now() - t0 < 8000) {
    if (!isPidAlive(lock.pid)) {
      let stillUsed = false;
      for (const h of probes) {
        if (await isPortInUse(lock.port, h)) {
          stillUsed = true;
          break;
        }
      }
      if (!stillUsed) return true;
    }
    await new Promise((r) => setTimeout(r, 300));
  }
  return !isPidAlive(lock.pid);
}

async function launchServer(port: number, host: string): Promise<ServerLaunchResult> {
  const t0 = performance.now();
  const url = `http://${host}:${port}`;
  logStep(5, 6, "Démarrage du serveur Next.js");

  // 0. Verrou de projet Next 16 : un seul `next dev` est autorisé par répertoire.
  //    Si une instance de CE projet tourne déjà (même sur un port non standard, ex. 3777),
  //    on la réutilise seulement APRÈS avoir vérifié qu'elle est réellement saine — HTTP ET socket
  //    HMR. Une instance HTTP-200 au HMR mort est un zombie (écran noir) : on la réclame
  //    (tuer NOTRE PID du verrou) et on repart neuf, au lieu de piéger l'utilisateur.
  const forceRestart = process.env.KELYOS_RESTART === "1";
  const lock = await readDevLock();
  if (lock && isPidAlive(lock.pid)) {
    const liveUrl = lock.appUrl || `http://${lock.hostname || host}:${lock.port}`;
    logWarn(`Serveur de développement KelyOS déjà actif pour ce projet (PID ${lock.pid}).`);
    logInfo(`URL : ${liveUrl}`);
    let ready = await healthAt(liveUrl);
    const warmStart = Date.now();
    while (!ready && Date.now() - warmStart < 20000) {
      await new Promise((r) => setTimeout(r, 1000));
      ready = await healthAt(liveUrl);
    }
    const hmrOk = ready ? await hmrSocketHealthy(lock.port, host) : false;
    if (ready && hmrOk && !forceRestart) {
      logOk(`Instance KelyOS confirmée saine (HTTP + HMR) sur ${liveUrl}`);
      recordStep("Serveur Next.js", "ok", `Réutilisé ${liveUrl} (PID ${lock.pid})`, performance.now() - t0);
      return { action: "existing", url: liveUrl, message: "Instance KelyOS réutilisée (verrou projet)" };
    }
    // Dégradée (HMR mort) ou redémarrage forcé : réclamer NOTRE instance et repartir neuf.
    const why = forceRestart ? "KELYOS_RESTART=1" : ready ? "socket HMR mort (instance dégradée)" : "instance jamais prête";
    logWarn(`Réclamation de l'instance de ce projet (PID ${lock.pid}) — ${why}.`);
    const reclaimed = await reclaimOwnInstance(lock, host);
    if (!reclaimed) {
      logErr(`Impossible de libérer le port ${lock.port} (PID ${lock.pid} récalcitrant).`);
      logInfo(`Piste manuelle : taskkill /PID ${lock.pid} /T /F puis relancez.`);
      recordStep("Serveur Next.js", "fail", `Réclamation échouée (PID ${lock.pid})`, performance.now() - t0);
      return { action: "error", url: liveUrl, message: `Réclamation de l'instance dégradée impossible (PID ${lock.pid})` };
    }
    logOk(`Port ${lock.port} libéré — démarrage d'une instance neuve.`);
    // Poursuite vers le lancement neuf ci-dessous (le verrou vivant n'est plus).
  } else if (lock) {
    logWarn(`Verrou projet obsolète (PID ${lock.pid} inactif) — verrou ignoré, démarrage neuf.`);
  }

  // 1. Vérifier si le port est déjà occupé. L'instance peut être liée sur l'autre nom
  //    d'hôte (127.0.0.1 vs localhost) : les DEUX cibles sont sondées, sinon le lanceur
  //    croit son port libre et `next dev` se fait tuer par le verrou de projet.
  const probes = host === "127.0.0.1" ? ["127.0.0.1", "localhost"] : [host];
  let portUsed = false;
  let usedHost = host;
  for (const h of probes) {
    if (await isPortInUse(port, h)) {
      portUsed = true;
      usedHost = h;
      break;
    }
  }
  if (portUsed) {
    logWarn(`Le port ${port} est déjà occupé sur ${usedHost}`);

    // Tenter d'identifier si c'est KelyOS — et s'il est RÉELLEMENT sain (HTTP + HMR).
    const identity = await isKelyosServer(port, usedHost);
    if (identity.isKelyos) {
      const found = `http://${usedHost}:${port}`;
      const hmrOk = await hmrSocketHealthy(port, usedHost);
      if (hmrOk && process.env.KELYOS_RESTART !== "1") {
        logOk(`Un serveur KelyOS est déjà actif et sain (HTTP + HMR) sur ${found}`);
        logInfo("Aucun second serveur ne sera lancé.");
        recordStep("Serveur Next.js", "ok", `Déjà actif sur ${found}`, performance.now() - t0);
        return { action: "existing", url: found, message: "Serveur KelyOS déjà actif" };
      }
      // KelyOS répond en HTTP mais le HMR est mort (ou redémarrage forcé) et le verrou est
      // illisible : on ne peut identifier le PID sûrement, donc on ne tue pas à l'aveugle.
      logWarn(`Serveur KelyOS sur ${port} ${process.env.KELYOS_RESTART === "1" ? "(redémarrage forcé)" : "au socket HMR mort"} — verrou projet illisible, PID non identifié.`);
      logInfo(`Libération manuelle : netstat -ano | findstr :${port} puis taskkill /PID <pid> /T /F`);
      recordStep("Serveur Next.js", "fail", `Instance dégradée sur ${port}`, performance.now() - t0);
      return { action: "error", url, message: `Instance KelyOS dégradée sur ${port} (HMR mort, verrou illisible)` };
    }

    // Port occupé par autre chose — dernière chance : le verrou vient peut-être de se poser
    // depuis la première lecture (instance démarrée entre-temps).
    const lockNow = await readDevLock();
    if (lockNow && isPidAlive(lockNow.pid)) {
      const reused = await reuseIfHealthy(lockNow);
      if (reused) {
        recordStep("Serveur Next.js", "ok", `Réutilisé ${reused.url} (PID ${lockNow.pid})`, performance.now() - t0);
        return reused;
      }
    }

    logErr(`Le port ${port} est occupé par un processus non identifié comme KelyOS.`);
    logInfo("Options :");
    logInfo(`  ${SYM.arrow} Arrêtez le processus qui occupe le port ${port}`);
    logInfo(`  ${SYM.arrow} Utilisez un autre port : PORT=3001 npm run launch`);
    logInfo(`  ${SYM.arrow} Sur Windows : netstat -ano | findstr :${port}`);
    recordStep("Serveur Next.js", "fail", `Port ${port} occupé`, performance.now() - t0);
    return { action: "error", url, message: `Port ${port} occupé par un processus inconnu` };
  }

  logOk(`Port ${port} disponible sur ${host}`);

  // 2. Lancer Next.js — invocation directe du binaire, sans shell
  logInfo("Lancement de Next.js via le binaire local…");

  const childProcess = spawn(
    process.execPath,
    [NEXT_BIN, "dev", "-H", host, "-p", String(port)],
    {
      cwd: ROOT_DIR,
      stdio: "inherit",
      env: { ...process.env },
    },
  );

  // 3. Surveiller la mort prématurée du processus
  let childExited = false;
  let childExitCode: number | null = null;

  childProcess.on("error", (err) => {
    childExited = true;
    logErr(`Échec du lancement : ${err.message}`);
  });

  childProcess.on("exit", (code) => {
    childExited = true;
    childExitCode = code;
  });

  recordStep("Serveur Next.js", "ok", "Processus lancé", performance.now() - t0);
  return { action: "launched", url, childProcess, message: "Serveur lancé" };
}

// ─── Étape 6 : Vérification de disponibilité ─────────────────────────────────

async function waitForReady(
  url: string,
  childProcess: ChildProcess | undefined,
  timeoutMs: number = 45000,
  expectedHost?: string,
): Promise<boolean> {
  const t0 = performance.now();
  logStep(6, 6, "Vérification de la disponibilité");

  const healthUrl = `${url}/api/runtime/health`;
  const start = Date.now();

  /** Le verrou de projet désigne-t-il une instance saine que nous POURONS réutiliser ? */
  const adoptExisting = async (): Promise<boolean> => {
    const lock = await readDevLock();
    if (!lock || !isPidAlive(lock.pid)) return false;
    const reused = await reuseIfHealthy(lock, (u) => {
      if (expectedHost === undefined) return true;
      try {
        return sameLoopbackHost(new URL(u).hostname, expectedHost);
      } catch {
        return false;
      }
    });
    if (!reused) return false;
    logOk(`Seconde instance refusée par Next.js : instance existante réutilisée à la place.`);
    logInfo(`URL retenue : ${reused.url}`);
    recordStep("Disponibilité", "ok", `Réutilisé ${reused.url} (PID ${lock.pid})`, performance.now() - t0);
    return true;
  };

  while (Date.now() - start < timeoutMs) {
    // Vérifier que le processus enfant est toujours vivant
    if (childProcess && childProcess.exitCode !== null) {
      // « Another next dev server is already running » : ce n'est PAS une panne si
      // l'instance déjà là est saine et conforme à l'hôte attendu.
      if (await adoptExisting()) return true;
      logErr(`Le processus Next.js s'est arrêté prématurément (code: ${childProcess.exitCode})`);
      recordStep("Disponibilité", "fail", "Processus terminé prématurément", performance.now() - t0);
      return false;
    }

    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 3000);
      const res = await fetch(healthUrl, { signal: controller.signal });
      clearTimeout(timeout);
      if (res.status === 200) {
        logOk(`Serveur KelyOS opérationnel (${formatDuration(Date.now() - start)})`);
        recordStep("Disponibilité", "ok", `Prêt en ${formatDuration(Date.now() - start)}`, performance.now() - t0);
        return true;
      }
    } catch {
      // Pas encore prêt
    }

    await new Promise((r) => setTimeout(r, 800));
  }

  // Délai dépassé — dernière tentative de reprise avant de déclarer l'échec.
  if (await adoptExisting()) return true;

  logErr(`Délai de disponibilité dépassé (${formatDuration(timeoutMs)})`);
  logInfo("Le serveur n'a pas répondu à /api/runtime/health dans le délai imparti.");
  recordStep("Disponibilité", "fail", "Timeout", performance.now() - t0);
  return false;
}

// ─── Ouverture du navigateur ──────────────────────────────────────────────────

function openBrowser(url: string): void {
  try {
    // Windows : utiliser start avec arguments séparés pour éviter le shell parsing
    if (process.platform === "win32") {
      spawn("cmd.exe", ["/c", "start", "", url], { stdio: "ignore", detached: true }).unref();
    } else if (process.platform === "darwin") {
      spawn("open", [url], { stdio: "ignore", detached: true }).unref();
    } else {
      spawn("xdg-open", [url], { stdio: "ignore", detached: true }).unref();
    }
    logOk(`Navigateur ouvert sur ${url}`);
  } catch {
    logWarn(`Impossible d'ouvrir le navigateur. Rendez-vous sur : ${url}`);
  }
}

// ─── Panneau de résumé final ──────────────────────────────────────────────────

function printSummary(
  url: string,
  dbStatus: "ok" | "offline" | "fail",
  totalDurationMs: number,
  isExisting: boolean,
) {
  const w = 58;
  const hLine = SYM.box.h.repeat(w);
  const pad = (s: string, width: number) => {
    const visible = stripAnsi(s).length;
    return s + " ".repeat(Math.max(0, width - visible));
  };

  const persistenceLabel =
    dbStatus === "ok"
      ? `${C.green}Neon PostgreSQL (persistance active)${C.reset}`
      : dbStatus === "offline"
        ? `${C.yellow}Hors-ligne (cache navigateur)${C.reset}`
        : `${C.red}Erreur de connexion${C.reset}`;

  const warnings = stepResults.filter((s) => s.status === "warn");

  console.log("");
  console.log(`  ${C.green}${SYM.box.tl}${hLine}${SYM.box.tr}${C.reset}`);
  console.log(`  ${C.green}${SYM.box.v}${C.reset}  ${SYM.sparkle} ${C.bold}${C.green}KelyOS est opérationnel${C.reset}${" ".repeat(w - 28)}${C.green}${SYM.box.v}${C.reset}`);
  console.log(`  ${C.green}${SYM.box.v}${C.reset}${" ".repeat(w)}${C.green}${SYM.box.v}${C.reset}`);
  console.log(`  ${C.green}${SYM.box.v}${C.reset}  ${SYM.link} ${pad(`URL          : ${C.cyan}${C.bold}${url}${C.reset}`, w - 2)}${C.green}${SYM.box.v}${C.reset}`);
  console.log(`  ${C.green}${SYM.box.v}${C.reset}  ${SYM.bullet} ${pad(`Statut       : ${isExisting ? "Instance existante" : "Nouveau démarrage"}`, w - 2)}${C.green}${SYM.box.v}${C.reset}`);
  console.log(`  ${C.green}${SYM.box.v}${C.reset}  ${SYM.bullet} ${pad(`Persistance  : `, w - 2)}${C.green}${SYM.box.v}${C.reset}`);
  console.log(`  ${C.green}${SYM.box.v}${C.reset}    ${pad(stripAnsi(persistenceLabel) === persistenceLabel ? persistenceLabel : persistenceLabel, w - 4)}${C.green}${SYM.box.v}${C.reset}`);
  console.log(`  ${C.green}${SYM.box.v}${C.reset}  ${SYM.clock} ${pad(`Démarrage    : ${formatDuration(totalDurationMs)}`, w - 2)}${C.green}${SYM.box.v}${C.reset}`);

  if (warnings.length > 0) {
    console.log(`  ${C.green}${SYM.box.v}${C.reset}${" ".repeat(w)}${C.green}${SYM.box.v}${C.reset}`);
    console.log(`  ${C.green}${SYM.box.v}${C.reset}  ${C.yellow}Avertissements (${warnings.length}) :${C.reset}${" ".repeat(Math.max(0, w - 24 - String(warnings.length).length))}${C.green}${SYM.box.v}${C.reset}`);
    for (const w2 of warnings) {
      const msg = `  ${SYM.warn} ${w2.name}: ${w2.message}`;
      console.log(`  ${C.green}${SYM.box.v}${C.reset}  ${C.yellow}${pad(msg, w - 2)}${C.reset}${C.green}${SYM.box.v}${C.reset}`);
    }
  }

  console.log(`  ${C.green}${SYM.box.v}${C.reset}${" ".repeat(w)}${C.green}${SYM.box.v}${C.reset}`);
  console.log(`  ${C.green}${SYM.box.v}${C.reset}  ${C.dim}Raccourcis :${C.reset}${" ".repeat(w - 14)}${C.green}${SYM.box.v}${C.reset}`);
  console.log(`  ${C.green}${SYM.box.v}${C.reset}  ${C.dim}${pad(`  Ctrl+C            Arrêter le serveur`, w - 2)}${C.reset}${C.green}${SYM.box.v}${C.reset}`);
  console.log(`  ${C.green}${SYM.box.v}${C.reset}  ${C.dim}${pad(`  ${url}   Ouvrir dans le navigateur`, w - 2)}${C.reset}${C.green}${SYM.box.v}${C.reset}`);
  console.log(`  ${C.green}${SYM.box.v}${C.reset}${" ".repeat(w)}${C.green}${SYM.box.v}${C.reset}`);
  console.log(`  ${C.green}${SYM.box.bl}${hLine}${SYM.box.br}${C.reset}`);
  console.log("");
}

function printFailureSummary(failedStep: string, cause: string, suggestion: string) {
  const w = 58;
  const hLine = SYM.box.h.repeat(w);

  console.log("");
  console.log(`  ${C.red}${SYM.box.tl}${hLine}${SYM.box.tr}${C.reset}`);
  console.log(`  ${C.red}${SYM.box.v}${C.reset}  ${SYM.fail} ${C.bold}${C.red}KelyOS — Échec du démarrage${C.reset}${" ".repeat(w - 32)}${C.red}${SYM.box.v}${C.reset}`);
  console.log(`  ${C.red}${SYM.box.v}${C.reset}${" ".repeat(w)}${C.red}${SYM.box.v}${C.reset}`);
  console.log(`  ${C.red}${SYM.box.v}${C.reset}  Étape   : ${failedStep}${" ".repeat(Math.max(0, w - 12 - failedStep.length))}${C.red}${SYM.box.v}${C.reset}`);
  console.log(`  ${C.red}${SYM.box.v}${C.reset}  Cause   : ${cause}${" ".repeat(Math.max(0, w - 12 - cause.length))}${C.red}${SYM.box.v}${C.reset}`);
  console.log(`  ${C.red}${SYM.box.v}${C.reset}  Action  : ${suggestion}${" ".repeat(Math.max(0, w - 12 - suggestion.length))}${C.red}${SYM.box.v}${C.reset}`);
  console.log(`  ${C.red}${SYM.box.v}${C.reset}${" ".repeat(w)}${C.red}${SYM.box.v}${C.reset}`);

  // Résumé des étapes
  for (const step of stepResults) {
    const icon =
      step.status === "ok" ? `${C.green}${SYM.ok}${C.reset}` :
      step.status === "warn" ? `${C.yellow}${SYM.warn}${C.reset}` :
      step.status === "fail" ? `${C.red}${SYM.fail}${C.reset}` :
      step.status === "skip" ? `${C.dim}${SYM.skip}${C.reset}` :
      `${C.dim}${SYM.wait}${C.reset}`;
    const line = `  ${icon} ${step.name} (${formatDuration(step.durationMs)})`;
    const visible = stripAnsi(line).length;
    console.log(`  ${C.red}${SYM.box.v}${C.reset}${line}${" ".repeat(Math.max(0, w - visible))}${C.red}${SYM.box.v}${C.reset}`);
  }

  console.log(`  ${C.red}${SYM.box.v}${C.reset}${" ".repeat(w)}${C.red}${SYM.box.v}${C.reset}`);
  console.log(`  ${C.red}${SYM.box.bl}${hLine}${SYM.box.br}${C.reset}`);
  console.log("");
}

// ─── Gestion des signaux ──────────────────────────────────────────────────────

function setupGracefulShutdown(childProcess: ChildProcess | undefined) {
  let shuttingDown = false;

  const shutdown = (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;

    console.log(`\n${C.yellow}${SYM.stop} Arrêt de KelyOS (${signal})…${C.reset}`);

    if (childProcess && childProcess.exitCode === null) {
      if (process.platform === "win32") {
        // Sur Windows, SIGTERM ne fonctionne pas correctement.
        // Utiliser taskkill /T /F pour tuer l'arbre de processus.
        try {
          spawn("taskkill", ["/PID", String(childProcess.pid), "/T", "/F"], {
            stdio: "ignore",
          });
        } catch {
          // Processus peut-être déjà terminé
        }
      } else {
        childProcess.kill("SIGTERM");
      }
    }

    // Laisser le temps au processus enfant de se terminer
    setTimeout(() => {
      console.log(`${C.dim}Serveur KelyOS arrêté proprement.${C.reset}`);
      process.exit(0);
    }, 1500);
  };

  process.on("SIGINT", () => shutdown("SIGINT"));
  process.on("SIGTERM", () => shutdown("SIGTERM"));

  // Windows : gestion de la fermeture de la console
  if (process.platform === "win32") {
    process.on("SIGHUP", () => shutdown("SIGHUP"));
  }
}

// ─── Point d'entrée ───────────────────────────────────────────────────────────

/**
 * Demarre le sidecar TTS local (NeuTTS) s'il n'est pas deja actif.
 * Non fatal : si le venv ou le sidecar manque, on continue (repli navigateur).
 */
async function startVoiceSidecar(): Promise<boolean> {
  // Verifier si deja actif
  try {
    const res = await fetch("http://127.0.0.1:8765/health", { signal: AbortSignal.timeout(2000) });
    if (res.ok) return true;
  } catch { /* pas actif, on tente de le lancer */ }

  const venvPython = path.join(ROOT_DIR, ".venv-tts", "Scripts", "python.exe");
  const sidecarScript = path.join(ROOT_DIR, "scripts", "kelyos-tts-sidecar.py");
  if (!fs.existsSync(venvPython) || !fs.existsSync(sidecarScript)) {
    return false;
  }

  return new Promise<boolean>((resolve) => {
    const child = spawn(venvPython, [sidecarScript], {
      cwd: ROOT_DIR,
      stdio: "ignore",
      detached: true,
      env: { ...process.env },
    });
    child.unref();

    // Attendre que le sidecar reponde (max 15s)
    const start = Date.now();
    const check = async () => {
      if (Date.now() - start > 15000) { resolve(false); return; }
      try {
        const res = await fetch("http://127.0.0.1:8765/health", { signal: AbortSignal.timeout(2000) });
        if (res.ok) { resolve(true); return; }
      } catch { /* pas encore pret */ }
      setTimeout(check, 1000);
    };
    setTimeout(check, 2000);
  });
}

/**
 * Speaches (STT faster-whisper + TTS Kokoro) — autostart non fatal.
 * Le serveur vit hors du dépôt (`KELYOS_SPEACHES_DIR`, défaut `../speaches`)
 * avec son venv uv ; s'il est déjà sain on ne relance rien.
 */
async function startSpeaches(): Promise<boolean> {
  try {
    const res = await fetch("http://127.0.0.1:8000/health", { signal: AbortSignal.timeout(2000) });
    if (res.ok) return true;
  } catch { /* pas actif, on tente de le lancer */ }

  const speachesDir = process.env.KELYOS_SPEACHES_DIR ?? path.join(ROOT_DIR, "..", "speaches");
  const uvicorn = path.join(speachesDir, ".venv", "Scripts", "uvicorn.exe");
  if (!fs.existsSync(uvicorn)) return false;

  return new Promise<boolean>((resolve) => {
    const child = spawn(uvicorn, [
      "--factory", "--host", "127.0.0.1", "--port", "8000",
      "speaches.main:create_app",
    ], {
      cwd: speachesDir,
      stdio: "ignore",
      detached: true,
      env: {
        ...process.env,
        HF_HUB_DISABLE_SYMLINKS: "1",
        WHISPER__INFERENCE_DEVICE: process.env.WHISPER__INFERENCE_DEVICE ?? "cpu",
      },
    });
    child.unref();

    const start = Date.now();
    const check = async () => {
      if (Date.now() - start > 25000) { resolve(false); return; }
      try {
        const res = await fetch("http://127.0.0.1:8000/health", { signal: AbortSignal.timeout(2000) });
        if (res.ok) { resolve(true); return; }
      } catch { /* pas encore pret */ }
      setTimeout(check, 1000);
    };
    setTimeout(check, 1500);
  });
}

async function main() {
  const totalStart = performance.now();

  // Charger la configuration en premier (dotenv)
  const config = loadConfig();

  // Bannière
  banner();

  // Étape 1 : Node.js
  const nodeOk = await checkNodeVersion();
  if (!nodeOk) {
    printFailureSummary("Environnement", "Node.js incompatible ou dépendances manquantes", "npm install && vérifiez Node.js v20+");
    process.exit(1);
  }

  // Étape 2 : Configuration
  const envOk = checkEnvironment();
  if (!envOk) {
    // Pas un échec fatal — le serveur peut démarrer en mode hors-ligne
    logWarn("Le lanceur continue sans .env.local — fonctionnalités limitées.");
  }

  // Étape 3 : Base de données
  let dbStatus: "ok" | "offline" | "fail" = "offline";
  if (envOk) {
    dbStatus = await checkDatabaseAndMigrations();
    if (dbStatus === "fail") {
      printFailureSummary("Migrations", "Les migrations Drizzle ont échoué", "Corrigez les erreurs ci-dessus puis relancez");
      process.exit(1);
    }
  }

  // Étape 4 : DWWM
  await checkDwwm(dbStatus);

  // Étape 5 : Serveur
  // Sidecar TTS local (NeuTTS) - non fatal si absent
  const sidecarOk = await startVoiceSidecar();
  if (sidecarOk) {
    logOk("Sidecar TTS local (NeuTTS) demarre sur 127.0.0.1:8765");
  } else {
    logWarn("Sidecar TTS local non disponible - repli navigateur (Web Speech).");
  }

  // Speaches (STT + Kokoro TTS) — autostart non fatal ; le scanner Boot
  // lira l'état réel pour le cerveau.
  const speachesOk = await startSpeaches();
  if (speachesOk) {
    logOk("Speaches (STT + Kokoro TTS) actif sur 127.0.0.1:8000");
  } else {
    logWarn("Speaches absent sur 127.0.0.1:8000 - STT/TTS navigateur utilises.");
  }

  const serverResult = await launchServer(config.port, config.host);
  if (serverResult.action === "error") {
    printFailureSummary("Serveur Next.js", serverResult.message, `Libérez le port ${config.port} ou utilisez PORT=<autre>`);
    process.exit(1);
  }

  // Configurer la gestion des signaux
  setupGracefulShutdown(serverResult.childProcess);

  // Étape 6 : Vérification de disponibilité
  if (serverResult.action === "launched") {
    const ready = await waitForReady(serverResult.url, serverResult.childProcess, 45000, config.host);
    if (!ready) {
      printFailureSummary("Disponibilité", "Le serveur n'a pas répondu dans le délai", "Vérifiez les logs ci-dessus");
      // Ne pas exit — le processus enfant peut encore être en train de démarrer lentement
      // On laisse l'utilisateur décider (Ctrl+C)
      return;
    }

    // Succès : ouvrir le navigateur (une seule fois)
    if (!config.noOpen) {
      openBrowser(serverResult.url);
    }
  } else if (serverResult.action === "existing") {
    // L'instance reprise était peut-être encore en compilation : on attend sa santé,
    // sinon l'annonce « opérationnel » serait un mensonge.
    const healthy = await healthAt(serverResult.url);
    if (!healthy) {
      logWarn(`Instance existante sur ${serverResult.url} encore en compilation — santé non confirmée.`);
      recordStep("Disponibilité", "warn", "Instance existante non encore saine", 0);
      printSummary(serverResult.url, dbStatus, performance.now() - totalStart, true);
      return;
    }
    recordStep("Disponibilité", "ok", "Serveur déjà disponible", 0);
    // Kelyos tourne déjà : on l'ouvre (une seule fois) pour que l'utilisateur le voie.
    if (!config.noOpen) {
      openBrowser(serverResult.url);
    }
  }

  // Panneau récapitulatif
  const totalDuration = performance.now() - totalStart;
  printSummary(serverResult.url, dbStatus, totalDuration, serverResult.action === "existing");

  // Si le serveur existait déjà, on peut quitter proprement
  if (serverResult.action === "existing") {
    process.exit(0);
  }

  // Surveiller la sortie du processus enfant
  if (serverResult.childProcess) {
    serverResult.childProcess.on("exit", (code) => {
      console.log(`\n${C.yellow}${SYM.stop} Serveur KelyOS arrêté (code: ${code ?? "inconnu"}).${C.reset}`);
      process.exit(code ?? 1);
    });
  }
}

// ─── Exécution ────────────────────────────────────────────────────────────────

if (require.main === module) {
  main().catch((err) => {
    console.error(`\n${C.red}${SYM.fail} Erreur fatale au lancement :${C.reset}`, err.message || err);
    process.exit(1);
  });
}

// ─── Exports pour les tests ───────────────────────────────────────────────────

export {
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
  reuseIfHealthy,
  hmrSocketHealthy,
  reclaimOwnInstance,
  getVersion,
  banner,
  checkNodeVersion,
  checkEnvironment,
  verifyNeonConnection,
  runDrizzleMigrate,
  checkDatabaseAndMigrations,
  checkDwwm,
  launchServer,
  waitForReady,
  openBrowser,
  setupGracefulShutdown,
  printSummary,
  printFailureSummary,
  loadConfig,
  main,
  // Types
  type StepStatus,
  type StepResult,
  type ServerLaunchResult,
};
