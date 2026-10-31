/**
 * Feature 024 (P059) — tests SIMULÉS de l'action `runVoiceCommand` (`vi.mock` du client cockpit).
 *
 * Ce que ces tests pincent (spec 024, FR-017..FR-021) :
 *   - une création n'est `created` qu'après RELECTURE du noyau, jamais sur la seule réponse du POST ;
 *   - un refus serveur est rendu MOT POUR MOT, avec son code, jamais maquillé en succès ;
 *   - une mission créée mais non relue n'est PAS un succès : elle est un `error` qui nomme l'id réel ;
 *   - l'exécution et l'incompréhension sont refusées LOCALEMENT, sans un octet sur le réseau ;
 *   - `app.open` ouvre une fenêtre et n'écrit rien ; la clé d'idempotence est stable.
 *
 * La preuve RÉELLE (serveur + Neon + cookie) relève de `scripts/verify-voice-live.ts` et de
 * l'e2e — pas de ce fichier.
 */
import { describe, it, expect, beforeEach, vi } from "vitest";

vi.mock("@/lib/cockpitClient", () => {
  class GovernedError extends Error {
    code: string;
    status: number;
    correlationId?: string;
    constructor(code: string, message: string, status: number, correlationId?: string) {
      super(message);
      this.name = "GovernedError";
      this.code = code;
      this.status = status;
      this.correlationId = correlationId;
    }
  }
  return {
    GovernedError,
    ensureDemoSession: vi.fn().mockResolvedValue({ mode: "demo", principal: "p", expiresAt: "" }),
    ensureExecutionSession: vi.fn().mockResolvedValue(undefined),
    createGovernedMission: vi.fn(),
    readGovernedMission: vi.fn(),
    executeGovernedMission: vi.fn(),
    submitOrchestratedMission: vi.fn(),
    getOrchestratedMission: vi.fn(),
    getMissionStepJournal: vi.fn(),
    cancelOrchestratedMission: vi.fn(),
    getContinuationProposal: vi.fn(),
    acceptContinuation: vi.fn(),
  };
});

import { useKelyos } from "./useKelyos";
import { useOS } from "./useOS";
import * as client from "@/lib/cockpitClient";
import { VOICE_HELP, voiceIdempotencyKey, parseVoiceCommand } from "@/lib/voice/commands";

const MID = "8f1c1a52-0000-4000-8000-aaaaaaaaaaaa";
const CORR = "11111111-2222-3333-4444-555555555555";

function mission(state: string, id = MID) {
  return {
    id,
    correlationId: CORR,
    request: "vérifier les relances",
    state,
    result: null,
    error: null,
    createdAt: "2026-10-29T00:00:00Z",
    startedAt: null,
    finishedAt: null,
  };
}

const createMock = client.createGovernedMission as ReturnType<typeof vi.fn>;
const readMock = client.readGovernedMission as ReturnType<typeof vi.fn>;
let openAppMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
  vi.clearAllMocks();
  openAppMock = vi.fn();
  useOS.setState({ openApp: openAppMock as never });
  // Le POST répond `queued` ; la RELECTURE répond un état DIFFÉRENT. C'est voulu :
  // si l'action recopiait l'état du POST, ce test le verrait.
  createMock.mockResolvedValue({ mission: mission("queued") });
  readMock.mockResolvedValue({ mission: mission("running") });
  useKelyos.setState({ missions: [], files: [], activeMissionId: null });
});

describe("runVoiceCommand — création : persistée PUIS relue", () => {
  it("crée la mission avec la demande interprétée et sa clé dérivée du contenu", async () => {
    const outcome = await useKelyos.getState().runVoiceCommand(
      "Crée une mission pour vérifier les relances",
    );

    expect(outcome.status).toBe("created");
    expect(createMock).toHaveBeenCalledTimes(1);
    const [request, key] = createMock.mock.calls[0];
    expect(request).toBe("vérifier les relances");
    expect(key).toBe(
      voiceIdempotencyKey(parseVoiceCommand("Crée une mission pour vérifier les relances")),
    );
    expect(String(key)).toMatch(/^voix-[0-9a-f]{16}$/);
  });

  it("rend l'état RELU, jamais celui du POST", async () => {
    const outcome = await useKelyos.getState().runVoiceCommand(
      "crée une mission pour vérifier les relances",
    );

    expect(readMock).toHaveBeenCalledWith(MID);
    expect(outcome.status).toBe("created");
    expect(outcome.missionState).toBe("running");
    expect(outcome.missionId).toBe(MID);
    expect(outcome.message).toContain("en cours");
    expect(outcome.message).not.toContain("en file d'attente");
  });

  it("une mission créée mais NON relue n'est pas un succès : elle nomme l'id réel", async () => {
    readMock.mockRejectedValue(
      new client.GovernedError("unauthorized", "Session requise.", 401),
    );

    const outcome = await useKelyos.getState().runVoiceCommand(
      "crée une mission pour vérifier les relances",
    );

    expect(outcome.status).toBe("error");
    expect(outcome.status).not.toBe("created");
    expect(outcome.missionId).toBe(MID);
    expect(outcome.code).toBe("unauthorized");
    expect(outcome.message).toContain(MID);
    expect(outcome.message).toContain("Session requise.");
  });

  it("une relecture qui échoue sans erreur typée reste un échec de preuve", async () => {
    readMock.mockRejectedValue(new Error("réseau coupé"));

    const outcome = await useKelyos.getState().runVoiceCommand(
      "crée une mission pour vérifier les relances",
    );

    expect(outcome.status).toBe("error");
    expect(outcome.code).toBe("reread-failed");
    expect(outcome.missionId).toBe(MID);
  });

  it("une demande identique rejouée porte la MÊME clé (le serveur arbitre)", async () => {
    await useKelyos.getState().runVoiceCommand("crée une mission pour vérifier les relances");
    await useKelyos
      .getState()
      .runVoiceCommand("Crée une mission pour vérifier les relances !");

    expect(createMock).toHaveBeenCalledTimes(2);
    expect(createMock.mock.calls[0][1]).toBe(createMock.mock.calls[1][1]);
  });
});

