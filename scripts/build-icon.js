const fs = require("fs");
const path = require("path");
const zlib = require("zlib");

const ROOT = path.join(__dirname, "..");
const DEFAULT_SIZES = [16, 32, 48, 64, 128, 256];
const PNG_SIG = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

function paethPredictor(a, b, c) {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  if (pb <= pc) return b;
  return c;
}

/**
 * Decodes an 8-bit or 16-bit non-interlaced PNG buffer into RGBA8888 pixels.
 */
function decodePngRgba(buf) {
  if (!buf.subarray(0, 8).equals(PNG_SIG)) {
    throw new Error("Input file is not a valid PNG");
  }

  let offset = 8;
  let width = 0;
  let height = 0;
  let bitDepth = 0;
  let colorType = 0;
  let interlace = 0;
  let palette = null;
  let trns = null;
  const idatChunks = [];

  while (offset + 8 <= buf.length) {
    const len = buf.readUInt32BE(offset);
    const type = buf.toString("ascii", offset + 4, offset + 8);
    const dataStart = offset + 8;
    const dataEnd = dataStart + len;
    if (dataEnd + 4 > buf.length) break;
    const data = buf.subarray(dataStart, dataEnd);

    if (type === "IHDR") {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      bitDepth = data[8];
      colorType = data[9];
      interlace = data[12];
    } else if (type === "PLTE") {
      palette = data;
    } else if (type === "tRNS") {
      trns = data;
    } else if (type === "IDAT") {
      idatChunks.push(data);
    } else if (type === "IEND") {
      break;
    }
    offset = dataEnd + 4;
  }

  if (!width || !height || !idatChunks.length) {
    throw new Error("PNG missing IHDR or IDAT");
  }
  if (interlace !== 0) {
    throw new Error("Interlaced PNG is not supported");
  }
  if (bitDepth !== 8 && bitDepth !== 16) {
    throw new Error(`Unsupported PNG bit depth: ${bitDepth}`);
  }

  const channelsByType = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 };
  const channels = channelsByType[colorType];
  if (!channels) {
    throw new Error(`Unsupported PNG color type: ${colorType}`);
  }

  const bpp = channels * (bitDepth / 8);
  const stride = width * bpp;
  const raw = zlib.inflateSync(Buffer.concat(idatChunks));
  const recon = Buffer.alloc(height * stride);

  let inPos = 0;
  for (let y = 0; y < height; y++) {
    const filter = raw[inPos++];
    const rowOut = y * stride;
    const prevOut = (y - 1) * stride;

    for (let x = 0; x < stride; x++) {
      const val = raw[inPos++];
      const left = x >= bpp ? recon[rowOut + x - bpp] : 0;
      const up = y > 0 ? recon[prevOut + x] : 0;
      const upLeft = y > 0 && x >= bpp ? recon[prevOut + x - bpp] : 0;

      let decoded = val;
      if (filter === 1) decoded = (val + left) & 0xff;
      else if (filter === 2) decoded = (val + up) & 0xff;
      else if (filter === 3) decoded = (val + ((left + up) >> 1)) & 0xff;
      else if (filter === 4) decoded = (val + paethPredictor(left, up, upLeft)) & 0xff;
      recon[rowOut + x] = decoded;
    }
  }

  const rgba = new Uint8Array(width * height * 4);
  const step = bitDepth === 16 ? 2 : 1;

  for (let i = 0; i < width * height; i++) {
    const srcIdx = i * bpp;
    const dstIdx = i * 4;
    if (colorType === 6) {
      rgba[dstIdx] = recon[srcIdx];
      rgba[dstIdx + 1] = recon[srcIdx + step];
      rgba[dstIdx + 2] = recon[srcIdx + step * 2];
      rgba[dstIdx + 3] = recon[srcIdx + step * 3];
    } else if (colorType === 2) {
      rgba[dstIdx] = recon[srcIdx];
      rgba[dstIdx + 1] = recon[srcIdx + step];
      rgba[dstIdx + 2] = recon[srcIdx + step * 2];
      rgba[dstIdx + 3] = 255;
    } else if (colorType === 4) {
      const g = recon[srcIdx];
      rgba[dstIdx] = g;
      rgba[dstIdx + 1] = g;
      rgba[dstIdx + 2] = g;
      rgba[dstIdx + 3] = recon[srcIdx + step];
    } else if (colorType === 0) {
      const g = recon[srcIdx];
      rgba[dstIdx] = g;
      rgba[dstIdx + 1] = g;
      rgba[dstIdx + 2] = g;
      rgba[dstIdx + 3] = 255;
    } else if (colorType === 3) {
      const idx = recon[srcIdx];
      rgba[dstIdx] = palette ? palette[idx * 3] || 0 : 0;
      rgba[dstIdx + 1] = palette ? palette[idx * 3 + 1] || 0 : 0;
      rgba[dstIdx + 2] = palette ? palette[idx * 3 + 2] || 0 : 0;
      rgba[dstIdx + 3] = trns && idx < trns.length ? trns[idx] : 255;
    }
  }

  return { width, height, rgba };
}

