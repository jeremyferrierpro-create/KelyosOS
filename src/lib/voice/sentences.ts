/**
 * KelyOS — découpage du texte de réponse en phrases pour la synthèse TTS.
 *
 * Module PUR : le flux `response.output_text.delta` arrive en morceaux ;
 * seules les phrases COMPLÈTES (fin de phrase suivie d'un espace, ou
 * saut de ligne) sont envoyées à la synthèse — le reste reste en tampon
 * jusqu'au prochain delta ou au flush final (`final=true` côté client).
 *
 * Règles :
 *  - « 3.5 », « M. Dupont » sans espace après le point ne coupent pas ;
 *  - les guillemets/parenthèses fermants après la ponctuation sont inclus ;
 *  - une phrase terminale sans ponctuation est rejetée en `rest` — elle
 *    partira au flush de fin de réponse.
 */

const BOUNDARY = /[.!?…]+["'»’)\]]*(?=\s)|\n+/g;

export function drainSentences(buffer: string): { sentences: string[]; rest: string } {
  const sentences: string[] = [];
  let last = 0;
  let m: RegExpExecArray | null;
  BOUNDARY.lastIndex = 0;
  while ((m = BOUNDARY.exec(buffer)) !== null) {
    const end = m.index + m[0].length;
    const s = buffer.slice(last, end).trim();
    if (s) sentences.push(s);
    last = end;
  }
  return { sentences, rest: buffer.slice(last) };
}
