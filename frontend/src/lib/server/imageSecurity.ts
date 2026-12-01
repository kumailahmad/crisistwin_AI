import crypto from "crypto";

export type SupportedImageFormat = "jpeg" | "png" | "webp";

export interface ImageInspectionResult {
  format: SupportedImageFormat;
  contentType: "image/jpeg" | "image/png" | "image/webp";
  width: number;
  height: number;
  hadExif: boolean;
}

export class ImageValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ImageValidationError";
  }
}

export function getEvidenceLimits(): {
  maxImages: number;
  maxBytes: number;
  minConfidence: number;
} {
  const rawMaxImages = Number(process.env.MAX_EVIDENCE_IMAGES || "4");
  const rawMaxBytes = Number(process.env.MAX_EVIDENCE_BYTES || String(8 * 1024 * 1024));
  const rawMinConf = Number(process.env.EVIDENCE_MIN_CONFIDENCE || "0.65");

  const maxImages = Number.isFinite(rawMaxImages) ? Math.max(1, Math.min(10, Math.floor(rawMaxImages))) : 4;
  const maxBytes = Number.isFinite(rawMaxBytes)
    ? Math.max(256 * 1024, Math.min(15 * 1024 * 1024, Math.floor(rawMaxBytes)))
    : 8 * 1024 * 1024;
  const minConfidence = Number.isFinite(rawMinConf) ? Math.max(0.4, Math.min(0.95, rawMinConf)) : 0.65;

  return { maxImages, maxBytes, minConfidence };
}

const PNG_SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function detectFormatFromMagicBytes(buf: Buffer): SupportedImageFormat | null {
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return "jpeg";
  }
  if (buf.length >= 8 && buf.subarray(0, 8).equals(PNG_SIG)) {
    return "png";
  }
  if (
    buf.length >= 12 &&
    buf.subarray(0, 4).toString("ascii") === "RIFF" &&
    buf.subarray(8, 12).toString("ascii") === "WEBP"
  ) {
    return "webp";
  }
  return null;
}

function parseJpeg(buf: Buffer): { width: number; height: number; hadExif: boolean } {
  let offset = 2;
  let width = 0;
  let height = 0;
  let hasScan = false;
  let hadExif = false;

  while (offset + 1 < buf.length) {
    if (buf[offset] !== 0xff) {
      throw new ImageValidationError("Corrupted or invalid JPEG structure.");
    }
    while (offset < buf.length && buf[offset] === 0xff) offset++;
    if (offset >= buf.length) break;

    const marker = buf[offset++];
    if (marker === 0xd9) break; // EOI
    if (marker === 0x00 || (marker >= 0xd0 && marker <= 0xd8)) continue; // Standalone markers
    if (marker === 0xda) {
      hasScan = true;
      break;
    }

    if (offset + 2 > buf.length) {
      throw new ImageValidationError("Truncated JPEG marker segment.");
    }
    const segLen = buf.readUInt16BE(offset);
    if (segLen < 2 || offset + segLen > buf.length) {
      throw new ImageValidationError("Invalid JPEG segment length.");
    }

    if (marker === 0xe1 || marker === 0xe2 || marker === 0xed || marker === 0xfe) {
      hadExif = true;
    }

    // SOF0..SOF3, SOF5..SOF7, SOF9..SOF11, SOF13..SOF15
    const isSof =
      (marker >= 0xc0 && marker <= 0xc3) ||
      (marker >= 0xc5 && marker <= 0xc7) ||
      (marker >= 0xc9 && marker <= 0xcb) ||
      (marker >= 0xcd && marker <= 0xcf);
    if (isSof && segLen >= 7) {
      height = buf.readUInt16BE(offset + 3);
      width = buf.readUInt16BE(offset + 5);
    }

    offset += segLen;
  }

  if (!width || !height || !hasScan) {
    throw new ImageValidationError("Unable to decode JPEG image dimensions or pixel stream.");
  }
  return { width, height, hadExif };
}

