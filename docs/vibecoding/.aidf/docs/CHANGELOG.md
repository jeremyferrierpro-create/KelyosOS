---
doc: CHANGELOG
status: DRAFT
version: 0.1.0
source: aidf-template
---

# CHANGELOG — vibecoding workspace (host)

Format: date — change — evidence pointer.

## 2026-10-31

- **Incident + correctif**: `aidf update` réécrivait silencieusement des
  documents VALIDATED en templates ; cause (`resync hash manifest`,
  doctor cross-check manquant) corrigée (frozen categories, test de
  régression 44/44, doctor recoupe le frontmatter) ; contenus restaurés
  intégralement. Evidence: `doc-restoration` (ce jour).
- **Réorganisation workspace** (HOST-0006): les ressources externes sont
  regroupées sous `resources/` (spec-kit, skills, superpowers,
  agent-rules-books, dictionary, MODULES, owasp-asvs) ; re-lock avec tree
  hash identiques (aucune altération de contenu).
- **Guides français livrés**: README, INSTALLATION, UTILISATION, QODER —
  embarqués désormais dans `.aidf/framework/` de chaque projet.
- **OWASP ASVS épinglé** (clone shallow, commit 9ccce0e, CC-BY-SA-4.0) —
  autorisation expresse du owner (HOST-0004).
- **Corpus enregistré**: `jeremy-web-modules` (321 documents de cours,
  index-only; STAGE/vendor/secrets exclus, jamais lus). Lock: 
  treeHash `101f33f9…`.
- **Baseline connaissance ajoutée**: `web-dev-baseline.md` + règles
  d'activation (RGPD/CNIL, SEO, Merise), dérivées des cours.
- **Commandes câblées**: `commands.test = node --test "aidf/tests/*.test.mjs"`
  (exécution réelle 43/43 → 44/44).
- **E2E réel sous AIDF**: TaskFlow (projets/taskflow), 8 phases closes,
  2 bugs réels détectés/corrigés, 23 evidence vérifiées, Spec Kit intégré.
- **Governance installée**: AIDF 0.1.0 à la racine du workspace (adaptateur
  qoder + hooks, manifest + tracking SHA-256).
