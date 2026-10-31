/**
 * Feature 024 (P059) — tests de l'interpréteur de commande vocale (module PUR).
 *
 * Ce fichier ne monte NI navigateur NI store : il pin le CONTRAT (spec 024, FR-001..FR-010).
 * Un corpus français y est jugé tel qu'il sera prononcé — accents, casse, ponctuation, articles —
 * parce qu'une grammaire qui ne tient que sur des chaînes parfaites ne tient pas à l'oral.
 */
import { describe, it, expect } from "vitest";
import {
  VOICE_COMMAND_KINDS,
  VOICE_REQUEST_MAX,
  governedStateLabel,
  normalizeVoiceText,
  parseVoiceCommand,
  resolveVoiceApp,
  voiceAppCatalogue,
  voiceIdempotencyKey,
} from "./commands";

describe("normalizeVoiceText — la forme canonique", () => {
  it("retire les accents, la casse, la ponctuation finale et les espaces multiples", () => {
    expect(normalizeVoiceText("  Ouvré   LA   Facturation ! ")).toBe("ouvre la facturation");
  });

  it("unifie les apostrophes typographiques", () => {
    expect(normalizeVoiceText("ouvre l’assistant")).toBe("ouvre l'assistant");
  });

  it("conserve les accents internes du texte (seule la forme de comparaison est normalisée)", () => {
    expect(normalizeVoiceText("vérifier les relances")).toBe("verifier les relances");
  });

  it("une entrée non textuelle ne produit pas de commande", () => {
    expect(normalizeVoiceText(undefined as unknown as string)).toBe("");
  });
});

describe("parseVoiceCommand — aide", () => {
  it("« aide » est une intention d'aide, jamais une cible", () => {
    const c = parseVoiceCommand("aide");
    expect(c.kind).toBe("help");
  });

  it("reconnaît les formes longues, avec ou sans accents", () => {
    expect(parseVoiceCommand("Que peux-tu faire ?").kind).toBe("help");
    expect(parseVoiceCommand("qu’est-ce que tu sais faire").kind).toBe("unknown");
    expect(parseVoiceCommand("que sais-tu faire").kind).toBe("help");
    expect(parseVoiceCommand("Commandes").kind).toBe("help");
  });
});

describe("parseVoiceCommand — l'exécution est REFUSÉE (D3)", () => {
  it.each([
    "lance la mission de relance",
    "lancez la mission des impayés",
    "exécute la mission",
    "démarre la mission de contrôle",
    "relance la mission",
    "approuve la mission",
    "valide la mission",
  ])("« %s » est un refus, pas une création", (phrase) => {
    const c = parseVoiceCommand(phrase);
    expect(c.kind).toBe("mission.execute");
    expect(c.request).toBeUndefined();
    expect(c.reason).toContain("n'exécute rien");
  });

  it("un verbe d'exécution SANS le mot « mission » n'est pas un refus d'exécution", () => {
    const c = parseVoiceCommand("lance une recherche sur les impayés");
    expect(c.kind).not.toBe("mission.execute");
  });
});

describe("parseVoiceCommand — création de mission", () => {
  it("conserve les accents et la casse de la demande, et retire le liant « pour »", () => {
    const c = parseVoiceCommand("Crée une mission pour vérifier les relances de factures");
    expect(c.kind).toBe("mission.create");
    expect(c.request).toBe("vérifier les relances de factures");
    expect(c.label).toBe("Créer une mission");
  });

  it.each([
    ["Prépare une mission de relance client", "relance client"],
    ["enregistre une mission pour revoir le plan", "revoir le plan"],
    ["fais une mission pour tester le parcours", "tester le parcours"],
    ["ajoute une mission : auditer le CRM", "auditer le crm"],
    ["mission surveiller les impayés", "surveiller les impayés"],
    ["Mission : revoir la facturation", "revoir la facturation"],
  ])("« %s » → demande « %s »", (phrase, request) => {
    const c = parseVoiceCommand(phrase);
    expect(c.kind).toBe("mission.create");
    expect(c.request).toBe(request);
  });

  it("une mission sans contenu est refusée, jamais créée vide", () => {
    const c = parseVoiceCommand("crée une mission");
    expect(c.kind).toBe("unknown");
    expect(c.request).toBeUndefined();
    expect(c.reason).toContain("n'a pas de contenu");
  });

  it("une demande plus longue que le contrat serveur est refusée, jamais tronquée", () => {
    const c = parseVoiceCommand(`crée une mission pour ${"a".repeat(VOICE_REQUEST_MAX + 1)}`);
    expect(c.kind).toBe("unknown");
    expect(c.reason).toContain(String(VOICE_REQUEST_MAX));
  });

  it("une demande exactement à la borne passe", () => {
    const c = parseVoiceCommand(`crée une mission pour ${"a".repeat(VOICE_REQUEST_MAX)}`);
    expect(c.kind).toBe("mission.create");
    expect(c.request?.length).toBe(VOICE_REQUEST_MAX);
  });
});

