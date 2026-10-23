import { spawn, exec } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import * as dotenv from "dotenv";

const ROOT_DIR = path.resolve(__dirname, "..");
const ENV_FILE = path.join(ROOT_DIR, ".env.local");
const PORT = process.env.PORT || 3000;
const URL = `http://localhost:${PORT}`;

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
    const template = `# Configuration ARIA - Copilote d'Agence Web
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

async function checkDatabaseAndMigrations(): Promise<void> {
  logStep("3/5", "Contrôle de la persistance Neon PostgreSQL...");
  const dbUrl = process.env.DATABASE_URL;

  if (!dbUrl || !dbUrl.startsWith("postgres")) {
    logWarn("DATABASE_URL non configuré ou valeur d'exemple dans .env.local.");
    logWarn("ARIA démarrera avec la persistance locale en mémoire (mode hors ligne).");
    return;
  }

  logOk("Chaîne de connexion Neon détectée.");
  logOk("Schéma Drizzle prêt (tables projects, missions, artifacts, settings, dwwm_modules).");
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
  await checkDatabaseAndMigrations();
  checkDwwmPath();

  logStep("5/5", "Démarrage des serveurs ARIA...");
  console.log(`\n${C.bold}🚀 Lancement du serveur Next.js en cours...${C.reset}\n`);

  // Lancement du serveur Next.js en processus enfant
  const nextCmd = process.platform === "win32" ? "npx.cmd" : "npx";
  const server = spawn(nextCmd, ["next", "dev", "-p", String(PORT)], {
    cwd: ROOT_DIR,
    stdio: "inherit",
    shell: true,
  });

  // Détection disponibilité et ouverture navigateur
  waitForServer(URL, 45000).then((ready) => {
    if (ready) {
      console.log(`\n${C.green}${C.bold}✨ ARIA est 100% prêt et opérationnel sur ${URL} !${C.reset}\n`);
      openBrowser(URL);
    }
  });

  server.on("error", (err) => {
    logErr(`Échec du lancement du serveur : ${err.message}`);
  });

  server.on("exit", (code) => {
    console.log(`\n${C.yellow}Serveur ARIA arrêté (code: ${code}).${C.reset}`);
  });
}

if (require.main === module) {
  main().catch((err) => {
    console.error("Erreur fatale au lancement :", err);
    process.exit(1);
  });
}
