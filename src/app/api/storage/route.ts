/**
 * /api/storage — objet Neon S3, DÉSORMAIS GOUVERNÉ et **serveur propriétaire de la cible**
 * (feature 046, décision D-3).
 *
 * CE QUI ÉTAIT MESURÉ. Les trois méthodes répondaient sans session ni portée, et le
 * `bucket` était lu **dans la requête** (L58 en GET, L73 en DELETE) puis passé tel quel à
 * `presignedGetUrl`/`deleteObject` : un visiteur pouvait faire signer un lien de lecture
 * (900 s) sur n'importe quel objet de n'importe quel bucket, ou en détruire un. Les
 * branches d'erreur relâchaient `error.message` **brut** (L45, L82).
 *
 * CE QUE LA ROUTE FAIT MAINTENANT : session (`sessionBearer` → `resolveAuth`) puis portée
 * (`storage:read` pour le lien présigné, `storage:write` pour déposer et retirer, origine
 * fiable exigée pour ces deux-là) ; le bucket est **dérivé** de la catégorie par
 * `resolveBucket`, et un `bucket` fourni est **refusé en nommant le paramètre** (FR-006 —
 * une porte qui « n'écoute pas » l'entrée du client lui laisse croire à une cible qu'il n'a
 * pas obtenue). Les décisions de cible vivent dans le module pur `storage/target`.
 *
 * Non rétracté, dit : la durée du lien reste **900 s** (valeur mesurée, non allongée), et un
 * lien déjà délivré ne l'est pas rétroactivement par cette unité (spec, limite n° 4).
 */
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import {
  deleteObject,
  isS3Configured,
  presignedGetUrl,
  putObject,
  resolveBucket,
} from "@/lib/storage/s3";
import { assessStorageQuery, STORAGE_CATEGORIES, type StorageTargetDecision } from "@/lib/storage/target";
import { CORRELATION_HEADER } from "@/lib/kernel/config";
import { baseContext, runGuarded } from "@/lib/kernel/http";
import { ok } from "@/lib/kernel/envelope";
import { resolveAuth, requireScope } from "@/lib/kernel/auth";
import { defaultStore } from "@/lib/kernel/store";
import { assertTrustedOrigin, sessionBearer } from "@/lib/kernel/cookies";
import { mustParse } from "@/lib/kernel/contracts";
import { KernelError } from "@/lib/kernel/errors";
import { SCOPE } from "@/lib/kernel/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Durée contractuelle du lien présigné — valeur mesurée avant la vague, NON allongée. */
const PRESIGN_EXPIRES_SECONDS = 900;

/** Les six catégories connues, **et** `bucket` examiné pour être refusé, jamais consommé. */
const CategoryEnum = z.enum(STORAGE_CATEGORIES);

const QuerySchema = z.object({
  key: z.string().nullish(),
  category: z.string().nullish(),
  bucket: z.string().nullish(),
});

const UploadSchema = z.object({
  key: z.string().min(1).max(512),
  content: z.string().min(1),
  encoding: z.enum(["utf8", "base64"]).default("utf8"),
  contentType: z.string().max(120).default("application/octet-stream"),
  category: CategoryEnum.optional(),
  // Vu pour être **refusé nommément** : si le champ n'était pas déclaré, zod le jetterait en
  // silence et l'appelant croirait avoir écrit dans le bucket qu'il demandait.
  bucket: z.unknown().optional(),
});

function requireStorageDecision(d: StorageTargetDecision): Extract<StorageTargetDecision, { ok: true }>["target"] {
  if (!d.ok) throw KernelError.invalidInput(d.message, d.details);
  return d.target;
}

function s3Unavailable(): never {
  // Noms de variables seulement, jamais leurs valeurs (principe IV).
  throw KernelError.unavailable(
    "Stockage objet indisponible : AWS_ENDPOINT_URL_S3, AWS_ACCESS_KEY_ID, AWS_SECRET_ACCESS_KEY et AWS_REGION absents de la configuration serveur.",
  );
}