function parsePng(buf: Buffer): { width: number; height: number; hadExif: boolean } {
  if (buf.length < 33) {
    throw new ImageValidationError("Truncated PNG image.");
  }
  let offset = 8;
  let width = 0;
  let height = 0;
  let hasIdat = false;
  let hasIend = false;
  let hadExif = false;

  while (offset + 8 <= buf.length) {
    const chunkLen = buf.readUInt32BE(offset);
    const chunkType = buf.subarray(offset + 4, offset + 8).toString("ascii");
    const dataStart = offset + 8;
    const nextOffset = dataStart + chunkLen + 4;
    if (nextOffset > buf.length) {
      throw new ImageValidationError("Truncated PNG chunk.");
    }

    if (chunkType === "IHDR") {
      if (chunkLen < 13) throw new ImageValidationError("Invalid PNG header.");
      width = buf.readUInt32BE(dataStart);
      height = buf.readUInt32BE(dataStart + 4);
    } else if (chunkType === "IDAT") {
      hasIdat = true;
    } else if (chunkType === "IEND") {
      hasIend = true;
      break;
    } else if (chunkType === "eXIf" || chunkType === "tEXt" || chunkType === "zTXt" || chunkType === "iTXt") {
      hadExif = true;
    }

    offset = nextOffset;
  }

  if (!width || !height || !hasIdat || !hasIend) {
    throw new ImageValidationError("Unable to decode PNG image.");
  }
  return { width, height, hadExif };
}

function parseWebp(buf: Buffer): { width: number; height: number; hadExif: boolean } {
  if (buf.length < 20) {
    throw new ImageValidationError("Truncated WebP image.");
  }
  let offset = 12;
  let width = 0;
  let height = 0;
  let hadExif = false;

  while (offset + 8 <= buf.length) {
    const fourcc = buf.subarray(offset, offset + 4).toString("ascii");
    const chunkSize = buf.readUInt32LE(offset + 4);
    const dataStart = offset + 8;
    const paddedSize = chunkSize + (chunkSize % 2);
    if (dataStart + chunkSize > buf.length) {
      throw new ImageValidationError("Truncated WebP chunk.");
    }

    if (fourcc === "EXIF" || fourcc === "XMP ") {
      hadExif = true;
    } else if (fourcc === "VP8 " && chunkSize >= 10 && !width) {
      if (buf[dataStart + 3] === 0x9d && buf[dataStart + 4] === 0x01 && buf[dataStart + 5] === 0x2a) {
        width = buf.readUInt16LE(dataStart + 6) & 0x3fff;
        height = buf.readUInt16LE(dataStart + 8) & 0x3fff;
      }
    } else if (fourcc === "VP8L" && chunkSize >= 5 && buf[dataStart] === 0x2f && !width) {
      const bits = buf.readUInt32LE(dataStart + 1);
      width = (bits & 0x3fff) + 1;
      height = ((bits >> 14) & 0x3fff) + 1;
    } else if (fourcc === "VP8X" && chunkSize >= 10 && !width) {
      if ((buf[dataStart] & 0x0c) !== 0) hadExif = true;
      width = 1 + (buf[dataStart + 4] | (buf[dataStart + 5] << 8) | (buf[dataStart + 6] << 16));
      height = 1 + (buf[dataStart + 7] | (buf[dataStart + 8] << 8) | (buf[dataStart + 9] << 16));
    }

    offset = dataStart + paddedSize;
  }

  if (!width || !height) {
    throw new ImageValidationError("Unable to decode WebP image dimensions.");
  }
  return { width, height, hadExif };
}

/**
 * Strictly inspect image content from binary magic bytes & internal frame headers.
 * Never trusts filenames, file extensions, or declared MIME types.
 */
export function inspectAndDecodeImage(buf: Buffer, maxBytes = getEvidenceLimits().maxBytes): ImageInspectionResult {
  if (!Buffer.isBuffer(buf) || buf.length < 24) {
    throw new ImageValidationError("File is empty or not a valid image.");
  }
  if (buf.length > maxBytes) {
    const maxMb = Math.round((maxBytes / (1024 * 1024)) * 10) / 10;
    throw new ImageValidationError(`Image exceeds maximum allowed size of ${maxMb} MB.`);
  }

  const format = detectFormatFromMagicBytes(buf);
  if (!format) {
    throw new ImageValidationError("Invalid image format. Only real JPG, JPEG, PNG, and WEBP files are accepted.");
  }

  const parsed = format === "jpeg" ? parseJpeg(buf) : format === "png" ? parsePng(buf) : parseWebp(buf);
  if (parsed.width < 16 || parsed.height < 16 || parsed.width > 12000 || parsed.height > 12000) {
    throw new ImageValidationError("Image dimensions are invalid or unsupported.");
  }

  const contentType =
    format === "jpeg" ? "image/jpeg" : format === "png" ? "image/png" : "image/webp";

  return {
    format,
    contentType,
    width: parsed.width,
    height: parsed.height,
    hadExif: parsed.hadExif,
  };
}

