import path from "node:path";
import { inflateRawSync } from "node:zlib";
import { GoogleGenerativeAI } from "@google/generative-ai";
import { NextRequest, NextResponse } from "next/server";
import { getGeminiApiKey, getGeminiModel } from "@/lib/ai-config";
import { checkAiQuota } from "@/lib/rate-limit";
import { PayloadTooLargeError, readBodyWithLimit } from "@/lib/read-body";
import { getSessionUserId } from "@/lib/session";

const MAX_UPLOAD_BYTES = 8 * 1024 * 1024;
const MAX_ZIP_UNCOMPRESSED_BYTES = 10 * 1024 * 1024;
const MAX_ZIP_ENTRIES = 2000;
const MAX_TEXT_CHARS = 20000;

const EOCD_SIG = 0x06054b50;
const CD_SIG = 0x02014b50;
const LFH_SIG = 0x04034b50;

const TEXT_CODE_EXTS = new Set([
  ".txt",
  ".md",
  ".csv",
  ".json",
  ".log",
  ".xml",
  ".yaml",
  ".yml",
  ".ts",
  ".js",
  ".py",
  ".html",
  ".css",
]);

const OFFICE_EXTS = new Set([".docx", ".xlsx", ".pptx"]);

const OFFICE_MIMES = new Set([
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation",
]);

class ZipBudgetError extends Error {}

type ZipEntryMeta = {
  name: string;
  method: number;
  compSize: number;
  uncompSize: number;
  dataStart: number;
  dataEnd: number;
};

function safeDecodeFilename(raw: string): string {
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

function detectSupportedImageMime(
  buf: Buffer,
  contentType: string,
  ext: string,
): string | null {
  if (
    buf.length >= 8 &&
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47 &&
    buf[4] === 0x0d &&
    buf[5] === 0x0a &&
    buf[6] === 0x1a &&
    buf[7] === 0x0a
  ) {
    return "image/png";
  }
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return "image/jpeg";
  }
  if (
    buf.length >= 12 &&
    buf.subarray(0, 4).toString("ascii") === "RIFF" &&
    buf.subarray(8, 12).toString("ascii") === "WEBP"
  ) {
    return "image/webp";
  }
  if (
    buf.length >= 6 &&
    (buf.subarray(0, 6).toString("ascii") === "GIF87a" ||
      buf.subarray(0, 6).toString("ascii") === "GIF89a")
  ) {
    return "image/gif";
  }

  const mimeMap: Record<string, string> = {
    "image/png": "image/png",
    "image/jpeg": "image/jpeg",
    "image/jpg": "image/jpeg",
    "image/jfif": "image/jpeg",
    "image/webp": "image/webp",
    "image/gif": "image/gif",
  };
  if (mimeMap[contentType]) return mimeMap[contentType];

  const extMap: Record<string, string> = {
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".jfif": "image/jpeg",
    ".webp": "image/webp",
    ".gif": "image/gif",
  };
  return extMap[ext] || null;
}

