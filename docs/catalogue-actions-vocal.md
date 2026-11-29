# Catalogue d'actions vocales — référence générée

> Généré par `scripts/audit-voice-catalog.ts` le 2026-11-29 — ne pas éditer à la main (specs/072 FR-001).
>
> 36 actions · 15 apps du dock · catalogue vocal fermé (54 intents déclarés).

## Apps et actions

### Dashboard (`dashboard`)

| Action | Accès | Canal | Route | Statut |
|---|---|---|---|---|
| `notif.list` | read | api | `GET /api/notifications` | local (*:read + audit) |

### Espaces (`workspaces`)

| Action | Accès | Canal | Route | Statut |
|---|---|---|---|---|
| `workspace.list` | read | api | `GET /api/projects` | local (*:read + audit) |
| `project.create` | write | api | `POST /api/projects` | governed (#09) |

### CRM (`crm`)

| Action | Accès | Canal | Route | Statut |
|---|---|---|---|---|
| `crm.contact.list` | read | api | `GET /api/crm/contacts` | local (*:read + audit) |
| `crm.contact.create` | write | api | `POST /api/crm/contacts` | governed (#09) |
| `crm.pipeline.summary` | read | api | `GET /api/crm/pipeline` | local (*:read + audit) |

### ERP (`erp`)

| Action | Accès | Canal | Route | Statut |
|---|---|---|---|---|
| `erp.invoice.list` | read | api | `GET /api/erp/documents` | local (*:read + audit) |
| `erp.finance.summary` | read | api | `GET /api/erp/finance` | local (*:read + audit) |

### Code Runner (`code`)

- **NOT_APPLICABLE** : runner 100% client (Code.tsx sans fetch) — aucun état persisté côté API ; seule app.open s'applique

### Terminal (`terminal`)

- **NOT_APPLICABLE** : session shell non persistée ; l'exécution relève des intents os.* (governed) — pas de lecture

### Files (`files`)

| Action | Accès | Canal | Route | Statut |
|---|---|---|---|---|
| `files.list` | read | api | `GET /api/artifacts` | local (*:read + audit) |
| `file.write` | write | api | `POST /api/artifacts` | governed (#09) |

### Notes (`notes`)

| Action | Accès | Canal | Route | Statut |
|---|---|---|---|---|
| `note.list` | read | api | `GET /api/artifacts` | local (*:read + audit) |
| `note.create` | write | api | `POST /api/artifacts` | governed (#09) |

### Agenda (`calendar`)

| Action | Accès | Canal | Route | Statut |
|---|---|---|---|---|
| `calendar.list` | read | api | `GET /api/calendar` | local (*:read + audit) |
| `calendar.event.create` | write | api | `POST /api/calendar` | governed (#09) |

### Settings (`settings`)

| Action | Accès | Canal | Route | Statut |
|---|---|---|---|---|
| `system.status` | read | api | `GET /api/voice/status` | local (*:read + audit) |

### Diagrammes (`diagrammes`)

| Action | Accès | Canal | Route | Statut |
|---|---|---|---|---|
| `diagram.list` | read | api | `GET /api/artifacts` | local (*:read + audit) |

### Maquettes (`maquettes`)

| Action | Accès | Canal | Route | Statut |
|---|---|---|---|---|
| `mockup.list` | read | api | `GET /api/artifacts` | local (*:read + audit) |

### Mail (`mail`)

| Action | Accès | Canal | Route | Statut |
|---|---|---|---|---|
| `mail.list` | read | api | `GET /api/mail/messages` | local (*:read + audit) |
| `mail.read` | read | api | `GET /api/mail/messages` | local (*:read + audit) |
| `mail.reply` | write | api | `POST /api/mail/reply` | governed (#09) |

### Atelier (`production`)

| Action | Accès | Canal | Route | Statut |
|---|---|---|---|---|
| `dev.git.status` | read | api | `GET /api/dev/git/status` | local (*:read + audit) |
| `dev.db.schema` | read | api | `GET /api/dev/db/schema` | local (*:read + audit) |
| `dev.files.list` | read | api | `GET /api/dev/files` | local (*:read + audit) |
| `dev.envs.status` | read | api | `GET /api/dev/envs` | local (*:read + audit) |
| `dev.ops.status` | read | api | `GET /api/dev/ops` | local (*:read + audit) |
| `dev.envs.action` | write | api | `POST /api/dev/envs` | governed (#09) |
| `dev.sandbox.run` | write | api | `POST /api/dev/sandbox` | governed (#09) |
| `memory.sensitive.remember` | write | api | `POST /api/voice/memory` | governed (#09) |
| `memory.observe.remember` | write | api | `POST /api/voice/memory` | governed (#09) |
| `skill.search` | read | api | `GET /api/skills` | local (*:read + audit) |
| `atelier.status` | read | atelier-voice | `POST /api/atelier/voice` | local (*:read + audit) |
| `atelier.list` | read | atelier-voice | `POST /api/atelier/voice` | local (*:read + audit) |
| `atelier.pdf` | read | atelier-voice | `POST /api/atelier/voice` | local (*:read + audit) |
| `atelier.step.run` | write | atelier-voice | `POST /api/atelier/voice/apply` | governed (#09) |
| `atelier.doc.gen` | write | atelier-voice | `POST /api/atelier/voice/apply` | governed (#09) |
| `atelier.deliver` | write | atelier-voice | `POST /api/atelier/voice/apply` | governed (#09) |

### Dev (`dev`)

- **NOT_APPLICABLE** : actions dev.* déclarées sous app « production » (Atelier) — l'app Dev du dock est un alias UI sans registre propre (documenté, non migré : specs/072)

## Intents transverses (hors APP_ACTIONS)

- `catalog.describe` (systeme, local) — Répond depuis le catalogue réel ce que la voix peut faire — globalement ou pour une app du dock (« q
- `chat.local` (conversation, local) — Réponse conversationnelle via le cerveau Ollama configuré (salutations, questions, demandes) — 16/11
- `briefing.read` (systeme, local) — Lit le briefing ou débriefing persisté du jour et l'affiche (overlay + énonciation).
- `briefing.generate` (systeme, local) — Génère une nouvelle version du briefing/débriefing (artefact persisté, historisé).
- `memory.remember` (mémoire, local) — Mémorise un fait pour la session (« souviens-toi que … »).
- `memory.forget` (mémoire, local) — Oublie un fait mémorisé.
- `memory.list` (mémoire, local) — Liste les faits mémorisés.
- `web.search` (recherche, governed) — Recherche web — serpapi/google via /api/search (connecteur déclaré, clé serveur).
- `app.open` (applications, local) — Ouvre une application INTERNE du bureau Kelyos (mail, agenda, CRM, ERP, fichiers, notes, production,
- `app.close` (applications, local) — Ferme la fenêtre d'une application INTERNE du bureau Kelyos (mail, agenda, CRM, ERP, fichiers, notes
- `os.app.open` (applications, governed) — Ouvre un programme EXTERNE du poste via l'agent OS (ex. notepad, chrome) — exige os:execute et #09.
- `os.file.read` (fichiers, governed) — Lit un fichier autorisé (périmètre borné, deny-list credentials).
- `os.ui.type` (applications, governed) — Tape un texte borné dans une fenêtre désignée (pywinauto — confirmation renforcée).
- `os.window.list` (applications, governed) — Liste les fenêtres visibles du poste (titres bornés, filtre optionnel) — lecture OS.
- `os.ui.key` (applications, governed) — Envoie UNE touche bornée (enter, tab, esc, backspace, flèches, espace…) dans une fenêtre désignée — 
- `mcp.connector.call` (applications, declared) — Appelle un outil d'un connecteur MCP déclaré (Gmail, Notion, GitHub…) — catalogue appconnectors.
- `consent.resolve` (systeme, local) — Résout la proposition #09 en attente après un « oui » (approve) ou « non » (deny) de l'utilisateur.
- `system.info` (systeme, local) — État des moteurs locaux (llama-server, Ollama, VAD) — lecture seule.
