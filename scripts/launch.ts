import { spawn, exec } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import * as dotenv from "dotenv";
import { neon } from "@neondatabase/serverless";
import { scanDwwmDirectory, syncDwwmToDatabase } from "../src/lib/dwwm/scanner";

const ROOT_DIR = path.resolve(__dirname, "..");
const ENV_FILE = path.join(ROOT_DIR, ".env.local");
const PORT = process.env.PORT || 3000;
// Phase 4G (Objectif A) : verrouiller le lien du serveur de dev sur la boucle locale.
// `next dev` se lie par défaut à 0.0.0.0 (toutes interfaces), ce qui expose l'émission
// de session démo au LAN. On lie explicitement à 127.0.0.1 ; le développeur qui a
// réellement besoin d'exposer le serveur (test mobile, etc.) peut opter expressément
// pour une autre interface via KELYOS_DEV_HOST, en connaissance de cause.
const BIND_HOST = process.env.KELYOS_DEV_HOST || "127.0.0.1";
const URL = `http://${BIND_HOST}:${PORT}`;

// Couleurs ANSI pour un affichage terminal élégant
const C = {
  reset: "\x1b[0m",
  bold: "\x1b[1m",
  cyan: "\x1b[36m",
  green: "\x1b[32m",
  yellow: "\x1b[33m",
  magenta: "\x1b[35m",
  blue: "\x1b[34m",
  red: "\x1b[31m",
};

function banner() {
  console.log(`
${C.cyan}${C.bold}╔══════════════════════════════════════════════════════════════════════════╗
║                                                                          ║
║     █████╗ ██████╗ ██╗ █████╗     ██████╗ ███████╗                       ║
║    ██╔══██╗██╔══██╗██║██╔══██╗   ██╔═══██╗██╔════╝                       ║
║    ███████║██████╔╝██║███████║   ██║   ██║███████╗                       ║
║    ██╔══██║██╔══██╗██║██╔══██║   ██║   ██║╚════██║                       ║
║    ██║  ██║██║  ██║██║██║  ██║   ╚██████╔╝███████║                       ║
║    ╚═╝  ╚═╝╚═╝  ╚═╝╚═╝╚═╝  ╚═╝    ╚═════╝ ╚══════╝                       ║
║                                                                          ║
║   ${C.magenta}Copilote d'Agence Web & AGI Personnelle (Pipeline DWWM)${C.cyan}                ║
║   ${C.blue}Next.js 16 · Neon PostgreSQL · Drizzle ORM · Multi-Agents${C.cyan}             ║
╚══════════════════════════════════════════════════════════════════════════╝${C.reset}
`);
}

function logStep(step: string, desc: string) {
  console.log(`${C.cyan}[${step}]${C.reset} ${C.bold}${desc}${C.reset}`);
}

function logOk(msg: string) {
  console.log(`  ${C.green}✓${C.reset} ${msg}`);
}

function logWarn(msg: string) {
  console.log(`  ${C.yellow}⚠${C.reset} ${msg}`);
}

function logErr(msg: string) {
  console.log(`  ${C.red}✗${C.reset} ${msg}`);
}

async function checkNodeVersion(): Promise<boolean> {
  logStep("1/5", "Vérification de l'environnement d'exécution Node.js...");
  const version = process.version;
  const major = parseInt(version.replace("v", "").split(".")[0], 10);
  if (major < 20) {
    logErr(`Node.js v20+ requis. Version actuelle détectée : ${version}`);
    return false;
  }
  logOk(`Node.js ${version} détecté (compatible Next.js 16 & Drizzle).`);
  return true;
}

function checkEnvironment(): boolean {
  logStep("2/5", "Vérification du fichier de configuration (.env.local)...");

  if (!fs.existsSync(ENV_FILE)) {
    logWarn("Fichier .env.local absent. Création du modèle initial...");
    const template = `# Configuration KelyOS - Copilote d'Agence Web
# Base de données Neon PostgreSQL (Serverless)
DATABASE_URL="postgresql://user:password@ep-sample-pooler.eu-central-1.aws.neon.tech/neondb?sslmode=require"

# Pipeline de formation DWWM (Dossier local de cours)
DWWM_FORMATION_PATH="D:\\\\FORMATION\\\\"

# Clés d'API (Optionnel - gérées côté serveur)
OPENAI_API_KEY=""
ANTHROPIC_API_KEY=""
DEEPSEEK_API_KEY=""
`;
    fs.writeFileSync(ENV_FILE, template, "utf8");
    logOk("Modèle .env.local créé à la racine du projet.");
  } else {
    logOk("Fichier .env.local présent.");
  }

  dotenv.config({ path: ENV_FILE });
  return true;
}

