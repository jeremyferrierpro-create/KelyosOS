/**
 * Feature 046 (D-FK-02) — résolution SERVEUR de la cible d'objet, en pur.
 *
 * Ce qui change, et pourquoi : `/api/storage` lisait le `bucket` **dans la query**
 * (mesuré `route.ts` L58 et L73) et le passait tel quel à `presignedGetUrl`/`deleteObject`.
 * Un visiteur pouvait donc faire signer ou détruire un objet dans **n'importe quel** bucket
 * de l'exposition Neon. La cible n'est plus une entrée client : elle est **dérivée** de la
 * catégorie par `resolveBucket` (`src/lib/storage/s3.ts` L56–61), et un `bucket` fourni est
 * **refusé en nommant le paramètre** — ignorer silencieusement l'entrée laisserait l'appelant
 * croire à une cible qu'il n'a pas obtenue.
 *
 * Le module ne lit **pas** l'environnement : `resolveBucket` est **injecté**, donc un test
 * prouve la dérivaison sans dépendre d'une valeur de `.env.local`.
 */

/** Les six catégories déjà déclarées par la route (`CategoryEnum`, mesuré L19). */
export const STORAGE_CATEGORIES = ["assets", "media", "documents", "exports", "uploads", "backups"] as const;

export type StorageCategory = (typeof STORAGE_CATEGORIES)[number];

export type StorageTargetCode = "bucket_not_supported" | "missing_key" | "invalid_category";

export interface StorageTarget {
  key: string;
  bucket: string;
  category: StorageCategory | null;
}

export type StorageTargetDecision =
  | { ok: true; target: StorageTarget }
  | { ok: false; code: StorageTargetCode; message: string; details: Record<string, string> };

const isCategory = (value: string): value is StorageCategory =>
  (STORAGE_CATEGORIES as readonly string[]).includes(value);

export interface StorageQueryInput {
  key?: string | null;
  category?: string | null;
  /** Présence **seule** examinée : la valeur n'est jamais lue comme cible. */
  bucket?: string | null;
}

/**
 * Ordonne les refus : `bucket` d'abord (c'est la porte fermée, un appelant qui l'envoie doit
 * l'apprendre même si sa requête est par ailleurs invalide), puis `key`, puis `category`.
 */
export function assessStorageQuery(
  input: StorageQueryInput,
  deps: { resolveBucket: (category?: StorageCategory) => string },
): StorageTargetDecision {
  if (input.bucket !== undefined && input.bucket !== null && input.bucket !== "") {
    return {
      ok: false,
      code: "bucket_not_supported",
      message:
        "Le paramètre « bucket » n'est plus pris en charge : la cible est dérivée côté serveur " +
        `à partir de la catégorie (${STORAGE_CATEGORIES.join(", ")}).`,
      details: { parameter: "bucket" },
    };
  }

  const key = (input.key ?? "").trim();
  if (!key) {
    return {
      ok: false,
      code: "missing_key",
      message: "Paramètre « key » requis.",
      details: { parameter: "key" },
    };
  }

  const rawCategory = (input.category ?? "").trim();
  if (rawCategory && !isCategory(rawCategory)) {
    return {
      ok: false,
      code: "invalid_category",
      message: `Catégorie inconnue : « ${rawCategory} ». Valeurs autorisées : ${STORAGE_CATEGORIES.join(", ")}.`,
      details: { category: rawCategory, allowed: STORAGE_CATEGORIES.join(",") },
    };
  }

  const category = rawCategory && isCategory(rawCategory) ? rawCategory : null;
  return { ok: true, target: { key, bucket: deps.resolveBucket(category ?? undefined), category } };
}
