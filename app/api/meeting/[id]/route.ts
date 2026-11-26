import { NextRequest, NextResponse } from "next/server";
import {
  extractMeetingIdFromNote,
  getNotulenRecord,
  sanitizeMeetingId,
} from "@/lib/meeting-store";
import { prisma } from "@/lib/prisma";
import { assertProjectAccess } from "@/lib/project-access";
import { getSessionUserId } from "@/lib/session";

export async function GET(_req: NextRequest, context: { params: Promise<{ id: string }> }) {
  const userId = await getSessionUserId();
  if (!userId) return NextResponse.json({ error: "belum login" }, { status: 401 });

  const { id } = await context.params;
  const safeId = sanitizeMeetingId(id);
  if (!safeId) {
    return NextResponse.json({ error: "ID rapat tidak sah" }, { status: 400 });
  }

  const record = await getNotulenRecord(safeId);
  if (!record) {
    return NextResponse.json({ error: "notulen tidak ditemukan" }, { status: 404 });
  }

  let authorized = Boolean(record.ownerId && record.ownerId === userId);

  if (!authorized) {
    const candidateNotes = await prisma.note.findMany({
      where: {
        ...(record.ownerId ? { userId: record.ownerId, projectId: { not: null } } : {}),
        content: { contains: `lockin-meeting:${safeId}` },
      },
      select: { id: true, userId: true, projectId: true, content: true },
      take: 10,
    });

    for (const linkedNote of candidateNotes) {
      if (extractMeetingIdFromNote(linkedNote.content) !== safeId) continue;

      if (!record.ownerId && linkedNote.userId === userId) {
        authorized = true;
        break;
      }

      if (linkedNote.projectId) {
        try {
          await assertProjectAccess(linkedNote.projectId);
          authorized = true;
          break;
        } catch {
          // Continue checking remaining linked project notes.
        }
      }
    }
  }

  if (!authorized) {
    return NextResponse.json({ error: "akses ditolak" }, { status: 403 });
  }

  const { ownerId: _ownerId, ...dto } = record;
  return NextResponse.json(dto);
}
