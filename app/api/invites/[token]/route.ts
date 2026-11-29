import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getSessionUserId } from "@/lib/session";
import { notify } from "@/lib/notify";

const TOKEN_RE = /^[A-Za-z0-9_-]{16,128}$/;

export async function GET(
  _req: NextRequest,
  ctx: { params: Promise<{ token: string }> }
) {
  try {
    const { token } = await ctx.params;
    if (!token || !TOKEN_RE.test(token)) {
      return NextResponse.json(
        { error: "Undangan tidak ditemukan." },
        { status: 404 }
      );
    }

    const invite = await prisma.projectInvite.findUnique({
      where: { token },
      select: {
        role: true,
        status: true,
        expiresAt: true,
        project: { select: { name: true, color: true } },
      },
    });

    if (!invite) {
      return NextResponse.json(
        { error: "Undangan tidak ditemukan." },
        { status: 404 }
      );
    }

    const effectiveStatus =
      invite.status === "PENDING" && invite.expiresAt < new Date()
        ? "EXPIRED"
        : invite.status;

    return NextResponse.json(
      {
        projectName: invite.project.name,
        projectColor: invite.project.color,
        role: invite.role,
        status: effectiveStatus,
        expiresAt: invite.expiresAt,
      },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (error) {
    console.error("INVITE PREVIEW ERROR:", error);
    return NextResponse.json(
      { error: "Gagal memuat undangan." },
      { status: 500 }
    );
  }
}

export async function POST(
  _req: NextRequest,
  ctx: { params: Promise<{ token: string }> }
) {
  try {
    const userId = await getSessionUserId();
    if (!userId) {
      return NextResponse.json(
        { error: "Silakan login terlebih dahulu." },
        { status: 401 }
      );
    }

    const { token } = await ctx.params;
    if (!token || !TOKEN_RE.test(token)) {
      return NextResponse.json(
        { error: "Undangan tidak ditemukan." },
        { status: 404 }
      );
    }

    const [user, invite] = await Promise.all([
      prisma.user.findUnique({
        where: { id: userId },
        select: { id: true, email: true, name: true },
      }),
      prisma.projectInvite.findUnique({
        where: { token },
        include: {
          project: { select: { id: true, name: true, ownerId: true } },
        },
      }),
    ]);

    if (!user) {
      return NextResponse.json(
        { error: "Sesi pengguna tidak valid." },
        { status: 401 }
      );
    }
    if (!invite) {
      return NextResponse.json(
        { error: "Undangan tidak ditemukan." },
        { status: 404 }
      );
    }

    if (invite.status !== "PENDING") {
      return NextResponse.json(
        { error: "Undangan ini sudah digunakan atau dibatalkan." },
        { status: 409 }
      );
    }

    if (invite.expiresAt < new Date()) {
      await prisma.projectInvite.update({
        where: { id: invite.id },
        data: { status: "EXPIRED" },
      });
      return NextResponse.json(
        { error: "Undangan telah kedaluwarsa." },
        { status: 410 }
      );
    }

    if (user.email.toLowerCase() !== invite.email.toLowerCase()) {
      return NextResponse.json(
        {
          error:
            "Akun yang sedang login tidak cocok dengan email penerima undangan ini.",
        },
        { status: 403 }
      );
    }

    if (invite.project.ownerId === user.id) {
      await prisma.projectInvite.update({
        where: { id: invite.id },
        data: { status: "ACCEPTED" },
      });
      return NextResponse.json({
        success: true,
        projectId: invite.projectId,
        role: "OWNER",
      });
    }

    const targetRole = invite.role === "VIEWER" ? "VIEWER" : "EDITOR";

    const accepted = await prisma.$transaction(async (tx) => {
      const claimed = await tx.projectInvite.updateMany({
        where: { id: invite.id, status: "PENDING" },
        data: { status: "ACCEPTED" },
      });
      if (claimed.count === 0) return false;

      await tx.projectMember.upsert({
        where: {
          projectId_userId: {
            projectId: invite.projectId,
            userId: user.id,
          },
        },
        update: {},
        create: {
          projectId: invite.projectId,
          userId: user.id,
          role: targetRole,
        },
      });

      await tx.activityLog.create({
        data: {
          projectId: invite.projectId,
          userId: user.id,
          action: "INVITE_ACCEPTED",
          detail: `${user.name || user.email} bergabung melalui undangan (${targetRole}).`,
        },
      });

      return true;
    });

    if (!accepted) {
      return NextResponse.json(
        { error: "Undangan ini sudah diproses." },
        { status: 409 }
      );
    }

    await notify(
      invite.project.ownerId,
      `${user.name || user.email} menerima undangan`,
      `Bergabung ke "${invite.project.name}" sebagai ${targetRole}.`,
      `/dashboard/project/${invite.projectId}`
    );

    return NextResponse.json({
      success: true,
      projectId: invite.projectId,
      role: targetRole,
    });
  } catch (error) {
    console.error("INVITE ACCEPT ERROR:", error);
    return NextResponse.json(
      { error: "Gagal memproses undangan." },
      { status: 500 }
    );
  }
}
