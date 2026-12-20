// One fixed window per key, scoped to this server instance.
export function requestLimit(maximum: number, windowMs: number) {
  const windows = new Map<string, { count: number; expires: number }>();
  return (key: string) => {
    const now = Date.now();
    // Map iteration follows insertion order and all windows have the same length.
    for (const [id, entry] of windows) {
      if (entry.expires > now) break;
      windows.delete(id);
    }
    let entry = windows.get(key);
    if (!entry) {
      if (windows.size >= 5000) return false;
      entry = { count: 0, expires: now + windowMs };
      windows.set(key, entry);
    }
    return ++entry.count <= maximum;
  };
}
