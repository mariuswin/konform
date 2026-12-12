// YAML for contract files: YAML 1.2 core schema (yes/no stay strings), duplicate
// keys rejected, anchors/aliases rejected (a contract file must read the same for
// every tool), and a JSON-pointer -> line map so diagnostics can point at fields.

import { isMap, isScalar, isSeq, LineCounter, parseDocument, visit, type Node } from 'yaml';

export type YamlValue = string | number | boolean | null | YamlValue[] | { [k: string]: YamlValue };

export class YamlError extends Error {
  line: number;
  constructor(message: string, line: number) {
    super(message);
    this.line = line;
  }
}

export interface YamlDoc {
  value: YamlValue;
  /** JSON pointer ('' = root, '/components/0/id') -> 1-based line */
  lines: Map<string, number>;
  /** line of the pointer, or of its nearest ancestor that has one */
  lineOf(pointer: string): number;
}

const esc = (k: string) => k.replace(/~/g, '~0').replace(/\//g, '~1');

export function parseYaml(src: string): YamlDoc {
  const lc = new LineCounter();
  const doc = parseDocument(src, { version: '1.2', schema: 'core', uniqueKeys: true, lineCounter: lc, prettyErrors: false });
  const lineAt = (offset: number | undefined) => (offset === undefined ? 1 : lc.linePos(offset).line);
  const problem = [...doc.errors, ...doc.warnings][0];
  if (problem) throw new YamlError(problem.message.split('\n')[0], lineAt(problem.pos[0]));
  visit(doc, {
    Alias(_, node) { throw new YamlError('anchors and aliases are not allowed', lineAt(node.range?.[0])); },
    Node(_, node) {
      const n = node as Node & { anchor?: string };
      if (n.anchor) throw new YamlError(`anchors and aliases are not allowed (&${n.anchor})`, lineAt(n.range?.[0]));
    },
  });

  const lines = new Map<string, number>();
  const walk = (node: unknown, ptr: string) => {
    if (isMap(node)) {
      lines.set(ptr, lineAt(node.range?.[0]));
      for (const pair of node.items) {
        const key = isScalar(pair.key) ? String(pair.key.value) : String(pair.key);
        const child = `${ptr}/${esc(key)}`;
        lines.set(child, lineAt((pair.key as Node | null)?.range?.[0]));
        if (isMap(pair.value) || isSeq(pair.value)) walk(pair.value, child);
      }
    } else if (isSeq(node)) {
      lines.set(ptr, lineAt(node.range?.[0]));
      node.items.forEach((item, i) => {
        const child = `${ptr}/${i}`;
        lines.set(child, lineAt((item as Node | null)?.range?.[0]));
        if (isMap(item) || isSeq(item)) walk(item, child);
      });
    } else if (node && typeof node === 'object' && 'range' in node) {
      lines.set(ptr, lineAt((node as Node).range?.[0]));
    }
  };
  walk(doc.contents, '');
  if (!lines.has('')) lines.set('', 1);

  return {
    value: (doc.toJS() ?? null) as YamlValue,
    lines,
    lineOf(pointer: string) {
      let p = pointer;
      for (;;) {
        const l = lines.get(p);
        if (l !== undefined) return l;
        if (p === '') return 1;
        p = p.slice(0, p.lastIndexOf('/'));
      }
    },
  };
}

export type YamlMap = { [k: string]: YamlValue };
export const isObj = (v: unknown): v is YamlMap => typeof v === 'object' && v !== null && !Array.isArray(v);
