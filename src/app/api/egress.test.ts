/**
 * Feature 025 — T016 : garde d'egress de `src/app/api` (aucun `fetch` tiers hors passerelle).
 *
 * Ce test fige un invariant structurel, pas un comportement : dans les sources de production
 * des routes (`src/app/api/**`, fichiers `*.test.ts` exclus), AUCUN appel `fetch(...)` direct
 * vers l'extérieur n'est permis. Toute sortie HTTP passe par `callUpstream`
 * (`src/lib/connectors/gateway.ts`), seule à tenir les bornes, les en-têtes déclarés, le
 * délai et l'assainissement anti-fuite. Un `fetchImpl: fetch` injecté au service est une
 * RÉFÉRENCE passée à la passerelle, pas un appel — la regex ne l'attrape pas et ne doit pas
 * l'attraper : c'est exactement le chemin autorisé.
 *
 * Liste d'exceptions ÉCRITE (exigence T016) :
 *   - `image.pollinations.ai` — prévu comme exception par la tâche, il NE L'EST PAS : la
 *     route `/api/image` passe par la passerelle (`design.pollinations` déclaré,
 *     `OpSpec.binary`). La liste est donc VIDE ; l'inscrire ici est ce qui rend la liste
 *     vérifiable : si un jour un `fetch` direct réapparaît, ce test rougit avec le nom du
 *     fichier, et aucune exception tacite n'existe.
 */
import { describe, it, expect } from "vitest";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";

/** Racine des routes, en relatif depuis ce fichier de test (ESM : pas de `__dirname`). */
const API_ROOT = fileURLToPath(new URL(".", import.meta.url));

/** `fetch(` d'appel — pas `fetchImpl: fetch` (référence), pas `refresh(` (préfixe mot). */
const FETCH_CALL = /\bfetch\s*\(/g;

/** Exceptions nommées — liste fermée ÉCRITE, volontairement vide (voir en-tête). */
const EXCEPTIONS: readonly string[] = [];

function walk(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) {
      out.push(...walk(full));
    } else if (/\.(ts|tsx)$/.test(entry) && !entry.endsWith(".test.ts")) {
      out.push(full);
    }
  }
  return out;
}

describe("egress — aucun fetch tiers hors passerelle dans src/app/api", () => {
  it("les sources de production des routes n'appellent jamais fetch() directement", () => {
    const offenders: string[] = [];
    for (const file of walk(API_ROOT)) {
      const rel = relative(API_ROOT, file).replace(/\\/g, "/");
      if (EXCEPTIONS.includes(rel)) continue;
      if (FETCH_CALL.test(readFileSync(file, "utf8"))) offenders.push(rel);
      FETCH_CALL.lastIndex = 0;
    }
    expect(offenders, `fetch() direct hors passerelle : ${offenders.join(", ")}`).toEqual([]);
  });

  it("la liste d'exceptions est fermée et nommée — y inscrire un fichier est un acte de revue", () => {
    // Le contrat de T016 : la liste doit exister, être écrite, et être vide à ce jour.
    expect(EXCEPTIONS).toEqual([]);
  });
});
