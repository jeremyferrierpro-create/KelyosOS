# ADR-0006 — Un point de sortie unique pour les appels tiers

- **Statut** : accepté (29/10/2026) — cadre de l'unité `specs/025` · P061
- **Portée** : toutes les sorties HTTP vers un fournisseur tiers depuis ce dépôt
- **Remplace** : la pratique mesurée avant cette date — **trois** routes (`/api/chat`,
  `/api/search`, `/api/image`) sortaient avec `guard=0`, sans liste d'hôtes, sans délai, sans
  borne, et `/api/chat` pouvait dépenser la clé serveur **sans session**.

## Contexte (mesuré le 29/10/2026)

- **105** occurrences de `fetch(` dans `src/lib` + `src/app/api`, **aucun** point de passage.
- **0** usage exécutable d'`AbortSignal.timeout` dans `src/`.
- **Aucun** `middleware.ts` : la garde est portée route par route, donc une route peut l'oublier —
  et trois l'ont oubliée.
- `settings` est une table **globale** (`key` en clé primaire, `is_encrypted`, **aucune** colonne
  tenant) : une clé qui y est stockée est celle du **service**, pas d'un tenant.
- **11** clés présentes dans `.env.local` sont lues par **0** ligne de `src/`.

## Décision

1. **Un seul point de passage** pour les sorties de connecteur :
   `src/lib/connectors/gateway.ts`. Toute route qui veut joindre un tiers passe par lui.
2. **Liste fermée de déclarations** (`declarations.ts`) : hôte, méthode, délai, borne et nom de clé
   sont des **constantes**. Le client ne fournit que des paramètres déclarés et bornés — jamais
   d'URL, d'hôte, d'en-tête ni de méthode.
3. **Clés serveur uniquement.** Aucune clé d'appelant n'est relayée vers un tiers ; le chemin
   `/api/chat` refuse désormais `apiKey` et exige une session (rupture assumée, ratifiée par le
   propriétaire).
4. **`blocked` plutôt que simulé.** Fournisseur sans clé ⇒ refus qui **nomme la clé manquante**,
   sans requête sortante. Aucun repli silencieux vers un autre fournisseur.
5. **Pas de persistance en v1.** La trace (durée, taille, corrélation) est rendue et journalisée
   sans secret ; persister des requêtes d'opérateur serait un traitement non mandaté.
6. **Une portée dédiée** `connector:read`, **hors** des portées par défaut : lire une API tierce
   n'est ni `tool:execute` ni la lecture d'un domaine métier.

## Conséquences

- **Positives** : la voie mesurée se referme ; un hôte non déclaré devient inatteignable ; le délai
  et la borne existent **une fois** ; les clés présentes ont un consommateur ou une raison écrite.
- **Négatives / coûts** : une route de plus à maintenir ; le mode « bring your own key » de
  l'Assistant **disparaît** (une clé dans le navigateur est un secret exposé) ; un client hors
  cockpit qui appelait `/api/search` ou `/api/image` sans session sera refusé.
- **Neutres** : aucun moteur n'est relevé au catalogue par cette décision (`#20` reste
  `SCAFFOLDED`/`NOT_PROVEN`, `#28` ne monte que si sa preuve live passe).

## Alternatives rejetées

| alternative | pourquoi rejetée |
|---|---|
| Un `middleware.ts` seul | il garde l'accès, pas la **destination** : un anonyme devenu authentifié pourrait toujours viser n'importe quel hôte |
| Garder le BYOK navigateur | la clé d'un opérateur transiterait par la page et par nos journaux : c'est exactement ce que la mesure a trouvé d'exposable |
| Laisser `/api/chat` hors périmètre | la fuite mesurée (dépense anonyme de la clé du service) resterait ouverte, seulement documentée |
| Persister les appels pour l'audit | des paramètres de recherche d'opérateur en base sans mandat : coût de conformité supérieur au bénéfice, pour une unité qui n'a pas encore de besoin prouvé |
