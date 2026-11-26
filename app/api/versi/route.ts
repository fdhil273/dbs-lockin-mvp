import { NextResponse } from "next/server";
import { stat } from "fs/promises";
import { getSessionUserId } from "@/lib/session";
import path from "path";

// Versi build = waktu BUILD_ID dibuat. Untuk memastikan app terpasang sudah terbaru.
export async function GET() {
  // Sebelumnya: siapa pun bisa membaca waktu build (fingerprint).
  if (!(await getSessionUserId())) {
    return NextResponse.json({ error: "belum login" }, { status: 401 });
  }
  try {
    const s = await stat(path.join(process.cwd(), ".next", "BUILD_ID"));
    return NextResponse.json({
      version: "0.2.0",
      build: s.mtime.toISOString(),
      buildIdMs: s.mtimeMs,
    });
  } catch {
    return NextResponse.json({ version: "0.2.0", build: null });
  }
}
