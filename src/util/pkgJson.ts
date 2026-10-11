export function collectStrings(value: unknown, into: Set<string> = new Set()): Set<string> {
  if (typeof value === "string") {
    into.add(value);
  } else if (typeof value === "object" && value !== null) {
    for (const child of Object.values(value)) {
      collectStrings(child, into);
    }
  }
  return into;
}
