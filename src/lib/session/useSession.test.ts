/**
 * Feature 013 (P048) — comportement du magasin de session.
 *
 * Le client est mocké (aucun réseau) mais le magasin est RÉEL : on vérifie les choix
 * qui comptent — quelle route de déconnexion, quand `epoch` bouge, et surtout qu'un
 * échec de lecture ne soit jamais présenté comme une déconnexion.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useSession } from "./useSession";
import type { SessionState } from "./session-state";
import * as client from "./sessionClient";

vi.mock("./sessionClient", () => ({
  readSessionState: vi.fn(),
  loginReal: vi.fn(),
  logoutReal: vi.fn(),
  activateDemo: vi.fn(),
  deactivateDemo: vi.fn(),
  parseSessionState: vi.fn(),
}));

const readMock = vi.mocked(client.readSessionState);
const loginMock = vi.mocked(client.loginReal);
const logoutRealMock = vi.mocked(client.logoutReal);
const deactivateDemoMock = vi.mocked(client.deactivateDemo);
const activateDemoMock = vi.mocked(client.activateDemo);

const CAPS = {
  login: { available: true, reason: null },
  demo: { available: false, reason: "Mode démonstration désactivé (KELYOS_DEMO_ENABLED requis, hors production)." },
};

function realState(overrides: Partial<SessionState> = {}): SessionState {
  return {
    authenticated: true,
    mode: "real",
    principal: { label: "operateur", kind: "human" },
    tenant: { slug: "agence", isDemo: false },
    scopes: ["identity:read", "mission:read"],
    expiresAt: "2030-01-01T00:00:00.000Z",
    reason: null,
    capabilities: CAPS,
    observedAt: "2026-10-28T10:00:00.000Z",
    ...overrides,
  };
}

function anonymousState(): SessionState {
  return {
    authenticated: false,
    mode: "none",
    principal: null,
    tenant: null,
    scopes: [],
    expiresAt: null,
    reason: "no_cookie",
    capabilities: CAPS,
    observedAt: "2026-10-28T10:00:00.000Z",
  };
}

const NETWORK_FAILURE = { code: "network", message: "Runtime injoignable (réseau).", status: 0 };

beforeEach(() => {
  vi.clearAllMocks();
  useSession.setState({ status: "idle", state: null, error: null, epoch: 0 });
});

afterEach(() => {
  useSession.getState().reset();
});

describe("refresh", () => {
  it("expose l'état servi et incrémente `epoch` au premier chargement", async () => {
    readMock.mockResolvedValue({ ok: true, data: realState() });
    await useSession.getState().refresh();
    const s = useSession.getState();
    expect(s.status).toBe("ready");
    expect(s.state?.principal?.label).toBe("operateur");
    expect(s.epoch).toBe(1);
  });

  it("ne bouge PAS `epoch` quand la visibilité est identique", async () => {
    readMock.mockResolvedValue({ ok: true, data: realState() });
    await useSession.getState().refresh();
    const after = useSession.getState().epoch;
    await useSession.getState().refresh();
    expect(useSession.getState().epoch).toBe(after);
  });

  it("incrémente `epoch` quand l'identité change", async () => {
    readMock.mockResolvedValue({ ok: true, data: realState() });
    await useSession.getState().refresh();
    const after = useSession.getState().epoch;
    readMock.mockResolvedValue({ ok: true, data: realState({ principal: { label: "autre", kind: "human" } }) });
    await useSession.getState().refresh();
    expect(useSession.getState().epoch).toBe(after + 1);
  });

  it("une lecture impossible donne « état inconnu », JAMAIS « non connecté »", async () => {
    readMock.mockResolvedValue({ ok: false, error: NETWORK_FAILURE });
    await useSession.getState().refresh();
    const s = useSession.getState();
    expect(s.status).toBe("unknown");
    expect(s.state).toBeNull();
    expect(s.error?.code).toBe("network");
  });

  it("une session authentifiée devenue illisible invalide la visibilité (`epoch`)", async () => {
    readMock.mockResolvedValue({ ok: true, data: realState() });
    await useSession.getState().refresh();
    const after = useSession.getState().epoch;
    readMock.mockResolvedValue({ ok: false, error: NETWORK_FAILURE });
    await useSession.getState().refresh();
    expect(useSession.getState().epoch).toBe(after + 1);
  });

  it("un état anonyme est bien `ready` (et non `unknown`)", async () => {
    readMock.mockResolvedValue({ ok: true, data: anonymousState() });
    await useSession.getState().refresh();
    expect(useSession.getState().status).toBe("ready");
    expect(useSession.getState().state?.reason).toBe("no_cookie");
  });
});

describe("login", () => {
  it("n'appelle pas le serveur pendant une requête en cours", async () => {
    useSession.setState({ status: "loading" });
    const res = await useSession.getState().login("a@b.c", "motdepasse1234");
    expect(res.ok).toBe(false);
    expect(loginMock).not.toHaveBeenCalled();
  });

  it("rend le message serveur VERBATIM en cas d'échec", async () => {
    loginMock.mockResolvedValue({
      ok: false,
      error: { code: "unauthorized", message: "Identifiants invalides.", status: 401 },
    });
    const res = await useSession.getState().login("a@b.c", "mauvais-mot-de-passe");
    expect(res).toEqual({ ok: false, message: "Identifiants invalides." });
    expect(useSession.getState().error?.code).toBe("unauthorized");
    expect(useSession.getState().state).toBeNull();
  });

  it("relit l'état après succès (le serveur est la vérité)", async () => {
    loginMock.mockResolvedValue({ ok: true, data: { authenticated: true, expiresAt: "2030-01-01T00:00:00.000Z" } });
    readMock.mockResolvedValue({ ok: true, data: realState() });
    const res = await useSession.getState().login("a@b.c", "motdepasse1234");
    expect(res.ok).toBe(true);
    expect(readMock).toHaveBeenCalledTimes(1);
    expect(useSession.getState().state?.authenticated).toBe(true);
  });

  it("signale un échec si la relecture post-connexion échoue (pas de faux succès)", async () => {
    loginMock.mockResolvedValue({ ok: true, data: { authenticated: true, expiresAt: "2030-01-01T00:00:00.000Z" } });
    readMock.mockResolvedValue({ ok: false, error: NETWORK_FAILURE });
    const res = await useSession.getState().login("a@b.c", "motdepasse1234");
    expect(res.ok).toBe(false);
    expect(useSession.getState().status).toBe("unknown");
  });
});

describe("logout", () => {
  it("choisit DELETE /api/session en mode démo", async () => {
    readMock.mockResolvedValue({ ok: true, data: realState({ mode: "demo", tenant: { slug: "kelyos-cockpit-demo", isDemo: true } }) });
    await useSession.getState().refresh();
    deactivateDemoMock.mockResolvedValue({ ok: true, data: { revoked: true } });
    readMock.mockResolvedValue({ ok: true, data: anonymousState() });
    await useSession.getState().logout();
    expect(deactivateDemoMock).toHaveBeenCalledTimes(1);
    expect(logoutRealMock).not.toHaveBeenCalled();
  });

  it("choisit /api/auth/logout en mode réel", async () => {
    readMock.mockResolvedValue({ ok: true, data: realState() });
    await useSession.getState().refresh();
    logoutRealMock.mockResolvedValue({ ok: true, data: { revoked: true } });
    readMock.mockResolvedValue({ ok: true, data: anonymousState() });
    await useSession.getState().logout();
    expect(logoutRealMock).toHaveBeenCalledTimes(1);
    expect(deactivateDemoMock).not.toHaveBeenCalled();
  });

  it("relit toujours l'état et invalide la visibilité", async () => {
    readMock.mockResolvedValue({ ok: true, data: realState() });
    await useSession.getState().refresh();
    const before = useSession.getState().epoch;
    logoutRealMock.mockResolvedValue({ ok: true, data: { revoked: true } });
    readMock.mockResolvedValue({ ok: true, data: anonymousState() });
    await useSession.getState().logout();
    expect(useSession.getState().state?.authenticated).toBe(false);
    expect(useSession.getState().epoch).toBeGreaterThan(before);
  });
});

describe("activateDemo", () => {
  it("ne fait AUCUNE requête quand le serveur a déclaré la démo indisponible", async () => {
    readMock.mockResolvedValue({ ok: true, data: anonymousState() });
    await useSession.getState().refresh();
    const res = await useSession.getState().activateDemo();
    expect(res.ok).toBe(false);
    expect(res.message).toContain("KELYOS_DEMO_ENABLED");
    expect(activateDemoMock).not.toHaveBeenCalled();
  });

  it("appelle le serveur quand la démo est disponible, puis relit l'état", async () => {
    readMock.mockResolvedValue({
      ok: true,
      data: anonymousState() as SessionState,
    });
    // La démo devient disponible : c'est le serveur qui le dit.
    useSession.setState({
      status: "ready",
      state: {
        ...anonymousState(),
        capabilities: { login: CAPS.login, demo: { available: true, reason: null } },
      } as SessionState,
    });
    activateDemoMock.mockResolvedValue({ ok: true, data: { mode: "demo" } });
    readMock.mockResolvedValue({
      ok: true,
      data: realState({ mode: "demo", principal: { label: "cockpit-demo", kind: "system" }, tenant: { slug: "kelyos-cockpit-demo", isDemo: true } }),
    });
    const res = await useSession.getState().activateDemo();
    expect(res.ok).toBe(true);
    expect(activateDemoMock).toHaveBeenCalledTimes(1);
    expect(useSession.getState().state?.mode).toBe("demo");
  });
});
