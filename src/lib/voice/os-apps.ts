/**
 * KelyOS — inventaire déclaré des applications pilotables (specs/065 FR-002).
 *
 * Module PUR : `OS_APP_TARGETS` recense les cibles de lancement connues —
 * alias vocaux FR → chaîne passée à `os.startfile` côté sidecar. La
 * résolution se fait CÔTÉ SERVEUR (route /api/os/execute) avant transport ;
 * un nom inconnu est rendu tel quel (passthrough — comportement antérieur
 * conservé, D2 : pas d'allowlist dure en v1, la deny-list os-policy reste
 * absolue et est re-jugée sur la cible résolue).
 *
 * `launch` = cible `os.startfile` : exe, App Paths, PATH Windows ou chemin
 * absolu vérifié — JAMAIS de ligne de commande (le sidecar utilise
 * os.startfile, sans shell).
 *
 * `installed` — audit T102 (17/11/2026) sur le poste réel : App Paths
 * (HKLM/HKCU), PATH (`where`) et Start Menu inventoriés. `true` = cible
 * vérifiée résolvable ; `false` = non installée — l'alias vocal reste
 * résolu (le sidecar échouera honnêtement) mais le lanceur dock ne la
 * propose JAMAIS (FR-006 : pas de lanceur vers une app absente).
 */

export type OsAppKind = "browser" | "ide" | "design" | "api" | "system" | "autre";

export interface OsAppTarget {
  id: string;
  label: string;
  /** Noms parlés acceptés (déjà normalisés : minuscules, sans accents). */
  aliases: readonly string[];
  /** Cible `os.startfile` — exe, App Paths, PATH ou chemin absolu vérifié. */
  launch: string;
  kind: OsAppKind;
  /** Audit T102 : installée et résolvable sur CE poste (17/11/2026). */
  installed?: boolean;
}

