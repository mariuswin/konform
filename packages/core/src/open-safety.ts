// Read open-safety's machine-readable output, never its code (docs/ecosystem.md §7).
// open-safety writes .open-safety/model.json and may also emit .konform/out/safety.json
// (docs/ecosystem.md §4). The latter is read first when present; neither is required.

import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Diagnostic } from './diagnostics.ts';

export const OPEN_SAFETY_OUTPUTS = [join('.konform', 'out', 'safety.json'), join('.open-safety', 'model.json')];

export interface OpenSafetyIds {
  file: string;
  ids: { id: string; kind: string; title?: string }[];
}

const SECTIONS: [string, string][] = [['hazards', 'hazard'], ['measures', 'measure'], ['safetyFunctions', 'safety function'], ['evidence', 'evidence']];

export function readOpenSafetyIds(root: string): { result: OpenSafetyIds | null; diagnostics: Diagnostic[] } {
  for (const rel of OPEN_SAFETY_OUTPUTS) {
    const path = join(root, rel);
    if (!existsSync(path)) continue;
    let model: unknown;
    try {
      model = JSON.parse(readFileSync(path, 'utf8'));
    } catch (e) {
      return { result: null, diagnostics: [{ severity: 'warning', rule: 'CORE-OPEN-SAFETY-OUTPUT', file: rel, message: `cannot read open-safety output: ${(e as Error).message}` }] };
    }
    const ids: OpenSafetyIds['ids'] = [];
    const m = model as Record<string, unknown>;
    for (const [key, kind] of SECTIONS) {
      const list = m[key];
      if (!Array.isArray(list)) continue;
      for (const item of list) {
        const it = item as Record<string, unknown>;
        if (typeof it?.id !== 'string') continue;
        const title = typeof it.title === 'string' ? it.title : typeof it.name === 'string' ? it.name : undefined;
        ids.push({ id: it.id, kind, ...(title ? { title } : {}) });
      }
    }
    return { result: { file: rel, ids }, diagnostics: [] };
  }
  return { result: null, diagnostics: [] };
}