describe("parseVoiceCommand — ouverture d'application (liste fermée)", () => {
  it.each([
    ["ouvre la facturation", "erp"],
    ["Ouvre le CRM !", "crm"],
    ["affiche les espaces", "workspaces"],
    ["montre-moi le tableau de bord", "dashboard"],
    ["va sur le terminal", "terminal"],
    ["ouvre l’assistant", "assistant"],
    ["ouvre le code", "code"],
    ["ouvre les notes", "notes"],
    ["ouvre les fichiers", "files"],
    ["ouvre les réglages", "settings"],
    ["ouvre les agents", "agents"],
  ])("« %s » → %s", (phrase, appId) => {
    const c = parseVoiceCommand(phrase);
    expect(c.kind).toBe("app.open");
    expect(c.appId).toBe(appId);
    expect(c.label).toContain("Ouvrir");
  });

  it("une application inconnue est refusée AVANT tout appel, en nommant ce qui existe", () => {
    const c = parseVoiceCommand("ouvre la machine à café");
    expect(c.kind).toBe("unknown");
    expect(c.appId).toBeUndefined();
    expect(c.reason).toContain("machine à café");
    expect(c.reason).toContain(voiceAppCatalogue());
  });
});

describe("parseVoiceCommand — refus par défaut (D1)", () => {
  it("une phrase hors grammaire n'est pas devinée", () => {
    const c = parseVoiceCommand("quelle heure est-il");
    expect(c.kind).toBe("unknown");
    expect(c.reason).toContain("Je n'ai pas compris");
  });

  it("une commande vide est refusée avec un motif", () => {
    const c = parseVoiceCommand("   ");
    expect(c.kind).toBe("unknown");
    expect(c.reason).toContain("Aucune commande");
  });

  it("le catalogue de refus est déterministe (deux appels, même sortie)", () => {
    const a = parseVoiceCommand("ouvre la machine à café");
    const b = parseVoiceCommand("ouvre la machine à café");
    expect(a).toEqual(b);
  });
});

describe("resolveVoiceApp — liste fermée, aucun synonyme inventé", () => {
  it("résout après articles et qualificatifs", () => {
    expect(resolveVoiceApp("la facturation")).toBe("erp");
    expect(resolveVoiceApp("FACTURES")).toBe("erp");
    expect(resolveVoiceApp("application crm")).toBe("crm");
    expect(resolveVoiceApp("de la facturation")).toBe("erp");
  });

  it("n'invente rien", () => {
    expect(resolveVoiceApp("bidule")).toBeNull();
    expect(resolveVoiceApp("")).toBeNull();
  });

  it("toutes les applications du registre sont adressables", () => {
    for (const name of voiceAppCatalogue().split(", ")) {
      const c = parseVoiceCommand(`ouvre ${name.toLowerCase()}`);
      expect(c.kind).toBe("app.open");
    }
  });
});

describe("voiceIdempotencyKey — dérivée du contenu (D4)", () => {
  const first = parseVoiceCommand("crée une mission pour vérifier les relances");
  const second = parseVoiceCommand("Crée une mission pour vérifier les relances !");
  const other = parseVoiceCommand("crée une mission pour vérifier les impayés");

  it("deux formulations identiques rendent la même clé", () => {
    expect(voiceIdempotencyKey(first)).toBe(voiceIdempotencyKey(second));
  });

  it("deux demandes différentes rendent deux clés", () => {
    expect(voiceIdempotencyKey(first)).not.toBe(voiceIdempotencyKey(other));
  });

  it("la clé est stable, préfixée et bornée", () => {
    const key = voiceIdempotencyKey(first);
    expect(key).toMatch(/^voix-[0-9a-f]{16}$/);
    expect(key).toBe(voiceIdempotencyKey(first));
  });
});

describe("contrat de sortie", () => {
  it("les intentions sont une liste fermée de cinq valeurs", () => {
    expect([...VOICE_COMMAND_KINDS]).toEqual([
      "mission.create",
      "app.open",
      "mission.execute",
      "help",
      "unknown",
    ]);
  });

  it("tout libellé d'état gouverné est en français ; un état inconnu est rendu tel quel", () => {
    expect(governedStateLabel("queued")).toBe("en file d'attente");
    expect(governedStateLabel("failed")).toBe("échouée");
    expect(governedStateLabel("etat_absent")).toBe("etat_absent");
  });

  it("toute commande produite porte un texte normalisé et un libellé", () => {
    for (const phrase of ["aide", "crée une mission pour X", "ouvre le crm", "lance la mission", "blabla"]) {
      const c = parseVoiceCommand(phrase);
      expect(c.text).toBe(normalizeVoiceText(c.text));
      expect(c.label.length).toBeGreaterThan(0);
    }
  });
});
