export function firstNotification(seen: Set<string>, id: string) {
  if (seen.has(id)) return false;
  seen.add(id);
  return true;
}
