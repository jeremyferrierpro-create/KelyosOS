# Product Guidelines: Aria (AI Operating System)

## Voice and Tone
- **Hybride : Rigoureux sur le code et les livrables, accessible et pragmatique dans les échanges.**
- Précis, méthodique et orienté ingénierie logicielle pour l'architecture, la sécurité et la conformité.
- Clair, direct et soutenant pour le copilote business et l'organisation quotidienne.

## Design & Engineering Principles
1. **Sécurité & Confidentialité d'abord** :
   - Fin des simulations et des codes non confinés.
   - Isolation stricte des environnements d'exécution (sandbox/workers sans accès direct aux secrets).
   - Clés API et jetons sensibles cantonnés côté serveur, jamais stockés en clair dans le `localStorage`.
   - Conformité OWASP Top 10 appliquée au fil de l'eau.

2. **Rigueur DWWM & Conformité intégrée** :
   - Application systématique des standards des Titres Professionnels DWWM (Modélisation Merise/UML, REST API, TDD, Git atomique).
   - Accessibilité native (respect des 106 critères RGAA / WCAG 2.2).
   - Protection des données personnelles (RGPD / CNIL dès la conception).

3. **Esthétique & Ergonomie Premium** :
   - Interface bureau type macOS fluide, élégante et sans artefacts visuels.
   - Retours d'état clairs, micro-animations discrètes et réactivité instantanée.
   - Richesse de l'expérience utilisateur sans compromis sur la performance.

4. **Modularité & Extensibilité** :
   - Architecture découplée : Frontend Next.js, Runtime Agentique, Sandbox d'exécution, Base Neon PostgreSQL.
   - Capacité à brancher de nouveaux agents, de nouvelles compétences ou modèles LLM sans casser l'existant.