function parseZipEntries(buf: Buffer): ZipEntryMeta[] {
  const entries: ZipEntryMeta[] = [];

  // Prefer Central Directory because Office OpenXML files commonly use data descriptors.
  const minScan = Math.max(0, buf.length - (22 + 65535));
  let eocdOffset = -1;
  for (let i = buf.length - 22; i >= minScan; i--) {
    if (buf.readUInt32LE(i) === EOCD_SIG) {
      const commentLen = buf.readUInt16LE(i + 20);
      if (i + 22 + commentLen === buf.length) {
        eocdOffset = i;
        break;
      }
    }
  }

  if (eocdOffset >= 0) {
    const totalEntries = buf.readUInt16LE(eocdOffset + 10);
    const cdSize = buf.readUInt32LE(eocdOffset + 12);
    const cdOffset = buf.readUInt32LE(eocdOffset + 16);

    if (totalEntries > MAX_ZIP_ENTRIES || cdOffset + cdSize > buf.length) {
      throw new Error("Invalid zip central directory");
    }

    let ptr = cdOffset;
    for (let i = 0; i < totalEntries; i++) {
      if (ptr + 46 > buf.length || buf.readUInt32LE(ptr) !== CD_SIG) break;
      const method = buf.readUInt16LE(ptr + 10);
      const compSize = buf.readUInt32LE(ptr + 20);
      const uncompSize = buf.readUInt32LE(ptr + 24);
      const nameLen = buf.readUInt16LE(ptr + 28);
      const extraLen = buf.readUInt16LE(ptr + 30);
      const commentLen = buf.readUInt16LE(ptr + 32);
      const localOffset = buf.readUInt32LE(ptr + 42);

      const nextPtr = ptr + 46 + nameLen + extraLen + commentLen;
      if (nextPtr > buf.length) break;

      const name = buf.subarray(ptr + 46, ptr + 46 + nameLen).toString("utf8");
      ptr = nextPtr;

      if (localOffset + 30 > buf.length || buf.readUInt32LE(localOffset) !== LFH_SIG) continue;
      const lNameLen = buf.readUInt16LE(localOffset + 26);
      const lExtraLen = buf.readUInt16LE(localOffset + 28);
      const dataStart = localOffset + 30 + lNameLen + lExtraLen;
      const dataEnd = dataStart + compSize;
      if (dataStart < 0 || dataEnd > buf.length) continue;

      entries.push({ name, method, compSize, uncompSize, dataStart, dataEnd });
    }
    if (entries.length > 0) return entries;
  }

  // Fallback: scan local file headers sequentially when EOCD is absent.
  let ptr = 0;
  while (ptr + 30 <= buf.length && entries.length < MAX_ZIP_ENTRIES) {
    if (buf.readUInt32LE(ptr) !== LFH_SIG) break;
    const flags = buf.readUInt16LE(ptr + 6);
    const method = buf.readUInt16LE(ptr + 8);
    const compSize = buf.readUInt32LE(ptr + 18);
    const uncompSize = buf.readUInt32LE(ptr + 22);
    const nameLen = buf.readUInt16LE(ptr + 26);
    const extraLen = buf.readUInt16LE(ptr + 28);

    const dataStart = ptr + 30 + nameLen + extraLen;
    if ((flags & 0x08) !== 0 && compSize === 0) break;
    const dataEnd = dataStart + compSize;
    if (dataStart > buf.length || dataEnd > buf.length) break;

    const name = buf.subarray(ptr + 30, ptr + 30 + nameLen).toString("utf8");
    entries.push({ name, method, compSize, uncompSize, dataStart, dataEnd });
    ptr = dataEnd;
  }

  return entries;
}

function decodeXmlEntities(raw: string): string {
  return raw
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/&#(\d+);/g, (_m, dec) => {
      const code = Number(dec);
      return code >= 0 && code <= 0x10ffff ? String.fromCodePoint(code) : "";
    })
    .replace(/&#x([0-9a-fA-F]+);/g, (_m, hex) => {
      const code = parseInt(hex, 16);
      return code >= 0 && code <= 0x10ffff ? String.fromCodePoint(code) : "";
    });
}

function extractNaturalNumber(name: string): number {
  const m = /(\d+)/.exec(path.basename(name));
  return m ? Number(m[1]) : 0;
}

