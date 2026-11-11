/**
 * Atelier — gabarits FR (`specs/030`, FR-003 : « bibliothèque de gabarits FR + validation de syntaxe »).
 *
 * Un gabarit n'est pas un bout de documentation : c'est une **entrée valide** du moteur. Le test
 * `gabarits : chaque source se relit sans diagnostic` (T010) l'interdit — un gabarit qui ne se rend pas est
 * une promesse fausse affichée à l'écran.
 */

import type { DiagramKindId } from "./kinds";

export interface DiagramTemplate {
  id: string;
  kind: DiagramKindId;
  label: string;
  /** Ce que l'opérateur apprend en cliquant dessus. */
  aide: string;
  source: string;
}

export const DIAGRAM_TEMPLATES: readonly DiagramTemplate[] = [
  {
    id: "flux-devis",
    kind: "flowchart",
    label: "Flux — devis client",
    aide: "Le chemin d'un devis, du dépôt à la signature, avec un test et deux sorties.",
    source: [
      "flowchart TD",
      "A[Demande reçue] --> B{Devis en règle?}",
      "B -- oui --> C[Commande]",
      "B -- non --> D[Relance client]",
      "D -.-> A",
      "C --> E([Facturation])",
    ].join("\n"),
  },
  {
    id: "classes-livraison",
    kind: "class",
    label: "Classes UML — livraison",
    aide: "Héritage, composition et attribution : les trois relations tenues d'un seul tenant.",
    source: [
      "classDiagram",
      "class Livraison { +ref: String +date: Date +emettre() }",
      "class LivraisonExpress { +course: Int }",
      "class Colis { +poids: Number }",
      "Livraison <|-- LivraisonExpress",
      "Livraison *-- Colis : référence livraison",
      "Livraison : +statut: String",
    ].join("\n"),
  },
  {
    id: "sequence-paiement",
    kind: "sequence",
    label: "Séquence — paiement",
    aide: "Deux acteurs, une alternative et une boucle de relance.",
    source: [
      "sequenceDiagram",
      "participant Client",
      "actor Facturier",
      "participant Passerelle",
      "Client->>Facturier: demande de paiement",
      "alt montant dû",
      "Facturier->>Passerelle: encaisser",
      "Passerelle-->>Facturier: reçu",
      "else rien à payer",
      "Facturier-->>Client: néant",
      "end",
      "loop au plus trois fois",
      "Facturier->>Passerelle: relancer",
      "end",
    ].join("\n"),
  },
  {
    id: "erd-client",
    kind: "er",
    label: "ERD — client et contrats",
    aide: "Cardinalités et blocs d'attributs, avec les clefs primaire et étrangère.",
    source: [
      "erDiagram",
      "CLIENT ||--o{ CONTRAT : signe",
      "CONTRAT ||--o{ LIGNE_FACTURE : comprend",
      "CLIENT {",
      "string id PK",
      "string raison_sociale \"nom affiché au devis\"",
      "}",
      "CONTRAT {",
      "string id PK",
      "string client_id FK",
      "date effective",
      "}",
    ].join("\n"),
  },
  {
    id: "c4-contexte",
    kind: "c4",
    label: "C4 — contexte",
    aide: "Une frontière de système, deux personnes, une relation étiquetée.",
    source: [
      "C4Context",
      "Person(client, \"Client\", \"qui commande\")",
      "System_Boundary(atelier, \"Atelier Kelyos\") {",
      "System(hub, \"Production web\", \"orchestre la chaîne\")",
      "System(crm, \"CRM\", \"suit les affaires\")",
      "}",
      "Rel(client, hub, \"passe commande\")",
      "Rel(hub, crm, \"écrit l'affaire\")",
    ].join("\n"),
  },
];

export function templatesFor(kind: DiagramKindId): DiagramTemplate[] {
  return DIAGRAM_TEMPLATES.filter((t) => t.kind === kind).slice();
}
