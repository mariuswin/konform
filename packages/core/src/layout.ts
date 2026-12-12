// Machine project layout (docs/ecosystem.md §4). A declared discipline must have its
// directory (error if missing); an undeclared discipline's directory may be missing.
// Files konform does not know are warnings: they may be fine, but nothing checks them.

import { existsSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import type { Diagnostic } from './diagnostics.ts';
import { DISCIPLINES, MACHINE_FILE, type Discipline, type MachineManifest } from './manifest.ts';
import { KONFORM_FILE } from './konform-yaml.ts';

export interface DisciplineLayout {
  dir: string;
  /** who reads this directory */
  owner: string;
  /** files that must exist when the discipline is declared */
  required: string[];
  /** other entries konform expects; null = the owner decides, konform does not look inside */
  known: string[] | null;
}

export const LAYOUT: Record<Discipline, DisciplineLayout> = {
  safety: { dir: 'safety', owner: 'open-safety', required: [], known: null },
  electrical: { dir: 'electrical', owner: 'konform-electrical', required: ['components.yaml', 'circuits.yaml', 'design-basis.yaml'], known: ['drawings', 'README.md'] },
  process: { dir: 'process', owner: 'konform-process (not built yet)', required: [], known: null },
  cad: { dir: 'cad', owner: 'konform-cad (not built yet)', required: [], known: null },
  bom: { dir: 'bom', owner: 'konform (bom, not built yet)', required: [], known: null },
};

/** top-level entries of a machine project besides the discipline directories */
const ROOT_KNOWN = new Set([MACHINE_FILE, KONFORM_FILE, 'evidence', '.konform', '.open-safety', 'README.md', '.gitignore', '.git']);

const isDir = (p: string) => existsSync(p) && statSync(p).isDirectory();

export function checkLayout(root: string, manifest: MachineManifest, disciplines: readonly Discipline[]): Diagnostic[] {
  const out: Diagnostic[] = [];
  const declared = new Set(disciplines);

  for (const d of DISCIPLINES) {
    const spec = LAYOUT[d];
    const dir = join(root, spec.dir);
    if (!declared.has(d)) {
      if (isDir(dir)) out.push({ severity: 'note', rule: 'CORE-LAYOUT-UNDECLARED-DIR', file: spec.dir + '/',
        message: `${spec.dir}/ exists but "${d}" is not in konform.yaml disciplines; konform does not check it`, suggestion: `add "${d}" to disciplines in konform.yaml` });
      continue;
    }
    if (!isDir(dir)) {
      out.push({ severity: 'error', rule: 'CORE-LAYOUT-MISSING-DIR', file: spec.dir + '/',
        message: `discipline "${d}" is declared in konform.yaml but ${spec.dir}/ does not exist`, suggestion: `create ${spec.dir}/ or remove "${d}" from disciplines in konform.yaml` });
      continue;
    }
    for (const f of spec.required) {
      if (!existsSync(join(dir, f))) out.push({ severity: 'error', rule: 'CORE-LAYOUT-MISSING-FILE', file: `${spec.dir}/${f}`,
        message: `${spec.dir}/${f} is required for discipline "${d}"` });
    }
    if (spec.known) {
      const known = new Set([...spec.required, ...spec.known]);
      for (const e of readdirSync(dir).sort()) {
        if (!known.has(e)) out.push({ severity: 'warning', rule: 'CORE-LAYOUT-UNKNOWN-FILE', file: `${spec.dir}/${e}`,
          message: `${spec.dir}/${e} is not a file ${spec.owner} reads; it is not checked`, suggestion: `expected: ${[...known].join(', ')}` });
      }
    } else if (d !== 'safety') {
      out.push({ severity: 'note', rule: 'CORE-LAYOUT-NO-CHECKER', file: spec.dir + '/', message: `discipline "${d}" has no konform package yet; ${spec.dir}/ is not checked` });
    }
  }

  // open-safety's `include` names its Markdown directories; say so when they are absent.
  for (const inc of manifest.include) {
    if (!isDir(join(root, inc))) out.push({ severity: 'note', rule: 'CORE-LAYOUT-OPEN-SAFETY-INCLUDE', file: MACHINE_FILE,
      message: `machine.yaml includes "${inc}" for open-safety, but ${inc}/ is not in this project; open-safety cannot run here until it is` });
  }

  const disciplineDirs = new Set(Object.values(LAYOUT).map((l) => l.dir));
  for (const e of readdirSync(root).sort()) {
    if (!ROOT_KNOWN.has(e) && !disciplineDirs.has(e)) out.push({ severity: 'warning', rule: 'CORE-LAYOUT-UNKNOWN-FILE', file: e,
      message: `"${e}" is not part of the machine project layout; it is not checked` });
  }
  return out;
}
