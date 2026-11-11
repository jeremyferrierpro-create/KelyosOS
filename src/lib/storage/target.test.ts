/**
 * Feature 046 (D-FK-02) — contrat de la cible d'objet `/api/storage`.
 *
 * Verrouille la décision D-3 : **le bucket n'est plus une entrée client**. Ces tests
 * prouvent, sans serveur et sans environnement :
 *  - qu'un `bucket` fourni est **refusé en nommant le paramètre** (SC-004), et que sa
 *    valeur ne se retrouve **jamais** dans la cible décidée ;
 *  - que la cible d'un appel valide est **uniquement** celle du résolveur (la dérivaison
 *    par catégorie est l'unique chemin), le résolveur étant **injecté** donc compté ;
 *  - que `key` absente et catégorie hors des six sont refusées **nommément** ;
 *  - que le refus de `bucket` est antérieur aux autres refus — un appelant qui envoie un
 *    bucket doit apprendre la vérité même si sa requête est par ailleurs incomplète.
 */
import { describe, it, expect, vi } from "vitest";
import { STORAGE_CATEGORIES, assessStorageQuery, type StorageCategory } from "./target";

function resolver(buckets: Record<string, string> = {}) {
  const spy = vi.fn((category?: StorageCategory) =>
    category ? buckets[category] ?? `bucket-${category}` : buckets.default ?? "bucket-default",
  );
  return { resolveBucket: spy, spy };
}

describe("résolution serveur de la cible /api/storage (T004)", () => {
  it("refuse `bucket` EN NOMMANT le paramètre, et ne rend jamais ce bucket", () => {
    const d = assessStorageQuery({ key: "a/b.txt", bucket: "backups" }, resolver());
    expect(d.ok).toBe(false);
    if (!d.ok) {
      expect(d.code).toBe("bucket_not_supported");
      expect(d.message).toContain("bucket");
      expect(d.details.parameter).toBe("bucket");
      expect(JSON.stringify(d)).not.toContain('"backups"');
    }
  });

  it("le refus de `bucket` est ANTÉRIEUR aux autres refus (bucket + key absente → bucket_not_supported)", () => {
    const d = assessStorageQuery({ bucket: "anything" }, resolver());
    expect(d.ok).toBe(false);
    if (!d.ok) expect(d.code).toBe("bucket_not_supported");
  });

  it("`bucket` vide ou null n'est pas un envoi de bucket (pas de refus pour une query absente)", () => {
    expect(assessStorageQuery({ key: "k", bucket: "" }, resolver()).ok).toBe(true);
    expect(assessStorageQuery({ key: "k", bucket: null }, resolver()).ok).toBe(true);
  });

  it("key absente ou vide → missing_key nommé", () => {
    for (const key of [undefined, null, "", "   "]) {
      const d = assessStorageQuery({ key }, resolver());
      expect(d.ok).toBe(false);
      if (!d.ok) {
        expect(d.code).toBe("missing_key");
        expect(d.message).toContain("key");
      }
    }
  });

  it("catégorie hors des six → invalid_category, et la liste autorisée est nommée", () => {
    const d = assessStorageQuery({ key: "k", category: "secrets" }, resolver());
    expect(d.ok).toBe(false);
    if (!d.ok) {
      expect(d.code).toBe("invalid_category");
      expect(d.message).toContain("secrets");
      expect(d.message).toContain(STORAGE_CATEGORIES.join(", "));
    }
  });

  it("catégorie valide → bucket UNIQUEMENT dérivé, résolveur appelé avec la catégorie", () => {
    const { resolveBucket, spy } = resolver({ media: "media-exact" });
    const d = assessStorageQuery({ key: "k", category: "media" }, { resolveBucket });
    expect(d.ok).toBe(true);
    if (d.ok) {
      expect(d.target).toEqual({ key: "k", bucket: "media-exact", category: "media" });
      expect(spy).toHaveBeenCalledWith("media");
    }
  });

  it("aucune catégorie → bucket du résolveur par défaut (la route ne fournit pas de cible)", () => {
    const d = assessStorageQuery({ key: "k" }, resolver({ default: "defaut-serveur" }));
    expect(d.ok && d.target.bucket).toBe("defaut-serveur");
    expect(d.ok && d.target.category).toBeNull();
  });

  it("les six catégories héritées de la route sont la liste fermée", () => {
    expect(STORAGE_CATEGORIES).toEqual(["assets", "media", "documents", "exports", "uploads", "backups"]);
  });

  it("la clé est rendue trimmée, jamais modifiée au-delà (cette unité ne borne pas les préfixes)", () => {
    const d = assessStorageQuery({ key: "  exports/2026/f.pdf  " }, resolver());
    expect(d.ok && d.target.key).toBe("exports/2026/f.pdf");
  });
});
