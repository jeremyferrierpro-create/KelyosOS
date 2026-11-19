import { describe, expect, it } from "vitest";

import { markdownToHtml } from "./markdown";

describe("markdown → HTML sûr (T036)", () => {
  it("échappe tout HTML/script injecté", () => {
    const html = markdownToHtml('# Titre\n\n<script>alert(1)</script>\n\n<img src=x onerror=alert(1)>');
    expect(html).not.toContain("<script>");
    expect(html).not.toContain("<img");
    expect(html).toContain("&lt;script&gt;");
  });

  it("titres, listes, code inline et bloc", () => {
    const html = markdownToHtml(
      "# Titre\n\n## Section\n\n- un\n- deux\n\nTexte avec `code`.\n\n```ts\nconst x = 1 < 2;\n```\n",
    );
    expect(html).toContain("<h1>Titre</h1>");
    expect(html).toContain("<h2>Section</h2>");
    expect(html).toContain("<ul><li>un</li><li>deux</li></ul>");
    expect(html).toContain("<code>code</code>");
    expect(html).toContain('<pre><code class="lang-ts">const x = 1 &lt; 2;</code></pre>');
  });

  it("lien externe http(s) seulement", () => {
    const html = markdownToHtml("[ok](https://ex.com) [js](javascript:alert(1))");
    expect(html).toContain('<a href="https://ex.com">ok</a>');
    // Le schéma javascript: n'est JAMAIS promu en href — le texte reste littéral.
    expect(html).not.toContain('href="javascript:');
  });
});
