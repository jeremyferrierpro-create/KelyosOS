/**
 * Capacités de PROJET — liste canonique FR-007 (feature 039 / C-118, D-FK-12).
 *
 * Module PUR, sans I/O et sans dépendance serveur : ces identifiants d'outil sont lus
 * aussi bien par la route d'exécution serveur (`direct-root.ts`, qui branche le disque via
 * `resolveRootForMission`) que par le client navigateur (`useKelyos`, qui décide d'ancrer ou
 * non une mission de démo à l'atelier). Une seule source évite la divergence entre les deux
 * côtés — le discriminant de confinement ne doit pas pouvoir drifter.
 *
 * Le discriminant n'est PAS `readOnly` : `code.execute` et `test.run` sont marqués
 * `readOnly:true` dans le registre mais écrivent/exécutent dans le `cwd` du projet. Ce sont
 * les TROIS nommés par FR-007 qui exigent une racine confinée.
 */
export const PROJECT_CAPABILITY_TOOLS = ["file.write", "code.execute", "test.run"] as const;

export type ProjectCapabilityTool = (typeof PROJECT_CAPABILITY_TOOLS)[number];

/** Un outil donné est-il une capacité de projet (exige une racine d'atelier résolue) ? */
export function isProjectCapabilityTool(toolId: string): boolean {
  return (PROJECT_CAPABILITY_TOOLS as readonly string[]).includes(toolId);
}
