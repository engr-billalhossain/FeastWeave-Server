export function cleanName(name: string) {
  return name.normalize("NFKC").trim().replace(/\s+/gu, " ");
}

export function normalizeName(name: string) {
  return cleanName(name).toLowerCase();
}

export function categorySlug(name: string) {
  return normalizeName(name)
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, "-")
    .replace(/^-|-$/g, "");
}

// Keep 24-digit hexadecimal keys unambiguous on the public detail route.
export const slugPattern =
  /^(?![0-9a-f]{24}$)[\p{L}\p{N}][\p{L}\p{M}\p{N}]*(?:-[\p{L}\p{N}][\p{L}\p{M}\p{N}]*)*$/u;
