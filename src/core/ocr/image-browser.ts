import { loadImageDocument, type ImageDeps, type Raster } from "./image";
import { getOcrEngine, MAX_OCR_SIDE, OCR_LANGUAGES } from "./browser";
import type { Box } from "./boxes";
import type { LoadedDocument } from "../documents";

function canvasToBytes(
  canvas: HTMLCanvasElement,
  type: string,
  quality?: number,
): Promise<Uint8Array<ArrayBuffer>> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (!blob) reject(new Error("Could not encode the image."));
        else
          void blob.arrayBuffer().then((b) => {
            resolve(new Uint8Array(b));
          });
      },
      type,
      quality,
    );
  });
}

async function decode(file: Blob): Promise<Raster> {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, MAX_OCR_SIDE / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas is not available in this browser.");
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  return {
    width: canvas.width,
    height: canvas.height,
    source: canvas,
    blackOut(boxes: readonly Box[]) {
      ctx.fillStyle = "#000000";
      for (const [x0, y0, x1, y1] of boxes) {
        ctx.fillRect(
          Math.floor(x0),
          Math.floor(y0),
          Math.ceil(x1 - x0) + 1,
          Math.ceil(y1 - y0) + 1,
        );
      }
    },
    toPng: () => canvasToBytes(canvas, "image/png"),
    toJpeg: () => canvasToBytes(canvas, "image/jpeg", 0.85),
  };
}

export function loadImage(name: string, file: Blob, signal?: AbortSignal): Promise<LoadedDocument> {
  const deps: ImageDeps = {
    decode,
    engine: getOcrEngine(),
    languages: OCR_LANGUAGES,
    ...(signal ? { signal } : {}),
  };
  return loadImageDocument(name, file, deps);
}
