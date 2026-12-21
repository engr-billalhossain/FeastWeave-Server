import type { Media } from "../../db/models.js";

// Both package and category images use the same public delivery rules.
export function publicImageUrl(value?: string) {
  if (!value || !URL.canParse(value)) return null;
  const url = new URL(value);
  if (
    url.protocol !== "https:" ||
    url.hostname.endsWith(".invalid") ||
    url.username ||
    url.password
  )
    return null;
  return url.href;
}

// Call only after checking ownership. Older catalogue records predate upload purposes.
export function attachmentUrl(
  media: Pick<Media, "publicId" | "url"> | null,
  target: "avatar" | "package" | "category" | "business",
) {
  if (!media) return null;
  if (media.publicId.startsWith("imgbb/")) {
    const purpose = media.publicId.split("/")[1];
    if (purpose !== target && !(target === "package" && purpose === "item")) return null;
  } else if (target === "avatar") {
    return null;
  }
  return publicImageUrl(media.url);
}
