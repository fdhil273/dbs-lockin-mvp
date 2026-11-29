import path from "node:path";
import { readFile, unlink } from "node:fs/promises";
import { revalidatePath } from "next/cache";
import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { isUuid, requireProjectEditor } from "@/lib/project-access";
import { getUploadsRoot } from "@/lib/uploads";
import {
  buildGooglePreviewUrl,
  extractDriveFileIdFromInput,
  getValidGoogleAccessToken,
  inferWorkspaceKind,
  mimeForWorkspaceDocType,
  sanitizeGoogleWebUrl,
} from "@/lib/google-workspace";

function mapAccessStatus(msg: string): number {
  if (msg.includes("belum login")) return 401;
  if (msg.includes("tidak ditemukan")) return 404;
  if (msg.includes("bukan anggota") || msg.includes("akses lihat")) return 403;
  return 400;
}

function inferMimeFromUrl(rawUrl: string): string {
  const lower = String(rawUrl || "").toLowerCase();
  if (lower.includes("docs.google.com/document")) return "application/vnd.google-apps.document";
  if (lower.includes("docs.google.com/spreadsheets") || lower.includes("sheets.google.com")) {
    return "application/vnd.google-apps.spreadsheet";
  }
  if (lower.includes("docs.google.com/presentation") || lower.includes("slides.google.com")) {
    return "application/vnd.google-apps.presentation";
  }
  return "application/octet-stream";
}

async function upsertWorkspaceLink(params: {
  projectId: string;
  userId: string;
  driveFileId: string;
  name: string;
  mimeType: string;
  webViewLink?: string | null;
  iconUrl?: string | null;
  sizeBytes?: number;
}) {
  const mimeType = params.mimeType || "application/octet-stream";
  const kind = inferWorkspaceKind(mimeType);
  const previewUrl = buildGooglePreviewUrl(params.driveFileId, mimeType);
  const webViewLink = sanitizeGoogleWebUrl(params.webViewLink, params.driveFileId, mimeType);
  const cleanName = (params.name || "Google Workspace File").trim().slice(0, 180);

  const item = await prisma.projectWorkspaceLink.upsert({
    where: {
      projectId_driveFileId: {
        projectId: params.projectId,
        driveFileId: params.driveFileId,
      },
    },
    create: {
      projectId: params.projectId,
      addedById: params.userId,
      kind,
      driveFileId: params.driveFileId,
      name: cleanName,
      mimeType,
      webViewLink,
      previewUrl,
      iconUrl: params.iconUrl ? String(params.iconUrl).slice(0, 500) : null,
      sizeBytes: Math.max(0, Math.round(Number(params.sizeBytes) || 0)),
    },
    update: {
      kind,
      name: cleanName,
      mimeType,
      webViewLink,
      previewUrl,
      iconUrl: params.iconUrl ? String(params.iconUrl).slice(0, 500) : null,
      sizeBytes: Math.max(0, Math.round(Number(params.sizeBytes) || 0)),
    },
    include: {
      addedBy: { select: { id: true, name: true, avatar: true } },
    },
  });

  revalidatePath(`/dashboard/project/${params.projectId}`);
  return item;
}

