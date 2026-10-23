import { NextRequest, NextResponse } from "next/server";
import { scanDwwmDirectory, queryDwwmKnowledge, syncDwwmToDatabase } from "@/lib/dwwm/scanner";

export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  const q = searchParams.get("q");

  if (q) {
    const results = queryDwwmKnowledge(q);
    return NextResponse.json(results);
  }

  const scan = await scanDwwmDirectory();
  return NextResponse.json(scan);
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json().catch(() => ({}));
    const customPath = body.path as string | undefined;

    const scan = await scanDwwmDirectory(customPath);
    const syncedCount = await syncDwwmToDatabase();

    return NextResponse.json({
      ...scan,
      syncedToNeon: syncedCount,
    });
  } catch (error) {
    console.error("POST /api/dwwm error:", error);
    return NextResponse.json({ error: "Erreur lors du scan DWWM" }, { status: 500 });
  }
}
