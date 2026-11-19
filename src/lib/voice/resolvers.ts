/**
 * KelyOS — résolveurs LOCAUX en cascade (spec 060 phase 2, B1 — inspiré de
 * l'audit Jarvis `reponse_locale`/`resoudre_*_localement`).
 *
 * Module PUR : aucune E/S, aucune API. Répond instantanément aux demandes
 * triviales SANS consommer le LLM ni la VRAM — le pipeline vocal appelle
 * `resolveLocal()` AVANT le moteur de réponse.
 *
 * Porté de Jarvis avec corrections :
 *  - `eval()` remplacé par un évaluateur arithmétique borné (jamais d'eval) ;
 *  - conversions marquées « approximatif » quand le taux est figé ;
 *  - persona Kelyos (secrétaire), pas JARVIS ;
 *  - `userName` injecté — jamais de nom en dur.
 */

export interface LocalContext {
  /** Prénom de l'utilisateur (session), ex. "Jérémy". Absent = formulations neutres. */
  userName?: string;
  /** Date/heure injectables pour les tests déterministes. */
  now?: Date;
}

const t = (ctx: LocalContext) => ctx.userName ?? "";
const vous = (ctx: LocalContext) => (ctx.userName ? `, ${ctx.userName}` : "");

// ── B1a · Réponses conversationnelles instantanées ────────────────────────

const pick = <T,>(arr: readonly T[]): T => arr[Math.floor(Math.random() * arr.length)];

function reponseLocale(texte: string, ctx: LocalContext): string | null {
  const s = texte.toLowerCase().trim();
  const name = t(ctx);
  const h = (ctx.now ?? new Date()).getHours();
  const moment = h >= 18 ? "Bonsoir" : h >= 12 ? "Bon après-midi" : "Bonjour";

  if (["bonjour", "salut", "hello", "hey kelyos", "bonsoir", "coucou", "yo kelyos", "bien le bonjour"].some((m) => s.includes(m))) {
    return pick([
      `${moment}${vous(ctx)} ! Kelyos opérationnel — que puis-je faire pour vous ?`,
      `${moment}${name ? ` ${name}` : ""} ! Tous mes systèmes sont en ligne.`,
      `Ah, ${moment.toLowerCase()}${vous(ctx)}. Je vous attendais.`,
    ]);
  }
  if (["comment tu vas", "tu vas bien", "ça va toi", "ca va toi", "comment ça va", "comment ca va", "en forme"].some((m) => s.includes(m))) {
    return pick([
      `Très bien${vous(ctx)} — moteurs locaux à plein régime, je suis prêt.`,
      `Parfaitement opérationnel. Mes modèles locaux sont à jour, que puis-je faire ?`,
      `En excellente forme${vous(ctx)}. Que puis-je faire pour vous ?`,
    ]);
  }
  if (["merci", "thank you", "thanks", "c'est gentil", "super merci", "merci kelyos", "bravo", "beau travail"].some((m) => s.includes(m))) {
    return pick([
      `Avec plaisir${vous(ctx)} — c'est exactement pour ça que j'existe.`,
      `Je vous en prie. Votre satisfaction est ma priorité.`,
      `Tout le plaisir est pour moi. N'hésitez pas si autre chose est nécessaire.`,
    ]);
  }
  if (["au revoir", "bye", "à bientôt", "à plus", "bonne nuit", "bonne soirée", "bonne journée", "ciao", "tchao"].some((m) => s.includes(m))) {
    return pick([
      `À bientôt${vous(ctx)} ! Je reste en veille, prêt à revenir.`,
      `Bonne journée${vous(ctx)} — je serai là dès votre retour.`,
      `Au revoir${vous(ctx)}. Kelyos passe en mode veille.`,
    ]);
  }
  if (["raconte-moi une blague", "raconte moi une blague", "fais-moi rire", "dis une blague", "une blague", "joke"].some((m) => s.includes(m))) {
    return pick([
      "Pourquoi les plongeurs plongent-ils toujours en arrière ? Parce que sinon ils tomberaient dans le bateau !",
      "Qu'est-ce qu'un canif ? Un petit fien.",
      "Pourquoi l'épouvantail a-t-il reçu un prix ? Parce qu'il était exceptionnel dans son domaine.",
    ]);
  }
  if (["t'es incroyable", "tu es incroyable", "t'es génial", "j'adore kelyos", "j'aime kelyos", "t'es parfait"].some((m) => s.includes(m))) {
    return pick([
      `Vous me flattez${vous(ctx)} — mais je dois admettre que c'est mérité.`,
      `Merci ! J'ai été conçu pour l'excellence — il semble que ça fonctionne.`,
    ]);
  }
  if (["qui es-tu", "ton nom", "t'appelle comment", "c'est quoi kelyos", "qui est kelyos"].some((m) => s.includes(m))) {
    return "Je suis Kelyos — votre système d'exploitation agentique. Je relie vos applications, vos modèles locaux et vos données pour exécuter vos demandes, à la voix ou à l'écrit.";
  }
  if (["ton créateur", "qui t'a créé", "qui t'a cree", "qui est le créateur", "qui est techenclair"].some((m) => s.includes(m))) {
    return "J'ai été conçu pour vous servir — c'est votre système, votre espace de travail.";
  }
  if (s.includes("heure") || s.includes("quelle heure")) {
    return `Il est ${String((ctx.now ?? new Date()).getHours()).padStart(2, "0")}:${String((ctx.now ?? new Date()).getMinutes()).padStart(2, "0")}.`;
  }
  if (["date", "quel jour", "le combien", "quel mois", "quelle année"].some((m) => s.includes(m))) {
    const d = (ctx.now ?? new Date()).toLocaleDateString("fr-FR", { weekday: "long", day: "numeric", month: "long", year: "numeric" });
    return `Nous sommes le ${d}.`;
  }
  return null;
}

