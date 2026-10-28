# Contracts — Règles de visibilité intra-tenant (A3, feature 005)

**Plan** : [../plan.md](../plan.md) · **Data model** : [../data-model.md](../data-model.md)

Modèle retenu (décision de conception LOT 33, ratifiable) : **mixte A3 à moindre privilège**. Principe cardinal : **l'absence de règle explicite = refus** (jamais une ouverture implicite). L'isolation **inter-tenant** (`404`, principe III) est **maintenue** et **ne suffit pas** pour l'isolation **intra-tenant** (B2 = un seul tenant).

## Règles génériques
1. **Toute** lecture/écriture gouvernée est paramétrée par `tenantId` **au niveau requête** (principe III) — inchangé.
2. Par-dessus, une **couche de visibilité intra-tenant** s'applique **au niveau requête** (filtre SQL / predicate), **pas** un tri applicatif après coup.
3. Deux classes de ressources :
   - **Partagées par nature** (ex. référence/commun au tenant) : lisibles par les acteurs **autorisés du tenant** selon scope.
   - **Personnelles / à propriété** (ex. documents privés, pièces jointes d'une mission) : visibles par **leur propriétaire** + ayants droit **explicites** (grant).
4. **Refus par défaut** : aucune règle déclarée ⇒ **deny**. Un octroi doit être **explicite et persisté**.
5. Cohérent avec `hasScope` : le scope autorise une **capacité** ; la visibilité restreint l'**ensemble de lignes** accessibles au sein du tenant.

## Matrice par domaine (à compléter avant implémentation — inventaire)
| Domaine / ressource | Classe | Règle par défaut | Sur-accès autorisé | Preuve/tests |
|---|---|---|---|---|
| `kernel_missions` (existant, tenant+principal scopés) | à arbitrer | **proposée** : privée au créateur + admin, partageable | grant explicite / admin | unit + intégration |
| Pièces jointes / stockage S3 (routé par chemin) | personnelle | privé au propriétaire de la ressource parente | via grant parente | non-régression S3 |
| Journaux d'activité | partagée restreinte | visible par acteurs autorisés du tenant, **sanitisée** (IV) | admin | sanitisation prouvée |
| Exports / recherches / listes | dérivée | **filtre = intersection(visibilité, portée requête)** | — | tests de filtrage |
| Référence / configuration commune | partagée | lisible si scope du tenant | — | — |
| Domaines métier CRM/ERP/production | **à inventorier** | **deny par défaut** tant que non déclarés | grant explicite | chaque domaine déclaré |

> L'**inventaire complet** des domaines (CRM/ERP/production, listes, recherches, exports, pièces jointes, journaux, API) est une **condition d'entrée de l'implémentation** : aucun domaine ne doit rester implicite (sinon = deny, ce qui pourrait bloquer un usage légitime → à déclarer).

## Garde-fous
- **Pas de propriétaire individuel généralisé** sans justification métier (recommandation spec §3.1) : chaque entité devient « à propriété » **sur décision documentée**.
- **Inter-tenant** : les chemins existants (`404`) restent ; la couche intra-tenant **s'ajoute**, ne remplace rien.
- **Démo** : les données démo restent confinées (`isDemo`, scopes moindres) — non affectées.

## Tests de visibilité (à produire à l'implémentation)
- Un utilisateur **ne voit pas** la ressource privée d'un pair du même tenant (lecture, liste, recherche, export, pièce jointe) → **deny/404-like**, sans fuite d'existence.
- Un **grant explicite** ouvre l'accès ; le **retrait** le referme (atomique).
- Un **admin** selon la politique retenue ; **aucun** accès par défaut hors règle déclarée.

**Statut** : règles de **conception** ; non implémentées, non testées à ce stade (LOT 33 = plan).