export const OS_APP_TARGETS: readonly OsAppTarget[] = [
  // ── navigateurs ──
  { id: "chrome", label: "Google Chrome", aliases: ["chrome", "google chrome", "chromium"], launch: "chrome", kind: "browser", installed: false },
  { id: "edge", label: "Microsoft Edge", aliases: ["edge", "microsoft edge", "msedge"], launch: "msedge", kind: "browser", installed: true },
  { id: "firefox", label: "Firefox", aliases: ["firefox", "mozilla"], launch: "firefox", kind: "browser", installed: false },
  // ── IDE / dev (chemins absolus : `code` est ambigu — Qoder IDE et VS Code
  // coexistent sur le PATH/App Paths ; le chemin mesuré lève le doute) ──
  { id: "code", label: "VS Code", aliases: ["code", "vs code", "visual studio code", "vscode", "v s code"], launch: "C:\\Users\\jerem\\AppData\\Local\\Programs\\Microsoft VS Code\\Code.exe", kind: "ide", installed: true },
  { id: "cursor", label: "Cursor", aliases: ["cursor"], launch: "cursor", kind: "ide", installed: false },
  { id: "qoder", label: "Qoder IDE", aliases: ["qoder", "qoder ide"], launch: "C:\\Users\\jerem\\AppData\\Local\\Programs\\Qoder IDE\\Qoder IDE.exe", kind: "ide", installed: true },
  { id: "antigravity", label: "Antigravity IDE", aliases: ["antigravity", "antigravity ide"], launch: "C:\\Users\\jerem\\AppData\\Local\\Programs\\Antigravity IDE\\Antigravity IDE.exe", kind: "ide", installed: true },
  { id: "opencode", label: "OpenCode", aliases: ["opencode", "open code"], launch: "C:\\Users\\jerem\\AppData\\Local\\Programs\\@opencodedesktop\\OpenCode.exe", kind: "ide", installed: true },
  { id: "intellij", label: "IntelliJ IDEA", aliases: ["intellij", "intelli j", "idea"], launch: "C:\\Program Files\\JetBrains\\IntelliJ IDEA 2026.3\\bin\\idea64.exe", kind: "ide", installed: true },
  { id: "bruno", label: "Bruno", aliases: ["bruno"], launch: "C:\\Users\\jerem\\AppData\\Local\\Programs\\Bruno\\Bruno.exe", kind: "api", installed: true },
  { id: "postman", label: "Postman", aliases: ["postman"], launch: "postman", kind: "api", installed: false },
  // ── design / modélisation ──
  { id: "figma", label: "Figma", aliases: ["figma"], launch: "figma", kind: "design", installed: false },
  { id: "staruml", label: "StarUML", aliases: ["staruml", "star uml"], launch: "C:\\Program Files\\StarUML\\StarUML.exe", kind: "design", installed: true },
  // ── poste / infra (installées, audit T102) ──
  { id: "docker", label: "Docker Desktop", aliases: ["docker", "docker desktop"], launch: "C:\\Program Files\\Docker\\Docker\\Docker Desktop.exe", kind: "autre", installed: true },
  { id: "discord", label: "Discord", aliases: ["discord"], launch: "C:\\Users\\jerem\\AppData\\Local\\Discord\\Discord.exe", kind: "autre", installed: true },
  { id: "ollama", label: "Ollama", aliases: ["ollama"], launch: "C:\\Users\\jerem\\AppData\\Local\\Programs\\Ollama\\ollama app.exe", kind: "autre", installed: true },
  { id: "xampp", label: "XAMPP Control Panel", aliases: ["xampp"], launch: "C:\\xampp\\xampp-control.exe", kind: "autre", installed: true },
  { id: "laragon", label: "Laragon", aliases: ["laragon"], launch: "C:\\laragon\\laragon.exe", kind: "autre", installed: true },
  { id: "virtualbox", label: "Oracle VM VirtualBox", aliases: ["virtualbox", "virtual box", "vm virtualbox"], launch: "C:\\Program Files\\Oracle\\VirtualBox\\VirtualBox.exe", kind: "autre", installed: true },
  { id: "gitbash", label: "Git Bash", aliases: ["git bash", "gitbash"], launch: "C:\\Program Files\\Git\\git-bash.exe", kind: "autre", installed: true },
  { id: "wt", label: "Terminal Windows", aliases: ["terminal windows", "windows terminal", "wt"], launch: "C:\\Users\\jerem\\AppData\\Local\\Microsoft\\WindowsApps\\wt.exe", kind: "autre", installed: true },
  // ── système ──
  { id: "notepad", label: "Bloc-notes", aliases: ["notepad", "bloc-notes", "bloc notes", "le bloc notes"], launch: "notepad", kind: "system", installed: true },
  { id: "calc", label: "Calculatrice", aliases: ["calc", "calculatrice", "calculator"], launch: "calc", kind: "system", installed: true },
  { id: "explorer", label: "Explorateur de fichiers", aliases: ["explorer", "explorateur", "explorateur de fichiers", "explorateur windows"], launch: "explorer", kind: "system", installed: true },
];

/** Lanceurs dock (FR-006) : uniquement les cibles auditées installées. */
export const OS_DOCK_TARGETS: readonly OsAppTarget[] = OS_APP_TARGETS.filter((t) => t.installed === true);

/** Normalisation identique à os-policy : minuscules, sans accents, espaces collapsés. */
export function normalizeOsName(s: string): string {
  return s.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/\s+/g, " ").trim();
}

export interface OsAppResolution {
  /** Cible finale pour `os.startfile` — alias résolu ou nom inchangé. */
  target: string;
  /** true si l'alias était déclaré dans OS_APP_TARGETS. */
  known: boolean;
  /** Entrée du catalogue quand `known` — pour l'audit/l'affichage. */
  entry?: OsAppTarget;
}

/**
 * Résout un nom parlé en cible de lancement. Correspondance exacte sur
 * alias normalisé, puis préfixe (« visual studio code » matche l'alias
 * « visual studio code » ; « figma desktop » matche « figma »). Un nom
 * inconnu est rendu tel quel — le sidecar répondra honnêtement si la
 * cible n'existe pas.
 */
export function resolveOsAppTarget(name: string): OsAppResolution {
  const n = normalizeOsName(name);
  if (!n) return { target: name.trim(), known: false };
  for (const entry of OS_APP_TARGETS) {
    for (const alias of entry.aliases) {
      if (n === alias || n.startsWith(`${alias} `)) {
        return { target: entry.launch, known: true, entry };
      }
    }
  }
  return { target: name.trim(), known: false };
}
