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
