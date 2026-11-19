/**
 * Feature 059 — catalogue FERMÉ des connecteurs d'applications (spec 059, FR-001/002).
 *
 * Adapté de l'audit Jarvis-Setup-10.6 (`mcp_catalog.json`) : des applications
 * externes pilotables par MCP (stdio ou HTTP) ou par une passerelle déjà
 * gouvernée. Ce module est PUR (aucun I/O) : il déclare, il ne connecte pas.
 * L'état « connecté » n'existe pas ici — seules les phases 2/3 le produiront,
 * sur preuve réelle (FR-003).
 *
 * Règle dure : aucune URL, commande ou en-tête n'est saisissable par le client.
 * Un connecteur `custom` est déclaré mais sans saisie libre en phase 1.
 */

export type AppConnectorKind = "stdio" | "http" | "native";
export type AppConnectorAuth = "oauth" | "token" | "env" | "none";
export type AppConnectorGroup =
  | "Quotidien"
  | "Atelier Code"
  | "Maison"
  | "Automatisations"
  | "Recherche"
  | "Production"
  | "Personnalisés";

export interface AppConnector {
  id: string;
  name: string;
  group: AppConnectorGroup;
  icon: string;
  color: string;
  description: string;
  kind: AppConnectorKind;
  auth: AppConnectorAuth;
  /** État catalogue — jamais « connecté » : declared tant que rien n'est prouvé. */
  badge: string;
  guide?: string;
  help: string;
  /** Phase 2 — endpoint MCP officiel déclaré côté serveur (jamais saisi client). */
  probeUrl?: string;
  /** Phase 3 — clé lue dans le coffre serveur (env d'abord, settings chiffrés ensuite). */
  credentialKey?: string;
  /** Phase 2 — sonde stdio : commande + args déclarés serveur, JAMAIS saisis client.
   *  `{home}` est remplacé côté serveur par le dossier utilisateur (sonde initialize
   *  seule — aucun accès fichier n'est effectué). */
  probeCommand?: string;
  probeArgs?: string[];
}

