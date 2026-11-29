/**
 * KelyOS — second passage DOMPurify côté client pour le HTML de courriel.
 *
 * `sanitizeMailHtml` (gmail.ts) nettoie à l'ingestion côté serveur avec une
 * allowlist regex ; ce module ajoute la défense en profondeur AU RENDU :
 * DOMPurify parse le DOM réel (immunisé contre les mutations XSS que les
 * regex ne voient pas). Le serveur reste la première barrière ; ici on ne
 * fait que retirer ce qui aurait survécu.
 *
 * Module CLIENT-safe : importé uniquement par des composants "use client".
 */
import DOMPurify from "dompurify";

const MAIL_PROFILE = {
  ALLOWED_TAGS: [
    "p", "div", "span", "br", "hr", "b", "strong", "i", "em", "u", "s",
    "a", "ul", "ol", "li", "h1", "h2", "h3", "h4", "blockquote",
    "pre", "code", "table", "thead", "tbody", "tr", "td", "th",
  ],
  ALLOWED_ATTR: ["href"],
  ALLOWED_URI_REGEXP: /^(https?:|mailto:)/i,
  FORBID_TAGS: ["style", "form", "input", "button", "select", "textarea", "img", "svg", "math"],
};

/** HTML de courriel sûr pour `dangerouslySetInnerHTML`. Entrée non-string → "". */
export function sanitizeMailHtmlClient(html: string | null | undefined): string {
  if (!html) return "";
  return DOMPurify.sanitize(html, MAIL_PROFILE);
}