describe("runVoiceCommand — refus serveur rendu mot pour mot", () => {
  it("un 403 de démonstration est rendu VERBATIM, avec son code", async () => {
    const message = "Mode démonstration désactivé (KELYOS_DEMO_ENABLED requis, hors production).";
    createMock.mockRejectedValue(new client.GovernedError("forbidden", message, 403));

    const outcome = await useKelyos.getState().runVoiceCommand(
      "crée une mission pour vérifier les relances",
    );

    expect(outcome.status).toBe("error");
    expect(outcome.code).toBe("forbidden");
    expect(outcome.message).toBe(message);
    expect(outcome.missionId).toBeUndefined();
    expect(readMock).not.toHaveBeenCalled();
  });

  it("un 401 est rendu tel quel, sans mission inventée", async () => {
    createMock.mockRejectedValue(new client.GovernedError("unauthorized", "Session requise.", 401));

    const outcome = await useKelyos.getState().runVoiceCommand(
      "crée une mission pour vérifier les relances",
    );

    expect(outcome.status).toBe("error");
    expect(outcome.code).toBe("unauthorized");
    expect(outcome.message).toBe("Session requise.");
    expect(outcome.missionId).toBeUndefined();
  });

  it("une erreur non typée ne devient pas un succès", async () => {
    createMock.mockRejectedValue(new Error("fetch failed"));

    const outcome = await useKelyos.getState().runVoiceCommand(
      "crée une mission pour vérifier les relances",
    );

    expect(outcome.status).toBe("error");
    expect(outcome.code).toBe("internal");
  });
});

describe("runVoiceCommand — refus locaux : zéro réseau", () => {
  it("« lance la mission » est refusé avant tout appel", async () => {
    const outcome = await useKelyos.getState().runVoiceCommand("lance la mission de relance");

    expect(outcome.status).toBe("refused");
    expect(outcome.command.kind).toBe("mission.execute");
    expect(outcome.message).toContain("n'exécute rien");
    expect(createMock).not.toHaveBeenCalled();
    expect(readMock).not.toHaveBeenCalled();
    expect(openAppMock).not.toHaveBeenCalled();
  });

  it("une phrase hors grammaire est refusée avec le mode d'emploi", async () => {
    const outcome = await useKelyos.getState().runVoiceCommand("quelle heure est-il");

    expect(outcome.status).toBe("refused");
    expect(outcome.code).toBe("unknown");
    expect(outcome.message).toContain("Je n'ai pas compris");
    expect(createMock).not.toHaveBeenCalled();
  });

  it("une application inconnue est refusée sans rien ouvrir", async () => {
    const outcome = await useKelyos.getState().runVoiceCommand("ouvre la machine à café");

    expect(outcome.status).toBe("refused");
    expect(outcome.message).toContain("machine à café");
    expect(openAppMock).not.toHaveBeenCalled();
    expect(createMock).not.toHaveBeenCalled();
  });
});

describe("runVoiceCommand — pilotage de l'interface et aide", () => {
  it("« ouvre la facturation » ouvre la fenêtre, sans écrire", async () => {
    const outcome = await useKelyos.getState().runVoiceCommand("ouvre la facturation");

    expect(outcome.status).toBe("opened");
    expect(outcome.appId).toBe("erp");
    // « facturation » est un alias de l'application ERP (Facturation en est un module) : le
    // message nomme l'application réellement ouverte, en cohérence avec le titre de la fenêtre.
    expect(outcome.message).toContain("ERP");
    // Un SEUL argument : sans cible explicite, `openApp` conserve la cible de navigation
    // en attente (P058). Passer `undefined` en second serait équivalent mais moins clair.
    expect(openAppMock).toHaveBeenCalledWith("erp");
    expect(openAppMock.mock.calls[0]).toHaveLength(1);
    expect(createMock).not.toHaveBeenCalled();
  });

  it("« aide » rend le mode d'emploi, sans appel ni fenêtre", async () => {
    const outcome = await useKelyos.getState().runVoiceCommand("aide");

    expect(outcome.status).toBe("help");
    expect(outcome.message).toBe(VOICE_HELP);
    expect(openAppMock).not.toHaveBeenCalled();
    expect(createMock).not.toHaveBeenCalled();
  });

  it("toute issue porte la commande interprétée (trace à l'écran)", async () => {
    for (const phrase of ["aide", "ouvre le crm", "lance la mission", "blabla"]) {
      const outcome = await useKelyos.getState().runVoiceCommand(phrase);
      expect(outcome.command.text.length).toBeGreaterThan(0);
      expect(outcome.message.length).toBeGreaterThan(0);
    }
  });
});