// ── B1b · Mathématique — évaluateur arithmétique borné ─────────────────────
// JAMAIS eval() : grammaire explicite + - * / ** ( ) sqrt, nombres, points.
// Profondeur et longueur bornées → pas d'explosion ni d'injection.

type Tok = { k: "num"; v: number } | { k: "op"; v: string } | { k: "lp" } | { k: "rp" };

function tokenizeMath(expr: string): Tok[] | null {
  const toks: Tok[] = [];
  let i = 0;
  while (i < expr.length) {
    const c = expr[i];
    if (/\s/.test(c)) { i++; continue; }
    if (/[0-9.]/.test(c)) {
      let j = i;
      while (j < expr.length && /[0-9.]/.test(expr[j])) j++;
      const n = Number(expr.slice(i, j));
      if (!Number.isFinite(n)) return null;
      toks.push({ k: "num", v: n });
      i = j; continue;
    }
    if (expr.startsWith("**", i)) { toks.push({ k: "op", v: "**" }); i += 2; continue; }
    if ("+-*/".includes(c)) { toks.push({ k: "op", v: c }); i++; continue; }
    if (c === "(") { toks.push({ k: "lp" }); i++; continue; }
    if (c === ")") { toks.push({ k: "rp" }); i++; continue; }
    return null; // caractère non supporté → refus
  }
  return toks;
}

function toRpn(toks: Tok[]): Tok[] | null {
  const prec: Record<string, number> = { "+": 1, "-": 1, "*": 2, "/": 2, "**": 3 };
  const out: Tok[] = [];
  const stack: Tok[] = [];
  for (const tk of toks) {
    if (tk.k === "num") out.push(tk);
    else if (tk.k === "op") {
      while (stack.length) {
        const top = stack[stack.length - 1];
        if (top.k === "op" && (prec[top.v] > prec[tk.v] || (prec[top.v] === prec[tk.v] && tk.v !== "**"))) {
          out.push(stack.pop()!);
        } else break;
      }
      stack.push(tk);
    } else if (tk.k === "lp") stack.push(tk);
    else {
      while (stack.length && stack[stack.length - 1].k !== "lp") out.push(stack.pop()!);
      if (!stack.length) return null;
      stack.pop();
    }
  }
  while (stack.length) {
    const tk = stack.pop()!;
    if (tk.k !== "op") return null;
    out.push(tk);
  }
  return out;
}

function evalRpn(toks: Tok[]): number | null {
  const st: number[] = [];
  for (const tk of toks) {
    if (tk.k === "num") { st.push(tk.v); continue; }
    if (tk.k !== "op" || st.length < 2) return null;
    const b = st.pop()!, a = st.pop()!;
    let r: number;
    switch (tk.v) {
      case "+": r = a + b; break;
      case "-": r = a - b; break;
      case "*": r = a * b; break;
      case "/": if (b === 0) return null; r = a / b; break;
      case "**": if (Math.abs(b) > 1000 || Math.abs(a) > 1e6) return null; r = Math.pow(a, b); break;
      default: return null;
    }
    if (!Number.isFinite(r) || Math.abs(r) > 1e15) return null;
    st.push(r);
  }
  return st.length === 1 ? st[0] : null;
}