function runDrizzleMigrate(): Promise<boolean> {
  return new Promise((resolve) => {
    // Invoque directement le binaire Drizzle Kit (évite toute dépendance npx/PATH)
    const bin = path.join(ROOT_DIR, "node_modules", "drizzle-kit", "bin.cjs");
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

async function checkDatabaseAndMigrations(): Promise<boolean> {
  logStep("3/5", "Contrôle & préparation de la persistance Neon PostgreSQL...");
  const dbUrl = process.env.DATABASE_URL;

  if (!dbUrl || !dbUrl.startsWith("postgres")) {
    logErr("DATABASE_URL absent ou invalide dans .env.local.");
    logWarn("KelyOS démarrera en MODE HORS-LIGNE (cache navigateur uniquement, aucune persistance Neon).");
    logWarn("Pour activer la persistance 100% Neon, ajoutez dans .env.local :");
    logWarn('  DATABASE_URL="postgresql://user:pass@ep-xxxx-pooler.region.aws.neon.tech/neondb?sslmode=require"');
    return false;
  }

  logOk("Chaîne de connexion Neon détectée.");

  // 1) Healthcheck réel : SELECT 1
  if (!(await verifyNeonConnection(dbUrl))) {
    logErr("Vérifiez la chaîne DATABASE_URL, le réseau et que le projet Neon est démarré.");
    logWarn("Démarrage en mode hors-ligne (sans migrations).");
    return false;
  }
  logOk("Connexion Neon vérifiée (SELECT 1).");

  // 2) Application réelle des migrations
  logStep("3/5", "Application des migrations Drizzle (drizzle-kit migrate)...");
  const migrated = await runDrizzleMigrate();
  if (!migrated) {
    logErr("Échec des migrations Drizzle. Schéma non appliqué — corrigez puis relancez `npm run launch`.");
    return false;
  }
  logOk("Migrations appliquées (projects, missions, artifacts, agent_logs, settings, dwwm_modules).");

  // Peupler le référentiel DWWM dans Neon + indexer le corpus D:\FORMATION\
  try {
    const scan = await scanDwwmDirectory();
    logOk(
      scan.isAccessible
        ? `Corpus DWWM scanné : ${scan.totalFilesFound} fichier(s) indexé(s) dans ${scan.sourceDirectory}`
        : `Corpus DWWM non accessible (${scan.sourceDirectory}) — référentiel canonique utilisé.`,
    );
    const synced = await syncDwwmToDatabase();
    logOk(`Référentiel DWWM synchronisé vers Neon (${synced} compétence(s) insérée(s)).`);
  } catch (err) {
    logWarn(`Synchronisation DWWM non critique : ${(err as Error).message}`);
  }

  return true;
}

function checkDwwmPath(): void {
  logStep("4/5", "Vérification du pipeline de formation DWWM...");
  const dwwmPath = process.env.DWWM_FORMATION_PATH || "D:\\FORMATION\\";
  if (fs.existsSync(dwwmPath)) {
    logOk(`Dossier DWWM accessible : ${dwwmPath}`);
  } else {
    logWarn(`Dossier DWWM non monté sur ${dwwmPath}. Le référentiel canonique (AT1/AT2) sera utilisé.`);
  }
}

async function waitForServer(url: string, timeoutMs: number = 60000): Promise<boolean> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(url);
      if (res.status < 500) return true;
    } catch {
      // Le serveur n'est pas encore prêt
    }
    await new Promise((r) => setTimeout(r, 800));
  }
  return false;
}

function openBrowser(url: string) {
  const cmd = process.platform === "win32" ? `start ${url}` : process.platform === "darwin" ? `open ${url}` : `xdg-open ${url}`;
  exec(cmd, (err) => {
    if (err) {
      logWarn(`Impossible d'ouvrir automatiquement le navigateur. Rendez-vous sur : ${url}`);
    } else {
      logOk(`Navigateur ouvert sur ${url}`);
    }
  });
}

async function main() {
  banner();

  const nodeOk = await checkNodeVersion();
  if (!nodeOk) {
    process.exit(1);
  }

  checkEnvironment();
  const dbReady = await checkDatabaseAndMigrations();
  checkDwwmPath();

  logStep("5/5", "Démarrage des serveurs KelyOS...");
  console.log(`\n${C.bold}🚀 Lancement du serveur Next.js en cours...${C.reset}\n`);

  // Lancement du serveur Next.js en processus enfant
  const nextCmd = process.platform === "win32" ? "npx.cmd" : "npx";
  const server = spawn(nextCmd, ["next", "dev", "-H", BIND_HOST, "-p", String(PORT)], {
    cwd: ROOT_DIR,
    stdio: "inherit",
    shell: true,
  });

  // Détection disponibilité et ouverture navigateur
  waitForServer(URL, 45000).then((ready) => {
    if (ready) {
      const mode = dbReady
        ? "100% branchée à Neon (persistance active)"
        : "en mode HORS-LIGNE (ajoutez DATABASE_URL puis relancez pour activer Neon)";
      console.log(`\n${C.green}${C.bold}✨ KelyOS est prête et opérationnel sur ${URL} !${C.reset} — ${mode}\n`);
      openBrowser(URL);
    }
  });

  server.on("error", (err) => {
    logErr(`Échec du lancement du serveur : ${err.message}`);
  });

  server.on("exit", (code) => {
    console.log(`\n${C.yellow}Serveur KelyOS arrêté (code: ${code}).${C.reset}`);
  });
}

if (require.main === module) {
  main().catch((err) => {
    console.error("Erreur fatale au lancement :", err);
    process.exit(1);
  });
}
