/**
 * Feature 027 — saisie du capital : euros affichés, centimes stockés.
 *
 * `kernel_tenants.capital_cents` est un `bigint` de centimes (0022) : toute la base monétaire du
 * produit raisonne en centimes, et un humain, lui, pense en euros. Ce fichier est le SEUL endroit
 * où le passage se fait — et il le fait sans virgule flottante.
 *
 * Pourquoi s'en donner la peine ? Parce que `Math.round(Number("1234,56".replace(",", ".")) * 100)`
 * est le genre de ligne qui a déjà rendu `1234.5599999999999` et enregistré un capital faux de un
 * centime sur une mention légale. Ici : découpage en chaînes, multiplication entière, aucune
 * opération flottante sur le montant.
 *
 * La borne haute n'est PAS redéclarée : elle vient de `company-input.ts`, qui est le contrat
 * d'entrée du serveur. Une deuxième constante ici divergerait tôt ou tard.
 */
import { MAX_CAPITAL_CENTS } from "./company-input";

export type EuroParse = { ok: true; cents: number | null } | { ok: false; error: string };

/**
 * `"1 234,56"` → `123456`. Chaîne vide (ou blanche) → `cents: null`, c'est-à-dire EFFACEMENT :
 * la distinction avec « non soumis » appartient au formulaire, pas ici.
 *
 * Accepté : espaces (y compris insécables), point ou virgule comme séparateur décimal, une ou
 * deux décimales. Refusé : tout le reste, en nommant le motif — un capital mal saisi qui serait
 * silencieusement arrondi serait une mention légale fausse.
 */
export function parseEuroAmount(raw: string): EuroParse {
  const value = raw.replace(/[\s\u00A0\u202F]/g, "");
  if (value.length === 0) return { ok: true, cents: null };

  const match = /^(\d{1,15})([.,](\d{1,2}))?$/.exec(value);
  if (!match) {
    return {
      ok: false,
      error:
        /\./.test(value) && value.split(/[.,]/).length > 2
          ? "un seul séparateur décimal, point ou virgule"
          : "montant en euros, deux décimales au maximum (ex. 1 000,50)",
    };
  }

  const integer = Number(match[1]);
  const fraction = Number((match[3] ?? "0").padEnd(2, "0"));
  const cents = integer * 100 + fraction;
  if (!Number.isSafeInteger(cents)) return { ok: false, error: "montant trop grand pour être exact" };
  if (cents > MAX_CAPITAL_CENTS) {
    return { ok: false, error: `capital au-delà de la borne autorisée (${MAX_CAPITAL_CENTS} centimes)` };
  }
  return { ok: true, cents };
}

/**
 * `123456` → `"1234,56"`. Pas de séparateur de milliers : l'entrée doit rester relisible par
 * `parseEuroAmount` telle quelle, et `1 234` comme `1234` doivent donner le même centime.
 */
export function centsToEuroInput(cents: number | null): string {
  if (cents === null || !Number.isSafeInteger(cents)) return "";
  const sign = cents < 0 ? "-" : ""; // un capital négatif est refusé par la base ; on ne le masque pas
  const abs = Math.abs(cents);
  const integer = Math.floor(abs / 100);
  const fraction = String(abs % 100).padStart(2, "0");
  return `${sign}${integer},${fraction}`;
}
