import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { isS3Configured, putObject, presignedGetUrl, deleteObject, resolveBucket, type BucketCategory } from "@/lib/storage/s3";

// Upload S3 = opérations Node uniquement.
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function unavailable() {
  return NextResponse.json(
    {
      error:
        "Neon S3 Storage non configuré. Renseignez AWS_ENDPOINT_URL_S3, AWS_ACCESS_KEY_ID, AWS_SECRET_ACCESS_KEY et AWS_REGION dans .env.local.",
    },
    { status: 503 },
  );
}

const CategoryEnum = z.enum(["assets", "media", "documents", "exports", "uploads", "backups"]);

const UploadSchema = z.object({
  key: z.string().min(1).max(512),
  content: z.string().min(1),
  encoding: z.enum(["utf8", "base64"]).default("utf8"),
  contentType: z.string().max(120).default("application/octet-stream"),
  category: CategoryEnum.optional(),
});

export async function POST(req: NextRequest) {
  if (!isS3Configured()) return unavailable();

  try {
    const parsed = UploadSchema.safeParse(await req.json());
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.format() }, { status: 400 });
    }
    const { key, content, encoding, contentType, category } = parsed.data;
    const body = encoding === "base64" ? Buffer.from(content, "base64") : content;

    const result = await putObject(key, body, contentType, category as BucketCategory | undefined);
    return NextResponse.json(result, { status: 201 });
  } catch (error) {
    console.error("POST /api/storage error:", error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Erreur lors du téléversement S3" },
      { status: 500 },
    );
  }
}

export async function GET(req: NextRequest) {
  if (!isS3Configured()) return unavailable();

  const { searchParams } = new URL(req.url);
  const key = searchParams.get("key");
  const category = (searchParams.get("category") ?? undefined) as BucketCategory | undefined;
  // Bucket EXACT prioritaire (metadata.storageBucket) ; sinon déduit de la catégorie.
  const bucket = searchParams.get("bucket") ?? (category ? resolveBucket(category) : undefined);
  if (!key) return NextResponse.json({ error: "Paramètre 'key' requis" }, { status: 400 });

  const url = presignedGetUrl(key, 900, bucket);
  if (!url) return NextResponse.json({ error: "Clé invalide" }, { status: 400 });

  return NextResponse.json({ key, bucket: bucket ?? resolveBucket(), url, expiresInSeconds: 900 });
}

export async function DELETE(req: NextRequest) {
  if (!isS3Configured()) return unavailable();

  const { searchParams } = new URL(req.url);
  const key = searchParams.get("key");
  const category = (searchParams.get("category") ?? undefined) as BucketCategory | undefined;
  const bucket = searchParams.get("bucket") ?? (category ? resolveBucket(category) : undefined);
  if (!key) return NextResponse.json({ error: "Paramètre 'key' requis" }, { status: 400 });

  try {
    await deleteObject(key, bucket);
    return NextResponse.json({ deleted: true, key, bucket: bucket ?? resolveBucket() });
  } catch (error) {
    console.error("DELETE /api/storage error:", error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Erreur lors de la suppression S3" },
      { status: 500 },
    );
  }
}
