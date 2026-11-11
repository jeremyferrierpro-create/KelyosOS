/**
 * Feature 024 (P059) — tests de l'interpréteur de commande vocale (module PUR).
 *
 * Ce fichier ne monte NI navigateur NI store : il pin le CONTRAT (spec 024, FR-001..FR-010).
 * Un corpus français y est jugé tel qu'il sera prononcé — accents, casse, ponctuation, articles —
 * parce qu'une grammaire qui ne tient que sur des chaînes parfaites ne tient pas à l'oral.
 */
import { describe, it, expect } from "vitest";
import {
  VOICE_APP_ALIASES,
  VOICE_COMMAND_KINDS,
  VOICE_REQUEST_MAX,
  governedStateLabel,
  normalizeVoiceText,
  parseVoiceCommand,
  resolveVoiceApp,
  voiceAppCatalogue,
  voiceIdempotencyKey,
} from "./commands";
import { APPS, APP_MAP } from "@/lib/apps";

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
  it("les intentions sont une liste fermée de neuf valeurs", () => {
    expect([...VOICE_COMMAND_KINDS]).toEqual([
      "mission.create",
      "app.open",
      "mail.read",
      "mail.reply",
      "mail triage",
      "mail.agenda",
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

/**
 * specs/030 (C-109 / P073) **T023** — « Ouvrir Diagrammes » est dictable **sans grammaire nouvelle**.
 *
 * La preuve n'est pas qu'une phrase passe : elle est qu'**aucune règle n'a été ajoutée** pour qu'elle
 * passe. Le test « toutes les applications du registre sont adressables » (`:177`, écrit pour `024`)
 * **rougit de lui-même** dès qu'une application entre au registre sans entrée dans `VOICE_APP_ALIASES` :
 * c'est cette rouge **attendue et jouée** qui vaut démonstration, pas une phrase de plus dans un `it.each`.
 * Le libellé, lui, est dérivé de `APPS` (`commands.ts:275`) — il ne peut donc pas être joliment faux.
 */
describe("030 T023 — la douzième application est adressable sans toucher la grammaire", () => {
  it.each([
    ["ouvre diagrammes", "diagrammes"],
    ["Ouvre les diagrammes !", "diagrammes"],
    ["affiche l'atelier", "diagrammes"],
    ["montre-moi les diagrammes", "diagrammes"],
  ])("« %s » → %s", (phrase, appId) => {
    const c = parseVoiceCommand(phrase);
    expect(c.kind).toBe("app.open");
    expect(c.appId).toBe(appId);
  });

  it("le libellé entendu est celui du registre, pas une chaîne écrite pour la voix", () => {
    const c = parseVoiceCommand("ouvre diagrammes");
    expect(c.label).toBe(`Ouvrir ${APP_MAP.diagrammes.name}`);
    expect(c.label).toBe("Ouvrir Diagrammes");
    expect(voiceAppCatalogue()).toContain("Diagrammes");
    expect(voiceAppCatalogue().split(", ")).toHaveLength(APPS.length);
  });

  it("`VOICE_APP_ALIASES` couvre exactement le registre : pas d'app sans alias, pas d'alias orphelin", () => {
    expect(Object.keys(VOICE_APP_ALIASES).sort()).toEqual(APPS.map((a) => a.id).sort());
  });

  it("rien n'est deviné : deux mots hors registre restent un refus qui nomme ce qui existe", () => {
    const c = parseVoiceCommand("ouvre l'atelier diagrammes");
    expect(c.kind).toBe("unknown");
    expect(c.appId).toBeUndefined();
    expect(c.reason).toContain(voiceAppCatalogue());
  });
});

/**
 * `specs/032` **T023** — la **treizième** application est adressable sans toucher la grammaire, et sans voler
 * l'alias d'une autre (D-9 : `"atelier"` reste à `diagrammes`).
 *
 * Le libellé entendu est **dérivé** de `APPS` (`commands.ts` : `Ouvrir ${APP_MAP[appId].name}`) : ce fichier ne
 * fait qu'ajouter des cas, il n'écrit aucune phrase nouvelle dans la grammaire.
 */
describe("032 T023 — la treizième application (maquettes) est adressable, sans collision d'alias", () => {
  it.each([
    ["ouvre maquettes", "maquettes"],
    ["Ouvre les maquettes !", "maquettes"],
    ["affiche la maquette", "maquettes"],
    ["montre-moi le maquettage", "maquettes"],
    ["ouvre wireframes", "maquettes"],
  ])("« %s » → %s", (phrase, appId) => {
    const c = parseVoiceCommand(phrase);
    expect(c.kind).toBe("app.open");
    expect(c.appId).toBe(appId);
  });

  it("le libellé entendu est celui du registre, dérivé et non écrit pour la voix", () => {
    const c = parseVoiceCommand("ouvre maquettes");
    expect(c.label).toBe(`Ouvrir ${APP_MAP.maquettes.name}`);
    expect(c.label).toBe("Ouvrir Maquettes");
    expect(voiceAppCatalogue()).toContain("Maquettes");
  });

  it("« atelier » reste à `diagrammes` : aucun alias n'est volé par la treizième", () => {
    expect(resolveVoiceApp("atelier")).toBe("diagrammes");
    expect(resolveVoiceApp("l'atelier")).toBe("diagrammes");
    expect(VOICE_APP_ALIASES.maquettes).not.toContain("atelier");
  });

  it("aucun alias n'est revendiqué deux fois dans la liste fermée", () => {
    const vus = new Map<string, string>();
    for (const [appId, alias] of Object.entries(VOICE_APP_ALIASES)) {
      for (const a of alias) {
        const precedent = vus.get(a);
        expect(precedent, `alias « ${a} » revendiqué par ${precedent} ET ${appId}`).toBeUndefined();
        vus.set(a, appId);
      }
    }
  });

  it("le catalogue vocal porte seize applications, une par AppId", () => {
    expect(voiceAppCatalogue().split(", ")).toHaveLength(APPS.length);
    expect(APPS.length).toBe(16);
  });

  it("l'agenda est pilotable à la voix : voir, créer, annuler → application Agenda", () => {
    expect(parseVoiceCommand("mes rendez-vous").appId).toBe("calendar");
    expect(parseVoiceCommand("ouvre l'agenda").appId).toBe("calendar");
    const creation = parseVoiceCommand("crée un rendez-vous demain 10h avec Marie");
    expect(creation.kind).toBe("mail.agenda");
    expect(creation.appId).toBe("calendar");
    expect(creation.request ?? "").toContain("demain");
    const annulation = parseVoiceCommand("annule le rendez-vous de demain");
    expect(annulation.kind).toBe("mail.agenda");
    expect(annulation.appId).toBe("calendar");
  });

  it("la production est pilotable à la voix : ouvrir le hub", () => {
    expect(parseVoiceCommand("ouvre la production").appId).toBe("production");
    expect(parseVoiceCommand("ouvre le hub").appId).toBe("production");
  });
});