function buildMultipartDriveBody(metadata: Record<string, string>, fileBytes: Buffer, mimeType: string) {
  const boundary = `lockin_drive_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
  const metaPart = Buffer.from(
    `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(metadata)}\r\n`,
    "utf8",
  );
  const fileHeader = Buffer.from(
    `--${boundary}\r\nContent-Type: ${mimeType || "application/octet-stream"}\r\n\r\n`,
    "utf8",
  );
  const footer = Buffer.from(`\r\n--${boundary}--\r\n`, "utf8");
  return {
    contentType: `multipart/related; boundary=${boundary}`,
    body: Buffer.concat([metaPart, fileHeader, fileBytes, footer]),
  };
}

export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await ctx.params;
    if (!isUuid(id)) {
      return NextResponse.json({ error: "Project tidak valid." }, { status: 400 });
    }
    const { userId } = await requireProjectEditor(id);

    const body = await req.json().catch(() => ({}));
    const action = String(body.action || "");

    if (action === "link") {
      const rawInput = String(body.driveFileId || body.url || "");
      const driveFileId = extractDriveFileIdFromInput(rawInput);
      if (!driveFileId) {
        return NextResponse.json(
          { error: "Masukkan link Google Drive / Docs / Sheets / Slides atau File ID yang valid." },
          { status: 400 },
        );
      }

      let name = typeof body.name === "string" ? body.name.trim() : "";
      let mimeType = typeof body.mimeType === "string" ? body.mimeType.trim() : "";
      let webViewLink = typeof body.webViewLink === "string" ? body.webViewLink.trim() : "";
      let iconUrl = typeof body.iconUrl === "string" ? body.iconUrl.trim() : null;
      let sizeBytes = Number(body.sizeBytes) || 0;

      if (!name || !mimeType) {
        try {
          const auth = await getValidGoogleAccessToken(userId);
          if (auth?.accessToken) {
            const metaRes = await fetch(
              `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(driveFileId)}?fields=id,name,mimeType,webViewLink,iconLink,size`,
              { headers: { Authorization: `Bearer ${auth.accessToken}` } },
            );
            if (metaRes.ok) {
              const meta = await metaRes.json();
              name = name || meta.name || "";
              mimeType = mimeType || meta.mimeType || "";
              webViewLink = webViewLink || meta.webViewLink || "";
              iconUrl = iconUrl || meta.iconLink || null;
              sizeBytes = sizeBytes || Number(meta.size) || 0;
            }
          }
        } catch {
          // Best-effort lookup; drive.file scope only sees files created/picked via app
        }
      }

      if (!mimeType) {
        mimeType = inferMimeFromUrl(rawInput);
      }
      if (!name) {
        const inferred = inferWorkspaceKind(mimeType);
        name = inferred === "DOCS"
          ? "Google Doc"
          : inferred === "SHEETS"
            ? "Google Sheet"
            : inferred === "SLIDES"
              ? "Google Slides"
              : "Google Drive File";
      }

      const item = await upsertWorkspaceLink({
        projectId: id,
        userId,
        driveFileId,
        name,
        mimeType,
        webViewLink: webViewLink || (rawInput.startsWith("https://") ? rawInput : undefined),
        iconUrl,
        sizeBytes,
      });
      return NextResponse.json({ ok: true, item });
    }

    if (action === "create_doc") {
      const mimeType = mimeForWorkspaceDocType(String(body.docType || ""));
      if (!mimeType) {
        return NextResponse.json({ error: "Tipe dokumen harus DOCS, SHEETS, atau SLIDES." }, { status: 400 });
      }
      const auth = await getValidGoogleAccessToken(userId);
      if (!auth) {
        return NextResponse.json({ error: "Hubungkan Google Workspace terlebih dahulu." }, { status: 401 });
      }

      const title = String(body.title || "").trim().slice(0, 180) || `LockIn ${String(body.docType).toUpperCase()}`;
      const createRes = await fetch(
        "https://www.googleapis.com/drive/v3/files?fields=id,name,mimeType,webViewLink,iconLink",
        {
          method: "POST",
          headers: {
            Authorization: `Bearer ${auth.accessToken}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ name: title, mimeType }),
        },
      );
      const created = await createRes.json().catch(() => ({}));
      if (!createRes.ok || !created.id) {
        return NextResponse.json(
          { error: created.error?.message || "Gagal membuat file di Google Workspace." },
          { status: createRes.status || 502 },
        );
      }

      const item = await upsertWorkspaceLink({
        projectId: id,
        userId,
        driveFileId: created.id,
        name: created.name || title,
        mimeType: created.mimeType || mimeType,
        webViewLink: created.webViewLink,
        iconUrl: created.iconLink,
      });
      return NextResponse.json({ ok: true, item });
    }

    if (action === "promote_local") {
      const attachmentId = String(body.attachmentId || "");
      if (!isUuid(attachmentId)) {
        return NextResponse.json({ error: "Lampiran lokal tidak valid." }, { status: 400 });
      }

      const att = await prisma.attachment.findFirst({
        where: { id: attachmentId, projectId: id },
      });
      if (!att) {
        return NextResponse.json({ error: "File lokal tidak ditemukan." }, { status: 404 });
      }

      const auth = await getValidGoogleAccessToken(userId);
      if (!auth) {
        return NextResponse.json({ error: "Hubungkan Google Workspace terlebih dahulu." }, { status: 401 });
      }

      const filePath = path.join(getUploadsRoot(), id, path.basename(att.storedName));
      let fileBytes: Buffer;
      try {
        fileBytes = await readFile(filePath);
      } catch {
        return NextResponse.json({ error: "Berkas lokal sudah tidak ada di disk." }, { status: 404 });
      }

      const { contentType, body: multipartBody } = buildMultipartDriveBody(
        { name: att.name, mimeType: att.mime },
        fileBytes,
        att.mime,
      );

      const uploadRes = await fetch(
        "https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name,mimeType,webViewLink,iconLink,size",
        {
          method: "POST",
          headers: {
            Authorization: `Bearer ${auth.accessToken}`,
            "Content-Type": contentType,
          },
          body: new Uint8Array(multipartBody),
        },
      );
      const uploaded = await uploadRes.json().catch(() => ({}));
      if (!uploadRes.ok || !uploaded.id) {
        return NextResponse.json(
          { error: uploaded.error?.message || "Gagal mengunggah file ke Google Drive." },
          { status: uploadRes.status || 502 },
        );
      }

      const item = await upsertWorkspaceLink({
        projectId: id,
        userId,
        driveFileId: uploaded.id,
        name: uploaded.name || att.name,
        mimeType: uploaded.mimeType || att.mime,
        webViewLink: uploaded.webViewLink,
        iconUrl: uploaded.iconLink,
        sizeBytes: Number(uploaded.size) || att.size,
      });

      if (body.keepLocal !== true) {
        await prisma.attachment.deleteMany({ where: { id: att.id, projectId: id } });
        await unlink(filePath).catch(() => {});
        revalidatePath(`/dashboard/project/${id}`);
      }

      return NextResponse.json({ ok: true, item, removedLocal: body.keepLocal !== true });
    }

    if (action === "share_anyone") {
      const linkId = String(body.linkId || "");
      if (!isUuid(linkId)) {
        return NextResponse.json({ error: "Tautan Google Workspace tidak valid." }, { status: 400 });
      }
      const existing = await prisma.projectWorkspaceLink.findFirst({
        where: { id: linkId, projectId: id },
      });
      if (!existing) {
        return NextResponse.json({ error: "Tautan Google Workspace tidak ditemukan." }, { status: 404 });
      }

      const auth = await getValidGoogleAccessToken(userId);
      if (!auth) {
        return NextResponse.json({ error: "Hubungkan Google Workspace terlebih dahulu." }, { status: 401 });
      }

      const permRes = await fetch(
        `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(existing.driveFileId)}/permissions`,
        {
          method: "POST",
          headers: {
            Authorization: `Bearer ${auth.accessToken}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ role: "reader", type: "anyone" }),
        },
      );
      if (!permRes.ok) {
        const errJson = await permRes.json().catch(() => ({}));
        return NextResponse.json(
          { error: errJson.error?.message || "Gagal mengatur izin viewer Google Drive." },
          { status: permRes.status || 502 },
        );
      }

      const item = await prisma.projectWorkspaceLink.update({
        where: { id: existing.id },
        data: { isSharedAnyone: true },
        include: { addedBy: { select: { id: true, name: true, avatar: true } } },
      });
      revalidatePath(`/dashboard/project/${id}`);
      return NextResponse.json({ ok: true, item });
    }

    return NextResponse.json({ error: "Aksi workspace tidak dikenali." }, { status: 400 });
  } catch (error) {
    const msg = error instanceof Error ? error.message : "Gagal memproses Google Workspace.";
    console.error("PROJECT WORKSPACE POST ERROR:", error);
    return NextResponse.json({ error: msg }, { status: mapAccessStatus(msg) });
  }
}

export async function DELETE(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await ctx.params;
    if (!isUuid(id)) {
      return NextResponse.json({ error: "Project tidak valid." }, { status: 400 });
    }
    await requireProjectEditor(id);

    const linkId = req.nextUrl.searchParams.get("linkId") || "";
    if (!isUuid(linkId)) {
      return NextResponse.json({ error: "ID tautan tidak valid." }, { status: 400 });
    }

    const { count } = await prisma.projectWorkspaceLink.deleteMany({
      where: { id: linkId, projectId: id },
    });
    if (!count) {
      return NextResponse.json({ error: "Tautan tidak ditemukan." }, { status: 404 });
    }

    revalidatePath(`/dashboard/project/${id}`);
    return NextResponse.json({ ok: true });
  } catch (error) {
    const msg = error instanceof Error ? error.message : "Gagal melepas tautan Google Workspace.";
    console.error("PROJECT WORKSPACE DELETE ERROR:", error);
    return NextResponse.json({ error: msg }, { status: mapAccessStatus(msg) });
  }
}
