import { describe, expect, it } from "vitest";
import { validateCustomConnector } from "./custom";

describe("connecteur custom — validation stricte (spec 059 phase 3)", () => {
  it("accepte https et http loopback, refuse http distant", () => {
    expect(validateCustomConnector({ name: "Mon MCP", url: "https://mcp.example.com/sse" }).url).toContain("https://");
    expect(validateCustomConnector({ name: "Local", url: "http://127.0.0.1:8080/mcp" }).url).toContain("127.0.0.1");
    expect(() => validateCustomConnector({ name: "X", url: "http://exemple.com/mcp" })).toThrow(/https requis/);
    expect(() => validateCustomConnector({ name: "X", url: "http://192.168.1.10/mcp" })).toThrow(/https requis/);
  });
  it("refuse identifiants embarqués, javascript:, et données invalides", () => {
    expect(() => validateCustomConnector({ name: "X", url: "https://u:p@mcp.example.com/" })).toThrow(/identifiants/);
    expect(() => validateCustomConnector({ name: "X", url: "javascript:alert(1)" })).toThrow(/https requis/);
    expect(() => validateCustomConnector({ name: "", url: "https://mcp.example.com" })).toThrow(/nom invalide/);
    expect(() => validateCustomConnector({ name: "X".repeat(61), url: "https://mcp.example.com" })).toThrow(/nom invalide/);
    expect(() => validateCustomConnector({ name: "X", url: "https://mcp.example.com", token: "a b" })).toThrow(/jeton invalide/);
  });
  it("nom et jeton bornés, token optionnel", () => {
    const v = validateCustomConnector({ name: "  Borné  ", url: "https://mcp.example.com", token: "abc123" });
    expect(v.name).toBe("Borné");
    expect(v.token).toBe("abc123");
    expect(validateCustomConnector({ name: "Sans jeton", url: "https://mcp.example.com" }).token).toBeUndefined();
  });
});