/** Strip EXIF, GPS, XMP, IPTC, and text metadata chunks on the server before storage. */
export function stripExifMetadata(buf: Buffer, format: SupportedImageFormat): Buffer {
  if (format === "jpeg") {
    const out: Buffer[] = [buf.subarray(0, 2)]; // SOI
    let offset = 2;
    while (offset + 1 < buf.length) {
      if (buf[offset] !== 0xff) break;
      const markerStart = offset;
      while (offset < buf.length && buf[offset] === 0xff) offset++;
      if (offset >= buf.length) break;
      const marker = buf[offset++];
      if (marker === 0xd9) {
        out.push(buf.subarray(markerStart, offset));
        break;
      }
      if (marker === 0x00 || (marker >= 0xd0 && marker <= 0xd8)) {
        out.push(buf.subarray(markerStart, offset));
        continue;
      }
      if (marker === 0xda) {
        // Copy SOS header + compressed scan stream verbatim
        out.push(buf.subarray(markerStart));
        break;
      }
      const segLen = buf.readUInt16BE(offset);
      const segEnd = offset + segLen;
      // Drop APP1 (EXIF/XMP/GPS), APP2 (ICC/FlashPix), APP12, APP13 (IPTC), COM
      const isMetadata =
        marker === 0xe1 || marker === 0xe2 || marker === 0xec || marker === 0xed || marker === 0xfe;
      if (!isMetadata) {
        out.push(buf.subarray(markerStart, segEnd));
      }
      offset = segEnd;
    }
    return Buffer.concat(out);
  }

  if (format === "png") {
    const out: Buffer[] = [buf.subarray(0, 8)];
    let offset = 8;
    const dropChunks = new Set(["eXIf", "tEXt", "zTXt", "iTXt", "tIME"]);
    while (offset + 8 <= buf.length) {
      const chunkLen = buf.readUInt32BE(offset);
      const chunkType = buf.subarray(offset + 4, offset + 8).toString("ascii");
      const nextOffset = offset + 8 + chunkLen + 4;
      if (!dropChunks.has(chunkType)) {
        out.push(buf.subarray(offset, nextOffset));
      }
      offset = nextOffset;
      if (chunkType === "IEND") break;
    }
    return Buffer.concat(out);
  }

  // WebP: strip EXIF and XMP chunks and clear VP8X EXIF/XMP flags
  const chunks: Buffer[] = [];
  let offset = 12;
  while (offset + 8 <= buf.length) {
    const fourcc = buf.subarray(offset, offset + 4).toString("ascii");
    const chunkSize = buf.readUInt32LE(offset + 4);
    const paddedSize = chunkSize + (chunkSize % 2);
    const nextOffset = offset + 8 + paddedSize;
    if (fourcc !== "EXIF" && fourcc !== "XMP ") {
      const copy = Buffer.from(buf.subarray(offset, nextOffset));
      if (fourcc === "VP8X" && chunkSize >= 1) {
        // Clear XMP (bit 2 = 0x04) and EXIF (bit 3 = 0x08) flags
        copy[8] = copy[8] & ~0x0c;
      }
      chunks.push(copy);
    }
    offset = nextOffset;
  }
  const body = Buffer.concat(chunks);
  const header = Buffer.alloc(12);
  header.write("RIFF", 0, "ascii");
  header.writeUInt32LE(4 + body.length, 4);
  header.write("WEBP", 8, "ascii");
  return Buffer.concat([header, body]);
}

export function sanitizeUploadedImage(buf: Buffer, maxBytes?: number): {
  buffer: Buffer;
  inspection: ImageInspectionResult;
  sha256: string;
} {
  const initial = inspectAndDecodeImage(buf, maxBytes);
  const stripped = stripExifMetadata(buf, initial.format);
  // Re-validate stripped image to guarantee output integrity
  const verified = inspectAndDecodeImage(stripped, maxBytes);
  const sha256 = crypto.createHash("sha256").update(stripped).digest("hex");
  return {
    buffer: stripped,
    inspection: {
      ...verified,
      hadExif: initial.hadExif,
    },
    sha256,
  };
}
