/**
 * Spec 060 / T030 — politique de l'agent OS Windows (US4, FR-009/FR-015).
 *
 * Module PUR : il DÉCIDE si une action `os.*` est licite, sa classe de
 * risque et son niveau de confirmation — il n'exécute rien. L'exécution
 * réelle est le sidecar (T031) ; ce module est le JUGE appelé avant toute
 * proposition et avant toute exécution.
 *
 * Trois classes (FR-015 : « chaque classe d'action a son scope et son
 * niveau de confirmation ») :
 *   - `read`   : os.file.read — lecture bornée, confirmation #09 standard ;
 *   - `open`   : os.app.open — lancer une app déclarée, #09 standard ;
 *   - `type`   : os.ui.type  — saisie clavier dans une fenêtre, confirmation
 *                RENFORCÉE (injection UI = surface à risque maximale).
 *
 * DENY-LIST ABSOLUE (FR-015 : suppression de masse, credentials,
 * exfiltration) — vérifiée AVANT toute autre règle, aucun niveau de
 * confirmation ne la lève :
 *   - chemins credentials/secrets (clés privées, .env, magasins de
 *     navigateurs, wallets, stores OS) ;
 *   - applications shell/interpréteurs/admin (cmd, powershell, wscript,
 *     mshta, regedit, taskkill…) — pas d'exécution de commandes déguisée ;
 *   - contenu de saisie à motif dangereux (commandes système, formatage,
 *     suppression en masse, lignes de commande shell).
 *
 * Normalisation : chemins `\` → `/`, minuscules — une deny-list qui rate
 * une casse ou un séparateur n'est pas une deny-list.
 */
import type { VoiceTool } from "./catalog-voice";

export type OsActionClass = "read" | "open" | "type";
export type OsRiskLevel = "standard" | "reinforced";

export const OS_INTENT_CLASS: Record<string, OsActionClass> = {
  "os.file.read": "read",
  "os.window.list": "read",
  "os.app.open": "open",
  "os.ui.type": "type",
  "os.ui.key": "type",
};

/** Niveau de confirmation par classe — `type` exige la confirmation renforcée (US4.2). */
export const OS_RISK_BY_CLASS: Record<OsActionClass, OsRiskLevel> = {
  read: "standard",
  open: "standard",
  type: "reinforced",
};

// ── Deny-list : chemins credentials/secrets ────────────────────────────────
// Chaque motif est testé sur le chemin NORMALISÉ (minuscules, `/`).
const PATH_DENY_PATTERNS: readonly RegExp[] = [
  /(^|\/)\.env(\.|$)/,                       // fichiers d'environnement
  /\.pem$/, /\.key$/, /\.p12$/, /\.pfx$/, /\.kdbx$/, // clés et coffres
  /id_rsa|id_ed25519|id_ecdsa/,              // clés SSH
  /(^|\/)\.ssh\//, /(^|\/)\.aws\//, /(^|\/)\.gnupg\//, /(^|\/)\.azure\//,
  /credentials?\.json/, /secrets?\.(json|ya?ml|env)/,
  /wallet|seed.?phrase|mnemonic/,            // crypto
  /login data|cookies|web data|history$/,    // magasins navigateur
  /ntuser\.(dat|log)|sam$|system32\/config/, // stores OS / SAM
  /appdata\/[^/]*(chrome|edge|firefox|brave|opera)/, // profils navigateurs (toute donnée sensible)
];

// ── Deny-list : applications (noms normalisés, minuscules) ────────────────
const APP_DENY_EXACT = new Set([
  "cmd", "cmd.exe", "powershell", "powershell.exe", "pwsh", "pwsh.exe",
  "wscript", "wscript.exe", "cscript", "cscript.exe", "mshta", "mshta.exe",
  "regedit", "regedit.exe", "reg", "reg.exe", "taskkill", "taskkill.exe",
  "bcdedit", "bcdedit.exe", "diskpart", "diskpart.exe", "vssadmin", "vssadmin.exe",
  "format", "format.com", "cipher", "cipher.exe", "netsh", "netsh.exe",
  "schtasks", "schtasks.exe", "runas", "runas.exe", "psexec", "psexec.exe",
  "wmic", "wmic.exe", "certutil", "certutil.exe", "bitsadmin", "bitsadmin.exe",
]);

// ── Deny-list : contenu de saisie UI (motifs dangereux dans le texte) ──────
const TYPE_DENY_PATTERNS: readonly RegExp[] = [
  /ctrl\s*\+\s*(alt|shift)\s*\+\s*del/i,          // Ctrl+Alt+Del — de toute façon non tapable
  /\b(format|diskpart|bcdedit|vssadmin|cipher\s*\/w|sfc\s*\/scannow)\b/i,
  /\b(del|erase|rd|rmdir)\s+\/[sq]/i,              // suppressions en masse
  /\b(shutdown|restart-computer|stop-computer)\b/i,
  /https?:\/\/[^\s]+\|/i,                          // pipe curl|sh classique
  /\b(curl|wget|invoke-webrequest|iwr)\b[^\n]*\|/i, // téléchargement pipé
];

