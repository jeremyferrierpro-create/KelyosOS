/**
 * Sonde « premier opérateur » — tests du module PUR `operator-account`.
 *
 * Verrouille les propriétés vérifiées à la main le 30/10/2026 :
 *  - l'adresse est masquée mais reste reconnaissable (aucune matière secrète) ;
 *  - la liste blanche des portées est exactement `SCOPE` : rien d'inventable ;
 *  - un élargissement est additif (ne retire jamais) ;
 *  - le rapport nomme ce qui manque pour piloter, et la commande générée est exacte.
 */
import { describe, it, expect } from "vitest";
import { SCOPE } from "@/lib/kernel/types";
import {
  maskEmail,
  partitionGrantableScopes,
  mergeScopes,
  missingPilotScopes,
  renderAccountReport,
  grantCommand,
  MISSION_PILOT_SCOPES,
  GRANTABLE_SCOPES,
  type OperatorAccount,
} from "./operator-account";

function account(over: Partial<OperatorAccount> = {}): OperatorAccount {
  return {
    email: "jeremie@example.fr",
    label: "Jérémie",
    tenantSlug: "kelyos-jeremy",
    tenantIsDemo: false,
    status: "active",
    emailVerified: true,
    scopes: ["identity:read", "mission:read", "notification:read", "mail:read"],
    ...over,
  };
}

describe("maskEmail — reconnaissable sans être réutilisable", () => {
  it("garde la première lettre du local et du domaine, masque le reste", () => {
    const masked = maskEmail("jeremie@example.fr");
    expect(masked).toBe("j••••••@e••••••.fr");
    expect(masked).not.toContain("jeremie");
    expect(masked).not.toContain("example");
  });

  it("local sans arobase → motif neutre, aucune fuite", () => {
    expect(maskEmail("pasuneadresse")).toBe("••••");
  });
});

describe("GRANTABLE_SCOPES — exactement ce que le noyau sait contrôler", () => {
  it("la liste blanche vaut les valeurs de SCOPE, ni plus ni moins", () => {
    expect(new Set(GRANTABLE_SCOPES)).toEqual(new Set(Object.values(SCOPE)));
  });

  it("partitionGrantableScopes : valide en entrée connue, refuse le reste (aucun silence)", () => {
    const { ok, unknown } = partitionGrantableScopes([SCOPE.missionWrite, "inventé:write", "", "  ", SCOPE.toolExecute]);
    expect(ok).toEqual([SCOPE.missionWrite, SCOPE.toolExecute]);
    expect(unknown).toEqual(["inventé:write"]);
  });

  it("doublons dédupliqués dans l'ordre de première apparition", () => {
    expect(partitionGrantableScopes([SCOPE.toolExecute, SCOPE.toolExecute]).ok).toEqual([SCOPE.toolExecute]);
  });
});

describe("mergeScopes — additif, ne retire jamais", () => {
  it("ajoute les manquantes et conserve l'existant", () => {
    expect(mergeScopes(["a", "b"], ["b", "c"])).toEqual(["a", "b", "c"]);
  });
  it("rien à ajouter → liste inchangée, aucun doublon", () => {
    expect(mergeScopes(["a"], ["a"])).toEqual(["a"]);
  });
});

describe("missingPilotScopes — ce qui bloque le cockpit, nommé", () => {
  it("compte de lecture seule : il manque écriture et exécution d'outil", () => {
    expect(missingPilotScopes(account().scopes)).toEqual([SCOPE.missionWrite, SCOPE.toolExecute]);
  });
  it("toutes les portées de pilotage accordées → rien ne manque", () => {
    expect(missingPilotScopes([...MISSION_PILOT_SCOPES])).toEqual([]);
  });
});

describe("renderAccountReport — la consigne lisible, ordre contractuel", () => {
  it("six lignes dans l'ordre Adresse/Compte/Espace/État/Portées/Cockpit", () => {
    const lines = renderAccountReport(account());
    expect(lines).toHaveLength(6);
    expect(lines[0].startsWith("Adresse")).toBe(true);
    expect(lines[1].startsWith("Compte")).toBe(true);
    expect(lines[2].startsWith("Espace")).toBe(true);
    expect(lines[3].startsWith("État")).toBe(true);
    expect(lines[4].startsWith("Portées")).toBe(true);
    expect(lines[5].startsWith("Cockpit")).toBe(true);
  });

  it("ne projette JAMAIS un secret : ni hachage, ni jeton, ni durée", () => {
    const joined = renderAccountReport(account()).join(" ");
    expect(joined).not.toMatch(/\$argon2/);
    expect(joined).not.toMatch(/token|jwt|expires/i);
  });

  it("compte de lecture seule → le rapport nomme les portees manquantes", () => {
    expect(renderAccountReport(account()).join(" ")).toContain(SCOPE.missionWrite);
  });

  it("compte complet → le rapport confirme le pilotage possible", () => {
    const full = account({ scopes: [...MISSION_PILOT_SCOPES] });
    expect(renderAccountReport(full)[5]).toContain("accordées");
  });
});

describe("grantCommand — générée, jamais à reconstituer à la main", () => {
  it("porte l'adresse réelle et les portées manquantes uniquement", () => {
    const cmd = grantCommand(account(), "jeremie@example.fr");
    expect(cmd).toContain("scripts/operator-account.ts");
    expect(cmd).toContain("--email jeremie@example.fr");
    expect(cmd).toContain(`--grant ${SCOPE.missionWrite},${SCOPE.toolExecute}`);
  });
  it("compte déjà complet → la commande rappelle le set de pilotage complet", () => {
    const cmd = grantCommand(account({ scopes: [...MISSION_PILOT_SCOPES] }), "a@b.fr");
    expect(cmd).toContain(MISSION_PILOT_SCOPES.join(","));
  });
});