export const APP_CONNECTORS: readonly AppConnector[] = [
  {
    id: "gmail",
    name: "Gmail",
    group: "Quotidien",
    icon: "G",
    color: "#ea7770",
    description: "Vos messages lus, rédigés et classés — la messagerie Kelyos couvre déjà le Gmail OAuth direct.",
    kind: "native",
    auth: "oauth",
    badge: "Déjà intégré",
    guide: "https://developers.google.com/workspace/gmail/api/reference/mcp",
    help: "La messagerie Kelyos (app Mail) gère déjà Gmail via OAuth — ce connecteur reste déclaré pour la parité des catalogues.",
  },
  {
    id: "todoist",
    name: "Todoist",
    group: "Quotidien",
    icon: "✓",
    color: "#f3867c",
    description: "Consulter et organiser vos tâches et projets.",
    kind: "http",
    auth: "oauth",
    badge: "Officiel · compte requis",
    probeUrl: "https://ai.todoist.net/mcp",
    guide: "https://developer.todoist.com/",
    help: "Serveur MCP officiel Todoist — autorisation OAuth dans le navigateur. Phase 2 : transport + probe.",
  },
  {
    id: "notion",
    name: "Notion",
    group: "Quotidien",
    icon: "N",
    color: "#dfe9ef",
    description: "Retrouver vos notes, consulter et modifier vos pages.",
    kind: "http",
    auth: "oauth",
    badge: "Officiel · compte requis",
    probeUrl: "https://mcp.notion.com/mcp",
    guide: "https://developers.notion.com/guides/mcp/overview",
    help: "Serveur MCP officiel Notion — OAuth, les droits du compte bornent les pages accessibles.",
  },
  {
    id: "github",
    name: "GitHub",
    group: "Atelier Code",
    icon: "GH",
    color: "#cad6e1",
    description: "Explorer des dépôts, consulter des problèmes, préparer des modifications.",
    kind: "http",
    auth: "token",
    badge: "Officiel · jeton requis",
    probeUrl: "https://api.githubcopilot.com/mcp/",
    credentialKey: "GITHUB_TOKEN",
    guide: "https://github.com/github/github-mcp-server",
    help: "Jeton GitHub limité aux dépôts et permissions nécessaires — jamais de jeton à droits larges.",
  },
  {
    id: "context7",
    name: "Context7",
    group: "Atelier Code",
    icon: "C7",
    color: "#9ae58b",
    description: "Consulter la documentation récente des bibliothèques de code.",
    kind: "http",
    auth: "token",
    badge: "Upstash · clé conseillée",
    probeUrl: "https://mcp.context7.com/mcp",
    credentialKey: "CONTEXT7_API_KEY",
    guide: "https://github.com/upstash/context7",
    help: "Clé Context7 pour les limites élevées — les requêtes interrogent un service en ligne.",
  },
  {
    id: "playwright",
    name: "Playwright",
    group: "Atelier Code",
    icon: "PW",
    color: "#9fd49b",
    description: "Explorer et tester un site web dans un navigateur.",
    kind: "stdio",
    auth: "none",
    badge: "Microsoft · installation locale",
    probeCommand: "npx",
    probeArgs: ["--no-install", "-y", "@playwright/mcp@latest", "--headless"],
    guide: "https://github.com/microsoft/playwright-mcp",
    help: "Serveur MCP local — peut ouvrir un navigateur et agir sur les sites visités.",
  },
  {
    id: "home_assistant",
    name: "Home Assistant",
    group: "Maison",
    icon: "⌂",
    color: "#65c9f2",
    description: "Équipements et actions domotiques que vous exposez à l'IA.",
    kind: "http",
    auth: "token",
    badge: "Officiel · à configurer",
    guide: "https://www.home-assistant.io/integrations/mcp_server/",
    help: "Activez le serveur MCP dans Home Assistant — seules les entités exposées sont accessibles.",
  },
  {
    id: "n8n",
    name: "n8n",
    group: "Automatisations",
    icon: "n8n",
    color: "#ed8d9d",
    description: "Consulter et déclencher les automatisations de votre instance.",
    kind: "http",
    auth: "token",
    badge: "Officiel · instance requise",
    guide: "https://docs.n8n.io/connect/connect-to-n8n-mcp-server/",
    help: "URL et jeton de votre instance n8n — n'exposez que les workflows souhaités.",
  },
  {
    id: "brave",
    name: "Brave Search",
    group: "Recherche",
    icon: "B",
    color: "#ffb16c",
    description: "Chercher des informations et des sources sur Internet.",
    kind: "stdio",
    auth: "env",
    badge: "Officiel · installation locale",
    probeCommand: "npx",
    probeArgs: ["--no-install", "-y", "@brave/brave-search-mcp-server"],
    credentialKey: "BRAVE_API_KEY",
    guide: "https://github.com/brave/brave-search-mcp-server",
    help: "Serveur officiel Brave + variable BRAVE_API_KEY — quotas de l'API Brave.",
  },
  {
    id: "filesystem",
    name: "Fichiers du PC",
    group: "Quotidien",
    icon: "▤",
    color: "#8ed8db",
    description: "Rechercher et lire les fichiers des dossiers que vous autorisez.",
    kind: "stdio",
    auth: "none",
    badge: "Serveur de référence · local",
    probeCommand: "npx",
    probeArgs: ["--no-install", "-y", "@modelcontextprotocol/server-filesystem", "{home}"],
    guide: "https://github.com/modelcontextprotocol/servers/tree/main/src/filesystem",
    help: "Serveur filesystem de référence — configurez uniquement les dossiers autorisés.",
  },
  {
    id: "google_workspace",
    name: "Google Workspace",
    group: "Quotidien",
    icon: "G",
    color: "#8ab5ef",
    description: "Agenda, Drive, Docs et Sheets via les serveurs MCP Google.",
    kind: "http",
    auth: "token",
    badge: "Officiel · accès anticipé",
    guide: "https://developers.google.com/workspace/guides/configure-mcp-servers",
    help: "Préversion Google — chaque produit a son serveur et son autorisation.",
  },
  {
    id: "premiere_pro",
    name: "Adobe Premiere Pro",
    group: "Production",
    icon: "Pr",
    color: "#b7a1ff",
    description: "Piloter le projet ouvert dans Premiere Pro avec votre voix et le modèle IA choisi.",
    kind: "stdio",
    auth: "none",
    badge: "Bridge MCP requis · projet ouvert",
    guide: "https://developer.adobe.com/premiere-pro/uxp/",
    help: "Nécessite un serveur MCP Premiere + son panneau bridge — les modifications demandent confirmation.",
  },
  {
    id: "capcut",
    name: "CapCut",
    group: "Production",
    icon: "CC",
    color: "#82e7e1",
    description: "Lire et monter vos projets CapCut avec le connecteur MCP local.",
    kind: "stdio",
    auth: "none",
    badge: "Projets locaux · sauvegarde CapCut fermé",
    guide: "https://github.com/LHenri88/capcut-mcp",
    help: "Modifie les fichiers du projet sans piloter la session ouverte — CapCut fermé avant sauvegarde.",
  },
  {
    id: "custom",
    name: "Mon connecteur",
    group: "Personnalisés",
    icon: "+",
    color: "#a99ce5",
    description: "Ajouter votre propre serveur MCP distant ou local.",
    kind: "http",
    auth: "token",
    badge: "Configuration avancée",
    guide: "https://modelcontextprotocol.io/docs/learn/architecture",
    help: "Phase 1 : déclaration seule — la saisie d'URL sécurisée et le coffre arrivent en phase 2/3 (https ou loopback strict).",
  },
];

export function findAppConnector(id: string): AppConnector | undefined {
  return APP_CONNECTORS.find((c) => c.id === id);
}
