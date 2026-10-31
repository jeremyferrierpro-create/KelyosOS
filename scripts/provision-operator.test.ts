/**
 * Feature 013 (P048) — provisionnement opérateur.
 *
 * Le noyau est mocké (aucune base touchée). Ce qui est vérifié ici : les refus
 * (production, mot de passe court, doublon) et surtout l'ABSENCE de secret dans la
 * sortie — un script d'amorçage qui imprime un mot de passe est une fuite.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { readConfigFromEnv, runProvision, type ProvisionConfig } from "./provision-operator";
import * as identities from "../src/lib/kernel/identities";

vi.mock("../src/lib/kernel/identities", () => ({
  // Copie VOLONTAIRE de la liste réelle — ce test éprouve la LOGIQUE du script, pas la
  // constante. La liste vraie du moindre privilège est épinglée dans
  // `src/lib/kernel/session-lifecycle.test.ts`, qui importe le module réel.
  DEFAULT_REAL_USER_SCOPES: ["identity:read", "mission:read", "notification:read", "mail:read"],
  normalizeEmail: (email: string) => email.trim().toLowerCase(),
  findLoginRecord: vi.fn(),
  provisionRealUser: vi.fn(),
  upgradeCredentialParams: vi.fn(),
}));

const findMock = vi.mocked(identities.findLoginRecord);
const provisionMock = vi.mocked(identities.provisionRealUser);
const upgradeMock = vi.mocked(identities.upgradeCredentialParams);

const PASSWORD = "mot-de-passe-tres-long-42";

function config(overrides: Partial<ProvisionConfig> = {}): ProvisionConfig {
  return {
    email: "  Operateur@Agence.test ",
    password: PASSWORD,
    tenantSlug: "agence",
    label: "Operateur principal",
    scopes: null,
    rotate: false,
    ...overrides,
  };
}

function baseEnv(): NodeJS.ProcessEnv {
  return {
    KELYOS_PROVISION_EMAIL: "operateur@agence.test",
    KELYOS_PROVISION_PASSWORD: PASSWORD,
    KELYOS_PROVISION_TENANT: "agence",
    KELYOS_PROVISION_LABEL: "Operateur principal",
  } as unknown as NodeJS.ProcessEnv;
}

/** Justificatif existant complet (les champs non utilisés ici n'influencent pas le script). */
function loginRecord(emailVerifiedAt: string | null = "2026-01-01T00:00:00.000Z") {
  return {
    principalId: "principal-existant",
    tenantId: "tenant-existant",
    email: "operateur@agence.test",
    status: "active",
    emailVerifiedAt,
    passwordHash: "argon2id$...",
    paramsVersion: 1,
    scopes: ["identity:read", "mission:read"],
    tenantIsDemo: false,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  findMock.mockResolvedValue(null);
  provisionMock.mockResolvedValue({ tenantId: "t", principalId: "p", identityId: "i" });
  upgradeMock.mockResolvedValue(undefined);
});

describe("readConfigFromEnv", () => {
  it("accepte une configuration complète", () => {
    const parsed = readConfigFromEnv(baseEnv());
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.config.tenantSlug).toBe("agence");
    expect(parsed.config.scopes).toBeNull();
    expect(parsed.config.rotate).toBe(false);
  });

  it("refuse la production", () => {
    const parsed = readConfigFromEnv({ ...baseEnv(), NODE_ENV: "production" });
    expect(parsed.ok).toBe(false);
    if (parsed.ok) return;
    expect(parsed.errors.join(" ")).toContain("production");
  });

  it("refuse un mot de passe plus court que le minimum, sans le citer", () => {
    const secret = "S3Cret!";
    const parsed = readConfigFromEnv({ ...baseEnv(), KELYOS_PROVISION_PASSWORD: secret });
    expect(parsed.ok).toBe(false);
    if (parsed.ok) return;
    const text = parsed.errors.join(" ");
    expect(text).toContain("12");
    expect(text).not.toContain(secret);
  });

  it("liste les variables manquantes par leur NOM", () => {
    const parsed = readConfigFromEnv({} as NodeJS.ProcessEnv);
    expect(parsed.ok).toBe(false);
    if (parsed.ok) return;
    const text = parsed.errors.join(" ");
    expect(text).toContain("KELYOS_PROVISION_EMAIL");
    expect(text).toContain("KELYOS_PROVISION_PASSWORD");
  });

  it("refuse un slug de tenant invalide", () => {
    const parsed = readConfigFromEnv({ ...baseEnv(), KELYOS_PROVISION_TENANT: "Agence DWWM !" });
    expect(parsed.ok).toBe(false);
  });

  it("lit les portées explicites et le drapeau de rotation", () => {
    const parsed = readConfigFromEnv({
      ...baseEnv(),
      KELYOS_PROVISION_SCOPES: "identity:read, mission:read ,tool:execute",
      KELYOS_PROVISION_ROTATE: "1",
    });
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.config.scopes).toEqual(["identity:read", "mission:read", "tool:execute"]);
    expect(parsed.config.rotate).toBe(true);
  });
});

describe("runProvision", () => {
  it("crée le compte avec les portées par défaut (moindre privilège)", async () => {
    const outcome = await runProvision(config());
    expect(outcome.exitCode).toBe(0);
    expect(provisionMock).toHaveBeenCalledTimes(1);
    const opts = provisionMock.mock.calls[0][0];
    expect(opts.scopes).toEqual(["identity:read", "mission:read", "notification:read", "mail:read"]);
    expect(opts.status).toBe("active");
    expect(opts.verified).toBe(true);
    expect(opts.email).toBe("operateur@agence.test");
  });

  it("refuse un doublon SANS aucune écriture", async () => {
    findMock.mockResolvedValue(loginRecord());
    const outcome = await runProvision(config());
    expect(outcome.exitCode).toBe(1);
    expect(provisionMock).not.toHaveBeenCalled();
    expect(upgradeMock).not.toHaveBeenCalled();
    expect(outcome.lines.join(" ")).toContain("KELYOS_PROVISION_ROTATE");
  });

  it("fait tourner le justificatif uniquement avec rotate explicite", async () => {
    findMock.mockResolvedValue(loginRecord());
    const outcome = await runProvision(config({ rotate: true }));
    expect(outcome.exitCode).toBe(0);
    expect(upgradeMock).toHaveBeenCalledWith("principal-existant", PASSWORD);
    expect(provisionMock).not.toHaveBeenCalled();
  });

  it("ne révèle JAMAIS le mot de passe dans sa sortie", async () => {
    const created = await runProvision(config());
    findMock.mockResolvedValue(loginRecord(null));
    const refused = await runProvision(config());
    const rotated = await runProvision(config({ rotate: true }));
    for (const outcome of [created, refused, rotated]) {
      expect(outcome.lines.join("\n")).not.toContain(PASSWORD);
    }
  });

  it("avertit quand des portées personnalisées sont demandées", async () => {
    const outcome = await runProvision(config({ scopes: ["identity:read"] }));
    expect(outcome.lines.join(" ")).toContain("moindre privilège");
  });

  it("convertit une panne du noyau en échec explicite, sans lever", async () => {
    provisionMock.mockRejectedValue(new Error("DATABASE_URL absent"));
    const outcome = await runProvision(config());
    expect(outcome.exitCode).toBe(1);
    expect(outcome.lines.join(" ")).toContain("DATABASE_URL");
  });
});
