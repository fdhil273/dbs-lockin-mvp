import { NextRequest, NextResponse } from "next/server";
import { uploadAttachment } from "@/app/actions/attachment";
import { getSessionUserId } from "@/lib/session";
import { isUuid } from "@/lib/project-access";

function mapErrorStatus(msg: string): number {
  if (msg.includes("belum login")) return 401;
  if (msg.includes("tidak ditemukan")) return 404;
  if (msg.includes("bukan anggota") || msg.includes("akses lihat")) return 403;
  return 400;
}

// Route handler khusus upload, dipakai halaman supaya browser bisa
// menampilkan progres (server action tidak memberi event progress).
export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  try {
    const userId = await getSessionUserId();
    if (!userId) {
      return NextResponse.json({ error: "Anda belum login!" }, { status: 401 });
    }

    const { id } = await ctx.params;
    if (!isUuid(id)) {
      return NextResponse.json({ error: "Project tidak valid." }, { status: 400 });
    }

    let formData: FormData;
    try {
      formData = await req.formData();
    } catch {
      return NextResponse.json({ error: "Format unggahan tidak valid." }, { status: 400 });
    }

    // projectId SELALU dari URL — jangan pernah percaya nilai dari form.
    formData.set("projectId", id);

    const result = await uploadAttachment(formData);
    if (result.error) {
      return NextResponse.json({ error: result.error }, { status: mapErrorStatus(result.error) });
    }
    return NextResponse.json(result, { status: 200 });
  } catch (error) {
    console.error("UPLOAD ROUTE ERROR:", error);
    return NextResponse.json({ error: "Gagal mengunggah file." }, { status: 500 });
  }
}