/**
 * Area-box downsampler (premultiplied alpha) for crisp anti-aliased icon frames without edge halos.
 */
function resizeRgba(srcRgba, sw, sh, tw, th) {
  if (sw === tw && sh === th) return new Uint8Array(srcRgba);
  const out = new Uint8Array(tw * th * 4);
  const scaleX = sw / tw;
  const scaleY = sh / th;

  for (let ty = 0; ty < th; ty++) {
    const sy0 = ty * scaleY;
    const sy1 = (ty + 1) * scaleY;
    const iy0 = Math.floor(sy0);
    const iy1 = Math.min(sh - 1, Math.floor(sy1 - 1e-6));

    for (let tx = 0; tx < tw; tx++) {
      const sx0 = tx * scaleX;
      const sx1 = (tx + 1) * scaleX;
      const ix0 = Math.floor(sx0);
      const ix1 = Math.min(sw - 1, Math.floor(sx1 - 1e-6));

      let sumR = 0;
      let sumG = 0;
      let sumB = 0;
      let sumA = 0;
      let totalW = 0;

      for (let sy = iy0; sy <= iy1; sy++) {
        const wy = Math.min(sy + 1, sy1) - Math.max(sy, sy0);
        if (wy <= 0) continue;
        for (let sx = ix0; sx <= ix1; sx++) {
          const wx = Math.min(sx + 1, sx1) - Math.max(sx, sx0);
          if (wx <= 0) continue;
          const w = wx * wy;
          const idx = (sy * sw + sx) * 4;
          const a = srcRgba[idx + 3] / 255;
          sumR += srcRgba[idx] * a * w;
          sumG += srcRgba[idx + 1] * a * w;
          sumB += srcRgba[idx + 2] * a * w;
          sumA += a * w;
          totalW += w;
        }
      }

      const dst = (ty * tw + tx) * 4;
      if (totalW <= 0 || sumA <= 1e-6) {
        out[dst] = 0;
        out[dst + 1] = 0;
        out[dst + 2] = 0;
        out[dst + 3] = 0;
      } else {
        const alpha = Math.min(255, Math.max(0, Math.round((sumA / totalW) * 255)));
        out[dst] = Math.min(255, Math.max(0, Math.round(sumR / sumA)));
        out[dst + 1] = Math.min(255, Math.max(0, Math.round(sumG / sumA)));
        out[dst + 2] = Math.min(255, Math.max(0, Math.round(sumB / sumA)));
        out[dst + 3] = alpha;
      }
    }
  }
  return out;
}

/**
 * Encodes an RGBA frame as a classic uncompressed 32-bit BGRA DIB (BITMAPINFOHEADER + XOR + 1bpp AND mask)
 * required by NSIS 3.04 makensis.exe and Windows Explorer/rcedit.
 */
function encodeDibFrame(rgba, size) {
  const headerSize = 40;
  const xorSize = size * size * 4;
  const andStride = Math.ceil(size / 32) * 4;
  const andSize = andStride * size;
  const frame = Buffer.alloc(headerSize + xorSize + andSize);

  // BITMAPINFOHEADER
  frame.writeUInt32LE(headerSize, 0);      // biSize
  frame.writeInt32LE(size, 4);             // biWidth
  frame.writeInt32LE(size * 2, 8);         // biHeight (XOR + AND)
  frame.writeUInt16LE(1, 12);              // biPlanes
  frame.writeUInt16LE(32, 14);             // biBitCount
  frame.writeUInt32LE(0, 16);              // biCompression = BI_RGB
  frame.writeUInt32LE(xorSize + andSize, 20); // biSizeImage
  frame.writeInt32LE(0, 24);               // biXPelsPerMeter
  frame.writeInt32LE(0, 28);               // biYPelsPerMeter
  frame.writeUInt32LE(0, 32);              // biClrUsed
  frame.writeUInt32LE(0, 36);              // biClrImportant

  let xorPos = headerSize;
  const andBase = headerSize + xorSize;

  for (let y = size - 1; y >= 0; y--) {
    const andRow = andBase + (size - 1 - y) * andStride;
    for (let x = 0; x < size; x++) {
      const idx = (y * size + x) * 4;
      const a = rgba[idx + 3];
      if (a === 0) {
        frame[xorPos++] = 0;
        frame[xorPos++] = 0;
        frame[xorPos++] = 0;
        frame[xorPos++] = 0;
      } else {
        frame[xorPos++] = rgba[idx + 2]; // B
        frame[xorPos++] = rgba[idx + 1]; // G
        frame[xorPos++] = rgba[idx];     // R
        frame[xorPos++] = a;             // A
      }
      if (a < 128) {
        const byteIdx = andRow + (x >> 3);
        frame[byteIdx] |= 0x80 >> (x & 7);
      }
    }
  }

  return frame;
}

