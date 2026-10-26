<!-- BEGIN:nextjs-agent-rules -->
# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` before writing any code. Heed deprecation notices.
<!-- END:nextjs-agent-rules -->

# Système de spécification canonique : GitHub Spec Kit

Depuis le 26 octobre 2026, **Spec Kit est la source de vérité unique** pour
spécifications, plans et tâches de ce dépôt. L'ancien système `conductor/` est
archivé dans `archive/conductor/` (référence historique — ne plus alimenter).

- Index canonique de l'état du projet : `specs/REGISTRE.md` — toute question
  « où en est le projet ? » se répond là. À compter de la phase 17, toute unité
  de travail DOIT naître comme feature Spec Kit (`/speckit.specify`) puis être
  inscrite dans `specs/REGISTRE.md` avant `/speckit.plan` (règle d'admission FR-004).
- Artefacts Spec Kit : `.specify/` (templates, scripts PowerShell, workflows, memory)
- Commandes agent : fichiers `speckit.*.md` dans `.agent/workflows/`
- Ordre canonical : `/speckit.constitution` → `/speckit.specify` → `/speckit.clarify` (optionnel) → `/speckit.plan` → `/speckit.tasks` → `/speckit.analyze` (optionnel) → `/speckit.implement` → `/speckit.converge`
- Les contraintes gouvernance en vigueur (atomicité des transitions, pas de relance
  automatique, isolation tenant, pas de commit/push sans demande explicite) restent
  supérieures et doivent être encodées dans la constitution Spec Kit.