function extractDocxText(xml: string): string {
  return decodeXmlEntities(
    xml
      .replace(/<\/w:p>/gi, "\n")
      .replace(/<w:br\b[^>]*>/gi, "\n")
      .replace(/<w:cr\b[^>]*>/gi, "\n")
      .replace(/<\/w:tr>/gi, "\n")
      .replace(/<w:tab\b[^>]*>/gi, "\t")
      .replace(/<\/w:tc>/gi, "\t")
      .replace(/<[^>]+>/g, ""),
  )
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function parseSharedStrings(xml: string): string[] {
  const strings: string[] = [];
  const siRe = /<si\b[^>]*>([\s\S]*?)<\/si>/gi;
  let siMatch: RegExpExecArray | null;
  while ((siMatch = siRe.exec(xml)) !== null) {
    const inner = siMatch[1];
    const parts: string[] = [];
    const tRe = /<t\b[^>]*>([\s\S]*?)<\/t>/gi;
    let tMatch: RegExpExecArray | null;
    while ((tMatch = tRe.exec(inner)) !== null) {
      parts.push(decodeXmlEntities(tMatch[1]));
    }
    strings.push(parts.join(""));
  }
  return strings;
}

function extractWorksheetText(xml: string, sharedStrings: string[]): string {
  const rows: string[] = [];
  const rowRe = /<row\b[^>]*>([\s\S]*?)<\/row>/gi;
  let rowMatch: RegExpExecArray | null;

  while ((rowMatch = rowRe.exec(xml)) !== null) {
    const cells: string[] = [];
    const cellRe = /<c\b([^>]*)>([\s\S]*?)<\/c>/gi;
    let cellMatch: RegExpExecArray | null;

    while ((cellMatch = cellRe.exec(rowMatch[1])) !== null) {
      const attrs = cellMatch[1];
      const body = cellMatch[2];
      const typeMatch = /\bt\s*=\s*["']([^"']+)["']/i.exec(attrs);
      const cellType = typeMatch ? typeMatch[1] : "";

      let val = "";
      if (cellType === "s") {
        const vMatch = /<v\b[^>]*>([\s\S]*?)<\/v>/i.exec(body);
        if (vMatch) {
          const idx = Number(vMatch[1].trim());
          val = Number.isInteger(idx) && idx >= 0 ? sharedStrings[idx] ?? "" : "";
        }
      } else if (cellType === "inlineStr") {
        const parts: string[] = [];
        const tRe = /<t\b[^>]*>([\s\S]*?)<\/t>/gi;
        let tMatch: RegExpExecArray | null;
        while ((tMatch = tRe.exec(body)) !== null) {
          parts.push(decodeXmlEntities(tMatch[1]));
        }
        val = parts.join("");
      } else {
        const vMatch = /<v\b[^>]*>([\s\S]*?)<\/v>/i.exec(body);
        if (vMatch) {
          val = decodeXmlEntities(vMatch[1]);
        } else {
          const tMatch = /<t\b[^>]*>([\s\S]*?)<\/t>/i.exec(body);
          if (tMatch) val = decodeXmlEntities(tMatch[1]);
        }
      }

      const trimmed = val.trim();
      if (trimmed) cells.push(trimmed);
    }

    if (cells.length > 0) rows.push(cells.join("\t"));
  }

  return rows.join("\n").trim();
}

function extractPptxSlideText(xml: string): string {
  return decodeXmlEntities(
    xml
      .replace(/<\/a:p>/gi, "\n")
      .replace(/<a:br\b[^>]*>/gi, "\n")
      .replace(/<[^>]+>/g, ""),
  )
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function extractOfficeOpenXmlText(buf: Buffer): string {
  if (buf.length < 4 || buf[0] !== 0x50 || buf[1] !== 0x4b) {
    throw new Error("Invalid Office OpenXML zip signature");
  }

  const entries = parseZipEntries(buf);
  let remainingBudget = MAX_ZIP_UNCOMPRESSED_BYTES;

  const readEntryUtf8 = (entry: ZipEntryMeta): string => {
    if (entry.uncompSize > remainingBudget) {
      throw new ZipBudgetError("Zip entry exceeds uncompressed budget");
    }
    const compressed = buf.subarray(entry.dataStart, entry.dataEnd);
    let out: Buffer;
    if (entry.method === 0) {
      if (compressed.length > remainingBudget) {
        throw new ZipBudgetError("Stored entry exceeds uncompressed budget");
      }
      out = compressed;
    } else if (entry.method === 8) {
      try {
        out = inflateRawSync(compressed, { maxOutputLength: remainingBudget });
      } catch (err: unknown) {
        if (
          err &&
          typeof err === "object" &&
          "code" in err &&
          (err as { code?: string }).code === "ERR_BUFFER_TOO_LARGE"
        ) {
          throw new ZipBudgetError("Deflate stream exceeds uncompressed budget");
        }
        throw err;
      }
    } else {
      return "";
    }

    remainingBudget -= out.length;
    if (remainingBudget < 0) {
      throw new ZipBudgetError("Cumulative zip output exceeds budget");
    }
    return out.toString("utf8");
  };

  const chunks: string[] = [];

  // 1. DOCX
  const docxEntry = entries.find((e) => e.name === "word/document.xml");
  if (docxEntry) {
    const text = extractDocxText(readEntryUtf8(docxEntry));
    if (text) chunks.push(text);
  }

  // 2. XLSX
  const worksheetEntries = entries
    .filter((e) => /^xl\/worksheets\/[^/]+\.xml$/i.test(e.name))
    .sort((a, b) => extractNaturalNumber(a.name) - extractNaturalNumber(b.name));
  if (worksheetEntries.length > 0) {
    const sharedEntry = entries.find((e) => e.name === "xl/sharedStrings.xml");
    const sharedStrings = sharedEntry ? parseSharedStrings(readEntryUtf8(sharedEntry)) : [];
    for (const ws of worksheetEntries) {
      const sheetText = extractWorksheetText(readEntryUtf8(ws), sharedStrings);
      if (sheetText) {
        const label = path.basename(ws.name, ".xml");
        chunks.push(worksheetEntries.length > 1 ? `[${label}]\n${sheetText}` : sheetText);
      }
    }
  }

  // 3. PPTX
  const slideEntries = entries
    .filter((e) => /^ppt\/slides\/[^/]+\.xml$/i.test(e.name))
    .sort((a, b) => extractNaturalNumber(a.name) - extractNaturalNumber(b.name));
  if (slideEntries.length > 0) {
    for (let i = 0; i < slideEntries.length; i++) {
      const slideText = extractPptxSlideText(readEntryUtf8(slideEntries[i]));
      if (slideText) {
        chunks.push(slideEntries.length > 1 ? `--- Slide ${i + 1} ---\n${slideText}` : slideText);
      }
    }
  }

  return chunks.join("\n\n").trim().slice(0, MAX_TEXT_CHARS);
}

async function readWithGeminiInline(
  buf: Buffer,
  mimeType: string,
  instruction: string,
): Promise<string> {
  const apiKey = getGeminiApiKey();
  if (!apiKey) {
    throw new Error("GEMINI_API_KEY missing");
  }
  const genAI = new GoogleGenerativeAI(apiKey);
  const model = genAI.getGenerativeModel({ model: getGeminiModel() });
  const result = await model.generateContent([
    { text: instruction },
    { inlineData: { mimeType, data: buf.toString("base64") } },
  ]);
  return result.response.text().trim();
}

// Baca isi berkas yang diunggah ke AI Agent: teks/kode, gambar, PDF, serta Office OpenXML (.docx/.xlsx/.pptx).
export async function POST(req: NextRequest) {
  const userId = await getSessionUserId();
  if (!userId) return NextResponse.json({ error: "belum login" }, { status: 401 });

  const quota = checkAiQuota(userId);
  if (!quota.allowed) {
    return NextResponse.json(
      { error: quota.reason || "Terlalu banyak permintaan AI. Coba lagi sebentar." },
      { status: 429, headers: { "Retry-After": String(quota.retryAfterSec) } },
    );
  }

  let buf: Buffer;
  try {
    buf = await readBodyWithLimit(req, MAX_UPLOAD_BYTES);
  } catch (err: unknown) {
    if (err instanceof PayloadTooLargeError) {
      return NextResponse.json(
        { error: "berkas terlalu besar (maks 8 MB)" },
        { status: 413 },
      );
    }
    return NextResponse.json({ error: "gagal membaca berkas" }, { status: 400 });
  }

  if (!buf.length) return NextResponse.json({ error: "berkas kosong" }, { status: 400 });

  const nama = safeDecodeFilename(req.headers.get("x-nama-berkas") || "berkas");
  const tipe = (req.headers.get("content-type") || "").split(";")[0].trim().toLowerCase();
  const ext = path.extname(nama).toLowerCase();

  // 1. PDF (handled directly via Gemini multimodal inlineData)
  const isPdf =
    tipe === "application/pdf" ||
    ext === ".pdf" ||
    (buf.length >= 5 && buf.subarray(0, 5).toString("ascii") === "%PDF-");

  if (isPdf) {
    try {
      const teks = await readWithGeminiInline(
        buf,
        "application/pdf",
        "Baca dan ekstrak seluruh isi penting dokumen PDF ini secara akurat (judul, teks utama, tabel, angka, tanggal, dan item tindak lanjut bila ada). " +
          "Jangan mengarang isi yang tidak ada di dokumen. Kalau tidak terbaca, tulis 'tidak terbaca'.",
      );
      if (!teks) {
        return NextResponse.json({ error: "isi PDF tidak terbaca" }, { status: 422 });
      }
      return NextResponse.json({ teks: teks.slice(0, MAX_TEXT_CHARS), jenis: "dokumen" });
    } catch (err: unknown) {
      console.error("AI BERKAS PDF ERROR:", err);
      return NextResponse.json({ error: "gagal membaca berkas PDF" }, { status: 503 });
    }
  }

  // 2. Office OpenXML (.docx, .xlsx, .pptx) via safe built-in node:zlib parser
  const isOffice = OFFICE_EXTS.has(ext) || OFFICE_MIMES.has(tipe);
  if (isOffice) {
    try {
      const teks = extractOfficeOpenXmlText(buf);
      if (!teks.trim()) {
        return NextResponse.json({ error: "dokumen tidak berisi teks terbaca" }, { status: 422 });
      }
      return NextResponse.json({ teks, jenis: "dokumen" });
    } catch (err: unknown) {
      if (err instanceof ZipBudgetError) {
        return NextResponse.json(
          { error: "dokumen melebihi batas ukuran ekstraksi aman (10 MB)" },
          { status: 413 },
        );
      }
      console.error("AI BERKAS OFFICE ERROR:", err);
      return NextResponse.json(
        { error: "berkas dokumen rusak atau tidak didukung" },
        { status: 422 },
      );
    }
  }

  // 3. Gambar (png, jpeg/jpg/jfif, webp, gif) -> model vision
  const imageMime = detectSupportedImageMime(buf, tipe, ext);
  const looksLikeImage = tipe.startsWith("image/") || imageMime !== null;
  if (looksLikeImage && !TEXT_CODE_EXTS.has(ext)) {
    if (!imageMime) {
      return NextResponse.json(
        { error: "Format gambar belum didukung. Gunakan PNG, JPG/JFIF, WEBP, atau GIF." },
        { status: 415 },
      );
    }
    try {
      const teks = await readWithGeminiInline(
        buf,
        imageMime,
        "Baca SEMUA teks pada gambar ini apa adanya. " +
          "Kalau ini struk/nota, ambil juga: nama toko, tanggal, total, dan daftar item. " +
          "Jangan mengarang; kalau tidak terbaca tulis 'tidak terbaca'.",
      );
      if (!teks) {
        return NextResponse.json({ error: "teks pada gambar tidak terbaca" }, { status: 422 });
      }
      return NextResponse.json({ teks: teks.slice(0, MAX_TEXT_CHARS), jenis: "gambar" });
    } catch (err: unknown) {
      console.error("AI BERKAS IMAGE ERROR:", err);
      return NextResponse.json({ error: "gagal membaca gambar" }, { status: 503 });
    }
  }

  // 4. Teks & berkas kode sumber
  const isText =
    TEXT_CODE_EXTS.has(ext) ||
    tipe.startsWith("text/") ||
    tipe === "application/json" ||
    tipe === "application/xml";

  if (isText) {
    if (buf.subarray(0, 1024).includes(0)) {
      return NextResponse.json(
        { error: "Berkas biner tidak bisa dibaca sebagai teks." },
        { status: 415 },
      );
    }
    const teks = buf.toString("utf8").slice(0, MAX_TEXT_CHARS);
    if (!teks.trim()) return NextResponse.json({ error: "berkas teks kosong" }, { status: 400 });
    return NextResponse.json({ teks, jenis: "teks" });
  }

  return NextResponse.json(
    {
      error:
        "Jenis berkas belum didukung. Gunakan teks/kode, gambar (PNG/JPG/JFIF/WEBP/GIF), PDF, atau dokumen Office (.docx/.xlsx/.pptx).",
    },
    { status: 415 },
  );
}
