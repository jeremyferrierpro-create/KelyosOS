# 059 — Connecteurs d'applications (catalogue MCP)

## Contexte
Audit de Jarvis-Setup-10.6 (2026-11-13) : son `mcp_catalog.json` + UI de gestion
d'applications est le modèle visé — catalogue d'apps externes (MCP stdio/HTTP,
auth oauth/token/env), ajout guidé, état honnête. Kelyos possède déjà la
passerelle `/api/connectors` (connecteurs API feature 025) — ce chantier ajoute
la couche **applications** au-dessus, sans la confondre.

## Exigences
- FR-001 : catalogue FERMÉ côté serveur, jamais d'URL/méthode/commande libre
  envoyée par le client (gouvernance existante).
- FR-002 : chaque connecteur déclaré porte id, nom, groupe, icône, description,
  kind (stdio|http), auth (oauth|token|env|none), guide, aide, badge.
- FR-003 : l'état affiché est TOUJOURS honnête : `declared` (catalogue),
  `configured` (identifiants présents en coffre), `unavailable` (probe KO) —
  jamais « connecté » sans preuve réelle.
- FR-004 : lecture sous session + portée dédiée ; aucune exécution d'outil
  applicatif dans cette phase (transport MCP = phase ultérieure).
- FR-005 : l'UI Réglages → Connecteurs liste les applications du catalogue
  avec leur état réel et leur guide — le « vide » devient un catalogue.
- FR-006 : connecteur `custom` documenté mais SANS saisie d'URL arbitraire
  en phase 1 (validation https/loopback + coffre = phase 2).

## Hors périmètre (phases suivantes)
Transport MCP stdio/HTTP, exécution d'outils, persistance par tenant des
configurations, connecteur custom effectif.
