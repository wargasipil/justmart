// Two-rendition image pipeline, ported from the old frontend's
// lib/imageRenditions.ts (the two-rendition HARD RULE in CLAUDE.md):
//   original - bounded to ORIGINAL_MAX_EDGE on its longest side, aspect kept;
//   thumb    - a THUMB_EDGE square, center-cropped (every list row reads it).
// Both are JPEG; transparent pixels are composited onto white first.
// Candidate for a shared lib once a second v2 screen uploads images.

export const ORIGINAL_MAX_EDGE = 1024;
export const THUMB_EDGE = 128;
export const MAX_SOURCE_BYTES = 15 * 1024 * 1024;

// The backend's allowlist minus SVG (script-capable).
export const ACCEPTED_IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp"] as const;
export const ACCEPT_ATTR = ACCEPTED_IMAGE_TYPES.join(",");

const RENDITION_CONTENT_TYPE = "image/jpeg";
const JPEG_QUALITY = 0.85;

// protobuf `bytes` fields want a non-shared buffer.
export type ImageBytes = Uint8Array<ArrayBuffer>;

export interface ImageRenditions {
  original: ImageBytes;
  thumb: ImageBytes;
  contentType: string;
}

export class ImageRenditionError extends Error {
  // i18n key under the shared `imageUpload.errors.*`.
  readonly i18nKey: string;
  constructor(i18nKey: string) {
    super(i18nKey);
    this.i18nKey = i18nKey;
  }
}

// checkImageFile is the cheap part of the checks (type and size), for the
// photo box to answer at once when a file is picked.
export function checkImageFile(file: File): ImageRenditionError | null {
  if (!(ACCEPTED_IMAGE_TYPES as readonly string[]).includes(file.type)) {
    return new ImageRenditionError("imageUpload.errors.type");
  }
  if (file.size > MAX_SOURCE_BYTES) return new ImageRenditionError("imageUpload.errors.tooLarge");
  return null;
}

export async function makeImageRenditions(file: File): Promise<ImageRenditions> {
  const bad = checkImageFile(file);
  if (bad) throw bad;
  const bitmap = await decode(file);
  try {
    const original = await encodeContain(bitmap, ORIGINAL_MAX_EDGE);
    const thumb = await encodeCoverSquare(bitmap, THUMB_EDGE);
    return { original, thumb, contentType: RENDITION_CONTENT_TYPE };
  } finally {
    bitmap.close?.();
  }
}

async function decode(file: File): Promise<ImageBitmap> {
  try {
    return await createImageBitmap(file);
  } catch {
    throw new ImageRenditionError("imageUpload.errors.decode");
  }
}

// Fit inside maxEdge, aspect kept, never upscaled.
async function encodeContain(bitmap: ImageBitmap, maxEdge: number): Promise<ImageBytes> {
  const scale = Math.min(1, maxEdge / Math.max(bitmap.width, bitmap.height));
  const w = Math.max(1, Math.round(bitmap.width * scale));
  const h = Math.max(1, Math.round(bitmap.height * scale));
  const { canvas, ctx } = newCanvas(w, h);
  ctx.drawImage(bitmap, 0, 0, w, h);
  return toJpegBytes(canvas);
}

// Center-crop to a square, then scale to edge (never past the source).
async function encodeCoverSquare(bitmap: ImageBitmap, edge: number): Promise<ImageBytes> {
  const side = Math.min(bitmap.width, bitmap.height);
  const sx = (bitmap.width - side) / 2;
  const sy = (bitmap.height - side) / 2;
  const out = Math.max(1, Math.min(edge, side));
  const { canvas, ctx } = newCanvas(out, out);
  ctx.drawImage(bitmap, sx, sy, side, side, 0, 0, out, out);
  return toJpegBytes(canvas);
}

function newCanvas(w: number, h: number) {
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new ImageRenditionError("imageUpload.errors.decode");
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, w, h);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  return { canvas, ctx };
}

function toJpegBytes(canvas: HTMLCanvasElement): Promise<ImageBytes> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (!blob) {
          reject(new ImageRenditionError("imageUpload.errors.encode"));
          return;
        }
        blob.arrayBuffer().then((buf) => resolve(new Uint8Array(buf)), reject);
      },
      RENDITION_CONTENT_TYPE,
      JPEG_QUALITY,
    );
  });
}

// Raw image bytes as a data: URL ("" for none). A data URL, not an object
// URL: these live in the query cache, where nothing could revoke them.
export function dataUrlFromBytes(bytes: Uint8Array, contentType: string): string {
  if (!bytes || bytes.length === 0) return "";
  let binary = "";
  const CHUNK = 0x8000;
  for (let i = 0; i < bytes.length; i += CHUNK) {
    binary += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
  }
  return `data:${contentType};base64,${btoa(binary)}`;
}
