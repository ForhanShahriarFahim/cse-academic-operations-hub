"use client";

/**
 * CERT-01B client-side 200 DPI certificate renderer and individual-PDF ZIP bundler (D-6).
 *
 * Uses the browser's native DirectWrite/HarfBuzz text engine + loaded web fonts
 * (`Noto Serif Bengali`, `Noto Sans Bengali`, Latin fonts) so Bengali conjuncts
 * and vowel signs shape accurately, wraps each certificate into an exact-millimeter
 * A4/Letter PDF 1.4, and bundles all PDFs plus UTF-8 BOM `register.csv` via `fflate`.
 */
import { strToU8, zipSync } from "fflate";
import {
  CERT_FONTS,
  pageGeometry,
  resolveFieldDisplayText,
  type CertificateField,
} from "./certificates";
import { safePdfFileName, wrapJpegAsSinglePagePdf } from "./certificates-bulk";
import type { BulkZipRenderPayload } from "./certificate-bulk-actions";

const RENDER_DPI = 200;
const JPEG_QUALITY = 0.92;

async function fetchImage(fileId: number): Promise<HTMLImageElement> {
  const res = await fetch(`/certificates/files/${fileId}`, { credentials: "same-origin", cache: "no-store" });
  if (!res.ok) throw new Error(`Could not load certificate artwork #${fileId} (${res.status}).`);
  const blob = await res.blob();
  const objectUrl = URL.createObjectURL(blob);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error(`Could not decode certificate artwork #${fileId}.`));
      el.src = objectUrl;
    });
    return img;
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

function wrapParagraph(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string[] {
  if (!text) return [""];
  const words = text.split(/(\s+)/);
  const lines: string[] = [];
  let current = "";

  const pushWordChars = (word: string) => {
    let chunk = "";
    for (const ch of Array.from(word)) {
      if (chunk && ctx.measureText(chunk + ch).width > maxWidth) {
        lines.push(chunk);
        chunk = ch;
      } else {
        chunk += ch;
      }
    }
    if (chunk) current = chunk;
  };

  for (const token of words) {
    if (!token) continue;
    const candidate = current + token;
    if (!current && /^\s+$/.test(token)) continue;
    if (ctx.measureText(candidate).width <= maxWidth) {
      current = candidate;
    } else if (current) {
      lines.push(current.trimEnd());
      current = "";
      if (/^\s+$/.test(token)) continue;
      if (ctx.measureText(token).width <= maxWidth) current = token;
      else pushWordChars(token);
    } else {
      pushWordChars(token);
    }
  }
  if (current) lines.push(current.trimEnd());
  return lines.length ? lines : [""];
}

/** The text a field prints, exactly as it is drawn. */
function printedText(field: CertificateField, values: Readonly<Record<string, string | undefined>>): string {
  const text = resolveFieldDisplayText(field, values);
  return text && field.uppercase ? text.toUpperCase() : text;
}

const FONT_ERROR = "A certificate font could not be loaded, so no ZIP was made. Check the internet connection, reload this page and try again.";

/**
 * Loads every font file the run needs. A web font is split into files by script, and the browser
 * fetches only those that cover the given text, so each font is requested with the text it prints
 * (FIX-01). Without a font the ZIP would differ from the preview, so a failure stops it.
 */
async function loadRunFonts(payload: BulkZipRenderPayload): Promise<void> {
  await document.fonts.ready;
  const needed = new Map<string, { family: string; characters: Set<string> }>();
  for (const field of payload.layout.fields) {
    const { cssFamily } = CERT_FONTS[field.fontFamily] ?? CERT_FONTS["source-serif"];
    const spec = `${field.italic ? "italic " : ""}${field.fontWeight} 24px ${cssFamily}`;
    const entry = needed.get(spec) ?? { family: cssFamily.split(",")[0].replaceAll('"', "").trim(), characters: new Set<string>() };
    for (const cert of payload.certificates) for (const ch of printedText(field, cert.fieldValues)) entry.characters.add(ch);
    needed.set(spec, entry);
  }
  const known = new Set([...document.fonts].map((face) => face.family.replaceAll('"', "")));
  try {
    // The space is always asked for: the browser takes the line height from the file that holds it.
    await Promise.all([...needed].filter(([, { characters }]) => characters.size > 0).map(([spec, { family, characters }]) => {
      if (!known.has(family)) throw new Error(`No stylesheet for ${family}.`);
      return document.fonts.load(spec, ` ${[...characters].join("")}`);
    }));
  } catch (error) {
    throw new Error(FONT_ERROR, { cause: error });
  }
}

function drawTextField(
  ctx: CanvasRenderingContext2D,
  field: CertificateField,
  values: Readonly<Record<string, string | undefined>>,
  canvasW: number,
  canvasH: number,
  pageWidthPt: number,
) {
  const text = printedText(field, values);
  if (!text) return;

  const font = CERT_FONTS[field.fontFamily] ?? CERT_FONTS["source-serif"];
  const fontSizePx = (field.fontSizePt * canvasW) / pageWidthPt;
  const lineHeightPx = fontSizePx * field.lineHeight;
  const halfLeading = Math.max(0, (lineHeightPx - fontSizePx) / 2);

  ctx.save();
  ctx.font = `${field.italic ? "italic " : ""}${field.fontWeight} ${fontSizePx}px ${font.cssFamily}`;
  ctx.fillStyle = field.color;
  ctx.textBaseline = "top";
  ctx.textAlign = field.align;

  const boxX = (field.x / 100) * canvasW;
  const boxY = (field.y / 100) * canvasH;
  const boxW = (field.width / 100) * canvasW;
  const anchorX = field.align === "center" ? boxX + boxW / 2 : field.align === "right" ? boxX + boxW : boxX;

  const allLines: string[] = [];
  for (const para of text.split(/\r?\n/)) {
    allLines.push(...wrapParagraph(ctx, para, boxW));
  }

  let y = boxY + halfLeading;
  for (const line of allLines) {
    ctx.fillText(line, anchorX, y);
    y += lineHeightPx;
  }
  ctx.restore();
}

async function canvasToJpegBytes(canvas: HTMLCanvasElement): Promise<Uint8Array> {
  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (b) => (b ? resolve(b) : reject(new Error("Browser failed to encode certificate image."))),
      "image/jpeg",
      JPEG_QUALITY,
    );
  });
  return new Uint8Array(await blob.arrayBuffer());
}

