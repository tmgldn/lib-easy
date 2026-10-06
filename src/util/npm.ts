const WHITESPACE_SPLIT = /\s+/;

export function nodeSatisfiesRange(nodeVersion: string, range: string): boolean {
  return range
    .split(WHITESPACE_SPLIT)
    .filter((token) => token !== "")
    .every((token) => satisfiesComparator(nodeVersion, token));
}

const COMPARATOR = /^(>=|>|<=|<|\^|~)?v?(\d+|x|\*)(?:\.(\d+|x|\*))?(?:\.(\d+|x|\*))?$/;

function versionParts(version: string): [number, number, number] {
  const [major, minor, patch] = version.split(".");
  return [
    Number.parseInt(major ?? "0", 10) || 0,
    Number.parseInt(minor ?? "0", 10) || 0,
    Number.parseInt(patch ?? "0", 10) || 0,
  ];
}

function boundParts(match: RegExpExecArray): [number | null, number | null, number | null] {
  return [match[2], match[3], match[4]].map((part) => {
    if (part === undefined || part === "x" || part === "*") {
      return null;
    }
    return Number.parseInt(part, 10);
  }) as [number | null, number | null, number | null];
}

function compareBound(
  node: [number, number, number],
  target: [number | null, number | null, number | null],
): number {
  for (const [index, bound] of target.entries()) {
    if (bound !== null) {
      const part = node[index] ?? 0;
      if (part !== bound) {
        return part < bound ? -1 : 1;
      }
    }
  }
  return 0;
}

function satisfiesComparator(nodeVersion: string, token: string): boolean {
  if (token === "*" || token === "latest") {
    return true;
  }
  const match = COMPARATOR.exec(token);
  if (match === null) {
    return false;
  }
  const operator = match[1] ?? "";
  const target = boundParts(match);
  if (target.every((part) => part === null)) {
    return true; // a bound that pins nothing accepts every version
  }
  const node = versionParts(nodeVersion);
  const comparison = compareBound(node, target);
  if (operator === "") {
    return comparison === 0;
  }
  if (operator === ">=") {
    return comparison >= 0;
  }
  if (operator === ">") {
    return comparison > 0;
  }
  if (operator === "<=") {
    return comparison <= 0;
  }
  if (operator === "<") {
    return comparison < 0;
  }
  // ^ and ~: at least the bound, and below the next breaking (^) or minor (~) version.
  if (comparison < 0) {
    return false;
  }
  const major = target[0] ?? 0;
  const minor = target[1] ?? 0;
  const upper: [number, number, number] =
    operator === "~" || major === 0 ? [major, minor + 1, 0] : [major + 1, 0, 0];
  return compareBound(node, upper) < 0;
}
