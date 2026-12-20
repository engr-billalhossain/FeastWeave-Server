import sharp from "sharp";
import { z } from "zod";
import { ApiError } from "../../middleware/error-handler.js";

export const maximumBytes = 10 * 1024 * 1024;
const allowed = new Set(["image/jpeg", "image/png", "image/webp"]);
const uploadResponse = z.object({
  success: z.literal(true),
  data: z.object({
    id: z.string().regex(/^[A-Za-z0-9_-]{1,100}$/),
    url: z
      .url({ protocol: /^https$/, hostname: /^i\.ibb\.co$/ })
      .max(2048)
      .refine((value) => {
        const url = new URL(value);
        return !url.username && !url.password && !url.port && url.pathname !== "/";
      }),
  }),
});

async function prepare(file: File, avatar: boolean) {
  if (!file.size || file.size > maximumBytes) {
    throw new ApiError(413, "INVALID_FILE_SIZE", "Choose a nonempty image up to 10 MB.");
  }
  const invalid = new ApiError(
    422,
    "INVALID_IMAGE",
    "Choose a valid, still JPEG, PNG or WebP image.",
  );
  if (!allowed.has(file.type)) throw invalid;
  try {
    const input = sharp(await file.arrayBuffer(), { limitInputPixels: 40_000_000 });
    const metadata = await input.metadata();
    if ("image/" + metadata.format !== file.type || (metadata.pages ?? 1) !== 1) throw invalid;
    const size = avatar ? 640 : 2048;
    // Decode before publishing. Auto-rotate first, then re-encode without source metadata.
    return await input
      .autoOrient()
      .resize(size, size, { fit: "inside", withoutEnlargement: true })
      .webp({ quality: 85 })
      .toBuffer({ resolveWithObject: true });
  } catch {
    throw invalid;
  }
}

export async function uploadToImgBB(key: string, file: File, avatar: boolean) {
  const { data, info } = await prepare(file, avatar);
  const body = new FormData();
  body.set("key", key);
  body.set("image", new Blob([new Uint8Array(data)], { type: "image/webp" }), "feastweave.webp");
  try {
    const response = await fetch("https://api.imgbb.com/1/upload", {
      method: "POST",
      body,
      redirect: "error",
      signal: AbortSignal.timeout(25_000),
    });
    if (response.ok) {
      const uploaded = uploadResponse.parse(await response.json()).data;
      return { ...uploaded, width: info.width, height: info.height };
    }
    await response.body?.cancel();
  } catch {
    // Provider bodies can include private deletion links. Never forward or log them.
  }
  throw new ApiError(502, "IMAGE_UPLOAD_FAILED", "Could not upload the image. Please try again.");
}