export async function buildBulkCertificatesZip(
  payload: BulkZipRenderPayload,
  onProgress?: (completed: number, total: number) => void,
): Promise<{ blob: Blob; fileName: string; fileCount: number }> {
  await loadRunFonts(payload);

  const geom = pageGeometry(payload.pageSize, payload.orientation);
  const canvasW = Math.round((geom.widthPt / 72) * RENDER_DPI);
  const canvasH = Math.round((geom.heightPt / 72) * RENDER_DPI);

  // Fetch background & deduplicated signature overlays once for the whole run.
  const overlayFileIds = [...new Set(payload.layout.overlays.map((o) => o.fileId))];
  const [bgImg, ...sigImgs] = await Promise.all([
    fetchImage(payload.backgroundFileId),
    ...overlayFileIds.map((id) => fetchImage(id)),
  ]);
  const sigById = new Map<number, HTMLImageElement>(overlayFileIds.map((id, idx) => [id, sigImgs[idx]]));

  const canvas = document.createElement("canvas");
  canvas.width = canvasW;
  canvas.height = canvasH;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas 2D rendering is unavailable in this browser.");

  const files: Record<string, Uint8Array> = {
    "register.csv": strToU8(payload.registerCsv),
  };
  const usedNames = new Set<string>();
  const total = payload.certificates.length;
  onProgress?.(0, total);

  for (let i = 0; i < total; i++) {
    const cert = payload.certificates[i];
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, canvasW, canvasH);
    ctx.drawImage(bgImg, 0, 0, canvasW, canvasH);

    for (const overlay of payload.layout.overlays) {
      const img = sigById.get(overlay.fileId);
      if (!img || !img.naturalWidth || !img.naturalHeight) continue;
      const x = (overlay.x / 100) * canvasW;
      const y = (overlay.y / 100) * canvasH;
      const w = (overlay.width / 100) * canvasW;
      const h = w * (img.naturalHeight / img.naturalWidth);
      ctx.drawImage(img, x, y, w, h);
    }

    for (const field of payload.layout.fields) {
      drawTextField(ctx, field, cert.fieldValues, canvasW, canvasH, geom.widthPt);
    }

    const jpegBytes = await canvasToJpegBytes(canvas);
    const pdfBytes = wrapJpegAsSinglePagePdf(jpegBytes, canvasW, canvasH, geom.widthPt, geom.heightPt);
    const pdfName = safePdfFileName(cert.serialNumber, cert.recipientName, usedNames);
    files[`certificates/${pdfName}`] = pdfBytes;

    onProgress?.(i + 1, total);
    if ((i + 1) % 4 === 0) {
      await new Promise((r) => setTimeout(r, 0));
    }
  }

  // JPEGs inside PDFs are already compressed; level 0 keeps ZIP assembly fast and low-CPU.
  const zipped = zipSync(files, { level: 0 });
  const safePrefix = payload.serialPrefix.toLowerCase().replace(/[^a-z0-9-]/g, "") || "certificates";
  const fileName = `${safePrefix}-run-${payload.runId}-certificates.zip`;
  return {
    blob: new Blob([new Uint8Array(zipped)], { type: "application/zip" }),
    fileName,
    fileCount: total,
  };
}
