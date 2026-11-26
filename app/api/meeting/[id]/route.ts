import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getSessionUserId } from "@/lib/session";
import { assertProjectAccess } from "@/lib/project-access";
import {
  extractMeetingIdFromNote,
  getNotulenRecord,
  sanitizeMeetingId,
} from "@/lib/meeting-store";

export async function GET(_req: NextRequest, context: { params: Promise<{ id: string }> }) {
  const userId = await getSessionUserId();
  if (!userId) return NextResponse.json({ error: "belum login" }, { status: 401 });

  const { id } = await context.params;
  const safeId = sanitizeMeetingId(id);
  if (!safeId) {
    return NextResponse.json({ error: "ID rapat tidak sah" }, { status: 400 });
  }

  const candidateNotes = await prisma.note.findMany({
    where: {
      content: { contains: `lockin-meeting:${safeId}` },
    },
    select: { id: true, userId: true, projectId: true, content: true },
    take: 10,
  });
  const linkedNote = candidateNotes.find(
    (n) => extractMeetingIdFromNote(n.content) === safeId,
  );

  if (linkedNote && linkedNote.userId !== userId) {
    if (linkedNote.projectId) {
      try {
        await assertProjectAccess(linkedNote.projectId);
      } catch {
        return NextResponse.json({ error: "akses ditolak" }, { status: 403 });
      }
    } else {
      return NextResponse.json({ error: "akses ditolak" }, { status: 403 });
    }
  }

  const record = await getNotulenRecord(safeId);
  if (!record) {
    return NextResponse.json({ error: "notulen tidak ditemukan" }, { status: 404 });
  }

  return NextResponse.json(record);
}
