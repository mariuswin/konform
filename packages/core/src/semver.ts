// Minimal semver range check for konform.yaml: "x.y.z", "^x.y.z", "~x.y.z" and
// space-separated comparator sets such as ">=0.1.0 <0.2.0". Nothing else.

type V = [number, number, number];

function parse(v: string): V | null {
  const m = /^(\d+)\.(\d+)\.(\d+)$/.exec(v.trim());
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
}

function cmp(a: V, b: V): number {
  return a[0] - b[0] || a[1] - b[1] || a[2] - b[2];
}

export function validRange(range: string): boolean {
  return range.trim().split(/\s+/).every((part) => /^(>=|<=|>|<|=|\^|~)?\d+\.\d+\.\d+$/.test(part));
}

export function satisfies(version: string, range: string): boolean {
  const v = parse(version);
  if (!v || !validRange(range)) return false;
  return range.trim().split(/\s+/).every((part) => {
    const m = /^(>=|<=|>|<|=|\^|~)?(.*)$/.exec(part)!;
    const r = parse(m[2])!;
    const c = cmp(v, r);
    switch (m[1]) {
      case '>=': return c >= 0;
      case '<=': return c <= 0;
      case '>': return c > 0;
      case '<': return c < 0;
      case '^': return c >= 0 && (r[0] > 0 ? v[0] === r[0] : r[1] > 0 ? v[0] === 0 && v[1] === r[1] : v[0] === 0 && v[1] === 0 && v[2] === r[2]);
      case '~': return c >= 0 && v[0] === r[0] && v[1] === r[1];
      default: return c === 0;
    }
  });
}
