import { NextResponse } from "next/server";
import { stat } from "fs/promises";
import path from "path";

// Versi build = waktu BUILD_ID dibuat. Untuk memastikan app terpasang sudah terbaru.
export async function GET() {
  try {
    const s = await stat(path.join(process.cwd(), ".next", "BUILD_ID"));
    return NextResponse.json({ build: s.mtime.toISOString(), buildIdMs: s.mtimeMs });
  } catch {
    return NextResponse.json({ build: null });
  }
}