function buildIcoBuffer(sourcePngBuf, sizes = DEFAULT_SIZES) {
  const decoded = decodePngRgba(sourcePngBuf);
  const frames = sizes.map((size) => {
    const scaled = resizeRgba(decoded.rgba, decoded.width, decoded.height, size, size);
    return { size, buf: encodeDibFrame(scaled, size) };
  });

  const dirSize = 6 + frames.length * 16;
  let totalSize = dirSize;
  for (const f of frames) totalSize += f.buf.length;

  const ico = Buffer.alloc(totalSize);
  ico.writeUInt16LE(0, 0);              // idReserved
  ico.writeUInt16LE(1, 2);              // idType (1 = ICO)
  ico.writeUInt16LE(frames.length, 4);  // idCount

  let dataOffset = dirSize;
  for (let i = 0; i < frames.length; i++) {
    const { size, buf } = frames[i];
    const entryOffset = 6 + i * 16;
    ico[entryOffset] = size >= 256 ? 0 : size;
    ico[entryOffset + 1] = size >= 256 ? 0 : size;
    ico[entryOffset + 2] = 0;
    ico[entryOffset + 3] = 0;
    ico.writeUInt16LE(1, entryOffset + 4);
    ico.writeUInt16LE(32, entryOffset + 6);
    ico.writeUInt32LE(buf.length, entryOffset + 8);
    ico.writeUInt32LE(dataOffset, entryOffset + 12);

    buf.copy(ico, dataOffset);
    dataOffset += buf.length;
  }

  return ico;
}

function verifyIcoFile(icoPath, expectedSizes = DEFAULT_SIZES) {
  if (!fs.existsSync(icoPath)) {
    return { ok: false, reason: "ICO file missing", frames: [] };
  }
  const buf = fs.readFileSync(icoPath);
  if (buf.length < 22) return { ok: false, reason: "ICO too small", frames: [] };
  const reserved = buf.readUInt16LE(0);
  const type = buf.readUInt16LE(2);
  const count = buf.readUInt16LE(4);
  if (reserved !== 0 || type !== 1 || count < 1) {
    return { ok: false, reason: "Invalid ICONDIR header", frames: [] };
  }

  const frames = [];
  for (let i = 0; i < count; i++) {
    const off = 6 + i * 16;
    if (off + 16 > buf.length) return { ok: false, reason: "Truncated ICONDIRENTRY", frames };
    const w = buf[off] === 0 ? 256 : buf[off];
    const h = buf[off + 1] === 0 ? 256 : buf[off + 1];
    const bpp = buf.readUInt16LE(off + 6);
    const bytesInRes = buf.readUInt32LE(off + 8);
    const imgOff = buf.readUInt32LE(off + 12);
    if (imgOff + bytesInRes > buf.length || bytesInRes < 40) {
      return { ok: false, reason: `Invalid frame bounds at #${i}`, frames };
    }
    const isPng = buf.subarray(imgOff, imgOff + 8).equals(PNG_SIG);
    const dibSize = buf.readUInt32LE(imgOff);
    const dibW = buf.readInt32LE(imgOff + 4);
    const dibH = buf.readInt32LE(imgOff + 8);
    const dibBpp = buf.readUInt16LE(imgOff + 14);
    const compression = buf.readUInt32LE(imgOff + 16);
    frames.push({ width: w, height: h, bpp, dibSize, dibW, dibH, dibBpp, compression, isPng, bytesInRes });
  }

  const allUncompressedDib = frames.every(
    (f) => !f.isPng && f.dibSize === 40 && f.dibBpp === 32 && f.compression === 0 && f.dibH === f.height * 2
  );
  const hasAllSizes = expectedSizes.every((s) => frames.some((f) => f.width === s && f.height === s));

  return {
    ok: allUncompressedDib && hasAllSizes,
    reason: allUncompressedDib ? (hasAllSizes ? "" : "Missing expected sizes") : "Contains PNG or non-DIB frames",
    frames,
  };
}

function buildIcon(options = {}) {
  const primarySrc = options.source || path.join(ROOT, "electron", "assets", "icon.png");
  const fallbackSrc = options.fallback || path.join(ROOT, "public", "logo_Lockin.png");
  const outPath = options.output || path.join(ROOT, "electron", "assets", "icon.ico");
  const sizes = options.sizes || DEFAULT_SIZES;

  const srcPath = fs.existsSync(primarySrc) ? primarySrc : fallbackSrc;
  if (!fs.existsSync(srcPath)) {
    throw new Error(`No icon PNG source found at ${primarySrc} or ${fallbackSrc}`);
  }

  const pngBuf = fs.readFileSync(srcPath);
  const icoBuf = buildIcoBuffer(pngBuf, sizes);
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, icoBuf);

  const check = verifyIcoFile(outPath, sizes);
  if (!check.ok) {
    throw new Error(`Generated ICO failed verification: ${check.reason}`);
  }

  return {
    source: srcPath,
    output: outPath,
    bytes: icoBuf.length,
    frames: check.frames,
  };
}

module.exports = {
  DEFAULT_SIZES,
  buildIcon,
  buildIcoBuffer,
  verifyIcoFile,
};

if (require.main === module) {
  const res = buildIcon();
  console.log(
    `[build-icon] ${path.relative(ROOT, res.source)} -> ${path.relative(ROOT, res.output)} (${res.bytes} bytes, ${res.frames.length} uncompressed 32-bit DIB frames: ${res.frames.map((f) => `${f.width}x${f.height}`).join(", ")})`
  );
}