/**
 * GET /api/storage?key=…&category=… — lien présigné **lecture seule**, cible dérivée.
 * `?bucket=` n'est plus un paramètre pris en charge : refus 400 nommé (SC-004).
 */
export async function GET(req: NextRequest) {
  const ctx = baseContext(req);
  return runGuarded(ctx, async (c) => {
    const auth = await resolveAuth(sessionBearer(req), defaultStore());
    requireScope(auth.principal, SCOPE.storageRead);
    c.auth = auth;

    const q = mustParse(QuerySchema, Object.fromEntries(req.nextUrl.searchParams));
    const target = requireStorageDecision(assessStorageQuery(q, { resolveBucket }));
    // La disponibilité est vérifiée APRÈS la décision de contrat : un `?bucket=` refusé doit
    // rester un 400 nommé même quand le stockage objet est hors service (sinon l'indisponibilité
    // absorbe la faute d'entrée et l'appelant ne sait jamais qu'il forge le paramètre).
    if (!isS3Configured()) s3Unavailable();
    const url = presignedGetUrl(target.key, PRESIGN_EXPIRES_SECONDS, target.bucket);
    if (!url) throw KernelError.invalidInput("Clé invalide pour le stockage objet.", { parameter: "key" });

    return { key: target.key, bucket: target.bucket, url, expiresInSeconds: PRESIGN_EXPIRES_SECONDS };
  });
}

/** POST /api/storage — dépôt d'objet, sous `storage:write` et origine fiable. */
export async function POST(req: NextRequest) {
  const ctx = baseContext(req);
  return runGuarded(ctx, async (c) => {
    assertTrustedOrigin(req);
    const auth = await resolveAuth(sessionBearer(req), defaultStore());
    requireScope(auth.principal, SCOPE.storageWrite);
    c.auth = auth;

    let body: unknown;
    try {
      body = await req.json();
    } catch {
      throw KernelError.invalidInput("Corps JSON invalide.");
    }
    const input = mustParse(UploadSchema, body);
    const target = requireStorageDecision(
      assessStorageQuery(
        { key: input.key, category: input.category ?? null, bucket: (input.bucket as string | null | undefined) ?? null },
        { resolveBucket },
      ),
    );
    // Même ordre qu'en GET : la décision de contrat précède l'état du stockage.
    if (!isS3Configured()) s3Unavailable();

    const content = input.encoding === "base64" ? Buffer.from(input.content, "base64") : input.content;
    try {
      const result = await putObject(input.key, content, input.contentType, target.category ?? undefined);
      // 201 : un objet NOUVEAU est écrit par cet acte. Enveloppe gouvernée + corrélation.
      return NextResponse.json(ok(ctx, { ...result, bucket: target.bucket }), {
        status: 201,
        headers: { [CORRELATION_HEADER]: ctx.correlationId },
      });
    } catch (error) {
      console.error("POST /api/storage error:", error);
      throw KernelError.unavailable("Dépôt de l'objet impossible auprès du stockage.");
    }
  });
}

/** DELETE /api/storage?key=…&category=… — retrait d'objet, sous `storage:write` et origine fiable. */
export async function DELETE(req: NextRequest) {
  const ctx = baseContext(req);
  return runGuarded(ctx, async (c) => {
    assertTrustedOrigin(req);
    const auth = await resolveAuth(sessionBearer(req), defaultStore());
    requireScope(auth.principal, SCOPE.storageWrite);
    c.auth = auth;

    const q = mustParse(QuerySchema, Object.fromEntries(req.nextUrl.searchParams));
    const target = requireStorageDecision(assessStorageQuery(q, { resolveBucket }));
    if (!isS3Configured()) s3Unavailable();

    try {
      await deleteObject(target.key, target.bucket);
    } catch (error) {
      console.error("DELETE /api/storage error:", error);
      throw KernelError.unavailable("Suppression de l'objet impossible auprès du stockage.");
    }
    return { deleted: true, key: target.key, bucket: target.bucket };
  });
}
