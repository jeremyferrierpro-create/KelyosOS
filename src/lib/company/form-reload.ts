/**
 * Feature 027 — recalcul de la forme du formulaire quand le serveur ressert un profil (module PUR).
 *
 * POURQUOI CE FICHIER EXISTE, et ce n'est pas une élégance. Mesuré le 30/10/2026 sur le serveur
 * de développement (`e2e/p062-company-settings.spec.ts`, jambe S2, puis sonde temporaire) : le
 * panneau « Entreprise » se monte, lance `GET /api/company`, et sous React StrictMode (dev)
 * **l'effet rejoue** — donc DEUX réponses arrivent. La première remplit la forme ; l'opérateur a
 * le temps de saisir la dénomination et la forme juridiques ; la seconde réponse arrive et
 * remplit la forme avec le profil serveur, c'est-à-dire VIDE. Le PATCH est ensuite parti sans
 * ces deux mentions : `body={"addressLine1":…,"postalCode":…,"city":…,"countryCode":…}` et
 * `4 mention(s) enregistrée(s)`. Une identité légale en train d'être écrite peut donc être
 * effacée par un rafraîchissement que l'humain n'a pas demandé.
 *
 * Ce n'est pas un artefact de mode développement à contourner : n'importe quelle relecture
 * future (réessai, rafraîchissement périodique, seconde fenêtre) a le même effet. La règle est
 * donc écrite ici, et le composant l'applique :
 *
 *   **une relecture serveur remplace ce que l'opérateur n'a PAS touché, et seulement cela.**
 *
 * « Touché » se lit contre la forme qui lui a été SERVIE (`seeded`), pas contre une valeur par
 * défaut : c'est la seule comparaison qui veuille dire « l'humain a décidé autre chose ». Une
 * zone ramenée à sa valeur servie compte comme non touchée — il ne reste rien à préserver, et
 * l'affirmer évite de figer pour toujours un champ qu'on a simplement corrigé puis annulé.
 *
 * Les valeurs sont des chaînes déjà dérivées du profil (`formFromProfile`) : le module ne connaît
 * ni le profil, ni le HTTP, ni React. Le capital (chaîne en euros) et l'option TVA (choix en
 * trois états) entrent dans le même contrat, donc obéissent à la même règle — pas de champ de
 * seconde zone.
 */

export type FormSnapshot = Record<string, string>;

export interface ReseedInput<S extends FormSnapshot> {
  /** La forme telle que le serveur l'a servie au dernier resaisissement (référence de « touché »). */
  seeded: FormSnapshot;
  /** La forme actuelle de l'écran, avec la saisie de l'opérateur. */
  current: FormSnapshot;
  /** La forme dérivée du profil que le serveur vient de rendre : c'est ELLE qui définit la sortie. */
  next: S;
}

/**
 * Fusionne une relecture serveur SANS jeter la saisie en cours. Ne mute aucun des trois
 * objets reçus : le composant garde ainsi la valeur précédente comme référence intacte.
 *
 * La forme générique est prise sur `next` seul, pas sur les trois termes : la sortie est la
 * forme que le serveur vient de servir, corrigée des champs que l'humain a touchés. Exiger une
 * forme identique partout rendait le typage faux dès qu'une relecture apporte une clé nouvelle —
 * et l'écran manipule un `CompanyForm`, pas un sac de clés à reconvertir.
 *
 * L'écriture par clé dynamique passe par un index élargi à `string` : c'est le prix de la fusion
 * générique, et les valeurs écrites viennent de `current`, la forme de l'écran.
 */
export function reseedOnReload<S extends FormSnapshot>({
  seeded,
  current,
  next,
}: ReseedInput<S>): S {
  const merged: FormSnapshot = { ...next };
  for (const [key, value] of Object.entries(current)) {
    // Ce que l'opérateur a changé reste ; ce qu'il a laissé suit la relecture.
    if (value !== seeded[key]) merged[key] = value;
  }
  return merged as S;
}