function normalizePath(p: string): string {
  return p.replace(/\\/g, "/").toLowerCase();
}

// ── specs/065 FR-003 : touches autorisées pour `os.ui.key` ────────────────
// Liste FERMÉE — miroir de la VK map du sidecar (défense en profondeur :
// la policy refuse avant #09, le sidecar re-valide avant SendInput).
export const OS_UI_KEYS = [
  "enter", "tab", "esc", "backspace", "delete", "space",
  "up", "down", "left", "right", "home", "end", "pageup", "pagedown",
] as const;
export type OsUiKey = (typeof OS_UI_KEYS)[number];

export interface OsEvaluation {
  ok: boolean;
  /** Raison du refus — nommée, jamais silencieuse. */
  reason?: string;
  /** Classe d'action si ok — pilote scope + confirmation. */
  actionClass?: OsActionClass;
  riskLevel?: OsRiskLevel;
  /** `reinforced` = la confirmation #09 standard ne suffit pas (T032). */
  requiresReinforcedConfirmation?: boolean;
}

function denyPathReason(path: string): string | null {
  const n = normalizePath(path);
  if (PATH_DENY_PATTERNS.some((re) => re.test(n))) {
    return "chemin protégé (credentials, secrets ou magasin sensible) — lecture refusée par la deny-list";
  }
  return null;
}

function denyAppReason(app: string): string | null {
  const n = app.trim().toLowerCase().replace(/\.exe$/, "");
  // Chemin absolu : le nom exact ne suffit pas — le sidecar résoudrait
  // « C:\Windows\System32\...\powershell.exe » sans jamais matcher la
  // deny-list. On juge aussi le basename normalisé.
  const base = n.split(/[\\/]/).pop() ?? n;
  for (const candidate of [n, base]) {
    if (APP_DENY_EXACT.has(candidate) || APP_DENY_EXACT.has(`${candidate}.exe`)) {
      return `application « ${app} » est shell/admin — lancement refusé par la deny-list`;
    }
  }
  return null;
}

function denyTypeReason(text: string): string | null {
  if (TYPE_DENY_PATTERNS.some((re) => re.test(text))) {
    return "contenu de saisie à motif dangereux (commande système, suppression ou exfiltration) — refusé par la deny-list";
  }
  return null;
}

/**
 * Juge une action `os.*` DÉJÀ validée par le catalogue (params présents,
 * bornes respectées). Ordre : deny-list absolue → classe → niveau de
 * confirmation. `tool` doit être un intent `os.*` — tout autre intent
 * n'est pas du ressort de ce module.
 */
export function evaluateOsAction(tool: VoiceTool, params: Record<string, string>): OsEvaluation {
  const actionClass = OS_INTENT_CLASS[tool.id];
  if (!actionClass) return { ok: false, reason: `intent hors agent OS : ${tool.id}` };

  if (actionClass === "read") {
    const path = params.path ?? "";
    const denied = denyPathReason(path);
    if (denied) return { ok: false, reason: denied };
  } else if (actionClass === "open") {
    const denied = denyAppReason(params.app ?? "");
    if (denied) return { ok: false, reason: denied };
  } else if (actionClass === "type") {
    if (tool.id === "os.ui.key") {
      // specs/065 : touche en liste fermée + fenêtre cible exigée — jamais
      // de vk arbitraire, jamais de frappe dans le vide.
      const key = (params.key ?? "").trim().toLowerCase();
      if (!(OS_UI_KEYS as readonly string[]).includes(key)) {
        return { ok: false, reason: `touche hors liste fermée : « ${params.key ?? ""} » (autorisées : ${OS_UI_KEYS.join(", ")})` };
      }
      if (!params.app || params.app.trim().length === 0) {
        return { ok: false, reason: "os.ui.key exige la fenêtre cible (paramètre app) — jamais de touche dans le vide" };
      }
    } else {
      const denied = denyTypeReason(params.text ?? "");
      if (denied) return { ok: false, reason: denied };
      // `os.ui.type` vise une fenêtre : sans cible nommée, la frappe irait
      // dans le vide ou la fenêtre active — jamais deviné.
      if (!params.app || params.app.trim().length === 0) {
        return { ok: false, reason: "os.ui.type exige la fenêtre cible (paramètre app) — jamais de frappe dans le vide" };
      }
    }
  }

  const riskLevel = OS_RISK_BY_CLASS[actionClass];
  return {
    ok: true,
    actionClass,
    riskLevel,
    requiresReinforcedConfirmation: riskLevel === "reinforced",
  };
}