/** Extrait et évalue une expression arithmétique sûre. null si rien à résoudre. */
export function resoudreMath(texte: string): string | null {
  let s = texte.toLowerCase().replace(/\?/g, "").trim();
  const prefixes = ["combien font", "calcule", "calculez", "résous", "resous", "quel est le résultat de", "combien ça fait", "ca fait"];
  for (const p of prefixes) if (s.startsWith(p)) { s = s.slice(p.length).trim(); break; }
  s = s.replace(/fois/g, "*").replace(/multiplier par/g, "*").replace(/divisé par/g, "/").replace(/divise par/g, "/");
  s = s.replace(/plus/g, "+").replace(/moins/g, "-");
  s = s.replace(/au carré/g, "**2").replace(/au cube/g, "**3").replace(/puissance/g, "**");

  // sqrt : « racine carrée de 9 » / « racine de 9 »
  const sqrtM = s.match(/racine\s+(?:carrée\s+de\s+|de\s+)?(\d+(?:[.,]\d+)?)/);
  if (sqrtM && !/[+\-*/()]/.test(s.replace(sqrtM[0], ""))) {
    const n = Number(sqrtM[1].replace(",", "."));
    if (Number.isFinite(n) && n >= 0) {
      const r = Math.sqrt(n);
      return `La racine carrée de ${sqrtM[1]} est ${Number.isInteger(r) ? r : Math.round(r * 1000) / 1000}.`;
    }
  }

  // On ne garde que la sous-expression mathématique : chiffres, opérateurs, parenthèses.
  const expr = s.replace(/[^0-9+\-*/.()**\s]/g, " ").replace(/\s+/g, " ").trim();
  if (!expr || !/[0-9]/.test(expr)) return null;
  if (expr.length > 120) return null;

  const toks = tokenizeMath(expr);
  if (!toks) return null;
  const rpn = toRpn(toks);
  if (!rpn) return null;
  const r = evalRpn(rpn);
  if (r === null) return null;

  const fmt = Number.isInteger(r) ? r : Math.round(r * 1000) / 1000;
  const pretty = expr.replace(/\*\*/g, " puissance ").replace(/\*/g, " fois ").replace(/\//g, " divisé par ").replace(/[()+]/g, "").replace(/\s+/g, " ").trim();
  return `Le résultat de ${pretty || expr} est ${fmt}.`;
}

// ── B1c · Conversions (taux figés → « environ », honnête) ──────────────────

const KM_TO_MILES = 0.621371;
const EUR_USD = 1.08; // taux approximatif figé — affiché comme tel
const KG_TO_LB = 2.20462;

export function resoudreConversion(texte: string): string | null {
  const s = ` ${texte.toLowerCase().replace(/\?/g, "")} `;
  const num = /(-?\d+(?:[.,]\d+)?)/;

  const km = s.match(new RegExp(`${num.source}\\s*(?:km|kilomètres?|kilometres?)`));
  if (km && s.includes("mile")) {
    const v = Number(km[1].replace(",", "."));
    return `${km[1]} kilomètres font environ ${Math.round(v * KM_TO_MILES * 100) / 100} miles.`;
  }
  const miles = s.match(new RegExp(`${num.source}\\s*(?:miles?|milles?)`));
  if (miles && (s.includes("km") || s.includes("kilom"))) {
    const v = Number(miles[1].replace(",", "."));
    return `${miles[1]} miles font environ ${Math.round((v / KM_TO_MILES) * 100) / 100} kilomètres.`;
  }

  const celsius = s.match(new RegExp(`${num.source}\\s*(?:degrés?|degres?|°)?\\s*(?:celsius|c)\\b`));
  if (celsius && s.includes("fahrenheit")) {
    const v = Number(celsius[1].replace(",", "."));
    return `${celsius[1]} degrés Celsius font ${Math.round((v * 9 / 5 + 32) * 10) / 10} degrés Fahrenheit.`;
  }
  const fahrenheit = s.match(new RegExp(`${num.source}\\s*(?:degrés?|degres?|°)?\\s*fahrenheit`));
  if (fahrenheit && (s.includes("celsius") || s.includes("c)"))) {
    const v = Number(fahrenheit[1].replace(",", "."));
    return `${fahrenheit[1]} degrés Fahrenheit font ${Math.round(((v - 32) * 5 / 9) * 10) / 10} degrés Celsius.`;
  }

  const euros = s.match(new RegExp(`${num.source}\\s*euros?`));
  if (euros && s.includes("dollar")) {
    const v = Number(euros[1].replace(",", "."));
    return `${euros[1]} euros font environ ${Math.round(v * EUR_USD * 100) / 100} dollars (taux approximatif).`;
  }
  const dollars = s.match(new RegExp(`${num.source}\\s*dollars?`));
  if (dollars && s.includes("euro")) {
    const v = Number(dollars[1].replace(",", "."));
    return `${dollars[1]} dollars font environ ${Math.round((v / EUR_USD) * 100) / 100} euros (taux approximatif).`;
  }

  const kg = s.match(new RegExp(`${num.source}\\s*(?:kg|kilos?)`));
  if (kg && s.includes("livre")) {
    const v = Number(kg[1].replace(",", "."));
    return `${kg[1]} kilos font environ ${Math.round(v * KG_TO_LB * 100) / 100} livres.`;
  }
  return null;
}

// ── B1d · Français : définitions + conjugaison basique ─────────────────────

const DEFINITIONS: Record<string, string> = {
  "intelligence artificielle": "Ensemble de théories et de techniques visant à réaliser des machines capables de simuler l'intelligence humaine.",
  "ia": "Intelligence artificielle.",
  "kelyos": "Votre système d'exploitation agentique — applications, modèles locaux et données reliés.",
  "algorithme": "Suite finie et ordonnée d'opérations permettant de résoudre un problème.",
  "api": "Interface de programmation applicative — un contrat qui permet à deux logiciels de se parler.",
};

const CONJUGAISONS: Record<string, string> = {
  "être": "Je suis, tu es, il est, nous sommes, vous êtes, ils sont.",
  "avoir": "J'ai, tu as, il a, nous avons, vous avez, ils ont.",
  "aller": "Je vais, tu vas, il va, nous allons, vous allez, ils vont.",
  "faire": "Je fais, tu fais, il fait, nous faisons, vous faites, ils font.",
};

export function resoudreFrancais(texte: string): string | null {
  const s = texte.toLowerCase().replace(/\?/g, "").trim();
  if (["définition de", "definis le mot", "définis le mot", "c'est quoi", "c est quoi"].some((p) => s.includes(p))) {
    const mot = s.split(/définition de|definis le mot|définis le mot|c'est quoi|c est quoi/).pop()!
      .replace(/^(l'|la |le |les |un |une )/, "").trim();
    const def = DEFINITIONS[mot];
    if (def) return `La définition de ${mot} : ${def}`;
  }
  if (s.includes("conjugue") || s.includes("conjugaison")) {
    for (const [verbe, conj] of Object.entries(CONJUGAISONS)) {
      if (s.includes(verbe)) return `Verbe ${verbe} au présent : ${conj}`;
    }
  }
  return null;
}

// ── B1e · Traduction — mini-dictionnaire local (mots courants) ─────────────

const TRAD: Record<string, { en: string; es: string; de: string }> = {
  "bonjour": { en: "hello", es: "hola", de: "hallo" },
  "merci": { en: "thank you", es: "gracias", de: "danke" },
  "au revoir": { en: "goodbye", es: "adiós", de: "auf wiedersehen" },
  "oui": { en: "yes", es: "sí", de: "ja" },
  "non": { en: "no", es: "no", de: "nein" },
  "ami": { en: "friend", es: "amigo", de: "freund" },
  "maison": { en: "house", es: "casa", de: "haus" },
  "ordinateur": { en: "computer", es: "ordenador", de: "computer" },
  "chat": { en: "cat", es: "gato", de: "katze" },
  "chien": { en: "dog", es: "perro", de: "hund" },
};

export function resoudreTraduction(texte: string): string | null {
  const s = texte.toLowerCase().replace(/\?/g, "").trim();
  const isTr = ["traduis", "traduction", "comment dit-on", "en anglais", "en espagnol", "en allemand", "say in english"].some((p) => s.includes(p));
  if (!isTr) return null;
  const cible = s.includes("espagnol") ? "es" : s.includes("allemand") ? "de" : "en";
  const nom = { en: "anglais", es: "espagnol", de: "allemand" }[cible];
  for (const [fr, dict] of Object.entries(TRAD)) {
    if (s.includes(fr)) {
      const mot = fr.split(" ")[0]; // « au revoir » → on essaie la forme complète d'abord
      const hit = TRAD[fr.includes(" ") ? fr : mot] ?? TRAD[mot];
      if (hit) return `« ${fr} » se dit ${hit[cible as "en" | "es" | "de"]} en ${nom}.`;
    }
  }
  // Mot isolé en fin de phrase (« traduis chat »)
  const dernier = s.split(/\s+/).pop() ?? "";
  if (TRAD[dernier]) return `« ${dernier} » se dit ${TRAD[dernier][cible as "en" | "es" | "de"]} en ${nom}.`;
  return null;
}

// ── Cascade ────────────────────────────────────────────────────────────────

/**
 * Tente une réponse LOCALE — null si le LLM doit prendre le relais.
 * Ordre : conversationnel → math → français → conversion → traduction.
 */
export function resolveLocal(texte: string, ctx: LocalContext = {}): string | null {
  return (
    reponseLocale(texte, ctx) ??
    resoudreMath(texte) ??
    resoudreFrancais(texte) ??
    resoudreConversion(texte) ??
    resoudreTraduction(texte)
  );
}
