import { NextRequest } from "next/server";
import { uploadAttachment } from "@/app/actions/attachment";

// Route handler khusus upload, dipakai halaman supaya browser bisa
// menampilkan progres (server action tidak memberi event progress).
export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;

  const formData = await req.formData();
  if (!formData.get("projectId")) formData.append("projectId", id);

  const result = await uploadAttachment(formData);
  return Response.json(result, { status: result.error ? 400 : 200 });
}
